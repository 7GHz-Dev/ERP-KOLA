import type { RowValues } from './hub';
import { dm } from './sent';

/**
 * ตู้ตกค้าง — ตรวจปล่อย / ลากไม่สำเร็จในวันแพลน ย้ายทั้ง BL ไปลากวันใหม่ (ผู้ใช้กำหนด 23 ธ.ค. 69) · ฟังก์ชันล้วน
 * กดที่ ERP SHIPME ที่เดียว — KOLA รับเหตุการณ์มา (shipme-carry.ts) · สเปก: docs/superpowers/specs/2026-12-23-shipme-carryover-design.md (root ของ repo)
 *
 * ประวัติ = ตาราง plan_carryovers: รับทราบตกค้าง 1 ครั้งต่อ BL = 1 แถว · ยกเลิกตกค้าง = ลบแถวนั้น
 *   open = ยังนับต่ออยู่ (ปลายทางยืนยันยกเลิก BL แล้ว = ปิด BL ที่เข้ามาใหม่เริ่มนับใหม่ · แถวทึบของวันเก่ายังอยู่)
 * สถานะตกค้างของ BL คำนวณจากแถวที่ open (carryStates) — ใช้ใน hub.ts (ดึงชีตซ้ำ) และ hub-board.ts (ป้าย)
 */

/** สิ่งที่ส่งไปกับรอบ (op.carry) = ป้ายของ BL หลังทำรายการนี้ · count 0 = ไม่ตกค้างแล้ว */
export type CarryOp = { count: number; first: string; from: string; reason: string; log?: { from: string; to: string; reason: string }[] };

export type CarryRow = {
  id: string; blKey: string; bl: string; fromDate: string; toDate: string; reason: string; by: string; at: string; open: boolean;
  /** ค่าของแถวตอนที่ค้าง (แถวเทาของวันเดิม) */
  values: RowValues;
};
export type CarryState = CarryOp & {
  /** ทุกวันที่เคยค้าง — ชีตที่ยังอยู่วันเหล่านี้ไม่ใช่การเลื่อนวัน */
  oldDates: string[];
};

/** ประวัติที่ยังนับอยู่ → สถานะตกค้างต่อ BL */
export function carryStates(rows: CarryRow[]): Map<string, CarryState> {
  const by = new Map<string, CarryRow[]>();
  for (const r of rows) if (r.open) by.set(r.blKey, [...(by.get(r.blKey) ?? []), r]);
  return new Map([...by].map(([key, unsorted]) => {
    const list = [...unsorted].sort((a, b) => a.at.localeCompare(b.at));
    const last = list[list.length - 1];
    return [key, { count: list.length, first: list[0].fromDate, from: last.fromDate, reason: last.reason, oldDates: list.map((r) => r.fromDate) }];
  }));
}

/** ป้ายของแถว: "ตกค้างจาก 23/12 · รถไม่พอ" · "ตกค้างครั้งที่ 2 · ตั้งแต่ 21/12 · รถไม่พอ" */
export function carryText(c: CarryOp): string {
  if (!c.count) return '';
  return `${c.count > 1 ? `ตกค้างครั้งที่ ${c.count} · ตั้งแต่ ${dm(c.first)}` : `ตกค้างจาก ${dm(c.from)}`}${c.reason ? ` · ${c.reason}` : ''}`;
}
