import { after } from 'next/server';
import { eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { shipmeTransportChanges, shipmeTransportSent } from '@/db/schema';
import { newId } from '@/lib/actions/common';
import { appOrigin } from '@/lib/app-origin';
import { transportLineTarget } from '@/lib/line-accounts';
import { pushToLine } from '@/lib/line-notify';
import { shipmeCall, shipmeConfigured } from '@/lib/shipme-client';
import { boardKey } from './board';
import { jobsByIds } from './jobs';
import { keyOf } from './parse';
import { changeLineText, sentDrift, type Change } from './sent';
import { markLine } from './sent-store';

/**
 * ข้อมูล ERP KOLA เป็นหลัก (ผู้ใช้กำหนด 4 ธ.ค. 69) — งานที่ส่งเข้าตารางขนส่ง SHIPME ไปแล้ว ถ้าแก้ BL / เลขตู้ในงาน KOLA
 * ส่งการแก้ไขให้ SHIPME ทันทีหลังบันทึก ไม่ต้องรอ MAY กดส่งที่หน้า Transport Request
 *   BL เปลี่ยน → SHIPME kolaTransportRename (ตารางขนส่ง · แพลนงาน · ไฟล์ · การ์ดงานปล่อย ตามทั้งหมด ค่าใช้จ่ายคงเดิม)
 *   แล้วส่งแถวล่าสุด (kolaTransportPush) — ตู้ / จำนวนตู้ตามงาน KOLA · ไม่มีแถวใน SHIPME = สร้างใหม่
 *   สำเนา shipme_transport_sent ย้ายไป BL ใหม่ · ประวัติเดิมเปลี่ยนเป็น BL ใหม่ (ลิงก์ตารางคัดลอกเก่าขึ้น BL ที่ถูก)
 *   + ประวัติ "แก้ไข" (เลข BL เดิม → ใหม่ / ตู้) · แจ้งกลุ่ม LINE แพลนลากตู้ + ลิงก์ตารางคัดลอก (หน้าแพลนรวมรายวันขึ้นแถวเหลือง)
 * ช่องอื่น (วันลาก / ท่า / ชิปเปอร์ / ETA) ยังมาจากชีต Transport Request ตามเดิม
 */

type SentDb = typeof shipmeTransportSent.$inferSelect;
const parseBoxes = (v: string): string[] => { try { const a = JSON.parse(v); return Array.isArray(a) ? a.map(String) : []; } catch { return []; } };

function boardUrl(): string {
  const s = process.env.SESSION_SECRET ?? '';
  return s.length >= 32 ? `${appOrigin()}/tr/plan/${boardKey(s)}` : '';
}

/**
 * ตามงาน KOLA ให้สำเนาที่ส่งไปแล้ว — where.jobIds = งานที่เพิ่งบันทึก · where.date = BL ที่ส่งไปของวันลากนั้น (เปิดหน้า Transport Request)
 * คืนรายการที่ SHIPME ยืนยัน + ข้อผิดพลาด · ไม่มีอะไรต่าง = ไม่เรียก SHIPME ไม่แจ้ง LINE
 */
export async function syncSentJobs(where: { jobIds?: string[]; date?: string }, by: string): Promise<{ changes: Change[]; errors: string[] }> {
  const none = { changes: [] as Change[], errors: [] as string[] };
  if (!shipmeConfigured()) return none;
  const ids = (where.jobIds ?? []).filter(Boolean);
  const rows: SentDb[] = ids.length
    ? await db.select().from(shipmeTransportSent).where(inArray(shipmeTransportSent.jobId, ids))
    : where.date ? await db.select().from(shipmeTransportSent).where(eq(shipmeTransportSent.transportDate, where.date)) : [];
  const withJob = rows.filter((r) => r.jobId);
  if (!withJob.length) return none;
  const jobs = await jobsByIds(withJob.map((r) => r.jobId!));
  const changes: Change[] = [], errors: string[] = [];
  const batchId = newId('TRB');
  const at = new Date();

  for (const r of withJob) {
    const job = jobs.get(r.jobId!);
    if (!job) continue;
    const containersWas = parseBoxes(r.containers);
    const d = sentDrift({ bl: r.bl, blKey: r.blKey, containers: containersWas, quantity: r.quantity }, job);
    if (!d) continue;
    const newKey = keyOf(d.bl);
    if (d.fields.bl) {
      const res = await shipmeCall('kolaTransportRename', { fromBl: r.bl, toBl: d.bl, sentBy: by });
      if (!res.ok) { errors.push(`${r.bl} → ${d.bl}: เปลี่ยน BL ใน SHIPME ไม่สำเร็จ (${res.error})`); continue; }
    }
    const push = await shipmeCall<{ preview: { status: string; error: string }[] }>('kolaTransportPush', {
      source: r.source, commit: true, sentBy: by,
      rows: [{ line: 1, transportDate: r.transportDate, eta: r.eta, customer: r.customer, quantity: d.quantity, bl: d.bl,
        containers: d.containers.join(','), vessel: r.vessel, vesselName: r.vesselName, port: r.port }],
    });
    const bad = !push.ok ? push.error : push.preview?.find((p) => p.status === 'error')?.error;
    if (bad) { errors.push(`${d.bl}: ส่งแถวให้ SHIPME ไม่สำเร็จ (${bad})`); if (!d.fields.bl) continue; }

    const values = {
      bl: d.bl, source: r.source, transportDate: r.transportDate, eta: r.eta, customer: r.customer,
      containers: JSON.stringify(d.containers), quantity: d.quantity, vessel: r.vessel, vesselName: r.vesselName, port: r.port,
      jobId: r.jobId, sentAt: at, sentBy: by,
    };
    const change: Change = {
      action: 'edit', blKey: newKey, bl: d.bl, source: r.source, transportDate: r.transportDate, fromDate: '', fields: d.fields,
      boxes: d.containers.length || d.quantity, customer: r.customer.trim(), port: r.port.trim(),
    };
    await db.transaction(async (tx) => {
      if (newKey !== r.blKey) {
        await tx.delete(shipmeTransportSent).where(eq(shipmeTransportSent.blKey, r.blKey));
        // ประวัติเดิมของ BL นี้ = BL ใหม่ ลิงก์ตารางคัดลอกที่ส่งไปแล้ว (/tr/<batch>) จะแสดงเลขที่ถูก ไม่ขึ้นเป็นยกเลิก
        await tx.update(shipmeTransportChanges).set({ bl: d.bl })
          .where(sql`upper(regexp_replace(${shipmeTransportChanges.bl}, '[^A-Za-z0-9]', '', 'g')) = ${r.blKey}`);
      }
      await tx.insert(shipmeTransportSent).values({ blKey: newKey, ...values })
        .onConflictDoUpdate({ target: shipmeTransportSent.blKey, set: values });
      await tx.insert(shipmeTransportChanges).values({
        id: newId('TRC'), batchId, at, by, action: 'edit', bl: d.bl, source: r.source,
        transportDate: r.transportDate, fromDate: '', fields: JSON.stringify(d.fields),
      });
    });
    changes.push(change);
  }

  if (changes.length) {
    const text = changeLineText(changes, { at, by, link: `${appOrigin()}/tr/${batchId}`, board: boardUrl() });
    let ok: boolean | null = null;
    try {
      const target = await transportLineTarget();
      if (target) ok = (await pushToLine(text, target)).ok;
    } catch { ok = false; }
    await markLine(batchId, ok).catch(() => undefined);
  }
  return { changes, errors };
}

/**
 * เรียกหลังบันทึกงาน KOLA — ทำหลังตอบหน้าเว็บแล้ว (ไม่ทำให้การบันทึกช้า) · ล้ม = ไม่กระทบการบันทึก
 * ตามไม่ทันครั้งนี้ ยังตามให้อีกตอนเปิดหน้า Transport Request ของวันลากนั้น
 */
export function syncSentJobsAfter(jobIds: string[], by: string) {
  const run = async () => {
    try {
      const res = await syncSentJobs({ jobIds }, by);
      if (res.errors.length) console.error('[shipme-sync]', res.errors.join(' · '));
    } catch (e) {
      console.error('[shipme-sync]', e instanceof Error ? e.message : e);
    }
  };
  try { after(run); } catch { void run(); }
}
