import { requireUserReady } from '@/lib/auth';
import { TtnTestImport } from '@/components/TtnTestImport';

export const dynamic = 'force-dynamic';

/**
 * Head Officer — ทดสอบส่งแพลนลากตู้เข้า ERP TTN (ชั่วคราว) · สเปก: docs/TTN-TEST-PLAN.md
 * ขั้นตอนเดียวกับ ส่ง Transport Request → SHIPME (อ่านชีต Transport Request → จับคู่งาน KOLA → ส่ง) แต่ส่งเป็นงานทดสอบเข้า ERP TTN
 */
export default async function TtnTestPage() {
  await requireUserReady(['NAMKANG']);
  return (
    <>
      <div className="page-head">
        <h1>ทดสอบส่งแพลน → ERP TTN <span className="badge neutral">ชั่วคราว</span></h1>
        <p>
          อ่านชีต Transport Request ตามวันที่ TRANSPORT · จับคู่กับงานใน KOLA · ติ๊กแถวแล้ว<b>ส่งทดสอบ</b> — งานไปที่หน้า Sale KOLA ของ ERP TTN ติดป้าย &quot;ทดสอบ&quot;
          {' '}· <b>ไม่บันทึกอะไรใน KOLA</b> ไม่ส่ง SHIPME ไม่แจ้ง LINE · สั่งลากจริงยังทำที่เมนู Transport Request ตามเดิม
        </p>
        <p>
          เมนูนี้ส่งตรง มีผลที่ TTN ทันที (ใช้ลองส่ง / ส่งซ้ำเฉพาะแถว) · การส่งแพลนประจำวันพร้อมเพิ่ม / ลดให้ใช้เมนู{' '}
          <a href="/nam/transport-request">ส่ง Transport Request</a> — กดครั้งเดียวไปทั้ง SHIPME และ TTN แล้วรอปลายทางกดรับทราบ
        </p>
      </div>
      <TtnTestImport />
    </>
  );
}
