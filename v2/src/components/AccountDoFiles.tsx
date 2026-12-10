'use client';

import { useEffect, useState } from 'react';
import { doAttachLabel, DO_CHARGE_CATEGORIES } from '@/lib/do-attachments';
import { formatDateTime } from '@/lib/format';
import { loadPdfjs } from '@/lib/parse-arrival';
import { FilterTh, TableFilterScope } from '@/components/TableFilter';

/**
 * ฝ่ายบัญชี — เลือก Slip / เอกสารแลก D/O หลายใบแล้วดึงรวมเป็นไฟล์ภาพใน ZIP เดียว
 *
 * รวมในเบราว์เซอร์ (เหมือนคลังไฟล์) เพราะ Vercel จำกัดขนาดคำตอบราว 4.5 MB ต่อครั้ง
 * ไฟล์รูปใส่ตามเดิม ไฟล์ PDF แปลงเป็น PNG ทีละหน้าด้วย pdf.js
 * บัญชีจึงได้แต่ไฟล์ภาพ เอาไปแนบระบบบัญชี / ส่งต่อได้เลยโดยไม่ต้องเปิด PDF ทีละใบ
 */

export type AccountDoFileRow = {
  fileId: string; category: string; fileName: string; mimeType: string | null;
  sizeBytes: number | null; note: string | null; uploadedAt: string;
  jobId: string; jobNo: string; blNo: string | null; shipline: string | null;
  consigneeName: string | null;
};

const PARALLEL = 3;
/** ความกว้างภาพที่แปลงจาก PDF — อ่านตัวเลขบนสลิป/ใบแจ้งหนี้ได้ชัด แต่ไฟล์ไม่ใหญ่เกิน */
const PDF_WIDTH = 1600;

/** ชื่อไฟล์ใน ZIP ห้ามมีอักขระพวกนี้ (Windows เข้มที่สุด) */
const clean = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim();

function isPdf(r: { mimeType: string | null; fileName: string }) {
  return r.mimeType === 'application/pdf' || /\.pdf$/i.test(r.fileName);
}
function isImage(r: { mimeType: string | null; fileName: string }) {
  return (r.mimeType ?? '').startsWith('image/') || /\.(jpe?g|png|gif|webp|heic|bmp)$/i.test(r.fileName);
}

/** หัวข้อของไฟล์ — Slip/Invoice ค่าใช้จ่ายจาก Master Data เก็บชื่อหัวข้อไว้ใน note */
function topicOf(r: AccountDoFileRow) {
  const base = doAttachLabel(r.category);
  return DO_CHARGE_CATEGORIES.includes(r.category) && r.note ? `${base} · ${r.note}` : base;
}

async function pdfToPngs(bytes: ArrayBuffer) {
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({ data: bytes, password: '' }).promise;
  const out: Blob[] = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: PDF_WIDTH / base.width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('เบราว์เซอร์แปลง PDF เป็นรูปไม่ได้');
      // พื้นขาว — PDF ที่ไม่มีพื้นหลังจะกลายเป็นภาพโปร่งใสดำในบางโปรแกรม
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      canvas.width = canvas.height = 0;
      page.cleanup();
      if (!blob) throw new Error(`แปลงหน้า ${n} ไม่สำเร็จ`);
      out.push(blob);
    }
  } finally {
    void doc.destroy();
  }
  return out;
}

export function AccountDoFiles({ rows }: { rows: AccountDoFileRow[] }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [message, setMessage] = useState('');

  // ตัวกรองหัวคอลัมน์ซ่อนแถวไป — ทิ้งที่เลือกไว้ ไม่ให้ไฟล์ที่มองไม่เห็นติดไปใน ZIP
  const [shown, setShown] = useState<string[] | null>(null);
  useEffect(() => {
    const sync = () => {
      const ids = rows.map((r) => r.fileId)
        .filter((id) => !document.querySelector(`tr[data-file="${CSS.escape(id)}"]`)?.hasAttribute('hidden'));
      setShown((cur) => (cur && cur.join() === ids.join() ? cur : ids));
      setPicked((cur) => { const next = cur.filter((id) => ids.includes(id)); return next.length === cur.length ? cur : next; });
    };
    document.addEventListener('kola:table-filtered', sync);
    return () => document.removeEventListener('kola:table-filtered', sync);
  }, [rows]);
  // ผลค้นหาใหม่ = ชุดแถวใหม่
  useEffect(() => {
    setShown(null);
    setPicked((cur) => cur.filter((id) => rows.some((r) => r.fileId === id)));
  }, [rows]);

  const visible = shown ?? rows.map((r) => r.fileId);
  const allPicked = visible.length > 0 && visible.every((id) => picked.includes(id));
  const toggle = (id: string) =>
    setPicked((cur) => (cur.includes(id) ? cur.filter((v) => v !== id) : [...cur, id]));
  const busy = progress !== null;
  const chosen = rows.filter((r) => picked.includes(r.fileId));
  const pdfCount = chosen.filter(isPdf).length;

  const download = async () => {
    if (!chosen.length || busy) return;
    setMessage('');
    setProgress({ done: 0, total: chosen.length });
    try {
      const { default: JSZip } = await import('jszip');
      const zip = new JSZip();
      const used = new Set<string>();
      const failed: string[] = [];
      let done = 0;
      let next = 0;

      // ชื่อซ้ำ (Slip หลายใบหัวข้อเดียวกันของ BL เดียว) ต่อท้ายเลข ไม่ให้ไฟล์ทับกันเงียบ ๆ
      const put = (name: string, data: Blob | ArrayBuffer) => {
        let candidate = name;
        for (let n = 2; used.has(candidate.toLowerCase()); n += 1) {
          candidate = name.replace(/(\.[^.]+)?$/, (ext) => ` (${n})${ext}`);
        }
        used.add(candidate.toLowerCase());
        zip.file(candidate, data);
      };

      const worker = async () => {
        while (next < chosen.length) {
          const r = chosen[next++];
          const stem = clean(`${r.blNo || r.jobNo} - ${topicOf(r)}`);
          try {
            const res = await fetch(`/files/${r.fileId}`);
            if (!res.ok) throw new Error(await res.text());
            const bytes = await res.arrayBuffer();
            if (isPdf(r)) {
              const pages = await pdfToPngs(bytes);
              pages.forEach((png, i) => put(pages.length > 1 ? `${stem} - หน้า ${i + 1}.png` : `${stem}.png`, png));
            } else {
              const ext = (r.fileName.match(/\.[^.]+$/)?.[0] ?? (isImage(r) ? '.jpg' : '')).toLowerCase();
              put(`${stem}${ext}`, bytes);
            }
          } catch (e) {
            failed.push(`${r.blNo ?? r.jobNo} · ${r.fileName} — ${e instanceof Error ? e.message : String(e)}`);
          }
          done += 1;
          setProgress({ done, total: chosen.length });
        }
      };
      await Promise.all(Array.from({ length: Math.min(PARALLEL, chosen.length) }, worker));

      if (failed.length === chosen.length) throw new Error('ดาวน์โหลดไม่ได้สักไฟล์ ลองใหม่อีกครั้ง');
      if (failed.length) zip.file('_ไฟล์ที่โหลดไม่ได้.txt', failed.join('\n'));

      const blob = await zip.generateAsync({ type: 'blob' });
      const stamp = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Bangkok' }).slice(0, 16).replace(/[-: ]/g, '');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `DO-slips-${chosen.length}files-${stamp}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);

      setMessage(failed.length ? `ดาวน์โหลดแล้ว แต่ ${failed.length} ไฟล์โหลดไม่ได้ (ดูใน _ไฟล์ที่โหลดไม่ได้.txt)` : '');
      if (!failed.length) setPicked([]);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setProgress(null);
    }
  };

  return (
    <>
      <TableFilterScope storageKey="/account/do-files">
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th className="col-pick">
                  <input
                    type="checkbox"
                    className="pick-box"
                    aria-label="เลือกทั้งหมด"
                    checked={allPicked}
                    onChange={(e) => setPicked(e.target.checked ? visible : [])}
                  />
                </th>
                <FilterTh label="ภาพ" filter={false} />
                <FilterTh label="BL No." className="col-bl" />
                <FilterTh label="Consignee" />
                <FilterTh label="SHIPLINE" />
                <FilterTh label="หัวข้อ" />
                <FilterTh label="ไฟล์" />
                <FilterTh label="อัปโหลดเมื่อ" />
              </tr>
            </thead>
            <tbody>
              {rows.length ? rows.map((r) => {
                const on = picked.includes(r.fileId);
                return (
                  <tr key={r.fileId} data-file={r.fileId} className={on ? 'row-picked' : undefined}>
                    <td className="col-pick">
                      <input
                        type="checkbox"
                        className="pick-box"
                        aria-label={`เลือก ${r.blNo ?? r.jobNo} ${r.fileName}`}
                        checked={on}
                        onChange={() => toggle(r.fileId)}
                      />
                    </td>
                    <td>
                      <a href={`/files/${r.fileId}`} target="_blank" rel="noreferrer" className="acc-thumb" title={r.fileName}>
                        {isImage(r)
                          // eslint-disable-next-line @next/next/no-img-element
                          ? <img src={`/files/${r.fileId}`} alt={r.fileName} loading="lazy" />
                          : <span>{isPdf(r) ? 'PDF' : 'ไฟล์'}</span>}
                      </a>
                    </td>
                    <td className="col-bl"><b>{r.blNo ?? '-'}</b><br /><small className="muted">{r.jobNo}</small></td>
                    <td>{r.consigneeName ?? '-'}</td>
                    <td>{r.shipline ?? '-'}</td>
                    <td>{topicOf(r)}</td>
                    <td>
                      <a className="cell-link" href={`/files/${r.fileId}`} target="_blank" rel="noreferrer">{r.fileName}</a>
                    </td>
                    <td>{formatDateTime(r.uploadedAt)}</td>
                  </tr>
                );
              }) : (
                <tr><td colSpan={8} className="drawer-empty">ไม่พบไฟล์ตามเงื่อนไข</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </TableFilterScope>

      {picked.length || message ? (
        <div className="bulk-bar lib-bar" role="status">
          <span>
            {picked.length
              ? <>เลือก {picked.length} ไฟล์{pdfCount ? <small> (PDF {pdfCount} ไฟล์จะแปลงเป็นภาพ PNG)</small> : null}</>
              : null}
          </span>
          {message ? <span className="bulk-error">{message}</span> : null}
          {progress ? (
            <span className="lib-progress">
              <progress max={progress.total} value={progress.done} />
              {progress.done}/{progress.total}
            </span>
          ) : null}
          {picked.length ? (
            <>
              <button type="button" className="button tiny" disabled={busy} onClick={() => { setPicked([]); setMessage(''); }}>
                ล้างที่เลือก
              </button>
              <button type="button" className="button primary" disabled={busy} onClick={() => void download()}>
                {busy ? 'กำลังรวมไฟล์…' : `⬇ ดึงรวมเป็นภาพ (ZIP · ${picked.length} ไฟล์)`}
              </button>
            </>
          ) : (
            <button type="button" className="button tiny" onClick={() => setMessage('')}>ปิด</button>
          )}
        </div>
      ) : null}
    </>
  );
}
