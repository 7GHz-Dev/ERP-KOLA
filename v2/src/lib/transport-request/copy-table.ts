import type { SentRow } from './sent';

/**
 * ตารางคัดลอกลงชีตของ SHIPME (หน้า /tr/<ชุดที่ส่ง>) — ฟังก์ชันล้วน ใช้ได้ทั้งเบราว์เซอร์และเซิร์ฟเวอร์
 * ตู้ละแถว · น้ำหนักตามเอกสาร = น้ำหนักรวมของ BL (jobs.gross_weight) ใส่ซ้ำทุกตู้ · น้ำหนักจริงเว้นว่างให้ SHIPME กรอก
 */
export const COPY_HEADERS = ['Customer Name', 'BL no. / Booking No.', 'เลขตู้', 'น้ำหนักตามเอกสาร (Kg.)', 'น้ำหนักจริง (Kg.)', 'เลขท่าเรือ'];

export type CopyRow = { customer: string; bl: string; container: string; docWeight: number | null; port: string };

/** แถวที่ส่งไป SHIPME → ตู้ละแถว · weights = jobId → น้ำหนักรวม (ไม่พบ = ว่าง) · ไม่มีเลขตู้ = 1 แถว */
export function copyRows(sent: SentRow[], weights: Map<string, number>): CopyRow[] {
  return sent.flatMap((s) => {
    const docWeight = s.jobId ? weights.get(s.jobId) ?? null : null;
    const base = { customer: s.customer, bl: s.bl, docWeight, port: s.port };
    return (s.containers.length ? s.containers : ['']).map((container) => ({ ...base, container }));
  });
}

/** ค่าในช่อง — tab / ขึ้นบรรทัดทำให้คอลัมน์เลื่อน · ขึ้นต้นด้วย = + @ ชีตจะถือเป็นสูตร */
function cell(v: string): string {
  const s = String(v ?? '').replace(/[\t\r\n]+/g, ' ').trim();
  return /^[=+@]/.test(s) ? `'${s}` : s;
}

export const cellsOf = (r: CopyRow) => [r.customer, r.bl, r.container, r.docWeight == null ? '' : String(r.docWeight), '', r.port];

/** แท็บคั่นคอลัมน์ — วางในชีตแล้วลงช่องตามคอลัมน์ · ตัวเลขไม่มีจุลภาค (ชีตจัดรูปแบบเอง) */
export function toTsv(rows: CopyRow[], withHeader = false): string {
  const lines = rows.map((r) => cellsOf(r).map(cell).join('\t'));
  return (withHeader ? [COPY_HEADERS.join('\t'), ...lines] : lines).join('\n');
}
