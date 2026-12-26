'use client';

import { DocView, type PaneDoc } from '@/components/DocPane';

/*
 * ชิ้นส่วนที่แผงแก้ข้อมูล BL กับแผงตรวจก่อนอนุมัติใช้ร่วมกัน
 * หน้าตาตามหน้าต่าง Arrival notice upload: ช่องอยู่ซ้ายเรียงแบบเดียวกัน (.intake-grid) เอกสารอยู่ขวาหัวเข้ม
 */

/** size — ความกว้างในแถว 12 ส่วน (ดู .intake-grid) ไม่ระบุ = เต็มแถว · ตรงกับ Field ใน IntakeForm */
export function SheetField({ label, size = '', children }: {
  label: string; size?: 's3' | 's4' | 's5' | 's6' | ''; children: React.ReactNode;
}) {
  return (
    <div className={`extract-field ${size}`}>
      <div className="extract-label">{label}</div>
      <div className="extract-control">{children}</div>
    </div>
  );
}

export const sheetTitle = (sourceType: string | null) => `ข้อมูลจาก ${sourceType === 'BL' ? 'BL' : 'Arrival Notice'}`;

/** เอกสารฝั่งขวา — กรอบเดียวกับแผงตัวอย่างตอนใส่ข้อมูล · มีทั้ง AN และ BL สลับดูได้ */
export function SheetDoc({ docs, shown, onShow, note }: {
  docs: PaneDoc[]; shown: string; onShow: (id: string) => void;
  /** ความคืบหน้าตอนโหลด / อัปไฟล์ */
  note?: string;
}) {
  const doc = docs.find((d) => d.id === shown) ?? docs[0];
  return (
    <aside className="bl-edit-view" aria-label="เอกสารต้นทาง">
      <header className="drawer-header">
        <div>
          <small>{doc ? `ตัวอย่าง ${doc.label.toUpperCase()}` : 'เอกสารต้นทาง'}</small>
          <h2 className="drawer-file">{doc?.fileName ?? 'ไม่มีไฟล์'}</h2>
        </div>
        <div className="drawer-nav">
          {docs.length > 1 ? docs.map((d) => (
            <button key={d.id} type="button" className={`button tiny${d.id === doc?.id ? ' on' : ''}`}
              aria-pressed={d.id === doc?.id} onClick={() => onShow(d.id)}>
              {d.label}
            </button>
          )) : null}
          {doc ? <a className="button tiny" href={doc.href} target="_blank" rel="noreferrer">เปิดเต็มจอ</a> : null}
        </div>
      </header>
      {note ? <p className="trim-status">{note}</p> : null}
      <div className="sheet-doc-body">
        <DocView doc={doc} empty="ไม่มีไฟล์ AN หรือ BL ของงานนี้" />
      </div>
    </aside>
  );
}
