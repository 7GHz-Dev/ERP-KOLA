/**
 * คิวไฟล์ของหน้ารับงาน (Arrival notice upload) — ลำดับการอ่านและการไปใบถัดไป
 * รัน: npm run test:intake
 */
import assert from 'node:assert/strict';
import { emptyQueue, intakeQueue, type QueueEvent, type QueueFile, type QueueState } from '../src/lib/intake-queue';
import { averageWeight } from '../src/lib/intake-checks';
import { PENDING_PREFIX, readNameRequest, writeNameRequest } from '../src/lib/name-request';

const file = (name: string): QueueFile => ({ name, size: 1, lastModified: 1 });
const run = (events: QueueEvent<QueueFile>[], from: QueueState<QueueFile> = emptyQueue) =>
  events.reduce((s, e) => intakeQueue(s, e), from);
const reads = (s: QueueState<QueueFile>) => s.items.map((i) => i.read).join(' ');

const three = run([{ type: 'add', files: [file('a'), file('b'), file('c')] }]);
assert.equal(three.activeId, 1, 'เลือกไฟล์แล้วเปิดใบแรก');
assert.equal(reads(three), 'reading wait wait', 'อ่านทีละใบ');

assert.equal(reads(run([{ type: 'read', id: 1, found: true }], three)), 'found reading wait', 'อ่านใบถัดไปรอไว้');

const saved = run([{ type: 'saved', id: 1, jobNo: 'J1' }], three);
assert.equal(saved.activeId, 2, 'บันทึกแล้วไปใบถัดไป');
assert.equal(reads(run([{ type: 'saved', id: 1, jobNo: 'J1' }, { type: 'read', id: 1, found: false }], three)), 'empty reading wait');

const later = run([{ type: 'later', id: 1 }], three);
assert.equal(later.activeId, 2, 'รออนุมัติชื่อ ไปทำใบถัดไปก่อน');
const back = run([2, 3].map((id) => ({ type: 'saved', id, jobNo: `J${id}` })), later);
assert.equal(back.activeId, 1, 'ทำใบอื่นครบแล้วกลับมาใบที่รอไว้');
assert.equal(run([{ type: 'later', id: 3 }], run([{ type: 'later', id: 2 }, { type: 'later', id: 1 }], three)).activeId, 2, 'รออยู่ทุกใบ วนกลับใบแรกที่รอ');

const removed = run([{ type: 'remove', id: 1 }], three);
assert.equal(removed.activeId, 2);
assert.equal(reads(removed), 'reading wait', 'เอาใบที่กำลังอ่านออก ใบถัดไปได้อ่านต่อ');

assert.equal(run([{ type: 'add', files: [file('b'), file('d')] }], three).items.length, 4, 'ไฟล์เดิมไม่เพิ่มซ้ำ');
assert.equal(run([{ type: 'add', files: [file('d')] }], three).activeId, 1, 'เพิ่มไฟล์ไม่เปลี่ยนใบที่เปิดอยู่');

const done = run([1, 2, 3].map((id) => ({ type: 'saved', id, jobNo: `J${id}` })), three);
assert.equal(done.activeId, null, 'ครบทุกใบ');
const fresh = run([{ type: 'add', files: [file('a')] }], done);
assert.deepEqual(fresh.items.map((i) => i.id), [4], 'เลือกใหม่หลังครบ = เริ่มชุดใหม่');
assert.equal(fresh.activeId, 4);

assert.equal(averageWeight('10,360', 1), '10360');
assert.equal(averageWeight(10000, 3), '3333.333', 'หารไม่ลงตัว ทศนิยม 3 ตำแหน่ง');
assert.equal(averageWeight('10360', 0), '10360', 'ยังไม่กรอกเลขตู้ นับเป็นตู้เดียว');
assert.equal(averageWeight('', 2), '');
assert.equal(averageWeight('ABC', 2), '');

const request = { nameRequest: 'PENDING' as const, by: 'U1', byName: 'PAINT', at: '2026-12-26' };
const value = writeNameRequest(request);
assert.ok(value.startsWith(PENDING_PREFIX), 'ค้นในฐานข้อมูลจากขึ้นต้นนี้');
assert.deepEqual(readNameRequest({ isActive: false, value }), request);
assert.equal(readNameRequest({ isActive: true, value }), null, 'เปิดใช้แล้วไม่ใช่คำขอ');
assert.equal(readNameRequest({ isActive: false, value: null }), null, 'ปิดใช้ด้วยเหตุอื่นไม่ใช่คำขอ');

console.log('intake-queue: ผ่านทั้งหมด');
