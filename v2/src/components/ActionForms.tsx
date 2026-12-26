import { DraftLocalLaunch, SubmitDraftLocal } from '@/components/DraftLocalRun';
import {
  confirmCustomerInfo, decideApproval, fileCustomsEntry, rejectDraft, releaseJob,
  markDoExchanged, requestApproval, saveDoHandoff, sendEofficeToPartner, submitDraftForReview,
  updateBlInfo, updateSurrender,
} from '@/lib/actions/jobs';
import { acknowledgeInvoice, uploadJobFile } from '@/lib/actions/files';
import { submitDraftTask } from '@/lib/actions/automation';
import { createEofficeRequest } from '@/lib/actions/eoffice';
import { DEFAULT_CURRENCY, DEFAULT_OFFICER_POSITION, DEFAULT_OFFICER_PREFIX, formatAmount, OFFICER_PREFIXES } from '@/lib/eoffice-officer';
import { undoEofficeHandover } from '@/lib/actions/eoffice-handover';
import { saveMasterRecord } from '@/lib/actions/master';
import { deleteJobs } from '@/lib/actions/job-delete';
import { decideNameRequest } from '@/lib/actions/name-request';
import { ConfirmSubmit, PopoverCancel, PopoverHead } from '@/components/Interactions';
import { OriginPortField } from '@/components/SearchSelect';
import type { Option } from '@/lib/queries/master';
import { isShipmePartner } from '@/lib/partner-message';
export { UploadForm } from '@/components/UploadForm';
export { MergeEofficeButton } from '@/components/MergeEofficeButton';

/**
 * ปุ่มและฟอร์มสำหรับแก้ไขข้อมูล
 *
 * ใช้ <form> + server action ล้วน ไม่มี JavaScript ฝั่งเบราว์เซอร์
 * ส่วนที่ต้องกรอกเหตุผลใช้ <details> ซึ่งเป็น HTML มาตรฐาน กดแล้วกางออกมาเองได้
 */

export function SubmitButton({ label, tone }: { label: string; tone?: 'primary' | 'danger' | 'ok' }) {
  return (
    <button className={`button tiny ${tone ?? ''}`} type="submit">
      {label}
    </button>
  );
}

export function RequestApproval({
  jobId, type, label, auto = false,
}: {
  jobId: string; type: 'AN' | 'FN'; label: string;
  /** งาน Other cargo — ระบบอนุมัติให้ทันทีตอนกด (ดู requestApproval) */
  auto?: boolean;
}) {
  return (
    <form action={requestApproval} className="inline-form">
      <input type="hidden" name="jobId" value={jobId} />
      <input type="hidden" name="type" value={type} />
      <ConfirmSubmit
        label={label}
        tone="primary"
        confirm={auto ? `ยืนยัน ${type} ของงานนี้ใช่ไหม` : `ส่งรายการนี้ให้อนุมัติ ${type} ใช่ไหม`}
        detail={auto
          ? 'งาน Other cargo อนุมัติให้ทันที งานจะย้ายไปขั้นถัดไป'
          : 'ส่งแล้วรายการจะย้ายไปแท็บรออนุมัติ และแก้ไขไม่ได้จนกว่าจะมีผลตัดสิน'}
      />
    </form>
  );
}

/**
 * ลบงานที่ยังไม่เข้าตารางหลัก (AN ยังไม่อนุมัติ) — ใบที่คีย์ผิดหรือซ้ำ
 * waiting = ส่งไปรอ Head Officer อนุมัติอยู่ ลบแล้วคำขออนุมัติหายไปด้วย จึงเตือนให้รู้
 * returnTo = ลบจากหน้าของงานนั้นเอง ลบเสร็จพากลับไปหน้ารายการ
 */
export function DeleteJob({
  jobId, jobNo, waiting = false, returnTo, label = 'ลบ',
}: { jobId: string; jobNo: string; waiting?: boolean; returnTo?: string; label?: string }) {
  return (
    <form action={deleteJobs} className="inline-form">
      <input type="hidden" name="jobIds" value={jobId} />
      {returnTo ? <input type="hidden" name="returnTo" value={returnTo} /> : null}
      <ConfirmSubmit
        label={label}
        tone="danger"
        confirm={`ลบงาน ${jobNo} ถาวรใช่ไหม`}
        detail={'ข้อมูลงาน ไฟล์ AN/BL รายการตู้ และประวัติจะถูกลบทั้งหมด กู้คืนไม่ได้'
          + (waiting ? ' · งานนี้ส่งไปรอ Head Officer อนุมัติอยู่ — คำขออนุมัติจะถูกยกเลิกไปด้วย' : '')}
      />
    </form>
  );
}

export function ApproveReject({ approvalId }: { approvalId: string }) {
  return (
    <div className="row-actions">
      <form action={decideApproval} className="inline-form">
        <input type="hidden" name="approvalId" value={approvalId} />
        <input type="hidden" name="decision" value="APPROVED" />
        <ConfirmSubmit label="อนุมัติ" tone="ok" confirm="ยืนยันอนุมัติรายการนี้ใช่ไหม" />
      </form>

      {/* ไม่อนุมัติต้องมีเหตุผลเสมอ จึงกางฟอร์มออกมาก่อน ไม่ให้กดพลาด */}
      <details className="disclosure">
        <summary className="button tiny danger">ไม่อนุมัติ</summary>
        <form action={decideApproval} className="popover">
          <PopoverHead title="ไม่อนุมัติรายการ" />
          <input type="hidden" name="approvalId" value={approvalId} />
          <input type="hidden" name="decision" value="REJECTED" />
          <textarea name="reason" rows={3} placeholder="เหตุผลที่ตีกลับ" required />
          <SubmitButton label="ยืนยันไม่อนุมัติ" tone="danger" />
        </form>
      </details>
    </div>
  );
}

/** อนุมัติ / ไม่อนุมัติ คำขอเพิ่มชื่อ · similar = ชื่อเดิมที่ใกล้เคียง เตือนซ้ำตอนยืนยัน */
export function DecideNameRequest({ id, name, similar = [] }: { id: string; name: string; similar?: string[] }) {
  return (
    <div className="row-actions">
      <form action={decideNameRequest} className="inline-form">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="decision" value="APPROVED" />
        <ConfirmSubmit label="อนุมัติ" tone="ok" confirm={`อนุมัติชื่อ ${name} ใช่ไหม`} detail={similar.length
            ? `⚠ อาจซ้ำกับ ${similar.join(', ')} — อนุมัติเมื่อแน่ใจว่าเป็นคนละราย`
            : 'ชื่อนี้จะเข้า Master Data และเลือกใช้ได้ทุกงาน'} />
      </form>
      <details className="disclosure">
        <summary className="button tiny danger">ไม่อนุมัติ</summary>
        <form action={decideNameRequest} className="popover">
          <PopoverHead title={`ไม่อนุมัติ ${name}`} />
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="decision" value="REJECTED" />
          <textarea name="reason" rows={3} placeholder="เหตุผล เช่น มีอยู่แล้วในชื่อ …" required />
          <SubmitButton label="ยืนยันไม่อนุมัติ" tone="danger" />
        </form>
      </details>
    </div>
  );
}

export function ShowReason({ reason }: { reason: string | null }) {
  if (!reason) return null;
  return (
    <details className="disclosure">
      <summary className="button tiny">ดูเหตุผล</summary>
      <div className="popover reason">
        <PopoverHead title="เหตุผล" />
        {reason}
      </div>
    </details>
  );
}

export function SurrenderForm({ jobId, current }: { jobId: string; current: string | null }) {
  return (
    <details className="disclosure">
      <summary className="button tiny">เปลี่ยนสถานะ</summary>
      <form action={updateSurrender} className="popover">
        <PopoverHead title="เปลี่ยนสถานะ Surrender" />
        <input type="hidden" name="jobId" value={jobId} />
        <label className="mini">
          <span>สถานะ Surrender</span>
          <select name="surrenderStatus" defaultValue={current ?? 'PENDING'}>
            <option value="PENDING">รอดำเนินการ</option>
            <option value="CLEARED">เคลียร์แล้ว</option>
            <option value="ISSUE">มีปัญหา</option>
          </select>
        </label>
        <label className="mini">
          <span>หมายเหตุ</span>
          <input name="note" />
        </label>
        <SubmitButton label="บันทึก" tone="primary" />
      </form>
    </details>
  );
}

/** ส่งชุดปล่อย E-Office ให้ Partner — ต้องมีไฟล์ที่เซ็นแล้วก่อน */
export function SendEofficeButton({ jobId, ready, partner, channels }: {
  jobId: string;
  ready: boolean;
  /** Partner ของงาน และช่องทางที่ผูกไว้ (Email · LINE) — บอกในหน้ายืนยันว่าไฟล์จะออกไปไหน */
  partner?: string | null;
  channels?: string[];
}) {
  if (!ready) return <span className="badge pending">ยังไม่มีไฟล์ชุดปล่อย</span>;
  const sending = channels?.length
    ? ` และส่งไฟล์ชุดปล่อยที่เซ็นแล้วให้ ${partner} ทาง ${channels.join(' + ')} ทันที`
    : '';
  return (
    <form action={sendEofficeToPartner} className="inline-form">
      <input type="hidden" name="jobId" value={jobId} />
      <ConfirmSubmit
        label="ส่ง Partner"
        tone="ok"
        confirm={`ส่งชุดปล่อย E-Office ให้ ${partner || 'Partner'} ใช่ไหม`}
        detail={`ระบบจะบันทึกเวลาที่ส่งไว้เป็นหลักฐาน${sending} และรายการจะออกจากหน้านี้`}
      />
    </form>
  );
}

/** คืนงานไป 4. เตรียมเอกสารเดิน E — ส่งมอบผิดใบ หรือต้องออกคำร้อง/รวมชุดใหม่ก่อน */
export function UndoHandoverButton({ jobId }: { jobId: string }) {
  return (
    <form action={undoEofficeHandover} className="inline-form">
      <input type="hidden" name="jobId" value={jobId} />
      <ConfirmSubmit
        label="คืนไปเตรียมเอกสาร"
        confirm="คืนงานนี้ไปที่ งานคงค้าง → 4. เตรียมเอกสารเดิน E ใช่ไหม"
        detail="ใช้เมื่อส่งมอบผิดใบ หรือต้องออกคำร้อง/รวมชุดใหม่ก่อนเดินเอกสาร"
      />
    </form>
  );
}

/**
 * ส่งชุดแลก D/O ให้สายเรือแล้ว — ต้องรวมชุดแลก DO ก่อน
 *
 * บอกด้วยว่ายังขาดอะไร ผู้ใช้จะได้ไม่ต้องเดาว่าทำไมยังกดไม่ได้
 */
export function SendDoExchangedButton({ jobId, ready }: { jobId: string; ready: boolean }) {
  if (!ready) return <span className="badge pending">ยังไม่ได้รวมชุด</span>;
  return (
    <form action={markDoExchanged} className="inline-form">
      <input type="hidden" name="jobId" value={jobId} />
      <ConfirmSubmit
        label="ส่งแลก DO แล้ว"
        tone="ok"
        confirm="ส่งชุดแลก D/O ให้สายเรือแล้วใช่ไหม"
        detail="ระบบจะบันทึกเวลาที่ส่งไว้เป็นหลักฐาน และรายการจะย้ายไปแท็บ ส่งแลก DO แล้ว"
      />
    </form>
  );
}

/**
 * ขออนุมัติแก้ไขรายการที่ล็อกไปแล้ว
 *
 * ยังไม่ได้ต่อสายอนุมัติ — ปุ่มนี้ทำหน้าที่เป็นที่ยึดของหน้าจอไว้ก่อน
 * ให้ผู้ใช้เห็นว่าแก้เองไม่ได้แล้ว และต้องขอสิทธิ์ผ่านช่องทางนี้
 * เมื่อกำหนดผู้อนุมัติแล้วค่อยเปลี่ยนปุ่มนี้ให้ยิง action จริง
 */
export function RequestEditButton({ jobId }: { jobId: string }) {
  return (
    <details className="disclosure">
      <summary className="button tiny">ขออนุมัติแก้ไข</summary>
      <div className="popover">
        <PopoverHead title="ขออนุมัติแก้ไข" />
        <p className="popover-note">
          รายการนี้ยืนยันไปแล้วจึงแก้ไขเองไม่ได้ · ยังไม่ได้เปิดใช้สายอนุมัติ
          กรุณาแจ้งผู้ดูแลระบบเพื่อปลดล็อกก่อน
        </p>
        <input type="hidden" value={jobId} readOnly />
        <PopoverCancel />
      </div>
    </details>
  );
}

/**
 * ยืนยันข้อมูลลูกค้า — ครบสามอย่างแล้วจึงกดได้
 *
 * บอกด้วยว่ายังขาดอะไร ผู้ใช้จะได้ไม่ต้องเดาว่าทำไมปุ่มกดไม่ได้
 */
export function ConfirmCustomerButton({
  jobId, missing, confirmed,
}: { jobId: string; missing: string[]; confirmed: boolean }) {
  if (confirmed) return <span className="badge approved">ยืนยันแล้ว</span>;
  if (missing.length) return <span className="badge pending">ยังขาด: {missing.join(' · ')}</span>;
  return (
    <form action={confirmCustomerInfo} className="inline-form">
      <input type="hidden" name="jobId" value={jobId} />
      <ConfirmSubmit
        label="ยืนยันข้อมูล"
        tone="ok"
        confirm="ยืนยันข้อมูลลูกค้าของงานนี้ใช่ไหม"
        detail="งานจะย้ายไปแท็บ อัปเดต/อัปโหลดแล้ว"
      />
    </form>
  );
}

export function ReleaseButton({ jobId, ready, released }: { jobId: string; ready: boolean; released: boolean }) {
  if (released) return <span className="badge approved">ปล่อยแล้ว</span>;
  if (!ready) return <span className="badge pending">เอกสารยังไม่ครบ</span>;
  return (
    <details className="disclosure">
      <summary className="button tiny ok">แจ้งปล่อยสินค้า</summary>
      <form action={releaseJob} className="popover">
        <PopoverHead title="แจ้งปล่อยสินค้า" />
        <input type="hidden" name="jobId" value={jobId} />
        <label className="mini">
          <span>หมายเหตุ</span>
          <input name="note" />
        </label>
        <ConfirmSubmit label="ยืนยันปล่อยสินค้า" tone="ok"
          confirm="ยืนยันปล่อยสินค้าของงานนี้ใช่ไหม" detail="ปล่อยแล้วย้อนกลับไม่ได้" />
      </form>
    </details>
  );
}

export function RejectDraftButton({ jobId }: { jobId: string }) {
  return (
    <details className="disclosure">
      <summary className="button tiny danger">ไม่อนุมัติ</summary>
      <form action={rejectDraft} className="popover">
        <PopoverHead title="ตีกลับ Draft" />
        <input type="hidden" name="jobId" value={jobId} />
        <textarea name="reason" rows={3} placeholder="เหตุผลที่ตีกลับ Draft" required />
        <ConfirmSubmit label="ยืนยันตีกลับ" tone="danger" confirm="ยืนยันตีกลับ Draft ใบขนใช่ไหม" />
      </form>
    </details>
  );
}

export function FileCustomsForm({ jobId }: { jobId: string }) {
  return (
    <details className="disclosure">
      <summary className="button tiny primary">บันทึกเลขใบขน</summary>
      <form action={fileCustomsEntry} className="popover">
        <PopoverHead title="บันทึกเลขใบขน" />
        <input type="hidden" name="jobId" value={jobId} />
        <label className="mini">
          <span>เลขที่ใบขน</span>
          <input name="declarationNo" required />
        </label>
        <SubmitButton label="บันทึก" tone="primary" />
      </form>
    </details>
  );
}

/* ---------- ไฟล์แนบ ---------- */

export function AcknowledgeInvoice({ jobId }: { jobId: string }) {
  return (
    <form action={acknowledgeInvoice} className="inline-form">
      <input type="hidden" name="jobId" value={jobId} />
      <SubmitButton label="รับทราบ" tone="primary" />
    </form>
  );
}

/* ---------- ส่งเข้าคิว automation ---------- */

export function SubmitDraftTask({
  jobId, disabled, label,
}: { jobId: string; disabled?: boolean; label?: string }) {
  if (disabled) return <span className="badge pending">ต้องมี Final Invoice ก่อน</span>;
  return (
    <form action={submitDraftTask} className="inline-form">
      <input type="hidden" name="jobId" value={jobId} />
      <ConfirmSubmit
        label={label ?? 'สร้าง Draft'}
        tone="primary"
        confirm="ส่ง Final Invoice เข้าคิวสร้าง Draft ใบขนใช่ไหม"
      />
    </form>
  );
}

/* ---------- คำร้อง E-Office ---------- */

export function EofficeRequestForm({
  jobId, unitAmount, packageType, grossWeight, product, hasRequest, attentionName, officer, goodsValue, goodsCurrency,
}: {
  jobId: string; unitAmount: string | null; packageType: string | null;
  grossWeight: string | null; product: string | null; hasRequest: boolean;
  /** ชื่อที่จ่าหน้าถึงของคำร้องใบก่อน เติมกลับให้ตอนออกใหม่ */
  attentionName: string | null;
  /** เจ้าหน้าที่ + ฝ่ายของคำร้องใบก่อน */
  officer?: { prefix: string | null; surname: string | null; position: string | null; section: string | null };
  goodsValue?: string | null;
  goodsCurrency?: string | null;
}) {
  return (
    <details className="disclosure">
      <summary className="button tiny primary">{hasRequest ? 'ออกคำร้องใหม่' : 'สร้างคำร้อง'}</summary>
      <form action={createEofficeRequest} className="popover wide">
        <PopoverHead title="คำร้องขอนำของเข้าเขตปลอดอากร" />
        <input type="hidden" name="jobId" value={jobId} />
        <label className="mini">
          <span>จำนวนหีบห่อ</span>
          <input name="packageCount" defaultValue={Number(unitAmount ?? 0) || ''} />
        </label>
        <label className="mini">
          <span>หน่วย</span>
          <input name="packageType" defaultValue={packageType ?? 'UNITS'} />
        </label>
        <label className="mini">
          <span>น้ำหนักสุทธิ (ไม่ต้องใส่ KGM)</span>
          <input name="netWeight" defaultValue={formatAmount(Number(grossWeight ?? 0) || '')} />
        </label>
        <label className="mini">
          <span>ราคาของ</span>
          <input name="goodsValue" placeholder="5,311,490" required
            defaultValue={hasRequest && Number(goodsValue) ? formatAmount(Number(goodsValue)) : ''} />
        </label>
        <label className="mini">
          <span>สกุลเงิน</span>
          {/* คำร้องใหม่ตั้งต้นเป็น JPY · ออกใหม่ใช้สกุลเดิมของงาน */}
          <input name="goodsCurrency" defaultValue={hasRequest && goodsCurrency ? goodsCurrency : DEFAULT_CURRENCY} />
        </label>
        <label className="mini">
          <span>ชนิดของ</span>
          <input name="goodsType" defaultValue={`${product ?? 'สินค้า'} (รายละเอียดตามใบขนฯ แนบ)`} />
        </label>
        <label className="mini">
          <span>คำนำหน้า</span>
          <select name="officerPrefix" defaultValue={officer?.prefix || DEFAULT_OFFICER_PREFIX}>
            {OFFICER_PREFIXES.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <label className="mini">
          <span>เรียน คุณ (ชื่อ)</span>
          <input name="attentionName" defaultValue={attentionName ?? ''} placeholder="ฐานวีร์" />
        </label>
        <label className="mini">
          <span>นามสกุล</span>
          <input name="officerSurname" defaultValue={officer?.surname ?? ''} placeholder="จิโรชอภิวรรธน์" />
        </label>
        <label className="mini">
          <span>ตำแหน่ง</span>
          <input name="officerPosition" defaultValue={officer?.position || DEFAULT_OFFICER_POSITION} />
        </label>
        <label className="mini">
          <span>ฝศ,สบศ (ว่าง = ตามท่าของงาน)</span>
          <input name="sectionCode" defaultValue="" placeholder={officer?.section || 'เช่น 3,1'} />
        </label>
        <small className="muted">
          ชื่อขึ้นสองที่: &quot;เรียน คุณ…&quot; และในช่องบันทึกการอนุญาตของพนักงานศุลกากร (ซ้ายล่าง) พร้อมคำนำหน้า นามสกุล และตำแหน่ง
        </small>
        <ConfirmSubmit label="ออกคำร้อง" tone="primary"
          confirm="ออกเลขที่คำร้องสำหรับงานนี้ใช่ไหม"
          detail="ออกใหม่ได้ แต่เลขที่คำร้องเดิมจะถูกใช้ต่อ ไม่ออกเลขใหม่" />
      </form>
    </details>
  );
}

/* ---------- Draft ใบขน: สร้าง → ส่งอนุมัติ → ถูกตีกลับ → แก้ไฟล์ → ส่งใหม่ ---------- */

export function SubmitDraftForReview({ jobId, label }: { jobId: string; label: string }) {
  return (
    <form action={submitDraftForReview} className="inline-form">
      <input type="hidden" name="jobId" value={jobId} />
      <ConfirmSubmit label={label} tone="primary" confirm={`${label} — ส่ง Draft ให้ Senior Officer ตรวจใช่ไหม`}
        detail="รายการจะไปอยู่หน้า Submit import decl. ของ Senior Officer" />
    </form>
  );
}

/**
 * ปุ่มของฝั่ง PAINT ในแท็บ Draft ใบขน
 * แสดงเฉพาะปุ่มที่กดได้จริงในสถานะนั้น ๆ จะได้ไม่ต้องเดาว่าขั้นต่อไปคืออะไร
 */
export function DraftActions({
  jobId, draftStatus, hasRefNo, hasInvoice, draftTaskId,
}: {
  jobId: string; draftStatus: string | null; hasRefNo: boolean; hasInvoice: boolean;
  /** งานคิวล่าสุดของ Draft — ใช้เปิด worker บนเครื่องที่กด */
  draftTaskId?: string | null;
}) {
  if (draftStatus === 'SENT_TO_HUB') {
    return draftTaskId
      ? <DraftLocalLaunch jobId={jobId} taskId={draftTaskId} />
      : <span className="badge pending">รอ Automation สร้าง Draft</span>;
  }
  if (draftStatus === 'SUBMITTED') {
    return <span className="badge pending">รอ Senior Officer ตรวจ</span>;
  }

  // ถูกตีกลับ: แก้ไฟล์แล้วส่งใหม่ได้เลย หรือจะให้ automate สร้าง Draft ใหม่ก็ได้
  return (
    <>
      {hasRefNo ? (
        <SubmitDraftForReview
          jobId={jobId}
          label={draftStatus === 'REJECTED' ? 'ส่งตรวจอีกครั้ง' : 'ส่งตรวจ'}
        />
      ) : null}
      {hasInvoice ? (
        <SubmitDraftLocal jobId={jobId} label={hasRefNo ? 'สร้าง Draft ใหม่' : 'สร้าง Draft'} />
      ) : (
        <span className="badge pending">ต้องมี Final Invoice ก่อน</span>
      )}
    </>
  );
}

/**
 * แก้ข้อมูล BL ที่คีย์ผิด — ใช้ตอนที่ยังไม่ส่งอนุมัติ AN
 *
 * ครอบคลุมทุกช่องที่กรอกไว้ตอนรับงาน เพราะเดิมแก้ได้แค่ 8 ช่อง
 * ช่องที่เหลือ (BL TYPE, SHIPLINE, ปริมาณ, ท่าเรือ, Consignee ฯลฯ) พิมพ์ผิดแล้ว
 * ต้องลบงานทิ้งแล้วรับใหม่ทั้งใบ ซึ่งเสียทั้งเวลาและเลขงาน
 *
 * จัดเป็นหมวดตามลำดับเดียวกับหน้ารับงาน ผู้ใช้จะได้กวาดตาหาช่องที่ต้องแก้เจอเร็ว
 */
export function EditBlForm({
  job, options,
}: {
  job: {
    id: string;
    blNo: string | null; vessel: string | null; voyage: string | null;
    eta: string | null; transportDate: string | null;
    demDays: number | null; detDays: number | null; product: string | null;
    blType: string | null; shipline: string | null; originPort: string | null;
    unitAmount: string | null; packageType: string | null; grossWeight: string | null;
    goodsValue: string | null; goodsCurrency: string | null;
    consigneeId: string | null; notifyPartyId: string | null; personId: string | null;
    jobTypeId: string | null; portId: string | null; terminalId: string | null;
    customerNote: string | null;
  };
  options: {
    consignees: Option[]; notify: Option[]; people: Option[]; jobTypes: Option[];
    ports: Option[]; originPorts: Option[]; terminals: Option[]; packageTypes: Option[];
  };
}) {
  /** ช่องเลือกจาก master — ว่างไว้ได้เสมอ เพราะบางงานยังไม่รู้ค่าตอนรับเข้า */
  const pick = (name: string, label: string, list: Option[], current: string | null) => (
    <label className="mini">
      <span>{label}</span>
      <select name={name} defaultValue={current ?? ''}>
        <option value="">— ไม่ระบุ —</option>
        {list.map((o) => (
          <option key={o.id} value={o.id}>{o.code && name !== 'jobTypeId' ? `${o.code} · ${o.name}` : o.name}</option>
        ))}
      </select>
    </label>
  );

  return (
    <details className="disclosure">
      <summary className="button tiny">แก้ไข</summary>
      <form action={updateBlInfo} className="popover wide edit-bl">
        <PopoverHead title="แก้ข้อมูล BL" />
        <input type="hidden" name="jobId" value={job.id} />

        <p className="edit-bl-group">ข้อมูลใบตราส่ง</p>
        <label className="mini">
          <span>B/L No.</span>
          <input name="blNo" defaultValue={job.blNo ?? ''} />
        </label>
        <div className="field-pair">
          <label className="mini">
            <span>BL TYPE</span>
            <select name="blType" defaultValue={job.blType ?? ''}>
              <option value="">— ไม่ระบุ —</option>
              {['SWB', 'OBL', 'S', 'TWB', 'HBL', 'MBL', 'Original'].map((v) => (
                <option key={v} value={v}>{v}</option>
              ))}
            </select>
          </label>
          <label className="mini">
            <span>SHIPLINE</span>
            <input name="shipline" defaultValue={job.shipline ?? ''} />
          </label>
        </div>
        {pick('jobTypeId', 'Job Type', options.jobTypes, job.jobTypeId)}

        <p className="edit-bl-group">เรือและกำหนดการ</p>
        <div className="field-pair">
          <label className="mini">
            <span>Vessel</span>
            <input name="vessel" defaultValue={job.vessel ?? ''} />
          </label>
          <label className="mini">
            <span>Voyage</span>
            <input name="voyage" defaultValue={job.voyage ?? ''} />
          </label>
        </div>
        <div className="field-pair">
          <label className="mini">
            <span>ETA</span>
            <input type="date" name="eta" defaultValue={job.eta ?? ''} />
          </label>
          <label className="mini">
            <span>วันที่ขนย้าย</span>
            <input type="date" name="transportDate" defaultValue={job.transportDate ?? ''} />
          </label>
        </div>
        <div className="field-pair">
          <label className="mini">
            <span>DEM (วัน)</span>
            <input type="number" min={0} name="demDays" placeholder="N/A" defaultValue={job.demDays ?? ''} />
          </label>
          <label className="mini">
            <span>DET (วัน)</span>
            <input type="number" min={0} name="detDays" placeholder="N/A" defaultValue={job.detDays ?? ''} />
          </label>
        </div>

        <p className="edit-bl-group">ท่าเรือ</p>
        <label className="mini">
          <span>เมืองต้นทาง (Port of Loading)</span>
          {/* กางรายการท่าต้นทางให้เลือก และยังพิมพ์ค่าที่ไม่มีในรายการได้ */}
          <OriginPortField choices={options.originPorts} initial={job.originPort ?? ''} />
        </label>
        <div className="field-pair">
          {pick('portId', 'Port of Discharge', options.ports, job.portId)}
          {pick('terminalId', 'Port Terminal', options.terminals, job.terminalId)}
        </div>

        <p className="edit-bl-group">สินค้า</p>
        <label className="mini">
          <span>สินค้า</span>
          <input name="product" defaultValue={job.product ?? ''} />
        </label>
        <div className="field-pair">
          <label className="mini">
            <span>จำนวน</span>
            <input type="number" step="any" name="unitAmount" defaultValue={job.unitAmount ?? ''} />
          </label>
          <label className="mini">
            <span>หน่วยนับ</span>
            <select name="packageType" defaultValue={job.packageType ?? ''}>
              <option value="">— ไม่ระบุ —</option>
              {options.packageTypes.map((o) => (
                <option key={o.id} value={o.name}>{o.name}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="field-pair">
          <label className="mini">
            <span>น้ำหนักรวม (KG)</span>
            <input type="number" step="any" name="grossWeight" defaultValue={job.grossWeight ?? ''} />
          </label>
          <label className="mini">
            <span>มูลค่าสินค้า</span>
            <input type="number" step="any" name="goodsValue" defaultValue={job.goodsValue ?? ''} />
          </label>
        </div>
        <label className="mini">
          <span>สกุลเงิน</span>
          <input name="goodsCurrency" defaultValue={job.goodsCurrency ?? ''} maxLength={10} />
        </label>

        <p className="edit-bl-group">คู่ค้าและผู้รับผิดชอบ</p>
        {pick('consigneeId', 'Consignee', options.consignees, job.consigneeId)}
        {pick('notifyPartyId', 'Notify Party', options.notify, job.notifyPartyId)}
        {pick('personId', 'ผู้รับผิดชอบ', options.people, job.personId)}
        <label className="mini">
          <span>หมายเหตุถึงลูกค้า</span>
          <textarea name="customerNote" rows={2} defaultValue={job.customerNote ?? ''} />
        </label>

        <div className="dialog-actions">
          <PopoverCancel />
          <SubmitButton label="บันทึก" tone="primary" />
        </div>
      </form>
    </details>
  );
}

/* ---------- Master Data ---------- */

export function MasterRecordForm({
  type, typeLabel, record, isSettings, lineGroups,
}: {
  type: string;
  typeLabel: string;
  /** ไม่ส่งมา = เพิ่มรายการใหม่ */
  record?: { id: string; code: string | null; name: string; description: string | null;
    value: string | null; isActive: boolean; shortName?: string | null;
    email?: string | null; lineGroupId?: string | null; address?: string | null };
  isSettings: boolean;
  /** Port Release Partner — กลุ่ม LINE ที่ bot เห็นล่าสุด ให้เลือกแทนการพิมพ์ Group ID เอง */
  lineGroups?: Array<{ id: string; name: string | null }>;
}) {
  const editing = Boolean(record);
  const partner = type === 'partners';
  const groupListId = `line-groups-${record?.id ?? 'new'}`;
  return (
    <details className="disclosure">
      <summary className={`button tiny ${editing ? '' : 'primary'}`}>
        {editing ? 'แก้ไข' : `เพิ่ม ${typeLabel}`}
      </summary>
      <form action={saveMasterRecord} className="popover wide">
        <PopoverHead title={editing ? `แก้ไข ${typeLabel}` : `เพิ่ม ${typeLabel}`} />
        <input type="hidden" name="type" value={type} />
        {record ? <input type="hidden" name="id" value={record.id} /> : null}
        <label className="mini">
          <span>รหัส {editing ? '' : '(เว้นว่างให้ระบบรันต่อจากเลขล่าสุด)'}</span>
          <input name="code" defaultValue={record?.code ?? ''} />
        </label>
        <label className="mini">
          <span>ชื่อ</span>
          <input name="name" defaultValue={record?.name ?? ''} required />
        </label>
        {isSettings ? (
          <label className="mini">
            <span>ค่า</span>
            <input name="value" defaultValue={record?.value ?? ''} />
          </label>
        ) : (
          <>
            <label className="mini">
              <span>รายละเอียด</span>
              <input name="description" defaultValue={record?.description ?? ''} />
            </label>
            {/* ชื่อย่อแสดงในทะเบียนงานแบบตารางเดิม (เช่น MSFZ · KOLA · KMW) — ว่าง = ใช้ชื่อเต็ม */}
            <label className="mini">
              <span>ชื่อย่อ (แสดงในทะเบียนงาน · ว่าง = ใช้ชื่อเต็ม)</span>
              <input name="shortName" defaultValue={record?.shortName ?? ''} maxLength={60} />
            </label>
            {type === 'shippers' ? (
              // พิมพ์ใต้ชื่อ Shipper บนหัว Final Invoice แบบ NORMAL (Create Cargo Invoice)
              <label className="mini">
                <span>ที่อยู่ (บรรทัดละช่วง สูงสุด 4 บรรทัด · พิมพ์บนหัว Final Invoice)</span>
                <textarea name="address" defaultValue={record?.address ?? ''} rows={4} />
              </label>
            ) : null}
          </>
        )}
        {partner && isShipmePartner(record?.name) ? (
          <p className="mini-note">
            SHIPME เป็น Partner พื้นฐานของงาน MU (MSFZ) — ช่องทางคือการเชื่อมกับ ERP SHIPME (ทำภายหลัง) ไม่ใช้ Email/LINE
          </p>
        ) : partner ? (
          <fieldset className="mini-fieldset">
            <legend>ช่องทางแจ้ง — ส่งชุดปล่อย E-Office ที่เซ็นแล้วเมื่อ PAINT กดส่ง Partner</legend>
            <label className="mini">
              <span>Email (หลายอีเมลคั่นด้วย , ) — แนบไฟล์ PDF ไปกับอีเมล</span>
              <input name="email" defaultValue={record?.email ?? ''} placeholder="ops@partner.com, docs@partner.com" />
            </label>
            <label className="mini">
              <span>กลุ่ม LINE (Group ID) — ส่งลิงก์ดาวน์โหลด · เชิญ bot ของ OA เข้ากลุ่มแล้วพิมพ์อะไรก็ได้ในกลุ่ม กลุ่มจะขึ้นให้เลือก</span>
              <input name="lineGroupId" defaultValue={record?.lineGroupId ?? ''} list={groupListId}
                placeholder="C1234… (เลือกจากรายการหรือวาง Group ID)" />
              <datalist id={groupListId}>
                {(lineGroups ?? []).map((g) => (
                  <option key={g.id} value={g.id}>{g.name ?? 'กลุ่มที่ bot เห็นล่าสุด'}</option>
                ))}
              </datalist>
            </label>
          </fieldset>
        ) : null}
        <label className="mini">
          <span>สถานะ</span>
          <select name="isActive" defaultValue={record && !record.isActive ? '0' : '1'}>
            <option value="1">ACTIVE — ให้เลือกใช้ได้</option>
            <option value="0">INACTIVE — ซ่อนจากรายการเลือก</option>
          </select>
        </label>
        <SubmitButton label="บันทึก" tone="primary" />
      </form>
    </details>
  );
}
