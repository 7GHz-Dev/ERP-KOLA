import { toTsv, type CopyRow } from './copy-table';
import { statusText, type HubItem } from './hub-board';

/**
 * แถวคัดลอกของหน้ากลางแพลนลากตู้ — ฟังก์ชันล้วน ใช้ได้ทั้งเบราว์เซอร์และเซิร์ฟเวอร์
 *   รายชุด BL  = BL ละแถว (เลขตู้คั่นด้วย ", " · น้ำหนักรวมตามเอกสารของ BL)
 *   รายตู้      = ตู้ละแถว (ช่องของ BL ซ้ำทุกแถว · น้ำหนัก = น้ำหนักรวมเฉลี่ยตามจำนวนตู้ — ผู้ใช้กำหนด 8 ธ.ค. 69)
 *   ต่อท้ายชีต  = รูปแบบ 6 คอลัมน์ของชีต SHIPME ตู้ละแถว (hubAppend* — ปุ่มเดียวกับหน้า /tr/<ชุดที่ส่ง> · copy-table.ts)
 */
export type HubView = 'bl' | 'box';

export const HUB_HEADERS = ['ชนิดงาน', 'PIC', 'ETA', 'SHIPPER', 'BL NO.', 'ชนิดสินค้า', 'จำนวนตู้', 'เลขตู้', 'น้ำหนักรวมตามเอกสาร (Kg.)',
  'SHIPLINE', 'Port', 'PORT OF DISCHARGE', 'ปลายทาง', 'DO', 'E-OFFICE', 'สถานะ', 'ชิปปิ้ง'];

/** น้ำหนักต่อตู้ = น้ำหนักรวมเฉลี่ยตามจำนวนตู้ (ปัดเป็นกิโลกรัม) · ตู้เดียว / ไม่รู้จำนวน = น้ำหนักรวม */
export function perBoxKg(total: number | null, boxes: number): number | null {
  if (total == null) return null;
  return boxes > 1 ? Math.round(total / boxes) : total;
}

/** yyyy-mm-dd → dd/mm/yyyy (ชีตอ่านเป็นวันที่) */
const dmy = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
const num = (n: number | null) => (n == null ? '' : String(n));

/** ค่าในช่อง — tab / ขึ้นบรรทัดทำให้คอลัมน์เลื่อน · ขึ้นต้นด้วย = + @ ชีตจะถือเป็นสูตร (แบบเดียวกับ copy-table.ts) */
function cell(v: string): string {
  const s = String(v ?? '').replace(/[\t\r\n]+/g, ' ').trim();
  return /^[=+@]/.test(s) ? `'${s}` : s;
}

function row(i: HubItem, box: string, weight: number | null): string[] {
  return [i.kind, i.pic, dmy(i.eta), i.shipper, i.bl, i.product, String(i.quantity), box, num(weight), i.shipline, i.port, i.pod, i.destination,
    i.doText, i.eofficeText, statusText(i), i.shipping].map(cell);
}

/** ลำดับคอลัมน์ตาม HUB_HEADERS · รายตู้ที่ BL ยังไม่มีเลขตู้ = 1 แถว เลขตู้ว่าง น้ำหนักรวมทั้ง BL */
export function hubCells(items: HubItem[], view: HubView): string[][] {
  return items.flatMap((i) => (view === 'bl' || !i.containers.length
    ? [row(i, view === 'bl' ? i.containers.join(', ') : '', i.weightKg)]
    : i.containers.map((box) => row(i, box, perBoxKg(i.weightKg, i.containers.length)))));
}

/** แท็บคั่นคอลัมน์ — วางในชีตแล้วลงช่องตามคอลัมน์ · ตัวเลขไม่มีจุลภาค (ชีตจัดรูปแบบเอง) */
export function hubTsv(items: HubItem[], view: HubView, withHeader: boolean): string {
  const lines = hubCells(items, view).map((c) => c.join('\t'));
  return (withHeader ? [HUB_HEADERS.join('\t'), ...lines] : lines).join('\n');
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** ตารางสำหรับคลิปบอร์ดแบบ text/html (Google Sheets / Excel วางแล้วลงช่อง) */
export function hubHtml(items: HubItem[], view: HubView, withHeader: boolean): string {
  const tr = (cells: string[], tag: 'td' | 'th') => `<tr>${cells.map((c) => `<${tag}>${esc(c)}</${tag}>`).join('')}</tr>`;
  return `<table>${withHeader ? tr(HUB_HEADERS, 'th') : ''}${hubCells(items, view).map((c) => tr(c, 'td')).join('')}</table>`;
}

/**
 * "คัดลอก (ต่อท้ายชีต)" ของแต่ละวัน — 6 คอลัมน์ของชีต SHIPME (Customer Name · BL · เลขตู้ · น้ำหนักตามเอกสาร · น้ำหนักจริง · เลขท่าเรือ)
 * ตู้ละแถว ไม่มีหัวตาราง · น้ำหนักตามเอกสาร = น้ำหนักรวมของ BL เฉลี่ยตามจำนวนตู้ในชุด (perBoxKg — ผู้ใช้กำหนด 8 ธ.ค. 69
 *   ต่างจากหน้า /tr/<ชุดที่ส่ง> ที่ใส่น้ำหนักรวมซ้ำทุกตู้) · BL ที่ยังไม่มีเลขตู้ = 1 แถว น้ำหนักรวมทั้ง BL · น้ำหนักจริงเว้นว่าง
 * BL ที่ขอยกเลิกอยู่ไม่ต่อท้ายชีต (กำลังจะถูกเอาออกจากแพลน)
 */
export function hubAppendRows(items: HubItem[]): CopyRow[] {
  return items.filter((i) => i.status !== 'cancel_requested').flatMap((i) => {
    const base = { customer: i.shipper, bl: i.bl, docWeight: perBoxKg(i.weightKg, i.containers.length), port: i.port };
    return (i.containers.length ? i.containers : ['']).map((container) => ({ ...base, container }));
  });
}

export const hubAppendTsv = (items: HubItem[]): string => toTsv(hubAppendRows(items));

export function hubAppendHtml(items: HubItem[]): string {
  const lines = hubAppendTsv(items);
  if (!lines) return '<table></table>';
  return `<table>${lines.split('\n').map((l) => `<tr>${l.split('\t').map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`;
}
