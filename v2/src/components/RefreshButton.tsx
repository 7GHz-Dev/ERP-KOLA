'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';

/** โหลดข้อมูลหน้าใหม่จากเซิร์ฟเวอร์ (ไม่รีโหลดทั้งหน้า) · stamp = เวลาที่ข้อมูลชุดนี้ถูกดึง */
export function RefreshButton({ stamp }: { stamp: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <span className="trc-note" role="status">{pending ? 'กำลังโหลดรายการล่าสุด…' : `ข้อมูล ณ ${stamp}`}</span>
      <button type="button" className="trc-btn primary" disabled={pending} onClick={() => start(() => router.refresh())}>
        🔄 รีเฟรช
      </button>
    </div>
  );
}
