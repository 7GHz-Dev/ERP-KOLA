'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

/** ฟอร์มข้างในบอกหน้าต่างว่ามีอะไรค้างอยู่ — ข้อความที่ถามก่อนปิด (ว่าง = ปิดได้เลย) */
const LeaveContext = createContext<(ask: string) => void>(() => {});

/** ใช้ในฟอร์มที่อยู่ในหน้าต่าง — ฟอร์มเดียวกันเปิดเป็นหน้าเต็มก็ได้ (ไม่มีหน้าต่างครอบ = ไม่ทำอะไร) */
export function useAskBeforeClose(ask: string) {
  const setAsk = useContext(LeaveContext);
  useEffect(() => {
    setAsk(ask);
    return () => setAsk('');
  }, [ask, setAsk]);
}

/**
 * กรอบหน้าต่างของงานใส่ข้อมูล BL — Arrival notice upload · แก้ข้อมูล BL · ตรวจก่อนอนุมัติ ใช้กรอบเดียวกัน
 * ขนาดและตำแหน่งจึงเท่ากันทุกหน้าต่าง (ดู .intake-popup)
 *
 * ปิดได้จากปุ่มเท่านั้น กดพื้นหลังหรือ Esc ไม่ปิด เผลอกดครั้งเดียวค่าที่กรอกไว้หายหมด
 * escCloses — หน้าต่างอ่านอย่างเดียว ไม่มีอะไรให้หาย
 */
export function IntakeWindow({ title, meta, escCloses = false, children }: {
  title: string;
  meta?: string;
  escCloses?: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [ask, setAsk] = useState('');

  // ล็อกไม่ให้หน้าหลังเลื่อนตามตอนหน้าต่างเปิดอยู่
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, []);

  useEffect(() => {
    if (!escCloses) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      // กล่องยืนยันที่เปิดซ้อนอยู่รับ Esc ของตัวเอง
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) router.back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [escCloses, router]);

  return (
    <div className="drawer-root">
      <div className="drawer-backdrop" style={{ cursor: 'default' }} />
      <section className="intake-popup" role="dialog" aria-modal="true" aria-label={title}>
        <header className="drawer-header">
          <h2>{title}</h2>
          <div className="drawer-nav">
            {meta ? <span>{meta}</span> : null}
            <button type="button" className="button tiny" onClick={() => { if (!ask || window.confirm(ask)) router.back(); }}>
              ปิดหน้าต่าง ×
            </button>
          </div>
        </header>
        <div className="intake-popup-body">
          <LeaveContext.Provider value={setAsk}>{children}</LeaveContext.Provider>
        </div>
      </section>
    </div>
  );
}
