import { asc, desc, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { planCarryovers, shipmeCarries, shipmeTransportChanges, shipmeTransportSent, transportRounds } from '@/db/schema';
import { newId } from '@/lib/actions/common';
import { pushAfter } from '@/lib/push/plan-push';
import { shipmeCall, shipmeConfigured } from '@/lib/shipme-client';
import { hubValues, type Skip } from './hub';
import { hubByKeys, toHub } from './hub-store';
import { shipmeCarryMsg } from './hub-text';
import { keyOf } from './parse';
import { buildTtnOps } from './round-send';
import { deliverQueued, roundStatuses } from './round-store';
import { ackOrder, carryChange, cleanEvents, moveHub, refuseCarry, reportOf, type CarryAckState, type CarryAsk, type CarryEvent } from './shipme-carry';

/**
 * ตู้ตกค้างที่ ERP SHIPME กด — รับเหตุการณ์ · ส่งต่อ ERP TTN · รับทราบ · รายงานกลับ (กติกา: shipme-carry.ts)
 * SHIPME แค่สะกิด (/api/tr/poke) — ที่นี่ไปดึงเองทุกครั้งที่ตามรอบ (hub-sync.syncRounds) สะกิดหายก็ไม่ตกหล่น
 */
const C = shipmeCarries;
type Row = typeof C.$inferSelect;

/** ดึงเหตุการณ์ใหม่จาก SHIPME · คืนจำนวนที่รับใหม่ · ติดต่อไม่ได้ = 0 (ครั้งหน้าดึงใหม่) */
export async function pullCarries(timeoutMs?: number): Promise<number> {
  if (!shipmeConfigured()) return 0;
  const res = await shipmeCall<{ events: unknown }>('kolaCarryEvents', {}, timeoutMs);
  if (!res.ok) return 0;
  const added = await receiveCarries(cleanEvents(res.events));
  if (!added.length) return 0;
  await deliverQueued().catch(() => undefined);
  const asks = added.filter((a) => a.state === 'pending').map((a) => a.event);
  if (asks.length) pushAfter(shipmeCarryMsg(asks));
  return added.length;
}

/**
 * บันทึกเหตุการณ์ที่ยังไม่เคยรับ + รอบของ TTN ใน transaction เดียว (id ของ SHIPME เป็นคีย์ — สองคำขอพร้อมกันเกิดรอบเดียว)
 * เก่าก่อนเสมอ · สร้างรายการของ TTN ไม่ได้ (อ่านฐานข้อมูลพลาด) = หยุดตรงนั้น ไม่บันทึก รอบหน้าดึงใหม่
 */
export async function receiveCarries(events: CarryEvent[]): Promise<{ event: CarryEvent; state: CarryAckState }[]> {
  if (!events.length) return [];
  const known = new Set((await db.select({ id: C.id }).from(C).where(inArray(C.id, events.map((e) => e.id)))).map((r) => r.id));
  const fresh = events.filter((e) => !known.has(e.id));
  if (!fresh.length) return [];
  const hub = await hubByKeys(fresh.map((e) => e.bl));
  const out: { event: CarryEvent; state: CarryAckState }[] = [];
  for (const e of fresh) {
    const h = hub.get(keyOf(e.bl)), no = refuseCarry(h);
    let ops: Awaited<ReturnType<typeof buildTtnOps>> = { ops: [], notes: [] };
    if (h && !no) {
      const { change, merged } = carryChange(e, h, 1);
      ops = await buildTtnOps([change], () => merged);
      if (ops.failed) break;
    }
    const batchId = no ? '' : newId('TRB');
    const state: CarryAckState = no ? 'none' : 'pending';
    const saved = await db.transaction(async (tx) => {
      const hit = await tx.insert(C).values({
        id: e.id, kind: e.kind, refId: e.refId, blKey: keyOf(e.bl), bl: h?.bl ?? e.bl, fromDate: e.fromDate, toDate: e.toDate, reason: e.reason,
        by: e.by, at: new Date(e.at), boxes: e.boxes, batchId, state, detail: no,
        ttnNote: ops.ops.length ? '' : no || ops.notes.join(' · ').slice(0, 300) || 'ยังไม่ได้เชื่อม ERP TTN',
      }).onConflictDoNothing().returning({ id: C.id });
      if (hit.length && batchId) {
        await tx.insert(transportRounds).values({
          batchId, at: new Date(), by: `SHIPME · ${e.by || 'ไม่ระบุชื่อ'}`, shipmeOps: '[]', ttnOps: JSON.stringify(ops.ops),
          shipmeState: 'none', ttnState: ops.ops.length ? 'queued' : 'none',
        });
      }
      return hit.length > 0;
    });
    if (saved) out.push({ event: e, state });
  }
  return out;
}

const askOf = (r: Row): CarryAsk => ({
  id: r.id, kind: r.kind as CarryAsk['kind'], bl: r.bl, fromDate: r.fromDate, toDate: r.toDate, reason: r.reason, by: r.by, at: r.at.toISOString(), boxes: r.boxes,
});
/** รายการในแถบ "SHIPME แจ้งตกค้าง" เก่าก่อน */
export async function carryAsks(): Promise<CarryAsk[]> {
  return (await db.select().from(C).where(eq(C.state, 'pending')).orderBy(asc(C.at), asc(C.id)).limit(200)).map(askOf);
}

/**
 * Head Officer กดรับทราบ → ย้ายวันของแถว + ประวัติตู้ตกค้าง (แถวทึบของวันเดิม) ทั้งหมดใน transaction เดียว
 * ไม่เกิดรอบใหม่: ใช้รอบที่ส่ง TTN ไปแล้วตอนรับเหตุการณ์ · คนอื่นรับทราบไปก่อน = ข้าม
 * BL ถูกลบ / ขอยกเลิกไประหว่างนั้น = ปิดเหตุการณ์ (none) ไม่แตะแถว
 */
export async function ackCarries(ids: string[], by: string): Promise<{ done: number; skipped: Skip[] }> {
  const S = shipmeTransportSent;
  return db.transaction(async (tx) => {
    const open = (await tx.select().from(C).where(eq(C.state, 'pending')).for('update')).map((row) => ({ id: row.id, blKey: row.blKey, at: row.at.toISOString(), row }));
    const moved = new Set<string>(), skipped: Skip[] = [];
    for (const { row: e } of ackOrder(open, ids)) {
      const at = new Date();
      const [found] = await tx.select().from(S).where(eq(S.blKey, e.blKey)).for('update');
      const h = found ? toHub(found) : undefined, no = refuseCarry(h);
      await tx.update(C).set({ state: no ? 'none' : 'acked', detail: no, ackedAt: at, ackedBy: by }).where(eq(C.id, e.id));
      if (!h || no) { skipped.push({ bl: e.bl, reason: no }); continue; }
      if (e.kind === 'carry') {
        await tx.insert(planCarryovers).values({
          id: e.id, blKey: e.blKey, bl: h.bl, fromDate: e.fromDate, toDate: e.toDate, reason: e.reason,
          row: JSON.stringify({ ...hubValues(h), transportDate: e.fromDate }), batchId: e.batchId, by: `SHIPME · ${e.by}`, at: e.at,
        }).onConflictDoNothing();
      } else await tx.delete(planCarryovers).where(eq(planCarryovers.id, e.refId));
      const next = moveHub(h, e.toDate);
      await tx.update(S).set({
        transportDate: next.transportDate, pending: next.pending ? JSON.stringify(next.pending) : null,
        statusAt: at, statusBy: by, sentAt: at, sentBy: by,
      }).where(eq(S.blKey, e.blKey));
      await tx.insert(shipmeTransportChanges).values({
        id: newId('TRC'), batchId: e.batchId, at, by, action: 'move', bl: h.bl, source: h.source, transportDate: e.toDate, fromDate: e.fromDate,
        fields: JSON.stringify({ transportDate: [e.fromDate, e.toDate], carry: ['', e.kind === 'carry' ? `SHIPME แจ้งตกค้าง · ${e.reason}` : ''] }),
      });
      moved.add(e.blKey);
    }
    return { done: moved.size, skipped };
  });
}

/** รายงานกลับ SHIPME ว่า KOLA / TTN รับทราบแล้วหรือยัง — ส่งเฉพาะที่เปลี่ยน · ส่งไม่ถึง = ครั้งหน้าส่งใหม่ */
export async function reportCarries(): Promise<void> {
  if (!shipmeConfigured()) return;
  const items = await staleReports();
  if (!items.length) return;
  const res = await shipmeCall<{ saved: number }>('kolaCarryStatus', { items: items.map((i) => ({ id: i.id, ...i.report })) });
  if (!res.ok) return;
  for (const i of items) await db.update(C).set({ reported: JSON.stringify(i.report) }).where(eq(C.id, i.id));
}

/** เหตุการณ์ที่สถานะตอนนี้ต่างจากที่รายงานไปล่าสุด (ดู 300 รายการล่าสุด) */
export async function staleReports() {
  const rows = await db.select().from(C).orderBy(desc(C.at)).limit(300);
  const rounds = await roundStatuses(rows.map((r) => r.batchId));
  return rows.flatMap((r) => {
    const report = reportOf({
      state: r.state as CarryAckState, detail: r.detail, ttnNote: r.ttnNote, ackedAt: r.ackedAt?.toISOString() ?? null, ackedBy: r.ackedBy,
    }, rounds.get(r.batchId)?.ttn);
    return JSON.stringify(report) === r.reported ? [] : [{ id: r.id, report }];
  }).slice(0, 200);
}
