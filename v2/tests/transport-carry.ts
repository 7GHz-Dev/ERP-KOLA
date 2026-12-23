import assert from 'node:assert/strict';
import type { FieldDiff } from '../src/lib/transport-request/sent';
import { CARRY_REASONS, carryLabel, carryStates, carryText, checkCarry, defaultCarryDate, minCarryDate, type CarryRow, type CarryState } from '../src/lib/transport-request/carry';
import { carryChanges, hubValues, menuStates, menuTab, planIntake, rowValues, undoCarryChanges, type HubRow, type HubStatus } from '../src/lib/transport-request/hub';
import { carryMsg, undoCarryMsg } from '../src/lib/transport-request/hub-text';
import type { TrPreviewRow, TrRow } from '../src/lib/transport-request/parse';
import { shipmeOps, rowFinder, ttnOps } from '../src/lib/transport-request/rounds';
import { fieldText, goneRows } from '../src/lib/transport-request/sent';

/**
 * ตู้ตกค้าง — ลากไม่ทันวันแพลน Head Officer ย้ายทั้ง BL ไปวันใหม่ที่หน้ากลาง
 * สเปก: docs/superpowers/specs/2026-12-23-plan-carryover-design.md (root ของ repo)
 */
const TODAY = '2026-12-23';   // วันพุธ
const row = (over: Partial<TrRow> = {}): TrPreviewRow => ({
  line: 1, eta: '2026-12-20', kind: '', transportDate: '2026-12-23', customer: 'ABC CO.', quantity: 2,
  bl: 'AMP1', containers: ['TCLU1111111', 'TCLU2222222'], vessel: 'CNC', vesselName: 'CNC SATURN', port: 'A0',
  source: 'MAESOT FREEZONE', jobId: 'J1', jobNo: 'KOLA-1', doComplete: false, warnings: [], error: '', ...over,
});
const hub = (over: Partial<HubRow> = {}, status: HubStatus = 'confirmed'): HubRow => ({
  ...rowValues(row()), blKey: 'AMP1', sentAt: '2026-12-22T03:00:00.000Z', sentBy: 'NAMKANG',
  status, pending: null, missing: false, cancelReason: '', cancelBatchId: null, ...over,
});
const mapOf = (...rows: HubRow[]) => new Map(rows.map((r) => [r.blKey, r]));
const rec = (id: string, fromDate: string, toDate: string, over: Partial<CarryRow> = {}): CarryRow => ({
  id, blKey: 'AMP1', bl: 'AMP1', fromDate, toDate, reason: 'รถไม่พอ', by: 'NAM', at: `${fromDate}T10:00:00.000Z`, open: true,
  values: { ...hubValues(hub()), transportDate: fromDate }, ...over,
});
const state = (...rows: CarryRow[]): CarryState => carryStates(rows).get('AMP1')!;

// ================= วันใหม่ / เหตุผล =================
assert.equal(defaultCarryDate('2026-12-23', TODAY), '2026-12-24');
assert.equal(defaultCarryDate('2026-12-26', '2026-12-26'), '2026-12-28');            // เสาร์ → ข้ามอาทิตย์
assert.equal(defaultCarryDate('2026-12-18', TODAY), '2026-12-23');                   // ค้างมาหลายวัน = ไม่ก่อนวันนี้
assert.equal(defaultCarryDate('2026-12-23', TODAY, '2026-12-27'), '2026-12-27');     // ชีตขอวันไว้แล้ว ใช้วันนั้น
assert.equal(defaultCarryDate('2026-12-23', TODAY, '2026-12-22'), '2026-12-24');     // วันที่ชีตขอใช้ไม่ได้
assert.equal(minCarryDate('2026-12-23', TODAY), '2026-12-24');
assert.equal(minCarryDate('2026-12-18', TODAY), TODAY);
assert.deepEqual(CARRY_REASONS, ['รถไม่พอ', 'ตู้ยังไม่ปล่อย', 'คิวท่าเรือ', 'เอกสารไม่พร้อม']);
assert.equal(checkCarry('2026-12-24', 'รถไม่พอ', TODAY), '');
assert.match(checkCarry('2026-12-22', 'รถไม่พอ', TODAY), /ก่อนวันนี้/);
assert.match(checkCarry('2026-02-30', 'รถไม่พอ', TODAY), /วันที่/);
assert.match(checkCarry('2026-12-24', '   ', TODAY), /เหตุผล/);

// ================= สถานะตกค้างจากประวัติ =================
{
  const one = state(rec('1', '2026-12-21', '2026-12-22'));
  assert.deepEqual([one.count, one.first, one.from, one.to, one.lastId, one.prev.count], [1, '2026-12-21', '2026-12-21', '2026-12-22', '1', 0]);
  assert.equal(carryText(one), 'ตกค้างจาก 21/12 · รถไม่พอ');
  assert.equal(carryLabel(one), 'ตกค้างครั้งที่ 1 · รถไม่พอ');
  const two = state(rec('2', '2026-12-22', '2026-12-23', { reason: 'คิวท่าเรือ' }), rec('1', '2026-12-21', '2026-12-22'));   // ไม่ขึ้นกับลำดับที่อ่านมา
  assert.deepEqual([two.count, two.first, two.from, two.reason, two.oldDates], [2, '2026-12-21', '2026-12-22', 'คิวท่าเรือ', ['2026-12-21', '2026-12-22']]);
  assert.deepEqual(two.prev, { count: 1, first: '2026-12-21', from: '2026-12-21', reason: 'รถไม่พอ' });
  assert.equal(carryText(two), 'ตกค้างครั้งที่ 2 · ตั้งแต่ 21/12 · คิวท่าเรือ');
  assert.equal(carryStates([rec('1', '2026-12-21', '2026-12-22', { open: false })]).size, 0);   // ยกเลิกครบแล้ว = เริ่มนับใหม่
}

// ================= กดตกค้าง =================
{
  const { changes, merged, records, skipped } = carryChanges([hub()], '2026-12-24', 'รถไม่พอ', TODAY);
  const [c] = changes;
  assert.deepEqual([c.action, c.fromDate, c.transportDate, c.boxes, skipped.length], ['move', '2026-12-23', '2026-12-24', 2, 0]);
  assert.deepEqual(c.carry, { count: 1, first: '2026-12-23', from: '2026-12-23', reason: 'รถไม่พอ' });
  assert.deepEqual(c.fields, { transportDate: ['2026-12-23', '2026-12-24'], carry: ['', 'ตกค้างครั้งที่ 1 · รถไม่พอ'] });
  assert.equal(merged[0].transportDate, '2026-12-24');
  assert.deepEqual([records[0].blKey, records[0].fromDate, records[0].toDate, records[0].reason, records[0].values.transportDate], ['AMP1', '2026-12-23', '2026-12-24', 'รถไม่พอ', '2026-12-23']);
  // ไปถึงทั้งสองระบบ
  assert.deepEqual(shipmeOps(changes, rowFinder(merged))[0].carry, c.carry);
  assert.deepEqual(ttnOps(changes, () => [{ a: 1 }], true).ops[0].carry, c.carry);
  assert.equal(fieldText('carry', changes[0].fields.carry), 'ตกค้างครั้งที่ 1 · รถไม่พอ');
}
// ---- ค้างซ้ำ: ครั้งที่ 2 วันแรกคงเดิม ----
{
  const h = hub({ carry: state(rec('1', '2026-12-22', '2026-12-23')) });
  assert.deepEqual(carryChanges([h], '2026-12-24', 'คิวท่าเรือ', TODAY).changes[0].carry, { count: 2, first: '2026-12-22', from: '2026-12-23', reason: 'คิวท่าเรือ' });
}
// ---- การแก้ไขที่รอไปพร้อมกัน รวมถึงเลข BL ใหม่ (วันที่ชีตขอถูกแทนด้วยวันที่เลือก) ----
{
  const h = hub({ pending: { values: rowValues(row({ bl: 'AMP1X', port: 'B4', transportDate: '2026-12-26' })), fields: { bl: ['AMP1', 'AMP1X'], port: ['A0', 'B4'], transportDate: ['2026-12-23', '2026-12-26'] } as FieldDiff, at: '', by: 'MAY' } });
  const { changes: [c], records: [r] } = carryChanges([h], '2026-12-24', 'รถไม่พอ', TODAY);
  assert.deepEqual([c.blKey, c.prevBlKey, c.prevBl, c.port, c.transportDate], ['AMP1X', 'AMP1', 'AMP1', 'B4', '2026-12-24']);
  assert.deepEqual(c.fields.port, ['A0', 'B4']);
  assert.deepEqual(c.fields.transportDate, ['2026-12-23', '2026-12-24']);
  assert.deepEqual([r.blKey, r.bl, r.values.port, r.values.transportDate], ['AMP1X', 'AMP1X', 'B4', '2026-12-23']);
}
// ---- ข้ามพร้อมเหตุผล ----
{
  const rows = [hub({ blKey: 'W1', bl: 'W1' }, 'waiting'), hub({ blKey: 'C1', bl: 'C1' }, 'cancel_requested'),
    hub({ blKey: 'F1', bl: 'F1', transportDate: '2026-12-25' }), hub({ blKey: 'OK1', bl: 'OK1' })];
  const r = carryChanges(rows, '2026-12-24', 'รถไม่พอ', TODAY);
  assert.deepEqual(r.changes.map((c) => c.bl), ['OK1']);
  assert.deepEqual(r.skipped.map((s) => s.bl), ['W1', 'C1', 'F1']);
  assert.match(r.skipped[0].reason, /Confirm/); assert.match(r.skipped[1].reason, /ขอยกเลิก/); assert.match(r.skipped[2].reason, /ยังไม่ถึงวันลาก/);
  assert.match(carryChanges([hub()], '2026-12-23', 'รถไม่พอ', TODAY).skipped[0].reason, /หลังวันเดิม/);
}

// ================= ยกเลิกตกค้าง =================
{
  const h = hub({ transportDate: '2026-12-24', carry: state(rec('1', '2026-12-23', '2026-12-24')) });
  const { changes: [c], merged, undoIds } = undoCarryChanges([h]);
  assert.deepEqual([c.action, c.fromDate, c.transportDate, merged[0].transportDate, undoIds], ['move', '2026-12-24', '2026-12-23', '2026-12-23', ['1']]);
  assert.deepEqual(c.carry, { count: 0, first: '', from: '', reason: '' });
  assert.deepEqual(c.fields.carry, ['ตกค้างครั้งที่ 1 · รถไม่พอ', '']);
  assert.equal(fieldText('carry', c.fields.carry), 'ยกเลิกตกค้าง');
  // ค้าง 2 ครั้ง ถอนครั้งล่าสุด = เหลือครั้งที่ 1
  const twice = hub({ transportDate: '2026-12-25', carry: state(rec('1', '2026-12-23', '2026-12-24'), rec('2', '2026-12-24', '2026-12-25')) });
  assert.deepEqual([undoCarryChanges([twice]).changes[0].carry?.count, undoCarryChanges([twice]).changes[0].transportDate], [1, '2026-12-24']);
}
// ---- ชีตเลื่อนต่อแล้ว / ขอเลื่อนรอคอนเฟิร์มอยู่ / ไม่ได้ตกค้าง / ขอยกเลิก = ถอนไม่ได้ ----
{
  const carry = state(rec('1', '2026-12-23', '2026-12-24'));
  const pending = { values: rowValues(row({ transportDate: '2026-12-26' })), fields: { transportDate: ['2026-12-24', '2026-12-26'] as [string, string] }, at: '', by: '' };
  const r = undoCarryChanges([hub({ transportDate: '2026-12-26', carry }), hub({ transportDate: '2026-12-24', carry, pending }), hub(), hub({ transportDate: '2026-12-24', carry }, 'cancel_requested')]);
  assert.deepEqual([r.changes.length, r.undoIds.length, r.skipped.length], [0, 0, 4]);
}

// ================= ดึงชีตซ้ำ =================
{
  const h = hub({ transportDate: '2026-12-24', carry: state(rec('1', '2026-12-23', '2026-12-24')) });
  // ชีตยังอยู่วันเดิม = ใช้วันของหน้ากลาง ไม่ใช่การแก้ไข
  const it = planIntake([row()], mapOf(h), []);
  assert.deepEqual([it.pendings, it.summary.pending, it.present], [[], 0, ['AMP1']]);
  const menu = menuStates([row()], mapOf(h));
  assert.equal(menu.states[1].kind, 'same');
  assert.equal(menu.hub.AMP1.carry, 'ตกค้าง → ลาก 24/12');
  assert.equal(menuTab(menu.states[1], menu.hub.AMP1), 'complete');
  // ช่องอื่นที่เปลี่ยนยังเป็นการแก้ไขที่รอ โดยไม่พาวันกลับ
  const p = planIntake([row({ port: 'B4' })], mapOf(h), []).pendings[0].pending!;
  assert.deepEqual([p.fields, p.values.transportDate], [{ port: ['A0', 'B4'] }, '2026-12-24']);
  // ชีตไปวันใหม่จริง = เลื่อนวันตามปกติ
  assert.deepEqual(planIntake([row({ transportDate: '2026-12-26' })], mapOf(h), []).pendings[0].pending!.fields, { transportDate: ['2026-12-24', '2026-12-26'] });
  assert.equal(menuStates([row({ transportDate: '2026-12-26' })], mapOf(h)).hub.AMP1.carry, undefined);
  // เมนูของวันใหม่: ชีตมี BL นี้ที่วันเก่า ไม่ใช่ "ไม่อยู่ในชีตแล้ว" · ไม่มีในชีตเลย = หายจริง
  const old = new Map([['AMP1', ['2026-12-23']]]);
  assert.deepEqual(goneRows('2026-12-24', ['MAESOT FREEZONE'], [], [h], [row()], old), []);
  assert.equal(goneRows('2026-12-24', ['MAESOT FREEZONE'], [], [h], [], old).length, 1);
  assert.equal(goneRows('2026-12-24', ['MAESOT FREEZONE'], [], [h], [row({ transportDate: '2026-12-26' })], old)[0].movedTo?.transportDate, '2026-12-26');
}

// ================= ข้อความแจ้งเตือน =================
{
  const two = carryChanges([hub(), hub({ blKey: 'AMP2', bl: 'AMP2', containers: ['A1', 'A2', 'A3'], quantity: 3 })], '2026-12-24', 'รถไม่พอ', TODAY).changes;
  assert.deepEqual(carryMsg(two, 'รถไม่พอ', []), { title: 'แพลนลากตู้ KOLA', body: '🟠 ตกค้าง 2 BL · 5 ตู้ จาก 23/12 → ลาก 24/12 (รถไม่พอ)', date: '2026-12-24' });
  assert.match(carryMsg(two, 'รถไม่พอ', ['shipme', 'ttn']).body, / — รอ SHIPME · TTN รับทราบ$/);
  const undo = undoCarryChanges([hub({ transportDate: '2026-12-24', carry: state(rec('1', '2026-12-23', '2026-12-24')) })]).changes;
  assert.equal(undoCarryMsg(undo, []).body, '↩️ ยกเลิกตกค้าง 1 BL · 2 ตู้ กลับไปลาก 23/12');
}

console.log('✓ ตู้ตกค้าง: วันใหม่ · ประวัติ · กด / ยกเลิก · ดึงชีตซ้ำ · ข้อความ');
