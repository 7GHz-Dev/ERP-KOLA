'use server';

import { revalidatePath } from 'next/cache';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { masterRecords } from '@/db/schema';
import { requireActiveSession } from '@/lib/auth';
import { nextMasterCode } from '@/lib/master-code';
import { NAME_REQUEST_APPROVERS, NAME_REQUEST_LABELS, readNameRequest, writeNameRequest } from '@/lib/name-request';
import { backWithOk, logActivity, required, runAction, text } from './common';

/**
 * Senior หรือ Head Officer ตัดสินคำขอเพิ่ม Shipper / Consignee / Notify Party
 *
 * อนุมัติ = เปิดใช้และออกรหัสให้ งานที่ใช้ชื่อนี้ส่งอนุมัติ B/L ได้ทันที
 * ไม่อนุมัติ = ชื่อไม่ขึ้นในรายการเลือกอีก งานที่ใช้อยู่ต้องแก้ไปเลือกชื่ออื่น (ขอชื่อเดิมใหม่ได้)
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

  const set = decision === 'APPROVED'
    ? { isActive: true, value: null, code: row.code || await nextMasterCode(row.type) }
    : { value: writeNameRequest({ ...request, nameRequest: 'REJECTED', reason, decidedBy: user.displayName }) };
  // สองคนกดพร้อมกันได้คนเดียว — อัปเดตเฉพาะแถวที่คำขอยังเป็นตัวเดิม
  const won = await db.update(masterRecords).set({ ...set, updatedAt: new Date() })
    .where(and(eq(masterRecords.id, id), eq(masterRecords.isActive, false), eq(masterRecords.value, row.value!)))
    .returning({ id: masterRecords.id });
  if (!won.length) throw new Error('คำขอนี้มีคนตัดสินไปแล้ว');

  await logActivity(user.id, `${decision}_MASTER`, row.type, id, { name: row.name, reason });
  revalidatePath('/name-requests');
  revalidatePath('/pending');
  revalidatePath('/other', 'layout');
  revalidatePath('/master');
  return backWithOk(`${decision === 'APPROVED' ? 'อนุมัติ' : 'ไม่อนุมัติ'} ${NAME_REQUEST_LABELS[row.type]} ${row.name} แล้ว`);
}

export async function decideNameRequest(formData: FormData) {
  return runAction(() => decideNameRequestImpl(formData));
}
