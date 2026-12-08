import assert from 'node:assert/strict';
import type { TrPreviewRow, TrRow } from '../src/lib/transport-request/parse';
import {
  changeLineText, compareRow, duplicateBlDates, fieldText, goneRows, markDuplicates, planChanges, sentDrift, sheetCustomerText, weightText,
  type SentRow,
} from '../src/lib/transport-request/sent';

/**
 * สถานะ "ส่งแล้ว" + แก้ไขหลังส่ง — เทียบแถวในหน้ากับสำเนาแพลนที่ KOLA ส่งไปล่าสุด
 * ตัวตนของงาน = BL · BL เดิมต่างวัน = ย้ายวัน · ตู้สลับลำดับไม่ใช่การแก้
 */

const row = (over: Partial<TrRow> = {}): TrRow => ({
  line: 1, eta: '2026-11-29', kind: '', transportDate: '2026-12-02', customer: 'AE TRADING', quantity: 2,
  bl: 'AMP0571774', containers: ['CMAU5662684', 'CMAU6409264'], vessel: 'CNC', vesselName: 'CNC SATURN', port: 'C3',
  source: 'MAESOT FREEZONE', ...over,
});
const preview = (over: Partial<TrRow> = {}, error = ''): TrPreviewRow => ({
  ...row(over), jobId: 'J1', jobNo: 'KOLA-1', doComplete: false, warnings: [], error,
});
const sent = (over: Partial<SentRow> = {}): SentRow => ({
  blKey: 'AMP0571774', bl: 'AMP0571774', source: 'MAESOT FREEZONE', transportDate: '2026-12-02', eta: '2026-11-29',
  customer: 'AE TRADING', containers: ['CMAU5662684', 'CMAU6409264'], quantity: 2, vessel: 'CNC', vesselName: 'CNC SATURN',
  port: 'C3', jobId: 'J1', sentAt: '2026-12-02T07:05:00.000Z', sentBy: 'MAY', ...over,
});

// ---- เทียบแถวเดียว ----
assert.equal(compareRow(row(), undefined).kind, 'new');
assert.equal(compareRow(row({ containers: ['CMAU6409264', 'CMAU5662684'] }), sent()).kind, 'same', 'ตู้สลับลำดับ = เหมือนเดิม');
const edited = compareRow(row({ port: 'KERRY' }), sent());
assert.equal(edited.kind, 'edit');
assert.deepEqual(edited.kind === 'edit' && edited.fields.port, ['C3', 'KERRY']);
const boxes = compareRow(row({ containers: ['CMAU5662684', 'CMAU6409264', 'TCNU1111111'], quantity: 3 }), sent());
assert.equal(boxes.kind, 'edit');
assert.deepEqual(boxes.kind === 'edit' && boxes.fields.containers, ['CMAU5662684, CMAU6409264', 'CMAU5662684, CMAU6409264, TCNU1111111']);
assert.deepEqual(boxes.kind === 'edit' && boxes.fields.quantity, ['2', '3']);
const moved = compareRow(row({ transportDate: '2026-12-03' }), sent());
assert.equal(moved.kind, 'move');
assert.deepEqual(moved.kind === 'move' && moved.fields.transportDate, ['2026-12-02', '2026-12-03']);

// ---- ปลายทาง (ท่าส่งออก): เทียบเฉพาะเมื่อรู้ค่าทั้งสองฝั่ง — กติกาเดียวกับ CUSTOMER / WEIGHT ----
const destEdit = compareRow(row({ destination: 'ท่า 18 แม่สอด' }), sent({ destination: 'แม่สาย' }));
assert.equal(destEdit.kind, 'edit');
assert.deepEqual(destEdit.kind === 'edit' && destEdit.fields.destination, ['แม่สาย', 'ท่า 18 แม่สอด']);
assert.equal(compareRow(row(), sent({ destination: 'แม่สาย' })).kind, 'same', 'แถวจากรูป: ไม่รู้ปลายทาง ไม่ใช่การแก้');
assert.equal(compareRow(row({ destination: 'แม่สาย' }), sent({ destination: null })).kind, 'same', 'สำเนาเก่ายังไม่เคยจำปลายทาง');

// ---- BL เดียวกันหลายวันในรอบเดียว ----
assert.ok(duplicateBlDates([row(), row({ line: 2, transportDate: '2026-12-03' })]).has('AMP0571774'));
assert.equal(duplicateBlDates([row(), row({ line: 2 })]).size, 0, 'วันเดียวกันซ้ำไม่นับ');

// ---- ไม่อยู่ในชีตแล้ว ----
assert.deepEqual(goneRows('2026-12-02', ['MAESOT FREEZONE'], [], [sent({ source: 'TRANSIT' })], []), [], 'แท็บที่อ่านไม่ได้ไม่ขึ้น');
const movedInSheet = goneRows('2026-12-02', ['MAESOT FREEZONE'], [], [sent()], [row({ transportDate: '2026-12-03' })]);
assert.equal(movedInSheet.length, 1);
assert.equal(movedInSheet[0].movedTo?.transportDate, '2026-12-03', 'ชีตเลื่อนไปวันอื่น = เสนอย้ายวัน');
const removed = goneRows('2026-12-02', ['MAESOT FREEZONE'], [], [sent()], []);
assert.equal(removed[0].movedTo, null);
assert.deepEqual(goneRows('2026-12-02', ['MAESOT FREEZONE'], [row()], [sent()], [row()]), [], 'ยังอยู่ในหน้า = ไม่ขึ้น');

// ---- วางแผนเรียก SHIPME ----
const sentMap = new Map<string, SentRow>([
  ['AMP0000002', sent({ blKey: 'AMP0000002', bl: 'AMP0000002' })],
  ['AMP0000003', sent({ blKey: 'AMP0000003', bl: 'AMP0000003' })],
  ['AMP0000004', sent({ blKey: 'AMP0000004', bl: 'AMP0000004' })],
  ['AMP0000005', sent({ blKey: 'AMP0000005', bl: 'AMP0000005' })],
]);
const merged = [
  preview({ line: 1, bl: 'AMP0000001' }),                                   // ใหม่
  preview({ line: 2, bl: 'AMP0000002', port: 'KERRY' }),                    // แก้
  preview({ line: 3, bl: 'AMP0000003', transportDate: '2026-12-03' }),      // ย้ายวัน
  preview({ line: 4, bl: 'AMP0000004' }),                                   // เหมือนเดิม
  preview({ line: 6, bl: 'AMP0000006' }, 'ไม่มีวันที่ TRANSPORT'),          // ผิดพลาด ไม่ส่ง
];
const planned = planChanges(merged, sentMap, ['AMP0000005', 'NOPE']);
assert.equal(planned.moves.length, 1);
assert.deepEqual(planned.moves[0], { bl: 'AMP0000003', fromDate: '2026-12-02', toDate: '2026-12-03' });
assert.deepEqual(planned.removes, [{ bl: 'AMP0000005', transportDate: '2026-12-02', blKey: 'AMP0000005' }]);
assert.deepEqual(planned.push.map((r) => r.bl), ['AMP0000001', 'AMP0000002', 'AMP0000003']);
assert.deepEqual(planned.changes.map((c) => c.action), ['add', 'edit', 'move', 'remove']);
const dup = planChanges([preview({ bl: 'AMP0000003' }), preview({ line: 2, bl: 'AMP0000003', transportDate: '2026-12-03' })], sentMap, []);
assert.equal(dup.moves.length, 0, 'BL หลายวันในรอบเดียว — ไม่ย้ายวันเอง');

// ---- BL + วันเดียวกันซ้ำในรอบเดียว = แถวหลังเป็นข้อผิดพลาด ----
{
  const marked = markDuplicates([preview({ line: 1 }), preview({ line: 2 }), preview({ line: 3, transportDate: '2026-12-03' }), preview({ line: 4, bl: '' }, 'ไม่มีเลข BL')]);
  assert.deepEqual(marked.map((r) => r.error), ['', 'BL ซ้ำในรอบนี้ (วันเดียวกัน)', '', 'ไม่มีเลข BL'], 'ต่างวัน (แบ่งลาก) ไม่นับซ้ำ · ข้อผิดพลาดเดิมคงไว้');
}

// ---- CUSTOMER / WEIGHT ของชีต (ไป ERP TTN) ----
{
  assert.equal(sheetCustomerText(undefined), undefined);
  assert.equal(sheetCustomerText('  AE   TRADING '), 'AE TRADING');
  assert.equal(weightText(undefined), undefined, 'ที่มาไม่มีคอลัมน์ = ไม่รู้ค่า');
  assert.equal(weightText(null), '', 'มีคอลัมน์แต่ว่าง = รู้ว่าว่าง');
  assert.equal(weightText('25,400'), '25400');
  const known = sent({ sheetCustomer: 'MR. A', weightKg: '25400' });
  assert.equal(compareRow(row({ sheetCustomer: 'MR. A', weightKg: 25400 }), known).kind, 'same');
  assert.equal(compareRow(row(), known).kind, 'same', 'แถวจากรูป / ข้อความที่ไม่มีคอลัมน์ = ไม่ใช่การแก้');
  assert.equal(compareRow(row({ sheetCustomer: 'MR. A', weightKg: 25400 }), sent()).kind, 'same', 'สำเนาเก่าที่ยังไม่เคยจำค่า = ไม่ใช่การแก้');
  const kg = compareRow(row({ sheetCustomer: 'MR. B', weightKg: 26000 }), known);
  assert.equal(kg.kind, 'edit');
  assert.deepEqual(kg.kind === 'edit' && kg.fields, { sheetCustomer: ['MR. A', 'MR. B'], weightKg: ['25400', '26000'] });
  assert.equal(fieldText('weightKg', ['25400', '26000']), 'WEIGHT 25,400 → 26,000');
  const filled = compareRow(row({ sheetCustomer: '', weightKg: 25400 }), sent({ sheetCustomer: '', weightKg: '' }));
  assert.deepEqual(filled.kind === 'edit' && filled.fields, { weightKg: ['', '25400'] }, 'เติมน้ำหนักภายหลัง = แก้');
}

// ---- ข้อความ LINE ----
const LINK = 'https://erp-kola.vercel.app/tr/TRB-ABC';
const text = changeLineText(planned.changes, { at: new Date('2026-12-02T07:05:00Z'), by: 'MAY', link: LINK });
for (const want of [
  '🚚 แพลนลากตู้ KOLA — อัปเดต', 'ส่งโดย MAY · 2/12/2026 14:05',
  '🟢 งานใหม่ 1 BL (2 ตู้)', '1) AE TRADING — AMP0000001', '2 ตู้ · ท่า C3 · MSFZ',
  '✏️ แก้ไข 1 BL', 'ท่า C3 → KERRY',
  '📅 เลื่อนวันลาก 1 BL', 'จาก 2/12 → 3/12',
  '❌ ยกเลิก 1 BL', '1) AE TRADING — AMP0000005 (เดิมลาก 2/12)',
  `📋 ตารางสำหรับคัดลอกลงชีต:\n${LINK}`,
]) {
  assert.ok(text.includes(want), `ข้อความ LINE ต้องมี "${want}"\n${text}`);
}
assert.ok(!text.includes('วันลากตู้:'), 'หลายวันในชุดเดียว — บอกวันที่ในแต่ละรายการแทนหัวข้อ');
assert.ok(text.includes('2 ตู้ · ท่า C3 · MSFZ · ลาก 2/12'), `หลายวัน — แต่ละรายการบอกวันลาก\n${text}`);
const oneDay = changeLineText(planChanges([preview({ bl: 'AMP0000009' })], new Map(), []).changes, { at: new Date(), by: 'MAY' });
assert.ok(oneDay.includes('วันลากตู้: 2/12'), `วันเดียวทั้งชุด = บอกในหัวข้อ\n${oneDay}`);
assert.ok(!oneDay.includes('📋'), 'ไม่มีลิงก์ = ไม่มีบรรทัดตาราง');
const many = planChanges(Array.from({ length: 45 }, (_, i) => preview({ line: i + 1, bl: `AMP${String(i).padStart(7, '0')}` })), new Map(), []);
assert.ok(changeLineText(many.changes, { at: new Date(), by: 'MAY' }).includes('…และอีก 5 รายการ'));
assert.equal(changeLineText([], { at: new Date(), by: 'MAY' }), '', 'ไม่มีอะไรเปลี่ยน = ไม่ส่ง LINE');
const test = changeLineText(planned.changes, { at: new Date(), by: 'ADMIN', link: LINK, test: true });
assert.ok(test.startsWith('🧪 ทดสอบส่งข้อความ — ไม่ใช่แพลนจริง ไม่ต้องดำเนินการ\n🚚 แพลนลากตู้ KOLA — อัปเดต'), `ข้อความทดสอบมีหัวบอกชัด\n${test}`);
assert.ok(!text.includes('🧪'), 'ข้อความจริงไม่มีหัวทดสอบ');
const waitingText = changeLineText(planned.changes, { at: new Date(), by: 'MAY', link: LINK, waiting: ['ERP SHIPME', 'ERP TTN'] });
assert.ok(waitingText.includes('⏳ รอกด "รับทราบ" ที่ ERP SHIPME · ERP TTN เพื่อปรับแพลนตามนี้'), `บอกว่ารอปลายทางรับทราบ\n${waitingText}`);
assert.ok(!text.includes('⏳'), 'ไม่มีปลายทางรอรับทราบ = ไม่มีบรรทัดนี้');
const BOARD = 'https://erp-kola.vercel.app/tr/plan/abc';
const withBoard = changeLineText(planned.changes, { at: new Date(), by: 'MAY', link: LINK, board: BOARD });
assert.ok(withBoard.endsWith(`📋 แพลนรวมล่าสุด แยกรายวัน (กดรีเฟรชแล้วคัดลอก):\n${BOARD}\n📄 เฉพาะรายการชุดนี้:\n${LINK}`), `ลิงก์แพลนรวมก่อนลิงก์ชุดนี้\n${withBoard}`);
const oneBoard = changeLineText(planChanges([preview({ bl: 'AMP0000009' })], new Map(), []).changes, { at: new Date(), by: 'MAY', board: BOARD });
assert.ok(oneBoard.endsWith(`${BOARD}#d-2026-12-02`), `วันเดียว = ลิงก์ไปที่วันนั้น\n${oneBoard}`);

// ---------- KOLA เป็นหลัก: งานแก้ BL / ตู้หลังส่ง (sync.ts) ----------
{
  const s0 = { bl: 'KG1042026-75147-2(AMP0571960)', blKey: 'KG1042026751472AMP0571960', containers: ['TCNU3120746'], quantity: 1 };
  const d = sentDrift(s0, { blNo: 'KG1042026-75147-2(AMP0571960A1)', containers: ['TCNU3120746'] });
  assert.deepEqual(d, { bl: 'KG1042026-75147-2(AMP0571960A1)', containers: ['TCNU3120746'], quantity: 1,
    fields: { bl: ['KG1042026-75147-2(AMP0571960)', 'KG1042026-75147-2(AMP0571960A1)'] } }, 'แก้ BL = ส่งตาม');
  assert.equal(sentDrift(s0, { blNo: 'KG1042026-75147-2 (AMP0571960)', containers: ['tcnu3120746'] }), null, 'เว้นวรรค / ตัวเล็ก ไม่ใช่การแก้');
  assert.equal(sentDrift(s0, { blNo: '', containers: [] }), null, 'งานไม่มี BL / ตู้ = คงของเดิม');
  const box = sentDrift(s0, { blNo: s0.bl, containers: ['TCNU3120746', 'TGHU0000001'] });
  assert.deepEqual(box?.fields, { containers: ['TCNU3120746', 'TCNU3120746, TGHU0000001'], quantity: ['1', '2'] }, 'เพิ่มตู้ = จำนวนตู้ตาม');
  assert.equal(box?.bl, s0.bl);
  const q = sentDrift({ ...s0, quantity: 3 }, { blNo: s0.bl, containers: ['TCNU3120746'] });
  assert.equal(q, null, 'ตู้เหมือนเดิม จำนวนตู้จากชีตไม่ถูกแก้');
  const line = changeLineText([{ action: 'edit', blKey: 'X', bl: d!.bl, source: 'MAESOT FREEZONE', transportDate: '2026-12-05', fromDate: '',
    fields: d!.fields, boxes: 1, customer: 'GILANI', port: 'C3' }], { at: new Date(), by: 'FAH' });
  assert.ok(line.includes('เลข BL KG1042026-75147-2(AMP0571960) → KG1042026-75147-2(AMP0571960A1)'), line);
}

console.log('transport-sent: PASS');
