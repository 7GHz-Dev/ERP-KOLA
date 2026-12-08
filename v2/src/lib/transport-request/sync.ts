import { after } from 'next/server';
import { pushAfter } from '@/lib/push/plan-push';
import { planJobDrift } from './hub';
import { applyIntake, hubByJobIds, hubOnDate } from './hub-store';
import { intakeMsg } from './hub-text';
import { jobsByIds } from './jobs';

/**
 * ข้อมูล ERP KOLA เป็นหลัก (ผู้ใช้กำหนด 4 ธ.ค. 69) — BL ที่อยู่ในหน้ากลางแพลนลากตู้แล้ว ถ้าแก้ BL / เลขตู้ในงาน KOLA
 * ระบบตามให้เองหลังบันทึก ไม่ต้องรอกดส่งที่หน้า Transport Request — แต่ไม่ส่งปลายทางเอง (ผู้ใช้กำหนด 8 ธ.ค. 69: ต้องเปลี่ยนที่หน้ากลางเสมอ)
 *   Waiting    → แก้ค่าของแถวทันที (เลข BL เปลี่ยน = ย้ายคีย์)
 *   Confirmed  → เป็น "แก้ไขรอคอนเฟิร์ม" ที่หน้ากลาง · KOLA กด Confirm แล้วรอบจึงไปรอที่ ERP SHIPME + ERP TTN (hub.planJobDrift)
 *   ขอยกเลิกอยู่ → ไม่แตะ
 * แจ้ง Web push 1 ครั้งเมื่อมีอะไรเปลี่ยน · ช่องอื่น (วันลาก / ท่า / ชิปเปอร์ / ETA) ยังมาจากชีต Transport Request ตามเดิม
 */

/**
 * where.jobIds = งานที่เพิ่งบันทึก · where.date = BL ของวันลากนั้นในหน้ากลาง (เปิดหน้า Transport Request)
 * changed = จำนวน BL ที่ถูกแก้ / ได้การแก้ไขที่รอ · ไม่มีอะไรต่าง = ไม่เขียน ไม่แจ้งเตือน
 */
export async function syncSentJobs(where: { jobIds?: string[]; date?: string }, by: string): Promise<{ changed: number; errors: string[] }> {
  const ids = (where.jobIds ?? []).filter(Boolean);
  const rows = ids.length ? await hubByJobIds(ids) : where.date ? await hubOnDate(where.date) : [];
  const withJob = rows.filter((r) => r.jobId);
  if (!withJob.length) return { changed: 0, errors: [] };
  const intake = planJobDrift(withJob, await jobsByIds(withJob.map((r) => r.jobId!)));
  if (!intake.upserts.length && !intake.pendings.length) return { changed: 0, errors: [] };
  try {
    await applyIntake(intake, by);
  } catch (e) {
    return { changed: 0, errors: [`บันทึกเข้าหน้าแพลนกลางไม่สำเร็จ (${e instanceof Error ? e.message : String(e)})`] };
  }
  pushAfter(intakeMsg(intake.summary));
  return { changed: intake.summary.edited + intake.summary.pending, errors: [] };
}

/**
 * เรียกหลังบันทึกงาน KOLA — ทำหลังตอบหน้าเว็บแล้ว (ไม่ทำให้การบันทึกช้า) · ล้ม = ไม่กระทบการบันทึก
 * ตามไม่ทันครั้งนี้ ยังตามให้อีกตอนเปิดหน้า Transport Request ของวันลากนั้น
 */
export function syncSentJobsAfter(jobIds: string[], by: string) {
  const run = async () => {
    try {
      const res = await syncSentJobs({ jobIds }, by);
      if (res.errors.length) console.error('[transport-sync]', res.errors.join(' · '));
    } catch (e) {
      console.error('[transport-sync]', e instanceof Error ? e.message : e);
    }
  };
  try { after(run); } catch { void run(); }
}
