import type { Intake } from './hub';
import type { Acked } from './round-store';
import { DEST_LABEL, type Dest } from './rounds';
import { dm, fieldText, type Change } from './sent';

/**
 * ข้อความ Web push ของหน้ากลางแพลนลากตู้ — ฟังก์ชันล้วน (ส่งจริงที่ lib/push/plan-push.ts)
 * 1 เหตุการณ์ = 1 แจ้งเตือน (ไม่ส่งทีละ BL) · date = วันลากเดียวของเหตุการณ์ (กดแล้วเปิดหน้ากลางที่วันนั้น) หลายวัน = ''
 * แทนข้อความ LINE กลุ่มแพลนลากตู้เดิม (ผู้ใช้กำหนด 8 ธ.ค. 69)
 */
/** การรับทราบ / ปรับแพลนทำที่ระบบปลายทาง (SHIPME / TTN) — แจ้งเตือนไม่มีปุ่มรับทราบ (ผู้ใช้กำหนด 14 ธ.ค. 69) */
export type PushMsg = { title: string; body: string; date: string };

const TITLE = 'แพลนลากตู้ KOLA';
const SHORT: Record<Dest, string> = { shipme: 'SHIPME', ttn: 'TTN' };
const oneDate = (dates: string[]) => { const d = [...new Set(dates.filter(Boolean))]; return d.length === 1 ? d[0] : ''; };
const msg = (body: string, date: string): PushMsg => ({ title: TITLE, body, date });
/** "ABC CO. — AMP0572751A" · ไม่มีชิปเปอร์ = BL อย่างเดียว */
const who = (c: Change) => (c.customer ? `${c.customer} — ${c.bl}` : c.bl);
const onDate = (date: string) => (date ? ` วันลาก ${dm(date)}` : '');

/** กดส่งที่เมนู / งาน KOLA แก้ BL·ตู้ → สิ่งที่เข้าหน้ากลาง · ไม่มีอะไรเปลี่ยน = null (ไม่แจ้ง) */
export function intakeMsg(s: Intake['summary']): PushMsg | null {
  const parts = [
    s.added ? `งานใหม่ ${s.added} BL (Waiting)` : '', s.edited ? `แก้ไข ${s.edited} BL` : '',
    s.pending ? `แก้ไขรอคอนเฟิร์ม ${s.pending}` : '', s.missing ? `ไม่อยู่ในชีตแล้ว ${s.missing}` : '', s.removed ? `ลดออก ${s.removed} BL` : '',
  ].filter(Boolean);
  if (!parts.length) return null;
  const date = oneDate(s.dates);
  return msg(`${date ? `แพลน ${dm(date)}` : 'แพลนลากตู้'} — ${parts.join(' · ')}`, date);
}

/** ลบ BL ที่ยัง Waiting ที่หน้ากลาง */
export function deleteMsg(rows: { bl: string; transportDate: string }[]): PushMsg {
  const date = oneDate(rows.map((r) => r.transportDate));
  return msg(`🗑 ลบออกจากแพลน${date ? ` ${dm(date)}` : ''}: ${rows.length} BL (ยังไม่ได้ Confirm)`, date);
}

/** กด Confirm ที่หน้ากลาง: add = Confirmed · edit / move = แก้ไขแพลน · waiting = ปลายทางที่ได้รับรอบแล้ว รอกดรับทราบ */
export function confirmMsg(changes: Change[], waiting: Dest[]): PushMsg {
  const date = oneDate(changes.map((c) => c.transportDate));
  const adds = changes.filter((c) => c.action === 'add');
  const edits = changes.filter((c) => c.action === 'edit'), moves = changes.filter((c) => c.action === 'move');
  const lines: string[] = [];
  if (adds.length) lines.push(`✅ Confirmed ${adds.length} BL · ${adds.reduce((n, c) => n + (c.boxes || 0), 0)} ตู้${onDate(date)}`);
  if (edits.length || moves.length) {
    const one = edits.length === 1 ? `${who(edits[0])} ${Object.entries(edits[0].fields).map(([k, v]) => fieldText(k, v)).join(', ')}`.trim() : '';
    const parts = [edits.length === 1 ? one : edits.length ? `แก้ไข ${edits.length} BL` : '', moves.length ? `เลื่อนวัน ${moves.length} BL` : ''];
    lines.push(`✏️ แก้ไขแพลน${date ? ` ${dm(date)}` : ''}: ${parts.filter(Boolean).join(' · ')}`);
  }
  return msg(`${lines.join('\n')}${waitTail(waiting)}`, date);
}

const waitTail = (waiting: Dest[]) => (waiting.length ? ` — รอ ${waiting.map((d) => SHORT[d]).join(' · ')} รับทราบ` : '');
const boxesOf = (changes: Change[]) => changes.reduce((n, c) => n + (c.boxes || 0), 0);
const days = (dates: string[]) => [...new Set(dates)].sort().map(dm).join(', ');

/** กด "ตกค้าง" — ลากไม่ทัน ย้ายทั้ง BL ไปวันใหม่ (วันใหม่เดียวกันทุก BL) */
export function carryMsg(changes: Change[], reason: string, waiting: Dest[]): PushMsg {
  const to = oneDate(changes.map((c) => c.transportDate));
  return msg(`🟠 ตกค้าง ${changes.length} BL · ${boxesOf(changes)} ตู้ จาก ${days(changes.map((c) => c.fromDate))} → ลาก ${dm(to)} (${reason.trim()})${waitTail(waiting)}`, to);
}

/** กด "ยกเลิกตกค้าง" */
export function undoCarryMsg(changes: Change[], waiting: Dest[]): PushMsg {
  const back = changes.map((c) => c.transportDate);
  return msg(`↩️ ยกเลิกตกค้าง ${changes.length} BL · ${boxesOf(changes)} ตู้ กลับไปลาก ${days(back)}${waitTail(waiting)}`, oneDate(back));
}

/** กด Request Cancellation — บอก BL (ไม่เกิน 3) + เหตุผลถ้ามี */
export function cancelMsg(changes: Change[], reason: string): PushMsg {
  const date = oneDate(changes.map((c) => c.transportDate));
  const list = changes.slice(0, 3).map(who).join(' · ') + (changes.length > 3 ? ' …' : '');
  const why = reason.trim() ? ` (${reason.trim()})` : '';
  return msg(`⚠️ ขอยกเลิก ${changes.length} BL${onDate(date)}: ${list}${why}`, date);
}

/** ปลายทางกดรับทราบรอบการส่ง — รอบที่มีแต่รายการ "ลด" = ยืนยันยกเลิก · detail = สรุปที่ปลายทางรายงานกลับ (เช่น แถวที่คงไว้) */
export function ackMsg(a: Acked): PushMsg {
  const date = oneDate(a.ops.map((o) => o.transportDate));
  const n = new Set(a.ops.map((o) => o.bl)).size;
  const verb = a.ops.length && a.ops.every((o) => o.action === 'remove') ? 'ยืนยันยกเลิกแล้ว' : 'รับทราบแล้ว';
  return msg(`${SHORT[a.dest]} ${verb} ${n} BL${onDate(date)}${a.detail.trim() ? ` · ${a.detail.trim()}` : ''}`, date);
}

/** ส่งรอบไม่ถึงปลายทาง (รอบค้างไว้ ระบบส่งใหม่ให้เอง) */
export function failedMsg(dest: Dest): PushMsg {
  return msg(`❗ ส่งไม่ถึง ${DEST_LABEL[dest]} — รอส่งใหม่`, '');
}
