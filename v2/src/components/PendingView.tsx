import { col, draftBadge, readParams } from '@/lib/columns';
import { JobTable, Tabs, ApprovalBadge, FileChip, type Column } from '@/components/JobTable';
import {
  DraftActions, EofficeRequestForm, FileCustomsForm, MergeEofficeButton,
  RequestApproval, ShowReason, SubmitDraftForReview, UploadForm, DeleteJob } from '@/components/ActionForms';
import { DraftLocalLaunch, SubmitDraftLocal } from '@/components/DraftLocalRun';
import { signedColumns } from '@/components/SignedColumns';
import { BulkBar, PickAllBox, PickBox } from '@/components/BulkBar';
import { requestApprovalMany } from '@/lib/actions/jobs';
import { handoverEoffice } from '@/lib/actions/eoffice-handover';
import { deleteJobs } from '@/lib/actions/job-delete';
import Link from 'next/link';
import { sql } from 'drizzle-orm';
import { jobs } from '@/db/schema';
import { hasArrivalFiles, listJobs, otherQueue, QUEUE, type JobRow } from '@/lib/queries/jobs';
import { queueCounts } from '@/lib/queries/dashboard';
import { nameRequestMessage, type JobNameRequest } from '@/lib/name-request';
import { nameRequestsOfJobs } from '@/lib/queries/name-request';
import { DRAFT_WORKER_MODE, onlineWorkers } from '@/lib/worker-status';
import { DraftWorkerBar } from '@/components/DraftWorkerBar';

/**
 * ตารางงานคงค้างแบบแท็บตามขั้น — ใช้สองที่
 *   mode 'paint'      Pending jobs ของ Import Officer (PAINT) · ไม่รวมงาน Other cargo
 *   mode 'MO' / 'TO'  Other cargo ของ Head Officer — งานประเภทนั้นเท่านั้น ทำเองทั้งเส้น
 *                     ส่ง AN / FN แล้วอนุมัติอัตโนมัติ · ไม่มีแท็บย่อย "รออนุมัติ" · ขั้น Draft บันทึกเลขใบขนเอง
 *                     มีแท็บ 5 Submit (Signed) E-office ต่อท้าย (แทนหน้า Upload ชุดปล่อยของ PAINT)
 */
export type PendingMode = 'paint' | 'MO' | 'TO';

/*
 * Import Officer — ไม่มีขั้นอนุมัติ Final Invoice แล้ว (ทีมขอ)
 * แท็บ 2 ทำ Final Invoice → สร้าง Draft → ได้ Ref No. → ส่งให้ Senior Officer ตรวจ ในแถวเดียว
 * ส่งแล้วงานไปอยู่หน้า Submit import decl. ของ Senior Officer · แท็บ Draft ใบขนแยกจึงไม่มีแล้ว
 */
const TABS = [
  { key: 'bl', label: '1. งานใส่ข้อมูล BL' },
  { key: 'fn', label: '2. Final Invoice & Draft ใบขน' },
  { key: 'edoc', label: '3. เตรียมเอกสารเดิน E' },
];
/* Other cargo (Head Officer ทำเองทั้งเส้น) ยังเป็นขั้นเดิม */
const OTHER_TABS = [
  { key: 'bl', label: '1. งานใส่ข้อมูล BL' },
  { key: 'fn', label: '2. Final Invoice' },
  { key: 'draft', label: '3. Draft ใบขน' },
  { key: 'edoc', label: '4. เตรียมเอกสารเดิน E' },
  { key: 'signed', label: '5. Submit (Signed) E-office' },
];

const SEARCH_KEYS = ['person', 'shipper', 'blNo', 'consignee', 'refNo', 'entryNo'];

/*
 * ตัวกรองตามไฟล์เอกสารต้นเรื่อง (Arrival Notice / BL)
 *
 * "ทั้งหมด" อยู่หน้าสุดเพราะเป็นค่าตั้งต้น ปุ่มที่กำลังเลือกอยู่จึงไล่จากซ้ายไปขวา
 * ตามลำดับที่คนใช้ — ดูทั้งหมดก่อน แล้วค่อยแยกดูว่าใบไหนยังขาดไฟล์
 */
const FILE_FILTERS = [
  { key: 'all', label: 'ทั้งหมด' },
  { key: 'no', label: 'ไม่มีไฟล์' },
  { key: 'yes', label: 'มีไฟล์' },
] as const;

/*
 * แท็บ 2 Final Invoice & Draft ใบขน (Import Officer) — กรองว่าแต่ละงานทำถึงไหนแล้ว
 *   FN Invoice  Complete = มีไฟล์ Final Invoice (ฉบับปัจจุบัน)
 *   Draft ใบขน  Complete = สร้าง Draft ใน NETBAY ได้ Ref No. แล้ว
 *               (กำลังสร้าง · สร้างไม่สำเร็จ · Senior Officer ตีกลับ = Not Complete เพราะยังต้องทำต่อ)
 * สองตัวกรองใช้ร่วมกันได้ เช่น FN Complete + Draft Not Complete = งานที่พร้อมกดสร้าง Draft
 */
const DONE_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'done', label: 'Complete' },
  { key: 'todo', label: 'Not Complete' },
] as const;
type DoneFilter = (typeof DONE_FILTERS)[number]['key'];

const fnDone = (done: boolean) =>
  sql`${done ? sql`exists` : sql`not exists`} (select 1 from files f
        where f.job_id = ${jobs.id} and f.category = 'FINAL_INVOICE' and f.is_current = true)`;
const draftDone = (done: boolean) => {
  const ok = sql`(coalesce(${jobs.draftRefNo}, '') <> '' and coalesce(${jobs.draftStatus}, '') in ('CREATED', 'SUBMITTED', 'FILED'))`;
  return done ? ok : sql`not ${ok}`;
};
const doneWhere = (filter: DoneFilter, cond: (done: boolean) => ReturnType<typeof sql>) =>
  (filter === 'all' ? [] : [cond(filter === 'done')]);

function columnsFor(
  tab: string,
  sub: 'wait' | 'approve',
  other: boolean,
  signed: Column[] = [],
  /** งานที่ใช้ชื่อซึ่งยังไม่ผ่านอนุมัติ — ส่งอนุมัติ B/L ยังไม่ได้ */
  names: Map<string, JobNameRequest[]> = new Map(),
  /** เปิดหน้าแนบไฟล์ AN/BL เข้างานได้ (ADMIN) */
  canAttach = false,
): Column[] {
  // ไม่บังคับราคาจาก Sale ที่ขั้น Draft ใบขนแล้ว (ทีมขอ)
  // งาน Other cargo กดแล้วอนุมัติทันที — ใช้คำว่า "ยืนยัน" แทน "ส่งอนุมัติ" ให้ตรงกับที่เกิดขึ้นจริง
  const sendLabel = (type: 'AN' | 'FN', rejected: boolean) =>
    (other ? (type === 'AN' ? 'ยืนยันเข้าตารางหลัก' : 'ยืนยัน Final Invoice') : rejected ? 'ส่งใหม่' : 'ส่งอนุมัติ');
  const base = [col.createdAt(), col.clientInCharge(), col.shipper(), col.blNo(),
    col.consignee(), col.eta(), col.lastDem(), col.lastDet()];

  if (tab === 'bl') {
    /*
     * ส่งอนุมัติได้ต่อเมื่อมีไฟล์ AN หรือ BL แนบแล้ว
     *
     * NAMKANG อนุมัติโดยเปิดไฟล์ดูเทียบกับข้อมูลที่คีย์ไว้ ไม่มีไฟล์ก็ไม่มีอะไรให้ตรวจ
     * ฝั่งเซิร์ฟเวอร์กันไว้อีกชั้นแล้ว ตรงนี้กันไม่ให้กดตั้งแต่แรก จะได้ไม่ต้องเจอ error
     * หลังกดไปแล้ว และบอกไปเลยว่าต้องทำอะไรต่อ
     */
    const hasFile = (r: JobRow) =>
      Boolean(r.currentFiles?.ARRIVAL_NOTICE || r.currentFiles?.BL);

    return [
      // ช่องติ๊กไว้หน้าสุด ใช้เลือกหลายรายการแล้วส่งอนุมัติทีเดียว
      ...(sub === 'wait' ? [{
        label: '', kind: 'actions' as const, className: 'col-pick',
        header: <PickAllBox />,
        // งานที่ยังไม่มีไฟล์ติ๊กไม่ได้ ไม่งั้นกด "ส่งอนุมัติทั้งหมด" แล้วจะติดเป็นใบ ๆ
        render: (r: JobRow) => (hasFile(r) && !names.has(r.id) ? <PickBox id={r.id} /> : null),
      }] : []),
      col.createdAt(), col.clientInCharge(), col.source(), col.shipper(), col.blNo(),
      col.consignee(), col.eta(), col.demDet(),
      {
        label: 'สถานะ / จัดการ', kind: 'actions',
        render: (r) => (
          <div className="row-actions">
            <ApprovalBadge status={r.anStatus} />
            {(['PENDING', 'REJECTED'] as const).map((state) => {
              const list = (names.get(r.id) ?? []).filter((n) => n.state === state);
              const labels = [...new Set(list.map((n) => n.label))].join(' · ');
              return list.length ? (
                <span key={state} className={`badge ${state === 'PENDING' ? 'pending' : 'rejected'}`} title={list.map(nameRequestMessage).join('\n')}>
                  {state === 'PENDING' ? `รออนุมัติชื่อ ${labels}` : `${labels} ไม่ผ่าน — แก้ไข`}
                </span>
              ) : null;
            })}
            <ShowReason reason={r.anStatus === 'REJECTED' ? r.anReason : null} />
            {/* ยังไม่เข้าตารางหลัก ลบได้ทั้งตอนรอส่ง และตอนส่งไปรอ Head Officer อนุมัติ */}
            {sub === 'approve' ? <DeleteJob jobId={r.id} jobNo={r.jobNo} waiting /> : null}
            {sub === 'wait' ? (
              <>
                {/*
                  เปิดเป็นแผงที่มีไฟล์ AN/BL อยู่ข้าง ๆ แทนแผงเล็กแบบเดิม
                  เป็นลิงก์จริง จึงส่งต่อและกดรีเฟรชได้
                */}
                <Link className="button tiny" href={`/bl-edit/${r.id}`}>แก้ไข</Link>
                <DeleteJob jobId={r.id} jobNo={r.jobNo} />
                {hasFile(r) && names.has(r.id) ? null : hasFile(r) ? (
                  <RequestApproval jobId={r.id} type="AN" label={sendLabel('AN', r.anStatus === 'REJECTED')} auto={other} />
                ) : other ? (
                  <span className="badge pending">ยังไม่มีไฟล์ AN/BL — แนบที่แผงสรุปงาน</span>
                ) : !canAttach ? (
                  <span className="badge pending">ยังไม่มีไฟล์ AN/BL — ให้ Admin แนบ</span>
                ) : (
                  /* บอกว่าติดอะไรและไปทำต่อที่ไหน ดีกว่าปุ่มหายไปเฉย ๆ แล้วงงว่าทำไม */
                  <Link className="badge pending file-link" href="/intake/an?tab=attach">
                    ยังไม่มีไฟล์ AN/BL — แนบก่อน
                  </Link>
                )}
              </>
            ) : null}
          </div>
        ),
      }];
  }
  if (tab === 'draft' && other) {
    /*
     * Other cargo: ไม่มีขั้นส่งให้ Senior Officer ตรวจ — สร้าง Draft แล้วบันทึกเลขใบขนเองต่อได้เลย
     * ได้เลขแล้วงานย้ายไปแท็บ 4 เตรียมเอกสารเดิน E
     */
    return [...base, col.refNo(),
      {
        label: 'สถานะ / จัดการ', kind: 'actions',
        render: (r) => (
          <div className="row-actions">
            {draftBadge(r)}
            <ShowReason reason={r.draftStatus === 'HUB_ERROR' ? r.draftRejectReason : null} />
            {r.draftStatus === 'SENT_TO_HUB' && r.draftTaskId ? <DraftLocalLaunch jobId={r.id} taskId={r.draftTaskId} /> : null}
            {r.draftStatus !== 'SENT_TO_HUB' && r.currentFiles?.FINAL_INVOICE ? (
              <SubmitDraftLocal jobId={r.id} label={r.draftRefNo ? 'สร้าง Draft ใหม่' : 'สร้าง Draft'} />
            ) : null}
            <FileCustomsForm jobId={r.id} />
          </div>
        ),
      }];
  }
  if (tab === 'signed') return signed;
  if (tab === 'draft') {
    return [...base, col.refNo(),
      {
        label: 'สถานะ / จัดการ', kind: 'actions',
        render: (r) => (
          <div className="row-actions">
            {draftBadge(r)}
            <ShowReason reason={r.draftStatus === 'REJECTED' || r.draftStatus === 'HUB_ERROR' ? r.draftRejectReason : null} />
            {sub === 'wait' ? (
              <DraftActions
                jobId={r.id}
                draftStatus={r.draftStatus}
                hasRefNo={Boolean(r.draftRefNo)}
                hasInvoice={Boolean(r.currentFiles?.FINAL_INVOICE)}
                draftTaskId={r.draftTaskId}
              />
            ) : null}
          </div>
        ),
      }];
  }
  if (tab === 'edoc') {
    return [
      /*
       * ติ๊กหลายรายการแล้วกด "ส่งมอบคนเดินเอกสาร" ทีเดียว
       * ติ๊กได้เฉพาะงานที่รวมชุด E-Office แล้ว — ยังไม่มีชุดก็ไม่มีอะไรให้คนเดินเอกสารถือไป
       */
      {
        label: '', kind: 'actions' as const, className: 'col-pick',
        header: <PickAllBox />,
        render: (r: JobRow) => (r.currentFiles?.EOFFICE_MERGED ? <PickBox id={r.id} /> : null),
      },
      col.createdAt(), col.clientInCharge(), col.shipper(), col.blNo(), col.refNo(),
      col.declarationNo(), col.consignee(), col.eta(), col.lastDem(), col.lastDet(),
      {
        label: 'คำร้อง E-Office', kind: 'actions',
        render: (r) => (
          <div className="row-actions">
            {r.eofficeRequestNo ? (
              <a className="badge approved file-link" href={`/eoffice/${r.id}`}>
                {r.eofficeRequestNo}
              </a>
            ) : null}
            <EofficeRequestForm
              jobId={r.id}
              unitAmount={r.unitAmount}
              packageType={r.packageType}
              grossWeight={r.grossWeight}
              product={r.product}
              hasRequest={Boolean(r.eofficeRequestNo)}
              attentionName={r.eofficeAttention}
              officer={{
                prefix: r.eofficeOfficerPrefix, surname: r.eofficeOfficerSurname,
                position: r.eofficeOfficerPosition, section: r.eofficeSection,
              }}
              goodsValue={r.goodsValue}
              goodsCurrency={r.goodsCurrency}
            />
          </div>
        ),
      },
      {
        label: 'ชุด E-Office', kind: 'actions',
        render: (r) => (
          <div className="row-actions">
            <FileChip file={r.currentFiles?.EOFFICE_MERGED} />
            <MergeEofficeButton jobId={r.id} />
          </div>
        ),
      }];
  }
  return [...base,
    {
      label: 'Invoice สินค้า', kind: 'actions',
      render: (r) => (
        <div className="row-actions">
          {/* ไม่แสดงชื่อไฟล์ (ทีมขอ) — ชี้ดูชื่อได้ กดเปิดดูไฟล์ */}
          <FileChip file={r.currentFiles?.INVOICE_GOODS} label="📄 ดูไฟล์" />
          {/* เปลี่ยน Invoice สินค้าไม่ต้องกดรับทราบแล้ว (ทีมขอ) */}
        </div>
      ),
    },
    {
      label: 'Final Invoice', kind: 'actions',
      render: (r) => (
        <div className="row-actions">
          {/*
            ไม่แสดงชื่อไฟล์ (ทีมขอ) · กดดูเปิด PDF ที่แปลงจาก Excel ไว้แล้วตอนบันทึก (FINAL_INVOICE_PDF)
            ยังไม่มี PDF หรือ PDF เก่ากว่าไฟล์ Excel (บันทึกใหม่แล้วแปลงไม่สำเร็จ) เปิดไฟล์ Excel แทน ไม่แสดงฉบับเก่า
          */}
          {r.currentFiles?.FINAL_INVOICE ? (
            <FileChip file={finalInvoiceView(r.currentFiles)} label="📄 ดูไฟล์" />
          ) : <FileChip />}
          {/* สร้าง Final Invoice จาก Invoice ผู้ขายในหน้าต่าง popup ของงานนี้ — บันทึกแล้วเป็นไฟล์ Final Invoice */}
          {sub === 'wait' ? (
            other ? (
              <UploadForm jobId={r.id} category="FINAL_INVOICE"
                label={r.currentFiles?.FINAL_INVOICE ? 'เปลี่ยนไฟล์' : 'อัปโหลด'} />
            ) : (
              <Link className="button tiny primary" href={`/fn-invoice/${r.id}`}>
                {r.currentFiles?.FINAL_INVOICE ? 'Create FN Invoice ใหม่' : 'Create FN Invoice'}
              </Link>
            )
          ) : null}
        </div>
      ),
    },
    ...(other ? [] : draftColumns(sub)),
    ...(other ? [{
      label: 'สถานะ / จัดการ', kind: 'actions' as const,
      render: (r: JobRow) => (
        <div className="row-actions">
          <ApprovalBadge status={r.fnStatus} />
          <ShowReason reason={r.fnStatus === 'REJECTED' ? r.fnReason : null} />
          {/* อัปโหลดไฟล์แล้วยังไม่ย้ายเอง ต้องกดส่งอนุมัติก่อน รายการจึงจะไปหา FAH */}
          {sub === 'wait' && r.currentFiles?.FINAL_INVOICE ? (
            <RequestApproval
              jobId={r.id}
              type="FN"
              label={sendLabel('FN', r.fnStatus === 'REJECTED')}
              auto={other}
            />
          ) : null}
        </div>
      ),
    }] : []),
  ];
}

/** Final Invoice ที่เปิดดู — PDF ที่แปลงแล้วถ้าใหม่ทันไฟล์ Excel ไม่งั้นใช้ไฟล์ Excel */
function finalInvoiceView(files: NonNullable<JobRow['currentFiles']>) {
  const xlsx = files.FINAL_INVOICE;
  const pdf = files.FINAL_INVOICE_PDF;
  if (!pdf) return xlsx;
  if (!xlsx?.at || !pdf.at) return pdf;
  return new Date(pdf.at).getTime() >= new Date(xlsx.at).getTime() - 1000 ? pdf : xlsx;
}

/**
 * แท็บ 2 ของ Import Officer — ต่อจากคอลัมน์ Final Invoice
 *   สร้าง Draft   ปุ่มสร้าง Draft ใบขนบนเครื่องที่กด (ต้องมี Final Invoice)
 *   Ref No.       เลข Reference No. ของ Draft ใน NETBAY (กดเปิดใบขนได้)
 *   สถานะ / จัดการ ได้ Ref No. แล้วส่งให้ Senior Officer ตรวจ → งานไปอยู่หน้า Submit import decl.
 */
function draftColumns(sub: 'wait' | 'approve'): Column[] {
  return [
    {
      label: 'สร้าง Draft', kind: 'actions',
      render: (r) => {
        if (sub !== 'wait') return null;
        if (r.draftStatus === 'SENT_TO_HUB') {
          return r.draftTaskId ? <DraftLocalLaunch jobId={r.id} taskId={r.draftTaskId} /> : <span className="badge pending">รอสร้าง Draft</span>;
        }
        return r.currentFiles?.FINAL_INVOICE
          ? <SubmitDraftLocal jobId={r.id} label={r.draftRefNo ? 'สร้าง Draft ใหม่' : 'สร้าง Draft'} />
          : <span className="badge neutral">ต้องมี Final Invoice ก่อน</span>;
      },
    },
    col.refNo(),
    {
      label: 'สถานะ / จัดการ', kind: 'actions',
      render: (r) => (
        <div className="row-actions">
          {draftBadge(r)}
          <ShowReason reason={r.draftStatus === 'REJECTED' || r.draftStatus === 'HUB_ERROR' ? r.draftRejectReason : null} />
          {sub === 'wait' && r.draftRefNo && r.draftStatus !== 'SENT_TO_HUB' ? (
            <SubmitDraftForReview jobId={r.id}
              label={r.draftStatus === 'REJECTED' ? 'ส่งตรวจอีกครั้ง' : 'ส่งตรวจ'} />
          ) : null}
        </div>
      ),
    },
  ];
}

export async function PendingView({
  searchParams, mode, basePath, title, subtitle, actions, canAttach = false,
}: {
  searchParams: Record<string, string | string[] | undefined>;
  mode: PendingMode; basePath: string; title: string; subtitle: string;
  /** ปุ่มมุมขวาบน เช่น "+ เพิ่ม Job" ของหน้า Other cargo */
  actions?: React.ReactNode;
  canAttach?: boolean;
}) {
  const other = mode !== 'paint';
  const Q = other ? otherQueue(mode) : QUEUE;
  const tabs = other ? OTHER_TABS : TABS;
  const { one, search, sortBy, sortDir, carry } = readParams(searchParams, SEARCH_KEYS);

  // ลิงก์เดิม ?tab=draft ของ Import Officer — แท็บนั้นรวมเข้าแท็บ 2 แล้ว
  const wanted = !other && one('tab') === 'draft' ? 'fn' : one('tab');
  const tab = tabs.some((t) => t.key === wanted) ? wanted : 'bl';
  // Other cargo อนุมัติอัตโนมัติ ไม่มีรายการ "รออนุมัติ" ให้ดู
  const sub: 'wait' | 'approve' = !other && one('sub') === 'approve' ? 'approve' : 'wait';

  /*
   * กรองตามว่ามีไฟล์ AN/BL แนบอยู่หรือยัง
   *
   * งานที่นำเข้าจากไฟล์ตารางมีข้อมูลครบแต่ยังไม่มีไฟล์แนบ เลือก "ไม่มีไฟล์"
   * แล้วจะเหลือเฉพาะชุดนั้น เอาไปไล่อัปที่หน้าแนบไฟล์ AN/BL ได้ครบในรอบเดียว
   * ส่วน "มีไฟล์" ใช้ดูว่าอัปไปแล้วเท่าไหร่ เป็นฝั่งตรงข้ามกันพอดี
   */
  /*
   * มีเฉพาะแท็บ 1 งานใส่ข้อมูล BL
   *
   * ไฟล์ AN/BL เป็นเรื่องของขั้นรับงานซึ่งจบไปตั้งแต่แท็บนี้ พอถึงแท็บถัด ๆ ไป
   * (Final Invoice · Draft ใบขน · เตรียมเอกสารเดิน E) งานผ่านการอนุมัติ AN มาแล้ว
   * ซึ่งบังคับว่าต้องมีไฟล์ ตัวกรองจึงไม่เหลืออะไรให้แยก
   *
   * บังคับเป็น all ตรงนี้จุดเดียว ทั้งเงื่อนไข query และลิงก์ที่พาค่าต่อจึงถูกตามไปเอง
   * ไม่ต้องไปไล่เช็กแท็บซ้ำในแต่ละที่ แล้วเสี่ยงลืมที่ใดที่หนึ่ง
   */
  const canFilterFiles = tab === 'bl';
  const files = canFilterFiles
    ? (FILE_FILTERS.find((f) => f.key === one('files')) ?? FILE_FILTERS[0]).key
    : 'all';
  // ตัวกรอง FN Invoice / Draft ใบขน — มีเฉพาะแท็บ 2 ของ Import Officer (บังคับ all ที่อื่นแบบเดียวกับตัวกรองไฟล์)
  const canFilterDone = tab === 'fn' && !other;
  const pickDone = (v: string | undefined): DoneFilter =>
    (canFilterDone ? (DONE_FILTERS.find((f) => f.key === v) ?? DONE_FILTERS[0]).key : 'all');
  const fnFilter = pickDone(one('fnInv'));
  const draftFilter = pickDone(one('draftDoc'));

  /*
   * ไม่ได้สั่งเรียง = เรียงตามวันที่สร้างงาน ใหม่สุดอยู่บนสุด
   *
   * listJobs() เรียงแบบนี้เป็นค่าตั้งต้นอยู่แล้ว แต่ต้องบอกซ้ำตรงนี้เพื่อให้หัวตาราง
   * ขึ้นลูกศรว่ากำลังเรียงด้วยคอลัมน์ไหน ไม่งั้นจะขึ้น "↕" เหมือนยังไม่ได้เรียงอะไร
   * ทั้งที่เรียงอยู่ แล้วกดครั้งแรกจะสลับเป็นเก่าสุดขึ้นก่อน ซึ่งสวนกับที่เห็นตรงหน้า
   */
  const sortKey = sortBy ?? 'createdAt';
  const sortWay = sortBy ? sortDir : 'desc';

  const queue =
    tab === 'bl' ? Q.pendingBl(sub)
    : tab === 'fn' ? Q.pendingFn(sub)
    : tab === 'draft' ? Q.pendingDraft(sub)
    : tab === 'signed' ? Q.eofficeSigned('wait')
    : Q.pendingEdoc();

  // แท็บที่มีปุ่มสร้าง Draft — Import Officer: แท็บ 2 · Other cargo: แท็บ 3
  const hasDraftButtons = tab === 'draft' || (tab === 'fn' && !other);

  const where = (ctx: Parameters<typeof queue>[0]) => [
    ...queue(ctx),
    ...(files === 'all' ? [] : [hasArrivalFiles(files === 'yes')]),
    ...doneWhere(fnFilter, fnDone),
    ...doneWhere(draftFilter, draftDone),
  ];
  /*
   * ตัวเลขบนปุ่มกรอง — นับในคิวเดียวกับตาราง (แท็บ · รอส่ง/รออนุมัติ) รวมกับตัวกรองอีกฝั่งที่เลือกอยู่
   * ตัวเลขบนปุ่มที่กำลังเลือกจึงเท่ากับจำนวนแถวในตาราง (ก่อนค้นหา)
   */
  const doneCounts = canFilterDone ? {
    fnInv_all: (c: Parameters<typeof queue>[0]) => [...queue(c), ...doneWhere(draftFilter, draftDone)],
    fnInv_done: (c: Parameters<typeof queue>[0]) => [...queue(c), ...doneWhere(draftFilter, draftDone), fnDone(true)],
    fnInv_todo: (c: Parameters<typeof queue>[0]) => [...queue(c), ...doneWhere(draftFilter, draftDone), fnDone(false)],
    draftDoc_all: (c: Parameters<typeof queue>[0]) => [...queue(c), ...doneWhere(fnFilter, fnDone)],
    draftDoc_done: (c: Parameters<typeof queue>[0]) => [...queue(c), ...doneWhere(fnFilter, fnDone), draftDone(true)],
    draftDoc_todo: (c: Parameters<typeof queue>[0]) => [...queue(c), ...doneWhere(fnFilter, fnDone), draftDone(false)],
  } : {};

  const [{ rows, total }, counts, draftWorkers, signed] = await Promise.all([
    listJobs({ where, search, sortBy: sortKey, sortDir: sortWay }),
    /*
     * ตัวเลขบนแท็บ — เงื่อนไขชุดเดียวกับตาราง (Q) ตัวเลขจึงเท่ากับจำนวนแถวเสมอ
     * แท็บ 1-3 นับรายการที่รอกดส่ง · แท็บ 4 ที่ยังไม่ส่งมอบคนเดินเอกสาร · แท็บ 5 ที่ยังไม่ส่ง Partner
     */
    queueCounts({
      bl: Q.pendingBl('wait'), fn: Q.pendingFn('wait'), edoc: Q.pendingEdoc(),
      ...(other ? { draft: Q.pendingDraft('wait'), signed: Q.eofficeSigned('wait') } : {}),
      ...doneCounts,
    } as Record<string, ReturnType<typeof Q.pendingEdoc>>),
    // worker ที่สร้าง Draft ใน NETBAY — บอกว่ากดแล้วจะมีคนรับงานไหม
    hasDraftButtons ? onlineWorkers({ mode: DRAFT_WORKER_MODE }) : Promise.resolve([]),
    tab === 'signed' ? signedColumns(false) : Promise.resolve([] as Column[]),
  ]);

  const names = tab === 'bl' ? await nameRequestsOfJobs(rows.map((r) => r.id)) : undefined;
  const tabsWithCount = tabs.map((t) => ({ ...t, count: counts[t.key] || undefined }));

  /*
   * ตัวกรองต้องติดไปกับทุกลิงก์ในหน้า (สลับแท็บ · เรียงลำดับ · ค้นหา)
   * ไม่งั้นกดอะไรก็ตามแล้วตัวกรองหลุด ซึ่งงงกว่าไม่มีตัวกรองเลย
   */
  const filterCarry = { ...carry, ...(files === 'all' ? {} : { files }) };
  // ตัวกรอง FN / Draft เป็นของแท็บ 2 เท่านั้น — ติดไปกับการเรียง · ค้นหา · สลับรอส่ง/รออนุมัติ แต่ไม่ติดไปแท็บอื่น
  const doneCarry = {
    ...(fnFilter === 'all' ? {} : { fnInv: fnFilter }),
    ...(draftFilter === 'all' ? {} : { draftDoc: draftFilter }),
  };
  const fullCarry = { ...filterCarry, ...doneCarry, tab, sub };

  const table = (
    <JobTable
      basePath={basePath}
      columns={columnsFor(tab, sub, other, signed, names, canAttach)}
      rows={rows}
      total={total}
      carry={fullCarry}
      sortBy={sortKey}
      sortDir={sortWay}
    />
  );

  return (
    <>
      <div className={actions ? 'page-head with-action' : 'page-head'}>
        <div>
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </div>
        {actions ? <div className="row-actions">{actions}</div> : null}
      </div>

      {/* ตัวกรองติดไปตอนสลับแท็บด้วย เพราะเป็นเรื่องเดียวกันทุกแท็บ ไม่ใช่ของแท็บใดแท็บหนึ่ง */}
      <Tabs basePath={basePath} items={tabsWithCount} active={tab} carry={filterCarry} />

      {!other && tab !== 'edoc' ? (
        <div className="tabs">
          {(['wait', 'approve'] as const).map((value) => {
            const params = new URLSearchParams({ ...carry, ...doneCarry, tab, sub: value });
            return (
              <a
                key={value}
                href={`${basePath}?${params.toString()}`}
                aria-current={value === sub ? 'page' : undefined}
              >
                {value === 'wait' ? 'รอส่งอนุมัติ' : 'รออนุมัติรายการ'}
              </a>
            );
          })}
        </div>
      ) : null}

      {/*
        ตัวกรองไฟล์ AN/BL — มีเฉพาะแท็บ 1 ซึ่งเป็นขั้นที่ยังตามหาไฟล์กันอยู่
        เป็นลิงก์เปลี่ยน URL ไม่ใช่ช่องติ๊กที่ต้องกดส่ง เพราะหน้านี้เป็น server component
        ทั้งหน้า จึงส่งต่อและกดรีเฟรชได้ เหมือนแท็บอื่นในหน้านี้
      */}
      {canFilterFiles ? (
      <div className="filter-bar">
        <span className="filter-label">ไฟล์ AN / BL</span>
        <div className="chip-group">
          {FILE_FILTERS.map((f) => {
            const next = new URLSearchParams({ ...carry, tab, sub });
            // "ทั้งหมด" เป็นค่าตั้งต้น จึงไม่ต้องใส่ลง URL ให้รกและกลายเป็นลิงก์คนละเส้น
            if (f.key !== 'all') next.set('files', f.key);
            return (
              <a
                key={f.key}
                className={`chip-toggle${f.key === files ? ' on' : ''}`}
                href={`${basePath}?${next.toString()}`}
                aria-current={f.key === files ? 'true' : undefined}
              >
                {f.label}
              </a>
            );
          })}
        </div>
        {files === 'no' ? (
          <span className="filter-note">
            {total} งานยังไม่มีไฟล์ AN และ BL · ส่งอนุมัติไม่ได้จนกว่าจะแนบไฟล์
            {!canAttach ? null : <>{' · '}<Link href="/intake/an?tab=attach">ไปหน้าแนบไฟล์ AN/BL เข้างาน</Link></>}
          </span>
        ) : null}
      </div>
      ) : null}

      {canFilterDone ? (
        <div className="filter-bar">
          {([['fnInv', 'FN Invoice', fnFilter], ['draftDoc', 'Draft ใบขน', draftFilter]] as const).map(([param, label, current]) => (
            <span key={param} className="filter-pair">
              <span className="filter-label">{label}</span>
              <span className="chip-group">
                {DONE_FILTERS.map((f) => {
                  const next = new URLSearchParams({ ...carry, ...doneCarry, tab, sub });
                  // All เป็นค่าตั้งต้น ไม่ต้องใส่ลง URL
                  if (f.key === 'all') next.delete(param); else next.set(param, f.key);
                  return (
                    <a
                      key={f.key}
                      className={`chip-toggle${f.key === current ? ' on' : ''}`}
                      href={`${basePath}?${next.toString()}`}
                      aria-current={f.key === current ? 'true' : undefined}
                    >
                      {f.label} <small>{counts[`${param}_${f.key}`] ?? 0}</small>
                    </a>
                  );
                })}
              </span>
            </span>
          ))}
        </div>
      ) : null}

      {/* กด "สร้าง Draft" แล้ว worker ตรวจ Final Invoice ออกเลขเครื่อง สร้างใบขนใน NETBAY และ Import CSV ให้ */}
      {hasDraftButtons ? <DraftWorkerBar initial={draftWorkers} /> : null}

      {tab === 'edoc' ? (
        <BulkBar
          action={handoverEoffice}
          idName="jobIds"
          label="ส่งมอบคนเดินเอกสาร {n} รายการ"
          confirmText={'ส่งมอบชุดเอกสารเดิน E {n} รายการให้คนเดินเอกสารใช่ไหม\n\n'
            + (other ? 'รายการจะย้ายไปรออัปโหลดชุดที่เซ็นแล้วที่แท็บ 5' : 'รายการจะไปรออัปโหลดชุดที่เซ็นแล้วที่หน้า Submit (Signed) E-office Doc')}
        >
          {table}
        </BulkBar>
      ) : tab === 'bl' && sub === 'wait' ? (
        <BulkBar
          action={requestApprovalMany}
          idName="jobIds"
          label={other ? 'ยืนยันเข้าตารางหลัก {n} รายการ' : 'ส่งอนุมัติ {n} รายการ'}
          open={{ label: '✎ แก้ไข {n} รายการ', href: '/bl-edit/{first}?queue={ids}' }}
          confirmText={other
            ? 'ยืนยัน {n} รายการเข้าตารางหลักใช่ไหม · Other cargo อนุมัติให้ทันที'
            : 'ส่งอนุมัติ {n} รายการใช่ไหม · ส่งแล้วแก้ไขไม่ได้จนกว่าจะมีผลตัดสิน'}
          extra={{
            action: deleteJobs,
            label: 'ลบ {n} รายการ',
            danger: true,
            confirmText:
              'ลบ {n} รายการถาวรใช่ไหม\n\n'
              + 'ข้อมูลงาน ไฟล์ AN/BL รายการตู้ และประวัติจะถูกลบทั้งหมด กู้คืนไม่ได้',
          }}
        >
          {table}
        </BulkBar>
      ) : table}
    </>
  );
}
