import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { jobs, planCarryovers, shipmeTransportChanges, shipmeTransportSent, transportRounds } from '@/db/schema';
import { newId } from '@/lib/actions/common';
import type { CarryRecord } from './carry';
import { keyOf, type TrPreviewRow } from './parse';
import type { ShipmeOp, TtnOp } from './rounds';
import { sheetCustomerText, weightText, type Change, type FieldDiff, type SentRow } from './sent';

/**
 * สำเนาแพลนลากตู้ของ KOLA = แถวของหน้ากลาง (shipme_transport_sent) + ประวัติรอบการส่ง (shipme_transport_changes)
 * ที่นี่ = การเขียนที่ไปพร้อมรอบการส่ง (Confirm / ขอยกเลิก) + ประวัติ + ตารางคัดลอกของรอบ · การป้อนเข้าหน้ากลางอยู่ที่ hub-store.ts
 */

type SentDb = typeof shipmeTransportSent.$inferSelect;

export function toSent(r: SentDb): SentRow {
  let containers: string[] = [];
  try { containers = JSON.parse(r.containers); } catch { containers = []; }
  return {
    blKey: r.blKey, bl: r.bl, source: r.source, transportDate: r.transportDate, eta: r.eta, customer: r.customer,
    containers, quantity: r.quantity, vessel: r.vessel, vesselName: r.vesselName, port: r.port, jobId: r.jobId,
    sheetCustomer: r.sheetCustomer, weightKg: r.weightKg, destination: r.destination,
    sentAt: r.sentAt.toISOString(), sentBy: r.sentBy,
  };
}

/** blKey → สำเนา */
export async function sentByKeys(keys: string[]): Promise<Map<string, SentRow>> {
  const wanted = [...new Set(keys.map(keyOf).filter(Boolean))];
  if (!wanted.length) return new Map();
  const rows = await db.select().from(shipmeTransportSent).where(inArray(shipmeTransportSent.blKey, wanted));
  return new Map(rows.map((r) => [r.blKey, toSent(r)]));
}

/** BL ที่ส่งไปแล้วของวัน TRANSPORT นี้ */
export async function sentOnDate(date: string): Promise<SentRow[]> {
  const rows = await db.select().from(shipmeTransportSent).where(eq(shipmeTransportSent.transportDate, date));
  return rows.map(toSent);
}

/** แถวไม่อยู่ในสถานะที่ปุ่มนั้นต้องการแล้ว (มีคนกดไปก่อน / ข้อมูลในหน้าเก่า) — ทั้งรอบถูกย้อน ไม่มีอะไรถูกส่ง */
export class StaleStatusError extends Error {
  constructor() { super('สถานะเปลี่ยนไปแล้ว — รีเฟรชแล้วลองใหม่'); this.name = 'StaleStatusError'; }
}

/**
 * บันทึกรอบการส่ง 1 รอบใน transaction เดียว — เปลี่ยนสถานะของแถวในหน้ากลาง + ประวัติ + รายการที่ส่งให้ปลายทาง (transport_rounds)
 * รอบเกิดจากปุ่มที่หน้ากลางเท่านั้น (hub.confirmChanges / cancelChanges):
 *   add          Waiting → Confirmed
 *   edit / move  Confirmed ที่มีการแก้ไขรอ → ค่าใหม่เป็นค่าปัจจุบัน (เลข BL เปลี่ยน = ย้ายคีย์)
 *                (ย้ายวันต้องยังอยู่วันเดิมที่เห็นตอนกด — กันกดตกค้างซ้ำแล้วเลื่อน 2 ครั้ง)
 *   remove       Confirmed → Request Cancellation — ไม่ลบแถว (ลบเมื่อปลายทางรับทราบครบ · hub-store.settleCancels)
 * ทุกคำสั่งมีเงื่อนไขสถานะ: แถวที่ไม่อยู่ในสถานะนั้นแล้ว = StaleStatusError (กันสองคนกดพร้อมกันเกิด 2 รอบ)
 * opts.carry = แถวประวัติตู้ตกค้างที่เพิ่ม · opts.undoCarry = แถวที่ลบ (ยกเลิกตกค้าง) — ถูกลบไปแล้ว = StaleStatusError
 * คืน batchId (ไม่มีรายการ = '') · round.shipme / round.ttn ว่าง = รอบนี้ไม่มีอะไรให้ปลายทางนั้น (สถานะ none)
 * KOLA เป็นหลัก: บันทึกก่อนแล้วจึงส่ง (round-store.ts deliverQueued) — ส่งไม่ถึงยังส่งใหม่ได้จากสิ่งที่บันทึกไว้
 */
export async function recordChanges(changes: Change[], merged: TrPreviewRow[], by: string,
  round: { shipme: ShipmeOp[]; ttn: TtnOp[] } = { shipme: [], ttn: [] }, 
  opts: { reason?: string; carry?: CarryRecord[]; undoCarry?: string[] } = {}): Promise<string> {
  if (!changes.length) return '';
  const batchId = newId('TRB');
  const byKey = new Map(merged.map((r) => [keyOf(r.bl), r]));
  const at = new Date();
  const T = shipmeTransportSent;
  await db.transaction(async (tx) => {
    for (const c of changes) {
      const stamp = { statusAt: at, statusBy: by, sentAt: at, sentBy: by };
      if (c.action === 'remove') {
        const hit = await tx.update(T)
          .set({ status: 'cancel_requested', pending: null, cancelReason: (opts.reason ?? '').slice(0, 200), cancelBatchId: batchId, ...stamp })
          .where(and(eq(T.blKey, c.blKey), eq(T.status, 'confirmed'))).returning({ k: T.blKey });
        if (!hit.length) throw new StaleStatusError();
      } else {
        const r = byKey.get(c.blKey);
        if (!r) throw new Error(`ไม่พบแถวล่าสุดของ BL ${c.bl}`);
        const renamed = Boolean(c.prevBlKey && c.prevBlKey !== c.blKey);
        if (renamed) {
          // BL ใหม่ที่เข้ามาเป็น Waiting ซ้ำไว้ก่อน (ยังไม่เคยส่งปลายทาง) หลีกทางให้แถวที่ปลายทางถืออยู่
          await tx.delete(T).where(and(eq(T.blKey, c.blKey), eq(T.status, 'waiting')));
          // ประวัติเดิมของ BL นี้ = BL ใหม่ ลิงก์ตารางคัดลอกที่ส่งไปแล้ว (/tr/<batch>) จะแสดงเลขที่ถูก ไม่ขึ้นเป็นยกเลิก
          await tx.update(shipmeTransportChanges).set({ bl: r.bl })
            .where(sql`upper(regexp_replace(${shipmeTransportChanges.bl}, '[^A-Za-z0-9]', '', 'g')) = ${c.prevBlKey}`);
          await tx.update(planCarryovers).set({ blKey: c.blKey, bl: r.bl }).where(eq(planCarryovers.blKey, c.prevBlKey!));
        }
        // CUSTOMER / WEIGHT / ปลายทาง: ที่มาไม่มีคอลัมน์ (undefined) = คงค่าที่จำไว้
        const sc = sheetCustomerText(r.sheetCustomer), kg = weightText(r.weightKg), dest = sheetCustomerText(r.destination);
        const values = {
          blKey: c.blKey, bl: r.bl, source: r.source ?? '', transportDate: r.transportDate, eta: r.eta ?? '', customer: r.customer ?? '',
          containers: JSON.stringify(r.containers.map(keyOf).filter(Boolean)), quantity: r.quantity || 0,
          vessel: r.vessel ?? '', vesselName: r.vesselName ?? '', port: r.port ?? '', jobId: r.jobId,
          ...(sc !== undefined ? { sheetCustomer: sc } : {}), ...(kg !== undefined ? { weightKg: kg } : {}),
          ...(dest !== undefined ? { destination: dest } : {}),
          status: 'confirmed', pending: null, missing: false, ...stamp,
        };
        const fromKey = c.action !== 'add' && renamed ? c.prevBlKey! : c.blKey;
        const hit = await tx.update(T).set(values)
          .where(and(eq(T.blKey, fromKey), eq(T.status, c.action === 'add' ? 'waiting' : 'confirmed'),
            c.action === 'move' ? eq(T.transportDate, c.fromDate) : undefined)).returning({ k: T.blKey });
        if (!hit.length) throw new StaleStatusError();
      }
      await tx.insert(shipmeTransportChanges).values({
        id: newId('TRC'), batchId, at, by, action: c.action, bl: c.bl, source: c.source,
        transportDate: c.transportDate, fromDate: c.fromDate, fields: JSON.stringify(c.fields),
      });
    }
    if (opts.carry?.length) {
      await tx.insert(planCarryovers).values(opts.carry.map(({ values, ...r }) => ({ id: newId('PCO'), ...r, row: JSON.stringify(values), batchId, by, at })));
    }
    if (opts.undoCarry?.length) {
      const gone = await tx.delete(planCarryovers).where(and(inArray(planCarryovers.id, opts.undoCarry), eq(planCarryovers.open, true))).returning({ id: planCarryovers.id });
      if (gone.length !== opts.undoCarry.length) throw new StaleStatusError();
    }
    await tx.insert(transportRounds).values({
      batchId, at, by, shipmeOps: JSON.stringify(round.shipme), ttnOps: JSON.stringify(round.ttn),
      shipmeState: round.shipme.length ? 'queued' : 'none', ttnState: round.ttn.length ? 'queued' : 'none',
    });
  });
  return batchId;
}

export type HistoryBatch = { batchId: string; at: string; by: string; changes: Change[] };

/** ประวัติล่าสุดก่อน เป็นชุดตามการกดส่ง · date = เฉพาะชุดที่แตะวันนั้น (วันใหม่หรือวันเดิมของการย้าย) */
export async function historyBatches(date: string | null, limit = 50): Promise<HistoryBatch[]> {
  const where = date ? or(eq(shipmeTransportChanges.transportDate, date), eq(shipmeTransportChanges.fromDate, date)) : sql`true`;
  const ids = (await db.selectDistinct({ batchId: shipmeTransportChanges.batchId, at: shipmeTransportChanges.at })
    .from(shipmeTransportChanges).where(where).orderBy(desc(shipmeTransportChanges.at)).limit(limit * 5))
    .map((r) => r.batchId).filter((v, i, a) => a.indexOf(v) === i).slice(0, limit);
  if (!ids.length) return [];
  const rows = await db.select().from(shipmeTransportChanges)
    .where(inArray(shipmeTransportChanges.batchId, ids)).orderBy(desc(shipmeTransportChanges.at));
  const out = new Map<string, HistoryBatch>();
  for (const r of rows) {
    let fields: FieldDiff = {};
    try { fields = JSON.parse(r.fields); } catch { fields = {}; }
    const b = out.get(r.batchId) ?? { batchId: r.batchId, at: r.at.toISOString(), by: r.by, changes: [] };
    b.changes.push({
      action: r.action as Change['action'], blKey: keyOf(r.bl), bl: r.bl, source: r.source, transportDate: r.transportDate,
      fromDate: r.fromDate, fields, boxes: 0,
    });
    out.set(r.batchId, b);
  }
  return ids.map((id) => out.get(id)!).filter(Boolean);
}

/** ลิงก์ตารางคัดลอกเปิดได้กี่วันหลังส่ง — เปิดได้โดยไม่ต้องล็อกอิน */
export const COPY_LINK_DAYS = 30;

export type BatchCopy = {
  at: string; by: string; expired: boolean;
  /** งานใหม่ (ต่อท้ายชีต) / แก้ไข + เลื่อนวัน (แก้แถวเดิมในชีต) — ค่าปัจจุบันจากสำเนา */
  added: SentRow[]; updated: (SentRow & { fromDate: string })[];
  /** ยกเลิก + BL ที่ภายหลังถูกลบออกจาก SHIPME แล้ว */
  removed: { bl: string; transportDate: string }[];
  weights: Map<string, number>;
};

/**
 * ชุดที่ส่ง 1 ครั้ง → ตารางคัดลอก (/tr/<batchId>) · ไม่พบ = null
 * batchId สุ่ม 80 bit (newId) จึงใช้เป็นลิงก์ลับได้ · เกิน COPY_LINK_DAYS = expired (ไม่คืนข้อมูล)
 */
export async function batchCopy(batchId: string): Promise<BatchCopy | null> {
  if (!/^TRB-[0-9A-F]{20}$/.test(batchId)) return null;
  const changes = await db.select().from(shipmeTransportChanges).where(eq(shipmeTransportChanges.batchId, batchId))
    .orderBy(shipmeTransportChanges.at, shipmeTransportChanges.id);
  if (!changes.length) return null;
  const at = changes[0].at;
  const empty = { added: [], updated: [], removed: [], weights: new Map<string, number>() };
  if (Date.now() - at.getTime() > COPY_LINK_DAYS * 86400_000) return { at: at.toISOString(), by: changes[0].by, expired: true, ...empty };
  const current = await sentByKeys(changes.map((c) => c.bl));
  const out: BatchCopy = { at: at.toISOString(), by: changes[0].by, expired: false, ...empty };
  for (const c of changes) {
    const s = current.get(keyOf(c.bl));
    if (c.action === 'remove' || !s) out.removed.push({ bl: c.bl, transportDate: c.transportDate });
    else if (c.action === 'add') out.added.push(s);
    else out.updated.push({ ...s, fromDate: c.action === 'move' ? c.fromDate : '' });
  }
  const ids = [...new Set([...out.added, ...out.updated].map((s) => s.jobId).filter((v): v is string => Boolean(v)))];
  if (ids.length) {
    const rows = await db.select({ id: jobs.id, w: jobs.grossWeight }).from(jobs).where(inArray(jobs.id, ids));
    for (const r of rows) if (r.w != null && Number.isFinite(Number(r.w))) out.weights.set(r.id, Number(r.w));
  }
  return out;
}
