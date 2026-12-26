'use server';

import { readDays } from '@/lib/free-time';
import { usedCarJobType } from '@/lib/job-types';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { bls, containers, files, jobSequences, jobs, masterRecords } from '@/db/schema';
import { requireActiveSession, roleAllows } from '@/lib/auth';
import { isOtherCargo } from '@/lib/other-cargo';
import { buildKey, ensureBucket, removeFile, uploadFile } from '@/lib/storage';
import { nextContainerNos } from '@/lib/container-no';
import { masterNames, nextMasterCode, withMasterLock } from '@/lib/master-code';
import { nameKey, similarNames } from '@/lib/name-similar';
import {
  NAME_REQUEST_APPROVERS, NAME_REQUEST_LABELS, readDetails, readNameRequest, writeNameRequest, type NameRequest,
} from '@/lib/name-request';
import { assertNamesUsable } from '@/lib/queries/name-request';
import { day, logActivity, newId, number, recordStatus, required, runAction, runInline, text } from './common';
import {
  averageWeight, duplicateBlMessage, duplicateContainers, isBlDuplicateExempt, normalizeBlNo,
  type DuplicateBl,
} from '@/lib/intake-checks';

/**
 * รับงานเข้าระบบจาก Arrival Notice หรือ BL
 *
 * สร้าง Job เลขใหม่ พร้อมรายการ BL และตู้ แล้วเก็บไฟล์ต้นทางไว้เป็นหลักฐาน
 * ทั้งหมดอยู่ใน transaction เดียว ถ้าพลาดกลางทางจะไม่เหลือ Job ที่ไม่มีข้อมูลค้างไว้
 */

/** เลขงานถัดไปของปีนั้น — ล็อกแถวไว้กันสองคนกดพร้อมกันแล้วได้เลขซ้ำ */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * ใครรับงานเข้าระบบได้ — Import Officer (PAINT) ทุกทาง
 * Senior Officer (FAH) และ Head Officer (NAMKANG) เพิ่มงานจาก BL ได้ที่หน้า Waiting list (BL Waiting Confirm)
 */
const INTAKE_ROLES = ['PAINT', 'FAH', 'NAMKANG'];
// Head Officer รับ AN ได้ด้วยเมื่อเป็นงาน Other cargo (MO / TO) — ดู lib/other-cargo.ts

async function nextJobNo(tx: Tx): Promise<string> {
  const year = String(new Date().getFullYear());
  const prefix = 'KOLA';

  const [existing] = await tx
    .select()
    .from(jobSequences)
    .where(and(eq(jobSequences.year, year), eq(jobSequences.prefix, prefix)))
    .for('update')
    .limit(1);

  let next: number;
  if (existing) {
    next = existing.lastNumber + 1;
    await tx.update(jobSequences)
      .set({ lastNumber: next, updatedAt: new Date() })
      .where(eq(jobSequences.id, existing.id));
  } else {
    next = 1;
    await tx.insert(jobSequences).values({
      id: newId('SEQ'), year, prefix, lastNumber: next,
    });
  }
  return `${prefix}-${year}-${String(next).padStart(4, '0')}`;
}

/** หา id ของ master จากรหัส ใช้เติมค่าตั้งต้นโดยไม่ผูกกับ id ที่อาจเปลี่ยน */
async function masterIdByCode(type: string, code: string): Promise<string | null> {
  const [row] = await db
    .select({ id: masterRecords.id })
    .from(masterRecords)
    .where(and(eq(masterRecords.type, type), sql`upper(${masterRecords.code}) = ${code.toUpperCase()}`))
    .limit(1);
  return row?.id ?? null;
}

/*
 * รถยนต์เก่าที่ notify ไม่ใช่ KOLA ต้องเป็นงานประเภท MUO
 *
 * ฟอร์มรับงานสลับให้ตั้งแต่บนหน้าจอแล้ว แต่ตรงนี้ตรวจซ้ำฝั่งเซิร์ฟเวอร์
 * เพราะโหมดหลายใบแบบตารางในหน้า Waiting list ส่งค่าตั้งต้นมาตรง ๆ ไม่ได้ผ่านหน้าจอนั้น
 * และฟอร์มถูกยิงตรงได้ กติกาที่มีผลกับตัวเลขค่าใช้จ่ายจึงไม่ควรอยู่แค่ฝั่งเบราว์เซอร์
 */
async function applyUsedCarRule(
  jobTypeId: string | null, notifyPartyId: string | null, product: string,
): Promise<string | null> {
  if (!jobTypeId || !notifyPartyId) return jobTypeId;
  if (!/รถยนต์|USED\s*CAR|USED\s*VEHICLE/i.test(product)) return jobTypeId;

  const [current] = await db.select({ code: masterRecords.code })
    .from(masterRecords).where(eq(masterRecords.id, jobTypeId)).limit(1);
  const code = (current?.code ?? '').toUpperCase();
  // ผู้ใช้เลือกประเภทอื่นไว้เอง (เช่น TRANSIT) แปลว่าตั้งใจ ไม่ไปทับ
  if (code !== 'MU' && code !== 'MUO') return jobTypeId;

  const [notify] = await db.select({ name: masterRecords.name })
    .from(masterRecords).where(eq(masterRecords.id, notifyPartyId)).limit(1);
  const want = usedCarJobType(code, notify?.name);
  if (want === code) return jobTypeId;

  return (await masterIdByCode('jobTypes', want)) ?? jobTypeId;
}

/**
 * เลข BL ที่มีอยู่แล้วในงานที่ยังไม่ถูกเก็บเข้าคลัง
 * ดูทั้งตาราง bls และ jobs.bl_no เพราะ FAH แก้เลข BL ที่หน้า Invoice DO ได้ทั้งสองที่
 */
async function existingBls(blNos: string[]): Promise<DuplicateBl[]> {
  const wanted = [...new Set(blNos.map(normalizeBlNo).filter(Boolean))];
  if (!wanted.length) return [];
  const norm = (column: typeof bls.blNo | typeof jobs.blNo) =>
    sql`upper(regexp_replace(coalesce(${column}, ''), '[[:space:]]', '', 'g'))`;

  const [fromBls, fromJobs] = await Promise.all([
    db.select({ blNo: bls.blNo, jobNo: jobs.jobNo })
      .from(bls).innerJoin(jobs, eq(jobs.id, bls.jobId))
      .where(and(eq(jobs.isArchived, false), inArray(norm(bls.blNo), wanted))),
    db.select({ blNo: jobs.blNo, jobNo: jobs.jobNo })
      .from(jobs)
      .where(and(eq(jobs.isArchived, false), inArray(norm(jobs.blNo), wanted))),
  ]);

  const seen = new Set<string>();
  const out: DuplicateBl[] = [];
  for (const r of [...fromBls, ...fromJobs]) {
    const k = `${normalizeBlNo(r.blNo ?? '')}|${r.jobNo}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ blNo: r.blNo ?? '', jobNo: r.jobNo });
  }
  return out;
}

/**
 * หน้ารับงานถามก่อนบันทึกว่าเลข BL ที่กรอกซ้ำกับงานไหนบ้าง จะได้ขึ้นเตือนให้ยืนยัน
 * สายเรือที่ BL ซ้ำได้ตามปกติ (SEALS) ไม่ต้องเตือน
 */
export async function findDuplicateBls(blNos: string[], shipline: string): Promise<DuplicateBl[]> {
  await requireActiveSession(INTAKE_ROLES);
  if (isBlDuplicateExempt(shipline)) return [];
  return existingBls(Array.isArray(blNos) ? blNos.map(String).slice(0, 50) : []);
}

async function createJobFromIntakeImpl(formData: FormData) {
  const user = await requireActiveSession(INTAKE_ROLES);

  const sourceType = text(formData.get('sourceType'), 4) === 'BL' ? 'BL' : 'AN';
  // รับงานจาก Arrival Notice เป็นงานของ Import Officer — Head Officer ได้เฉพาะงาน Other cargo (ตรวจด้านล่างหลังรู้ประเภทงาน)
  if (sourceType === 'AN' && !roleAllows(user.role, ['PAINT', 'NAMKANG'])) {
    throw new Error('รับงานจาก Arrival Notice ได้เฉพาะ Import Officer — ใช้หน้า Waiting list เพื่อเพิ่มงานจาก BL');
  }
  const vessel = required(formData.get('vessel'), 'ชื่อเรือ', 120);

  // รายการ BL และตู้ ส่งมาเป็น JSON เพราะจำนวนแถวไม่แน่นอน
  let blRows: Array<{ blNo: string; shipperId: string; shipperName: string }> = [];
  let containerRows: Array<{ containerNo: string; containerType: string; sealNo?: string }> = [];
  try {
    blRows = JSON.parse(text(formData.get('blRows'), 20000) || '[]');
    containerRows = JSON.parse(text(formData.get('containerRows'), 20000) || '[]');
  } catch {
    throw new Error('ข้อมูล BL หรือตู้ไม่ถูกต้อง');
  }

  blRows = blRows.filter((r) => r?.blNo?.trim());
  containerRows = containerRows.filter((r) => r?.containerNo?.trim());
  if (!blRows.length) throw new Error('กรุณาระบุ BL No. อย่างน้อย 1 รายการ');
  if (blRows.some((r) => !r.shipperId)) throw new Error('กรุณาเลือก Shipper ให้ครบทุก BL');

  // ตู้เดียวกันอยู่สองแถวในงานเดียวไม่ได้ — ตรวจฝั่งเซิร์ฟเวอร์ด้วยเพราะฟอร์มถูกยิงตรงได้
  const dupContainers = duplicateContainers(containerRows.map((r) => r.containerNo));
  if (dupContainers.length) throw new Error(`เลขตู้ซ้ำกัน: ${dupContainers.join(', ')}`);

  const shipline = text(formData.get('shipline'), 180);
  const dupInForm = new Set(blRows.map((r) => normalizeBlNo(r.blNo))).size !== blRows.length;
  if (dupInForm && !isBlDuplicateExempt(shipline)) throw new Error('กรอกเลข BL ซ้ำกันในงานเดียวกัน');

  /*
   * เลข BL ซ้ำกับงานที่มีอยู่ — หน้าจอเตือนและให้ยืนยันก่อนแล้ว จึงส่ง allowDuplicateBl มา
   * ไม่ได้ยืนยัน (เช่นฟอร์มเก่าที่เปิดค้างไว้) ให้หยุดพร้อมบอกว่าซ้ำกับงานไหน
   */
  if (!isBlDuplicateExempt(shipline) && text(formData.get('allowDuplicateBl'), 4) !== '1') {
    const found = await existingBls(blRows.map((r) => r.blNo));
    if (found.length) {
      throw new Error(`เลข BL ซ้ำกับงานที่มีอยู่: ${duplicateBlMessage(found)} — กดบันทึกอีกครั้งแล้วยืนยันถ้าตั้งใจรับซ้ำ`);
    }
  }

  const blob = formData.get('file');
  if (!(blob instanceof File) || blob.size === 0) {
    throw new Error(`กรุณาแนบไฟล์ ${sourceType === 'AN' ? 'Arrival Notice' : 'Bill of Lading'}`);
  }
  if (blob.size > 8 * 1024 * 1024) throw new Error('ไฟล์ต้องมีขนาดไม่เกิน 8 MB');

  const notifyPartyId = text(formData.get('notifyPartyId'), 80) || null;
  const product = text(formData.get('product'), 1000);
  const jobTypeId = await applyUsedCarRule(
    text(formData.get('jobTypeId'), 80) || null, notifyPartyId, product,
  );
  if (sourceType === 'AN' && !roleAllows(user.role, ['PAINT'])) {
    const [type] = jobTypeId
      ? await db.select({ code: masterRecords.code }).from(masterRecords).where(eq(masterRecords.id, jobTypeId)).limit(1)
      : [];
    if (!isOtherCargo(type?.code)) {
      throw new Error('Head Officer รับงานจาก Arrival Notice ได้เฉพาะ Job Type MSFZ - OTHERS / TRANSIT - OTHERS (Other cargo)');
    }
  }

  // ชื่อที่ยังรออนุมัติหรือไม่ผ่าน บันทึกงานไม่ได้ — หน้าจอล็อกปุ่มไว้แล้ว ตรวจซ้ำเพราะฟอร์มถูกยิงตรงได้
  await assertNamesUsable([
    ...blRows.map((r) => r.shipperId), text(formData.get('consigneeId'), 80), notifyPartyId, text(formData.get('personId'), 80),
  ]);

  const grossWeight = number(formData.get('grossWeight'));
  const jobId = newId('JOB');
  const fileId = newId('FIL');
  const category = sourceType === 'AN' ? 'ARRIVAL_NOTICE' : 'BL';
  const key = buildKey(jobId, category, fileId, blob.name);

  // อัปโหลดไฟล์ก่อนเปิด transaction — ถ้าอัปโหลดพลาดจะได้ไม่มีแถวค้างในฐานข้อมูล
  await ensureBucket();
  await uploadFile(key, Buffer.from(await blob.arrayBuffer()), blob.type);

  const jobNo = await db.transaction(async (tx) => {
    const generated = await nextJobNo(tx);

    await tx.insert(jobs).values({
      id: jobId,
      jobNo: generated,
      blNo: blRows[0].blNo.trim(),
      vessel,
      voyage: text(formData.get('voyage'), 80),
      eta: day(formData.get('eta')),
      etaIsOfficial: false,
      shipperId: blRows[0].shipperId,
      consigneeId: text(formData.get('consigneeId'), 80) || null,
      notifyPartyId,
      portId: text(formData.get('portId'), 80) || null,
      // เมืองต้นทางใช้บนจดหมายแลก D/O ซึ่งเขียนเป็นตัวพิมพ์ใหญ่ทั้งหมด
      originPort: text(formData.get('originPort'), 120).toUpperCase() || null,
      terminalId: text(formData.get('terminalId'), 80) || null,
      personId: text(formData.get('personId'), 80) || null,
      jobTypeId,
      status: sourceType === 'BL' ? 'WAITING_ARRIVAL_NOTICE_BL' : 'WAITING_ENTER_BL',
      sourceType,
      blType: text(formData.get('blType'), 40),
      product,
      unitAmount: String(number(formData.get('unitAmount'))),
      packageType: text(formData.get('packageType'), 40),
      grossWeight: String(grossWeight),
      shipline,
      // ว่าง = N/A — FAH กรอกที่ Upload Invoice of D/O ก่อนส่ง Partner
      demDays: readDays(formData, 'demDays', null, 'DEM FREE'),
      detDays: readDays(formData, 'detDays', null, 'DET FREE'),
      createdBy: user.id,
      updatedBy: user.id,
    });

    // ชื่อเอาจาก Master Data ไม่ใช่จากฟอร์ม — ผู้อนุมัติแก้ชื่อระหว่างที่ฟอร์มเปิดรออยู่ได้
    const shipperRows = await tx.select({ id: masterRecords.id, name: masterRecords.name }).from(masterRecords)
      .where(inArray(masterRecords.id, blRows.map((r) => r.shipperId)));
    await tx.insert(bls).values(blRows.map((r) => ({
      id: newId('BL'),
      jobId,
      blNo: r.blNo.trim(),
      blType: text(formData.get('blType'), 40),
      shipperId: r.shipperId,
      shipperName: shipperRows.find((s) => s.id === r.shipperId)?.name ?? r.shipperName ?? '',
    })));

    if (containerRows.length) {
      // รหัส Job Type เป็นตัวนำของเลขประจำตู้ ถ้าไม่ได้เลือกไว้ใช้ MU ตามงานส่วนใหญ่
      const [jobType] = jobTypeId
        ? await tx.select({ code: masterRecords.code }).from(masterRecords)
          .where(eq(masterRecords.id, jobTypeId)).limit(1)
        : [];
      const code = (jobType?.code || 'MU').toUpperCase();
      const runningNos = await nextContainerNos(tx, code, containerRows.length);

      await tx.insert(containers).values(containerRows.map((r, i) => ({
        id: newId('CT'),
        jobId,
        jobNo: generated,
        runningNo: runningNos[i],
        containerNo: r.containerNo.trim(),
        containerType: r.containerType ?? '',
        sealNo: r.sealNo ?? '',
        // น้ำหนักต่อตู้ = น้ำหนักรวมเฉลี่ยเท่ากันทุกตู้ · แก้รายตู้ได้ที่แผงแก้ข้อมูล BL
        weight: averageWeight(grossWeight, containerRows.length) || null,
      })));
    }

    await tx.insert(files).values({
      id: fileId,
      jobId,
      category,
      version: 1,
      storageKey: key,
      fileName: blob.name,
      mimeType: blob.type || 'application/pdf',
      sizeBytes: blob.size,
      isCurrent: true,
      uploadedBy: user.id,
    });

    return generated;
  });

  await recordStatus(jobId, null, sourceType === 'BL' ? 'WAITING_ARRIVAL_NOTICE_BL' : 'WAITING_ENTER_BL',
    `รับงานจาก ${sourceType}`, user.id);
  await logActivity(user.id, 'CREATE_JOB', 'JOB', jobId, { jobNo, sourceType, bls: blRows.length });

  revalidatePath('/pending');
  revalidatePath('/overview');
  revalidatePath('/waiting-list');

  // ไม่พาไปหน้าอื่น เพราะคนรับงานมักคีย์ติดกันหลายใบ
  // คืนเลขงานให้หน้าเดิมขึ้นข้อความแล้วล้างฟอร์มรอใบถัดไป
  return jobNo;
}

/**
 * เพิ่มชื่อใหม่จากกลางฟอร์มรับงาน แผงแก้ BL และ Create Cargo Invoice โดยไม่ต้องเป็น ADMIN
 *
 * ชื่อที่ Import Officer เพิ่ม (Shipper / Consignee / Notify Party / Client in charge) เป็นคำขอให้ Senior หรือ Head Officer อนุมัติก่อน
 * ระหว่างรอเลือกไว้ในฟอร์มได้ แต่บันทึกงานไม่ได้จนกว่าจะอนุมัติ (assertNamesUsable)
 * Senior / Head Officer เพิ่มเองใช้ได้ทันที · request=1 = หน้าของ Import Officer เปิดเป็นคำขอเสมอ
 */
/** เก็บเอกสารและข้อมูลใบงานไปกับคำขอ — คำขอที่มีเอกสารอยู่แล้วไม่ทับ */
async function attachRequestDoc(id: string, asked: NameRequest, file: File | null) {
  const [row] = await db.select({ isActive: masterRecords.isActive, value: masterRecords.value })
    .from(masterRecords).where(eq(masterRecords.id, id)).limit(1);
  const request = row ? readNameRequest(row) : null;
  if (!row || request?.nameRequest !== 'PENDING' || request.doc || (request.jobId && !file)) return;
  const next: NameRequest = {
    ...request,
    personId: request.personId ?? asked.personId,
    jobId: request.jobId ?? asked.jobId,
    details: request.details?.length ? request.details : asked.details,
  };
  if (file) {
    const key = buildKey('name-requests', id, newId('FIL'), file.name);
    await ensureBucket();
    await uploadFile(key, Buffer.from(await file.arrayBuffer()), file.type);
    next.doc = { key, name: file.name.slice(0, 200), type: file.type || 'application/pdf' };
  }
  const saved = await db.update(masterRecords).set({ value: writeNameRequest(next) })
    .where(and(eq(masterRecords.id, id), eq(masterRecords.value, row.value!))).returning({ id: masterRecords.id });
  // ตัดสินไปแล้วหรือมีคนแนบก่อนหน้า — ไฟล์นี้ไม่มีใครอ้างถึง
  if (!saved.length && next.doc) await removeFile(next.doc.key);
}

export type AddedMaster = { id: string; code: string | null; name: string; pending?: boolean };
/** added = เพิ่มแล้ว · same = มีชื่อนี้อยู่แล้ว เพิ่มไม่ได้ · similar = มีชื่อใกล้เคียง ต้องยืนยันก่อน (confirm=1) */
export type QuickAddResult = { added: AddedMaster } | { same: AddedMaster } | { similar: AddedMaster[] };

async function quickAddMasterImpl(formData: FormData): Promise<QuickAddResult> {
  const user = await requireActiveSession(INTAKE_ROLES);
  const type = text(formData.get('type'), 40);
  const label = NAME_REQUEST_LABELS[type];
  if (!label) throw new Error('หัวข้อนี้เพิ่มจากหน้านี้ไม่ได้');
  const name = required(formData.get('name'), `ชื่อ ${label}`, 180);
  const pending = text(formData.get('request'), 4) === '1' || !roleAllows(user.role, NAME_REQUEST_APPROVERS);
  const personId = text(formData.get('personId'), 80);
  const jobId = text(formData.get('jobId'), 80);
  const file = formData.get('file');
  const doc = file instanceof File && file.size > 0 ? file : null;
  if (doc && doc.size > 8 * 1024 * 1024) throw new Error('ไฟล์ต้องมีขนาดไม่เกิน 8 MB');
  const asked: NameRequest = {
    nameRequest: 'PENDING', by: user.id, byName: user.displayName, at: new Date().toISOString(),
    ...(personId ? { personId } : {}), ...(jobId ? { jobId } : {}), details: readDetails(text(formData.get('details'), 4000)),
  };
  const wantCode = text(formData.get('code'), 60).toUpperCase();
  const confirmed = text(formData.get('confirm'), 4) === '1';

  const result = await withMasterLock(type, async (tx): Promise<QuickAddResult> => {
    const rows = await masterNames(eq(masterRecords.type, type), tx);
    const asMatch = (r: (typeof rows)[number]): AddedMaster =>
      ({ id: r.id, code: r.code, name: r.name, pending: !r.isActive });

    const same = rows.filter((r) => nameKey(r.name) === nameKey(name));
    const active = same.find((r) => r.isActive);
    if (active) return { same: asMatch(active) };
    const dup = same.find((r) => readNameRequest(r)?.nameRequest === 'PENDING') ?? same.find((r) => readNameRequest(r));
    if (!dup && same.length) throw new Error('ชื่อนี้มีอยู่แต่ถูกปิดใช้ — ให้ผู้ดูแลระบบเปิดที่ Master Data');
    // มีคนขอชื่อนี้ไว้แล้ว ใช้คำขอเดิม ไม่เปิดซ้ำ
    if (dup && pending && readNameRequest(dup)?.nameRequest === 'PENDING') return { added: asMatch(dup) };

    if (!confirmed) {
      const similar = similarNames(name, rows.filter((r) => r.id !== dup?.id
        && (r.isActive || readNameRequest(r)?.nameRequest === 'PENDING')));
      if (similar.length) return { similar: similar.map(asMatch) };
    }

    let code = wantCode || dup?.code || '';
    if (code && rows.some((r) => r.code === code && r.id !== dup?.id)) {
      throw new Error(`รหัส ${code} มีอยู่แล้ว เว้นว่างให้ระบบตั้งให้ได้`);
    }
    // คำขอยังไม่ออกรหัส — ออกให้ตอนอนุมัติ ชื่อที่ไม่ผ่านจะได้ไม่กินเลข
    if (!code && !pending) code = await nextMasterCode(type, tx);

    const id = dup?.id ?? newId('MD');
    const row = { name, code: code || null, isActive: !pending, value: pending ? writeNameRequest(asked) : null };
    if (dup) await tx.update(masterRecords).set({ ...row, updatedAt: new Date() }).where(eq(masterRecords.id, id));
    else await tx.insert(masterRecords).values({ id, type, ...row });
    return { added: { id, code: row.code, name, pending } };
  });
  // แนบหลังได้ id แล้ว — คำขอเดิมที่ยังไม่มีเอกสาร (หรือส่งไฟล์ไม่สำเร็จรอบก่อน) ได้เอกสารจากรอบนี้
  if ('added' in result && result.added.pending) await attachRequestDoc(result.added.id, asked, doc);
  // ยังไม่ได้เพิ่ม — ให้คนกดเลือกชื่อเดิม หรือยืนยันว่าเป็นคนละราย
  if (!('added' in result)) return result;
  await logActivity(user.id, pending ? 'REQUEST_MASTER' : 'CREATE_MASTER', type, result.added.id,
    { code: result.added.code, name: result.added.name, confirmedDifferent: confirmed });

  revalidatePath('/intake/an');
  revalidatePath('/intake/bl');
  revalidatePath('/master');
  revalidatePath('/name-requests');

  // คืนค่าให้หน้ารับงานเลือกรายการที่เพิ่งเพิ่มในแถวที่กำลังกรอกได้ทันที
  return result;
}

export async function intakeDefaults() {
  const [consigneeId, notifyId, portId, jobTypeId] = await Promise.all([
    masterIdByCode('consignees', 'CNE0001'),
    masterIdByCode('notify', 'NTP0001'),
    masterIdByCode('ports', 'THLCH'),
    masterIdByCode('jobTypes', 'MU'),
  ]);
  return { consigneeId, notifyId, portId, jobTypeId };
}

/* ----------------------------------------------------------
   ทุกคำสั่งข้างบนถูกห่อด้วย runAction ก่อนผูกกับปุ่มบนหน้าเว็บ
   ข้อผิดพลาดที่ผู้ใช้แก้เองได้จะกลับไปหน้าเดิมพร้อมข้อความ
   แทนที่จะเด้งหน้า 500 Internal Server Error ที่อ่านไม่ออก
   ---------------------------------------------------------- */

export async function createJobFromIntake(formData: FormData) {
  return runAction(() => createJobFromIntakeImpl(formData));
}

/** รับงานจากคิวไฟล์ — ข้อผิดพลาดคืนเป็นข้อความ ไม่พากลับหน้าเดิม ไฟล์ใบอื่นในคิวจึงไม่หาย */
export async function submitIntake(formData: FormData) {
  return runInline(() => createJobFromIntakeImpl(formData));
}

/** เพิ่มจากกลางฟอร์มที่กรอกค้างอยู่เสมอ จึงคืนข้อผิดพลาดเป็นข้อความเช่นกัน */
export async function quickAddMaster(formData: FormData) {
  return runInline(() => quickAddMasterImpl(formData));
}
