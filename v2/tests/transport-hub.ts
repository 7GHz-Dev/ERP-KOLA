import assert from 'node:assert/strict';
import type { TrPreviewRow, TrRow } from '../src/lib/transport-request/parse';
import type { DestState, RoundStatus } from '../src/lib/transport-request/rounds';
import type { Change, RowState, SentRow } from '../src/lib/transport-request/sent';
import { ackMsg, ackText, cancelMsg, confirmMsg, deleteMsg, failedMsg, intakeMsg } from '../src/lib/transport-request/hub-text';
import { cleanSubscription, pushPayload } from '../src/lib/push/plan-push-shape';
import {
  cancelChanges, cancelSettled, confirmChanges, hubCurrent, hubFinder, menuStates, menuTab, menuWarn, planIntake, planJobDrift, rowValues, STATUS_LABEL,
  type HubMark, type HubRow, type HubStatus, type PendingEdit,
} from '../src/lib/transport-request/hub';

/**
 * หน้ากลางแพลนลากตู้ — กติกาสถานะ Waiting → Confirmed → Request Cancellation (hub.ts)
 * สเปก: docs/superpowers/specs/2026-12-08-plan-hub-design.md (root ของ repo) ตาราง "การเปลี่ยนสถานะ"
 * เมนูส่ง / งาน KOLA ป้อนเข้าหน้ากลางเท่านั้น — ของที่ไปปลายทางเกิดจาก confirmChanges / cancelChanges
 */

const row = (over: Partial<TrRow> = {}): TrPreviewRow => ({
  line: 1, eta: '2026-12-08', kind: '', transportDate: '2026-12-10', customer: 'ABC CO.', quantity: 1,
  bl: 'AMP1', containers: ['TCLU1111111'], vessel: 'CNC', vesselName: 'CNC SATURN', port: 'A0',
  source: 'MAESOT FREEZONE', jobId: 'J1', jobNo: 'KOLA-1', doComplete: false, warnings: [], error: '', ...over,
});
const hub = (status: HubStatus, over: Partial<HubRow> = {}): HubRow => ({
  blKey: 'AMP1', bl: 'AMP1', source: 'MAESOT FREEZONE', transportDate: '2026-12-10', eta: '2026-12-08', customer: 'ABC CO.',
  containers: ['TCLU1111111'], quantity: 1, vessel: 'CNC', vesselName: 'CNC SATURN', port: 'A0', jobId: 'J1',
  sheetCustomer: null, weightKg: null, destination: null, sentAt: '2026-12-09T03:00:00.000Z', sentBy: 'NAMKANG',
  status, pending: null, missing: false, cancelReason: '', cancelBatchId: null, ...over,
});
const pend = (over: Partial<TrRow>, fields: PendingEdit['fields']): PendingEdit => ({ values: rowValues(row(over)), fields, at: '', by: '' });
const mapOf = (...rows: HubRow[]) => new Map(rows.map((r) => [r.blKey, r]));

assert.deepEqual(STATUS_LABEL, { waiting: 'Waiting', confirmed: 'Confirmed', cancel_requested: 'Request Cancellation' });

// ================= เมนูส่ง → หน้ากลาง (planIntake) =================

// ---- BL ยังไม่มีในหน้ากลาง → Waiting ----
{
  const it = planIntake([row({ bl: 'NEW1' })], new Map(), []);
  assert.deepEqual(it.upserts.map((u) => [u.blKey, u.isNew]), [['NEW1', true]]);
  assert.deepEqual([it.summary.added, it.summary.dates], [1, ['2026-12-10']]);
  assert.equal(it.pendings.length, 0);
}

// ---- แถวที่มีข้อผิดพลาดไม่เข้าหน้ากลาง ----
assert.equal(planIntake([{ ...row({ bl: 'BAD1' }), error: 'ไม่มีวันที่ TRANSPORT' }], new Map(), []).upserts.length, 0);

// ---- Waiting + ค่าต่าง → แก้ค่าในหน้ากลางทันที (ไม่ใช่การแก้ไขที่รอ) ----
{
  const it = planIntake([row({ port: 'B4' })], mapOf(hub('waiting')), []);
  assert.deepEqual(it.upserts.map((u) => [u.blKey, u.isNew, u.values.port]), [['AMP1', false, 'B4']]);
  assert.deepEqual([it.summary.edited, it.summary.added, it.pendings.length], [1, 0, 0]);
}

// ---- Waiting + เหมือนเดิม → ไม่มีอะไร ----
{
  const it = planIntake([row()], mapOf(hub('waiting')), []);
  assert.deepEqual([it.upserts.length, it.summary.edited], [0, 0]);
}

// ---- Confirmed + ค่าต่าง → แก้ไขรอคอนเฟิร์ม (ค่าของแถวคงเดิม = ค่าที่ปลายทางถือ) ----
{
  const it = planIntake([row({ port: 'B4' })], mapOf(hub('confirmed')), []);
  assert.equal(it.upserts.length, 0);
  assert.deepEqual(it.pendings.map((p) => [p.blKey, p.pending?.fields, p.pending?.values.port]), [['AMP1', { port: ['A0', 'B4'] }, 'B4']]);
  assert.equal(it.summary.pending, 1);
}

// ---- Confirmed ที่มีการแก้ไขรอ แล้วชีตกลับมาเท่าเดิม → ล้างการแก้ไขที่รอ ----
{
  const it = planIntake([row()], mapOf(hub('confirmed', { pending: pend({ port: 'B4' }, { port: ['A0', 'B4'] }) })), []);
  assert.deepEqual(it.pendings, [{ blKey: 'AMP1', pending: null }]);
  assert.deepEqual(it.present, ['AMP1']);
}

// ---- Confirmed ที่การแก้ไขที่รอเหมือนรอบก่อน → ไม่นับ / ไม่แจ้งซ้ำ ----
{
  const it = planIntake([row({ port: 'B4' })], mapOf(hub('confirmed', { pending: pend({ port: 'B4' }, { port: ['A0', 'B4'] }) })), []);
  assert.deepEqual([it.pendings.length, it.summary.pending], [0, 0]);
}

// ---- Confirmed เลื่อนวันในชีต → แก้ไขรอคอนเฟิร์ม (ยังไม่ย้าย) ----
{
  const it = planIntake([row({ transportDate: '2026-12-11' })], mapOf(hub('confirmed')), []);
  assert.deepEqual(it.pendings[0].pending?.fields, { transportDate: ['2026-12-10', '2026-12-11'] });
  assert.deepEqual(it.summary.dates, ['2026-12-10', '2026-12-11']);
}

// ---- ขอยกเลิกอยู่ → เมนูไม่รับ ----
{
  const it = planIntake([row({ line: 7, port: 'B4' })], mapOf(hub('cancel_requested')), []);
  assert.deepEqual(it.blocked, [{ line: 7, bl: 'AMP1' }]);
  assert.deepEqual([it.upserts.length, it.pendings.length], [0, 0]);
}

// ---- ลดออกจากแพลน: Waiting ลบ · Confirmed ติดป้าย "ไม่อยู่ในชีตแล้ว" · ขอยกเลิกอยู่ไม่แตะ ----
{
  const it = planIntake([], mapOf(hub('waiting', { bl: 'W1', blKey: 'W1' }), hub('confirmed'), hub('cancel_requested', { bl: 'C1', blKey: 'C1' })),
    ['W1', 'AMP1', 'C1', 'NOPE']);
  assert.deepEqual([it.deletes, it.missing], [['W1'], ['AMP1']]);
  assert.deepEqual([it.summary.removed, it.summary.missing], [1, 1]);
}
// ติดป้ายไว้แล้ว → ไม่นับซ้ำ · กลับมาอยู่ในชีต → present (เอาป้ายออก)
assert.equal(planIntake([], mapOf(hub('confirmed', { missing: true })), ['AMP1']).summary.missing, 0);
assert.deepEqual(planIntake([row()], mapOf(hub('confirmed', { missing: true })), []).present, ['AMP1']);

// ---- BL ที่ติ๊กลดออกไม่ถูกส่งเข้ามาในรอบเดียวกัน ----
assert.equal(planIntake([row({ port: 'B4' })], mapOf(hub('waiting')), ['AMP1']).upserts.length, 0);

// ---- BL เดียวกันสองวันลากในรอบเดียว → หน้ากลางรับแถวแรก ที่เหลือรายงานกลับ ----
{
  const it = planIntake([row({ bl: 'DUP1', line: 1 }), row({ bl: 'DUP1', line: 2, transportDate: '2026-12-11' })], new Map(), []);
  assert.deepEqual(it.upserts.map((u) => u.values.transportDate), ['2026-12-10']);
  assert.deepEqual(it.dupes, [{ line: 2, bl: 'DUP1' }]);
}

// ---- Review Focus 5: แถวจากรูป / วางข้อความ (ไม่มี CUSTOMER / WEIGHT / ท่าส่งออก) ----
{
  const remembered = hub('confirmed', { destination: 'แม่สาย', sheetCustomer: 'AOM', weightKg: '40180' });
  const it = planIntake([row()], mapOf(remembered), []);
  assert.equal(it.pendings.length, 0, 'ไม่รู้ค่า ≠ แก้ไข');
  const v = rowValues(row(), remembered);
  assert.deepEqual([v.destination, v.sheetCustomer, v.weightKg], ['แม่สาย', 'AOM', '40180'], 'คงค่าที่จำไว้');
}
// แถวจากชีตที่รู้ค่า → เก็บค่าของชีต
assert.deepEqual(
  (({ destination, sheetCustomer, weightKg }) => [destination, sheetCustomer, weightKg])(rowValues(row({ destination: 'ท่า 18 แม่สอด', sheetCustomer: ' AOM ', weightKg: 40180 }))),
  ['ท่า 18 แม่สอด', 'AOM', '40180']);
// Confirmed ที่ยังไม่เคยจำค่า (แถวเก่า) แล้วชีตมีค่า → เติมเงียบ ๆ ไม่ใช่การแก้ไขที่รอ
{
  const it = planIntake([row({ destination: 'ท่า 18 แม่สอด', sheetCustomer: 'AOM' })], mapOf(hub('confirmed')), []);
  assert.equal(it.pendings.length, 0);
  assert.deepEqual(it.fills, [{ blKey: 'AMP1', values: { sheetCustomer: 'AOM', destination: 'ท่า 18 แม่สอด' } }]);
  assert.equal(it.summary.pending, 0);
}

// ---- งาน KOLA เปลี่ยนเลข BL แล้ว (แก้ไขรอคอนเฟิร์ม) — เมนูส่งมาด้วยเลขใหม่ ต้องเจอแถวเดิม ไม่เข้าเป็น BL ใหม่ซ้ำ ----
{
  const renaming = hub('confirmed', { pending: pend({ bl: 'AMP1X' }, { bl: ['AMP1', 'AMP1X'] }) });
  const it = planIntake([row({ bl: 'AMP1X' })], mapOf(renaming), []);
  assert.deepEqual([it.upserts.length, it.pendings.length, it.summary.added], [0, 0, 0]);
  assert.deepEqual(it.present, ['AMP1']);
  // ชีตเปลี่ยนท่าเพิ่ม → การแก้ไขที่รอมีทั้งเลข BL และท่า
  const more = planIntake([row({ bl: 'AMP1X', port: 'B4' })], mapOf(renaming), []);
  assert.deepEqual(more.pendings[0].pending?.fields, { bl: ['AMP1', 'AMP1X'], port: ['A0', 'B4'] });
  assert.equal(more.pendings[0].blKey, 'AMP1');
}

// ================= งาน KOLA แก้เลข BL / เลขตู้ (planJobDrift) =================
{
  const jobs = new Map([['J1', { blNo: 'AMP1X', containers: ['TCLU1111111'] }]]);
  // Waiting: เปลี่ยนเลข BL → ย้ายคีย์ในหน้ากลางทันที
  const w = planJobDrift([hub('waiting')], jobs);
  assert.deepEqual(w.upserts.map((u) => [u.blKey, u.prevKey, u.values.bl, u.isNew]), [['AMP1X', 'AMP1', 'AMP1X', false]]);
  // Confirmed: เป็นการแก้ไขที่รอ (แถวยังอยู่ใต้เลข BL ที่ปลายทางถือ)
  const c = planJobDrift([hub('confirmed')], jobs);
  assert.deepEqual(c.pendings.map((p) => [p.blKey, p.pending?.fields, p.pending?.values.bl]), [['AMP1', { bl: ['AMP1', 'AMP1X'] }, 'AMP1X']]);
  // ขอยกเลิกอยู่: ไม่แตะ
  const x = planJobDrift([hub('cancel_requested')], jobs);
  assert.deepEqual([x.upserts.length, x.pendings.length], [0, 0]);
}
{
  // Confirmed: ตู้เปลี่ยน → fields.containers + จำนวนตู้
  const jobs = new Map([['J1', { blNo: 'AMP1', containers: ['TCLU1111111', 'TGHU2222222'] }]]);
  const c = planJobDrift([hub('confirmed')], jobs);
  assert.deepEqual(c.pendings[0].pending?.fields, { containers: ['TCLU1111111', 'TCLU1111111, TGHU2222222'], quantity: ['1', '2'] });
  // มีการแก้ไขจากชีตรออยู่ (ท่า) → รวมกับของงาน KOLA ไม่ทับกัน
  const both = planJobDrift([hub('confirmed', { pending: pend({ port: 'B4' }, { port: ['A0', 'B4'] }) })], jobs);
  assert.deepEqual(Object.keys(both.pendings[0].pending?.fields ?? {}).sort(), ['containers', 'port', 'quantity']);
  // งานตรงกับแพลนแล้ว → ไม่มีอะไร
  assert.equal(planJobDrift([hub('confirmed')], new Map([['J1', { blNo: 'AMP1', containers: ['TCLU1111111'] }]])).pendings.length, 0);
}

// ================= กด Confirm ที่หน้ากลาง (confirmChanges) =================
{
  const c = confirmChanges([hub('waiting', { bl: 'W1', blKey: 'W1', sheetCustomer: 'AOM', weightKg: '40180', destination: 'แม่สาย' })]);
  assert.deepEqual(c.changes.map((x) => [x.action, x.bl, x.boxes, x.customer, x.port]), [['add', 'W1', 1, 'ABC CO.', 'A0']]);
  assert.deepEqual([c.merged[0].bl, c.merged[0].sheetCustomer, c.merged[0].weightKg, c.merged[0].destination, c.merged[0].jobId],
    ['W1', 'AOM', 40180, 'แม่สาย', 'J1']);
  assert.equal(c.skipped.length, 0);
}
{
  // Confirmed + แก้ไขรอ (เลื่อนวัน) → move จากวันที่ปลายทางถือ
  const c = confirmChanges([hub('confirmed', { pending: pend({ transportDate: '2026-12-11' }, { transportDate: ['2026-12-10', '2026-12-11'] }) })]);
  assert.deepEqual([c.changes[0].action, c.changes[0].fromDate, c.changes[0].transportDate, c.merged[0].transportDate],
    ['move', '2026-12-10', '2026-12-11', '2026-12-11']);
}
{
  // Confirmed + แก้ไขรอ (เปลี่ยนเลข BL) → edit ที่บอกเลขเดิม
  const c = confirmChanges([hub('confirmed', { pending: pend({ bl: 'AMP1X' }, { bl: ['AMP1', 'AMP1X'] }) })]);
  assert.deepEqual([c.changes[0].action, c.changes[0].blKey, c.changes[0].prevBlKey, c.changes[0].prevBl], ['edit', 'AMP1X', 'AMP1', 'AMP1']);
}
{
  // หลาย BL ในครั้งเดียว: line ของ merged ไม่ซ้ำ · แถวที่ Confirm ไม่ได้รายงานกลับ
  const c = confirmChanges([hub('waiting', { bl: 'W1', blKey: 'W1' }), hub('waiting', { bl: 'W2', blKey: 'W2' }), hub('confirmed'),
    hub('cancel_requested', { bl: 'C1', blKey: 'C1' })]);
  assert.deepEqual(c.merged.map((m) => m.line), [1, 2]);
  assert.deepEqual(c.skipped, [
    { bl: 'AMP1', reason: 'Confirmed แล้ว ไม่มีการแก้ไขที่รอ' }, { bl: 'C1', reason: 'ขอยกเลิกอยู่ — รอปลายทางยืนยัน' },
  ]);
}

// ================= กด Request Cancellation (cancelChanges) =================
{
  // Review Focus 3: แถวที่มีการแก้ไขรอ (เปลี่ยนเลข BL) → รายการ "ลด" ใช้เลขที่ปลายทางถืออยู่
  const c = cancelChanges([hub('confirmed', { pending: pend({ bl: 'AMP1X', transportDate: '2026-12-11' }, { bl: ['AMP1', 'AMP1X'] }) })]);
  assert.deepEqual(c.changes.map((x) => [x.action, x.bl, x.blKey, x.transportDate, x.boxes]), [['remove', 'AMP1', 'AMP1', '2026-12-10', 1]]);
  const s = cancelChanges([hub('waiting', { bl: 'W1', blKey: 'W1' }), hub('cancel_requested', { bl: 'C1', blKey: 'C1' })]);
  assert.equal(s.changes.length, 0);
  assert.deepEqual(s.skipped, [{ bl: 'W1', reason: 'ยังไม่ได้ Confirm — ลบได้เลย' }, { bl: 'C1', reason: 'ขอยกเลิกไปแล้ว' }]);
}

// ================= ปลายทางยืนยันยกเลิกครบหรือยัง (cancelSettled) =================
{
  const d = (state: DestState) => ({ state, detail: '', ackedAt: null, ackedBy: '' });
  const st = (shipme: DestState, ttn: DestState): RoundStatus => ({ batchId: 'X', shipme: d(shipme), ttn: d(ttn) });
  assert.equal(cancelSettled(st('acked', 'acked')), true);
  assert.equal(cancelSettled(st('acked', 'none')), true, 'Review Focus 2: ปลายทางที่ไม่เคยได้ BL ไม่ต้องรอ');
  assert.equal(cancelSettled(st('none', 'acked')), true);
  assert.equal(cancelSettled(st('none', 'none')), true, 'ไม่มีปลายทางไหนได้ BL นี้เลย');
  assert.equal(cancelSettled(st('acked', 'pending')), false);
  assert.equal(cancelSettled(st('failed', 'acked')), false);
  assert.equal(cancelSettled(st('queued', 'none')), false);
  assert.equal(cancelSettled(undefined), false, 'ไม่พบรอบ = ยังไม่ลบ');
}

// ================= ข้อความ Web push (hub-text.ts) — 1 เหตุการณ์ = 1 แจ้งเตือน =================
{
  const ch = (action: Change['action'], over: Partial<Change> = {}): Change => ({
    action, blKey: 'AMP0572751A', bl: 'AMP0572751A', source: 'MAESOT FREEZONE', transportDate: '2026-12-10', fromDate: '', fields: {},
    boxes: 1, customer: 'ABC CO.', port: 'A0', ...over,
  });
  // กดส่งที่เมนู
  const intake = intakeMsg({ added: 5, edited: 0, pending: 2, missing: 1, removed: 0, dates: ['2026-12-10'] });
  assert.deepEqual(intake, { title: 'แพลนลากตู้ KOLA', body: 'แพลน 10/12 — งานใหม่ 5 BL (Waiting) · แก้ไขรอคอนเฟิร์ม 2 · ไม่อยู่ในชีตแล้ว 1', date: '2026-12-10' });
  assert.equal(intakeMsg({ added: 0, edited: 0, pending: 0, missing: 0, removed: 0, dates: [] }), null, 'ไม่มีอะไรเปลี่ยน = ไม่แจ้ง');
  assert.deepEqual((({ body, date }) => [body, date])(intakeMsg({ added: 1, edited: 2, pending: 0, missing: 0, removed: 3, dates: ['2026-12-10', '2026-12-11'] })!),
    ['แพลนลากตู้ — งานใหม่ 1 BL (Waiting) · แก้ไข 2 BL · ลดออก 3 BL', ''], 'หลายวันลาก = ไม่ระบุวัน');
  // ลบ Waiting
  assert.equal(deleteMsg([{ bl: 'A', transportDate: '2026-12-10' }, { bl: 'B', transportDate: '2026-12-10' }]).body, '🗑 ลบออกจากแพลน 10/12: 2 BL (ยังไม่ได้ Confirm)');
  // Confirm
  const fourAdds = [ch('add', { bl: 'A1', boxes: 3 }), ch('add', { bl: 'A2', boxes: 2 }), ch('add', { bl: 'A3', boxes: 2 }), ch('add', { bl: 'A4', boxes: 2 })];
  assert.equal(confirmMsg(fourAdds, ['shipme', 'ttn']).body, '✅ Confirmed 4 BL · 9 ตู้ วันลาก 10/12 — รอ SHIPME · TTN รับทราบ');
  assert.equal(confirmMsg(fourAdds, ['shipme', 'ttn']).date, '2026-12-10');
  assert.equal(confirmMsg(fourAdds, []).body, '✅ Confirmed 4 BL · 9 ตู้ วันลาก 10/12');
  // Confirm การแก้ไข
  const editChange = ch('edit', { fields: { port: ['A0', 'B4'] } });
  const moveChange = ch('move', { bl: 'MV1', fromDate: '2026-12-09', fields: { transportDate: ['2026-12-09', '2026-12-10'] } });
  assert.equal(confirmMsg([editChange, moveChange], []).body, '✏️ แก้ไขแพลน 10/12: ABC CO. — AMP0572751A ท่า A0 → B4 · เลื่อนวัน 1 BL');
  assert.equal(confirmMsg([editChange, { ...editChange, bl: 'E2' }], ['ttn']).body, '✏️ แก้ไขแพลน 10/12: แก้ไข 2 BL — รอ TTN รับทราบ');
  assert.equal(confirmMsg([fourAdds[0], moveChange], []).body, '✅ Confirmed 1 BL · 3 ตู้ วันลาก 10/12\n✏️ แก้ไขแพลน 10/12: เลื่อนวัน 1 BL');
  // Request Cancellation
  assert.equal(cancelMsg([ch('remove')], 'ลูกค้าเลื่อน').body, '⚠️ ขอยกเลิก 1 BL วันลาก 10/12: ABC CO. — AMP0572751A (ลูกค้าเลื่อน)');
  assert.equal(cancelMsg([ch('remove'), ch('remove', { bl: 'R2', customer: '' })], '').body, '⚠️ ขอยกเลิก 2 BL วันลาก 10/12: ABC CO. — AMP0572751A · R2');
  // ปลายทางรับทราบ
  const ops = [{ action: 'add', bl: 'A1', transportDate: '2026-12-10' }, { action: 'edit', bl: 'A2', transportDate: '2026-12-10' }];
  assert.equal(ackMsg({ batchId: 'X', dest: 'shipme', by: 'PIM', detail: '', ops }).body, 'SHIPME รับทราบแล้ว 2 BL วันลาก 10/12');
  assert.equal(ackMsg({ batchId: 'X', dest: 'ttn', by: '', detail: 'คงไว้ 1 แถว', ops: [{ action: 'remove', bl: 'A1', transportDate: '2026-12-10' }] }).body,
    'TTN ยืนยันยกเลิกแล้ว 1 BL วันลาก 10/12 · คงไว้ 1 แถว');
  assert.deepEqual((({ body, date }) => [body, date])(ackMsg({ batchId: 'X', dest: 'shipme', by: '', detail: '', ops: [...ops, { action: 'add', bl: 'A3', transportDate: '2026-12-11' }] })),
    ['SHIPME รับทราบแล้ว 3 BL', '']);
  // ส่งไม่ถึง
  assert.equal(failedMsg('ttn').body, '❗ ส่งไม่ถึง ERP TTN — รอส่งใหม่');
}

// ================= Web push: รูปแบบที่รับ / ส่ง (plan-push-shape.ts) =================
{
  const good = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'BPk', auth: 'xyz' } };
  assert.deepEqual(cleanSubscription(good), { endpoint: good.endpoint, p256dh: 'BPk', auth: 'xyz' });
  assert.equal(cleanSubscription({ ...good, endpoint: 'http://insecure.example/x' }), null, 'ต้องเป็น https');
  assert.equal(cleanSubscription({ ...good, endpoint: `https://x.example/${'a'.repeat(1000)}` }), null, 'ยาวเกิน');
  assert.equal(cleanSubscription({ endpoint: good.endpoint, keys: { p256dh: 'BPk' } }), null, 'ไม่มี auth');
  assert.equal(cleanSubscription({ endpoint: good.endpoint, keys: { p256dh: 'x'.repeat(201), auth: 'a' } }), null);
  assert.equal(cleanSubscription(null), null);
  assert.equal(cleanSubscription('https://x'), null);
  // payload ที่ service worker ได้ — กดแล้วเปิดหน้ากลางที่วันลากนั้น
  assert.deepEqual(pushPayload({ title: 'แพลนลากตู้ KOLA', body: 'x', date: '2026-12-10' }, 'k'.repeat(24)),
    { title: 'แพลนลากตู้ KOLA', body: 'x', url: `/tr/plan/${'k'.repeat(24)}#d-2026-12-10` });
  assert.equal(pushPayload({ title: 't', body: 'x', date: '' }, 'abc').url, '/tr/plan/abc');
  // มีรอบรอรับทราบ → แจ้งเตือนมีปุ่ม "รับทราบและปรับแพลน" (service worker ใช้ key เรียก /api/tr/ack)
  assert.deepEqual(pushPayload({ title: 't', body: 'x', date: '', ack: true }, 'abc'), { title: 't', body: 'x', url: '/tr/plan/abc', ack: true, key: 'abc' });
}

// ---- ปุ่ม "รับทราบและปรับแพลน" บนการแจ้งเตือน (ผู้ใช้กำหนด 13 ธ.ค. 69) ----
{
  const add = { action: 'add', bl: 'B1', prevBl: '', transportDate: '2026-12-10', fromDate: '', customer: '', boxes: 1, fields: {} } as unknown as Change;
  assert.equal(confirmMsg([add], ['shipme', 'ttn']).ack, true, 'Confirm ที่ปลายทางได้รับ = มีปุ่ม');
  assert.equal(confirmMsg([add], []).ack, undefined, 'ส่งไม่ถึงปลายทางเลย = ไม่มีปุ่ม');
  assert.equal(cancelMsg([{ ...add, action: 'remove' } as Change], '', ['ttn']).ack, true);
  assert.equal(cancelMsg([{ ...add, action: 'remove' } as Change], '').ack, undefined);
  assert.equal(failedMsg('shipme').ack, undefined);

  assert.deepEqual(ackText([]), { ok: true, text: 'ไม่มีแพลนที่รอรับทราบ' });
  assert.deepEqual(ackText([
    { dest: 'shipme', ok: true, summaries: ['บันทึก 2', 'บันทึก 2', 'ลบ 1'], error: '', stuck: 0 },
    { dest: 'ttn', ok: true, summaries: ['งานใหม่ 3'], error: '', stuck: 1 },
  ]), { ok: true, text: '✅ SHIPME รับทราบ 3 รอบ — บันทึก 2 · ลบ 1\n✅ TTN รับทราบ 1 รอบ — งานใหม่ 3 · ส่งไม่ถึงอีก 1 รอบ (ระบบส่งใหม่ให้เอง)' });
  const bad = ackText([{ dest: 'ttn', ok: false, summaries: [], error: 'ติดต่อ ERP TTN ไม่ได้', stuck: 0 }, { dest: 'shipme', ok: true, summaries: [], error: '', stuck: 2 }]);
  assert.equal(bad.ok, false);
  assert.equal(bad.text, '❗ TTN ปรับแพลนไม่สำเร็จ: ติดต่อ ERP TTN ไม่ได้\nSHIPME ไม่มีรอบที่รอรับทราบ · ส่งไม่ถึงอีก 2 รอบ (ระบบส่งใหม่ให้เอง)');
}

// ================= เมนูส่งเทียบกับหน้ากลาง (menuStates) =================

// ---- ค่าปัจจุบันของแถว = การแก้ไขที่รอ (ถ้ามี) · เลข BL ใหม่ของการแก้ไขที่รอหาแถวเดิมเจอ ----
{
  const renamed = hub('confirmed', { pending: pend({ bl: 'AMP1A', transportDate: '2026-12-12' }, { bl: ['AMP1', 'AMP1A'], transportDate: ['2026-12-10', '2026-12-12'] }) });
  const cur = hubCurrent(renamed);
  assert.deepEqual([cur.blKey, cur.bl, cur.transportDate, cur.sentBy], ['AMP1A', 'AMP1A', '2026-12-12', 'NAMKANG']);
  assert.equal(hubCurrent(hub('waiting')).blKey, 'AMP1');
  const find = hubFinder(mapOf(renamed));
  assert.equal(find('AMP1A')?.blKey, 'AMP1', 'เลขใหม่ → แถวเดิม');
  assert.equal(find('AMP1')?.blKey, 'AMP1');
  assert.equal(find('NOPE'), undefined);
}

// ---- สถานะของแถวเมนู: ยังไม่เข้า = new · เทียบกับค่าปัจจุบัน · ป้ายสถานะตามหน้ากลาง ----
{
  const pending = hub('confirmed', { blKey: 'AMP2', bl: 'AMP2', pending: pend({ bl: 'AMP2', port: 'KERRY' }, { port: ['A0', 'KERRY'] }) });
  const all = mapOf(hub('waiting'), pending, hub('cancel_requested', { blKey: 'AMP3', bl: 'AMP3' }), hub('confirmed', { blKey: 'AMP4', bl: 'AMP4', missing: true }));
  const m = menuStates([
    row({ line: 1, bl: 'NEW1' }), row({ line: 2, bl: 'AMP1', port: 'C3' }), row({ line: 3, bl: 'AMP2', port: 'KERRY' }),
    row({ line: 4, bl: 'AMP2', port: 'A0' }), row({ line: 5, bl: 'AMP3' }), row({ line: 6, bl: 'AMP4' }),
  ], all, ['AMP4', 'ZZZ']);
  assert.deepEqual(Object.fromEntries(Object.entries(m.states).map(([k, v]) => [k, v.kind])),
    { 1: 'new', 2: 'edit', 3: 'same', 4: 'edit', 5: 'same', 6: 'same' });
  assert.deepEqual(m.states[4].kind === 'edit' && m.states[4].fields, { port: ['KERRY', 'A0'] }, 'เทียบกับการแก้ไขที่รอ ไม่ใช่ค่าที่ปลายทางถือ');
  assert.deepEqual(m.hub, {
    AMP1: { status: 'waiting', pending: false, missing: false }, AMP2: { status: 'confirmed', pending: true, missing: false },
    AMP3: { status: 'cancel_requested', pending: false, missing: false }, AMP4: { status: 'confirmed', pending: false, missing: true },
  }, 'BL ที่ไม่มีในหน้ากลาง (NEW1 / ZZZ) ไม่มีป้าย');
}

// ---- เมนูส่งเลข BL ใหม่ของงานที่การแก้ไขยังรอ → ป้ายของแถวเดิมอยู่ใต้เลขที่เมนูใช้ ----
{
  const renamed = hub('confirmed', { pending: pend({ bl: 'AMP1A' }, { bl: ['AMP1', 'AMP1A'] }) });
  const m = menuStates([row({ bl: 'AMP1A' })], mapOf(renamed), []);
  assert.equal(m.states[1].kind, 'same');
  assert.deepEqual(m.hub, { AMP1A: { status: 'confirmed', pending: true, missing: false } });
}

console.log('transport-hub: PASS');

// ---- แท็บของเมนูส่ง: ยังไม่ส่งตารางกลาง / Waiting / Complete (ผู้ใช้กำหนด 13 ธ.ค. 69) ----
{
  const sent = {} as SentRow;
  const same = { kind: 'same', sent } as RowState, edited = { kind: 'edit', sent, fields: { port: ['A', 'B'] } } as RowState;
  const mk = (status: 'waiting' | 'confirmed' | 'cancel_requested', more: Partial<HubMark> = {}): HubMark => ({ status, pending: false, missing: false, ...more });
  assert.equal(menuTab(undefined, undefined), 'unsent', 'ยังไม่ได้เทียบ');
  assert.equal(menuTab({ kind: 'new' }, undefined), 'unsent');
  assert.equal(menuTab(edited, mk('confirmed')), 'unsent', 'ชีตเปลี่ยนยังไม่ส่ง');
  assert.equal(menuTab(same, mk('confirmed', { missing: true })), 'unsent', 'กลับมาอยู่ในชีต ต้องส่งเอาป้ายออก');
  assert.equal(menuTab(same, mk('waiting')), 'waiting');
  assert.equal(menuTab(same, mk('confirmed', { pending: true })), 'waiting', 'แก้ไขรอคอนเฟิร์ม');
  assert.equal(menuTab(same, mk('confirmed')), 'complete');
  assert.equal(menuTab(edited, mk('cancel_requested')), 'cancel');
  assert.equal(menuTab(undefined, mk('confirmed'), { removing: true }), 'unsent', 'ติ๊กลดออกยังไม่ส่ง');
  assert.equal(menuTab(undefined, mk('confirmed', { missing: true }), { removing: true }), 'complete', 'ติดป้ายไปแล้ว');
  assert.equal(menuTab(undefined, mk('waiting'), { removing: false }), 'waiting');
  assert.equal(menuWarn('complete', mk('confirmed')), false);
  assert.equal(menuWarn('complete', mk('confirmed', { missing: true })), true, 'Confirmed แต่ไม่อยู่ในชีต');
  assert.equal(menuWarn('waiting', mk('waiting')), true);
}
