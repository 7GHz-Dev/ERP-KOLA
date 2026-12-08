import assert from 'node:assert/strict';
import { boardKey, boardPath, isBoardKey, planNextPath, settledWithin } from '../src/lib/transport-request/board';

/**
 * หน้ากลางแพลนลากตู้ (/tr/plan/<key>) — ลิงก์ลับคงที่ + ทางกลับหลังล็อกอิน (ข้อมูลของหน้า: tests/transport-hub-board.ts)
 */
const key = boardKey('x'.repeat(40));
assert.match(key, /^[0-9a-f]{24}$/);
assert.equal(boardKey('x'.repeat(40)), key, 'ลิงก์คงที่');
assert.notEqual(boardKey('y'.repeat(40)), key);
assert.equal(isBoardKey(key, 'x'.repeat(40)), true);
assert.equal(isBoardKey(key.slice(0, 23) + (key.endsWith('0') ? '1' : '0'), 'x'.repeat(40)), false);
assert.equal(isBoardKey('', 'x'.repeat(40)), false);
assert.equal(isBoardKey(key, ''), false, 'ไม่มี secret = เปิดไม่ได้');
assert.equal(boardPath('x'.repeat(40)), `/tr/plan/${key}`, 'ลิงก์ในเว็บเดียวกัน (ไม่มีโดเมน)');
assert.equal(boardPath('short'), '', 'secret สั้น = ไม่มีลิงก์');

// ---- ล็อกอินแล้วกลับมาหน้ากลาง: รับเฉพาะทางของหน้ากลาง (กันพาไปเว็บอื่น / หน้าอื่น) ----
assert.equal(planNextPath(`/tr/plan/${key}`), `/tr/plan/${key}`);
for (const bad of [`https://evil.example/tr/plan/${key}`, `//evil.example/tr/plan/${key}`, `/tr/plan/${key}/../../admin`, `/tr/plan/${key}?x=1`,
  '/tr/plan/short', '/admin', '', undefined, null, 42, [`/tr/plan/${key}`]]) {
  assert.equal(planNextPath(bad), '', `ไม่รับ ${String(bad)}`);
}

console.log('transport-board: PASS');

// settledWithin: หน้ากลางรอการตามรอบการส่งได้ไม่เกินเวลาที่กำหนด (ปลายทางค้าง หน้าต้องยังเปิดได้)
void (async () => {
  const t0 = Date.now();
  assert.equal(await settledWithin(new Promise<void>(() => undefined), 60), false);   // ไม่จบ = ไม่รอต่อ
  const took = Date.now() - t0;
  assert.ok(took >= 50 && took < 1000, `รอ ${took}ms`);
  assert.equal(await settledWithin(Promise.resolve(), 60), true);
  assert.equal(await settledWithin(Promise.reject(new Error('x')), 60), true);         // ล้มก็ถือว่าจบ ไม่ throw
  assert.equal(await settledWithin(new Promise<void>((r) => setTimeout(r, 20)), 500), true);
  console.log('transport-board (settledWithin): PASS');
})().catch((e) => { console.error(e); process.exit(1); });
