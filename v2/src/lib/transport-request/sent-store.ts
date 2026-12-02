import { desc, eq, inArray, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { shipmeTransportChanges, shipmeTransportSent } from '@/db/schema';
import { newId } from '@/lib/actions/common';
import { keyOf, type TrPreviewRow } from './parse';
import type { Change, FieldDiff, SentRow } from './sent';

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

/** อัปเดตสำเนา + เขียนประวัติใน transaction เดียว — คืน batchId (ไม่มีรายการ = '') */
export async function recordChanges(changes: Change[], merged: TrPreviewRow[], by: string): Promise<string> {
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
        const values = {
          bl: r.bl, source: r.source ?? '', transportDate: r.transportDate, eta: r.eta ?? '', customer: r.customer ?? '',
          containers: JSON.stringify(r.containers.map(keyOf).filter(Boolean)), quantity: r.quantity || 0,
          vessel: r.vessel ?? '', vesselName: r.vesselName ?? '', port: r.port ?? '', jobId: r.jobId, sentAt: at, sentBy: by,
        };
        await tx.insert(shipmeTransportSent).values({ blKey: c.blKey, ...values })
          .onConflictDoUpdate({ target: shipmeTransportSent.blKey, set: values });
      }
      await tx.insert(shipmeTransportChanges).values({
        id: newId('TRC'), batchId, at, by, action: c.action, bl: c.bl, source: c.source,
        transportDate: c.transportDate, fromDate: c.fromDate, fields: JSON.stringify(c.fields),
      });
    }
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
