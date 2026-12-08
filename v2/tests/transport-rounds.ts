import assert from 'node:assert/strict';
import type { TrPreviewRow, TrRow } from '../src/lib/transport-request/parse';
import { concerns, destText, rowFinder, SHIPME_FIELDS, shipmeOps, TTN_FIELDS, ttnOps, ttnRoundRow, withReason } from '../src/lib/transport-request/rounds';
import { planChanges, type Change, type SentRow } from '../src/lib/transport-request/sent';

/**
 * รอบการส่งแพลนลากตู้ — รายการที่ไปรอที่ ERP SHIPME / ERP TTN จนปลายทางกดรับทราบ (rounds.ts)
 * แต่ละปลายทางได้เฉพาะรายการที่เกี่ยวกับตัวเอง · BL ที่ยังไม่มีเลขตู้ไม่ไป TTN
 */

const row = (over: Partial<TrRow> = {}): TrPreviewRow => ({
  line: 1, eta: '2026-11-29', kind: '', transportDate: '2026-12-08', customer: 'AE TRADING', quantity: 2,
  bl: 'AMP0000001', containers: ['CMAU5662684', 'CMAU6409264'], vessel: 'CNC', vesselName: 'CNC SATURN', port: 'C3',
  source: 'MAESOT FREEZONE', sheetCustomer: 'MR. A', weightKg: 25400,
  jobId: 'J1', jobNo: 'KOLA-1', doComplete: false, warnings: [], error: '', ...over,
});
const sent = (over: Partial<SentRow> = {}): SentRow => ({
  blKey: 'AMP0000001', bl: 'AMP0000001', source: 'MAESOT FREEZONE', transportDate: '2026-12-08', eta: '2026-11-29',
  customer: 'AE TRADING', containers: ['CMAU5662684', 'CMAU6409264'], quantity: 2, vessel: 'CNC', vesselName: 'CNC SATURN',
  port: 'C3', jobId: 'J1', sheetCustomer: 'MR. A', weightKg: '25400', sentAt: '2026-12-07T07:05:00.000Z', sentBy: 'MAY', ...over,
});
const boxRows = (r: TrPreviewRow) => r.containers.map((c) => ({ source_ref: `KTEST-${c}`, container_no: c, bl_no: r.bl, plan_date: r.transportDate, test: true }));

// ---- 1 รอบ: เพิ่ม · แก้ (เฉพาะ WEIGHT) · ย้ายวัน · ลด ----
const sentMap = new Map<string, SentRow>([
  ['AMP0000002', sent({ blKey: 'AMP0000002', bl: 'AMP0000002' })],
  ['AMP0000003', sent({ blKey: 'AMP0000003', bl: 'AMP0000003' })],
  ['AMP0000005', sent({ blKey: 'AMP0000005', bl: 'AMP0000005' })],
]);
const merged = [
  row({ line: 1, bl: 'AMP0000001' }),                                  // เพิ่ม
  row({ line: 2, bl: 'AMP0000002', weightKg: 26000 }),                 // แก้ — เฉพาะช่องของ TTN
  row({ line: 3, bl: 'AMP0000003', transportDate: '2026-12-09' }),     // ย้ายวัน
  row({ line: 4, bl: 'AMP0000004', containers: [], quantity: 3 }),     // เพิ่ม — ยังไม่มีเลขตู้
];
const planned = planChanges(merged, sentMap, ['AMP0000005']);
assert.deepEqual(planned.changes.map((c) => `${c.action}:${c.bl}`), ['add:AMP0000001', 'edit:AMP0000002', 'move:AMP0000003', 'add:AMP0000004', 'remove:AMP0000005']);
const rowOf = rowFinder(merged);

const sOps = shipmeOps(planned.changes, rowOf);
assert.deepEqual(sOps.map((o) => `${o.action}:${o.bl}`), ['add:AMP0000001', 'move:AMP0000003', 'add:AMP0000004', 'remove:AMP0000005'],
  'แก้เฉพาะ WEIGHT ไม่ไป SHIPME (SHIPME ไม่ใช้ช่องนี้)');
assert.deepEqual(sOps[0].row, { transportDate: '2026-12-08', eta: '2026-11-29', customer: 'AE TRADING', quantity: 2, bl: 'AMP0000001',
  containers: 'CMAU5662684,CMAU6409264', vessel: 'CNC', vesselName: 'CNC SATURN', port: 'C3' }, 'แถวแบบเดียวกับ kolaTransportPush');
assert.equal(sOps[1].fromDate, '2026-12-08');
assert.equal(sOps[1].row?.transportDate, '2026-12-09', 'ย้ายวัน = บอกวันเดิม + แถวที่วันใหม่');
assert.equal(sOps[3].row, undefined, 'ลด ไม่มีแถว');
assert.equal(sOps[3].transportDate, '2026-12-08', 'ลด บอกวันลากเดิมของ BL');

const t = ttnOps(planned.changes, (c) => { const r = rowOf(c); return r ? boxRows(r) : []; }, true);
assert.deepEqual(t.ops.map((o) => `${o.action}:${o.bl}:${o.rows.length}`), ['add:AMP0000001:2', 'edit:AMP0000002:2', 'move:AMP0000003:2', 'remove:AMP0000005:0']);
assert.deepEqual(t.skipped, ['AMP0000004'], 'ยังไม่มีเลขตู้ = ยังไม่ส่ง TTN (TTN รับตู้ละแถว)');
assert.ok(t.ops.every((o) => o.test === true), 'งานที่ TTN เป็นงานทดสอบ');
assert.deepEqual(t.ops[1].fields, { weightKg: ['25400', '26000'] });

// ---- ช่องที่แต่ละปลายทางใช้ ----
const edit = (fields: Change['fields']): Change => ({ action: 'edit', blKey: 'X', bl: 'X', source: 'TRANSIT', transportDate: '2026-12-08', fromDate: '', fields, boxes: 1 });
assert.equal(concerns(edit({ source: ['MAESOT FREEZONE', 'TRANSIT'] }), SHIPME_FIELDS), true);
assert.equal(concerns(edit({ source: ['MAESOT FREEZONE', 'TRANSIT'] }), TTN_FIELDS), false, 'ไฟล์งาน SHIPME ไม่เกี่ยวกับ TTN');
assert.equal(concerns(edit({ quantity: ['2', '3'] }), TTN_FIELDS), false, 'จำนวนตู้ (ยังไม่มีเลขตู้) ไม่เกี่ยวกับ TTN');
assert.equal(concerns(edit({ sheetCustomer: ['A', 'B'] }), SHIPME_FIELDS), false);
assert.equal(concerns({ ...edit({}), action: 'remove' }, TTN_FIELDS), true, 'เพิ่ม / ย้าย / ลด ไปทุกปลายทาง');

// ---- งาน KOLA แก้เลข BL หลังส่ง (sync.ts) = รายการแก้ที่บอกเลข BL เดิม ----
{
  const renamed: Change = {
    ...edit({ bl: ['AMP0000001', 'AMP0000001A1'] }), blKey: 'AMP0000001A1', bl: 'AMP0000001A1', prevBlKey: 'AMP0000001', prevBl: 'AMP0000001',
  };
  const r = row({ bl: 'AMP0000001A1' });
  const find = rowFinder([r]);
  assert.equal(shipmeOps([renamed], find)[0].prevBl, 'AMP0000001', 'SHIPME เปลี่ยนเลข BL ของแถวเดิมตอนรับทราบ');
  assert.equal(shipmeOps([renamed], find)[0].row?.bl, 'AMP0000001A1');
  const tt = ttnOps([renamed], () => boxRows(r), true).ops[0];
  assert.equal(tt.prevBl, 'AMP0000001');
  assert.equal(tt.rows[0].bl_no, 'AMP0000001A1');
  const spaced: Change = { ...renamed, prevBl: 'AMP0000001 A1' };
  assert.equal(shipmeOps([spaced], find)[0].prevBl, undefined, 'ต่างแค่เว้นวรรค = ไม่ใช่การเปลี่ยนเลข BL');
}

// ---- BL เดียวกัน 2 วันลากในรอบเดียว (แบ่งลาก) — แต่ละรายการได้แถวของวันนั้น ----
{
  const split = [row({ line: 1, bl: 'AMP0000009', transportDate: '2026-12-08', quantity: 1 }), row({ line: 2, bl: 'AMP0000009', transportDate: '2026-12-09', quantity: 3 })];
  const ops = shipmeOps(planChanges(split, new Map(), []).changes, rowFinder(split));
  assert.deepEqual(ops.map((o) => `${o.row?.transportDate}:${o.row?.quantity}`), ['2026-12-08:1', '2026-12-09:3']);
}

// ---- ป้ายสถานะ ----
const st = (state: 'none' | 'queued' | 'failed' | 'pending' | 'acked') => destText({ state, detail: '', ackedAt: null, ackedBy: '' });
assert.deepEqual([st('none'), st('queued'), st('failed'), st('pending'), st('acked')], ['—', 'รอส่ง', 'ส่งไม่ถึง', 'รอรับทราบ', 'รับทราบแล้ว']);

// ---- ปลายทาง (ท่าส่งออก) เปลี่ยน = เรื่องของ TTN เท่านั้น ----
{
  const destOnly: Change = {
    action: 'edit', blKey: 'AMP0000001', bl: 'AMP0000001', source: 'TRANSIT', transportDate: '2026-12-08', fromDate: '',
    fields: { destination: ['แม่สาย', 'แม่สอด'] }, boxes: 2,
  };
  assert.equal(concerns(destOnly, TTN_FIELDS), true);
  assert.equal(concerns(destOnly, SHIPME_FIELDS), false);
}

// ---- แถว TTN ของรอบการส่ง: ไม่ส่งสถานะ DO · ปลายทางจากชีต (ท่าส่งออก) ใส่เมื่อแถวยังไม่มี ----
assert.deepEqual(ttnRoundRow({ container_no: 'A', do_status: 'x', destination: null }, 'ท่า 18 แม่สอด'), { container_no: 'A', destination: 'ท่า 18 แม่สอด' });
assert.deepEqual(ttnRoundRow({ container_no: 'A', destination: 'MSFZ' }, 'ท่า 18 แม่สอด'), { container_no: 'A', destination: 'MSFZ' }, 'MSFZ ชนะเสมอ');
assert.deepEqual(ttnRoundRow({ container_no: 'A', destination: null }, undefined), { container_no: 'A', destination: null });
assert.deepEqual(ttnRoundRow({ container_no: 'A' }, '  '), { container_no: 'A', destination: null });

// ---- เหตุผลขอยกเลิกติดไปกับรายการ "ลด" เท่านั้น (ปลายทางแสดงให้คนกดรับทราบเห็น) ----
{
  const mk = (action: Change['action']): Change => ({ action, blKey: 'AMP0000001', bl: 'AMP0000001', source: 'TRANSIT', transportDate: '2026-12-08', fromDate: '', fields: {}, boxes: 2 });
  const ops = shipmeOps([mk('remove'), mk('add')], () => row({ line: 1, bl: 'AMP0000001' }));
  assert.deepEqual(withReason(ops, ' ลูกค้าเลื่อน ').map((o) => o.reason), ['ลูกค้าเลื่อน', undefined]);
  assert.deepEqual(withReason(ops, '  ').map((o) => 'reason' in o), [false, false], 'ไม่มีเหตุผล = ไม่ใส่ช่อง');
  assert.equal(withReason(ops, 'ก'.repeat(300))[0].reason?.length, 200);
}

console.log('transport-rounds: PASS');
