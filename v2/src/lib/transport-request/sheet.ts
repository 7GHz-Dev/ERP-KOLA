import { parseSheetCsv, type TrRow } from './parse';

/*
 * อ่านชีต Transport Request (อ่านอย่างเดียว) — ใช้ร่วมกันโดยเมนู ส่ง Transport Request → SHIPME
 * และเมนู ทดสอบส่งแพลน → ERP TTN
 */
/**
 * ชีต Transport Request — ไฟล์เดียวกัน 2 แท็บ ดึงพร้อมกันทีเดียว (แชร์แบบทุกคนที่มีลิงก์ดูได้)
 *   MAESOT FREEZONE = แท็บเดียวกับที่สคริปต์แจ้งลากตู้ (Apps Script) อ่าน · เฉพาะ NOTIFY = KOLA
 *   TRANSIT = แท็บ "TS 2026" · ไม่มีคอลัมน์ NOTIFY ทั้งแท็บเป็นงาน TRANSIT จึงไม่กรอง (แถวที่ไม่ใช่งาน KOLA ขึ้น "ไม่พบใน KOLA")
 * อ่านผ่าน CSV export ไม่ต้องใช้สิทธิ์ Google · เปลี่ยนไฟล์/แท็บได้ด้วย env โดยไม่ต้องแก้โค้ด
 */
const SHEET_ID = (process.env.TRANSPORT_REQUEST_SHEET_ID || '1LyC8o1eYEawjr7IvHkd7Eqd3cAIs90CsZrtB_b7pzpY').trim();
export const SHEETS = [
  { source: 'MAESOT FREEZONE', gid: (process.env.TRANSPORT_REQUEST_SHEET_GID || '727115354').trim(), notify: 'KOLA' as string | null },
  { source: 'TRANSIT', gid: (process.env.TRANSPORT_REQUEST_TRANSIT_GID || '983177311').trim(), notify: null },
];
export const QUICK_DAYS = [['วันนี้', 0], ['พรุ่งนี้', 1], ['อีก 2 วัน', 2]] as const;

/** วันที่ของไทย (yyyy-mm-dd) + บวกวัน */
export function bangkokDate(addDays = 0) {
  return new Date(Date.now() + 7 * 3600_000 + addDays * 86400_000).toISOString().slice(0, 10);
}

export async function readSheetTab(sheet: (typeof SHEETS)[number]): Promise<{ rows: TrRow[]; error: string }> {
  try {
    const res = await fetch(`https://docs.google.com/spreadsheets/d/${encodeURIComponent(SHEET_ID)}/export?format=csv&gid=${encodeURIComponent(sheet.gid)}`,
      { cache: 'no-store', redirect: 'follow', signal: AbortSignal.timeout(20_000) });
    if (!res.ok || !/text\/csv/i.test(res.headers.get('content-type') ?? '')) {
      return { rows: [], error: `อ่านชีต ${sheet.source} ไม่ได้ — ตรวจว่าชีตยังแชร์แบบ "ทุกคนที่มีลิงก์ดูได้"` };
    }
    const rows = parseSheetCsv(await res.text(), sheet.notify, sheet.source);
    return { rows, error: rows.length ? '' : `ไม่พบแถว${sheet.notify ? `ของ NOTIFY = ${sheet.notify}` : ''}ในชีต ${sheet.source} (หรือไม่พบหัวคอลัมน์)` };
  } catch {
    return { rows: [], error: `เชื่อมต่อชีต ${sheet.source} ไม่ได้ ลองใหม่อีกครั้ง` };
  }
}
