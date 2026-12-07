'use client';

import Link from 'next/link';
import { Fragment, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { SheetAuditData } from '@/lib/sheet-audit/load';
import type { AuditDiff } from '@/lib/sheet-audit/rules';
import { AUDIT_FIELDS as FIELDS, AUDIT_LABEL as LABEL, diffParts, dmy, explainDiff, shortSource as short } from '@/lib/sheet-audit/explain';

/**
 * เมนู ตรวจข้อมูลกับชีต Transport Request (ADMIN) — แสดงผลที่ loadSheetAudit เทียบมาแล้ว (กรอง / ค้นในเครื่อง ไม่เรียกเซิร์ฟเวอร์ซ้ำ)
 * การ์ดด้านบน = ตัวกรองสถานะ · ชิป = กรองตามช่องที่ไม่ตรง
 * ตารางเทียบ (ผู้ใช้กำหนด 7 ธ.ค. 69 — เข้าใจง่าย เน้นจุดผิด): 1 บรรทัด = 1 จุดที่ไม่ตรง · ค่าใน ERP KOLA กับค่าในชีตวางเคียงกัน
 *   ตัวอักษรที่ต่างกันไฮไลต์ (เช่น O กับ 0 ในเที่ยวเรือ · เลขตู้ที่อีกฝั่งไม่มี) + คำอธิบายว่าต่างกันอย่างไร
 * ปุ่ม Export Excel = /api/sheet-audit/export (ตรวจใหม่ตอนดาวน์โหลด · รูปแบบเดียวกับตารางนี้ — lib/sheet-audit/xlsx.ts)
 */

const key = (s: string) => s.toUpperCase().replace(/\s+/g, '');
/** ตารางยาวมาก (แถวชีตที่ไม่มีงานมีเป็นพัน) — แสดงทีละช่วง ค้นหาแล้วจะเจอทั้งหมด */
const PAGE = 300;

const MONO: CSSProperties = { fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12 };
const MARK: CSSProperties = { background: '#ffe066', color: '#1d2935', borderRadius: 2, padding: '0 1px' };
const MARK_BAD: CSSProperties = { ...MARK, background: '#ffd0d0', color: '#a40000', fontWeight: 700 };
/** สีประจำระบบ — ใช้เหมือนกันในไฟล์ Excel */
const KOLA_HEAD: CSSProperties = { background: '#1f5fa8' }, SHEET_HEAD: CSSProperties = { background: '#1e7b4a' };
/** ช่องของแต่ละจุดที่ไม่ตรง — ล้างกฎของ table.data (ตัดข้อความ / จัดกลาง / สีจางของช่องแรก) */
const CELL: CSSProperties = { whiteSpace: 'normal', maxWidth: 'none', overflow: 'visible', verticalAlign: 'top', textAlign: 'left', color: 'inherit' };
const VALUE: CSSProperties = { ...CELL, background: '#fffbe8', minWidth: 200, wordBreak: 'break-word' };
const TOP: CSSProperties = { verticalAlign: 'top' };
/** เส้นคั่นระหว่างงาน */
const FIRST: CSSProperties = { borderTop: '2px solid #9aa9b5' };

/** ค่าของฝั่งหนึ่ง — เน้นส่วนที่ต่างจากอีกฝั่ง · ว่าง = จุดผิดเอง (สีแดง) */
function Val({ d, side }: { d: AuditDiff; side: 'kola' | 'sheet' }) {
  const parts = diffParts(d, side);
  if (!parts.length) return <mark style={MARK_BAD}>(ว่าง)</mark>;
  return <span style={MONO}>{parts.map((p, i) => (p.mark ? <mark key={i} style={MARK}>{p.text}</mark> : <Fragment key={i}>{p.text}</Fragment>))}</span>;
}

type View = 'diff' | 'missing' | 'match' | 'all' | 'orphans';

export function SheetAudit({ data }: { data: SheetAuditData }) {
  const [view, setView] = useState<View>(data.summary.diff ? 'diff' : 'all');
  const [field, setField] = useState('');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);

  const needle = key(q);
  const items = useMemo(() => data.items.filter((it) => (view === 'all' || it.status === view)
    && (!field || it.diffs.some((d) => d.field === field))
    && (!needle || key(`${it.jobNo} ${it.bl}`).includes(needle))), [data.items, view, field, needle]);
  const orphans = useMemo(() => data.orphans.filter((r) => !needle
    || key(`${r.bl} ${r.shipper ?? ''} ${r.containers.join(' ')}`).includes(needle)), [data.orphans, needle]);

  const show = (v: View) => { setView(v); setLimit(PAGE); if (v !== 'diff' && v !== 'all') setField(''); };
  const rowLink = (tab: string, row: number | null) => (data.links[tab] ? `${data.links[tab]}${row ? `&range=A${row}` : ''}` : '');
  const card = (v: View, cls: string, n: number, label: string) => (
    <button type="button" className={`card ${cls}`} onClick={() => show(v)} aria-pressed={view === v}
      style={{ textAlign: 'left', font: 'inherit', cursor: 'pointer', width: '100%', outline: view === v ? '2px solid var(--blue)' : 'none', outlineOffset: -1 }}>
      <b>{n.toLocaleString('en-US')}</b><span>{label}</span>
    </button>
  );
  const more = (total: number): ReactNode => total > limit && (
    <p style={{ margin: '10px 0', textAlign: 'center' }}>
      <button type="button" className="button" onClick={() => setLimit(limit + PAGE)}>แสดงเพิ่มอีก {Math.min(PAGE, total - limit)} แถว (เหลือ {total - limit})</button>
    </p>
  );
  const bad = data.tabs.filter((t) => t.error);

  return (
    <>
      {bad.map((t) => (
        <p key={t.source} className="error">{t.error} — งานของไฟล์นี้จะขึ้นเป็น “ไม่พบในชีต” ผลรอบนี้ยังเชื่อไม่ได้ ให้กดตรวจใหม่</p>
      ))}

      <div className="cards">
        {card('diff', 'rejected', data.summary.diff, 'งานที่ข้อมูลไม่ตรง')}
        {card('missing', 'pending', data.summary.missing, 'งานที่ไม่พบในชีต')}
        {card('match', 'approved', data.summary.match, 'งานที่ตรงกันทุกช่อง')}
        {card('all', '', data.summary.total, 'งานทั้งหมดใน KOLA')}
        {card('orphans', 'pending', data.orphans.length, 'แถวในชีตที่ไม่มีงานใน KOLA')}
      </div>

      <p className="muted" style={{ margin: '0 0 10px', fontSize: 12 }}>
        ตรวจเมื่อ {new Date(data.checkedAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'short', timeStyle: 'short' })} น. ·
        {' '}อ่านชีต {data.tabs.map((t, i) => (
          <span key={t.source}>{i ? ' + ' : ''}<a href={t.url} target="_blank" rel="noreferrer">{short(t.source)}</a> {t.rows.toLocaleString('en-US')} แถว</span>
        ))} · <Link href="/sheet-audit" prefetch={false}>↻ ตรวจใหม่</Link>
      </p>

      {(view === 'diff' || view === 'all') && data.summary.diff > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          <button type="button" className={`chip-toggle${field ? '' : ' on'}`} onClick={() => { setField(''); setLimit(PAGE); }} style={{ cursor: 'pointer', font: 'inherit', fontSize: 13 }}>ทุกช่อง</button>
          {FIELDS.filter(([f]) => data.fields[f]).map(([f, label]) => (
            <button key={f} type="button" className={`chip-toggle${field === f ? ' on' : ''}`} style={{ cursor: 'pointer', font: 'inherit', fontSize: 13 }}
              onClick={() => { setField(field === f ? '' : f); setView('diff'); setLimit(PAGE); }}>{label} {data.fields[f]}</button>
          ))}
        </div>
      )}

      <div className="toolbar">
        <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} aria-label="ค้นหา"
          placeholder={view === 'orphans' ? 'ค้นหา BL / ชิปเปอร์ / เลขตู้' : 'ค้นหา เลขงาน / BL'} />
        <a className="button" href="/api/sheet-audit/export" title="ดาวน์โหลดผลการเทียบทั้งหมดเป็น Excel (ตรวจใหม่ตอนกด) — จุดที่ไม่ตรง · สรุป · ไม่พบในชีต · แถวในชีตที่ไม่มีงาน">
          ⬇ Export Excel
        </a>
      </div>

      {view === 'orphans' ? (
        <>
          <p className="muted" style={{ margin: '0 0 8px' }}>
            {orphans.length.toLocaleString('en-US')} แถว — งานของ KOLA ในชีต (MSFZ ที่ NOTIFY = KOLA และทุกแถวของ TRANSIT) ที่ยังไม่มีงานใน ERP KOLA อ้างเลข BL นี้ · ETA ใหม่ก่อน
          </p>
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th className="col-no">#</th><th>ไฟล์</th><th>แถวในชีต</th><th>ETA</th><th>BILL OF LADING</th><th>SHIPPER</th><th>CON</th><th>CONTAINER NO.</th></tr></thead>
              <tbody>
                {orphans.length === 0 && <tr><td colSpan={8} style={{ textAlign: 'center', padding: 24 }} className="muted">ไม่มีรายการ</td></tr>}
                {orphans.slice(0, limit).map((r, i) => (
                  <tr key={`${r.tab}-${r.rowNo}`}>
                    <td className="col-no">{i + 1}</td>
                    <td>{short(r.tab)}</td>
                    <td><a href={rowLink(r.tab, r.rowNo)} target="_blank" rel="noreferrer">แถว {r.rowNo}</a></td>
                    <td>{dmy(r.eta)}</td>
                    <td><b>{r.bl}</b></td>
                    <td style={{ whiteSpace: 'normal', minWidth: 180 }}>{r.shipper ?? ''}</td>
                    <td style={{ textAlign: 'center' }}>{r.quantity || ''}</td>
                    <td style={{ ...MONO, whiteSpace: 'normal', minWidth: 200 }}>{r.containers.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {more(orphans.length)}
        </>
      ) : (
        <>
          <p className="muted" style={{ margin: '0 0 8px' }}>{items.length.toLocaleString('en-US')} งาน{field ? ` · ช่อง ${LABEL[field]} ไม่ตรง` : ''}</p>
          <div className="table-wrap">
            <table className="data">
              <thead><tr>
                <th className="col-no">#</th><th>เลขงาน</th><th>เลข BL</th><th>ผล</th><th>ช่องที่ไม่ตรง</th>
                <th style={KOLA_HEAD}>ERP KOLA</th><th style={SHEET_HEAD}>ชีต Transport Request</th><th>ต่างกันอย่างไร</th>
              </tr></thead>
              <tbody>
                {items.length === 0 && <tr><td colSpan={8} style={{ textAlign: 'center', padding: 24 }} className="muted">ไม่มีรายการ</td></tr>}
                {items.slice(0, limit).map((it, i) => {
                  const diffs = it.diffs.filter((d) => !field || d.field === field);
                  const span = Math.max(1, diffs.length);
                  // ช่องของงาน (เลขงาน / BL / ผล) คร่อมทุกบรรทัดของงานนั้น
                  const job = (
                    <>
                      <td className="col-no" rowSpan={span} style={{ ...TOP, ...FIRST }}>{i + 1}</td>
                      <td rowSpan={span} style={{ ...TOP, ...FIRST }}><Link className="cell-link" href={`/job/${it.jobId}`} prefetch={false}>{it.jobNo}</Link></td>
                      <td rowSpan={span} style={{ ...TOP, ...FIRST, maxWidth: 'none' }}>
                        <b>{it.bl || '-'}</b>
                        {it.eta && <div className="muted" style={{ fontSize: 12 }}>ETA {dmy(it.eta)}</div>}
                      </td>
                      <td rowSpan={span} style={{ ...TOP, ...FIRST, maxWidth: 'none' }}>
                        {it.status === 'diff' && <span className="badge rejected">ไม่ตรง {it.diffs.length} จุด</span>}
                        {it.status === 'missing' && <span className="badge pending">ไม่พบในชีต</span>}
                        {it.status === 'match' && <span className="badge approved">ตรงกัน</span>}
                        {it.sheetRow && <div style={{ fontSize: 12, marginTop: 3 }}><a href={rowLink(it.tab, it.sheetRow)} target="_blank" rel="noreferrer">{short(it.tab)} แถว {it.sheetRow}</a></div>}
                        {it.sheetRows > 1 && <div className="muted" style={{ fontSize: 12 }}>BL นี้มี {it.sheetRows} แถวในชีต</div>}
                      </td>
                    </>
                  );
                  if (!diffs.length) {
                    return (
                      <tr key={it.jobId}>
                        {job}
                        <td colSpan={4} className="muted" style={{ ...CELL, ...FIRST, color: undefined }}>
                          {it.status === 'missing' ? 'ไม่มีแถวไหนในชีตทั้ง 2 ไฟล์ที่ใช้เลข BL นี้' : 'ตรงกันทุกช่อง'}
                        </td>
                      </tr>
                    );
                  }
                  return diffs.map((d, k) => {
                    const edge = k ? {} : FIRST;
                    return (
                      <tr key={`${it.jobId}-${d.field}`}>
                        {k === 0 && job}
                        <td style={{ ...CELL, ...edge, whiteSpace: 'nowrap' }}><b>{LABEL[d.field] ?? d.field}</b></td>
                        <td style={{ ...VALUE, ...edge }}><Val d={d} side="kola" /></td>
                        <td style={{ ...VALUE, ...edge }}><Val d={d} side="sheet" /></td>
                        <td className="muted" style={{ ...CELL, ...edge, color: undefined, fontSize: 12, minWidth: 180 }}>{explainDiff(d)}</td>
                      </tr>
                    );
                  });
                })}
              </tbody>
            </table>
          </div>
          {more(items.length)}
        </>
      )}
    </>
  );
}
