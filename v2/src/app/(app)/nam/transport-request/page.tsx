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
        {boardPath() ? (
          <div className="tr-board-cta">
            <a className="button primary tr-board-btn" href={boardPath()} target="_blank" rel="noreferrer">
              🗂 เปิดหน้าแพลนกลาง <small>Confirm · คัดลอกลงชีต · เปิดการแจ้งเตือน</small>
            </a>
            <span className="tr-hint">ลิงก์คงที่ เปิดดูได้ไม่ต้องล็อกอิน (SHIPME / TTN ใช้ลิงก์เดียวกัน)</span>
          </div>
        ) : null}
      </div>
      <TransportRequestImport shipmeReady={shipmeConfigured()} ttnReady={ttnConfigured()} aiReady={aiConfigured()} />
    </>
  );
}
