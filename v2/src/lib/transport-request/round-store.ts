import { and, asc, desc, eq, inArray, or } from 'drizzle-orm';
import { db } from '@/db';
import { transportRounds } from '@/db/schema';
import { shipmeCall, shipmeConfigured } from '@/lib/shipme-client';
import { sendTtnRound, ttnConfigured, ttnRoundStatus } from '@/lib/ttn';
import { keyOf } from './parse';
import type { Dest, DestState, DestStatus, RoundStatus } from './rounds';

/**
 * รอบการส่งแพลนลากตู้ (transport_rounds) — ส่งรอบไปรอที่ปลายทาง + ถามสถานะรับทราบ
 * แพลนที่ปลายทางเปลี่ยนเมื่อคนปลายทางกด "รับทราบ" เท่านั้น (rounds.ts) · ที่นี่ไม่ throw: ส่งไม่ถึง = เก็บสถานะ failed ไว้ส่งใหม่
 */

type RoundDb = typeof transportRounds.$inferSelect;
const iso = (d: Date | null) => (d ? d.toISOString() : null);

function toStatus(r: RoundDb): RoundStatus {
  return {
    batchId: r.batchId,
    shipme: { state: r.shipmeState as DestState, detail: r.shipmeDetail, ackedAt: iso(r.shipmeAckedAt), ackedBy: r.shipmeAckedBy },
    ttn: { state: r.ttnState as DestState, detail: r.ttnDetail, ackedAt: iso(r.ttnAckedAt), ackedBy: r.ttnAckedBy },
  };
}

const NONE: DestStatus = { state: 'none', detail: '', ackedAt: null, ackedBy: '' };
/** รอบที่ไม่มีแถวใน transport_rounds (ส่งก่อนมีระบบรอบ — ตอนนั้นปลายทางเปลี่ยนทันที) */
export const legacyStatus = (batchId: string): RoundStatus => ({ batchId, shipme: NONE, ttn: NONE });

export async function roundStatuses(batchIds: string[]): Promise<Map<string, RoundStatus>> {
  const ids = [...new Set(batchIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const rows = await db.select().from(transportRounds).where(inArray(transportRounds.batchId, ids));
  return new Map(rows.map((r) => [r.batchId, toStatus(r)]));
}

const OPEN: DestState[] = ['queued', 'failed', 'pending'];

/**
 * BL ที่ปลายทางยังไม่รับทราบ (รอบที่ยังไม่ถึง / รอกดรับทราบ) — blKey → ปลายทางที่ค้าง
 * ใช้ติดป้าย "รอรับทราบ" ในตารางของหน้าเมนู · ดูเฉพาะ 300 รอบล่าสุดที่ยังค้าง
 */
export async function waitingByBl(): Promise<Record<string, Dest[]>> {
  const rows = await db.select({
    shipmeOps: transportRounds.shipmeOps, ttnOps: transportRounds.ttnOps, shipmeState: transportRounds.shipmeState, ttnState: transportRounds.ttnState,
  }).from(transportRounds).where(or(inArray(transportRounds.shipmeState, OPEN), inArray(transportRounds.ttnState, OPEN)))
    .orderBy(desc(transportRounds.at)).limit(300);
  const out: Record<string, Dest[]> = {};
  const add = (json: string, dest: Dest) => {
    let ops: { bl?: string }[] = [];
    try { ops = JSON.parse(json); } catch { ops = []; }
    for (const op of Array.isArray(ops) ? ops : []) {
      const k = keyOf(op?.bl);
      if (k && !out[k]?.includes(dest)) out[k] = [...(out[k] ?? []), dest];
    }
  };
  for (const r of rows) {
    if (OPEN.includes(r.shipmeState as DestState)) add(r.shipmeOps, 'shipme');
    if (OPEN.includes(r.ttnState as DestState)) add(r.ttnOps, 'ttn');
  }
  return out;
}

/** รอบที่ปลายทางเพิ่งรับทราบ (refreshAcks ครั้งนี้เป็นคนเปลี่ยนสถานะ) — ใช้แจ้งเตือน Web push */
export type Acked = { batchId: string; dest: Dest; by: string; detail: string; ops: { action: string; bl: string; transportDate: string }[] };

type Sent = { ok: true; status: string } | { ok: false; error: string };

async function sendShipme(r: RoundDb): Promise<Sent> {
  const res = await shipmeCall<{ status: string }>('kolaRoundPush', {
    roundId: r.batchId, sentAt: r.at.toISOString(), sentBy: r.by, ops: JSON.parse(r.shipmeOps),
  });
  return res.ok ? { ok: true, status: res.status } : res;
}

async function sendTtn(r: RoundDb): Promise<Sent> {
  const res = await sendTtnRound({ id: r.batchId, sent_at: r.at.toISOString(), sent_by: r.by, ops: JSON.parse(r.ttnOps) });
  return res.ok ? { ok: true, status: res.data.status } : res;
}

/**
 * ส่งรอบที่ยังไม่ถึงปลายทาง (queued / failed) ตามลำดับเวลา — รอบเก่าต้องถึงก่อนรอบใหม่เสมอ
 * (ปลายทางทำตามลำดับ: รอบ ก. เพิ่ม BL แล้วรอบ ข. ลบ ถ้าสลับกัน BL จะกลับมา) จึงหยุดที่รอบแรกที่ส่งไม่ถึงของปลายทางนั้น
 * ส่งซ้ำได้: ปลายทางจำรอบด้วย id เดิม
 */
export async function deliverQueued(): Promise<void> {
  const run = async (dest: 'shipme' | 'ttn') => {
    const state = dest === 'shipme' ? transportRounds.shipmeState : transportRounds.ttnState;
    const rows = await db.select().from(transportRounds).where(inArray(state, ['queued', 'failed'])).orderBy(asc(transportRounds.at)).limit(50);
    for (const r of rows) {
      const res = await (dest === 'shipme' ? sendShipme(r) : sendTtn(r))
        .catch((e): Sent => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));
      const next: DestState = !res.ok ? 'failed' : res.status === 'acked' ? 'acked' : 'pending';
      const detail = res.ok ? '' : res.error.slice(0, 300);
      await db.update(transportRounds)
        .set(dest === 'shipme' ? { shipmeState: next, shipmeDetail: detail } : { ttnState: next, ttnDetail: detail })
        .where(eq(transportRounds.batchId, r.batchId));
      if (!res.ok) break;
    }
  };
  // สองปลายทางไม่ขึ้นต่อกัน — ส่งพร้อมกัน ปลายทางหนึ่งล่มไม่ทำให้อีกปลายทางช้า
  await Promise.all([shipmeConfigured() ? run('shipme') : null, ttnConfigured() ? run('ttn') : null]);
}

type OpLite = Acked['ops'][number];
function opsLite(json: string): OpLite[] {
  let ops: unknown = [];
  try { ops = JSON.parse(json); } catch { ops = []; }
  return (Array.isArray(ops) ? ops : []).map((o) => ({
    action: String(o?.action ?? ''), bl: String(o?.bl ?? ''), transportDate: String(o?.transportDate ?? ''),
  }));
}

/**
 * ถามปลายทางว่ารอบที่ "รอรับทราบ" ถูกรับทราบแล้วหรือยัง แล้วจำผลไว้ (ใคร · เมื่อไร · สรุปสิ่งที่ปลายทางปรับ)
 * คืนเฉพาะรอบที่การเรียกครั้งนี้เปลี่ยนจาก pending เป็น acked (update มีเงื่อนไข … returning) —
 * สองคำขอพร้อมกันได้ผลแค่คำขอเดียว จึงใช้แจ้งเตือน Web push ได้โดยไม่ซ้ำ
 */
export async function refreshAcks(): Promise<Acked[]> {
  const [shipme, ttn] = await Promise.all([
    db.select({ id: transportRounds.batchId }).from(transportRounds).where(eq(transportRounds.shipmeState, 'pending')).limit(200),
    db.select({ id: transportRounds.batchId }).from(transportRounds).where(eq(transportRounds.ttnState, 'pending')).limit(200),
  ]);
  const when = (v: string | null | undefined) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d : new Date(); };
  const out: Acked[] = [];
  await Promise.all([
    (async () => {
      if (!shipme.length || !shipmeConfigured()) return;
      const res = await shipmeCall<{ rounds: { id: string; status: string; ackedAt: string; ackedBy: string; summary: string }[] }>(
        'kolaRoundStatus', { ids: shipme.map((r) => r.id) });
      if (!res.ok) return;
      for (const s of res.rounds ?? []) {
        if (s.status !== 'acked') continue;
        const by = String(s.ackedBy ?? '').slice(0, 80), detail = String(s.summary ?? '').slice(0, 300);
        const hit = await db.update(transportRounds).set({ shipmeState: 'acked', shipmeAckedAt: when(s.ackedAt), shipmeAckedBy: by, shipmeDetail: detail })
          .where(and(eq(transportRounds.batchId, s.id), eq(transportRounds.shipmeState, 'pending')))
          .returning({ batchId: transportRounds.batchId, ops: transportRounds.shipmeOps });
        for (const h of hit) out.push({ batchId: h.batchId, dest: 'shipme', by, detail, ops: opsLite(h.ops) });
      }
    })(),
    (async () => {
      if (!ttn.length || !ttnConfigured()) return;
      const res = await ttnRoundStatus(ttn.map((r) => r.id));
      if (!res.ok) return;
      for (const s of res.data ?? []) {
        if (s.status !== 'acked') continue;
        const by = String(s.acked_by ?? '').slice(0, 80), detail = String(s.summary ?? '').slice(0, 300);
        const hit = await db.update(transportRounds).set({ ttnState: 'acked', ttnAckedAt: when(s.acked_at), ttnAckedBy: by, ttnDetail: detail })
          .where(and(eq(transportRounds.batchId, s.id), eq(transportRounds.ttnState, 'pending')))
          .returning({ batchId: transportRounds.batchId, ops: transportRounds.ttnOps });
        for (const h of hit) out.push({ batchId: h.batchId, dest: 'ttn', by, detail, ops: opsLite(h.ops) });
      }
    })(),
  ]);
  return out;
}
