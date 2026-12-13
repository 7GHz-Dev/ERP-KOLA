/**
 * ชื่อผู้กด "รับทราบและปรับแพลน" ของเครื่องนี้ (หน้ากลางไม่ต้องล็อกอิน จึงถามชื่อครั้งเดียวแล้วจำไว้) — ผู้ใช้กำหนด 13 ธ.ค. 69
 * เก็บ 2 ที่: localStorage (หน้าเว็บ) + Cache Storage (service worker อ่าน localStorage ไม่ได้ — public/plan-sw.js อ่านจาก NAME_URL)
 * ใช้ในเบราว์เซอร์เท่านั้น
 */
const KEY = 'plan-hub-name';
const CACHE = 'plan-hub';
/** ต้องตรงกับ public/plan-sw.js */
const NAME_URL = '/tr/plan/__ack-name';

export function savedAckName(): string {
  try { return window.localStorage.getItem(KEY) ?? ''; } catch { return ''; }
}

export async function saveAckName(name: string): Promise<void> {
  const v = name.replace(/\s+/g, ' ').trim().slice(0, 40);
  try { window.localStorage.setItem(KEY, v); } catch { /* โหมดส่วนตัว */ }
  try { if ('caches' in window) await (await caches.open(CACHE)).put(NAME_URL, new Response(v)); } catch { /* ไม่มี Cache Storage */ }
}

/** ชื่อที่จำไว้ หรือถามครั้งแรก — ยกเลิก = null (ไม่กดต่อ) · เว้นว่าง = "ไม่ระบุชื่อ" */
export async function askAckName(force = false): Promise<string | null> {
  const known = savedAckName();
  if (known && !force) { void saveAckName(known); return known; }
  const v = window.prompt('ชื่อของคุณ (แสดงที่ SHIPME / TTN ว่าใครรับทราบ เช่น "ออม SHIPME") — ถามครั้งเดียว', known);
  if (v === null) return null;
  await saveAckName(v);
  return savedAckName() || 'ไม่ระบุชื่อ';
}
