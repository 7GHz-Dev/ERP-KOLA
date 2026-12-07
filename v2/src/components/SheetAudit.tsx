'use client';

import Link from 'next/link';
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { SheetAuditData } from '@/lib/sheet-audit/load';

/**
 * เมนู ตรวจข้อมูลกับชีต Transport Request (ADMIN) — แสดงผลที่ loadSheetAudit เทียบมาแล้ว (กรอง / ค้นในเครื่อง ไม่เรียกเซิร์ฟเวอร์ซ้ำ)
 * การ์ดด้านบน = ตัวกรองสถานะ · ชิป = กรองตามช่องที่ไม่ตรง · ตัวอักษรที่ต่างกันไฮไลต์สีเหลือง (เช่น O กับ 0 ในเที่ยวเรือ)
 */

/** ลำดับ + ชื่อช่อง ตามหัวคอลัมน์ของชีต */
const FIELDS: [string, string][] = [
  ['bl', 'เลข BL'], ['containers', 'เลขตู้'], ['quantity', 'จำนวนตู้ (CON)'], ['eta', 'ETA'], ['shipline', 'SHIPLINE'], ['vessel', 'VESSEL'],
  ['shipper', 'SHIPPER'], ['port', 'PORT'], ['unit', 'UNIT'], ['weight', 'WEIGHT'], ['kind', 'ประเภท'], ['customer', 'CUSTOMER'], ['notify', 'NOTIFY'],
];
const LABEL = Object.fromEntries(FIELDS);
const SOURCE_SHORT: Record<string, string> = { 'MAESOT FREEZONE': 'MSFZ', TRANSIT: 'TRANSIT' };
const short = (s: string) => SOURCE_SHORT[s] ?? s;
const dmy = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);
const key = (s: string) => s.toUpperCase().replace(/\s+/g, '');
/** ตารางยาวมาก (แถวชีตที่ไม่มีงานมีเป็นพัน) — แสดงทีละช่วง ค้นหาแล้วจะเจอทั้งหมด */
const PAGE = 300;

const MONO: CSSProperties = { fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12 };
const MARK: CSSProperties = { background: '#ffe066', color: '#1d2935', borderRadius: 2, padding: '0 1px' };
const WRAP: CSSProperties = { whiteSpace: 'normal', minWidth: 320 };

/** ค่าของฝั่งหนึ่ง โดยไฮไลต์ช่วงกลางที่ต่างจากอีกฝั่ง (ตัดหัว-ท้ายที่เหมือนกันออก) */
function Val({ v, other, field }: { v: string; other: string; field: string }) {
  if (!v) return <span className="muted">(ว่าง)</span>;
  const text = field === 'eta' ? dmy(v) : v, against = field === 'eta' ? dmy(other) : other;
  if (!against) return <span style={MONO}>{text}</span>;
  let a = 0;
  while (a < text.length && a < against.length && text[a] === against[a]) a += 1;
  let b = 0;
  while (b < text.length - a && b < against.length - a && text[text.length - 1 - b] === against[against.length - 1 - b]) b += 1;
  const mid = text.slice(a, text.length - b);
  return <span style={MONO}>{text.slice(0, a)}{mid && <mark style={MARK}>{mid}</mark>}{text.slice(text.length - b)}</span>;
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
              <thead><tr><th className="col-no">#</th><th>เลขงาน</th><th>เลข BL</th><th>ETA (KOLA)</th><th>ผล</th><th>ช่องที่ไม่ตรง — KOLA เทียบกับชีต</th><th>แถวในชีต</th></tr></thead>
              <tbody>
                {items.length === 0 && <tr><td colSpan={7} style={{ textAlign: 'center', padding: 24 }} className="muted">ไม่มีรายการ</td></tr>}
                {items.slice(0, limit).map((it, i) => (
                  <tr key={it.jobId}>
                    <td className="col-no">{i + 1}</td>
                    <td><Link className="cell-link" href={`/job/${it.jobId}`} prefetch={false}>{it.jobNo}</Link></td>
                    <td><b>{it.bl || '-'}</b></td>
                    <td>{dmy(it.eta)}</td>
                    <td>
                      {it.status === 'diff' && <span className="badge rejected">ไม่ตรง {it.diffs.length} ช่อง</span>}
                      {it.status === 'missing' && <span className="badge pending">ไม่พบในชีต</span>}
                      {it.status === 'match' && <span className="badge approved">ตรงกัน</span>}
                    </td>
                    <td style={WRAP}>
                      {it.status === 'missing' && <span className="muted">ไม่มีแถวไหนในชีตทั้ง 2 ไฟล์ที่ใช้เลข BL นี้</span>}
                      {it.diffs.filter((d) => !field || d.field === field).map((d) => (
                        <div key={d.field} style={{ padding: '2px 0' }}>
                          <b>{LABEL[d.field] ?? d.field}</b>{' '}
                          <span className="muted">KOLA</span> <Val v={d.kola} other={d.sheet} field={d.field} />{' '}
                          <span className="muted">· ชีต</span> <Val v={d.sheet} other={d.kola} field={d.field} />
                          {d.detail && <div className="muted" style={{ fontSize: 12 }}>{d.detail}</div>}
                        </div>
                      ))}
                    </td>
                    <td>
                      {it.sheetRow ? <a href={rowLink(it.tab, it.sheetRow)} target="_blank" rel="noreferrer">{short(it.tab)} แถว {it.sheetRow}</a> : '-'}
                      {it.sheetRows > 1 && <div className="muted" style={{ fontSize: 12 }}>BL นี้มี {it.sheetRows} แถวในชีต</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {more(items.length)}
        </>
      )}
    </>
  );
}
