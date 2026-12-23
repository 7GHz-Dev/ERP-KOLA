import assert from 'node:assert/strict';
import { carryStates, type CarryRow } from '../src/lib/transport-request/carry';
import { hubValues, rowValues, type HubRow, type HubStatus, type PendingEdit } from '../src/lib/transport-request/hub';
import { hashDay, hubActionKeys, hubDayTabs, hubDays, hubMatch, outMatch, podShort, statusText, ttnShippingRows, type JobInfo } from '../src/lib/transport-request/hub-board';
import { HUB_HEADERS, hubAppendHtml, hubAppendRows, hubAppendTsv, hubCells, hubHtml, hubTsv, perBoxKg } from '../src/lib/transport-request/hub-copy';
import type { TrPreviewRow, TrRow } from '../src/lib/transport-request/parse';
import type { DestState, RoundStatus } from '../src/lib/transport-request/rounds';

/**
 * หน้ากลางแพลนลากตู้ — ข้อมูลรายวัน (hub-board.ts) + แถวคัดลอก รายชุด BL / รายตู้ (hub-copy.ts)
 * คอลัมน์ตามที่ผู้ใช้กำหนด 8 ธ.ค. 69: ชนิดงาน · PIC · ETA · SHIPPER · BL NO. · ชนิดสินค้า · จำนวนตู้ · เลขตู้ · น้ำหนักรวมตามเอกสาร
 *   (รายตู้ = เฉลี่ยตามจำนวนตู้) · SHIPLINE · Port · PORT OF DISCHARGE · ปลายทาง (งาน MSFZ = MSFZ เสมอ) · สถานะ DO , E-OFFICE
 */

const hub = (status: HubStatus, over: Partial<HubRow> = {}): HubRow => ({
  blKey: 'AMP1', bl: 'AMP1', source: 'MAESOT FREEZONE', transportDate: '2026-12-10', eta: '2026-12-08', customer: 'ABC CO.',
  containers: ['AAAU1000001', 'AAAU1000002', 'AAAU1000003'], quantity: 3, vessel: 'CNC', vesselName: 'CNC SATURN', port: 'A0', jobId: 'J1',
  sheetCustomer: 'AOM', weightKg: '40180', destination: null, sentAt: '2026-12-09T03:00:00.000Z', sentBy: 'NAMKANG',
  status, pending: null, missing: false, cancelReason: '', cancelBatchId: null, ...over,
});
const preview = (h: HubRow, over: Partial<TrRow>): TrPreviewRow => ({
  line: 1, eta: h.eta, kind: '', transportDate: h.transportDate, customer: h.customer, quantity: h.quantity, bl: h.bl, containers: h.containers,
  vessel: h.vessel, vesselName: h.vesselName, port: h.port, source: h.source, jobId: h.jobId, jobNo: null, doComplete: null, warnings: [], error: '', ...over,
});
const pend = (h: HubRow, over: Partial<TrRow>, fields: PendingEdit['fields']): HubRow =>
  ({ ...h, pending: { values: rowValues(preview(h, over), h), fields, at: '2026-12-09T05:00:00.000Z', by: 'MAY' } });
const dest = (state: DestState, ackedAt: string | null = null) => ({ state, detail: '', ackedAt, ackedBy: state === 'acked' ? 'สมชาย' : '' });
const round = (shipme: DestState, ttn: DestState, at: string | null = '2026-12-09T07:05:00.000Z'): RoundStatus =>
  ({ batchId: 'TRB-1', shipme: dest(shipme, shipme === 'acked' ? at : null), ttn: dest(ttn, ttn === 'acked' ? at : null) });

const jobs = new Map<string, JobInfo>([['J1', {
  product: 'รถยนต์เก่า', pod: 'LCH', grossWeight: 39000, doExchangedAt: '2026-12-05T02:00:00.000Z', doCompletedAt: '2026-12-06T02:00:00.000Z',
  eofficeSentAt: '2026-12-07T02:00:00.000Z',
}]]);

// ---- น้ำหนักรายตู้ = น้ำหนักรวมตามเอกสารเฉลี่ยตามจำนวนตู้ ----
assert.equal(perBoxKg(40180, 3), 13393);
assert.equal(perBoxKg(21000, 2), 10500);
assert.equal(perBoxKg(5550, 0), 5550);
assert.equal(perBoxKg(null, 2), null);

// ---- คอลัมน์ของแต่ละ BL ----
const msfz3 = hub('confirmed');
const transit2 = hub('waiting', {
  blKey: 'TRN2', bl: 'TRN2', source: 'TRANSIT', customer: 'ZED CO.', containers: ['BBBU2000001', 'BBBU2000002'], quantity: 2, jobId: null,
  sheetCustomer: null, weightKg: null, destination: 'ท่า 18 แม่สอด', sentAt: '2026-12-09T04:00:00.000Z', sentBy: 'MAY',
});
const days = hubDays([transit2, msfz3], jobs, new Map(), '2026-12-09');
assert.deepEqual(days.map((d) => [d.date, d.bls, d.boxes, d.lastBy]), [['2026-12-10', 2, 5, 'MAY']]);
const [a, b] = days[0].items;
assert.deepEqual([a.blKey, b.blKey], ['AMP1', 'TRN2'], 'เรียงตามชิปเปอร์แล้ว BL');
assert.deepEqual([a.kind, a.pic, a.product, a.pod, a.destination, a.doText, a.eoffice], ['MSFZ', 'AOM', 'รถยนต์เก่า', 'LCH', 'MSFZ', 'อนุมัติเรียบร้อย', true]);
assert.deepEqual([b.kind, b.product, b.pod, b.destination, b.status], ['TRANSIT', '', '', 'ท่า 18 แม่สอด', 'waiting']);
assert.deepEqual([a.weightKg, b.weightKg, a.shipline, a.shipper, a.quantity], [40180, null, 'CNC', 'ABC CO.', 3], 'น้ำหนักจากชีตก่อน');
assert.deepEqual([a.hot, b.hot], [false, true], 'แถวที่อัปเดตล่าสุดของวัน');
assert.deepEqual(days[0].counts, { waiting: 1, confirmed: 1, cancel_requested: 0 });

// ---- ไม่มีน้ำหนักในชีต → น้ำหนักรวมของงาน KOLA · DO: ส่งแลกแล้ว / ยัง ----
{
  const noKg = hubDays([hub('waiting', { weightKg: null })], new Map([['J1', { ...jobs.get('J1')!, doCompletedAt: null, eofficeSentAt: null }]]), new Map(), '2026-12-09')[0].items[0];
  assert.deepEqual([noKg.weightKg, noKg.doText, noKg.eoffice], [39000, 'รอสายเรืออนุมัติ', false]);
  const none = hubDays([hub('waiting', { weightKg: '' })], new Map([['J1', { ...jobs.get('J1')!, grossWeight: null, doExchangedAt: null, doCompletedAt: null }]]), new Map(), '2026-12-09')[0].items[0];
  assert.deepEqual([none.weightKg, none.doText], [null, '']);
}

// ---- ชิปปิ้ง / E-OFFICE จาก SHIPME · ช่องไม่พร้อม (เน้นสีเหลือง) ----
{
  // เชื่อม SHIPME ไม่ได้ = E-OFFICE ตามงาน KOLA ไม่มีชิปปิ้ง
  assert.deepEqual([a.doReady, a.eofficeReady, a.eofficeText, a.shipping], [true, true, '✓', '']);
  const info = new Map([['AMP1', { shipping: 'สมชาย', phone: '081-111-2222', eofficeAt: '2026-12-17T03:05:00.000Z', eofficeBy: 'MAY' }]]);
  const withFile = hubDays([hub('confirmed')], jobs, new Map(), '2026-12-09', info)[0].items[0];
  assert.deepEqual([withFile.shipping, withFile.eofficeReady, withFile.eofficeText], ['สมชาย', true, 'ส่งไฟล์แล้ว 17/12 10:05']);
  assert.equal(hubCells([withFile], 'bl')[0][16], 'สมชาย', 'ชิปปิ้ง = คอลัมน์ท้าย');
  assert.ok(!JSON.stringify(withFile).includes('081-111-2222'), 'เบอร์ชิปปิ้งไม่อยู่ในข้อมูลของหน้ากลาง');
  // ส่ง TTN: เฉพาะ Confirmed · ค่าที่ปลายทางถืออยู่ · ไม่มีชื่อและเบอร์ = ไม่ส่ง
  assert.deepEqual(ttnShippingRows([hub('confirmed'), hub('waiting', { blKey: 'W1', bl: 'W1' })], new Map([...info, ['W1', info.get('AMP1')!]])),
    [{ bl: 'AMP1', plan_date: '2026-12-10', name: 'สมชาย', phone: '081-111-2222' }]);
  assert.deepEqual(ttnShippingRows([hub('confirmed')], new Map([['AMP1', { shipping: ' ', phone: '', eofficeAt: '', eofficeBy: '' }]])), []);
  // SHIPME ไม่มีไฟล์ = ไม่พร้อม แม้งาน KOLA ส่ง E-Office แล้ว · DO ยังไม่อนุมัติ = ไม่พร้อม
  const noFile = hubDays([hub('confirmed')], new Map([['J1', { ...jobs.get('J1')!, doCompletedAt: null }]]), new Map(), '2026-12-09',
    new Map([['AMP1', { shipping: '', phone: '', eofficeAt: '', eofficeBy: '' }]]))[0].items[0];
  assert.deepEqual([noFile.doReady, noFile.eofficeReady, noFile.eofficeText], [false, false, 'ยังไม่มีไฟล์']);
  const notInShipme = hubDays([hub('confirmed')], jobs, new Map(), '2026-12-09', new Map())[0].items[0];
  assert.deepEqual([notInShipme.eofficeReady, notInShipme.eofficeText, notInShipme.shipping], [false, 'ยังไม่มีไฟล์', '']);
}

// ---- วันก่อน from ไม่แสดง ----
assert.equal(hubDays([msfz3], jobs, new Map(), '2026-12-11').length, 0);

// ---- แก้ไขรอคอนเฟิร์ม: ช่องแสดงค่าใหม่ + บอกช่องที่เปลี่ยน ----
{
  const p = hubDays([pend(msfz3, { port: 'B4', sheetCustomer: 'BEE' }, { port: ['A0', 'B4'], sheetCustomer: ['AOM', 'BEE'] })], jobs, new Map(), '2026-12-09')[0].items[0];
  assert.deepEqual([p.port, p.pic, p.status], ['B4', 'BEE', 'confirmed']);
  assert.deepEqual(p.pending, ['ท่า A0 → B4', 'CUSTOMER AOM → BEE']);
  assert.deepEqual([...p.changed].sort(), ['pic', 'port']);
  assert.equal(statusText(p), 'Confirmed · ✏️ แก้ไขรอคอนเฟิร์ม: ท่า A0 → B4, CUSTOMER AOM → BEE');
}

// ---- แก้ไขรอคอนเฟิร์มที่ย้ายวัน: แถวยังอยู่วันเดิม (ปลายทางถืออยู่) · วันใหม่มีหมายเหตุ ----
{
  const moved = hubDays([pend(msfz3, { transportDate: '2026-12-12' }, { transportDate: ['2026-12-10', '2026-12-12'] })], jobs, new Map(), '2026-12-09');
  assert.deepEqual(moved.map((d) => [d.date, d.items.length, d.notes]), [['2026-12-10', 1, []], ['2026-12-12', 0, ['AMP1 ขอเลื่อนมาจาก 10/12 · รอคอนเฟิร์ม']]]);
  assert.equal(moved[0].items[0].moveTo, '2026-12-12');
  // วันเดิมพ้นช่วงที่แสดงแล้ว → แถวไปอยู่ที่วันใหม่ (ไม่งั้นไม่มีที่ให้กด Confirm)
  const late = hubDays([pend(msfz3, { transportDate: '2026-12-12' }, { transportDate: ['2026-12-10', '2026-12-12'] })], jobs, new Map(), '2026-12-11');
  assert.deepEqual(late.map((d) => [d.date, d.items.length, d.items[0]?.moveTo]), [['2026-12-12', 1, '2026-12-12']]);
}

// ---- เลข BL เปลี่ยน (รอคอนเฟิร์ม): แสดงเลขใหม่ · คีย์ของแถวคงเดิม (ปุ่มใช้คีย์นี้) ----
{
  const r = hubDays([pend(msfz3, { bl: 'AMP1A' }, { bl: ['AMP1', 'AMP1A'] })], jobs, new Map(), '2026-12-09')[0].items[0];
  assert.deepEqual([r.blKey, r.bl, r.changed], ['AMP1', 'AMP1A', ['bl']]);
}

// ---- สถานะที่ปลายทาง (รอบล่าสุดของ BL) ----
{
  const one = (h: HubRow, r?: RoundStatus) => hubDays([h], jobs, new Map(r ? [[h.blKey, r]] : []), '2026-12-09')[0].items[0];
  assert.deepEqual(one(msfz3, round('acked', 'pending')).dests, ['SHIPME ✓ 9/12 14:05', 'TTN ⏳']);
  assert.equal(statusText(one(msfz3, round('acked', 'pending'))), 'Confirmed · SHIPME ✓ 9/12 14:05 · TTN ⏳');
  assert.deepEqual(one(msfz3, round('failed', 'queued')).dests, ['SHIPME ❗ ส่งไม่ถึง', 'TTN รอส่ง']);
  assert.deepEqual(one(hub('confirmed', { containers: [], quantity: 2 }), round('pending', 'none')).dests, ['SHIPME ⏳', 'TTN: รอเลขตู้']);
  assert.deepEqual(one(msfz3, round('pending', 'none')).dests, ['SHIPME ⏳'], 'มีเลขตู้แล้ว ไม่ขึ้นรอเลขตู้');
  assert.deepEqual(one(hub('waiting'), round('acked', 'acked')).dests, [], 'Waiting = ยังไม่ส่งปลายทาง (รอบเก่าของ BL นี้ไม่เกี่ยว)');
  const cancel = one(hub('cancel_requested', { cancelReason: 'ลูกค้าเลื่อน' }), round('acked', 'pending'));
  assert.equal(statusText(cancel), 'Request Cancellation · SHIPME ✓ 9/12 14:05 · TTN ⏳ · เหตุผล: ลูกค้าเลื่อน');
  assert.equal(statusText(one(hub('confirmed', { missing: true }))), 'Confirmed · ไม่อยู่ในชีตแล้ว');
  assert.equal(statusText(one(hub('waiting'))), 'Waiting');
}

// ---- แถวคัดลอก: รายชุด BL = BL ละแถว · รายตู้ = ตู้ละแถว น้ำหนักเฉลี่ย ช่องของ BL ซ้ำทุกแถว ----
assert.deepEqual(HUB_HEADERS, ['ชนิดงาน', 'PIC', 'ETA', 'SHIPPER', 'BL NO.', 'ชนิดสินค้า', 'จำนวนตู้', 'เลขตู้', 'น้ำหนักรวมตามเอกสาร (Kg.)',
  'SHIPLINE', 'Port', 'PORT OF DISCHARGE', 'ปลายทาง', 'DO', 'E-OFFICE', 'สถานะ', 'ชิปปิ้ง']);
assert.equal(hubCells([a], 'bl').length, 1);
assert.deepEqual(hubCells([a], 'bl')[0], ['MSFZ', 'AOM', '08/12/2026', 'ABC CO.', 'AMP1', 'รถยนต์เก่า', '3', 'AAAU1000001, AAAU1000002, AAAU1000003', '40180',
  'CNC', 'A0', 'LCH', 'MSFZ', 'อนุมัติเรียบร้อย', '✓', 'Confirmed', '']);
assert.equal(hubCells([a], 'box').length, 3);
assert.equal(hubCells([a], 'box')[1][7], 'AAAU1000002');
assert.equal(hubCells([a], 'box')[1][8], '13393');
assert.equal(hubCells([a], 'box')[1][4], a.bl);
assert.equal(hubCells([a], 'box')[1][6], '3');
assert.equal(hubCells([a, b], 'box').length, 5);
assert.equal(hubTsv([a], 'box', true).split('\n')[0], HUB_HEADERS.join('\t'));
assert.equal(hubTsv([a], 'box', false).split('\n').length, 3);
{
  // ไม่มีเลขตู้ = 1 แถว เลขตู้ว่าง น้ำหนักรวมทั้ง BL
  const noBox = hubDays([hub('waiting', { containers: [], quantity: 2 })], jobs, new Map(), '2026-12-09')[0].items[0];
  const cells = hubCells([noBox], 'box');
  assert.deepEqual([cells.length, cells[0][6], cells[0][7], cells[0][8]], [1, '2', '', '40180']);
  // ค่าที่ขึ้นต้นด้วย = + @ ชีตจะถือเป็นสูตร · tab / ขึ้นบรรทัดทำให้คอลัมน์เลื่อน
  const evil = hubDays([hub('waiting', { customer: '=HYPERLINK("x")', sheetCustomer: 'A\tB\nC' })], jobs, new Map(), '2026-12-09')[0].items[0];
  const line = hubTsv([evil], 'bl', false);
  assert.equal(line.split('\t').length, HUB_HEADERS.length);
  assert.deepEqual([line.split('\t')[1], line.split('\t')[3]], ['A B C', "'=HYPERLINK(\"x\")"]);
  const html = hubHtml([hub2html()], 'bl', true);
  assert.ok(html.startsWith('<table><tr><th>ชนิดงาน</th>'), html.slice(0, 80));
  assert.ok(html.includes('<td>A &amp; B &lt;CO&gt;</td>'), html);
}
function hub2html() {
  return hubDays([hub('waiting', { customer: 'A & B <CO>' })], jobs, new Map(), '2026-12-09')[0].items[0];
}

// ---- ตัวกรอง + ค้นหา (BL / เลขตู้ / ชิปเปอร์ / PIC) ----
assert.equal(hubMatch(a, 'all', ''), true);
assert.deepEqual([hubMatch(a, 'confirmed', ''), hubMatch(a, 'waiting', ''), hubMatch(b, 'waiting', '')], [true, false, true]);
assert.deepEqual(['amp1', 'AMP-1', 'aaau 1000002', 'abc co', 'aom', '  '].map((q) => hubMatch(a, 'all', q)), [true, true, true, true, true, true]);
assert.deepEqual(['TRN2', 'BBBU', 'zzz'].map((q) => hubMatch(a, 'all', q)), [false, false, false]);
assert.equal(hubMatch(a, 'waiting', 'amp1'), false, 'ต้องผ่านทั้งตัวกรองและคำค้น');

// ---- ปุ่มของ Head Officer: Confirm ได้ = Waiting / Confirmed ที่มีแก้ไขรอ · ลบได้ = Waiting · ขอยกเลิกได้ = Confirmed ----
{
  const items = hubDays([
    hub('waiting', { blKey: 'W1', bl: 'W1' }), hub('confirmed', { blKey: 'C1', bl: 'C1' }),
    pend(hub('confirmed', { blKey: 'C2', bl: 'C2' }), { port: 'B4' }, { port: ['A0', 'B4'] }), hub('cancel_requested', { blKey: 'X1', bl: 'X1' }),
  ], jobs, new Map(), '2026-12-09')[0].items;
  assert.deepEqual(hubActionKeys(items, '2026-12-09'), { confirm: ['C2', 'W1'], remove: ['W1'], cancel: ['C1', 'C2'], carry: [] });
  assert.deepEqual(hubActionKeys([], '2026-12-09'), { confirm: [], remove: [], cancel: [], carry: [] });
}

// ---- PORT OF DISCHARGE แสดงแบบย่อ (ผู้ใช้กำหนด 8 ธ.ค. 69: "ให้แสดงเป็น LCH พอ") ----
assert.equal(podShort({ code: 'THLCH', name: 'Laem Chabang Port', shortName: null }), 'LCH');       // UN/LOCODE → ตัดรหัสประเทศ
assert.equal(podShort({ code: ' thbkk ', name: 'Bangkok Port', shortName: '' }), 'BKK');
assert.equal(podShort({ code: 'THLCH', name: 'Laem Chabang Port', shortName: ' LCB ' }), 'LCB');    // ชื่อย่อที่ตั้งเองมาก่อน
assert.equal(podShort({ code: null, name: 'LAEM CHABANG PORT', shortName: null }), 'LCH');          // ไม่มีรหัส — ชื่อแหลมฉบัง
assert.equal(podShort({ code: 'A0', name: 'Somewhere', shortName: null }), 'A0');                   // รหัสแบบอื่นใช้ตามนั้น
assert.equal(podShort({ code: null, name: ' Songkhla Port ', shortName: null }), 'Songkhla Port');  // ไม่รู้จัก = ชื่อเต็ม
assert.equal(podShort({ code: null, name: null, shortName: null }), '');

// ---- ปุ่มเลือกวัน: วันนี้ / พรุ่งนี้ / 2 วันหน้า เสมอ (ไม่มีแพลนก็ขึ้น 0) · วันอื่นที่มีแพลน = รายการ "วันอื่น" ----
{
  const days = hubDays([
    hub('waiting', { blKey: 'Y1', bl: 'Y1', transportDate: '2026-12-07', containers: ['A'], quantity: 1 }),
    hub('confirmed', { blKey: 'T1', bl: 'T1', transportDate: '2026-12-09' }),
    hub('waiting', { blKey: 'T2', bl: 'T2', transportDate: '2026-12-09', containers: [], quantity: 2 }),
    hub('waiting', { blKey: 'F1', bl: 'F1', transportDate: '2026-12-12', containers: ['A', 'B'], quantity: 2 }),
  ], jobs, new Map(), '2026-12-01');
  const tabs = hubDayTabs(days, '2026-12-08');
  assert.deepEqual(tabs.main, [
    { date: '2026-12-08', label: 'วันนี้', bls: 0, boxes: 0, carried: 0 },
    { date: '2026-12-09', label: 'พรุ่งนี้', bls: 2, boxes: 5, carried: 0 },
    { date: '2026-12-10', label: '2 วันหน้า', bls: 0, boxes: 0, carried: 0 },
  ]);
  assert.deepEqual(tabs.others, [{ date: '2026-12-07', label: '', bls: 1, boxes: 1, carried: 0 }, { date: '2026-12-12', label: '', bls: 1, boxes: 2, carried: 0 }]);
  assert.equal(tabs.first, '2026-12-09');                                    // เปิดครั้งแรก = พรุ่งนี้เสมอ
  assert.equal(hubDayTabs([], '2026-12-31').first, '2027-01-01');            // ข้ามปี
  assert.deepEqual(hubDayTabs([], '2026-12-31').main.map((t) => t.date), ['2026-12-31', '2027-01-01', '2027-01-02']);
}
// ลิงก์จากการแจ้งเตือน / เมนูส่ง (#d-YYYY-MM-DD) เปิดที่วันนั้น · อย่างอื่นไม่รับ
assert.equal(hashDay('#d-2026-12-09'), '2026-12-09');
for (const bad of ['', '#', '#d-2026-13-40', '#d-20261209', '#x-2026-12-09', '#d-2026-12-09x', 'd-2026-12-09']) assert.equal(hashDay(bad), '', bad);

// ---- คัดลอก (ต่อท้ายชีต): 6 คอลัมน์ของชีต SHIPME ตู้ละแถว (แบบเดียวกับหน้า /tr/<ชุดที่ส่ง>) ----
{
  const items = hubDays([
    hub('confirmed', { blKey: 'C1', bl: 'C1' }),
    hub('waiting', { blKey: 'W1', bl: 'W1', customer: '=EVIL', containers: [], quantity: 2, weightKg: null, jobId: null }),
    hub('cancel_requested', { blKey: 'X1', bl: 'X1' }),
  ], jobs, new Map(), '2026-12-09')[0].items;
  const rows = hubAppendRows(items);
  // BL ที่ขอยกเลิกอยู่ไม่ต่อท้ายชีต · BL ที่ยังไม่มีเลขตู้ = 1 แถว
  // น้ำหนักตามเอกสาร = น้ำหนักรวมของ BL เฉลี่ยตามจำนวนตู้ในชุด (ผู้ใช้กำหนด 8 ธ.ค. 69 — เท่ากับมุมมองรายตู้): 40180 / 3 = 13393
  assert.deepEqual(rows.map((r) => [r.bl, r.container, r.docWeight, r.port, r.customer]), [
    ['W1', '', null, 'A0', '=EVIL'],
    ['C1', 'AAAU1000001', 13393, 'A0', 'ABC CO.'], ['C1', 'AAAU1000002', 13393, 'A0', 'ABC CO.'], ['C1', 'AAAU1000003', 13393, 'A0', 'ABC CO.'],
  ]);
  assert.equal(hubAppendTsv(items).split('\n').length, 4);
  assert.equal(hubAppendTsv(items).split('\n')[1], 'ABC CO.\tC1\tAAAU1000001\t13393\t\tA0');
  // ตู้เดียว = น้ำหนักรวม · ยังไม่มีเลขตู้ (แถวเดียวแทนทั้ง BL) = น้ำหนักรวมทั้ง BL
  const more = hubDays([
    hub('confirmed', { blKey: 'S1', bl: 'S1', containers: ['AAAU1000009'], quantity: 1, weightKg: '24000' }),
    hub('confirmed', { blKey: 'N1', bl: 'N1', containers: [], quantity: 2, weightKg: '30001' }),
  ], jobs, new Map(), '2026-12-09')[0].items;
  assert.deepEqual(hubAppendRows(more).map((r) => [r.bl, r.container, r.docWeight]), [['N1', '', 30001], ['S1', 'AAAU1000009', 24000]]);   // hubDays เรียงตามเลข BL
  assert.equal(hubAppendTsv(items).split('\n')[0].split('\t')[0], "'=EVIL");   // กันสูตรในชีต
  assert.equal(hubAppendTsv(items).split('\n').every((l) => l.split('\t').length === 6), true);
  assert.equal(hubAppendHtml(items).match(/<tr>/g)?.length, 4);
  assert.ok(!hubAppendHtml(items).includes('<th>'));                           // ต่อท้ายชีต = ไม่มีหัวตาราง
  assert.equal(hubAppendTsv([]), '');
}

// ---- ตู้ตกค้าง (สเปก 2026-12-23): แถวส้มบนสุดของวันใหม่ + แถวเทาที่วันเดิม ----
{
  const rec = (over: Partial<CarryRow> = {}): CarryRow => ({
    id: 'P1', blKey: 'ZZZ1', bl: 'ZZZ1', fromDate: '2026-12-09', toDate: '2026-12-10', reason: 'รถไม่พอ', by: 'NAM', at: '2026-12-09T10:00:00.000Z', open: true,
    values: { ...hubValues(hub('confirmed', { bl: 'ZZZ1', customer: 'ZED', port: 'C3', containers: ['OLD1', 'OLD2'], quantity: 2 })), transportDate: '2026-12-09' }, ...over,
  });
  const carried = hub('confirmed', { blKey: 'ZZZ1', bl: 'ZZZ1', customer: 'ZED', carry: carryStates([rec()]).get('ZZZ1') });
  const days = hubDays([hub('confirmed'), carried], jobs, new Map(), '2026-12-09', null, [rec()]);
  assert.deepEqual(days.map((d) => [d.date, d.bls, d.boxes]), [['2026-12-09', 0, 0], ['2026-12-10', 2, 6]], 'วันเดิมไม่นับยอด แต่ยังมีให้เห็น · วันใหม่นับ');
  const [d9, d10] = days;
  assert.deepEqual(d10.items.map((i) => i.blKey), ['ZZZ1', 'AMP1'], 'ตกค้างอยู่บนสุด ไม่เรียงตามชิปเปอร์');
  assert.deepEqual(d10.carriedIn, { bls: 1, boxes: 3 });
  assert.deepEqual(d10.items[0].carry, { text: 'ตกค้างจาก 9/12 · รถไม่พอ', canUndo: true });
  assert.equal(d10.items[1].carry, null);
  assert.match(statusText(d10.items[0]), /^ตกค้างจาก 9\/12 · รถไม่พอ · Confirmed/);
  const [grey] = d9.carriedOut;
  assert.deepEqual([d9.items.length, d9.carriedOut.length, grey.bl, grey.shipper, grey.port, grey.boxes, grey.containers, grey.toDate, grey.text],
    [0, 1, 'ZZZ1', 'ZED', 'C3', 2, ['OLD1', 'OLD2'], '2026-12-10', 'ตกค้าง → ลาก 10/12 · รถไม่พอ'], 'ค่าตอนที่ค้าง ไม่ใช่ค่าตอนนี้');
  // แถวเทาไม่อยู่ในสิ่งที่คัดลอก · วันใหม่คัดลอกรวม BL ที่ตกค้าง
  assert.equal(hubAppendRows(d9.items).length, 0);
  assert.equal(hubAppendRows(d10.items).length, 6);
  // ปุ่มวัน: จำนวนที่ค้างมา · วันอื่นที่มีแต่แถวเทายังเลือกได้
  const tabs = hubDayTabs(days, '2026-12-10');
  assert.deepEqual([tabs.main[0].carried, tabs.main[1].carried, tabs.others.map((t) => t.date)], [1, 0, ['2026-12-09']]);
  // ตัวกรอง
  assert.deepEqual(d10.items.filter((i) => hubMatch(i, 'carry', '')).map((i) => i.blKey), ['ZZZ1']);
  assert.deepEqual([outMatch(grey, 'all', ''), outMatch(grey, 'carry', 'old 1'), outMatch(grey, 'carry', 'xx'), outMatch(grey, 'confirmed', '')], [true, true, false, false]);
  // ปุ่มตกค้าง: Confirmed ที่ถึงวันลากแล้ว
  assert.deepEqual(hubActionKeys(d10.items, '2026-12-10').carry, ['ZZZ1', 'AMP1']);
  assert.deepEqual(hubActionKeys(d10.items, '2026-12-09').carry, []);
  // ประวัติก่อนวันแรกที่โหลดไม่แสดง · BL กลับมาอยู่วันเดิมแล้ว (ชีตเลื่อนกลับ) = ไม่มีแถวเทาซ้อน
  assert.equal(hubDays([carried], jobs, new Map(), '2026-12-10', null, [rec()]).length, 1);
  assert.equal(hubDays([{ ...carried, transportDate: '2026-12-09' }], jobs, new Map(), '2026-12-09', null, [rec()])[0].carriedOut.length, 0);
  // มีแต่แถวเทา (BL ถูกยกเลิกไปแล้ว)
  assert.deepEqual(hubDays([], new Map(), new Map(), '2026-12-09', null, [rec({ open: false })]).map((d) => [d.date, d.carriedOut.length]), [['2026-12-09', 1]]);
  // TTN รับทราบแต่มีตู้ที่รับไปแล้วไม่ย้าย → เตือนเฉพาะ BL นั้น
  const kept = (bls: string): RoundStatus => ({ ...round('acked', 'acked'), ttn: { ...dest('acked', '2026-12-09T07:05:00.000Z'), detail: `อัปเดต 3 · ตกค้างย้ายวัน 2 · รับตู้แล้วไม่ย้าย 1 (${bls}) · โอนเงินทดรองแล้ว 1 ตู้ ให้ Fleet ตรวจคนขับ` } });
  const warn = (bls: string) => hubDays([carried], jobs, new Map([['ZZZ1', kept(bls)]]), '2026-12-09')[0].items[0].carryWarn;
  assert.match(warn('AAA9, ZZZ1'), /TTN.*รับตู้แล้ว/);
  assert.equal(warn('ZZZ12'), '');
  assert.equal(hubDays([carried], jobs, new Map([['ZZZ1', round('acked', 'pending')]]), '2026-12-09')[0].items[0].carryWarn, '');
}

console.log('transport-hub-board: PASS');
