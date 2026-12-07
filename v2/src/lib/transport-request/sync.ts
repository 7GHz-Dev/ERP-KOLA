import { after } from 'next/server';
import { eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { shipmeTransportSent } from '@/db/schema';
import { shipmeConfigured } from '@/lib/shipme-client';
import { ttnConfigured } from '@/lib/ttn';
import { jobsByIds } from './jobs';
import { keyOf, type TrPreviewRow } from './parse';
import { sendRound } from './round-send';
import { sentDrift, type Change } from './sent';

/**
 * ข้อมูล ERP KOLA เป็นหลัก (ผู้ใช้กำหนด 4 ธ.ค. 69) — งานที่ส่งแพลนไปแล้ว ถ้าแก้ BL / เลขตู้ในงาน KOLA
 * ระบบส่ง "รอบการส่ง" ตามให้เองหลังบันทึก ไม่ต้องรอกดส่งที่หน้า Transport Request (round-send.ts)
 *   สำเนาแพลนของ KOLA (shipme_transport_sent) ย้ายไป BL ใหม่ · ประวัติเดิมเปลี่ยนเป็น BL ใหม่ (ลิงก์ตารางคัดลอกเก่าขึ้น BL ที่ถูก)
 *   รอบไปรอที่ ERP SHIPME + ERP TTN เป็นรายการ "แก้" (เลข BL เดิม → ใหม่ / ตู้) — ปลายทางเปลี่ยนเมื่อกดรับทราบ
 *   (SHIPME: เปลี่ยนเลข BL ทั้งตารางขนส่ง · แพลนงาน · ไฟล์ · การ์ดงานปล่อย ค่าใช้จ่ายคงเดิม)
 *   + แจ้งกลุ่ม LINE แพลนลากตู้ + ลิงก์ตารางคัดลอก (หน้าแพลนรวมรายวันขึ้นแถวเหลือง)
 * ช่องอื่น (วันลาก / ท่า / ชิปเปอร์ / ETA) ยังมาจากชีต Transport Request ตามเดิม
 */

type SentDb = typeof shipmeTransportSent.$inferSelect;
const parseBoxes = (v: string): string[] => { try { const a = JSON.parse(v); return Array.isArray(a) ? a.map(String) : []; } catch { return []; } };

/**
 * ตามงาน KOLA ให้สำเนาที่ส่งไปแล้ว — where.jobIds = งานที่เพิ่งบันทึก · where.date = BL ที่ส่งไปของวันลากนั้น (เปิดหน้า Transport Request)
 * คืนรายการของรอบที่บันทึก + ข้อผิดพลาด · ไม่มีอะไรต่าง = ไม่บันทึกรอบ ไม่แจ้ง LINE
 */
export async function syncSentJobs(where: { jobIds?: string[]; date?: string }, by: string): Promise<{ changes: Change[]; errors: string[] }> {
  const none = { changes: [] as Change[], errors: [] as string[] };
  if (!shipmeConfigured() && !ttnConfigured()) return none;
  const ids = (where.jobIds ?? []).filter(Boolean);
  const rows: SentDb[] = ids.length
    ? await db.select().from(shipmeTransportSent).where(inArray(shipmeTransportSent.jobId, ids))
    : where.date ? await db.select().from(shipmeTransportSent).where(eq(shipmeTransportSent.transportDate, where.date)) : [];
  const withJob = rows.filter((r) => r.jobId);
  if (!withJob.length) return none;
  const jobs = await jobsByIds(withJob.map((r) => r.jobId!));
  const changes: Change[] = [], merged: TrPreviewRow[] = [];
  const taken = new Set<string>();

  for (const r of withJob) {
    const job = jobs.get(r.jobId!);
    if (!job) continue;
    const d = sentDrift({ bl: r.bl, blKey: r.blKey, containers: parseBoxes(r.containers), quantity: r.quantity }, job);
    if (!d) continue;
    const newKey = keyOf(d.bl);
    // สำเนา 2 แถวของงานเดียวกัน (แบ่งลาก) จะกลายเป็น BL เดียวกัน — ตามให้แถวแรก แถวที่เหลือรอผู้ใช้จัดการที่หน้าเมนู
    if (taken.has(newKey)) continue;
    taken.add(newKey);
    const renamed = newKey !== r.blKey;
    merged.push({
      line: merged.length + 1, eta: r.eta, kind: '', transportDate: r.transportDate, customer: r.customer, quantity: d.quantity,
      bl: d.bl, containers: d.containers, vessel: r.vessel, vesselName: r.vesselName, port: r.port, source: r.source,
      // CUSTOMER / WEIGHT ที่จำไว้จากชีต — null = ยังไม่เคยรู้ค่า (ไม่ส่ง ไม่ทับ)
      ...(r.sheetCustomer != null ? { sheetCustomer: r.sheetCustomer } : {}),
      ...(r.weightKg != null ? { weightKg: Number(r.weightKg) > 0 ? Number(r.weightKg) : null } : {}),
      jobId: r.jobId, jobNo: job.jobNo, doComplete: null, warnings: [], error: '',
    });
    changes.push({
      action: 'edit', blKey: newKey, bl: d.bl, source: r.source, transportDate: r.transportDate, fromDate: '', fields: d.fields,
      boxes: d.containers.length || d.quantity, customer: r.customer.trim(), port: r.port.trim(),
      ...(renamed ? { prevBlKey: r.blKey, prevBl: r.bl } : {}),
    });
  }
  if (!changes.length) return none;
  try {
    const sent = await sendRound(changes, merged, by);
    return { changes, errors: sent.notes };
  } catch (e) {
    return { changes: [], errors: [`บันทึกรอบการส่งไม่สำเร็จ (${e instanceof Error ? e.message : String(e)})`] };
  }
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
