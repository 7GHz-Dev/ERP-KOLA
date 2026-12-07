import { requireUserReady } from '@/lib/auth';
import { loadSheetAudit } from '@/lib/sheet-audit/load';
import { SheetAudit } from '@/components/SheetAudit';

export const dynamic = 'force-dynamic';

/**
 * ตรวจข้อมูลกับชีต Transport Request — ADMIN เท่านั้น
 * เทียบงานทุกงานใน ERP KOLA (ที่ยังไม่เก็บเข้าคลัง) กับชีตทั้งแผ่น ทั้ง 2 ไฟล์ ไม่ผูกกับวันลาก
 * อ่านอย่างเดียวทั้งสองฝั่ง · อ่านชีตสดทุกครั้งที่เปิดหน้า · กติกาการเทียบอยู่ที่ lib/sheet-audit/rules.ts
 */
export default async function SheetAuditPage() {
  await requireUserReady(['ADMIN']);
  const data = await loadSheetAudit();
  return (
    <>
      <div className="page-head">
        <h1>ตรวจข้อมูลกับชีต Transport Request <span className="badge neutral">อ่านอย่างเดียว</span></h1>
        <p>
          เทียบงานทุกงานใน ERP KOLA กับชีตทั้งแผ่น (MSFZ + TRANSIT) ราย BL — เลขตู้ · จำนวนตู้ · ETA · สายเรือ · เรือ · ชิปเปอร์ · ท่า · UNIT · น้ำหนัก · ประเภท · ลูกค้า · NOTIFY
          · ไม่เทียบวันลากและเลขใบขน · ไม่แก้ข้อมูลทั้งสองฝั่ง
        </p>
      </div>
      <SheetAudit data={data} />
    </>
  );
}
