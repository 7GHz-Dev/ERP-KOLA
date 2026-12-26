'use client';

import { useState } from 'react';

export type PaneDoc = { id: string; label: string; fileName: string; href: string; mimeType: string | null };

/** เอกสารฝั่งขวาของหน้าตรวจ — หลายไฟล์สลับดูจากปุ่มด้านบน (ใช้ในกรอบ .bl-edit) */
export function DocPane({ docs, title, empty }: { docs: PaneDoc[]; title: string; empty: string }) {
  const [shown, setShown] = useState('');
  const doc = docs.find((d) => d.id === shown) ?? docs[0];
  const isImage = (doc?.mimeType ?? '').startsWith('image/');
  return (
    <div className="bl-edit-view">
      <div className="slip-pane-head">
        {docs.length > 1 ? (
          <span className="chip-row">
            {docs.map((d) => (
              <button
                key={d.id}
                type="button"
                className={`button tiny${d.id === doc?.id ? ' primary' : ''}`}
                onClick={() => setShown(d.id)}
              >
                {d.label}
              </button>
            ))}
          </span>
        ) : (
          <span>{doc?.label ?? title}</span>
        )}
        {doc ? <a className="button tiny" href={doc.href} target="_blank" rel="noreferrer">เปิดเต็มจอ</a> : null}
      </div>
      {!doc ? (
        <div className="slip-empty">{empty}</div>
      ) : isImage ? (
        <img className="bl-edit-file" src={doc.href} alt={doc.fileName} />
      ) : (
        // key: เปลี่ยนไฟล์แล้วต้องสร้างตัวดู PDF ใหม่ บางเบราว์เซอร์ไม่โหลดตาม data ที่เปลี่ยน
        <object key={doc.href} className="bl-edit-file" data={doc.href} type="application/pdf">
          <p className="slip-empty">
            เบราว์เซอร์นี้แสดง PDF ในหน้าไม่ได้ ·{' '}
            <a href={doc.href} target="_blank" rel="noreferrer">เปิดในแท็บใหม่</a>
          </p>
        </object>
      )}
    </div>
  );
}
