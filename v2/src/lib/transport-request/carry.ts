import type { RowValues } from './hub';
import { dm } from './sent';

/**
 * ตู้ตกค้าง — ลากไม่ทันวันแพลน ย้ายทั้ง BL ไปลากวันใหม่ (ผู้ใช้กำหนด 23 ธ.ค. 69) · ฟังก์ชันล้วน
 * สเปก: docs/superpowers/specs/2026-12-23-plan-carryover-design.md (root ของ repo)
 *
 * ประวัติ = ตาราง plan_carryovers: กด "ตกค้าง" 1 ครั้งต่อ BL = 1 แถว · "ยกเลิกตกค้าง" = ลบแถวล่าสุด
 *   open = ยังนับต่ออยู่ (ปลายทางยืนยันยกเลิก BL แล้ว = ปิด BL ที่เข้ามาใหม่เริ่มนับใหม่ · แถวเทาของวันเก่ายังอยู่)
 * สถานะตกค้างของ BL คำนวณจากแถวที่ open (carryStates) — ใช้ใน hub.ts (ปุ่ม / ดึงชีตซ้ำ) และ hub-board.ts (ป้าย)
 */

/** สิ่งที่ส่งไปกับรอบ (op.carry) = ป้ายของ BL หลังทำรายการนี้ · count 0 = ไม่ตกค้างแล้ว */
export type CarryOp = { count: number; first: string; from: string; reason: string };
export const NO_CARRY: CarryOp = { count: 0, first: '', from: '', reason: '' };

export type CarryRow = {
  id: string; blKey: string; bl: string; fromDate: string; toDate: string; reason: string; by: string; at: string; open: boolean;
  /** ค่าของแถวตอนที่ค้าง (แถวเทาของวันเดิม) */
  values: RowValues;
};
export type CarryRecord = Pick<CarryRow, 'blKey' | 'bl' | 'fromDate' | 'toDate' | 'reason' | 'values'>;
export type CarryState = CarryOp & {
  /** แถวประวัติล่าสุด + วันใหม่ของครั้งล่าสุด + ป้ายก่อนหน้า (ยกเลิกตกค้างแล้วกลับไปเป็นค่านี้) */
  lastId: string; to: string; prev: CarryOp;
  /** ทุกวันที่เคยค้าง — ชีตที่ยังอยู่วันเหล่านี้ไม่ใช่การเลื่อนวัน */
  oldDates: string[];
};

export const CARRY_REASONS = ['รถไม่พอ', 'ตู้ยังไม่ปล่อย', 'คิวท่าเรือ', 'เอกสารไม่พร้อม'];
export const MAX_REASON = 200;

const plusDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const isDate = (v: string) => {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T00:00:00Z`) : NaN;
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
};

/** วันใหม่ที่เร็วที่สุด: หลังวันเดิม และไม่ก่อนวันนี้ */
export function minCarryDate(from: string, today: string): string {
  const next = plusDays(from, 1);
  return next > today ? next : today;
}

/** วันใหม่ตั้งต้น — asked = วันที่ชีตขอเลื่อนไว้แล้ว (ใช้ถ้าเลือกได้) · ตรงวันอาทิตย์ = วันจันทร์ */
export function defaultCarryDate(from: string, today: string, asked = ''): string {
  const min = minCarryDate(from, today);
  if (isDate(asked) && asked >= min) return asked;
  return new Date(`${min}T00:00:00Z`).getUTCDay() === 0 ? plusDays(min, 1) : min;
}

/** ค่าที่หน้าเว็บส่งมา — '' = ใช้ได้ · วันใหม่เทียบกับวันเดิมของแต่ละ BL ที่ hub.carryChanges */
export function checkCarry(toDate: string, reason: string, today: string): string {
  if (!isDate(toDate)) return 'เลือกวันที่จะไปลากใหม่ก่อน';
  if (toDate < today) return 'วันลากใหม่อยู่ก่อนวันนี้';
  return reason.trim() ? '' : 'เลือกเหตุผลที่ตกค้างก่อน';
}

const opOf = (rows: CarryRow[]): CarryOp => {
  const last = rows[rows.length - 1];
  return last ? { count: rows.length, first: rows[0].fromDate, from: last.fromDate, reason: last.reason } : NO_CARRY;
};

/** ประวัติที่ยังนับอยู่ → สถานะตกค้างต่อ BL */
export function carryStates(rows: CarryRow[]): Map<string, CarryState> {
  const by = new Map<string, CarryRow[]>();
  for (const r of rows) if (r.open) by.set(r.blKey, [...(by.get(r.blKey) ?? []), r]);
  return new Map([...by].map(([key, unsorted]) => {
    const list = [...unsorted].sort((a, b) => a.at.localeCompare(b.at));
    const last = list[list.length - 1];
    return [key, { ...opOf(list), lastId: last.id, to: last.toDate, prev: opOf(list.slice(0, -1)), oldDates: list.map((r) => r.fromDate) }];
  }));
}

/** ป้ายของแถว: "ตกค้างจาก 23/12 · รถไม่พอ" · "ตกค้างครั้งที่ 2 · ตั้งแต่ 21/12 · รถไม่พอ" */
export function carryText(c: CarryOp): string {
  if (!c.count) return '';
  return `${c.count > 1 ? `ตกค้างครั้งที่ ${c.count} · ตั้งแต่ ${dm(c.first)}` : `ตกค้างจาก ${dm(c.from)}`}${c.reason ? ` · ${c.reason}` : ''}`;
}
/** ข้อความในรายการของรอบ (fields.carry) — วันเดิม / วันใหม่แสดงอยู่แล้วในการย้ายวัน */
export const carryLabel = (c: CarryOp): string => (c.count ? `ตกค้างครั้งที่ ${c.count}${c.reason ? ` · ${c.reason}` : ''}` : '');
