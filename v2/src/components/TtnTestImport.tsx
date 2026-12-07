'use client';

import { useEffect, useMemo, useState } from 'react';
import { loadTtnTestSheet, sendTtnTestSheet, type TtnTestDay, type TtnTestSkip } from '@/lib/actions/ttn-test';
import { sourceOf, type TrPreviewRow } from '@/lib/transport-request/parse';

/**
 * Head Officer — ทดสอบส่งแพลน → ERP TTN (เมนูชั่วคราว · docs/TTN-TEST-PLAN.md)
 *
 * ขั้นตอนเดียวกับ ส่ง Transport Request → SHIPME: ชีต Transport Request ตามวันที่ TRANSPORT → จับคู่งาน KOLA → ติ๊กแถว → กดส่ง
 * ต่างกันที่ปลายทาง = ERP TTN (หน้า Sale KOLA · ป้าย "ทดสอบ") และ KOLA ไม่บันทึกอะไร ไม่เรียก SHIPME ไม่ส่ง LINE
 */
type Sent = { rows: number; sent: number; inserted: number; updated: number; locked: number; skipped: TtnTestSkip[] };
const SRC_SHORT: Record<string, string> = { 'MAESOT FREEZONE': 'MSFZ', TRANSIT: 'TRANSIT' };
const srcOf = (r: TrPreviewRow) => r.source || sourceOf(r.kind);
const dmy = (iso: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
const EMPTY_DAYS: TtnTestDay[] = ['วันนี้', 'พรุ่งนี้', 'อีก 2 วัน'].map((label) => ({ label, date: '', bl: 0, boxes: 0 }));

export function TtnTestImport() {
  const [date, setDate] = useState('');
  const [days, setDays] = useState<TtnTestDay[]>([]);
  const [rows, setRows] = useState<TrPreviewRow[]>([]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [notes, setNotes] = useState<string[]>([]);
  const [ready, setReady] = useState(true);
  const [busy, setBusy] = useState<'' | 'read' | 'send'>('read');
  const [error, setError] = useState('');
  const [sent, setSent] = useState<Sent | null>(null);

  async function load(want?: string) {
    setBusy('read'); setError(''); setSent(null);
    try {
      const res = await loadTtnTestSheet(want);
      if (!res.ok) { setError(res.detail); setRows([]); setPicked(new Set()); return; }
      setDate(res.date); setDays(res.days); setRows(res.rows); setNotes(res.notes); setReady(res.ready);
      // ติ๊กให้ทุกแถวที่ส่งได้ (มีเลขตู้จากงาน KOLA หรือจากชีต)
      setPicked(new Set(res.rows.filter((r) => !r.error && r.containers.length).map((r) => r.line)));
    } catch {
      setError('อ่านชีตไม่สำเร็จ ลองใหม่อีกครั้ง');
    } finally {
      setBusy('');
    }
  }
  useEffect(() => { void load(); }, []);

  const sendable = useMemo(() => rows.filter((r) => !r.error && r.containers.length), [rows]);
  const chosen = rows.filter((r) => picked.has(r.line));
  const boxes = chosen.reduce((n, r) => n + r.containers.length, 0);
  const toggle = (line: number) => setPicked((prev) => {
    const next = new Set(prev);
    if (next.has(line)) next.delete(line); else next.add(line);
    return next;
  });
  const allOn = sendable.length > 0 && sendable.every((r) => picked.has(r.line));

  async function send() {
    if (!chosen.length) return;
    if (!window.confirm(`ส่ง ${chosen.length} แถว (${boxes} ตู้) วันลาก ${dmy(date)} เข้า ERP TTN เป็นงานทดสอบใช่ไหม\n\nKOLA ไม่บันทึกแพลน ไม่ส่ง SHIPME และไม่แจ้ง LINE`)) return;
    setBusy('send'); setError(''); setSent(null);
    try {
      const res = await sendTtnTestSheet(chosen);
      if (!res.ok) setError(res.detail); else setSent(res);
    } catch {
      setError('ส่งไม่สำเร็จ ลองใหม่อีกครั้ง');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="tr-import">
      {ready ? null : (
        <p className="drawer-note warn">ยังไม่ได้ตั้งค่าการเชื่อม ERP TTN (TTN_SUPABASE_URL / TTN_SUPABASE_ANON_KEY / TTN_INBOUND_KEY) — อ่านชีตและจับคู่งาน KOLA ได้ แต่ยังส่งไม่ได้</p>
      )}

      <div className="tr-input">
        <span className="tr-hint">ดึงจากชีต Transport Request ชุดเดียวกับเมนู SHIPME ทั้ง <b>MAESOT FREEZONE</b> (เฉพาะ NOTIFY = KOLA) และ <b>TRANSIT</b> ตามวันที่ TRANSPORT (วันลากตู้)</span>
        <div className="tr-toolbar tr-days" role="group" aria-label="วันที่ TRANSPORT">
          {(days.length ? days : EMPTY_DAYS).map((d, i) => (
            <button key={d.label} type="button" disabled={!!busy || (!d.date && i > 0)} aria-pressed={!!d.date && d.date === date}
              className={`button${d.date && d.date === date ? ' primary' : ''}`} onClick={() => void load(d.date || undefined)}>
              {d.label}{d.date ? ` ${dmy(d.date).slice(0, 5)}` : ''}{d.date ? <small className="tr-sub">{d.bl} BL · {d.boxes} ตู้</small> : null}
            </button>
          ))}
          <label className="mini">
            <span>หรือเลือกวันที่</span>
            <input type="date" value={date} disabled={!!busy} onChange={(e) => e.target.value && void load(e.target.value)} />
          </label>
          <button type="button" className="button tiny" disabled={!!busy} onClick={() => void load(date || undefined)}>
            {busy === 'read' ? 'กำลังดึง…' : '↻ ดึงใหม่'}
          </button>
        </div>
      </div>

      {notes.map((n) => <p key={n} className="drawer-note warn">{n}</p>)}
      {error ? <p className="drawer-note warn" role="alert">{error}</p> : null}
      {sent ? (
        <div className="notice" role="status">
          <b>ส่งทดสอบเข้า ERP TTN แล้ว</b> {sent.rows} แถว · {sent.sent} ตู้ — งานใหม่ {sent.inserted} · อัปเดต {sent.updated}
          {sent.locked ? ` · ไม่เปลี่ยนวัน ${sent.locked} (TTN ยืนยันแพลนวันนั้นแล้ว)` : ''}
          {' '}· ดูที่ ERP TTN หน้า Sale KOLA (ป้าย &quot;ทดสอบ&quot;) · KOLA ไม่ได้บันทึกแพลน
          {sent.skipped.length ? (
            <ul>{sent.skipped.map((s) => <li key={s.line}>ข้ามแถว {s.line} ({s.bl || 'ไม่มี BL'}): {s.reason}</li>)}</ul>
          ) : null}
        </div>
      ) : null}

      {rows.length ? (
        <>
          <div className="tr-scroll">
            <table className="tr-preview">
              <thead>
                <tr>
                  <th className="tr-c-pick"><input type="checkbox" aria-label="เลือกทุกแถวที่ส่งได้" checked={allOn} disabled={!!busy || !sendable.length}
                    onChange={() => setPicked(allOn ? new Set() : new Set(sendable.map((r) => r.line)))} /></th>
                  <th className="tr-h-no">#</th>
                  <th className="tr-h-blue tr-c-src">ไฟล์งาน</th>
                  <th className="tr-h-blue tr-c-date">TRANSPORT</th>
                  <th className="tr-h-blue tr-c-cust" title="คอลัมน์ CUSTOMER ในชีต → Person in Charge (PIC) ที่ ERP TTN">CUSTOMER → PIC</th>
                  <th className="tr-h-blue tr-c-shipper">ชิปเปอร์</th>
                  <th className="tr-h-blue tr-c-vessel">VESSEL</th>
                  <th className="tr-h-blue tr-c-bl">เลข BL</th>
                  <th className="tr-h-blue tr-c-box">CONTAINER<br />NO.</th>
                  <th className="tr-h-yellow tr-c-qty">จำนวนตู้</th>
                  <th className="tr-h-blue tr-c-kg" title="คอลัมน์ WEIGHT ในชีต = น้ำหนักรวมของ BL → Cargo Weight (KG) ที่ ERP TTN ใส่ซ้ำทุกตู้">WEIGHT<br />(KG)</th>
                  <th className="tr-h-blue tr-c-port">ท่า</th>
                  <th className="tr-c-job">KOLA</th>
                  <th className="tr-c-notes">ข้อมูลที่ส่ง / คำเตือน</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const can = !r.error && r.containers.length > 0;
                  return (
                    <tr key={r.line} className={r.error ? 'tr-row-error' : ''}>
                      <td className="tr-c-pick"><input type="checkbox" aria-label={`เลือกแถว ${r.line}`} checked={picked.has(r.line)} disabled={!!busy || !can} onChange={() => toggle(r.line)} /></td>
                      <td className="tr-no">{r.line}</td>
                      <td className="tr-c-src">{SRC_SHORT[srcOf(r)] ?? srcOf(r)}</td>
                      <td className="tr-c-date">{dmy(r.transportDate)}{r.eta ? <small className="tr-sub">ETA {dmy(r.eta)}</small> : null}</td>
                      <td className="tr-c-cust">{r.sheetCustomer || <span className="tr-muted">—</span>}</td>
                      <td className="tr-c-shipper">{r.customer}</td>
                      <td className="tr-c-vessel">{r.vessel}{r.vesselName ? <small className="tr-sub" title={r.vesselName}>{r.vesselName}</small> : null}</td>
                      <td className="tr-mono tr-c-bl">{r.bl}</td>
                      <td className="tr-mono tr-c-box">{r.containers.length ? r.containers.map((c) => <div key={c}>{c}</div>) : <span className="tr-muted">—</span>}</td>
                      <td className="tr-num tr-c-qty">{r.containers.length || r.quantity || ''}</td>
                      <td className="tr-c-kg">{r.weightKg ? r.weightKg.toLocaleString('en-US') : <span className="tr-muted">—</span>}</td>
                      <td className="tr-c-port">{r.port}</td>
                      <td>{r.jobNo ? <span className="badge approved">{r.jobNo}</span> : <span className="badge pending">ไม่พบ</span>}</td>
                      <td className="tr-notes">
                        {r.error ? <b className="tr-error">{r.error}</b> : null}
                        {!r.error && !r.containers.length ? <b className="tr-error">ไม่มีเลขตู้ — ส่งไม่ได้</b> : null}
                        {can ? <span>{r.jobNo ? 'ข้อมูลจากงาน KOLA' : 'ข้อมูลจากชีต'}</span> : null}
                        {r.warnings.map((w) => <span key={w}>{w}</span>)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="tr-actions">
            <button type="button" className="button primary" disabled={!!busy || !chosen.length || !ready} onClick={() => void send()}>
              {busy === 'send' ? 'กำลังส่ง…' : `🧪 ส่งทดสอบ ${chosen.length} แถว (${boxes} ตู้) → ERP TTN`}
            </button>
            <span className="tr-hint">ส่งซ้ำ = อัปเดตงานทดสอบเดิมที่ TTN · ไม่กระทบการสั่งลากจริงและเมนู SHIPME</span>
          </div>
        </>
      ) : busy === 'read' ? <p className="tr-hint">กำลังดึงชีต…</p>
        : !error ? <p className="tr-hint">ไม่มีแถวที่วันที่ TRANSPORT = {dmy(date)} ในชีต</p> : null}
    </div>
  );
}
