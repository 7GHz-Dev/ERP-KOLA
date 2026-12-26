'use server';

import { revalidatePath } from 'next/cache';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '@/db';
import { assertNamesApproved, assertNamesUsable } from '@/lib/queries/name-request';
import { approvals, bls, containers, customsEntries, doCharges, doHandoffs, files, jobs, masterRecords, users } from '@/db/schema';
import { requireActiveSession } from '@/lib/auth';
import { notifyDoQueue } from '@/lib/line-accounts';
import { isPartnerRelease } from '@/lib/job-types';
import { describeResults, partnerByName, sendToPartner } from '@/lib/partner-notify';
import { formatDate, formatDateTime } from '@/lib/format';
import { canEditBlAtDo } from '@/lib/do-letter';
import { hasBlBrackets } from '@/lib/bl-format';
import { backWithOk, day, isFrameworkError, logActivity, newId, number, recordStatus, required, runAction, runInline, text } from './common';
import { jobIsOtherCargo, requireJobActor, requireBlEditor } from '@/lib/job-actor';
import { assertSalePrice } from '@/lib/sale/price-store';
import { readDays } from '@/lib/free-time';
import { readContainerRows } from '@/lib/admin-job-rows';
import { duplicateContainers } from '@/lib/intake-checks';
import { nextContainerNos } from '@/lib/container-no';
import { syncSentJobsAfter } from '@/lib/transport-request/sync';
import { changesSince, jobSnapshot } from '@/lib/job-changes';

/**
 * การแก้ไขข้อมูลทั้งหมดผ่าน server action
 *
 * ทุกตัวเรียก requireActiveSession() ซึ่งตรวจกับฐานข้อมูลจริงว่า session ยังไม่ถูกเพิกถอน
 * ต่างจากการอ่านหน้าเว็บที่ใช้คุกกี้อย่างเดียวเพื่อความเร็ว
 */

async function latestApprovalRow(jobId: string, type: 'AN' | 'FN') {
  const [row] = await db
    .select()
    .from(approvals)
    .where(and(eq(approvals.jobId, jobId), eq(approvals.approvalType, type)))
    .orderBy(desc(approvals.requestedAt))
    .limit(1);
  return row ?? null;
}

/** ส่งงานเข้าคิวอนุมัติ */
async function requestApprovalImpl(formData: FormData) {
  const jobId = required(formData.get('jobId'), 'งาน', 80);
  const user = await requireJobActor(jobId, ['PAINT']);
  const type = text(formData.get('type'), 4) === 'FN' ? 'FN' : 'AN';

  const pending = await latestApprovalRow(jobId, type);
  if (pending?.status === 'PENDING') throw new Error('รายการนี้รออนุมัติอยู่แล้ว');
  if (type === 'FN') {
    const an = await latestApprovalRow(jobId, 'AN');
    if (an?.status !== 'APPROVED') throw new Error('ต้องผ่านการอนุมัติ AN ก่อน');
  }

  /*
   * ส่งอนุมัติ AN ต้องมีไฟล์เอกสารต้นเรื่องแนบอยู่ก่อน
   *
   * NAMKANG อนุมัติโดยเปิดไฟล์ AN/BL ดูเทียบกับข้อมูลที่คีย์ไว้ ถ้าไม่มีไฟล์
   * ก็ไม่มีอะไรให้ตรวจ รายการจะไปค้างอยู่ในคิวเขาจนกว่าจะมีคนย้อนกลับมาแนบให้
   *
   * งานที่นำเข้าจากไฟล์ตาราง (CSV/Excel) เข้าข่ายนี้ทั้งชุด เพราะมีข้อมูลครบ
   * แต่ยังไม่มีไฟล์ ก่อนหน้านี้กดส่งอนุมัติได้เลยซึ่งไปตกค้างฝั่งปลายทาง
   *
   * ตรวจฝั่งเซิร์ฟเวอร์ด้วย ไม่ใช่แค่ซ่อนปุ่ม เพราะการกดหลายรายการพร้อมกัน
   * ส่ง id มาตรง ๆ และฟอร์มถูกยิงตรงได้ กติกาจึงไม่ควรอยู่แค่ฝั่งเบราว์เซอร์
   */
  if (type === 'AN') {
    const [file] = await db
      .select({ id: files.id })
      .from(files)
      .where(and(
        eq(files.jobId, jobId),
        eq(files.isCurrent, true),
        inArray(files.category, ['ARRIVAL_NOTICE', 'BL']),
      ))
      .limit(1);
    if (!file) throw new Error('ยังไม่มีไฟล์ AN หรือ BL แนบไว้ — แนบไฟล์ก่อนส่งอนุมัติ');
    await assertNamesApproved(jobId);
  }

  /*
   * Other cargo (MO / TO) — Head Officer ทำเองทั้งเส้น ไม่ต้องรอใครอนุมัติ
   * บันทึกเป็นการอนุมัติจริง (มีแถว approvals) ทุกหน้าที่ดูสถานะ AN / FN จึงเห็นว่าผ่านแล้วเหมือนงานปกติ
   */
  if (await jobIsOtherCargo(jobId)) {
    const autoId = newId('APR');
    await db.insert(approvals).values({
      id: autoId, jobId, approvalType: type, status: 'APPROVED', requestedBy: user.id,
      decidedBy: user.id, decidedAt: new Date(), reason: 'อนุมัติอัตโนมัติ (Other cargo)',
    });
    const approved = type === 'AN' ? 'AN_APPROVED' : 'FN_APPROVED';
    await db.update(jobs).set({ status: approved, updatedBy: user.id, updatedAt: new Date() }).where(eq(jobs.id, jobId));
    await recordStatus(jobId, null, approved, `${type} อนุมัติอัตโนมัติ — Other cargo (Head Officer ทำเอง)`, user.id);
    await logActivity(user.id, `AUTO_APPROVE_${type}`, 'APPROVAL', autoId, { jobId });
    revalidatePath('/other/msfz');
    revalidatePath('/other/transit');
    return;
  }

  const id = newId('APR');
  await db.insert(approvals).values({
    id, jobId, approvalType: type, status: 'PENDING', requestedBy: user.id,
  });
  const status = type === 'AN' ? 'WAITING_AN_APPROVAL' : 'WAITING_FN_APPROVAL';
  await db.update(jobs).set({ status, updatedBy: user.id, updatedAt: new Date() }).where(eq(jobs.id, jobId));
  await recordStatus(jobId, null, status, `ส่งอนุมัติ ${type}`, user.id);
  await logActivity(user.id, `REQUEST_${type}`, 'APPROVAL', id, { jobId });

  revalidatePath('/pending');
}

/**
 * ส่งอนุมัติหลายรายการพร้อมกัน
 *
 * ทำทีละใบด้วยตรรกะเดิม ไม่ได้เขียน query รวบ เพื่อให้เงื่อนไขทุกข้อ
 * (รออนุมัติอยู่แล้ว · FN ต้องผ่าน AN ก่อน) มีผลเหมือนกดทีละใบเป๊ะ
 *
 * ใบไหนติดเงื่อนไขก็ข้ามไปทำใบถัดไป แล้วสรุปท้ายว่าทำได้กี่ใบ ติดกี่ใบ
 * ถ้าล้มทั้งชุดเพราะใบเดียว ผู้ใช้ต้องมานั่งไล่หาว่าใบไหนพังเอง
 */
async function requestApprovalManyImpl(formData: FormData) {
  const ids = String(formData.get('jobIds') ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  if (!ids.length) throw new Error('ยังไม่ได้เลือกรายการ');
  const type = text(formData.get('type'), 4) === 'FN' ? 'FN' : 'AN';

  let done = 0;
  const failed: string[] = [];
  for (const jobId of ids) {
    const one = new FormData();
    one.set('jobId', jobId);
    one.set('type', type);
    try {
      await requestApprovalImpl(one);
      done += 1;
    } catch (error) {
      failed.push(error instanceof Error ? error.message : String(error));
    }
  }

  if (!done) throw new Error(failed[0] ?? 'ส่งอนุมัติไม่สำเร็จ');
  if (failed.length) {
    throw new Error(`ส่งอนุมัติแล้ว ${done} รายการ · ไม่สำเร็จ ${failed.length} รายการ: ${failed[0]}`);
  }
}

/**
 * อนุมัติหลายรายการพร้อมกัน — ของ NAMKANG ที่หน้าอนุมัติข้อมูล BL
 *
 * รับเป็น id ของรายการอนุมัติ ไม่ใช่ id งาน เพราะตรรกะเดิมยึดจากตรงนั้น
 * และกันกรณีที่รายการถูกตัดสินไปแล้วระหว่างที่หน้าจอยังค้างอยู่
 */
async function decideApprovalManyImpl(formData: FormData) {
  const ids = [...new Set(String(formData.get('approvalIds') ?? '').split(',').map((v) => v.trim()).filter(Boolean))];
  if (!ids.length) throw new Error('ยังไม่ได้เลือกรายการ');

  /*
   * ต้องระบุมาให้ชัดว่าอนุมัติหรือตีกลับ ไม่เดาให้
   *
   * เดิมค่าที่ไม่ใช่ APPROVED ตกเป็น REJECTED ทั้งหมด รวมถึงกรณีที่ไม่ได้ส่งมาเลย
   * ซึ่งทำให้ปุ่ม "อนุมัติ" ที่ลืมส่งค่ากลายเป็นการตีกลับ แล้วไปติดเงื่อนไข
   * ว่าต้องมีเหตุผล จนขึ้น error ที่อ่านแล้วไม่รู้ว่าเกี่ยวอะไรกับปุ่มที่เพิ่งกด
   *
   * ปฏิเสธไปเลยดีกว่าเดา เพราะสองทางนี้ให้ผลตรงข้ามกันและย้อนคืนยาก
   */
  const raw = text(formData.get('decision'), 10);
  if (raw !== 'APPROVED' && raw !== 'REJECTED') {
    throw new Error('ไม่ได้ระบุว่าอนุมัติหรือตีกลับ');
  }
  const decision = raw;
  const reason = text(formData.get('reason'), 1000);

  let done = 0;
  const failed: string[] = [];
  // คนอื่นตัดสินไปก่อนระหว่างที่หน้าจอยังค้าง — ไม่ใช่ข้อผิดพลาด แค่ข้ามไป แล้วบอกว่าใครทำ
  const skipped: string[] = [];
  for (const approvalId of ids) {
    const one = new FormData();
    one.set('approvalId', approvalId);
    one.set('decision', decision);
    one.set('reason', reason);
    try {
      await decideApprovalImpl(one);
      done += 1;
    } catch (error) {
      if (error instanceof AlreadyDecided) skipped.push(error.message);
      else failed.push(error instanceof Error ? error.message : String(error));
    }
  }

  const skipNote = skipped.length ? `ข้าม ${skipped.length} รายการที่มีคนตัดสินไปแล้ว (${skipped[0]}${skipped.length > 1 ? ' …' : ''})` : '';
  if (!done) throw new Error(failed[0] ?? (skipNote || 'ดำเนินการไม่สำเร็จ'));
  if (failed.length) {
    throw new Error(`ทำแล้ว ${done} รายการ · ไม่สำเร็จ ${failed.length} รายการ: ${failed[0]}${skipNote ? ` · ${skipNote}` : ''}`);
  }
  if (skipNote) await backWithOk(`${decision === 'APPROVED' ? 'อนุมัติ' : 'ตีกลับ'}แล้ว ${done} รายการ · ${skipNote}`);
}

/** รายการถูกตัดสินไปแล้ว (มักเป็นอีกคนกดชุดเดียวกันพร้อมกัน) — ชุดใหญ่ข้ามไป ไม่นับเป็นข้อผิดพลาด */
class AlreadyDecided extends Error {}

/** "BL XXX — สมชาย อนุมัติไปแล้ว 23/11/2026 10:15" */
async function alreadyDecided(approvalId: string) {
  const [r] = await db.select({
    status: approvals.status, at: approvals.decidedAt, who: users.displayName, bl: jobs.blNo, jobNo: jobs.jobNo,
  }).from(approvals)
    .leftJoin(users, eq(users.id, approvals.decidedBy))
    .leftJoin(jobs, eq(jobs.id, approvals.jobId))
    .where(eq(approvals.id, approvalId)).limit(1);
  const what = r?.status === 'APPROVED' ? 'อนุมัติไปแล้ว' : r?.status === 'REJECTED' ? 'ตีกลับไปแล้ว' : 'ตัดสินไปแล้ว';
  return new AlreadyDecided(`${r?.bl || r?.jobNo || 'รายการนี้'} — ${r?.who ?? 'มีคน'}${what}${r?.at ? ` ${formatDateTime(r.at)}` : ''}`);
}

/** อนุมัติหรือตีกลับ — AN เป็นสิทธิ์ NAMKANG ส่วน FN เป็นของ FAH */
async function decideApprovalImpl(formData: FormData) {
  const approvalId = required(formData.get('approvalId'), 'รายการอนุมัติ', 80);
  const decision = text(formData.get('decision'), 10) === 'APPROVED' ? 'APPROVED' : 'REJECTED';
  const reason = text(formData.get('reason'), 1000);
  if (decision === 'REJECTED' && !reason) throw new Error('การไม่อนุมัติต้องระบุเหตุผล');

  const [approval] = await db.select().from(approvals).where(eq(approvals.id, approvalId)).limit(1);
  if (!approval) throw new Error('ไม่พบรายการอนุมัติ');
  if (approval.status !== 'PENDING') throw await alreadyDecided(approvalId);

  // Approve B/L — Head Officer และ Senior Officer อนุมัติได้ทั้งคู่
  const user = await requireActiveSession(
    approval.approvalType === 'AN' ? ['NAMKANG', 'FAH'] : ['FAH'],
  );
  // แก้งานระหว่างรออนุมัติแล้วเปลี่ยนไปใช้ชื่อที่ยังไม่ผ่าน ก็อนุมัติ B/L ไม่ได้
  if (approval.approvalType === 'AN' && decision === 'APPROVED') await assertNamesApproved(approval.jobId);

  /*
   * ตัดสินได้ครั้งเดียว — สองคนกดชุดเดียวกันพร้อมกัน ผ่านการเช็กข้างบนได้ทั้งคู่
   * จึงให้ฐานข้อมูลตัดสินอีกชั้น: อัปเดตเฉพาะแถวที่ยัง PENDING อยู่ คนที่มาทีหลังได้ 0 แถว
   * แล้วหยุดตรงนี้ ไม่ไปเปลี่ยนสถานะงาน / บันทึกประวัติซ้ำ
   */
  const won = await db.update(approvals)
    .set({ status: decision, reason, decidedBy: user.id, decidedAt: new Date() })
    .where(and(eq(approvals.id, approvalId), eq(approvals.status, 'PENDING')))
    .returning({ id: approvals.id });
  if (!won.length) throw await alreadyDecided(approvalId);

  const next =
    decision === 'REJECTED'
      ? approval.approvalType === 'AN' ? 'AN_REJECTED' : 'FN_REJECTED'
      : approval.approvalType === 'AN' ? 'AN_APPROVED' : 'FN_APPROVED';

  await db.update(jobs)
    .set({ status: next, updatedBy: user.id, updatedAt: new Date() })
    .where(eq(jobs.id, approval.jobId));
  await recordStatus(approval.jobId, approval.status, next,
    decision === 'REJECTED' ? `ตีกลับ: ${reason}` : 'อนุมัติแล้ว', user.id);
  await logActivity(user.id, `DECIDE_${approval.approvalType}`, 'APPROVAL', approvalId, { decision });
  // งานจาก BL ที่ AN ผ่านแล้วย้ายไปแท็บ "เข้าตารางหลักแล้ว" ของ Waiting list
  revalidatePath('/waiting-list');

  revalidatePath('/pending');
  revalidatePath('/nam/approve');
  revalidatePath('/fah/fn');
  revalidatePath('/overview');
}

/** FAH ยืนยัน ETA และวันที่ขนย้าย — ETA จึงกลายเป็นตัวจริง แสดง (OFC) */
async function saveDoHandoffImpl(formData: FormData) {
  const user = await requireActiveSession(['FAH']);
  const jobId = required(formData.get('jobId'), 'งาน', 80);
  const eta = day(formData.get('eta'));
  if (!eta) throw new Error('กรุณาระบุ ETA');

  const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  if (!job) throw new Error('ไม่พบงาน');

  // หน้า Invoice DO ไม่มีช่องนี้แล้ว ถ้าฟอร์มไม่ส่งมาต้องคงค่าเดิมไว้ ไม่ใช่ล้างทิ้ง
  // เพราะวันสุดท้ายของ DET คำนวณจากวันนี้ ล้างแล้วคอลัมน์นั้นจะว่างทั้งระบบ
  const transportDate = formData.has('transportDate')
    ? day(formData.get('transportDate'))
    : job.transportDate;
  // FAH เลือก Partner จาก Master Data เก็บชื่อไว้ด้วยเพื่อให้รายงานเก่ายังอ่านออก
  const partnerId = text(formData.get('partnerId'), 80);
  let partnerName = text(formData.get('partnerName'), 180);
  if (partnerId) {
    const [partner] = await db.select({ name: masterRecords.name })
      .from(masterRecords).where(eq(masterRecords.id, partnerId)).limit(1);
    if (!partner) throw new Error('ไม่พบ Partner ที่เลือก');
    partnerName = partner.name;
  }
  const note = text(formData.get('note'), 1000);

  const terminalId = text(formData.get('terminalId'), 80) || job.terminalId;
  const portId = text(formData.get('portId'), 80) || job.portId;

  /*
   * ท่าต้นทาง — เก็บเป็นข้อความตัวพิมพ์ใหญ่เหมือนหน้ารับงานและหน้าแก้ BL
   * เพราะท่าต่างประเทศหลายแห่งไม่มีใน Master Data จึงเลือกจากรายการหรือพิมพ์เองก็ได้
   *
   * ล้างค่าได้ถ้าช่องถูกส่งมาว่าง แต่ถ้าฟอร์มไม่มีช่องนี้เลยต้องคงค่าเดิมไว้
   */
  const originPort = formData.has('originPort')
    ? text(formData.get('originPort'), 200).toUpperCase() || null
    : job.originPort;

  /*
   * เลข BL แก้ได้เฉพาะสายเรือที่ออกเลขตัวจริงหลังเรือเข้า
   *
   * ตรวจฝั่งเซิร์ฟเวอร์ด้วย ไม่พึ่งแค่การซ่อนช่องบนหน้าจอ เพราะฟอร์มถูกยิงตรงได้
   * และเลข BL เป็นตัวที่ทุกฝ่ายใช้อ้างถึงงาน แก้ผิดใบแล้วตามแก้ยาก
   *
   * แก้ที่ตาราง bls ด้วย เพราะจดหมายแลก DO กับหน้าอื่นอ่านเลขจากตารางนั้น
   * ถ้าแก้แค่ jobs.bl_no เลขสองที่จะไม่ตรงกัน
   */
  const blNo = text(formData.get('blNo'), 120);
  const allowBlEdit = canEditBlAtDo(job.shipline);
  if (blNo && blNo !== job.blNo && !allowBlEdit) {
    throw new Error('สายเรือนี้แก้เลข BL ที่หน้านี้ไม่ได้ กรุณาแก้ที่หน้างานคงค้าง');
  }
  // ปุ่ม "บันทึกอย่างเดียว" กับ "บันทึกและส่ง Partner" ยิง action เดียวกัน ต่างที่ค่านี้
  const sendToPartner = text(formData.get('sendToPartner'), 4) === '1';

  /*
   * ส่ง Partner ต้องมีท่าต้นทางก่อน — Partner ใช้ตัวนี้ตั้งเรื่องแลก DO
   *
   * บังคับเฉพาะตอนส่ง ไม่บังคับตอนกดบันทึก เพราะ FAH มักได้ ETA มาก่อน
   * แล้วค่อยรู้ท่าต้นทางจาก Invoice DO ทีหลัง ถ้าบังคับตอนบันทึกจะคีย์อะไรไว้ไม่ได้เลย
   *
   * ตรวจฝั่งเซิร์ฟเวอร์ด้วย ไม่พึ่งแค่การซ่อนปุ่มบนหน้าจอ เพราะฟอร์มถูกยิงตรงได้
   */
  // งานในแท็บ "รอ Surrender" กรอกและบันทึกไว้ก่อนได้ แต่ส่งได้เมื่อ Head Officer อัปเดต Surrender เป็นเคลียร์แล้ว
  if (sendToPartner && job.surrenderStatus !== 'CLEARED') {
    throw new Error('Surrender ยังไม่เคลียร์ — ยังส่ง Partner ไม่ได้');
  }
  if (sendToPartner && !originPort) {
    throw new Error('กรุณาระบุ Port of Loading ก่อนส่งให้ Partner');
  }
  /*
   * สายที่แก้เลข BL ได้ (ออกเลขจริงหลังเรือเข้า) ต้องมีเลขในวงเล็บก่อนส่ง เช่น "KNT2600123 (MEDU1234567)"
   * ใช้ค่าที่ส่งมาในฟอร์มนี้ก่อน เพราะ FAH มักแก้เลขแล้วกดส่งในครั้งเดียว
   */
  // DEM / DET ตั้งต้น N/A ตั้งแต่ใส่ข้อมูล BL — ต้องมีก่อนส่ง Partner (ใช้ค่าในฟอร์มนี้ก่อน)
  // Combine (ปุ่มที่หัวข้อ DET) — DEM กับ DET ใช้จำนวนวันเดียวกัน
  const demDetCombined = formData.has('demDetCombined') ? text(formData.get('demDetCombined'), 2) === '1' : job.demDetCombined;
  const demDays = readDays(formData, 'demDays', job.demDays, 'DEM FREE');
  const detDays = demDetCombined ? demDays : readDays(formData, 'detDays', job.detDays, 'DET FREE');
  const storageFreeDays = readDays(formData, 'storageFreeDays', job.storageFreeDays, 'STORAGE FREE') ?? 3;
  if (sendToPartner && (demDays === null || detDays === null)) {
    throw new Error('กรุณากรอก DEM FREE และ DET FREE (วัน) ก่อนส่งให้ Partner');
  }
  if (sendToPartner && allowBlEdit && !hasBlBrackets(blNo || job.blNo)) {
    throw new Error('สายเรือนี้ต้องใส่เลข BL ที่มีวงเล็บ ( ) ก่อนส่ง Partner เช่น KNT2600123 (MEDU1234567)');
  }

  const [existing] = await db.select().from(doHandoffs).where(eq(doHandoffs.jobId, jobId)).limit(1);
  /*
   * กันส่ง Partner ซ้ำ — เดิมกดยืนยันแล้วหน้าจอไม่เปลี่ยนทันที ผู้ใช้กดซ้ำ ระบบส่ง LINE ซ้ำทุกครั้ง (2 ข้อความต่อ 1 งาน)
   * ส่งไปแล้วไม่ส่งอีก (ขอแก้ไขหลังส่ง Partner เป็นอีกเส้นทางหนึ่ง)
   */
  if (sendToPartner && existing?.sentAt) {
    throw new Error('งานนี้ส่ง Partner ไปแล้ว — ไม่ได้ส่งซ้ำ');
  }
  const values = {
    jobId, etaOfficial: eta, transportDate, partnerName, note,
    portId, terminalId,
    sentBy: sendToPartner ? user.id : existing?.sentBy ?? null,
    sentAt: sendToPartner ? new Date() : existing?.sentAt ?? null,
    updatedAt: new Date(),
  };
  if (existing) await db.update(doHandoffs).set(values).where(eq(doHandoffs.id, existing.id));
  else await db.insert(doHandoffs).values({ id: newId('DO'), ...values });

  await db.update(jobs).set({
    eta, etaIsOfficial: true, transportDate, originPort, portId, terminalId,
    demDays, detDays, storageFreeDays, demDetCombined,
    ...(allowBlEdit && blNo ? { blNo } : {}),
    releasePartner: partnerName || job.releasePartner,
    status: sendToPartner ? 'DO_SENT' : job.status,
    updatedBy: user.id, updatedAt: new Date(),
  }).where(eq(jobs.id, jobId));

  // งานส่วนใหญ่มี BL ใบเดียว แก้ให้ตรงกัน ใบอื่นไม่แตะเพราะไม่รู้ว่าผู้ใช้หมายถึงใบไหน
  if (allowBlEdit && blNo && blNo !== job.blNo) {
    const rows = await db.select({ id: bls.id }).from(bls).where(eq(bls.jobId, jobId));
    if (rows.length === 1) {
      await db.update(bls).set({ blNo, updatedAt: new Date() }).where(eq(bls.id, rows[0].id));
    }
  }
  if (sendToPartner) {
    await recordStatus(jobId, job.status, 'DO_SENT',
      `ส่ง DO ให้ ${partnerName || 'Partner'}`, user.id);
    /*
     * แจ้งกลุ่ม LINE เฉพาะตอนกดส่งจริง การกดบันทึกเฉย ๆ ยังไม่เข้าคิวของ ANN/MAY
     * งาน MUO ไม่เข้าคิวแลก DO (Partner ภายนอกแลกเอง) จึงไม่แจ้ง
     */
    if (!isPartnerRelease(await jobTypeCodeOf(job.jobTypeId))) {
      await notifyDoQueue([{
        blNo: blNo || job.blNo, jobNo: job.jobNo,
        consigneeName: await consigneeNameOf(job.consigneeId),
        eta: formatDate(eta),
      }], 'FAH');
    }
  }
  await logActivity(user.id, sendToPartner ? 'SEND_DO_PARTNER' : 'SAVE_DO_HANDOFF',
    'JOB', jobId, { eta, transportDate, originPort, partnerName, demDays, detDays, storageFreeDays });
  // ข้อมูล KOLA เป็นหลัก — งานที่ส่งตารางขนส่ง SHIPME แล้ว แก้ BL / ตู้ = ส่งตามให้ SHIPME ทันที (transport-request/sync.ts)
  syncSentJobsAfter([jobId], user.displayName);

  revalidatePath('/fah/do');
  revalidatePath('/pending');
}

/** NAMKANG อัปเดตสถานะ Surrender BL */
async function updateSurrenderImpl(formData: FormData) {
  const user = await requireActiveSession(['NAMKANG']);
  const jobId = required(formData.get('jobId'), 'งาน', 80);
  const status = text(formData.get('surrenderStatus'), 20);
  if (!['PENDING', 'CLEARED', 'ISSUE'].includes(status)) throw new Error('สถานะไม่ถูกต้อง');
  // ยืนยันข้อมูลลูกค้าแล้ว = ระบุ Surrender ครบแล้ว จึงถอยกลับเป็นรอดำเนินการไม่ได้
  if (status === 'PENDING') {
    const [job] = await db.select({ confirmedAt: jobs.customerConfirmedAt }).from(jobs).where(eq(jobs.id, jobId)).limit(1);
    if (job?.confirmedAt) throw new Error('งานนี้ยืนยันข้อมูลไปแล้ว เปลี่ยน Surrender กลับเป็นรอดำเนินการไม่ได้');
  }

  await db.update(jobs)
    .set({ surrenderStatus: status, updatedBy: user.id, updatedAt: new Date() })
    .where(eq(jobs.id, jobId));
  await recordStatus(jobId, null, `SURRENDER_${status}`, text(formData.get('note'), 500), user.id);
  await logActivity(user.id, 'UPDATE_SURRENDER', 'JOB', jobId, { status });

  revalidatePath('/nam/customer');
  // แท็บ "Surrender แล้ว" / "รอ Surrender" ของ Senior Officer แบ่งด้วยสถานะนี้
  revalidatePath('/fah/do');
  revalidatePath('/nam/release');
}

/** NAMKANG เลือก Client in Charge ในตาราง */
async function saveClientInChargeImpl(formData: FormData) {
  const user = await requireActiveSession(['NAMKANG']);
  const jobId = required(formData.get('jobId'), 'งาน', 80);
  const personId = text(formData.get('personId'), 80);

  // เลือกจาก Master Data เท่านั้น กันชื่อที่สะกดกันคนละแบบ
  if (personId) {
    const [person] = await db.select({ id: masterRecords.id })
      .from(masterRecords).where(eq(masterRecords.id, personId)).limit(1);
    if (!person) throw new Error('ไม่พบ Client in Charge ที่เลือก');
    await assertNamesUsable([personId]);
  }

  await db.update(jobs)
    .set({ personId: personId || null, updatedBy: user.id, updatedAt: new Date() })
    .where(eq(jobs.id, jobId));
  await logActivity(user.id, 'SET_CLIENT_IN_CHARGE', 'JOB', jobId, { personId });

  revalidatePath('/nam/customer');
}

/**
 * NAMKANG ยืนยันข้อมูลลูกค้า — งานจะย้ายไปแท็บ "อัปเดต/อัปโหลดแล้ว"
 *
 * ตรวจครบสามอย่างฝั่งเซิร์ฟเวอร์ด้วย ไม่พึ่งแค่ปุ่มที่ซ่อนไว้บนหน้าจอ
 * เพราะฟอร์มถูกยิงตรงได้ และข้อมูลอาจถูกแก้จากหน้าอื่นระหว่างนั้น
 */
async function confirmCustomerInfoImpl(formData: FormData) {
  const user = await requireActiveSession(['NAMKANG']);
  const jobId = required(formData.get('jobId'), 'งาน', 80);

  const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  if (!job) throw new Error('ไม่พบงาน');
  if (!job.personId) throw new Error('กรุณาเลือก Client in Charge ก่อน');
  if (job.surrenderStatus === 'PENDING') throw new Error('กรุณาระบุสถานะ Surrender BL ก่อน');

  const [invoice] = await db.select({ id: files.id })
    .from(files)
    .where(and(eq(files.jobId, jobId), eq(files.category, 'INVOICE_GOODS'), eq(files.isCurrent, true)))
    .limit(1);
  if (!invoice) throw new Error('กรุณาอัปโหลด Invoice สินค้าก่อน');

  await db.update(jobs).set({
    customerConfirmedAt: new Date(), customerConfirmedBy: user.id,
    updatedBy: user.id, updatedAt: new Date(),
  }).where(eq(jobs.id, jobId));
  await recordStatus(jobId, job.status, 'CUSTOMER_CONFIRMED', text(formData.get('note'), 500), user.id);
  await logActivity(user.id, 'CONFIRM_CUSTOMER_INFO', 'JOB', jobId, {});

  revalidatePath('/nam/customer');
  revalidatePath('/nam/release');
}

/**
 * ชื่อลูกค้าสำหรับใส่ในข้อความแจ้งเตือน
 *
 * แยกออกมาเพราะทั้งสองทางที่ส่งเข้าคิวแลก DO ต้องใช้เหมือนกัน
 * หาไม่เจอก็คืน null แล้วข้อความจะข้ามบรรทัดนั้นไป ไม่ใช่ล้มทั้งการแจ้งเตือน
 */
async function consigneeNameOf(consigneeId: string | null): Promise<string | null> {
  if (!consigneeId) return null;
  const [row] = await db.select({ name: masterRecords.name })
    .from(masterRecords).where(eq(masterRecords.id, consigneeId)).limit(1);
  return row?.name ?? null;
}

/** รหัส Job Type ของงาน — ใช้แยกงาน MUO (Partner ภายนอกปล่อยเอง) */
async function jobTypeCodeOf(jobTypeId: string | null): Promise<string | null> {
  if (!jobTypeId) return null;
  const [row] = await db.select({ code: masterRecords.code })
    .from(masterRecords).where(eq(masterRecords.id, jobTypeId)).limit(1);
  return row?.code ?? null;
}

/**
 * PAINT ส่งชุดปล่อย E-Office ให้ Partner
 *
 * Partner ที่ผูกช่องทางไว้ (Master Data → Port Release Partner) ได้รับไฟล์ที่เซ็นแล้วทันที:
 * Email แนบ PDF · LINE ส่งลิงก์ดาวน์โหลด — ผลแต่ละช่องทางขึ้นแถบแจ้งผลและไทม์ไลน์ของงาน
 * ส่งช่องทางไหนไม่สำเร็จก็ยังถือว่าส่ง Partner แล้ว (บันทึกไปก่อนแล้ว) ให้คนกดเห็นแล้วส่งเองต่อ
 *
 * ต้องมีไฟล์ชุดปล่อยที่เซ็นแล้วก่อน ตรวจฝั่งเซิร์ฟเวอร์ด้วยไม่พึ่งแค่ปุ่มบนหน้าจอ
 * เพราะฟอร์มถูกยิงตรงได้ และไฟล์อาจถูกเปลี่ยนจากหน้าอื่นระหว่างนั้น
 */
async function sendEofficeToPartnerImpl(formData: FormData) {
  const jobId = required(formData.get('jobId'), 'งาน', 80);
  const user = await requireJobActor(jobId, ['PAINT']);

  const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  if (!job) throw new Error('ไม่พบงาน');
  if (job.eofficeSentAt) throw new Error('ส่ง Partner ไปแล้ว');

  const [signed] = await db.select({
    id: files.id, storageKey: files.storageKey, fileName: files.fileName, mimeType: files.mimeType,
  })
    .from(files)
    .where(and(eq(files.jobId, jobId), eq(files.category, 'EOFFICE_SIGNED'), eq(files.isCurrent, true)))
    .limit(1);
  if (!signed) throw new Error('ยังไม่มีไฟล์ชุดปล่อยที่เซ็นแล้ว');

  await db.update(jobs).set({
    eofficeSentAt: new Date(), eofficeSentBy: user.id,
    updatedBy: user.id, updatedAt: new Date(),
  }).where(eq(jobs.id, jobId));
  await recordStatus(jobId, job.status, 'EOFFICE_SENT_PARTNER',
    text(formData.get('note'), 500) || 'ส่งชุดปล่อย E-Office ให้ Partner', user.id);
  await logActivity(user.id, 'SEND_EOFFICE_PARTNER', 'JOB', jobId, {});

  const consigneeName = await consigneeNameOf(job.consigneeId);
  const muo = isPartnerRelease(await jobTypeCodeOf(job.jobTypeId));

  /*
   * ส่งไฟล์ชุดปล่อยให้ Partner ตามช่องทางที่ผูกไว้ — sendToPartner() ไม่ throw
   * Partner ที่ไม่ได้ผูกช่องทาง (เช่น SHIPME) ได้ [] กลับมา ไม่มีอะไรเปลี่ยนจากเดิม
   */
  const containerRows = await db.select({ no: containers.containerNo }).from(containers)
    .where(eq(containers.jobId, jobId)).orderBy(containers.containerNo);
  const [entry] = await db.select({ declarationNo: customsEntries.declarationNo }).from(customsEntries)
    .where(eq(customsEntries.jobId, jobId)).orderBy(desc(customsEntries.updatedAt)).limit(1);
  const results = await sendToPartner(await partnerByName(job.releasePartner), {
    jobNo: job.jobNo, blNo: job.blNo, declarationNo: entry?.declarationNo ?? null, consigneeName,
    vessel: [job.vessel, job.voyage].filter(Boolean).join(' V.') || null,
    containerNos: containerRows.map((c) => c.no).filter((v): v is string => Boolean(v)),
  }, signed);
  if (results.length) {
    await recordStatus(jobId, job.status, 'PARTNER_NOTIFIED',
      `ส่งชุดปล่อยให้ ${job.releasePartner} · ${describeResults(results)}`, user.id);
  }

  /*
   * แจ้งกลุ่ม LINE ว่ามีรายการใหม่เข้าคิวแลก DO
   *
   * อยู่หลังบันทึกทุกอย่างเสร็จแล้ว และ notifyDoQueue() ไม่ throw ไม่ว่าอะไรเกิดขึ้น
   * การส่งไม่สำเร็จจึงไม่ทำให้ผู้ใช้กดส่ง Partner ไม่ได้
   * งาน MUO ไม่เข้าคิวแลก DO (Partner ภายนอกแลกเอง) จึงไม่แจ้ง
   */
  if (!muo) {
    await notifyDoQueue([{
      blNo: job.blNo, jobNo: job.jobNo, consigneeName, eta: formatDate(job.eta),
    }], 'PAINT');
  }

  revalidatePath('/paint/eoffice-signed');
  revalidatePath('/pending');
  revalidatePath('/nam/haul');
  // ผลการส่งแต่ละช่องทางขึ้นแถบแจ้งผล — ส่งไม่สำเร็จจะเห็นทันทีว่าต้องส่งเองช่องไหน
  if (results.length) await backWithOk(`ส่ง Partner แล้ว · ${describeResults(results)}`);
}

/**
 * ANN ส่งชุดแลก D/O ให้สายเรือแล้ว
 *
 * ต้องรวมชุดแลก DO ไว้ก่อน เพราะนั่นคือของที่ส่งออกไปจริง
 * ตรวจฝั่งเซิร์ฟเวอร์ด้วย ไม่พึ่งแค่ปุ่มบนหน้าจอ เพราะฟอร์มถูกยิงตรงได้
 */
async function markDoExchangedImpl(formData: FormData) {
  const user = await requireActiveSession(['ANN']);
  const jobId = required(formData.get('jobId'), 'งาน', 80);

  const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  if (!job) throw new Error('ไม่พบงาน');
  if (job.doExchangedAt) throw new Error('ส่งแลก DO ไปแล้ว');

  const [merged] = await db.select({ id: files.id })
    .from(files)
    .where(and(eq(files.jobId, jobId), eq(files.category, 'DO_MERGED'), eq(files.isCurrent, true)))
    .limit(1);
  if (!merged) throw new Error('ยังไม่ได้รวมชุดแลก DO');

  await db.update(jobs).set({
    doExchangedAt: new Date(), doExchangedBy: user.id,
    updatedBy: user.id, updatedAt: new Date(),
  }).where(eq(jobs.id, jobId));
  await recordStatus(jobId, job.status, 'DO_EXCHANGED',
    text(formData.get('note'), 500) || 'ส่งชุดแลก D/O ให้สายเรือ', user.id);
  await logActivity(user.id, 'MARK_DO_EXCHANGED', 'JOB', jobId, {});

  revalidatePath('/do-exchange');
  revalidatePath('/pending');
}

/**
 * MAY บันทึกยอดที่ต้องชำระค่าแลก D/O
 *
 * อ่านมาจาก Invoice DO ที่เปิดดูคู่กันในแผงเดียวกัน เก็บไว้เพื่อให้เปิดมาอีกกี่ครั้ง
 * ก็ยังได้ข้อความเบิกชุดเดิม ไม่ต้องเปิดไฟล์อ่านซ้ำทุกรอบ
 * ล้างช่องให้ว่างได้ เผื่อกรอกผิดแล้วอยากลบทิ้งก่อนกรอกใหม่
 */
async function saveDoPayAmountImpl(formData: FormData) {
  const user = await requireActiveSession(['MAY']);
  const jobId = required(formData.get('jobId'), 'งาน', 80);

  const [job] = await db.select({ id: jobs.id }).from(jobs).where(eq(jobs.id, jobId)).limit(1);
  if (!job) throw new Error('ไม่พบงาน');

  const raw = text(formData.get('amount'), 30);
  let amount: string | null = null;
  if (raw) {
    const n = number(formData.get('amount'), NaN);
    if (!Number.isFinite(n) || n < 0) throw new Error('ยอดชำระต้องเป็นตัวเลขไม่ติดลบ');
    amount = n.toFixed(2);
  }
  // หัวข้อค่าใช้จ่าย (มัดจำ · DEM · DET …) บันทึกแยกทีละหัวข้อที่ actions/do-charges.ts
  await db.update(jobs).set({
    doPayAmount: amount,
    doPayAmountBy: amount ? user.id : null,
    doPayAmountAt: amount ? new Date() : null,
    updatedBy: user.id, updatedAt: new Date(),
  }).where(eq(jobs.id, jobId));
  await logActivity(user.id, 'SAVE_DO_PAY_AMOUNT', 'JOB', jobId, { amount });

  revalidatePath('/may/do-pay');
}

/**
 * MAY กดตั้งเบิก — คัดลอกข้อความไปส่งเบิกเงินแล้ว
 *
 * ต้องมียอดก่อน เพราะข้อความเบิกที่ไม่มียอดส่งไปก็ใช้ไม่ได้
 * ตรวจฝั่งเซิร์ฟเวอร์ด้วย ไม่พึ่งแค่ปุ่มบนหน้าจอ เพราะฟอร์มถูกยิงตรงได้
 *
 * รับยอดมาพร้อมกันได้ด้วย บนมือถือจะได้พิมพ์ยอดแล้วกดตั้งเบิกจบในปุ่มเดียว
 * ไม่ต้องกดบันทึกยอดก่อนแล้วค่อยกดตั้งเบิกอีกที
 */
async function markDoClaimedImpl(formData: FormData) {
  const user = await requireActiveSession(['MAY']);
  const jobId = required(formData.get('jobId'), 'งาน', 80);

  const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  if (!job) throw new Error('ไม่พบงาน');
  if (job.doClaimedAt) throw new Error('ตั้งเบิกไปแล้ว');

  const raw = text(formData.get('amount'), 30);
  let amount = job.doPayAmount;
  if (raw) {
    const n = number(formData.get('amount'), NaN);
    if (!Number.isFinite(n) || n < 0) throw new Error('ยอดชำระต้องเป็นตัวเลขไม่ติดลบ');
    amount = n.toFixed(2);
  }
  if (!amount) throw new Error('กรุณากรอกยอดชำระก่อนกดตั้งเบิก');

  const now = new Date();
  await db.update(jobs).set({
    doPayAmount: amount,
    doPayAmountBy: job.doPayAmountBy ?? user.id,
    doPayAmountAt: job.doPayAmountAt ?? now,
    doClaimedAt: now, doClaimedBy: user.id,
    updatedBy: user.id, updatedAt: now,
  }).where(eq(jobs.id, jobId));
  // หัวข้อค่าใช้จ่ายที่บันทึกไว้ตั้งเบิกไปพร้อมค่า DO — ข้อความเบิกที่คัดลอกไปมีครบทุกหัวข้อแล้ว
  const charges = await db.update(doCharges).set({ claimedAt: now, claimedBy: user.id, updatedAt: now })
    .where(and(eq(doCharges.jobId, jobId), isNull(doCharges.claimedAt)))
    .returning({ topicName: doCharges.topicName, amount: doCharges.amount });
  await logActivity(user.id, 'MARK_DO_CLAIMED', 'JOB', jobId, { amount, charges });

  revalidatePath('/may/do-pay');
}

/** ปล่อยสินค้า — ต้องมี E-Office และ Surrender เคลียร์แล้วเท่านั้น */
async function releaseJobImpl(formData: FormData) {
  const user = await requireActiveSession(['NAMKANG']);
  const jobId = required(formData.get('jobId'), 'งาน', 80);

  const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  if (!job) throw new Error('ไม่พบงาน');
  if (job.surrenderStatus !== 'CLEARED') throw new Error('Surrender ยังไม่เคลียร์');

  await db.update(jobs).set({
    releaseStatus: 'RELEASED', status: 'RELEASED',
    updatedBy: user.id, updatedAt: new Date(),
  }).where(eq(jobs.id, jobId));
  await recordStatus(jobId, job.status, 'RELEASED', text(formData.get('note'), 500) || 'แจ้งปล่อยสินค้า', user.id);
  await logActivity(user.id, 'RELEASE_JOB', 'JOB', jobId, {});

  revalidatePath('/nam/release');
  revalidatePath('/overview');
}

/** FAH ตีกลับ Draft ให้ PAINT แก้แล้วส่งใหม่ */
async function rejectDraftImpl(formData: FormData) {
  const user = await requireActiveSession(['FAH']);
  const jobId = required(formData.get('jobId'), 'งาน', 80);
  const reason = required(formData.get('reason'), 'เหตุผล', 1000);

  await db.update(jobs).set({
    draftStatus: 'REJECTED', draftRejectReason: reason,
    updatedBy: user.id, updatedAt: new Date(),
  }).where(eq(jobs.id, jobId));
  await recordStatus(jobId, 'SUBMITTED', 'DRAFT_REJECTED', `FAH ตีกลับ Draft: ${reason}`, user.id);
  await logActivity(user.id, 'REJECT_DRAFT', 'JOB', jobId, { reason });

  revalidatePath('/fah/draft');
  revalidatePath('/pending');
}

/**
 * แก้ข้อมูล BL ที่คีย์ผิดตอนรับงาน
 *
 * ยังไม่ผ่านอนุมัติ AN จึงแก้ได้อิสระ ที่แก้บ่อยคือ DEM/DET เพราะสายเรือแจ้งมาทีหลัง
 * เก็บจำนวนวันไว้ ไม่ได้เก็บวันสุดท้าย เพราะวันสุดท้ายคำนวณจาก ETA ซึ่งเปลี่ยนได้อีก
 */
async function updateBlInfoImpl(formData: FormData) {
  const jobId = required(formData.get('jobId'), 'งาน', 80);
  const user = await requireBlEditor([jobId]);  // Senior / Head Officer แก้งานที่รออนุมัติ B/L และงานใน Waiting list ได้ด้วย

  const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  if (!job) throw new Error('ไม่พบงาน');

  // ว่าง = N/A — บังคับกรอกที่ Upload Invoice of D/O ก่อนส่ง Partner
  const demDays = readDays(formData, 'demDays', job.demDays, 'DEM FREE');
  const detDays = readDays(formData, 'detDays', job.detDays, 'DET FREE');

  /*
   * ช่องที่ฟอร์มไม่ได้ส่งมาต้องคงค่าเดิมไว้ ไม่ใช่ล้างทิ้ง
   *
   * ฟอร์มนี้กว้างขึ้นเรื่อย ๆ และบางหน้าส่งมาไม่ครบทุกช่อง
   * ถ้าใช้ text() ตรง ๆ ช่องที่ไม่ได้ส่งจะกลายเป็นค่าว่างแล้วข้อมูลเดิมหาย
   */
  const keep = (field: string, current: string | null, max = 200) =>
    (formData.has(field) ? text(formData.get(field), max) : current) || null;
  const keepNum = (field: string, current: string | null) => {
    if (!formData.has(field)) return current;
    const raw = text(formData.get(field), 40);
    return raw ? String(number(formData.get(field), 0)) : null;
  };

  /*
   * Shipper ที่เลือกต้องมีอยู่จริง — ตรวจก่อนเขียน
   *
   * ฟอร์มส่งมาเป็น id จากช่องซ่อน ซึ่งยิงตรงได้ ถ้าปล่อยผ่าน jobs.shipper_id
   * จะชี้ไปของที่ไม่มีอยู่ แล้วคอลัมน์ Shipper ในตารางจะว่างเปล่า
   * โดยไม่มีอะไรบอกว่าเพราะอะไร (เป็น left join จึงไม่ error)
   */
  const shipperId = keep('shipperId', job.shipperId, 80);
  if (shipperId && shipperId !== job.shipperId) {
    const [found] = await db.select({ id: masterRecords.id }).from(masterRecords)
      .where(and(eq(masterRecords.id, shipperId), eq(masterRecords.type, 'shippers')))
      .limit(1);
    if (!found) throw new Error('ไม่พบ Shipper ที่เลือก');
  }
  // เปลี่ยนไปใช้ชื่อที่ยังรออนุมัติไม่ได้ · ชื่อเดิมของงานที่ค้างอยู่ก่อนแล้วไม่ขวางการแก้ช่องอื่น
  const changed = (field: string, current: string | null) => {
    const value = keep(field, current, 80);
    return value === current ? null : value;
  };
  await assertNamesUsable([changed('shipperId', job.shipperId), changed('consigneeId', job.consigneeId),
    changed('notifyPartyId', job.notifyPartyId), changed('personId', job.personId)]);
  const before = await jobSnapshot(jobId);

  await db.update(jobs).set({
    blNo: text(formData.get('blNo'), 120) || job.blNo,
    vessel: text(formData.get('vessel'), 120),
    voyage: text(formData.get('voyage'), 80),
    eta: day(formData.get('eta')) ?? job.eta,
    // แผงแก้ข้อมูล BL ไม่มีช่องวันที่ขนย้ายแล้ว — ไม่ได้ส่งมา = คงค่าเดิม
    transportDate: formData.has('transportDate') ? day(formData.get('transportDate')) : job.transportDate,
    demDays,
    detDays,
    product: text(formData.get('product'), 1000),

    // ---------- ช่องที่เพิ่มให้แก้ได้ ----------
    blType: keep('blType', job.blType, 40),
    shipline: keep('shipline', job.shipline, 120),
    originPort: keep('originPort', job.originPort, 200),
    unitAmount: keepNum('unitAmount', job.unitAmount),
    packageType: keep('packageType', job.packageType, 60),
    grossWeight: keepNum('grossWeight', job.grossWeight),
    goodsValue: keepNum('goodsValue', job.goodsValue),
    goodsCurrency: keep('goodsCurrency', job.goodsCurrency, 10),
    // master ที่เลือกจากรายการ — ค่าว่างแปลว่าไม่ได้เลือก จึงเก็บเป็น null
    shipperId,
    consigneeId: keep('consigneeId', job.consigneeId, 80),
    notifyPartyId: keep('notifyPartyId', job.notifyPartyId, 80),
    personId: keep('personId', job.personId, 80),
    jobTypeId: keep('jobTypeId', job.jobTypeId, 80),
    portId: keep('portId', job.portId, 80),
    terminalId: keep('terminalId', job.terminalId, 80),
    customerNote: keep('customerNote', job.customerNote, 1000),

    updatedBy: user.id,
    updatedAt: new Date(),
  }).where(eq(jobs.id, jobId));

  /*
   * Shipper เก็บไว้สองที่ ต้องแก้ให้ตรงกันทั้งคู่
   *
   * ตารางงานคงค้างอ่านชื่อจาก jobs.shipper_id ส่วนตาราง bls ถือ Shipper ของ BL แต่ละใบ
   * (หน้ารับงานให้เลือกแยกต่อใบ เพราะงานหนึ่งมีหลาย BL ที่คนละผู้ส่งได้)
   * ถ้าแก้แค่ฝั่ง jobs ตารางจะขึ้นชื่อใหม่แต่ตัว BL ยังเป็นชื่อเดิม
   *
   * แก้ bls เฉพาะตอนมีใบเดียว เหมือนที่เลข BL ทำอยู่แล้วในหน้า Invoice DO
   * มีหลายใบแล้วไม่รู้ว่าผู้ใช้หมายถึงใบไหน เดาแล้วแก้ผิดใบยังแย่กว่าไม่แก้
   */
  if (formData.has('shipperId') && shipperId !== job.shipperId) {
    const rows = await db.select({ id: bls.id }).from(bls).where(eq(bls.jobId, jobId));
    if (rows.length === 1) {
      const [shipper] = shipperId
        ? await db.select({ name: masterRecords.name }).from(masterRecords)
            .where(eq(masterRecords.id, shipperId)).limit(1)
        : [];
      await db.update(bls)
        .set({ shipperId, shipperName: shipper?.name ?? '', updatedAt: new Date() })
        .where(eq(bls.id, rows[0].id));
    }
  }

  // ---------- ตู้ (แผงแก้ข้อมูล BL ส่งรายการตู้มาทั้งชุด) ----------
  let boxes: { kept: number; added: number; removed: number } | null = null;
  if (formData.has('ct_edit')) {
    const ctRows = readContainerRows(formData);
    const dups = duplicateContainers(ctRows.map((r) => r.containerNo));
    if (dups.length) throw new Error(`เลขตู้ซ้ำในรายการ: ${dups.join(', ')}`);
    boxes = await db.transaction(async (tx) => {
      const old = await tx.select({ id: containers.id }).from(containers).where(eq(containers.jobId, jobId));
      const keepIds = new Set(ctRows.filter((r) => r.id).map((r) => r.id));
      const drop = old.map((r) => r.id).filter((id) => !keepIds.has(id));
      if (drop.length) await tx.delete(containers).where(inArray(containers.id, drop));
      for (const r of ctRows.filter((row) => row.id)) {
        await tx.update(containers).set({
          containerNo: r.containerNo, containerType: r.containerType, sealNo: r.sealNo, weight: r.weight, updatedAt: new Date(),
        }).where(and(eq(containers.id, r.id), eq(containers.jobId, jobId)));
      }
      const added = ctRows.filter((row) => !row.id);
      if (added.length) {
        const typeId = keep('jobTypeId', job.jobTypeId, 80);
        const [type] = typeId ? await tx.select({ code: masterRecords.code }).from(masterRecords).where(eq(masterRecords.id, typeId)).limit(1) : [];
        const runningNos = await nextContainerNos(tx, (type?.code || 'MU').toUpperCase(), added.length);
        await tx.insert(containers).values(added.map((r, i) => ({
          id: newId('CT'), jobId, jobNo: job.jobNo, runningNo: runningNos[i],
          containerNo: r.containerNo, containerType: r.containerType, sealNo: r.sealNo, weight: r.weight,
        })));
      }
      return { kept: keepIds.size, added: added.length, removed: drop.length };
    });
  }

  // รายงานอนุมัติ / แก้ไข ของ Admin อ่านจาก changes
  await logActivity(user.id, 'UPDATE_BL_INFO', 'JOB', jobId, { demDays, detDays, boxes, changes: await changesSince(jobId, before) });
  // ข้อมูล KOLA เป็นหลัก — งานที่ส่งตารางขนส่ง SHIPME แล้ว แก้ BL / ตู้ = ส่งตามให้ SHIPME ทันที (transport-request/sync.ts)
  syncSentJobsAfter([jobId], user.displayName);
  revalidatePath('/pending');
  revalidatePath('/nam/approve');
  revalidatePath('/bl-review', 'layout');
  // ช่องที่เพิ่มมามีผลกับหน้าอื่นด้วย เช่น SHIPLINE ที่หน้าแลก DO ใช้เลือกแบบฟอร์มจดหมาย
  revalidatePath('/jobs');
  revalidatePath('/overview');
  revalidatePath('/do-exchange');
}

/**
 * PAINT ส่ง Draft ที่สร้างเสร็จแล้วให้ FAH ตรวจ
 *
 * ก่อนหน้านี้ไม่มีขั้นนี้ Draft ที่ automate สร้างเสร็จจะค้างที่ CREATED
 * ส่วนคิวของ FAH กรอง SUBMITTED จึงไม่มีงานไหลไปถึงเลย
 * ตีกลับแล้วแก้ไฟล์ใหม่ก็กดส่งซ้ำได้จากตรงนี้
 */
async function submitDraftForReviewImpl(formData: FormData) {
  const user = await requireActiveSession(['PAINT']);
  const jobId = required(formData.get('jobId'), 'งาน', 80);

  const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  if (!job) throw new Error('ไม่พบงาน');
  if (!job.draftRefNo) throw new Error('ยังไม่มีเลข Ref No. ต้องสร้าง Draft ให้เสร็จก่อน');
  if (job.draftStatus === 'SUBMITTED') throw new Error('ส่งให้ Senior Officer ตรวจอยู่แล้ว');
  if (job.customsStatus === 'FILED') throw new Error('งานนี้ได้เลขใบขนแล้ว ไม่ต้องส่งตรวจซ้ำ');
  // ไม่บังคับราคาจาก Sale ที่ขั้น Draft แล้ว (ทีมขอ) — ยังบังคับตอน Senior Officer ยื่นใบขน / บันทึกเลขใบขน

  await db.update(jobs).set({
    draftStatus: 'SUBMITTED', draftRejectReason: null,
    updatedBy: user.id, updatedAt: new Date(),
  }).where(eq(jobs.id, jobId));
  await recordStatus(jobId, job.draftStatus, 'ENTRY_DRAFTED',
    job.draftStatus === 'REJECTED' ? 'PAINT แก้แล้วส่ง Draft ให้ Senior Officer ตรวจอีกครั้ง' : 'PAINT ส่ง Draft ให้ Senior Officer ตรวจ',
    user.id);
  await logActivity(user.id, 'SUBMIT_DRAFT_REVIEW', 'JOB', jobId, { refNo: job.draftRefNo });

  revalidatePath('/pending');
  revalidatePath('/fah/draft');
}

/** บันทึกเลขใบขนด้วยมือ (ใช้เมื่อไม่ได้ผ่าน Automation Hub) */
async function fileCustomsEntryImpl(formData: FormData) {
  const jobId = required(formData.get('jobId'), 'งาน', 80);
  // Other cargo: Head Officer บันทึกเลขใบขนเองได้ (ไม่มีขั้น Senior Officer ตรวจ Draft)
  const user = await requireJobActor(jobId, ['FAH']);
  const declarationNo = required(formData.get('declarationNo'), 'เลขที่ใบขน', 120);
  // ราคาเก็บลูกค้าจาก Sale ต้องยืนยันก่อนยิงใบขน (lib/sale/price-store.ts)
  await assertSalePrice(jobId);

  const [existing] = await db.select().from(customsEntries)
    .where(eq(customsEntries.jobId, jobId)).orderBy(desc(customsEntries.updatedAt)).limit(1);

  if (existing) {
    await db.update(customsEntries).set({
      declarationNo, status: 'FILED', filedBy: user.id, filedAt: new Date(), updatedAt: new Date(),
    }).where(eq(customsEntries.id, existing.id));
  } else {
    await db.insert(customsEntries).values({
      id: newId('CUS'), jobId, declarationNo, status: 'FILED',
      amount: String(number(formData.get('amount'))),
      createdBy: user.id, filedBy: user.id, filedAt: new Date(),
    });
  }

  await db.update(jobs).set({
    customsStatus: 'FILED', status: 'CUSTOMS_FILED',
    updatedBy: user.id, updatedAt: new Date(),
  }).where(eq(jobs.id, jobId));
  await recordStatus(jobId, null, 'CUSTOMS_FILED', `เลขใบขน ${declarationNo}`, user.id);
  await logActivity(user.id, 'FILE_CUSTOMS', 'JOB', jobId, { declarationNo });

  revalidatePath('/fah/draft');
  revalidatePath('/pending');
}

/* ----------------------------------------------------------
   ทุกคำสั่งข้างบนถูกห่อด้วย runAction ก่อนผูกกับปุ่มบนหน้าเว็บ
   ข้อผิดพลาดที่ผู้ใช้แก้เองได้จะกลับไปหน้าเดิมพร้อมข้อความ
   แทนที่จะเด้งหน้า 500 Internal Server Error ที่อ่านไม่ออก
   ---------------------------------------------------------- */

export async function requestApproval(formData: FormData) {
  return runAction(() => requestApprovalImpl(formData));
}

export async function requestApprovalMany(formData: FormData) {
  return runAction(() => requestApprovalManyImpl(formData));
}

export async function decideApprovalMany(formData: FormData) {
  return runAction(() => decideApprovalManyImpl(formData));
}

export async function decideApproval(formData: FormData) {
  return runAction(() => decideApprovalImpl(formData));
}

export async function saveDoHandoff(formData: FormData) {
  return runAction(() => saveDoHandoffImpl(formData));
}

/**
 * แผงกรอก Upload Invoice of D/O — บันทึก / ส่ง Partner แล้วคืนผลให้หน้าจอแสดงใต้ปุ่ม
 * ไม่ redirect แบบ runAction เพราะแผงต้องเปิดค้างไว้และบอกได้ทันทีว่าบันทึกแล้วหรือติดอะไร
 */
export async function saveDoHandoffResult(formData: FormData): Promise<{ ok: true; at: string } | { ok: false; error: string }> {
  try {
    await saveDoHandoffImpl(formData);
    return { ok: true, at: new Date().toISOString() };
  } catch (error) {
    if (isFrameworkError(error)) throw error;
    return { ok: false, error: error instanceof Error && error.message ? error.message : 'บันทึกไม่สำเร็จ' };
  }
}

/**
 * ส่ง Partner หลายงานพร้อมกัน (Upload Invoice of D/O > ติ๊กหลายรายการ)
 *
 * ใช้ค่าที่บันทึกไว้แล้วของแต่ละงาน ไม่ได้รับค่าจากฟอร์ม — ต้องกรอกและกดบันทึกในแผงก่อน
 * เงื่อนไขเดียวกับปุ่มส่งทีละงาน: ETA · Port of Loading · Partner · DEM / DET · เลข BL มี ( ) (สายที่แก้เลขได้)
 * งานที่ยังขาดข้อมูลข้ามไป แล้วบอกว่าใบไหนขาดอะไร งานที่ครบส่งไปตามปกติ
 */
export async function sendDoHandoffMany(formData: FormData) {
  return runAction(async () => {
    const ids = [...new Set(String(formData.get('jobIds') ?? '').split(',').map((v) => v.trim()).filter(Boolean))];
    if (!ids.length) throw new Error('ยังไม่ได้เลือกงาน');
    const rows = await db.select().from(jobs).where(inArray(jobs.id, ids));
    const handoffs = await db.select({ jobId: doHandoffs.jobId, note: doHandoffs.note, sentAt: doHandoffs.sentAt })
      .from(doHandoffs).where(inArray(doHandoffs.jobId, ids));
    const failed: string[] = [];
    let sent = 0;
    for (const job of rows) {
      const name = job.blNo ?? job.jobNo;
      const handoff = handoffs.find((h) => h.jobId === job.id);
      if (handoff?.sentAt) continue;
      if (job.surrenderStatus !== 'CLEARED') { failed.push(`${name}: Surrender ยังไม่เคลียร์`); continue; }
      const missing = [
        !job.eta && 'ETA',
        !job.originPort && 'Port of Loading',
        !job.releasePartner && 'Partner',
        (job.demDays === null || job.detDays === null) && 'DEM / DET',
        canEditBlAtDo(job.shipline) && !hasBlBrackets(job.blNo) && 'เลข BL ที่มี ( )',
      ].filter(Boolean);
      if (missing.length) { failed.push(`${name}: ยังไม่ได้บันทึก ${missing.join(' · ')}`); continue; }
      const fd = new FormData();
      fd.set('jobId', job.id);
      fd.set('eta', job.eta!);
      fd.set('partnerName', job.releasePartner!);
      fd.set('note', handoff?.note ?? '');
      fd.set('sendToPartner', '1');
      try { await saveDoHandoffImpl(fd); sent += 1; } catch (e) {
        failed.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (failed.length) {
      throw new Error(`ส่ง Partner แล้ว ${sent} งาน · ไม่ได้ส่ง ${failed.length} งาน — ${failed.slice(0, 5).join(' · ')}${failed.length > 5 ? ' …' : ''}`);
    }
    await backWithOk(`ส่ง Partner แล้ว ${sent} งาน`);
  });
}

export async function updateSurrender(formData: FormData) {
  return runAction(() => updateSurrenderImpl(formData));
}

export async function saveClientInCharge(formData: FormData) {
  return runAction(() => saveClientInChargeImpl(formData));
}

export async function confirmCustomerInfo(formData: FormData) {
  return runAction(() => confirmCustomerInfoImpl(formData));
}

/**
 * ยืนยันข้อมูลลูกค้าหลายงานพร้อมกัน (Upload cargo Invoice > ติ๊กหลายรายการ)
 * ใช้กติกาเดียวกับทีละงาน · งานที่ยังขาดข้อมูลข้ามไป แล้วบอกว่าใบไหนขาดอะไร
 */
export async function confirmCustomerInfoMany(formData: FormData) {
  return runAction(async () => {
    const ids = [...new Set(String(formData.get('jobIds') ?? '').split(',').map((v) => v.trim()).filter(Boolean))];
    if (!ids.length) throw new Error('ยังไม่ได้เลือกงาน');
    const failed: string[] = [];
    for (const id of ids) {
      const fd = new FormData();
      fd.set('jobId', id);
      try { await confirmCustomerInfoImpl(fd); } catch (e) {
        const [j] = await db.select({ blNo: jobs.blNo, jobNo: jobs.jobNo }).from(jobs).where(eq(jobs.id, id)).limit(1);
        failed.push(`${j?.blNo ?? j?.jobNo ?? id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (failed.length) throw new Error(`ยืนยันแล้ว ${ids.length - failed.length} งาน · ไม่สำเร็จ ${failed.length} งาน — ${failed.slice(0, 5).join(' · ')}`);
  });
}

export async function sendEofficeToPartner(formData: FormData) {
  return runAction(() => sendEofficeToPartnerImpl(formData));
}

export async function markDoExchanged(formData: FormData) {
  return runAction(() => markDoExchangedImpl(formData));
}

export async function saveDoPayAmount(formData: FormData) {
  return runAction(() => saveDoPayAmountImpl(formData));
}

export async function markDoClaimed(formData: FormData) {
  return runAction(() => markDoClaimedImpl(formData));
}

export async function releaseJob(formData: FormData) {
  return runAction(() => releaseJobImpl(formData));
}

export async function rejectDraft(formData: FormData) {
  return runAction(() => rejectDraftImpl(formData));
}

export async function fileCustomsEntry(formData: FormData) {
  return runAction(() => fileCustomsEntryImpl(formData));
}

export async function submitDraftForReview(formData: FormData) {
  return runAction(() => submitDraftForReviewImpl(formData));
}


export async function updateBlInfo(formData: FormData) {
  return runAction(() => updateBlInfoImpl(formData));
}

/** บันทึกจากแผงแก้ข้อมูล BL — ไม่สำเร็จคืนข้อความให้แผงแสดงเอง ค่าที่กรอกไว้ไม่หาย */
export async function saveBlEdit(formData: FormData) {
  return runInline(() => updateBlInfoImpl(formData));
}
