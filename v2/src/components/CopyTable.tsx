'use client';

import { useRef, useState } from 'react';
import { COPY_HEADERS, cellsOf, toTsv, type CopyRow } from '@/lib/transport-request/copy-table';

/**
 * ตารางคัดลอกลงชีต — กดปุ่มเดียวคัดลอกทั้งตาราง วางในชีตแล้วลงช่องตามคอลัมน์
 * คัดลอกทั้งแบบตาราง (text/html) และแท็บคั่น (text/plain) — Google Sheets / Excel ใช้แบบไหนก็ได้
 */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function toHtml(rows: CopyRow[], withHeader: boolean) {
  const tr = (cells: string[], tag: 'td' | 'th') => `<tr>${cells.map((c) => `<${tag}>${esc(c)}</${tag}>`).join('')}</tr>`;
  const tsv = toTsv(rows).split('\n').map((l) => l.split('\t'));
  return `<table>${withHeader ? tr(COPY_HEADERS, 'th') : ''}${tsv.map((c) => tr(c, 'td')).join('')}</table>`;
}

const kg = (n: number | null) => (n == null ? '' : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

export function CopyTable({ rows, label }: { rows: (CopyRow & { hot?: boolean })[]; label: string }) {
  const [done, setDone] = useState('');
  const table = useRef<HTMLTableElement>(null);

  async function copy(withHeader: boolean) {
    const text = toTsv(rows, withHeader);
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({
          'text/plain': new Blob([text], { type: 'text/plain' }),
          'text/html': new Blob([toHtml(rows, withHeader)], { type: 'text/html' }),
        })]);
      } else await navigator.clipboard.writeText(text);
      setDone(`คัดลอก ${rows.length} แถว${withHeader ? ' พร้อมหัวตาราง' : ''}แล้ว — ไปวางในชีตได้เลย`);
    } catch {
      // เบราว์เซอร์ไม่ให้เขียนคลิปบอร์ด (เช่นเปิดในแอป LINE) — เลือกตารางให้ กดคัดลอกเองได้
      const range = document.createRange();
      if (table.current) range.selectNodeContents(table.current.tBodies[0]);
      const sel = window.getSelection();
      sel?.removeAllRanges(); sel?.addRange(range);
      setDone('คัดลอกอัตโนมัติไม่ได้ — เลือกตารางให้แล้ว กดค้างแล้วเลือก "คัดลอก" (หรือ Ctrl+C)');
    }
  }

  return (
    <section className="trc-block">
      <div className="trc-bar">
        <h2>{label} <span>{rows.length} แถว</span></h2>
        <button type="button" className="trc-btn primary" onClick={() => copy(false)}>📋 คัดลอก (ต่อท้ายชีต)</button>
        <button type="button" className="trc-btn" onClick={() => copy(true)}>คัดลอกพร้อมหัวตาราง</button>
      </div>
      {done ? <p className="trc-done" role="status">{done}</p> : null}
      <div className="trc-scroll">
        <table ref={table} className="trc-table">
          <thead><tr>{COPY_HEADERS.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, i) => {
              const c = cellsOf(r);
              return <tr key={i} className={r.hot ? 'hot' : undefined}><td>{c[0]}</td><td>{c[1]}</td><td>{c[2]}</td><td className="num">{kg(r.docWeight)}</td><td /><td>{c[5]}</td></tr>;
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
