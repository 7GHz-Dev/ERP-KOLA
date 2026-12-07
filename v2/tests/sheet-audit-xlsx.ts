import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { auditJobs, auditSheetRows, type AuditDiff, type AuditJob } from '../src/lib/sheet-audit/rules';
import { diffParts, explainDiff } from '../src/lib/sheet-audit/explain';
import { sheetAuditFileName, sheetAuditXlsx } from '../src/lib/sheet-audit/xlsx';
import type { SheetAuditData } from '../src/lib/sheet-audit/load';

/**
 * เมนู ตรวจข้อมูลกับชีต — ไฟล์ Excel ที่ส่งออก + คำอธิบายจุดที่ไม่ตรง
 *
 * สิ่งที่ต้องรับประกัน: 1 แถว = 1 จุดที่ไม่ตรง · ค่า KOLA กับค่าชีตอยู่คนละคอลัมน์เคียงกัน · ส่วนที่ต่างถูกเน้น (ตัวหนาสีแดง)
 * ช่องที่ว่างขึ้น "(ว่าง)" ไม่ปล่อยเป็นช่องเปล่า · งานที่ตรงกันไม่อยู่ในแผ่นจุดที่ไม่ตรง
 * ข้อมูลในไฟล์นี้สมมติทั้งหมด
 */

const diff = (field: string, kola: string, sheet: string, detail?: string): AuditDiff => ({ field, kola, sheet, ...(detail ? { detail } : {}) });
const marks = (d: AuditDiff, side: 'kola' | 'sheet') => diffParts(d, side).filter((p) => p.mark).map((p) => p.text);

// ---- ส่วนที่เน้น ----
let d = diff('vessel', 'SHIP ALPHA V.6O6S', 'SHIP ALPHA V.646S');
assert.deepEqual(marks(d, 'kola'), ['O']);
assert.deepEqual(marks(d, 'sheet'), ['4']);
assert.equal(diffParts(d, 'kola').map((p) => p.text).join(''), 'SHIP ALPHA V.6O6S');
assert.equal(explainDiff(d), 'ต่างกันตรง KOLA “O” · ชีต “4”');
// เลขตู้: เน้นทั้งเลขของตู้ที่อีกฝั่งไม่มี (ไม่ใช่ช่วงกลางของข้อความ)
d = diff('containers', 'AAAU1000001, CCCU3000003', 'AAAU1000001, AAAU1000002', 'KOLA ไม่มี AAAU1000002 · ชีตไม่มี CCCU3000003');
assert.deepEqual(marks(d, 'kola'), ['CCCU3000003']);
assert.deepEqual(marks(d, 'sheet'), ['AAAU1000002']);
assert.equal(explainDiff(d), 'KOLA ไม่มี AAAU1000002 · ชีตไม่มี CCCU3000003');
// ฝั่งหนึ่งว่าง
d = diff('shipper', '', 'ALPHA MOTORS');
assert.deepEqual(diffParts(d, 'kola'), []);
assert.deepEqual(marks(d, 'sheet'), []);
assert.equal(explainDiff(d), 'KOLA ยังว่าง — ชีตมีค่าแล้ว');
assert.equal(explainDiff(diff('port', 'B4', '')), 'ชีตว่าง — KOLA มีค่าแล้ว');
// วันที่ / ตัวเลข / คนละค่า
assert.equal(explainDiff(diff('eta', '2026-12-05', '2026-12-08')), 'KOLA เร็วกว่าชีต 3 วัน');
assert.equal(explainDiff(diff('eta', '2026-12-09', '2026-12-08')), 'KOLA ช้ากว่าชีต 1 วัน');
assert.equal(explainDiff(diff('weight', '9,000', '11,180')), 'KOLA น้อยกว่าชีต 2,180 กก.');
assert.equal(explainDiff(diff('quantity', '3', '2')), 'KOLA มากกว่าชีต 1 ตู้');
assert.equal(explainDiff(diff('shipper', 'OTHER', 'ALPHA MOTORS CO.,LTD')), 'คนละค่า');
assert.equal(explainDiff(diff('vessel', 'SHIP ALPHA V.646S', 'SHIP ALPHA V.646')), 'KOLA มี “S” เกินมา');
assert.deepEqual(diffParts(diff('eta', '2026-12-05', '2026-12-08'), 'kola').map((p) => p.text).join(''), '05/12/2026');

// ---- ไฟล์ Excel ----
const MSFZ = [
  ',CUSTOMER,ETA,ประเภท,INV.,SUR,TRANSPORT,AT-MAESOT,OPEN,SHIPPER,CON,BILL OF LADING,CONTAINER NO.,UNIT,WEIGHT,SHIPLINE,VESSEL ,PORT,REF,REMARK,CONSIGNEE,NOTIFY',
  '1,CUST A,6/12/2026,MSFZ - รถยนต์เก่า,Y,SWB,8/12/2026,,,"ALPHA MOTORS CO.,LTD",2,TESTBL0001,"AAAU1000001,AAAU1000002",8,"11,180",LINE A,SHIP ALPHA V.646S,A0,1,x,MSFZ,KOLA',
  '2,CUST E,4/4/2026,MSFZ - รถยนต์เก่า,Y,S,-,,,EPSILON LTD,1,ORPHANBL001,EEEU5000001,4,"1,000",LINE E,SHIP EPSILON V.2,C3,5,x,MSFZ,KOLA',
].join('\n');
const job = (over: Partial<AuditJob> = {}): AuditJob => ({
  id: 'JOB-1', jobNo: 'KOLA-2026-0001', bls: ['TESTBL0001'], eta: '2026-12-06', kind: 'MSFZ - รถยนต์เก่า', customer: 'CUST A', shipper: 'ALPHA MOTORS CO.,LTD',
  containers: ['AAAU1000001', 'AAAU1000002'], unit: 8, weight: 11180, shipline: 'LINE A', vessel: 'SHIP ALPHA V.646S', port: 'A0', notify: 'KOLA', archived: false, ...over,
});
const LINK = 'https://sheet.example/edit#gid=1';
const res = auditJobs([
  job(),
  job({ id: 'JOB-2', jobNo: 'KOLA-2026-0002', vessel: 'SHIP ALPHA V.6O6S', shipper: '', containers: ['AAAU1000001'] }),
  job({ id: 'JOB-3', jobNo: 'KOLA-2026-0003', bls: ['NOTINSHEET01'] }),
], auditSheetRows(MSFZ, 'MAESOT FREEZONE'));
const data: SheetAuditData = {
  ...res, checkedAt: '2026-12-07T04:30:00.000Z',
  tabs: [{ source: 'MAESOT FREEZONE', gid: '1', rows: 2, error: '', url: LINK }],
  links: { 'MAESOT FREEZONE': LINK },
};

assert.equal(sheetAuditFileName(data.checkedAt), 'ตรวจข้อมูลกับชีต_2026-12-07_1130.xlsx');   // เวลาไทย

async function main() {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await sheetAuditXlsx(data, 'https://erp.example') as unknown as ArrayBuffer);
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['จุดที่ไม่ตรง', 'สรุป', 'ไม่พบในชีต', 'ชีตมี - KOLA ไม่มีงาน']);

  const ws = wb.getWorksheet('จุดที่ไม่ตรง')!;
  const plain = (v: ExcelJS.CellValue): string => (v && typeof v === 'object' && 'richText' in v ? v.richText.map((p) => p.text).join('')
    : v && typeof v === 'object' && 'text' in v ? String(v.text) : String(v ?? ''));
  const bold = (v: ExcelJS.CellValue): string => (v && typeof v === 'object' && 'richText' in v ? v.richText.filter((p) => p.font?.bold).map((p) => p.text).join('|') : '');
  assert.match(plain(ws.getCell('A2').value), /ตรวจเมื่อ 07\/12\/2026 11:30 น\. · งานทั้งหมด 3 · ไม่ตรง 1 งาน \(4 จุด\) · ไม่พบในชีต 1 · ตรงกันทุกช่อง 1/);
  assert.deepEqual((ws.getRow(4).values as unknown[]).slice(1), ['งานที่', 'เลขงาน', 'เลข BL', 'ช่องที่ไม่ตรง', 'ERP KOLA', 'ชีต Transport Request', 'ต่างกันอย่างไร', 'ไฟล์ชีต', 'แถวในชีต']);

  // งานที่ไม่ตรง 1 งาน = 4 แถว (เลขตู้ · จำนวนตู้ · VESSEL · SHIPPER) งานที่ตรงกัน / ไม่พบในชีต ไม่อยู่ในแผ่นนี้
  const rows = [5, 6, 7, 8].map((n) => ws.getRow(n));
  assert.equal(ws.rowCount, 8);
  assert.deepEqual(rows.map((r) => plain(r.getCell(4).value)), ['เลขตู้', 'จำนวนตู้ (CON)', 'VESSEL', 'SHIPPER']);
  for (const r of rows) {
    assert.equal(r.getCell(1).value, 1);
    assert.deepEqual(r.getCell(2).value, { text: 'KOLA-2026-0002', hyperlink: 'https://erp.example/job/JOB-2' });
    assert.equal(r.getCell(3).value, 'TESTBL0001');
    assert.equal(r.getCell(8).value, 'MSFZ');
    assert.deepEqual(r.getCell(9).value, { text: 'แถว 2', hyperlink: `${LINK}&range=A2` });
    // ช่องค่าของทั้งสองระบบมีพื้นสีเน้น
    for (const c of [5, 6]) assert.equal((r.getCell(c).fill as ExcelJS.FillPattern).fgColor?.argb, 'FFFFF2CC');
  }
  // เลขตู้: KOLA ไม่มีตู้ที่ 2 — เน้นเลขตู้นั้นในฝั่งชีต
  assert.equal(plain(rows[0].getCell(5).value), 'AAAU1000001');
  assert.equal(plain(rows[0].getCell(6).value), 'AAAU1000001, AAAU1000002');
  assert.equal(bold(rows[0].getCell(6).value), 'AAAU1000002');
  assert.equal(rows[0].getCell(7).value, 'KOLA ไม่มี AAAU1000002');
  // VESSEL: O กับ 4 — เน้นเฉพาะตัวที่ต่าง
  assert.equal(plain(rows[2].getCell(5).value), 'SHIP ALPHA V.6O6S');
  assert.equal(bold(rows[2].getCell(5).value), 'O');
  assert.equal(bold(rows[2].getCell(6).value), '4');
  // SHIPPER ว่างใน KOLA — ไม่ปล่อยช่องเปล่า
  assert.equal(plain(rows[3].getCell(5).value), '(ว่าง)');
  assert.equal(rows[3].getCell(6).value, 'ALPHA MOTORS CO.,LTD');
  assert.equal(rows[3].getCell(7).value, 'KOLA ยังว่าง — ชีตมีค่าแล้ว');

  const miss = wb.getWorksheet('ไม่พบในชีต')!;
  assert.equal(miss.rowCount, 2);
  assert.equal(plain(miss.getCell('B2').value), 'KOLA-2026-0003');
  assert.equal(miss.getCell('C2').value, 'NOTINSHEET01');
  assert.equal((miss.getCell('D2').value as Date).toISOString().slice(0, 10), '2026-12-06');

  const orph = wb.getWorksheet('ชีตมี - KOLA ไม่มีงาน')!;
  assert.equal(orph.rowCount, 2);
  assert.equal(orph.getCell('E2').value, 'ORPHANBL001');
  assert.deepEqual(orph.getCell('C2').value, { text: 'แถว 3', hyperlink: `${LINK}&range=A3` });

  const sum = wb.getWorksheet('สรุป')!;
  const stats = new Map<string, unknown>();
  sum.eachRow((r) => stats.set(String(r.getCell(1).value), r.getCell(2).value));
  assert.equal(stats.get('งานที่ข้อมูลไม่ตรง'), 1);
  assert.equal(stats.get('จำนวนจุดที่ไม่ตรง'), 4);
  assert.equal(stats.get('งานที่ไม่พบในชีต'), 1);
  assert.equal(stats.get('แถวในชีตที่ไม่มีงานใน KOLA'), 1);
  assert.equal(stats.get('VESSEL'), 1);

  // ไม่มีจุดที่ไม่ตรงเลย = ไฟล์ยังเปิดได้ และบอกว่าไม่มี
  const clean = new ExcelJS.Workbook();
  await clean.xlsx.load(await sheetAuditXlsx({ ...data, ...auditJobs([job()], auditSheetRows(MSFZ, 'MAESOT FREEZONE')) }) as unknown as ArrayBuffer);
  assert.match(String(clean.getWorksheet('จุดที่ไม่ตรง')!.getCell('B5').value), /ไม่มีจุดที่ไม่ตรง/);

  console.log('sheet-audit-xlsx: ok');
}

main().catch((e) => { console.error(e); process.exit(1); });
