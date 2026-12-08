import { keyOf, type TrPreviewRow } from './parse';
import type { Change, FieldDiff } from './sent';

/**
 * รอบการส่งแพลนลากตู้ — ฟังก์ชันล้วน (ไม่แตะฐานข้อมูล / เครือข่าย)
 *
 * KOLA เป็นหลัก (ผู้ใช้กำหนด 7 ธ.ค. 69): กดส่ง 1 ครั้ง = 1 รอบ เก็บไว้ที่ KOLA (transport_rounds) แล้วส่งรอบนั้นไป "รอ" ที่ปลายทาง
 * ทั้ง ERP SHIPME และ ERP TTN — แพลนปลายทางยังไม่เปลี่ยนจนกว่าคนปลายทางกด "รับทราบ" แล้วระบบปลายทางปรับให้ตรงกับ KOLA
 *   SHIPME: action kolaRoundPush / kolaRoundStatus (โค้ด SHIPME src/lib/kola-rounds.ts · kola-round-apply.ts)
 *   TTN:    rpc kola_receive_round / kola_round_status (ERP-TTN supabase/migrations/2026120715_kola_rounds.sql)
 * รายการของรอบ (op) = 1 BL ต่อ 1 การเปลี่ยน: add · edit · move · remove — ปลายทางทำตามลำดับรอบ (เก่าก่อน)
 */

/** ช่องที่ปลายทางใช้ — "แก้" ที่ไม่มีช่องเหล่านี้เปลี่ยนไม่ต้องส่งให้ปลายทางนั้น */
export const SHIPME_FIELDS = ['bl', 'transportDate', 'source', 'containers', 'quantity', 'eta', 'port', 'customer', 'vessel', 'vesselName'];
export const TTN_FIELDS = ['bl', 'transportDate', 'containers', 'eta', 'port', 'customer', 'vessel', 'vesselName', 'sheetCustomer', 'weightKg', 'destination'];

export const concerns = (c: Change, fields: string[]) => c.action !== 'edit' || Object.keys(c.fields).some((k) => fields.includes(k));

type OpBase = {
  action: Change['action']; bl: string; source: string; transportDate: string; fromDate: string;
  fields: FieldDiff; customer: string; boxes: number;
  /** เลข BL เดิม เมื่องาน KOLA แก้เลข BL หลังส่ง — ปลายทางเปลี่ยนเลข BL ของงานเดิมก่อนแล้วจึงปรับค่า */
  prevBl?: string;
};
/** แถวแบบเดียวกับที่ kolaTransportPush รับ (ตู้คั่นด้วย ,) */
export type ShipmeRow = {
  transportDate: string; eta: string; customer: string; quantity: number; bl: string; containers: string;
  vessel: string; vesselName: string; port: string;
};
export type ShipmeOp = OpBase & { row?: ShipmeRow };
/** rows = ตู้ละแถวแบบเดียวกับ kola_receive_plan · test = งานทดสอบ (KTEST-) */
export type TtnOp = OpBase & { test: boolean; rows: Record<string, string | number | boolean | null>[] };

const base = (c: Change): OpBase => ({
  action: c.action, bl: c.bl, source: c.source, transportDate: c.transportDate, fromDate: c.fromDate, fields: c.fields,
  customer: c.customer ?? '', boxes: c.boxes || 0,
  ...(c.prevBl && keyOf(c.prevBl) !== keyOf(c.bl) ? { prevBl: c.prevBl } : {}),
});

export const shipmeRow = (r: TrPreviewRow): ShipmeRow => ({
  transportDate: r.transportDate, eta: r.eta, customer: r.customer, quantity: r.quantity, bl: r.bl,
  containers: r.containers.join(','), vessel: r.vessel, vesselName: r.vesselName, port: r.port,
});

/** แถวล่าสุดของรายการ — BL เดียวกันหลายวันลากในรอบเดียว (แบ่งลาก) ต้องได้แถวของวันนั้น */
export function rowFinder<T extends { bl: string; transportDate: string }>(rows: T[]): (c: Change) => T | undefined {
  const exact = new Map(rows.map((r) => [`${keyOf(r.bl)}|${r.transportDate}`, r]));
  const byKey = new Map(rows.map((r) => [keyOf(r.bl), r]));
  return (c) => exact.get(`${c.blKey}|${c.transportDate}`) ?? byKey.get(c.blKey);
}

/** รายการที่ SHIPME ต้องทำเมื่อรับทราบ — rowOf = แถวล่าสุดของรายการนั้น (rowFinder) */
export function shipmeOps(changes: Change[], rowOf: (c: Change) => TrPreviewRow | undefined): ShipmeOp[] {
  const out: ShipmeOp[] = [];
  for (const c of changes) {
    if (!concerns(c, SHIPME_FIELDS)) continue;
    if (c.action === 'remove') { out.push(base(c)); continue; }
    const r = rowOf(c);
    if (r) out.push({ ...base(c), row: shipmeRow(r) });
  }
  return out;
}

/**
 * รายการที่ TTN ต้องทำเมื่อรับทราบ — rowsOf = ตู้ละแถวของ BL นั้น (สร้างจากงาน KOLA / ชีต ที่เซิร์ฟเวอร์)
 * BL ที่ยังไม่มีเลขตู้ไม่ส่ง (TTN รับตู้ละแถว) — คืนใน skipped ให้บอกผู้ใช้ · มีเลขตู้เมื่อไรจะไปเป็นรายการ "แก้"
 */
export function ttnOps(changes: Change[], rowsOf: (c: Change) => TtnOp['rows'], test: boolean): { ops: TtnOp[]; skipped: string[] } {
  const ops: TtnOp[] = [], skipped: string[] = [];
  for (const c of changes) {
    if (!concerns(c, TTN_FIELDS)) continue;
    if (c.action === 'remove') { ops.push({ ...base(c), test, rows: [] }); continue; }
    const rows = rowsOf(c);
    if (!rows.length) { skipped.push(c.bl); continue; }
    ops.push({ ...base(c), test, rows });
  }
  return { ops, skipped };
}

// ---------------- สถานะที่ปลายทาง ----------------

/**
 * none = รอบนี้ไม่มีอะไรให้ปลายทางนั้น (หรือยังไม่ได้ตั้งค่าการเชื่อม) · queued = บันทึกแล้วยังไม่ได้ส่ง
 * failed = ส่งไม่ถึง (ส่งใหม่ได้) · pending = ถึงปลายทางแล้ว รอกดรับทราบ · acked = รับทราบและปรับแพลนแล้ว
 */
export type DestState = 'none' | 'queued' | 'failed' | 'pending' | 'acked';
export type DestStatus = { state: DestState; detail: string; ackedAt: string | null; ackedBy: string };
export type RoundStatus = { batchId: string; shipme: DestStatus; ttn: DestStatus };
export const DEST_LABEL = { shipme: 'ERP SHIPME', ttn: 'ERP TTN' } as const;
export type Dest = keyof typeof DEST_LABEL;

/** ป้ายสั้นของสถานะปลายทาง — ใช้ในหน้าเมนูและประวัติ */
export function destText(s: DestStatus): string {
  if (s.state === 'acked') return 'รับทราบแล้ว';
  if (s.state === 'pending') return 'รอรับทราบ';
  if (s.state === 'failed') return 'ส่งไม่ถึง';
  if (s.state === 'queued') return 'รอส่ง';
  return '—';
}
