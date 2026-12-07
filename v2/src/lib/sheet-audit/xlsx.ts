import ExcelJS from 'exceljs';
import type { SheetAuditData } from './load';
import { AUDIT_FIELDS, AUDIT_LABEL, diffParts, dmy, explainDiff, shortSource } from './explain';

/**
 * เมนู ตรวจข้อมูลกับชีต — ส่งออกผลการเทียบเป็น Excel (ผู้ใช้กำหนด 7 ธ.ค. 69: เทียบให้เข้าใจง่าย เน้นจุดผิดระหว่าง 2 ระบบ)
 *
 * แผ่นแรก "จุดที่ไม่ตรง" = 1 แถวต่อ 1 จุดที่ไม่ตรง: ช่อง · ค่าใน ERP KOLA · ค่าในชีต วางเคียงกัน + คำอธิบายว่าต่างกันอย่างไร
 *   ช่องค่าพื้นเหลือง · ตัวอักษรที่ต่างเป็นตัวหนาสีแดง · เลขงาน / BL ซ้ำทุกแถว (กรอง / เรียงใน Excel ได้ ไม่ merge เซลล์)
 * แผ่นอื่น: สรุป · งานที่ไม่พบในชีต · แถวในชีตที่ไม่มีงานใน KOLA
 * แยกจาก route เพราะ exceljs ทำงานได้เฉพาะฝั่งเซิร์ฟเวอร์ และให้ทดสอบตัวไฟล์ได้โดยไม่ต้องยิง HTTP (tests/sheet-audit-xlsx.ts)
 */

const KOLA_HEAD = 'FF1F5FA8', SHEET_HEAD = 'FF1E7B4A', HEAD = 'FF1D2935';
const VALUE_FILL = 'FFFFF2CC', BAND_FILL = 'FFF3F6F9', RED = 'FFC00000', GREY = 'FF7A8794', LINK = 'FF0B57D0';

const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const thin: ExcelJS.Border = { style: 'thin', color: { argb: 'FFC3CCD4' } };
const BORDER: Partial<ExcelJS.Borders> = { top: thin, left: thin, bottom: thin, right: thin };
const link = (text: string, url: string): ExcelJS.CellValue => (url ? { text, hyperlink: url } : text);
/** ISO → Date ที่ exceljs เขียนลงไฟล์ตรงตามตัวเลข (exceljs ถือ Date เป็น UTC) · ไม่ใช่วันที่ = ข้อความเดิม */
const excelDay = (iso: string): Date | string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : iso;
};
/** เวลาไทย "YYYY-MM-DD HH:MM" */
const bangkok = (iso: string) => new Date(iso).toLocaleString('sv-SE', { timeZone: 'Asia/Bangkok' }).slice(0, 16);

function headerRow(ws: ExcelJS.Worksheet, rowNo: number, colors: Record<number, string> = {}) {
  const row = ws.getRow(rowNo);
  row.eachCell((cell, col) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = fill(colors[col] ?? HEAD);
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = BORDER;
  });
  row.height = 24;
  ws.views = [{ state: 'frozen', ySplit: rowNo }];
  ws.autoFilter = { from: { row: rowNo, column: 1 }, to: { row: rowNo, column: row.cellCount } };
}

/** ค่าของฝั่งหนึ่งเป็น rich text — ส่วนที่ต่างเป็นตัวหนาสีแดง · ว่าง = "(ว่าง)" สีแดง (ช่องที่ว่างคือจุดผิด) */
function valueCell(parts: ReturnType<typeof diffParts>): ExcelJS.CellValue {
  if (!parts.length) return { richText: [{ text: '(ว่าง)', font: { italic: true, color: { argb: RED } } }] };
  if (!parts.some((p) => p.mark)) return parts.map((p) => p.text).join('');
  return { richText: parts.map((p) => (p.mark ? { text: p.text, font: { bold: true, color: { argb: RED } } } : { text: p.text })) };
}

/** @param origin ต้นทางของเว็บ ERP (เช่น https://…) ใช้ทำลิงก์เลขงาน — ว่าง = ไม่ใส่ลิงก์ */
export async function sheetAuditXlsx(data: SheetAuditData, origin = ''): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const rowLink = (tab: string, row: number | null) => (data.links[tab] ? `${data.links[tab]}${row ? `&range=A${row}` : ''}` : '');
  const jobLink = (id: string) => (origin ? `${origin}/job/${id}` : '');
  const when = bangkok(data.checkedAt);
  const diffJobs = data.items.filter((it) => it.status === 'diff');
  const points = diffJobs.reduce((n, it) => n + it.diffs.length, 0);

  // ---- แผ่น 1: จุดที่ไม่ตรง ----
  const ws = wb.addWorksheet('จุดที่ไม่ตรง');
  ws.columns = [{ width: 7 }, { width: 18 }, { width: 34 }, { width: 18 }, { width: 44 }, { width: 44 }, { width: 46 }, { width: 10 }, { width: 13 }];
  ws.addRow(['จุดที่ข้อมูลไม่ตรงกัน — ERP KOLA เทียบกับชีต Transport Request']).font = { bold: true, size: 14 };
  ws.addRow([`ตรวจเมื่อ ${dmy(when.slice(0, 10))} ${when.slice(11)} น. · งานทั้งหมด ${data.summary.total.toLocaleString('en-US')} · ไม่ตรง ${data.summary.diff.toLocaleString('en-US')} งาน (${points.toLocaleString('en-US')} จุด)`
    + ` · ไม่พบในชีต ${data.summary.missing.toLocaleString('en-US')} · ตรงกันทุกช่อง ${data.summary.match.toLocaleString('en-US')}`]);
  ws.addRow(['1 แถว = 1 จุดที่ไม่ตรง · ช่องสีเหลือง = ค่าของแต่ละระบบ · ตัวหนาสีแดง = ส่วนที่ต่างกัน · กรองตาม "ช่องที่ไม่ตรง" ได้ที่หัวตาราง']).font = { color: { argb: GREY } };
  ws.mergeCells('A1:I1'); ws.mergeCells('A2:I2'); ws.mergeCells('A3:I3');
  ws.addRow(['งานที่', 'เลขงาน', 'เลข BL', 'ช่องที่ไม่ตรง', 'ERP KOLA', 'ชีต Transport Request', 'ต่างกันอย่างไร', 'ไฟล์ชีต', 'แถวในชีต']);
  headerRow(ws, 4, { 5: KOLA_HEAD, 6: SHEET_HEAD });

  diffJobs.forEach((it, i) => {
    for (const d of it.diffs) {
      const row = ws.addRow([
        i + 1, link(it.jobNo, jobLink(it.jobId)), it.bl, AUDIT_LABEL[d.field] ?? d.field,
        valueCell(diffParts(d, 'kola')), valueCell(diffParts(d, 'sheet')), explainDiff(d),
        shortSource(it.tab), it.sheetRow ? link(`แถว ${it.sheetRow}`, rowLink(it.tab, it.sheetRow)) : '',
      ]);
      row.eachCell({ includeEmpty: true }, (cell, col) => {
        cell.border = BORDER;
        cell.alignment = { vertical: 'top', wrapText: col >= 3 && col <= 7, horizontal: col === 1 || col >= 8 ? 'center' : 'left' };
        if (col === 5 || col === 6) cell.fill = fill(VALUE_FILL);
        else if (i % 2) cell.fill = fill(BAND_FILL);   // สลับสีพื้นทีละงาน ให้เห็นว่าแถวไหนเป็นงานเดียวกัน
      });
      row.getCell(4).font = { bold: true };
      if (jobLink(it.jobId)) row.getCell(2).font = { underline: true, color: { argb: LINK } };
      if (it.sheetRow && rowLink(it.tab, it.sheetRow)) row.getCell(9).font = { underline: true, color: { argb: LINK } };
    }
  });
  if (!points) ws.addRow(['', 'ไม่มีจุดที่ไม่ตรง — ข้อมูลของงานที่พบในชีตตรงกันทุกช่อง']);

  // ---- แผ่น 2: สรุป ----
  const sum = wb.addWorksheet('สรุป');
  sum.columns = [{ width: 38 }, { width: 16 }, { width: 60 }];
  sum.addRow(['สรุปผลการตรวจ ERP KOLA เทียบกับชีต Transport Request']).font = { bold: true, size: 14 };
  sum.addRow(['ตรวจเมื่อ', `${dmy(when.slice(0, 10))} ${when.slice(11)} น.`]);
  sum.addRow([]);
  const stat = (label: string, n: number, argb?: string) => {
    const row = sum.addRow([label, n]);
    if (argb && n) row.getCell(2).font = { bold: true, color: { argb } };
  };
  stat('งานทั้งหมดใน KOLA (ที่ยังไม่เก็บเข้าคลัง)', data.summary.total);
  stat('งานที่ตรงกันทุกช่อง', data.summary.match);
  stat('งานที่ข้อมูลไม่ตรง', data.summary.diff, RED);
  stat('จำนวนจุดที่ไม่ตรง', points, RED);
  stat('งานที่ไม่พบในชีต', data.summary.missing, RED);
  stat('แถวในชีตที่ไม่มีงานใน KOLA', data.orphans.length, RED);
  sum.addRow([]);
  sum.addRow(['ช่องที่ไม่ตรง', 'จำนวนงาน']).font = { bold: true };
  for (const [f, label] of AUDIT_FIELDS.filter(([f]) => data.fields[f]).sort((a, b) => data.fields[b[0]] - data.fields[a[0]])) sum.addRow([label, data.fields[f]]);
  sum.addRow([]);
  sum.addRow(['ชีตที่อ่าน', 'จำนวนแถว', 'ปัญหาการอ่าน']).font = { bold: true };
  for (const t of data.tabs) {
    const row = sum.addRow([link(shortSource(t.source), t.url), t.rows, t.error]);
    if (t.url) row.getCell(1).font = { underline: true, color: { argb: LINK } };
    if (t.error) row.getCell(3).font = { bold: true, color: { argb: RED } };
  }
  sum.addRow([]);
  sum.addRow(['ไม่เทียบวันลาก (TRANSPORT) และเลขใบขน · ช่องว่าง / ตัวพิมพ์เล็ก-ใหญ่ / ลูกน้ำในน้ำหนัก ไม่นับว่าต่าง']).font = { color: { argb: GREY } };

  // ---- แผ่น 3: งานที่ไม่พบในชีต ----
  const miss = wb.addWorksheet('ไม่พบในชีต');
  miss.columns = [{ width: 7 }, { width: 18 }, { width: 34 }, { width: 14, style: { numFmt: 'dd/mm/yyyy' } }, { width: 56 }];
  miss.addRow(['#', 'เลขงาน', 'เลข BL', 'ETA (KOLA)', 'หมายเหตุ']);
  headerRow(miss, 1, { 2: KOLA_HEAD, 3: KOLA_HEAD, 4: KOLA_HEAD });
  data.items.filter((it) => it.status === 'missing').forEach((it, i) => {
    const row = miss.addRow([i + 1, link(it.jobNo, jobLink(it.jobId)), it.bl, excelDay(it.eta),
      it.bl ? 'ไม่มีแถวไหนในชีตทั้ง 2 ไฟล์ที่ใช้เลข BL นี้' : 'งานนี้ยังไม่มีเลข BL ใน KOLA']);
    if (jobLink(it.jobId)) row.getCell(2).font = { underline: true, color: { argb: LINK } };
  });

  // ---- แผ่น 4: แถวในชีตที่ไม่มีงานใน KOLA ----
  const orph = wb.addWorksheet('ชีตมี - KOLA ไม่มีงาน');
  orph.columns = [{ width: 7 }, { width: 10 }, { width: 12 }, { width: 14, style: { numFmt: 'dd/mm/yyyy' } }, { width: 34 }, { width: 40 }, { width: 8 }, { width: 50 }];
  orph.addRow(['#', 'ไฟล์ชีต', 'แถวในชีต', 'ETA', 'BILL OF LADING', 'SHIPPER', 'CON', 'CONTAINER NO.']);
  headerRow(orph, 1, { 2: SHEET_HEAD, 3: SHEET_HEAD, 4: SHEET_HEAD, 5: SHEET_HEAD, 6: SHEET_HEAD, 7: SHEET_HEAD, 8: SHEET_HEAD });
  data.orphans.forEach((r, i) => {
    const row = orph.addRow([i + 1, shortSource(r.tab), link(`แถว ${r.rowNo}`, rowLink(r.tab, r.rowNo)), excelDay(r.eta), r.bl, r.shipper ?? '', r.quantity || null, r.containers.join(', ')]);
    if (rowLink(r.tab, r.rowNo)) row.getCell(3).font = { underline: true, color: { argb: LINK } };
  });

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** ชื่อไฟล์บอกวันเวลาที่ตรวจ (เวลาไทย) — ส่งออกหลายรอบจะได้ไม่สับสน */
export function sheetAuditFileName(checkedAt: string): string {
  return `ตรวจข้อมูลกับชีต_${bangkok(checkedAt).replace(' ', '_').replace(':', '')}.xlsx`;
}
