import { and, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { jobs, masterRecords, planCarryovers, shipmeCarries, shipmeTransportChanges, shipmeTransportSent } from '@/db/schema';
import { carryStates, type CarryRow } from './carry';
import { cancelSettled, hubCurrent, type HubMark, type HubRow, type HubStatus, type Intake, type PendingEdit, type RowValues } from './hub';
import { shipmeCall, shipmeConfigured } from '@/lib/shipme-client';
import { sendTtnShipping } from '@/lib/ttn';
import { hubDays, podShort, ttnShippingRows, type HubDay, type JobInfo, type ShipmeInfo } from './hub-board';
import { keyOf } from './parse';
import { roundStatuses } from './round-store';
import type { RoundStatus } from './rounds';
import type { SentRow } from './sent';
import { toSent } from './sent-store';

/**
 * หน้ากลางแพลนลากตู้ — อ่าน / เขียนสำเนาแพลน (shipme_transport_sent) ตามกติกาสถานะใน hub.ts
 * ที่นี่ไม่ส่งอะไรไปปลายทาง: การเปลี่ยนสถานะที่ไปปลายทาง (Confirm / ขอยกเลิก) อยู่ที่ sent-store.recordChanges ใน transaction ของรอบการส่ง
 */

type SentDb = typeof shipmeTransportSent.$inferSelect;
const T = shipmeTransportSent;

function parsePending(v: string | null): PendingEdit | null {
  if (!v) return null;
  try {
    const p = JSON.parse(v) as PendingEdit;
    return p && typeof p === 'object' && p.values && typeof p.values.bl === 'string' && Array.isArray(p.values.containers) && p.fields
      ? { values: p.values, fields: p.fields, at: String(p.at ?? ''), by: String(p.by ?? '') } : null;
  } catch { return null; }
}

const STATUSES: HubStatus[] = ['waiting', 'confirmed', 'cancel_requested'];

export function toHub(r: SentDb): HubRow {
  return {
    ...toSent(r),
    // ค่าที่ไม่รู้จัก = ถือว่าส่งปลายทางแล้ว (ปลอดภัยกว่า: ลบไม่ได้ ต้องขอยกเลิก)
    status: STATUSES.includes(r.status as HubStatus) ? (r.status as HubStatus) : 'confirmed',
    pending: parsePending(r.pending), missing: r.missing, cancelReason: r.cancelReason, cancelBatchId: r.cancelBatchId,
  };
}

const keysOf = (keys: string[]) => [...new Set(keys.map(keyOf).filter(Boolean))];

function toCarry(r: typeof planCarryovers.$inferSelect): CarryRow {
  const { row, batchId: _b, at, ...rest } = r;
  return { ...rest, at: at.toISOString(), values: JSON.parse(row) as RowValues };
}
/** ใส่สถานะตู้ตกค้างที่ยังนับอยู่ (carry.ts) + ป้ายว่า SHIPME แจ้งตกค้างแล้วยังไม่รับทราบ ให้แถวที่อ่านมา */
async function withCarry(rows: HubRow[]): Promise<HubRow[]> {
  const keys = rows.filter((r) => r.status !== 'waiting').map((r) => r.blKey);
  if (!keys.length) return rows;
  const [history, asks] = await Promise.all([
    db.select().from(planCarryovers).where(and(inArray(planCarryovers.blKey, keys), eq(planCarryovers.open, true))),
    db.select({ k: shipmeCarries.blKey }).from(shipmeCarries).where(and(inArray(shipmeCarries.blKey, keys), eq(shipmeCarries.state, 'pending'))),
  ]);
  const states = carryStates(history.map(toCarry)), asked = new Set(asks.map((a) => a.k));
  return rows.map((r) => (states.has(r.blKey) || asked.has(r.blKey)
    ? { ...r, ...(states.has(r.blKey) ? { carry: states.get(r.blKey) } : {}), ...(asked.has(r.blKey) ? { carryAsk: true } : {}) } : r));
}

/** blKey → แถวในหน้ากลาง */
export async function hubByKeys(keys: string[]): Promise<Map<string, HubRow>> {
  const want = keysOf(keys);
  if (!want.length) return new Map();
  return new Map((await withCarry((await db.select().from(T).where(inArray(T.blKey, want))).map(toHub))).map((r) => [r.blKey, r]));
}

/**
 * แถวของ BL ในรอบนี้ + แถวของงาน KOLA เดียวกัน — ใช้กับ hub.planIntake
 * (BL ที่งาน KOLA เปลี่ยนเลขแล้วแต่การแก้ไขยังรอคอนเฟิร์ม อยู่ใต้เลขเดิม ต้องหาเจอจากงาน)
 */
export async function hubForRows(rows: { bl: string; jobId: string | null }[]): Promise<Map<string, HubRow>> {
  const keys = new Set(keysOf(rows.map((r) => r.bl)));
  const jobIds = new Set(rows.map((r) => r.jobId).filter((v): v is string => Boolean(v)));
  if (!keys.size && !jobIds.size) return new Map();
  // แถวที่มีการแก้ไขรอมีไม่กี่แถว — ดึงมาทั้งหมดแล้วคัดด้วยเลข BL ใหม่ (BL ที่ติ๊กลดออกส่งมาแต่เลข ไม่รู้งาน)
  const where = [keys.size ? inArray(T.blKey, [...keys]) : undefined, jobIds.size ? inArray(T.jobId, [...jobIds]) : undefined, isNotNull(T.pending)];
  const found = (await db.select().from(T).where(or(...where.filter(Boolean)))).map(toHub);
  const mine = found.filter((h) => keys.has(h.blKey) || (h.jobId != null && jobIds.has(h.jobId))
    || (h.pending != null && keys.has(keyOf(h.pending.values.bl))));
  return new Map((await withCarry(mine)).map((h) => [h.blKey, h]));
}

export async function hubByJobIds(jobIds: string[]): Promise<HubRow[]> {
  const want = [...new Set(jobIds.filter(Boolean))];
  return want.length ? (await db.select().from(T).where(inArray(T.jobId, want))).map(toHub) : [];
}

/** แถวของวันลากนี้ (วันที่ปลายทางถือ / วันของ Waiting) */
export async function hubOnDate(date: string): Promise<HubRow[]> {
  return (await db.select().from(T).where(eq(T.transportDate, date))).map(toHub);
}

/**
 * BL ที่ยังนับว่าอยู่ในแพลนของวันลากนี้ ตามค่าปัจจุบัน (การแก้ไขที่รอย้ายวันแล้ว = อยู่วันใหม่)
 * ไม่รวมที่ขอยกเลิกอยู่ / ติดป้าย "ไม่อยู่ในชีตแล้ว" — เมนูส่งใช้หา BL ที่หายจากชีต (sent.goneRows) · marks = ป้ายสถานะ (คีย์ = เลข BL ปัจจุบัน)
 * carriedFrom = วันที่ BL นั้นเคยตกค้าง (ชีตที่ยังอยู่วันเหล่านั้น = ไม่ได้หายจากชีต)
 */
export async function hubLiveOnDate(date: string): Promise<{ sent: SentRow[]; marks: Record<string, HubMark>; carriedFrom: Map<string, string[]> }> {
  const rows = await withCarry((await db.select().from(T).where(or(eq(T.transportDate, date), isNotNull(T.pending)))).map(toHub));
  const carriedFrom = new Map<string, string[]>();
  const sent: SentRow[] = [], marks: Record<string, HubMark> = {};
  for (const h of rows) {
    const cur = hubCurrent(h);
    if (h.status === 'cancel_requested' || h.missing || cur.transportDate !== date) continue;
    sent.push(cur);
    marks[cur.blKey] = { status: h.status, pending: Boolean(h.pending), missing: h.missing };
    if (h.carry) carriedFrom.set(cur.blKey, h.carry.oldDates);
  }
  return { sent, marks, carriedFrom };
}

/** หน้ากลาง: แถวที่วันลาก ≥ from + แถวที่การแก้ไขที่รอย้ายเข้ามาในช่วง */
export async function hubFrom(from: string): Promise<HubRow[]> {
  const rows = (await db.select().from(T).where(or(gte(T.transportDate, from), isNotNull(T.pending)))).map(toHub);
  return withCarry(rows.filter((r) => r.transportDate >= from || (r.pending?.values.transportDate ?? '') >= from));
}

const dbValues = (v: Intake['upserts'][number]['values']) => ({
  bl: v.bl, source: v.source, transportDate: v.transportDate, eta: v.eta, customer: v.customer,
  containers: JSON.stringify(v.containers), quantity: v.quantity, vessel: v.vessel, vesselName: v.vesselName, port: v.port, jobId: v.jobId,
  sheetCustomer: v.sheetCustomer ?? null, weightKg: v.weightKg ?? null, destination: v.destination ?? null,
});

/**
 * เขียนสิ่งที่เมนูส่ง / งาน KOLA ป้อนเข้าหน้ากลาง ใน transaction เดียว — ทุกคำสั่งมีเงื่อนไขสถานะ
 * (แถวที่เพิ่ง Confirm / ขอยกเลิกไประหว่างนั้นไม่ถูกทับ) · sent_at / sent_by = การอัปเดตล่าสุดของแถว
 */
export async function applyIntake(intake: Intake, by: string): Promise<void> {
  const at = new Date();
  const touch = { sentAt: at, sentBy: by };
  await db.transaction(async (tx) => {
    for (const u of intake.upserts) {
      const values = { ...dbValues(u.values), ...touch };
      const fromKey = u.prevKey && u.prevKey !== u.blKey ? u.prevKey : u.blKey;
      const hit = await tx.update(T).set({ blKey: u.blKey, ...values }).where(and(eq(T.blKey, fromKey), eq(T.status, 'waiting')))
        .returning({ k: T.blKey });
      if (!hit.length && u.isNew) {
        await tx.insert(T).values({ blKey: u.blKey, ...values, status: 'waiting', statusAt: at, statusBy: by }).onConflictDoNothing();
      }
    }
    for (const p of intake.pendings) {
      const pending = p.pending ? JSON.stringify({ ...p.pending, at: at.toISOString(), by } satisfies PendingEdit) : null;
      await tx.update(T).set({ pending, ...touch }).where(and(eq(T.blKey, p.blKey), eq(T.status, 'confirmed')));
    }
    for (const f of intake.fills) {
      const v = f.values;
      const on = (col: typeof T.sheetCustomer | typeof T.weightKg | typeof T.destination | typeof T.jobId) =>
        and(eq(T.blKey, f.blKey), eq(T.status, 'confirmed'), isNull(col));
      if (v.sheetCustomer != null) await tx.update(T).set({ sheetCustomer: v.sheetCustomer }).where(on(T.sheetCustomer));
      if (v.weightKg != null) await tx.update(T).set({ weightKg: v.weightKg }).where(on(T.weightKg));
      if (v.destination != null) await tx.update(T).set({ destination: v.destination }).where(on(T.destination));
      if (v.jobId != null) await tx.update(T).set({ jobId: v.jobId }).where(on(T.jobId));
    }
    if (intake.present.length) {
      await tx.update(T).set({ missing: false }).where(and(inArray(T.blKey, intake.present), eq(T.missing, true)));
    }
    if (intake.missing.length) {
      await tx.update(T).set({ missing: true, ...touch }).where(and(inArray(T.blKey, intake.missing), eq(T.status, 'confirmed')));
    }
    if (intake.deletes.length) {
      await tx.delete(T).where(and(inArray(T.blKey, intake.deletes), eq(T.status, 'waiting')));
    }
  });
}

/** ลบ BL ที่ยัง Waiting (ยังไม่เคยส่งปลายทาง ไม่ต้องขอยกเลิก) — คืนแถวที่ลบจริง · แถวสถานะอื่นไม่แตะ */
export async function deleteWaiting(blKeys: string[]): Promise<HubRow[]> {
  const want = keysOf(blKeys);
  if (!want.length) return [];
  return (await db.delete(T).where(and(inArray(T.blKey, want), eq(T.status, 'waiting'))).returning()).map(toHub);
}

/**
 * BL ที่ขอยกเลิกและปลายทางรับทราบครบแล้ว (hub.cancelSettled) → ลบออกจากหน้ากลาง · คืนแถวที่ลบ
 * ประวัติตู้ตกค้างของ BL นั้นปิด (open = false) — เข้ามาใหม่เริ่มนับใหม่ · แถวเทาของวันเก่ายังอยู่
 * เรียกหลังถามสถานะรับทราบ (hub-sync.syncRounds) — หลังจากนี้เมนูส่งจึงรับ BL นั้นเข้ามาใหม่ได้ (เริ่มที่ Waiting)
 */
export async function settleCancels(): Promise<HubRow[]> {
  const rows = await db.select().from(T).where(and(eq(T.status, 'cancel_requested'), isNotNull(T.cancelBatchId)));
  if (!rows.length) return [];
  const rounds = await roundStatuses(rows.map((r) => r.cancelBatchId!));
  const done: HubRow[] = [];
  for (const r of rows) {
    if (!cancelSettled(rounds.get(r.cancelBatchId!))) continue;
    const hit = await db.delete(T).where(and(eq(T.blKey, r.blKey), eq(T.status, 'cancel_requested'))).returning();
    if (hit.length) await db.update(planCarryovers).set({ open: false }).where(eq(planCarryovers.blKey, r.blKey));
    done.push(...hit.map(toHub));
  }
  return done;
}

const isoOf = (d: Date | null) => (d ? d.toISOString() : null);

/**
 * ข้อมูลของหน้ากลาง (/tr/plan/<key>) ตั้งแต่วันลาก from — แถวของหน้ากลาง + ข้อมูลงาน KOLA (ชนิดสินค้า · POD · น้ำหนักรวม · DO · E-Office)
 * + รอบการส่งล่าสุดของแต่ละ BL (สถานะรับทราบของปลายทาง: BL ที่ขอยกเลิก = รอบที่ขอยกเลิก นอกนั้น = รอบล่าสุดในประวัติ)
 */
/** SHIPME ตอบช้ากว่านี้ = แสดงหน้ากลางโดยไม่มีชื่อชิปปิ้ง / ไฟล์ E-Office (ใช้สถานะ E-Office ของงาน KOLA แทน) */
const SHIPME_INFO_MS = 5000;

/** ชื่อชิปปิ้ง + ไฟล์ E-Office จาก SHIPME (kolaHubInfo) — คีย์ = blKey ของแถว · null = เชื่อม SHIPME ไม่ได้ */
async function shipmeHubInfo(rows: HubRow[]): Promise<Map<string, ShipmeInfo> | null> {
  if (!shipmeConfigured()) return null;
  const list = rows.map((h) => ({ key: h.blKey, cur: hubCurrent(h) }));
  const res = await shipmeCall<{ rows: { shipping?: string; phone?: string; eoffice?: { at?: string; by?: string } | null }[] }>(
    'kolaHubInfo', { items: list.map(({ cur }) => ({ bl: cur.bl, date: cur.transportDate })) }, SHIPME_INFO_MS,
  ).catch(() => null);
  if (!res?.ok || !Array.isArray(res.rows) || res.rows.length !== list.length) return null;
  return new Map(list.map(({ key }, n) => {
    const r = res.rows[n] ?? {};
    return [key, { shipping: String(r.shipping ?? ''), phone: String(r.phone ?? ''), eofficeAt: String(r.eoffice?.at ?? ''), eofficeBy: String(r.eoffice?.by ?? '') }];
  }));
}

/**
 * ส่งชื่อ / เบอร์ชิปปิ้งจาก SHIPME ให้ Transport plan ของ ERP TTN (ไม่ throw) — เรียกจากช่องสะกิด (/api/tr/poke)
 * ที่หน้า Transport plan ของ TTN เรียกตอนเปิดหน้า · หน้ากลางส่งเองอยู่แล้วตอนเปิด (hubBoard onTtn)
 */
export async function syncTtnShipping(from: string): Promise<void> {
  try {
    const rows = (await hubFrom(from)).filter((r) => r.status === 'confirmed');
    if (!rows.length) return;
    const info = await shipmeHubInfo(rows);
    if (info) await sendTtnShipping(ttnShippingRows(rows, info));
  } catch (e) {
    console.error('[ttn-shipping]', e instanceof Error ? e.message : e);
  }
}

/** onTtn = รับงานส่งชื่อ / เบอร์ชิปปิ้งให้ ERP TTN ไปรอต่อหลังตอบหน้า (หน้ากลางส่ง after()) — ไม่ใส่ = ไม่ส่ง */
export async function hubBoard(from: string, opts: { onTtn?: (task: Promise<unknown>) => void } = {}): Promise<HubDay[]> {
  const [rows, carried] = await Promise.all([
    hubFrom(from), db.select().from(planCarryovers).where(gte(planCarryovers.fromDate, from)).then((list) => list.map(toCarry)),
  ]);
  if (!rows.length) return hubDays([], new Map(), new Map(), from, null, carried);
  const shipmeInfo = shipmeHubInfo(rows).then((info) => {
    if (info && opts.onTtn) opts.onTtn(sendTtnShipping(ttnShippingRows(rows, info)).catch(() => undefined));
    return info;
  });
  const jobIds = [...new Set(rows.map((r) => r.jobId).filter((v): v is string => Boolean(v)))];
  const jobRows = jobIds.length ? await db.select({
    id: jobs.id, product: jobs.product, pod: masterRecords.name, podCode: masterRecords.code, podShort: masterRecords.shortName, w: jobs.grossWeight,
    ex: jobs.doExchangedAt, done: jobs.doCompletedAt, eo: jobs.eofficeSentAt,
  }).from(jobs).leftJoin(masterRecords, eq(masterRecords.id, jobs.portId)).where(inArray(jobs.id, jobIds)) : [];
  const info = new Map<string, JobInfo>(jobRows.map((j) => [j.id, {
    product: (j.product ?? '').trim(), pod: podShort({ code: j.podCode, name: j.pod, shortName: j.podShort }),
    grossWeight: j.w != null && Number.isFinite(Number(j.w)) && Number(j.w) > 0 ? Number(j.w) : null,
    doExchangedAt: isoOf(j.ex), doCompletedAt: isoOf(j.done), eofficeSentAt: isoOf(j.eo),
  }]));

  const sentKeys = rows.filter((r) => r.status !== 'waiting').map((r) => r.blKey);
  const batchOf = new Map<string, string>();
  if (sentKeys.length) {
    const C = shipmeTransportChanges;
    const key = sql<string>`upper(regexp_replace(${C.bl}, '[^A-Za-z0-9]', '', 'g'))`;
    const last = await db.select({ key, batchId: C.batchId }).from(C).where(inArray(key, sentKeys)).orderBy(desc(C.at));
    for (const c of last) if (!batchOf.has(c.key)) batchOf.set(c.key, c.batchId);
  }
  for (const r of rows) if (r.status === 'cancel_requested' && r.cancelBatchId) batchOf.set(r.blKey, r.cancelBatchId);
  const statuses = await roundStatuses([...batchOf.values()]);
  const rounds = new Map<string, RoundStatus>();
  for (const [k, id] of batchOf) { const st = statuses.get(id); if (st) rounds.set(k, st); }
  return hubDays(rows, info, rounds, from, await shipmeInfo, carried);
}
