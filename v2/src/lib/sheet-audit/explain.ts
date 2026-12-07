import type { AuditDiff } from './rules';

/**
 * เมนู ตรวจข้อมูลกับชีต — วิธี "แสดง" จุดที่ไม่ตรง ใช้ร่วมกันทั้งหน้าเว็บ (SheetAudit.tsx) และไฟล์ Excel (xlsx.ts)
 * ฟังก์ชันล้วน: ชื่อช่อง · ส่วนของค่าที่ต้องเน้น · คำอธิบายสั้น ๆ ว่าต่างกันอย่างไร (ผู้ใช้กำหนด 7 ธ.ค. 69: เทียบให้เข้าใจง่าย เน้นจุดผิด)
 */

/** ลำดับ + ชื่อช่อง ตามหัวคอลัมน์ของชีต */
export const AUDIT_FIELDS: [string, string][] = [
  ['bl', 'เลข BL'], ['containers', 'เลขตู้'], ['quantity', 'จำนวนตู้ (CON)'], ['eta', 'ETA'], ['shipline', 'SHIPLINE'], ['vessel', 'VESSEL'],
  ['shipper', 'SHIPPER'], ['port', 'PORT'], ['unit', 'UNIT'], ['weight', 'WEIGHT'], ['kind', 'ประเภท'], ['customer', 'CUSTOMER'], ['notify', 'NOTIFY'],
];
export const AUDIT_LABEL: Record<string, string> = Object.fromEntries(AUDIT_FIELDS);
export const SOURCE_SHORT: Record<string, string> = { 'MAESOT FREEZONE': 'MSFZ', TRANSIT: 'TRANSIT' };
export const shortSource = (s: string) => SOURCE_SHORT[s] ?? s;

export const dmy = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);

type Side = 'kola' | 'sheet';
const flip = (side: Side): Side => (side === 'kola' ? 'sheet' : 'kola');
/** ค่าที่แสดงของฝั่งหนึ่ง — ETA แสดงแบบ วว/ดด/ปปปป */
export const shownValue = (d: AuditDiff, side: Side) => (d.field === 'eta' ? dmy(d[side]) : d[side]);

export type DiffPart = { text: string; mark: boolean };

/**
 * ค่าของฝั่งหนึ่ง แบ่งเป็นท่อน — mark = ส่วนที่ต่างจากอีกฝั่ง (ให้เน้นสี)
 * เลขตู้: เน้นทั้งเลขของตู้ที่อีกฝั่งไม่มี · ช่องอื่น: ตัดหัว-ท้ายที่เหมือนกันออก เน้นช่วงกลาง (เช่น O กับ 0 ในเที่ยวเรือ)
 * อีกฝั่งว่าง = ไม่เน้น (ช่องที่ว่างเป็นจุดผิดเอง)
 */
export function diffParts(d: AuditDiff, side: Side): DiffPart[] {
  const text = shownValue(d, side), against = shownValue(d, flip(side));
  if (!text) return [];
  if (!against) return [{ text, mark: false }];
  if (d.field === 'containers') {
    const other = new Set(against.split(', '));
    return text.split(', ').flatMap((c, i) => [...(i ? [{ text: ', ', mark: false }] : []), { text: c, mark: !other.has(c) }]);
  }
  let a = 0;
  while (a < text.length && a < against.length && text[a] === against[a]) a += 1;
  let b = 0;
  while (b < text.length - a && b < against.length - a && text[text.length - 1 - b] === against[against.length - 1 - b]) b += 1;
  return [
    { text: text.slice(0, a), mark: false }, { text: text.slice(a, text.length - b), mark: true }, { text: text.slice(text.length - b), mark: false },
  ].filter((p) => p.text);
}

const num = (s: string) => Number(s.replace(/,/g, ''));
const UNIT_WORD: Record<string, string> = { quantity: ' ตู้', weight: ' กก.', unit: '' };
const marked = (d: AuditDiff, side: Side) => diffParts(d, side).filter((p) => p.mark).map((p) => p.text).join('');

/** คำอธิบาย 1 บรรทัดว่าจุดนี้ต่างกันอย่างไร — ภาษาคนอ่าน ไม่ต้องไล่เทียบตัวอักษรเอง */
export function explainDiff(d: AuditDiff): string {
  if (!d.kola && !d.sheet) return '';
  if (!d.kola) return 'KOLA ยังว่าง — ชีตมีค่าแล้ว';
  if (!d.sheet) return 'ชีตว่าง — KOLA มีค่าแล้ว';
  if (d.field === 'containers') return d.detail ?? 'เลขตู้ไม่ตรงกัน';
  if (d.field === 'bl') return 'เลข BL เขียนไม่เหมือนกัน (จับคู่ได้จากบางส่วนของเลข)';
  if (d.field === 'eta') {
    const days = Math.round((Date.parse(d.kola) - Date.parse(d.sheet)) / 86_400_000);
    return Number.isFinite(days) && days ? `KOLA ${days > 0 ? 'ช้ากว่า' : 'เร็วกว่า'}ชีต ${Math.abs(days)} วัน` : 'คนละวัน';
  }
  if (d.field in UNIT_WORD) {
    const gap = num(d.kola) - num(d.sheet);
    return Number.isFinite(gap) && gap ? `KOLA ${gap > 0 ? 'มากกว่า' : 'น้อยกว่า'}ชีต ${Math.abs(gap).toLocaleString('en-US')}${UNIT_WORD[d.field]}` : 'ตัวเลขไม่ตรงกัน';
  }
  // ข้อความ: ต่างกันแค่ไม่กี่ตัวอักษร (พิมพ์ผิด) บอกตัวที่ต่าง · ต่างทั้งคำ = คนละค่า
  const a = marked(d, 'kola'), b = marked(d, 'sheet');
  const typo = a.length <= 6 && b.length <= 6 && Math.max(a.length, b.length) < Math.min(d.kola.length, d.sheet.length);
  if (typo && a && b) return `ต่างกันตรง KOLA “${a}” · ชีต “${b}”`;
  if (typo && a) return `KOLA มี “${a}” เกินมา`;
  if (typo && b) return `ชีตมี “${b}” เกินมา`;
  return 'คนละค่า';
}
