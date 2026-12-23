import assert from 'node:assert/strict';
import type { FieldDiff } from '../src/lib/transport-request/sent';
import { carryStates, carryText, type CarryRow, type CarryState } from '../src/lib/transport-request/carry';
import { cancelChanges, confirmChanges, hubCurrent, hubValues, menuStates, menuTab, planIntake, rowValues, type HubRow, type HubStatus } from '../src/lib/transport-request/hub';
import { shipmeCarryMsg } from '../src/lib/transport-request/hub-text';
import type { TrPreviewRow, TrRow } from '../src/lib/transport-request/parse';
import { ttnOps } from '../src/lib/transport-request/rounds';
import { fieldText, goneRows } from '../src/lib/transport-request/sent';
import { ackOrder, carryChange, cleanEvents, moveHub, refuseCarry, reportOf, type CarryEvent } from '../src/lib/transport-request/shipme-carry';

/**
 * ตู้ตกค้าง — ERP SHIPME เป็นคนกด · KOLA รับแจ้ง ส่งต่อ ERP TTN แล้วกดรับทราบที่หน้ากลาง
 * สเปก: docs/superpowers/specs/2026-12-23-shipme-carryover-design.md (root ของ repo)
 */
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

// ================= สถานะตกค้างจากประวัติ =================
{
  const one = state(rec('1', '2026-12-21', '2026-12-22'));
  assert.deepEqual(one, { count: 1, first: '2026-12-21', from: '2026-12-21', reason: 'รถไม่พอ', oldDates: ['2026-12-21'] });
  assert.equal(carryText(one), 'ตกค้างจาก 21/12 · รถไม่พอ');
  const two = state(rec('2', '2026-12-22', '2026-12-23', { reason: 'คิวท่าเรือ' }), rec('1', '2026-12-21', '2026-12-22'));   // ไม่ขึ้นกับลำดับที่อ่านมา
  assert.deepEqual([two.count, two.first, two.from, two.reason, two.oldDates], [2, '2026-12-21', '2026-12-22', 'คิวท่าเรือ', ['2026-12-21', '2026-12-22']]);
  assert.equal(carryText(two), 'ตกค้างครั้งที่ 2 · ตั้งแต่ 21/12 · คิวท่าเรือ');
  assert.equal(carryStates([rec('1', '2026-12-21', '2026-12-22', { open: false })]).size, 0);   // ยกเลิกครบแล้ว = เริ่มนับใหม่
}

// ================= เหตุการณ์จาก SHIPME =================
const event = (over: Partial<CarryEvent> = {}): CarryEvent => ({
  id: 'rs_1', kind: 'carry', refId: '', bl: 'AMP1', fromDate: '2026-12-23', toDate: '2026-12-24', reason: 'ตรวจปล่อยไม่สำเร็จ', by: 'บอส',
  at: '2026-12-23T09:00:00.000Z', boxes: 2,
  carry: { count: 1, first: '2026-12-23', from: '2026-12-23', reason: 'ตรวจปล่อยไม่สำเร็จ', log: [{ from: '2026-12-23', to: '2026-12-24', reason: 'ตรวจปล่อยไม่สำเร็จ' }] }, ...over,
});
{
  assert.deepEqual(cleanEvents([event()]), [event()]);
  // เรียงเก่าก่อน · ข้อมูลใช้ไม่ได้ = ทิ้ง (ไม่ทำให้รายการอื่นค้าง)
  assert.deepEqual(cleanEvents([event({ id: 'b', at: '2026-12-23T10:00:00.000Z' }), null, event({ id: '' }), event({ id: 'x', toDate: '24/12' }), event({ id: 'y', kind: 'zz' as 'carry' }), event({ id: 'a' })]).map((e) => e.id), ['a', 'b']);
  assert.deepEqual(cleanEvents('x'), []);
}
// ---- รับได้เฉพาะ BL ที่ Confirmed ในหน้ากลาง ----
assert.equal(refuseCarry(hub()), '');
assert.match(refuseCarry(undefined), /ไม่มี BL นี้/);
assert.match(refuseCarry(hub({}, 'waiting')), /Confirm/);
assert.match(refuseCarry(hub({}, 'cancel_requested')), /ขอยกเลิก/);
// ---- รอบของ TTN: ย้ายวันด้วยค่าที่ปลายทางถือ (ไม่พาการแก้ไขที่รอไปด้วย) ----
{
  const h = hub({ pending: { values: rowValues(row({ port: 'B4' })), fields: { port: ['A0', 'B4'] } as FieldDiff, at: '', by: 'MAY' } });
  const { change, merged } = carryChange(event(), h, 1);
  assert.deepEqual([change.action, change.fromDate, change.transportDate, change.boxes, change.port, merged.transportDate, merged.port], ['move', '2026-12-23', '2026-12-24', 2, 'A0', '2026-12-24', 'A0']);
  assert.deepEqual(change.fields, { transportDate: ['2026-12-23', '2026-12-24'], carry: ['', 'SHIPME แจ้งตกค้าง · ตรวจปล่อยไม่สำเร็จ'] });
  assert.deepEqual(ttnOps([change], () => [{ a: 1 }], true).ops[0].carry, event().carry);   // log ไปถึง TTN (แถวทึบของวันเดิม)
  const undo = carryChange(event({ kind: 'undo', refId: 'rs_1', fromDate: '2026-12-24', toDate: '2026-12-23', carry: { count: 0, first: '', from: '', reason: '', log: [] } }), h, 1).change;
  assert.deepEqual([undo.fromDate, undo.transportDate, undo.carry?.count], ['2026-12-24', '2026-12-23', 0]);
  assert.equal(fieldText('carry', undo.fields.carry), 'ยกเลิกตกค้าง');
}
// ---- รับทราบ: ย้ายวันของแถว · การแก้ไขที่รอยังรออยู่ ----
{
  assert.deepEqual(moveHub(hub(), '2026-12-24'), { transportDate: '2026-12-24', pending: null });
  const pend = (over: Partial<TrRow>, fields: FieldDiff) => hub({ pending: { values: rowValues(row(over)), fields, at: 'T', by: 'MAY' } });
  const port = moveHub(pend({ port: 'B4' }, { port: ['A0', 'B4'] }), '2026-12-24').pending!;
  assert.deepEqual([port.values.transportDate, port.fields, port.by], ['2026-12-24', { port: ['A0', 'B4'] }, 'MAY']);
  // ชีตขอวันเดียวกับที่ SHIPME ย้าย = ไม่มีอะไรรอแล้ว · ขอวันอื่น = ยังรอ เทียบกับวันใหม่
  assert.equal(moveHub(pend({ transportDate: '2026-12-24' }, { transportDate: ['2026-12-23', '2026-12-24'] }), '2026-12-24').pending, null);
  assert.deepEqual(moveHub(pend({ transportDate: '2026-12-28' }, { transportDate: ['2026-12-23', '2026-12-28'] }), '2026-12-24').pending!.fields, { transportDate: ['2026-12-24', '2026-12-28'] });
}
// ---- รับทราบตามลำดับเวลา: เหตุการณ์ก่อนหน้าของ BL เดียวกันไปด้วย · ที่มาทีหลัง (ยังไม่เห็น) ไม่ไป ----
{
  const e = (id: string, blKey: string, at: string) => ({ id, blKey, at });
  const all = [e('3', 'A', '3'), e('1', 'A', '1'), e('2', 'A', '2'), e('9', 'B', '1')];
  assert.deepEqual(ackOrder(all, ['2']).map((x) => x.id), ['1', '2']);
  assert.deepEqual(ackOrder(all, ['3', '9']).map((x) => x.id), ['1', '9', '2', '3']);
  assert.deepEqual(ackOrder(all, ['zz']), []);
}
// ---- ระหว่างรอรับทราบ: Confirm / ขอยกเลิกไม่ได้ (รอบที่ใช้วันเก่าจะพา TTN ย้อนกลับ) ----
{
  const h = hub({ carryAsk: true, pending: { values: rowValues(row({ port: 'B4' })), fields: { port: ['A0', 'B4'] } as FieldDiff, at: '', by: '' } });
  for (const r of [confirmChanges([h]), cancelChanges([h])]) {
    assert.equal(r.changes.length, 0);
    assert.match(r.skipped[0].reason, /SHIPME แจ้งตกค้าง/);
  }
  assert.equal('carryAsk' in hubCurrent(h), false);
}
// ---- รายงานกลับ SHIPME ----
{
  const none = { state: 'none' as const, detail: '', ackedAt: null, ackedBy: '' };
  const base = { state: 'pending' as const, detail: '', ttnNote: '', ackedAt: null, ackedBy: '' };
  assert.deepEqual(reportOf(base, { ...none, state: 'pending' }), { kola: { state: 'pending', by: '', at: '', detail: '' }, ttn: { state: 'pending', by: '', at: '', detail: '' } });
  assert.deepEqual(reportOf({ ...base, state: 'acked', ackedAt: '2026-12-23T10:00:00.000Z', ackedBy: 'NAM' }, { state: 'acked', detail: 'ย้าย 2 ตู้', ackedAt: '2026-12-23T11:00:00.000Z', ackedBy: 'FLEET' }),
    { kola: { state: 'acked', by: 'NAM', at: '2026-12-23T10:00:00.000Z', detail: '' }, ttn: { state: 'acked', by: 'FLEET', at: '2026-12-23T11:00:00.000Z', detail: 'ย้าย 2 ตู้' } });
  assert.equal(reportOf({ ...base, ttnNote: 'ยังไม่มีเลขตู้' }, none).ttn.detail, 'ยังไม่มีเลขตู้');
  assert.deepEqual(reportOf({ ...base, state: 'none', detail: 'ไม่มี BL นี้' }, undefined).kola, { state: 'none', by: '', at: '', detail: 'ไม่มี BL นี้' });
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
  assert.deepEqual(shipmeCarryMsg([event(), event({ id: '2', bl: 'AMP2', boxes: 3 })]), {
    title: 'แพลนลากตู้ KOLA', body: '🟠 SHIPME แจ้งตกค้าง 2 BL · 5 ตู้ จาก 23/12 → ลาก 24/12 (ตรวจปล่อยไม่สำเร็จ) — กดรับทราบที่หน้ากลาง', date: '2026-12-23' });
  assert.equal(shipmeCarryMsg([event({ kind: 'undo', fromDate: '2026-12-24', toDate: '2026-12-23' })]).body, '↩️ SHIPME ยกเลิกตกค้าง 1 BL · 2 ตู้ กลับไปลาก 23/12 — กดรับทราบที่หน้ากลาง');
}

console.log('✓ ตู้ตกค้าง: ประวัติ · เหตุการณ์จาก SHIPME · รับทราบ · รายงานกลับ · ดึงชีตซ้ำ · ข้อความ');
