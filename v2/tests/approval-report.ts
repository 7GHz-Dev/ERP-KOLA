/**
 * รายงานอนุมัติ / แก้ไข — เทียบก่อน/หลังแก้ และจับคู่คำขอชื่อกับผลตัดสิน
 * รัน: npm run test:report
 */
import assert from 'node:assert/strict';
import { diffSnapshots, nameHistory, readChanges, type LogRow } from '../src/lib/approval-report';

// ---------- ก่อน/หลังแก้ ----------
const snap = (eta: string, rows: Array<[string, string]>) =>
  ({ fields: [['ETA', eta], ['Vessel', 'A']] as Array<[string, string]>, rows: rows.map(([id, value]) => ({ id, label: 'ตู้', value })) });
assert.deepEqual(diffSnapshots(snap('01/12', [['1', 'X']]), snap('01/12', [['1', 'X']])), []);
assert.deepEqual(diffSnapshots(snap('01/12', [['1', 'X'], ['2', 'Y']]), snap('05/12', [['1', 'Z'], ['3', 'N']])), [
  ['ETA', '01/12', '05/12'], ['ตู้', 'X', 'Z'], ['ตู้', '', 'N'], ['ตู้', 'Y', ''],
]);
assert.equal(readChanges('{"demDays":3,"boxes":null}'), null, 'แถวรุ่นเก่า');
assert.equal(readChanges('ไม่ใช่ JSON'), null);
assert.deepEqual(readChanges('{"changes":[["ETA","a","b"],["พัง"]]}'), [['ETA', 'a', 'b']]);

// ---------- ประวัติชื่อ ----------
let clock = 0;
const log = (action: string, who: string, detail: object, entityId = 'M1'): LogRow =>
  ({ action, who, entityId, entityType: 'shippers', detail: JSON.stringify(detail), at: `t${clock += 1}` });

const [fixed] = nameHistory([
  log('REQUEST_MASTER', 'paint', { name: 'ABCC' }),
  log('REQUEST_MASTER', 'อีกคน', { name: 'ABCC' }),
  log('APPROVED_MASTER', 'fah', { name: 'ABC', asked: 'ABCC' }),
]);
assert.deepEqual([fixed.asked, fixed.name, fixed.createdBy, fixed.result, fixed.decidedBy], ['ABCC', 'ABC', 'paint', 'APPROVED', 'fah']);
assert.deepEqual(fixed.edits.map((e) => [e.by, e.before, e.after]), [['fah', 'ABCC', 'ABC']]);

const again = nameHistory([
  log('REQUEST_MASTER', 'paint', { name: 'X' }), log('REJECTED_MASTER', 'nam', { name: 'X', reason: 'ซ้ำ' }),
  log('REQUEST_MASTER', 'paint', { name: 'X' }),
]);
assert.deepEqual(again.map((r) => [r.result, r.reason]), [['REJECTED', 'ซ้ำ'], ['PENDING', '']], 'ขอใหม่หลังไม่ผ่าน = คนละแถว');

const [taken] = nameHistory([log('REQUEST_MASTER', 'paint', { name: 'Y' }), log('CREATE_MASTER', 'fah', { name: 'Y' })]);
assert.deepEqual([taken.result, taken.decidedBy, taken.createdBy], ['APPROVED', 'fah', 'paint'], 'Senior เพิ่มชื่อที่ขอค้างอยู่');

const [direct] = nameHistory([log('CREATE_MASTER', 'fah', { name: 'Z' }), log('UPDATE_MASTER', 'boss', { name: 'ZZ', before: 'Z', isActive: true })]);
assert.deepEqual([direct.result, direct.createdBy, direct.name, direct.edits.length], ['DIRECT', 'fah', 'ZZ', 1]);

const legacy = nameHistory([
  log('UPDATE_MASTER', 'boss', { name: 'Q' }, 'M2'), log('UPDATE_MASTER', 'boss', { name: 'Q', before: 'Q', isActive: true }, 'M2'),
  log('UPDATE_MASTER', 'boss', { name: 'Q2', before: 'Q', isActive: true }, 'M2'),
]);
assert.deepEqual(legacy.map((r) => [r.result, r.asked, r.name]), [['EDITED', 'Q', 'Q2']], 'บันทึกโดยไม่เปลี่ยนชื่อไม่นับ');

console.log('approval-report ผ่าน');
