import { statusText, type HubItem } from './hub-board';

/**
 * แถวคัดลอกของหน้ากลางแพลนลากตู้ — ฟังก์ชันล้วน ใช้ได้ทั้งเบราว์เซอร์และเซิร์ฟเวอร์
 *   รายชุด BL  = BL ละแถว (เลขตู้คั่นด้วย ", " · น้ำหนักรวมตามเอกสารของ BL)
 *   รายตู้      = ตู้ละแถว (ช่องของ BL ซ้ำทุกแถว · น้ำหนัก = น้ำหนักรวมเฉลี่ยตามจำนวนตู้ — ผู้ใช้กำหนด 8 ธ.ค. 69)
 * (รูปแบบ 6 คอลัมน์เดิมของ SHIPME ยังอยู่ที่หน้า /tr/<ชุดที่ส่ง> — copy-table.ts)
 */
export type HubView = 'bl' | 'box';

export const HUB_HEADERS = ['ชนิดงาน', 'PIC', 'ETA', 'SHIPPER', 'BL NO.', 'ชนิดสินค้า', 'จำนวนตู้', 'เลขตู้', 'น้ำหนักรวมตามเอกสาร (Kg.)',
  'SHIPLINE', 'Port', 'PORT OF DISCHARGE', 'ปลายทาง', 'DO', 'E-OFFICE', 'สถานะ'];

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
    i.doText, i.eoffice ? '✓' : '', statusText(i)].map(cell);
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
