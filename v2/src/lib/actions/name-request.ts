'use server';

import { revalidatePath } from 'next/cache';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { bls, masterRecords } from '@/db/schema';
import { requireActiveSession } from '@/lib/auth';
import { masterNames, nextMasterCode, withMasterLock } from '@/lib/master-code';
import { nameKey, similarNames } from '@/lib/name-similar';
import { NAME_REQUEST_APPROVERS, NAME_REQUEST_LABELS, readNameRequest, writeNameRequest, type NameState } from '@/lib/name-request';
import { removeFile } from '@/lib/storage';
import { backWithOk, logActivity, required, runAction, text } from './common';

/** ชื่ออื่นในหัวข้อเดียวกันที่ใช้อยู่หรือรออนุมัติ */
const otherNames = async (type: string, id: string, tx?: Parameters<typeof masterNames>[1]) =>
  (await masterNames(eq(masterRecords.type, type), tx)).filter((r) => r.id !== id && (r.isActive || readNameRequest(r)?.nameRequest === 'PENDING'));
const coded = (r: { code: string | null; name: string; isActive: boolean }) => `${[r.code, r.name].filter(Boolean).join(' · ')}${r.isActive ? '' : ' (รออนุมัติ)'}`;

/**
 * Senior หรือ Head Officer ตัดสินคำขอเพิ่ม Shipper / Consignee / Notify Party / Client in charge
 *
 * อนุมัติ = เปิดใช้และออกรหัสให้ ฟอร์มที่เปิดค้างรออยู่บันทึกงานได้ทันที
 * ชื่อที่ขอมาไม่ตรงเอกสาร แก้ให้ถูกแล้วอนุมัติได้เลย (name) — ประวัติเก็บทั้งชื่อที่ขอและชื่อที่แก้
 * ไม่อนุมัติ = ชื่อไม่ขึ้นในรายการเลือกอีก ต้องเลือกชื่ออื่น (ขอชื่อเดิมใหม่ได้)
 */
async function decideNameRequestImpl(formData: FormData) {
  const user = await requireActiveSession(NAME_REQUEST_APPROVERS);
  const id = required(formData.get('id'), 'คำขอ', 80);
  const decision = text(formData.get('decision'), 10);
  if (decision !== 'APPROVED' && decision !== 'REJECTED') throw new Error('ไม่ได้ระบุว่าอนุมัติหรือไม่อนุมัติ');
  const reason = text(formData.get('reason'), 300);
  if (decision === 'REJECTED' && !reason) throw new Error('การไม่อนุมัติต้องระบุเหตุผล');

  const [row] = await db.select().from(masterRecords).where(eq(masterRecords.id, id)).limit(1);
  const request = row ? readNameRequest(row) : null;
  if (!row || request?.nameRequest !== 'PENDING') throw new Error('คำขอนี้มีคนตัดสินไปแล้ว');
  const name = decision === 'APPROVED' ? text(formData.get('name'), 180) || row.name : row.name;

  const won = await withMasterLock(row.type, async (tx) => {
    // ระหว่างรออาจมีคนเพิ่มชื่อเดียวกันจากทางอื่นไปแล้ว
    if (decision === 'APPROVED') {
      const others = await otherNames(row.type, id, tx);
      const same = others.find((r) => r.isActive && nameKey(r.name) === nameKey(name));
      if (same) throw new Error(`มี ${same.code ?? ''} ${same.name} อยู่แล้ว อนุมัติซ้ำไม่ได้ — กดไม่อนุมัติ แล้วให้เลือกชื่อเดิม`);
      // หน้าจอเตือนชื่อใกล้เคียงของชื่อที่ขอมาแล้ว — ชื่อที่แก้ใหม่ต้องผ่านการเตือนด้วย (confirm=1)
      const near = name === row.name || text(formData.get('confirm'), 4) === '1' ? [] : similarNames(name, others);
      if (near.length) throw new Error(`ชื่อที่แก้ใกล้เคียงกับ ${near.map(coded).join(', ')} — ตรวจแล้วกดอนุมัติใหม่`);
    }
    const set = decision === 'APPROVED'
      ? { name, isActive: true, value: null, code: row.code || await nextMasterCode(row.type, tx) }
      : { value: writeNameRequest({ ...request, nameRequest: 'REJECTED', reason, decidedBy: user.displayName, doc: undefined }) };
    // สองคนกดพร้อมกันได้คนเดียว — อัปเดตเฉพาะแถวที่คำขอยังเป็นตัวเดิม
    const updated = await tx.update(masterRecords).set({ ...set, updatedAt: new Date() })
      .where(and(eq(masterRecords.id, id), eq(masterRecords.isActive, false), eq(masterRecords.value, row.value!)))
      .returning({ id: masterRecords.id });
    // BL ของงานที่ใช้ชื่อนี้อยู่ก่อนแล้วเก็บชื่อ Shipper ซ้ำไว้ในตัว ต้องแก้ตาม
    if (updated.length && name !== row.name && row.type === 'shippers') {
      await tx.update(bls).set({ shipperName: name, updatedAt: new Date() }).where(eq(bls.shipperId, id));
    }
    return updated;
  });
  if (!won.length) throw new Error('คำขอนี้มีคนตัดสินไปแล้ว');

  // เอกสารที่แนบมากับคำขอใช้แค่ตอนพิจารณา — ตัวจริงจะแนบกับงานตอนบันทึก · ลบไม่สำเร็จไม่กระทบผลอนุมัติ
  if (request.doc) await removeFile(request.doc.key).catch(() => undefined);

  await logActivity(user.id, `${decision}_MASTER`, row.type, id, {
    name, asked: row.name, by: request.by, byName: request.byName, requestedAt: request.at, reason,
  });
  revalidatePath('/name-requests');
  revalidatePath('/pending');
  revalidatePath('/other', 'layout');
  revalidatePath('/master');
  return backWithOk(`${decision === 'APPROVED' ? 'อนุมัติ' : 'ไม่อนุมัติ'} ${NAME_REQUEST_LABELS[row.type]} ${name} แล้ว${name === row.name ? '' : ` (แก้จาก ${row.name})`}`);
}

/** ตรวจชื่อที่ผู้อนุมัติแก้ ก่อนกดยืนยัน — ซ้ำอนุมัติไม่ได้ ใกล้เคียงให้คนตัดสิน */
export async function checkRequestName(id: string, name: string): Promise<{ same: string | null; similar: string[] }> {
  await requireActiveSession(NAME_REQUEST_APPROVERS);
  const [row] = await db.select({ type: masterRecords.type }).from(masterRecords).where(eq(masterRecords.id, String(id))).limit(1);
  const wanted = String(name).trim().slice(0, 180);
  if (!row || !wanted || !NAME_REQUEST_LABELS[row.type]) return { same: null, similar: [] };
  const others = await otherNames(row.type, String(id));
  const same = others.find((r) => r.isActive && nameKey(r.name) === nameKey(wanted));
  return { same: same ? coded(same) : null, similar: same ? [] : similarNames(wanted, others).map(coded) };
}

/** ผลของคำขอที่ฟอร์มกำลังรอ — ถามเป็นระยะระหว่างรอ (components/useNameStates.ts) */
export async function nameStates(ids: string[]): Promise<NameState[]> {
  await requireActiveSession(['PAINT', ...NAME_REQUEST_APPROVERS]);
  const wanted = (Array.isArray(ids) ? ids : []).map(String).slice(0, 50);
  if (!wanted.length) return [];
  const rows = await db.select({
    id: masterRecords.id, type: masterRecords.type, code: masterRecords.code, name: masterRecords.name,
    isActive: masterRecords.isActive, value: masterRecords.value,
  }).from(masterRecords).where(and(inArray(masterRecords.id, wanted), inArray(masterRecords.type, Object.keys(NAME_REQUEST_LABELS))));
  return rows.map((r) => {
    const request = readNameRequest(r);
    // ปิดใช้โดยไม่มีคำขอ = ผู้ดูแลปิดไปแล้ว ใช้ไม่ได้เหมือนไม่ผ่าน
    return { id: r.id, code: r.code, name: r.name, state: r.isActive ? 'APPROVED' as const : request?.nameRequest ?? 'REJECTED' as const, reason: request?.reason ?? '' };
  });
}

export async function decideNameRequest(formData: FormData) {
  return runAction(() => decideNameRequestImpl(formData));
}
