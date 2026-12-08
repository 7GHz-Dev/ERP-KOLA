import { createHmac, timingSafeEqual } from 'node:crypto';
import { copyRows, type CopyRow } from './copy-table';
import { keyOf } from './parse';
import { dm, type SentRow } from './sent';

/**
 * หน้าแพลนรวมรายวัน (/tr/plan/<key>) — สิ่งที่ส่งไปตารางขนส่ง SHIPME ล่าสุด แยกตามวันลากตู้
 * คนดูแพลนเปิดหลังได้แจ้งเตือน LINE กดรีเฟรช แล้วคัดลอกทั้งวันไปแทนที่ในชีต
 * ฟังก์ชันล้วน (ยกเว้นอ่าน secret) — โหลดข้อมูลอยู่ที่ sent-store.planBoard
 */

export type BoardChange = { action: string; bl: string; transportDate: string; fromDate: string; at: string; by?: string };

export type BoardDay = {
  date: string;
  /** ตู้ละแถว · hot = เปลี่ยนในการส่งครั้งล่าสุดของวันนี้ */
  rows: (CopyRow & { hot?: boolean })[];
  bls: number; boxes: number;
  /** ส่ง / แก้ล่าสุดของวันนี้ (รวมการยกเลิก / ย้ายออก) */
  lastAt: string; lastBy: string;
  /** BL ที่เคยอยู่วันนี้แต่ตอนนี้ไม่อยู่แล้ว — ต้องลบแถวออกจากชีต */
  gone: { bl: string; note: string }[];
};

/** sent = สำเนาปัจจุบันทั้งหมด · changes = ประวัติ (ใช้หา BL ที่ยกเลิก / ย้ายออก) · วันก่อน from ไม่แสดง */
export function boardDays(sent: SentRow[], changes: BoardChange[], weights: Map<string, number>, from: string): BoardDay[] {
  const current = new Map(sent.map((s) => [keyOf(s.bl), s]));
  const days = new Map<string, BoardDay>();
  const day = (date: string) => {
    let d = days.get(date);
    if (!d) days.set(date, (d = { date, rows: [], bls: 0, boxes: 0, lastAt: '', lastBy: '', gone: [] }));
    return d;
  };
  const rowAt = new Map<CopyRow, string>();
  const touch = (d: BoardDay, at: string, by: string) => {
    if (at > d.lastAt) { d.lastAt = at; d.lastBy = by; }
  };

  const bySheet = [...sent].filter((s) => s.transportDate >= from)
    .sort((a, b) => a.customer.localeCompare(b.customer) || a.bl.localeCompare(b.bl));
  for (const s of bySheet) {
    const d = day(s.transportDate);
    d.bls += 1;
    for (const r of copyRows([s], weights)) { rowAt.set(r, s.sentAt); d.rows.push(r); }
    d.boxes += s.containers.length || 0;
    touch(d, s.sentAt, s.sentBy);
  }

  // BL ที่ออกจากวันนั้น — ครั้งล่าสุดต่อ BL ต่อวันชนะ
  type Out = { bl: string; note: string; at: string; by: string };
  const gone = new Map<string, Map<string, Out>>();
  for (const c of [...changes].sort((a, b) => a.at.localeCompare(b.at))) {
    const date = c.action === 'remove' ? c.transportDate : c.action === 'move' ? c.fromDate : '';
    if (!date || date < from) continue;
    const k = keyOf(c.bl);
    const now = current.get(k);
    const list = gone.get(date) ?? new Map<string, Out>();
    if (now && now.transportDate === date) list.delete(k);
    else list.set(k, { note: now ? `ย้ายไป ${dm(now.transportDate)}` : 'ยกเลิก', at: c.at, by: c.by ?? '', bl: c.bl });
    gone.set(date, list);
  }
  for (const [date, list] of gone) {
    if (!list.size) continue;
    const d = day(date);
    for (const g of list.values()) {
      d.gone.push({ bl: g.bl, note: g.note });
      touch(d, g.at, g.by);
    }
  }

  for (const d of days.values()) {
    d.rows = d.rows.map((r) => ({ ...r, hot: rowAt.get(r) === d.lastAt }));
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

const PURPOSE = 'transport-plan-board';

/** ลิงก์ลับคงที่ของหน้าแพลนรวม — สร้างจาก SESSION_SECRET (เปลี่ยน secret = ลิงก์เดิมใช้ไม่ได้) */
export function boardKey(secret = process.env.SESSION_SECRET ?? ''): string {
  return createHmac('sha256', secret).update(PURPOSE).digest('hex').slice(0, 24);
}

/** ทางไปหน้ากลางในเว็บเดียวกัน (ไม่มีโดเมน) — secret สั้นเกิน = '' (ไม่มีลิงก์) */
export function boardPath(secret = process.env.SESSION_SECRET ?? ''): string {
  return secret.length >= 32 ? `/tr/plan/${boardKey(secret)}` : '';
}

export function isBoardKey(key: string, secret = process.env.SESSION_SECRET ?? ''): boolean {
  if (!secret || secret.length < 32 || !/^[0-9a-f]{24}$/.test(key)) return false;
  return timingSafeEqual(Buffer.from(key), Buffer.from(boardKey(secret)));
}
