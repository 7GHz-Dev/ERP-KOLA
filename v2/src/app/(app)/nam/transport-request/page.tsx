import { requireUserReady } from '@/lib/auth';
import { aiConfigured } from '@/lib/read-ai';
import { shipmeConfigured } from '@/lib/shipme-client';
import { TransportRequestImport } from '@/components/TransportRequestImport';
import { boardKey } from '@/lib/transport-request/board';

export const dynamic = 'force-dynamic';

/**
 * Head Officer — ส่ง Transport Request เข้าตารางขนส่ง / แพลนงานของ ERP SHIPME (ชั่วคราว ระหว่างที่ KOLA ยังส่งแพลนเองไม่ได้)
 * สเปก: docs/SHIPME-TRANSPORT-REQUEST.md
 */
export default async function HeadTransportRequestPage() {
  const user = await requireUserReady(['NAMKANG']);
  return (
    <>
      <div className="page-head">
        <h1>ส่ง Transport Request → SHIPME <span className="badge neutral">ชั่วคราว</span></h1>
        <p>
          อ่านรูปตารางหรือข้อความจากชีต · จับคู่กับงานใน KOLA · ตรวจกับ SHIPME แล้วส่งเข้าตารางขนส่งและแพลนงาน ·
          วันที่ของงาน = คอลัมน์ TRANSPORT
        </p>
        {(process.env.SESSION_SECRET ?? '').length >= 32 ? (
          <p>
            <a href={`/tr/plan/${boardKey()}`} target="_blank" rel="noreferrer">🗂 หน้าแพลนรวมรายวันสำหรับคัดลอกลงชีต</a>{' '}
            — ลิงก์คงที่ เปิดได้ไม่ต้องล็อกอิน (อยู่ท้ายข้อความ LINE แจ้งเตือนทุกครั้ง)
          </p>
        ) : null}
      </div>
      <TransportRequestImport shipmeReady={shipmeConfigured()} aiReady={aiConfigured()} isAdmin={user.role === 'ADMIN'} />
    </>
  );
}
