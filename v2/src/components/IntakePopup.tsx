'use client';

import { useEffect, useState, type ComponentProps } from 'react';
import { useRouter } from 'next/navigation';
import { IntakeQueue } from '@/components/IntakeQueue';

/**
 * หน้าต่าง popup ของ Arrival notice upload — เปิดทับหน้า Pending jobs
 *
 * ปิดได้จากปุ่มเท่านั้น กดพื้นหลังหรือ Esc ไม่ปิด เพราะไฟล์ทั้งคิวกับค่าที่กรอกอยู่ในหน้าต่างนี้
 * เผลอกดครั้งเดียวต้องเลือกไฟล์ใหม่หมด
 */
export function IntakePopup(props: Omit<ComponentProps<typeof IntakeQueue>, 'sourceType' | 'onLeft' | 'requestNames'>) {
  const router = useRouter();
  const [left, setLeft] = useState(0);

  // ล็อกไม่ให้หน้าหลังเลื่อนตามตอนหน้าต่างเปิดอยู่
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, []);

  const close = () => {
    if (left && !window.confirm(`ยังไม่ได้บันทึกอีก ${left} ใบ ปิดหน้าต่างเลยไหม?\nไฟล์ที่เลือกและข้อมูลที่กรอกไว้จะหายไป`)) return;
    router.back();
  };

  return (
    <div className="drawer-root">
      <div className="drawer-backdrop" style={{ cursor: 'default' }} />
      <section className="intake-popup" role="dialog" aria-modal="true" aria-label="Arrival notice upload">
        <header className="drawer-header">
          <h2>Arrival notice upload</h2>
          <div className="drawer-nav">
            <button type="button" className="button tiny" onClick={close}>ปิดหน้าต่าง ×</button>
          </div>
        </header>
        <div className="intake-popup-body">
          <div className="intake-popup-scroll">
            <IntakeQueue {...props} sourceType="AN" onLeft={setLeft} requestNames />
          </div>
        </div>
      </section>
    </div>
  );
}
