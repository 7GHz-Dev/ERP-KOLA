'use server';

import { revalidatePath } from 'next/cache';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { approvals, doCharges, files, jobs } from '@/db/schema';
import { requireActiveSession } from '@/lib/auth';
import { requireJobActor } from '@/lib/job-actor';
import { storeJobFileVersion } from '@/lib/job-files';
import { storeInvoicePdf } from '@/lib/eoffice-bundle';
import { DO_CHARGE_CATEGORIES, DO_DOC_CATEGORIES, DO_SLIP_CATEGORIES, isDoMultiCategory } from '@/lib/do-attachments';
import { cleanTxn, txnFromFileName } from '@/lib/slip-parse';
import { logActivity, newId, recordStatus, required, runAction, text } from './common';

const MAX_BYTES = 8 * 1024 * 1024;

/** นามสกุลที่ไม่รับ เพราะเป็นไฟล์สั่งงานได้ ไม่ใช่เอกสาร */
const BLOCKED = /\.(exe|cmd|bat|com|js|mjs|vbs|ps1|sh|jar|msi)$/i;

/**
 * ใครอัปโหลดหมวดไหนได้ — ยกกติกามาจากระบบเดิม
 * ไม่ต้องใส่ ADMIN กับ EMPLOYEE ตรงนี้ roleAllows() ปล่อยผ่านให้อยู่แล้ว
 */
const UPLOAD_ROLES: Record<string, string[]> = {
  ARRIVAL_NOTICE: ['PAINT'],
  BL: ['PAINT'],
  FINAL_INVOICE: ['PAINT'],
  FINAL_INVOICE_PDF: ['PAINT'],
  EOFFICE: ['PAINT'],
  EOFFICE_REQUEST: ['PAINT'],
  EOFFICE_SIGNED: ['PAINT'],
  DO_LETTER: ['ANN'],
  DO_LETTER_UPLOADED: ['ANN'],
  DO_LETTER_SIGNED: ['ANN'],
  // MAY อัป Slip ได้ด้วย เป็นคนจ่ายเงินค่าแลก D/O จึงถือสลิปตัวจริงอยู่ในมือ
  ...Object.fromEntries(DO_SLIP_CATEGORIES.map((c) => [c, ['ANN', 'MAY']])),
  ...Object.fromEntries(DO_DOC_CATEGORIES.map((c) => [c, ['ANN']])),
  // Invoice / Slip ของหัวข้อค่าใช้จ่าย — MAY เป็นคนเบิกจ่ายและถือเอกสารตัวจริง
  DO_CHARGE_INV: ['MAY', 'ANN'],
  DO_CHARGE_SLIP: ['MAY', 'ANN'],
  DO_MERGED: ['ANN'],
  INVOICE_GOODS: ['NAMKANG'],
  SURRENDER: ['NAMKANG'],
  INVOICE_DO: ['FAH'],
  CUSTOMS_ENTRY_DOC: ['FAH'],
  OTHER: ['PAINT', 'FAH', 'NAMKANG'],
};

/** หมวดที่ Head Officer อัปเองได้เมื่องานเป็น Other cargo — ขั้นตั้งแต่รับ AN จนส่งชุดปล่อย */
const OTHER_CARGO_UPLOADS = new Set([
  'ARRIVAL_NOTICE', 'BL', 'FINAL_INVOICE', 'FINAL_INVOICE_PDF',
  'EOFFICE', 'EOFFICE_REQUEST', 'EOFFICE_SIGNED', 'CUSTOMS_ENTRY_DOC',
]);

async function uploadJobFileImpl(formData: FormData) {
  const jobId = required(formData.get('jobId'), 'งาน', 80);
  const category = required(formData.get('category'), 'หมวดไฟล์', 40).toUpperCase();
  const allowed = UPLOAD_ROLES[category];
  if (!allowed) throw new Error(`หมวดไฟล์ไม่ถูกต้อง: ${category}`);

  // Other cargo (MO / TO): Head Officer อัปไฟล์ขั้นของ PAINT / FAH เองได้ (AN · BL · Final Invoice · E-Office · ใบขน)
  const user = OTHER_CARGO_UPLOADS.has(category)
    ? await requireJobActor(jobId, allowed)
    : await requireActiveSession(allowed);

  const blob = formData.get('file');
  if (!(blob instanceof File) || blob.size === 0) throw new Error('กรุณาเลือกไฟล์');
  if (blob.size > MAX_BYTES) throw new Error('ไฟล์ต้องมีขนาดไม่เกิน 8 MB');
  if (BLOCKED.test(blob.name)) throw new Error('ไม่อนุญาตไฟล์ชนิดนี้');

  const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  if (!job || job.isArchived) throw new Error('ไม่พบงานที่ต้องการอัปโหลดไฟล์');

  /*
   * Slip กับเอกสารแลก D/O มีได้หลายใบต่องาน — อัปเพิ่มแล้วต้องได้ไฟล์เพิ่ม ไม่ไปทับใบก่อน
   * หมวดอื่นยังเป็นแบบเดิม ใบใหม่แทนใบเก่าและเก็บใบเก่าเป็นเวอร์ชันก่อนหน้า
   */
  const multi = isDoMultiCategory(category);
  const [existing] = multi ? [] : await db
    .select({ id: files.id })
    .from(files)
    .where(and(eq(files.jobId, jobId), eq(files.category, category), eq(files.isCurrent, true)))
    .limit(1);

  /*
   * Invoice / Slip ของหัวข้อค่าใช้จ่ายแลก DO — ต้องผูกกับหัวข้อของงานนี้
   * หมายเหตุของไฟล์ = ชื่อหัวข้อ ตารางไฟล์และชุดแลก DO จะได้บอกได้ว่าเป็นของค่าอะไร
   */
  let doChargeId: string | null = null;
  let chargeNote = '';
  if (DO_CHARGE_CATEGORIES.includes(category)) {
    const [charge] = await db.select({ id: doCharges.id, jobId: doCharges.jobId, topicName: doCharges.topicName, note: doCharges.note })
      .from(doCharges).where(eq(doCharges.id, text(formData.get('doChargeId'), 80))).limit(1);
    if (!charge || charge.jobId !== jobId) throw new Error('ไม่พบหัวข้อค่าใช้จ่ายของงานนี้ — รีเฟรชหน้าแล้วลองใหม่');
    doChargeId = charge.id;
    chargeNote = charge.topicName;
  }

  const changeReason = text(formData.get('changeReason'), 500);
  // เปลี่ยนไฟล์ Invoice สินค้าไม่ต้องระบุเหตุผลแล้ว (ทีมขอ) — เวอร์ชันเก่ายังเก็บไว้ในประวัติไฟล์

  const bytes = Buffer.from(await blob.arrayBuffer());
  const { id, version, current } = await storeJobFileVersion({
    jobId, category, bytes, fileName: blob.name, mimeType: blob.type,
    userId: user.id, note: doChargeId ? chargeNote : text(formData.get('note'), 500), changeReason, multi, doChargeId,
    // เลขรายการจากชื่อไฟล์ หรือที่อ่านไว้แล้วตอนจับคู่ — ไม่มีก็เว้นไว้ หน้าเว็บจะสั่งอ่านเองหลังอัป (ไม่ให้การอัปรอ OCR)
    slipTxn: DO_SLIP_CATEGORIES.includes(category)
      ? txnFromFileName(blob.name) || cleanTxn(formData.get('slipTxn')) : null,
    // เปลี่ยน Invoice สินค้าไม่ต้องให้ใครกดรับทราบ / ไม่ทำแถวสีแดงแล้ว (ทีมขอ)
  });

  /*
   * จดหมายแลก D/O ที่อัปเข้ามาเอง ถือว่าผ่านขั้นทำจดหมายเหมือนกับที่ระบบออกให้
   * ไม่งั้นตัวเลขข้างเมนูจะยังนับงานนี้เป็นงานค้างทั้งที่มีจดหมายแล้ว
   */
  if (category === 'DO_LETTER' || category === 'DO_LETTER_SIGNED' || category === 'DO_LETTER_UPLOADED') {
    await db.update(jobs)
      .set({ doLetterAt: new Date(), doLetterBy: user.id, updatedAt: new Date() })
      .where(eq(jobs.id, jobId));
  }

  // Final Invoice ที่เป็น Excel แปลงเป็น PDF ให้เลย ชุด E-Office จะได้ใช้ต่อได้ทันที
  if (category === 'FINAL_INVOICE' && /\.xlsx?$/i.test(blob.name)) {
    try {
      await storeInvoicePdf(jobId, user.id, bytes);
    } catch {
      // แปลงไม่ได้ก็ไม่ควรทำให้การอัปโหลดล้มเหลว ตอนรวมชุดจะลองใหม่และแจ้งเหตุผล
    }
  }

  await logActivity(user.id, current ? 'REPLACE_FILE' : 'UPLOAD_FILE', 'FILE', id,
    { jobId, category, version });

  revalidatePath('/pending');
  revalidatePath('/fah/do');
  revalidatePath('/fah/fn');
  revalidatePath('/nam/customer');
  revalidatePath('/nam/release');
  revalidatePath('/paint/eoffice-signed');
  revalidatePath('/do-exchange');

  // คืน id ให้หน้าเว็บเปิดแผงดูไฟล์ที่เพิ่งอัปได้ทันที
  return { fileId: id };
}

/** รับทราบว่า Invoice สินค้าถูกเปลี่ยนใหม่ — แถวจะหายแดง */
/**
 * เอา Slip หรือเอกสารแลก D/O ที่อัปผิดออก
 *
 * หมวดพวกนี้อัปเพิ่มได้เรื่อย ๆ ไม่ได้ทับกันเหมือนหมวดอื่น ถ้าไม่มีทางเอาออก
 * ใบที่อัปผิดจะติดไปอยู่ในชุดแลกตลอด
 *
 * ไม่ลบไฟล์จริง แค่ปลดออกจากไฟล์ปัจจุบัน ย้อนดูได้ว่าเคยมีอะไรและใครเอาออก
 * ส่งแลกไปแล้วเอาออกไม่ได้ เพราะชุดที่ส่งไปมีใบนั้นอยู่แล้ว
 */
async function removeDoAttachmentImpl(formData: FormData) {
  const fileId = required(formData.get('fileId'), 'ไฟล์', 80);
  const [file] = await db.select().from(files).where(eq(files.id, fileId)).limit(1);
  if (!file || !file.isCurrent) throw new Error('ไม่พบไฟล์ หรือถูกเอาออกไปแล้ว');
  if (!isDoMultiCategory(file.category)) throw new Error('ไฟล์หมวดนี้เอาออกจากตรงนี้ไม่ได้');

  const user = await requireActiveSession(UPLOAD_ROLES[file.category] ?? []);

  const [job] = await db.select({ doExchangedAt: jobs.doExchangedAt })
    .from(jobs).where(eq(jobs.id, file.jobId)).limit(1);
  // ไฟล์ของหัวข้อค่าใช้จ่ายมักมาหลังส่งแลกแล้ว (DEM · DET) จึงเอาออกได้เสมอ
  if (job?.doExchangedAt && !DO_CHARGE_CATEGORIES.includes(file.category)) throw new Error('งานนี้ส่งแลก DO แล้ว เอาเอกสารออกไม่ได้');

  await db.update(files).set({ isCurrent: false }).where(eq(files.id, file.id));
  await logActivity(user.id, 'REMOVE_FILE', 'FILE', file.id,
    { jobId: file.jobId, category: file.category, fileName: file.fileName });

  revalidatePath('/do-exchange');
  revalidatePath('/may/do-pay', 'layout');
}

async function acknowledgeInvoiceImpl(formData: FormData) {
  const user = await requireActiveSession(['PAINT', 'FAH']);
  const jobId = required(formData.get('jobId'), 'งาน', 80);

  const [file] = await db
    .select()
    .from(files)
    .where(and(eq(files.jobId, jobId), eq(files.category, 'INVOICE_GOODS'), eq(files.isCurrent, true)))
    .limit(1);
  if (!file) throw new Error('ไม่พบไฟล์ Invoice');

  await db.update(files)
    .set({ isAcknowledged: true, acknowledgedBy: user.id, acknowledgedAt: new Date() })
    .where(eq(files.id, file.id));
  await db.update(jobs)
    .set({ hasInvoiceAlert: false, updatedBy: user.id, updatedAt: new Date() })
    .where(eq(jobs.id, jobId));
  await logActivity(user.id, 'ACK_INVOICE', 'FILE', file.id, { jobId });

  revalidatePath('/pending');
  revalidatePath('/nam/customer');
}

/* ----------------------------------------------------------
   ทุกคำสั่งข้างบนถูกห่อด้วย runAction ก่อนผูกกับปุ่มบนหน้าเว็บ
   ข้อผิดพลาดที่ผู้ใช้แก้เองได้จะกลับไปหน้าเดิมพร้อมข้อความ
   แทนที่จะเด้งหน้า 500 Internal Server Error ที่อ่านไม่ออก
   ---------------------------------------------------------- */

export async function uploadJobFile(formData: FormData) {
  return runAction(() => uploadJobFileImpl(formData));
}

/**
 * แนบ Slip ค่าแลก D/O ทีละใบจากหน้าอัป Slip หลายใบของ MAY
 *
 * ใช้กติกาเดียวกับการอัปไฟล์ปกติทุกอย่าง (สิทธิ์ ขนาด เวอร์ชันไฟล์)
 * ต่างแค่คืนผลเป็นค่าแทนการพากลับหน้าเดิมพร้อมข้อความ เพราะหน้านั้นแนบไล่ทีละใบ
 * ใบไหนพลาดต้องขึ้นข้อความที่ใบนั้น แล้วใบที่เหลือยังแนบต่อได้
 */
export async function attachDoSlip(formData: FormData): Promise<{ ok: boolean; detail?: string }> {
  try {
    // หัวข้อของสลิปเลือกได้ (ค่า DO · มัดจำตู้ · DEM · DET · ล่าช้า) แต่ต้องเป็นหัวข้อสลิปเท่านั้น
    const category = text(formData.get('category'), 40).toUpperCase();
    formData.set('category', DO_SLIP_CATEGORIES.includes(category) ? category : 'DO_SLIP');
    await uploadJobFileImpl(formData);
    revalidatePath('/may/do-pay', 'layout');
    return { ok: true };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : 'แนบ Slip ไม่สำเร็จ' };
  }
}

/** คืนผลเป็นค่า ไม่พากลับหน้าเดิม เพราะกดจากในแถวของตาราง ต้องขึ้นข้อความที่ปุ่มนั้น */
export async function removeDoAttachment(formData: FormData): Promise<{ ok: boolean; detail?: string }> {
  try {
    await removeDoAttachmentImpl(formData);
    return { ok: true };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : 'เอาไฟล์ออกไม่สำเร็จ' };
  }
}

export async function acknowledgeInvoice(formData: FormData) {
  return runAction(() => acknowledgeInvoiceImpl(formData));
}
