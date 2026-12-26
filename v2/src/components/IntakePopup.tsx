'use client';

import { useState, type ComponentProps } from 'react';
import { IntakeQueue } from '@/components/IntakeQueue';
import { IntakeWindow, useAskBeforeClose } from '@/components/IntakeWindow';

type Props = Omit<ComponentProps<typeof IntakeQueue>, 'sourceType' | 'onLeft' | 'requestNames'>;

/** หน้าต่าง popup ของ Arrival notice upload — เปิดทับหน้า Pending jobs · ไฟล์ทั้งคิวกับค่าที่กรอกอยู่ในหน้าต่างนี้ */
export function IntakePopup(props: Props) {
  return (
    <IntakeWindow title="Arrival notice upload">
      <Queue {...props} />
    </IntakeWindow>
  );
}

function Queue(props: Props) {
  const [left, setLeft] = useState(0);
  useAskBeforeClose(left
    ? `ยังไม่ได้บันทึกอีก ${left} ใบ ปิดหน้าต่างเลยไหม?\nไฟล์ที่เลือกและข้อมูลที่กรอกไว้จะหายไป` : '');
  return (
    <div className="intake-popup-scroll">
      <IntakeQueue {...props} sourceType="AN" onLeft={setLeft} requestNames />
    </div>
  );
}
