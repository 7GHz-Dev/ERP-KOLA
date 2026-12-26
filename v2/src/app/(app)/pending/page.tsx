import Link from 'next/link';
import { requireUserReady } from '@/lib/auth';
import { PendingView } from '@/components/PendingView';

export const dynamic = 'force-dynamic';

/** Pending jobs ของ Import Officer (PAINT) — งาน Other cargo (MO / TO) ไม่อยู่ที่นี่ Head Officer ทำเองที่หน้า Other job */
export default async function PendingPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireUserReady(['PAINT']);
  return (
    <PendingView
      mode="paint"
      basePath="/pending"
      title="Pending jobs"
      subtitle="BL → Final Invoice → Draft ใบขน → เตรียมเอกสารเดิน E (คำร้อง → รวมชุด → ส่งมอบคนเดินเอกสาร)"
      actions={(
        <>
          <Link className="button" href="/intake/an?tab=import">นำเข้า Shipment Detail</Link>
          <Link className="button" href="/intake/an?tab=attach">แนบไฟล์ AN/BL เข้างาน</Link>
          {/* เปิดเป็น popup ทับหน้านี้ — @drawer/(.)an-upload */}
          <Link className="button primary" href="/an-upload">+ Arrival notice upload</Link>
        </>
      )}
      searchParams={await searchParams}
    />
  );
}
