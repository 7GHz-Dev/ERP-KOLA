import { notFound } from 'next/navigation';
import { requireUserReady, roleAllows } from '@/lib/auth';
import { NAME_REQUEST_APPROVERS } from '@/lib/name-request';
import { isOtherCargo } from '@/lib/other-cargo';
import Link from 'next/link';
import { IntakeQueue } from '@/components/IntakeQueue';
import { ShipmentImport } from '@/components/ShipmentImport';
import { AttachArrival } from '@/components/AttachArrival';
import { Tabs } from '@/components/JobTable';
import { submitIntake } from '@/lib/actions/intake';
import { importShipmentCsv, previewShipmentCsv } from '@/lib/actions/shipment-import';
import { attachArrivalFile, attachableBls } from '@/lib/actions/attach-arrival';
import { intakeSetup } from '@/lib/queries/intake-setup';

export const dynamic = 'force-dynamic';

/*
 * ทางเข้าของการรับงาน เรียงตามลำดับที่คนใช้จริง
 *
 * แท็บแรกรับงานจากไฟล์ AN/BL โดยตรง — ไฟล์มาก่อน งานตามมา เลือกกี่ไฟล์ก็ได้ ตรวจและบันทึกทีละใบ
 * สองแท็บหลังเป็นทางเลือกสำหรับงานที่คีย์ไว้ในตาราง Excel แล้ว — ข้อมูลมาก่อน ไฟล์ตามมาทีหลัง
 * แยกเป็นสองขั้นเพราะไฟล์ PDF ของงานเก่ามักหาไม่ครบในคราวเดียว
 */
const TABS = [
  { key: 'one', label: 'อัปโหลด PDF' },
  { key: 'import', label: 'นำเข้า Shipment Detail' },
  { key: 'attach', label: 'แนบไฟล์ AN/BL เข้างาน' },
];

const HEAD: Record<string, string> = {
  one: 'เลือก PDF ได้หลายไฟล์ → ระบบอ่านข้อมูลและเติมฟอร์ม → ตรวจสอบทีละใบ → บันทึกแล้วไปใบถัดไปเอง',
  import: 'เลือกไฟล์ตารางงาน (Excel หรือ .csv) → ระบบตรวจทั้งแผ่นให้ดูก่อน → ยืนยันนำเข้าทีเดียว',
  attach: 'เลือก PDF หลายไฟล์ → ระบบจับคู่กับ BL ที่มีในระบบให้เอง → ตรวจ → แนบทีเดียว',
};

export default async function IntakePage({
  params, searchParams,
}: {
  params: Promise<{ source: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { source } = await params;
  if (source !== 'an' && source !== 'bl') notFound();
  const sourceType = source === 'an' ? 'AN' : 'BL';
  /*
   * Arrival notice upload เป็นงานของ Import Officer (PAINT)
   * BL Waiting Confirm เปิดให้ Senior / Head Officer ด้วย — เพิ่มงานจากปุ่มในหน้า Waiting list
   * ทุกคนใช้ได้แค่รับจากไฟล์ PDF ส่วนนำเข้า Shipment Detail กับแนบไฟล์ AN/BL เข้างาน ADMIN ทำได้คนเดียว (เมนู SYSTEM)
   */
  const query = await searchParams;
  /*
   * ?jobType=MO|TO — เปิดจากหน้า Other job ของ Head Officer: ตั้ง Job Type ให้ตั้งแต่ต้น
   * Head Officer รับ AN ได้เฉพาะทางนี้ (งาน Other cargo) ฝั่งเซิร์ฟเวอร์ตรวจซ้ำตอนบันทึก
   */
  const otherType = typeof query.jobType === 'string' && isOtherCargo(query.jobType) ? query.jobType.toUpperCase() : '';
  const user = await requireUserReady(
    sourceType === 'BL' ? ['PAINT', 'FAH', 'NAMKANG'] : otherType ? ['PAINT', 'NAMKANG'] : ['PAINT'],
  );
  // เลือกแท็บจากสิทธิ์ ฝั่งเซิร์ฟเวอร์ของสองแท็บหลังตรวจ ADMIN ซ้ำอีกรอบ
  const tabs = user.role === 'ADMIN' ? TABS : TABS.filter((t) => t.key === 'one');
  const tabParam = query.tab;
  const tab = typeof tabParam === 'string' && tabs.some((t) => t.key === tabParam) ? tabParam : 'one';

  /*
   * แบบร่างพื้นที่อ่านค่าที่ผู้ดูแลตั้งไว้ที่ /master/parse-template
   * ส่งลงไปให้ฝั่งเบราว์เซอร์ เพราะการอ่าน PDF ทั้งหมดทำในเบราว์เซอร์
   * ไฟล์จึงยังไม่ถูกส่งขึ้นเซิร์ฟเวอร์จนกว่าผู้ใช้จะกดบันทึก เหมือนเดิม
   */
  const { options, defaults, templates } = await intakeSetup();

  /*
   * รายการ BL ดึงเฉพาะตอนเปิดแท็บแนบไฟล์
   * เป็น query ที่ไล่ทุก BL ของทุกงานที่ยังไม่เข้ากรุ ซึ่งไม่ควรวิ่งตอนเปิดแท็บอื่น
   */
  const blChoices = tab === 'attach' ? await attachableBls() : [];

  // เปิดจากหน้า Other job → Job Type ตั้งต้นเป็น MO / TO แทน MU
  if (otherType) defaults.jobTypeId = options.jobTypes.find((t) => t.code?.toUpperCase() === otherType)?.id ?? defaults.jobTypeId;
  const backTo = otherType
    ? { href: `/other/${otherType === 'MO' ? 'msfz' : 'transit'}`, label: '← กลับไป Other cargo' }
    : sourceType === 'BL' ? { href: '/waiting-list', label: '← กลับไป Waiting list' }
      : { href: '/pending', label: '← กลับไป Pending jobs' };


  return (
    <>
      <div className="page-head">
        <h1>{sourceType === 'AN' ? 'Arrival notice upload' : 'BL Waiting Confirm'}</h1>
        <p>
          {HEAD[tab]}
          {' · '}<Link href={backTo.href}>{backTo.label}</Link>
        </p>
      </div>

      {tabs.length > 1 ? (
        <Tabs basePath={`/intake/${source}`} items={tabs} active={tab} carry={otherType ? { jobType: otherType } : undefined} />
      ) : null}

      {tab === 'attach' ? (
        <AttachArrival
          sourceType={sourceType}
          choices={blChoices}
          templates={templates}
          action={attachArrivalFile}
        />
      ) : tab === 'import' ? (
        <ShipmentImport preview={previewShipmentCsv} confirm={importShipmentCsv} />
      ) : (
        <IntakeQueue
          sourceType={sourceType}
          templates={templates}
          options={options}
          defaults={defaults}
          action={submitIntake}
          // Arrival notice upload ขออนุมัติเสมอ · หน้าอื่นเฉพาะคนที่อนุมัติเองไม่ได้
          requestNames={(sourceType === 'AN' && !otherType) || !roleAllows(user.role, NAME_REQUEST_APPROVERS)}
        />
      )}
    </>
  );
}
