import { requireUserReady } from '@/lib/auth';
import { aiConfigured } from '@/lib/read-ai';
import { shipmeConfigured } from '@/lib/shipme-client';
import { ttnConfigured } from '@/lib/ttn';
import { TransportRequestImport } from '@/components/TransportRequestImport';
import { boardPath } from '@/lib/transport-request/board';

export const dynamic = 'force-dynamic';

/**
 * Head Officer — ส่งแพลนลากตู้จาก Transport Request เข้าหน้ากลางแพลนลากตู้ KOLA (/tr/plan/<key>) เป็น Waiting
 * (ชั่วคราว ระหว่างที่ KOLA ยังส่งแพลนเองไม่ได้) · ERP SHIPME + ERP TTN ได้แพลนเมื่อกด Confirm ที่หน้ากลาง แล้วปลายทางกดรับทราบ
 * สเปก: docs/SHIPME-TRANSPORT-REQUEST.md · docs/superpowers/specs/2026-12-08-plan-hub-design.md (root)
 */
export default async function HeadTransportRequestPage() {
  await requireUserReady(['NAMKANG']);
  return (
    <>
      <div className="page-head">
        <h1>ส่ง Transport Request → SHIPME <span className="badge neutral">ชั่วคราว</span></h1>
        <p>
          อ่านชีต / รูปตาราง / ข้อความ · จับคู่กับงานใน KOLA · ตรวจกับ SHIPME แล้ว<b>ส่งเข้าหน้าแพลนกลาง</b> (สถานะ Waiting) ·
          วันที่ของงาน = คอลัมน์ TRANSPORT
        </p>
        <p>
          ชุดที่พร้อมจริงกด <b>Confirm</b> ที่หน้าแพลนกลาง แพลนจึงไปรอที่ ERP SHIPME และ ERP TTN —
          ทีม SHIPME และ Sale KOLA (TTN) กด <b>รับทราบ</b> แพลนของปลายทางจึงปรับให้ตรงกับ KOLA · ดูว่าใครรับทราบแล้วในประวัติด้านล่าง
        </p>
        {boardPath() ? (
          <p>
            <a href={boardPath()} target="_blank" rel="noreferrer">🗂 หน้าแพลนกลาง (Confirm · คัดลอกลงชีต · เปิดการแจ้งเตือน)</a>{' '}
            — ลิงก์คงที่ เปิดดูได้ไม่ต้องล็อกอิน (SHIPME / TTN ใช้ลิงก์เดียวกัน)
          </p>
        ) : null}
      </div>
      <TransportRequestImport shipmeReady={shipmeConfigured()} ttnReady={ttnConfigured()} aiReady={aiConfigured()} />
    </>
  );
}
