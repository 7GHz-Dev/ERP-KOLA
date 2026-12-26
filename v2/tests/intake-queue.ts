/**
 * คิวไฟล์ของหน้ารับงาน (Arrival notice upload) — ลำดับการอ่านและการไปใบถัดไป
 * รัน: npm run test:intake
 */
import assert from 'node:assert/strict';
import { emptyQueue, intakeQueue, type QueueEvent, type QueueFile, type QueueState } from '../src/lib/intake-queue';

const file = (name: string): QueueFile => ({ name, size: 1, lastModified: 1 });
const run = (events: QueueEvent<QueueFile>[], from: QueueState<QueueFile> = emptyQueue) =>
  events.reduce((s, e) => intakeQueue(s, e), from);
const reads = (s: QueueState<QueueFile>) => s.items.map((i) => i.read).join(' ');

const three = run([{ type: 'add', files: [file('a'), file('b'), file('c')] }]);
assert.equal(three.activeId, 1, 'เลือกไฟล์แล้วเปิดใบแรก');
assert.equal(reads(three), 'reading wait wait', 'อ่านทีละใบ');

const jumped = run([{ type: 'skip' }, { type: 'skip' }, { type: 'read', id: 1, found: true }], three);
assert.equal(reads(jumped), 'found wait reading', 'ใบที่เปิดอยู่ได้อ่านก่อน');
assert.equal(reads(run([{ type: 'read', id: 3, found: false }], jumped)), 'found reading empty');

const saved = run([{ type: 'saved', id: 1, jobNo: 'J1' }], three);
assert.equal(saved.activeId, 2, 'บันทึกแล้วไปใบถัดไป');
assert.equal(run([{ type: 'skip' }, { type: 'skip' }], saved).activeId, 2, 'ข้ามวนเฉพาะใบที่ยังไม่บันทึก');

const skipped = run([{ type: 'skip' }, { type: 'skip' }, { type: 'saved', id: 3, jobNo: 'J3' }], three);
assert.equal(skipped.activeId, 1, 'บันทึกใบท้ายแล้ววนกลับไปใบที่ข้ามไว้');
assert.equal(run([{ type: 'skip' }, { type: 'saved', id: 1, jobNo: 'J1' }], three).activeId, 2,
  'ข้ามไปใบอื่นระหว่างรอบันทึก ไม่ดึงกลับ');

const removed = run([{ type: 'remove', id: 1 }], three);
assert.equal(removed.activeId, 2);
assert.equal(reads(removed), 'reading wait', 'เอาใบที่กำลังอ่านออก ใบถัดไปได้อ่านต่อ');

assert.equal(run([{ type: 'add', files: [file('b'), file('d')] }], three).items.length, 4, 'ไฟล์เดิมไม่เพิ่มซ้ำ');
assert.equal(run([{ type: 'add', files: [file('d')] }], three).activeId, 1, 'เพิ่มไฟล์ไม่เปลี่ยนใบที่เปิดอยู่');

const last = run([{ type: 'saved', id: 1, jobNo: 'J1' }, { type: 'saved', id: 2, jobNo: 'J2' }, { type: 'skip' }], three);
assert.equal(last.activeId, 3, 'เหลือใบเดียว ข้ามแล้วอยู่ที่เดิม');
assert.equal(run([{ type: 'skip' }]).activeId, null, 'คิวว่างข้ามไม่ได้');

const done = run([1, 2, 3].map((id) => ({ type: 'saved', id, jobNo: `J${id}` })), three);
assert.equal(done.activeId, null, 'ครบทุกใบ');
const fresh = run([{ type: 'add', files: [file('a')] }], done);
assert.deepEqual(fresh.items.map((i) => i.id), [4], 'เลือกใหม่หลังครบ = เริ่มชุดใหม่');
assert.equal(fresh.activeId, 4);

console.log('intake-queue: ผ่านทั้งหมด');
