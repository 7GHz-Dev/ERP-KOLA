import { desc, eq, gte, inArray, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { jobs, shipmeTransportChanges, shipmeTransportSent, transportRounds } from '@/db/schema';
import { newId } from '@/lib/actions/common';
import { boardDays, type BoardDay } from './board';
import { keyOf, type TrPreviewRow } from './parse';
import type { ShipmeOp, TtnOp } from './rounds';
import { sheetCustomerText, weightText, type Change, type FieldDiff, type SentRow } from './sent';

/**
 * สำเนาสิ่งที่ส่งไปตารางขนส่ง SHIPME + ประวัติ (shipme_transport_sent / shipme_transport_changes)
 * เขียนเฉพาะรายการที่ SHIPME ยืนยันแล้ว (confirmedChanges) — รายการที่ล้มเหลวคงสถานะเดิมให้ส่งใหม่ได้
 */

type SentDb = typeof shipmeTransportSent.$inferSelect;

function toSent(r: SentDb): SentRow {
  let containers: string[] = [];
  try { containers = JSON.parse(r.containers); } catch { containers = []; }
  return {
    blKey: r.blKey, bl: r.bl, source: r.source, transportDate: r.transportDate, eta: r.eta, customer: r.customer,
    containers, quantity: r.quantity, vessel: r.vessel, vesselName: r.vesselName, port: r.port, jobId: r.jobId,
    sheetCustomer: r.sheetCustomer, weightKg: r.weightKg,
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

/**
 * บันทึกรอบการส่ง 1 รอบใน transaction เดียว — อัปเดตสำเนาแพลนของ KOLA + ประวัติ + รายการที่ส่งให้ปลายทาง (transport_rounds)
 * คืน batchId (ไม่มีรายการ = '') · round.shipme / round.ttn ว่าง = รอบนี้ไม่มีอะไรให้ปลายทางนั้น (สถานะ none)
 * KOLA เป็นหลัก: บันทึกก่อนแล้วจึงส่ง (round-store.ts deliverQueued) — ส่งไม่ถึงยังส่งใหม่ได้จากสิ่งที่บันทึกไว้
 */
export async function recordChanges(changes: Change[], merged: TrPreviewRow[], by: string,
  round: { shipme: ShipmeOp[]; ttn: TtnOp[] } = { shipme: [], ttn: [] }): Promise<string> {
  if (!changes.length) return '';
  const batchId = newId('TRB');
  const byKey = new Map(merged.map((r) => [keyOf(r.bl), r]));
  const at = new Date();
  await db.transaction(async (tx) => {
    for (const c of changes) {
      if (c.action === 'remove') {
        await tx.delete(shipmeTransportSent).where(eq(shipmeTransportSent.blKey, c.blKey));
      } else {
        const r = byKey.get(c.blKey);
        if (!r) continue;
        if (c.prevBlKey && c.prevBlKey !== c.blKey) {
          await tx.delete(shipmeTransportSent).where(eq(shipmeTransportSent.blKey, c.prevBlKey));
          // ประวัติเดิมของ BL นี้ = BL ใหม่ ลิงก์ตารางคัดลอกที่ส่งไปแล้ว (/tr/<batch>) จะแสดงเลขที่ถูก ไม่ขึ้นเป็นยกเลิก
          await tx.update(shipmeTransportChanges).set({ bl: r.bl })
            .where(sql`upper(regexp_replace(${shipmeTransportChanges.bl}, '[^A-Za-z0-9]', '', 'g')) = ${c.prevBlKey}`);
        }
        // CUSTOMER / WEIGHT: ที่มาไม่มีคอลัมน์ (undefined) = คงค่าที่จำไว้
        const sc = sheetCustomerText(r.sheetCustomer), kg = weightText(r.weightKg);
        const values = {
          bl: r.bl, source: r.source ?? '', transportDate: r.transportDate, eta: r.eta ?? '', customer: r.customer ?? '',
          containers: JSON.stringify(r.containers.map(keyOf).filter(Boolean)), quantity: r.quantity || 0,
          vessel: r.vessel ?? '', vesselName: r.vesselName ?? '', port: r.port ?? '', jobId: r.jobId, sentAt: at, sentBy: by,
          ...(sc !== undefined ? { sheetCustomer: sc } : {}), ...(kg !== undefined ? { weightKg: kg } : {}),
        };
        await tx.insert(shipmeTransportSent).values({ blKey: c.blKey, ...values })
          .onConflictDoUpdate({ target: shipmeTransportSent.blKey, set: values });
      }
      await tx.insert(shipmeTransportChanges).values({
        id: newId('TRC'), batchId, at, by, action: c.action, bl: c.bl, source: c.source,
        transportDate: c.transportDate, fromDate: c.fromDate, fields: JSON.stringify(c.fields),
      });
    }
    await tx.insert(transportRounds).values({
      batchId, at, by, shipmeOps: JSON.stringify(round.shipme), ttnOps: JSON.stringify(round.ttn),
      shipmeState: round.shipme.length ? 'queued' : 'none', ttnState: round.ttn.length ? 'queued' : 'none',
    });
  });
  return batchId;
}

export async function markLine(batchId: string, ok: boolean | null) {
  if (!batchId) return;
  await db.update(shipmeTransportChanges).set({ lineOk: ok }).where(eq(shipmeTransportChanges.batchId, batchId));
}

export type HistoryBatch = { batchId: string; at: string; by: string; lineOk: boolean | null; changes: Change[] };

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
    const b = out.get(r.batchId) ?? { batchId: r.batchId, at: r.at.toISOString(), by: r.by, lineOk: r.lineOk, changes: [] };
    b.changes.push({
      action: r.action as Change['action'], blKey: keyOf(r.bl), bl: r.bl, source: r.source, transportDate: r.transportDate,
      fromDate: r.fromDate, fields, boxes: 0,
    });
    out.set(r.batchId, b);
  }
  return ids.map((id) => out.get(id)!).filter(Boolean);
}

/** ลิงก์ตารางคัดลอกเปิดได้กี่วันหลังส่ง — ลิงก์อยู่ในกลุ่ม LINE เปิดได้โดยไม่ต้องล็อกอิน */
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

/**
 * ชุดที่ส่งล่าสุด + ชิปเปอร์ / ท่า / จำนวนตู้จากสำเนาปัจจุบัน — ใช้กับปุ่มทดสอบส่งข้อความ LINE ของ ADMIN
 * (ประวัติไม่ได้เก็บชิปเปอร์ / ท่า) · ยังไม่เคยส่ง = null
 */
export async function latestBatch(): Promise<{ batchId: string; changes: Change[] } | null> {
  const [last] = await db.select({ batchId: shipmeTransportChanges.batchId }).from(shipmeTransportChanges)
    .orderBy(desc(shipmeTransportChanges.at)).limit(1);
  if (!last) return null;
  const rows = await db.select().from(shipmeTransportChanges).where(eq(shipmeTransportChanges.batchId, last.batchId))
    .orderBy(shipmeTransportChanges.at, shipmeTransportChanges.id);
  const current = await sentByKeys(rows.map((r) => r.bl));
  return {
    batchId: last.batchId,
    changes: rows.map((r) => {
      let fields: FieldDiff = {};
      try { fields = JSON.parse(r.fields); } catch { fields = {}; }
      const s = current.get(keyOf(r.bl));
      return {
        action: r.action as Change['action'], blKey: keyOf(r.bl), bl: r.bl, source: r.source, transportDate: r.transportDate,
        fromDate: r.fromDate, fields, boxes: s ? s.containers.length || s.quantity : 0, customer: s?.customer ?? '', port: s?.port ?? '',
      };
    }),
  };
}

/** น้ำหนักรวมของงาน KOLA (jobs.gross_weight) — jobId → kg */
async function weightsOf(ids: (string | null)[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const want = [...new Set(ids.filter((v): v is string => Boolean(v)))];
  if (!want.length) return out;
  const rows = await db.select({ id: jobs.id, w: jobs.grossWeight }).from(jobs).where(inArray(jobs.id, want));
  for (const r of rows) if (r.w != null && Number.isFinite(Number(r.w))) out.set(r.id, Number(r.w));
  return out;
}

/** หน้าแพลนรวมรายวัน (/tr/plan/<key>) — วันลากตั้งแต่ from · ค่าล่าสุดจากสำเนา + BL ที่ยกเลิก / ย้ายออกจากประวัติ */
export async function planBoard(from: string): Promise<BoardDay[]> {
  const sent = (await db.select().from(shipmeTransportSent).where(gte(shipmeTransportSent.transportDate, from))).map(toSent);
  const changes = await db.select({
    action: shipmeTransportChanges.action, bl: shipmeTransportChanges.bl, transportDate: shipmeTransportChanges.transportDate,
    fromDate: shipmeTransportChanges.fromDate, at: shipmeTransportChanges.at, by: shipmeTransportChanges.by,
  }).from(shipmeTransportChanges)
    .where(or(
      sql`${shipmeTransportChanges.action} = 'remove' and ${shipmeTransportChanges.transportDate} >= ${from}`,
      sql`${shipmeTransportChanges.action} = 'move' and ${shipmeTransportChanges.fromDate} >= ${from}`,
    ));
  // BL ที่ย้ายออกไปก่อน from ต้องรู้ปลายทาง — ดึงสำเนาของ BL ในประวัติเพิ่ม
  const extra = await sentByKeys(changes.map((c) => c.bl).filter((bl) => !sent.some((s) => s.blKey === keyOf(bl))));
  const all = [...sent, ...extra.values()];
  return boardDays(all, changes.map((c) => ({ ...c, at: c.at.toISOString() })), await weightsOf(sent.map((s) => s.jobId)), from);
}
