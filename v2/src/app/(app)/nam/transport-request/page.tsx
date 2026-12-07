import { requireUserReady } from '@/lib/auth';
import { aiConfigured } from '@/lib/read-ai';
import { shipmeConfigured } from '@/lib/shipme-client';
import { ttnConfigured } from '@/lib/ttn';
import { TransportRequestImport } from '@/components/TransportRequestImport';
import { boardKey } from '@/lib/transport-request/board';

export const dynamic = 'force-dynamic';

/**
 * Head Officer — ส่งแพลนลากตู้จาก Transport Request ไป ERP SHIPME (ตารางขนส่ง / แพลนงาน) + ERP TTN (Sale KOLA) ในการกดครั้งเดียว
 * (ชั่วคราว ระหว่างที่ KOLA ยังส่งแพลนเองไม่ได้) · KOLA เก็บรอบการส่ง ปลายทางกดรับทราบแล้วแพลนจึงเปลี่ยน · สเปก: docs/SHIPME-TRANSPORT-REQUEST.md
 */
export default async function HeadTransportRequestPage() {
  const user = await requireUserReady(['NAMKANG']);
  return (
    <>
      <div className="page-head">
        <h1>ส่ง Transport Request → SHIPME <span className="badge neutral">ชั่วคราว</span></h1>
        <p>
          อ่านชีต / รูปตาราง / ข้อความ · จับคู่กับงานใน KOLA · ตรวจกับ SHIPME แล้ว<b>กดส่งครั้งเดียวไปทั้ง ERP SHIPME และ ERP TTN</b> ·
          วันที่ของงาน = คอลัมน์ TRANSPORT
        </p>
        <p>
          แพลนเพิ่ม / ลด / แก้ / เลื่อนวันหลังส่ง: KOLA เก็บเป็นรอบ แจ้งกลุ่ม LINE แล้วไปรอที่ปลายทาง —
          ทีม SHIPME และ Sale KOLA (TTN) กด <b>รับทราบ</b> แพลนของปลายทางจึงปรับให้ตรงกับ KOLA · ดูว่าใครรับทราบแล้วในประวัติด้านล่าง
        </p>
        {(process.env.SESSION_SECRET ?? '').length >= 32 ? (
          <p>
            <a href={`/tr/plan/${boardKey()}`} target="_blank" rel="noreferrer">🗂 หน้าแพลนรวมรายวันสำหรับคัดลอกลงชีต</a>{' '}
            — ลิงก์คงที่ เปิดได้ไม่ต้องล็อกอิน (อยู่ท้ายข้อความ LINE แจ้งเตือนทุกครั้ง)
          </p>
        ) : null}
      </div>
      <TransportRequestImport shipmeReady={shipmeConfigured()} ttnReady={ttnConfigured()} aiReady={aiConfigured()} isAdmin={user.role === 'ADMIN'} />
    </>
  );
}
