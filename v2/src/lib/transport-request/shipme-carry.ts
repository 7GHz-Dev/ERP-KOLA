import type { CarryOp } from './carry';
import { changeOf, diffFields, hubValues, previewOf, type HubRow, type PendingEdit } from './hub';
import { keyOf, type TrPreviewRow } from './parse';
import type { DestState, DestStatus } from './rounds';
import type { Change } from './sent';

/**
 * ตู้ตกค้างที่ ERP SHIPME กด (ผู้ใช้กำหนด 23 ธ.ค. 69: กดที่ SHIPME ที่เดียว) — กติกา · ฟังก์ชันล้วน (ฐานข้อมูลอยู่ที่ shipme-carry-store.ts)
 * สเปก: docs/superpowers/specs/2026-12-23-shipme-carryover-design.md (root ของ repo)
 *
 * SHIPME ปรับแพลนของตัวเองไปแล้ว · KOLA มาดึงเหตุการณ์ → ส่งต่อ ERP TTN เป็นรอบทันที (ไม่รอ KOLA รับทราบ)
 * → Head Officer กด "รับทราบและปรับแพลน" ที่หน้ากลาง วันของแถวจึงย้าย → รายงานกลับ SHIPME ว่าใครรับทราบแล้ว
 */
export type CarryEvent = {
  /** id ของเหตุการณ์ฝั่ง SHIPME — กันรับซ้ำ */
  id: string; kind: 'carry' | 'undo'; /** undo = id ของครั้งที่ถูกยกเลิก */ refId: string;
  bl: string; fromDate: string; toDate: string; reason: string; by: string; at: string; boxes: number;
  /** ป้ายของ BL หลังเหตุการณ์นี้ + ประวัติทุกครั้ง (log → แถวทึบของวันเดิมที่ TTN) */
  carry: CarryOp;
};
/** pending = รอ KOLA กดรับทราบ · none = BL ไม่ได้ Confirmed ในหน้ากลาง (ไม่ส่ง TTN) */
export type CarryAckState = 'pending' | 'acked' | 'none';
/** รายการในแถบ "SHIPME แจ้งตกค้าง" ของหน้ากลาง */
export type CarryAsk = Pick<CarryEvent, 'id' | 'kind' | 'bl' | 'fromDate' | 'toDate' | 'reason' | 'by' | 'at' | 'boxes'>;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);

/** คำตอบของ SHIPME → เหตุการณ์ที่ใช้ได้ เก่าก่อน */
export function cleanEvents(raw: unknown): CarryEvent[] {
  return (Array.isArray(raw) ? raw : []).flatMap((e): CarryEvent[] => {
    const at = Date.parse(String(e?.at ?? ''));
    const id = str(e?.id, 60), bl = str(e?.bl, 120), fromDate = str(e?.fromDate, 10), toDate = str(e?.toDate, 10);
    if (!id || !keyOf(bl) || !['carry', 'undo'].includes(e?.kind) || !DATE.test(fromDate) || !DATE.test(toDate) || !Number.isFinite(at)) return [];
    const c = e.carry ?? {};
    return [{
      id, kind: e.kind, refId: str(e.refId, 60), bl, fromDate, toDate, reason: str(e.reason, 200), by: str(e.by, 80),
      at: new Date(at).toISOString(), boxes: Number(e.boxes) || 0,
      carry: {
        count: Number(c.count) || 0, first: str(c.first, 10), from: str(c.from, 10), reason: str(c.reason, 200),
        log: (Array.isArray(c.log) ? c.log : []).map((l: Record<string, unknown>) => ({ from: str(l?.from, 10), to: str(l?.to, 10), reason: str(l?.reason, 200) })),
      },
    }];
  }).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
}

/** '' = รับได้ · ไม่งั้นเหตุผลที่รายงานกลับ SHIPME */
export function refuseCarry(h: HubRow | undefined): string {
  if (!h) return 'ไม่มี BL นี้ในหน้ากลาง KOLA';
  if (h.status === 'waiting') return 'KOLA ยังไม่ได้ Confirm BL นี้';
  return h.status === 'cancel_requested' ? 'KOLA ขอยกเลิก BL นี้อยู่' : '';
}

/** เหตุการณ์ → รายการย้ายวันของรอบที่ส่ง TTN · ใช้ค่าที่ปลายทางถืออยู่ (การแก้ไขที่รอคอนเฟิร์มยังไม่ไป) */
export function carryChange(e: CarryEvent, h: HubRow, line: number): { change: Change; merged: TrPreviewRow } {
  const values = { ...hubValues(h), transportDate: e.toDate };
  const label = e.kind === 'carry' ? ['SHIPME แจ้งตกค้าง', e.reason].filter(Boolean).join(' · ') : '';
  return {
    change: changeOf('move', values, { fromDate: e.fromDate, fields: { transportDate: [e.fromDate, e.toDate], carry: ['', label] }, carry: e.carry }),
    merged: previewOf(values, line),
  };
}

/** รับทราบแล้ว: วันใหม่ของแถว + การแก้ไขที่ยังรออยู่ (ชีตขอเลื่อนไปวันอื่นไว้ = ยังรอ เทียบกับวันใหม่ · ไม่เหลืออะไรต่าง = ล้าง) */
export function moveHub(h: HubRow, toDate: string): { transportDate: string; pending: PendingEdit | null } {
  if (!h.pending) return { transportDate: toDate, pending: null };
  const p = h.pending.values;
  const values = { ...p, transportDate: p.transportDate === h.transportDate ? toDate : p.transportDate };
  const fields = diffFields(values, { ...h, transportDate: toDate });
  return { transportDate: toDate, pending: Object.keys(fields).length ? { ...h.pending, values, fields } : null };
}

/** รายการที่จะรับทราบ เก่าก่อน — รวมเหตุการณ์ก่อนหน้าของ BL เดียวกัน (ทำข้ามลำดับไม่ได้) · ที่มาทีหลังและคนกดยังไม่เห็นไม่รวม */
export function ackOrder<T extends { id: string; blKey: string; at: string }>(all: T[], ids: string[]): T[] {
  const want = new Set(ids);
  const sorted = [...all].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  const last = new Map<string, number>();
  sorted.forEach((e, n) => { if (want.has(e.id)) last.set(e.blKey, n); });
  return sorted.filter((e, n) => n <= (last.get(e.blKey) ?? -1));
}

type Report = { state: DestState; by: string; at: string; detail: string };
/** สถานะที่รายงานกลับ SHIPME (kolaCarryStatus) — ttn = สถานะของรอบที่ส่งต่อ */
export function reportOf(r: { state: CarryAckState; detail: string; ttnNote: string; ackedAt: string | null; ackedBy: string }, ttn: DestStatus | undefined): { kola: Report; ttn: Report } {
  const one = (d: DestStatus): Report => ({ state: d.state, by: d.ackedBy, at: d.ackedAt ?? '', detail: d.detail });
  return {
    kola: one(r),
    ttn: one(!ttn || ttn.state === 'none' ? { state: 'none', detail: r.ttnNote, ackedAt: null, ackedBy: '' } : ttn),
  };
}
