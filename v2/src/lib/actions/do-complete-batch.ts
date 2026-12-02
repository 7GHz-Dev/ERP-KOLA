'use server';

import { revalidatePath } from 'next/cache';
import { eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { activityLog, jobs, statusHistory } from '@/db/schema';
import { requireActiveSession } from '@/lib/auth';
import { newId } from './common';

/**
 * แถบ ส่งแลก DO แล้ว → DO Complete — ANN กดเมื่อสายเรืออนุมัติ DO แล้ว (เลือกได้หลายรายการ)
 * DO Complete คือสิ่งที่ Transport Request → SHIPME และป้าย ✓ DO ที่ SHIPME ใช้ดูว่า DO พร้อม
 * กดผิดย้อนกลับไปแถบ ส่งแลก DO แล้ว ได้ (undoDoCompleteBatch)
 */
export type DoCompleteState = { error: string; message: string };

function selectedIds(data: FormData): string[] {
  const input = data.getAll('jobId');
  if (!input.length || input.length > 100 || new Set(input).size !== input.length
    || input.some((id) => typeof id !== 'string' || !id.trim() || id.length > 80)) {
    throw new Error('กรุณาเลือก 1–100 รายการโดยไม่ซ้ำกัน');
  }
  return input as string[];
}

async function run(data: FormData, done: boolean): Promise<DoCompleteState> {
  const user = await requireActiveSession(['ANN']);
  if (user.mustChangePassword) throw new Error('กรุณาเปลี่ยนรหัสผ่านก่อนดำเนินการ');
  const ids = selectedIds(data);
  await db.transaction(async (tx) => {
    const records = await tx.select().from(jobs).where(inArray(jobs.id, ids)).orderBy(jobs.id).for('update');
    if (records.length !== ids.length) throw new Error('ไม่พบ JOB บางรายการ กรุณารีเฟรชรายการ');
    for (const job of records) {
      if (job.isArchived) throw new Error(`${job.jobNo} ถูกปิดการใช้งานแล้ว`);
      if (done && !job.doExchangedAt) throw new Error(`${job.jobNo} ยังไม่ได้ส่งแลก DO`);
      if (done && job.doCompletedAt) throw new Error(`${job.jobNo} DO Complete ไปแล้ว`);
      if (!done && !job.doCompletedAt) throw new Error(`${job.jobNo} ยังไม่ได้ DO Complete`);
    }
    const now = new Date();
    for (const job of records) {
      await tx.update(jobs).set(done
        ? { doCompletedAt: now, doCompletedBy: user.id, updatedBy: user.id, updatedAt: now }
        : { doCompletedAt: null, doCompletedBy: null, updatedBy: user.id, updatedAt: now }).where(eq(jobs.id, job.id));
      await tx.insert(statusHistory).values({
        id: newId('STH'), jobId: job.id, fromStatus: job.status, toStatus: done ? 'DO_COMPLETE' : 'DO_EXCHANGED',
        note: done ? 'สายเรืออนุมัติ DO แล้ว (DO Complete)' : 'ย้อนกลับจาก DO Complete ไป ส่งแลก DO แล้ว', actorId: user.id,
      });
      await tx.insert(activityLog).values({
        id: newId('LOG'), userId: user.id, action: done ? 'MARK_DO_COMPLETE' : 'UNDO_DO_COMPLETE', entityType: 'JOB', entityId: job.id,
        detail: JSON.stringify({ batch: true }),
      });
    }
  });
  revalidatePath('/', 'layout');
  return { error: '', message: done ? `ย้ายไป DO Complete แล้ว ${ids.length} รายการ` : `ย้อนกลับไป ส่งแลก DO แล้ว ${ids.length} รายการ` };
}

export async function markDoCompleteBatch(_previous: DoCompleteState, data: FormData): Promise<DoCompleteState> {
  try { return await run(data, true); } catch (error) {
    return { message: '', error: error instanceof Error ? error.message : 'บันทึก DO Complete ไม่สำเร็จ' };
  }
}

export async function undoDoCompleteBatch(_previous: DoCompleteState, data: FormData): Promise<DoCompleteState> {
  try { return await run(data, false); } catch (error) {
    return { message: '', error: error instanceof Error ? error.message : 'ย้อนกลับไม่สำเร็จ' };
  }
}
