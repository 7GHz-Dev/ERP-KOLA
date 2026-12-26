import { requireUserReady } from '@/lib/auth';
import { readParams, surrenderBadge } from '@/lib/columns';
import { JobTable, Tabs, FileChip, type Column } from '@/components/JobTable';
import {
  ConfirmCustomerButton, RequestEditButton, SurrenderForm, UploadForm,
} from '@/components/ActionForms';
import { ClientInChargeCell } from '@/components/ClientInChargeCell';
import { BulkBar, PickAllBox, PickBox } from '@/components/BulkBar';
import { confirmCustomerInfoMany } from '@/lib/actions/jobs';
import { listJobs, QUEUE } from '@/lib/queries/jobs';
import { listMaster } from '@/lib/queries/master';

export const dynamic = 'force-dynamic';
const TABS = [
  { key: 'wait', label: 'รออัปเดต/อัปโหลด' },
  { key: 'done', label: 'อัปเดต/อัปโหลดแล้ว' },
];
const SEARCH_KEYS = ['shipper', 'blNo', 'consignee', 'person'];

export default async function NamCustomerPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireUserReady(['NAMKANG']);
  const { one, search, sortBy, sortDir, carry } = readParams(await searchParams, SEARCH_KEYS);
  const tab = TABS.some((t) => t.key === one('tab')) ? one('tab') : 'wait';

  const [{ rows, total }, peopleRows] = await Promise.all([
    listJobs({ where: QUEUE.namCustomer(tab as 'wait' | 'done'), search, sortBy, sortDir }),
    listMaster('people'),
  ]);
  const people = peopleRows
    // ชื่อที่งานใช้อยู่ต้องยังแสดง แม้ถูกปิดหรือยังรออนุมัติ
    .filter((p) => p.isActive || rows.some((r) => r.personId === p.id))
    .map((p) => ({ id: p.id, code: p.code, name: p.name }));

  const done = tab === 'done';

  const columns: Column[] = [
    // ติ๊กหลายงานแล้วยืนยันทีเดียว — เฉพาะงานที่ข้อมูลครบ (Client in Charge · Invoice สินค้า · Surrender)
    ...(done ? [] : [{
      label: '', kind: 'actions' as const, className: 'col-pick',
      header: <PickAllBox />,
      render: (r: (typeof rows)[number]) => (r.personId && r.currentFiles?.INVOICE_GOODS && r.surrenderStatus !== 'PENDING'
        ? <PickBox id={r.id} /> : null),
    }]),
    {
      // อยู่ต้นตารางถัดจากคอลัมน์ No. เพราะเป็นสิ่งแรกที่ NAMKANG ต้องกรอก
      label: 'Client in Charge', searchKey: 'person', kind: 'wrap', className: 'col-client',
      render: (r) => (
        <ClientInChargeCell jobId={r.id} personId={r.personId} people={people} disabled={done} />
      ),
    },
    { label: 'Shipper', searchKey: 'shipper', render: (r) => r.shipperName ?? '-' },
    { label: 'BL No.', searchKey: 'blNo', sortKey: 'blNo', className: 'col-bl', render: (r) => r.blNo ?? '-' },
    { label: 'Consignee', searchKey: 'consignee', render: (r) => r.consigneeName ?? '-' },
    {
      // รับได้ทั้ง PDF · รูป · Excel · Word
      label: 'Invoice สินค้า', kind: 'wrap', className: 'col-file',
      render: (r) => {
        const file = r.currentFiles?.INVOICE_GOODS;
        return (
          <div className="file-cell">
            <FileChip file={file} />
            {/* ยืนยันแล้วล็อกไฟล์ไว้ ต้องขออนุมัติก่อนจึงแก้ได้ */}
            {done ? null : (
              <UploadForm jobId={r.id} category="INVOICE_GOODS"
                label={file ? 'เปลี่ยนไฟล์' : 'อัปโหลด'} />
            )}
          </div>
        );
      },
    },
    {
      label: 'สถานะ Surrender', kind: 'actions',
      render: (r) => (
        <div className="row-actions">
          {surrenderBadge(r.surrenderStatus)}
          {/*
            ยืนยันข้อมูลไปแล้วแต่ Surrender ยังไม่เคลียร์ (มีปัญหา) ต้องอัปเดตต่อได้
            ไม่งั้นงานค้างแท็บ "รอ Surrender" ของ Upload Invoice of D/O ตลอด · เคลียร์แล้วจึงล็อก
          */}
          {done && r.surrenderStatus === 'CLEARED' ? null : <SurrenderForm jobId={r.id} current={r.surrenderStatus} confirmed={done} />}
        </div>
      ),
    },
    {
      label: done ? 'จัดการ' : 'ยืนยันข้อมูล', kind: 'actions',
      render: (r) => {
        // แถบที่ยืนยันแล้วแก้อะไรไม่ได้ เหลือทางเดียวคือขออนุมัติแก้ไข
        if (done) return <RequestEditButton jobId={r.id} />;
        const missing: string[] = [];
        if (!r.personId) missing.push('Client in Charge');
        if (!r.currentFiles?.INVOICE_GOODS) missing.push('Invoice สินค้า');
        if (r.surrenderStatus === 'PENDING') missing.push('สถานะ Surrender');
        return (
          <ConfirmCustomerButton
            jobId={r.id}
            missing={missing}
            confirmed={Boolean(r.customerConfirmedAt)}
          />
        );
      },
    },
  ];

  const table = (
        <JobTable
        basePath="/nam/customer"
        columns={columns}
        rows={rows} total={total} carry={{ ...carry, tab }} sortBy={sortBy} sortDir={sortDir}
        empty={done ? 'ยังไม่มีงานที่ยืนยันข้อมูลแล้ว' : 'ไม่มีงานรออัปเดต'}
        hint="Invoice สินค้ารับได้ทั้ง PDF · รูป · Excel · Word · ครบสามอย่างแล้วจึงยืนยันได้ · ติ๊กหลายงานแล้วยืนยันทีเดียวได้"
      />
  );

  return (
    <>
      <div className="page-head">
        <h1>Upload cargo Invoice</h1>
        <p>Client in Charge · Invoice สินค้า · สถานะ Surrender อัปเดตแยกทีละอย่างได้ · ครบทั้งสามอย่างแล้วกดยืนยันข้อมูล งานจึงย้ายไปแท็บ อัปเดต/อัปโหลดแล้ว</p>
      </div>
      <Tabs basePath="/nam/customer" items={TABS} active={tab} carry={carry} />
      {done ? table : (
        <BulkBar
          action={confirmCustomerInfoMany}
          idName="jobIds"
          label="ยืนยันข้อมูล {n} รายการ"
          confirmText="ยืนยันข้อมูล {n} รายการใช่ไหม · ยืนยันแล้วแก้ไขต้องขออนุมัติ"
        >
          {table}
        </BulkBar>
      )}
    </>
  );
}
