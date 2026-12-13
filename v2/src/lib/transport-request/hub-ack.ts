import { asc, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { transportRounds } from '@/db/schema';
import { pushAfter } from '@/lib/push/plan-push';
import { shipmeCall, shipmeConfigured } from '@/lib/shipme-client';
import { ttnConfigured, ttnRoundAck } from '@/lib/ttn';
import { settleCancels } from './hub-store';
import { ackMsg, ackText, type AckLine } from './hub-text';
import { deliverQueued, refreshAcks } from './round-store';
import type { Dest } from './rounds';

/**
 * "รับทราบและปรับแพลน" จากการแจ้งเตือน / หน้ากลางแพลนลากตู้ — ผู้ใช้กำหนด 13 ธ.ค. 69
 * กดครั้งเดียวที่ KOLA = ปรับแพลนทั้ง ERP SHIPME และ ERP TTN ทันที ไม่ต้องไปกดซ้ำที่เมนูแพลนงาน (SHIPME) / หน้า Sale KOLA (TTN)
 *   ใครที่ได้รับการแจ้งเตือน / มีลิงก์หน้ากลางกดได้ (ผู้ใช้เลือก) · ผู้รับทราบ = ชื่อที่ตั้งไว้ในเครื่อง + "(หน้ากลาง KOLA)"
 *   SHIPME: แถวที่กรอกค่าใช้จ่าย / หมายเหตุ / วันส่งเอกสารแล้ว "คงไว้" เสมอ (ผู้ใช้เลือก) — ต้องการลบให้ลบเองที่ SHIPME
 *   TTN: กติกาเดิมของ kola_round_ack ทุกข้อ (งานที่ส่งบัญชีแล้วไม่ยกเลิก)
 * ลำดับ: ส่งรอบที่ค้าง → รับทราบเฉพาะรอบที่ปลายทางได้รับแล้ว (pending) → ถามสถานะกลับ (แจ้ง Web push ทุกเครื่อง) → ลบ BL ที่ยกเลิกครบ
 * ทำซ้ำได้: ปลายทางปิดรอบด้วยเงื่อนไข สองคนกดพร้อมกันไม่ปรับซ้ำ · ไม่ throw
 */

/** SHIPME ปรับหลายรอบอาจนาน — รอได้เกือบเต็มเวลาของ /api ฝั่ง SHIPME (60 วินาที) */
const SHIPME_ACK_MS = 55_000;

/** จำนวนรอบที่ปลายทางยังไม่รับทราบ (รวมที่ยังส่งไม่ถึง) — แถบปุ่มรับทราบที่หน้ากลาง */
export async function openRoundCounts(): Promise<Record<Dest, number>> {
  const [r] = await db.select({
    shipme: sql<number>`count(*) filter (where ${transportRounds.shipmeState} in ('queued','failed','pending'))::int`,
    ttn: sql<number>`count(*) filter (where ${transportRounds.ttnState} in ('queued','failed','pending'))::int`,
  }).from(transportRounds);
  return { shipme: Number(r?.shipme ?? 0), ttn: Number(r?.ttn ?? 0) };
}

async function idsIn(dest: Dest, states: string[]): Promise<string[]> {
  const col = dest === 'shipme' ? transportRounds.shipmeState : transportRounds.ttnState;
  const rows = await db.select({ id: transportRounds.batchId }).from(transportRounds)
    .where(inArray(col, states)).orderBy(asc(transportRounds.at)).limit(300);
  return rows.map((r) => r.id);
}

async function ackDest(dest: Dest, by: string): Promise<AckLine | null> {
  const configured = dest === 'shipme' ? shipmeConfigured() : ttnConfigured();
  if (!configured) return null;
  const ids = await idsIn(dest, ['pending']);
  const stuck = (await idsIn(dest, ['queued', 'failed'])).length;
  if (!ids.length) return stuck ? { dest, ok: true, summaries: [], error: '', stuck } : null;
  if (dest === 'shipme') {
    const res = await shipmeCall<{ done: { id: string; summary: string }[] }>('kolaRoundAckFromKola', { ids, by }, SHIPME_ACK_MS);
    return res.ok ? { dest, ok: true, summaries: (res.done ?? []).map((d) => String(d.summary ?? '')), error: '', stuck }
      : { dest, ok: false, summaries: [], error: res.error, stuck };
  }
  const res = await ttnRoundAck(ids, by);
  return res.ok ? { dest, ok: true, summaries: (res.data?.done ?? []).map((d) => String(d.summary ?? '')), error: '', stuck }
    : { dest, ok: false, summaries: [], error: res.error, stuck };
}

export const cleanAckName = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);

export async function ackAll(byRaw: unknown): Promise<{ ok: boolean; text: string }> {
  const by = cleanAckName(byRaw) || 'ไม่ระบุชื่อ';
  try {
    await deliverQueued().catch(() => undefined);
    const fail = (dest: Dest) => (e: unknown): AckLine => ({ dest, ok: false, summaries: [], error: e instanceof Error ? e.message.slice(0, 160) : 'ไม่ทราบสาเหตุ', stuck: 0 });
    const lines = (await Promise.all([
      ackDest('shipme', by).catch(fail('shipme')),
      ackDest('ttn', by).catch(fail('ttn')),
    ])).filter((l): l is AckLine => l !== null);
    // ถามสถานะกลับทันที: บันทึกผู้รับทราบที่ KOLA + แจ้งทุกเครื่องว่ารับทราบแล้ว + BL ที่ยกเลิกครบหายจากหน้ากลาง
    const acked = await refreshAcks().catch(() => []);
    await settleCancels().catch(() => []);
    for (const a of acked) pushAfter(ackMsg(a));
    return ackText(lines);
  } catch (e) {
    console.error('[plan-hub-ack]', e instanceof Error ? e.message : e);
    return { ok: false, text: 'รับทราบไม่สำเร็จ — ลองใหม่อีกครั้ง' };
  }
}
