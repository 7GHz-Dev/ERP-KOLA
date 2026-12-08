import assert from 'node:assert/strict';
import { boardDays, boardKey, boardPath, isBoardKey } from '../src/lib/transport-request/board';
import type { SentRow } from '../src/lib/transport-request/sent';

/**
 * หน้าแพลนรวมรายวัน (/tr/plan/<key>) — สำเนาปัจจุบันที่ส่งไป SHIPME แยกตามวันลากตู้ ไว้คัดลอกลงชีตเป็นชุดล่าสุด
 */
const sent = (over: Partial<SentRow> = {}): SentRow => ({
  blKey: 'B1', bl: 'B1', source: 'MAESOT FREEZONE', transportDate: '2026-12-05', eta: '', customer: 'ZED',
  containers: ['C1', 'C2'], quantity: 2, vessel: '', vesselName: '', port: 'C3', jobId: 'J1',
  sentAt: '2026-12-04T03:00:00.000Z', sentBy: 'MAY', ...over,
});

const days = boardDays(
  [
    sent(),
    sent({ blKey: 'B2', bl: 'B2', customer: 'ALPHA', containers: ['C9'], jobId: null, sentAt: '2026-12-04T05:00:00.000Z', sentBy: 'ANN' }),
    sent({ blKey: 'B3', bl: 'B3', transportDate: '2026-12-01' }),
    sent({ blKey: 'B4', bl: 'B4', transportDate: '2026-12-06', containers: [] }),
  ],
  [
    { action: 'remove', bl: 'B7', transportDate: '2026-12-05', fromDate: '', at: '2026-12-04T04:00:00.000Z' },
    { action: 'move', bl: 'B4', transportDate: '2026-12-06', fromDate: '2026-12-05', at: '2026-12-04T04:00:00.000Z' },
    { action: 'move', bl: 'B2', transportDate: '2026-12-05', fromDate: '2026-12-02', at: '2026-12-04T05:00:00.000Z' },
  ],
  new Map([['J1', 1000]]),
  '2026-12-02',
);

assert.deepEqual(days.map((d) => d.date), ['2026-12-02', '2026-12-05', '2026-12-06'], 'เฉพาะวันตั้งแต่ from · เรียงวัน · วันที่ย้ายออกหมดยังขึ้น (ต้องลบแถวในชีต)');
assert.deepEqual(days[0].rows, []);
assert.deepEqual(days[0].gone, [{ bl: 'B2', note: 'ย้ายไป 5/12' }]);
const d5 = days[1];
assert.deepEqual(d5.rows.map((r) => [r.customer, r.bl, r.container, r.docWeight, !!r.hot]), [
  ['ALPHA', 'B2', 'C9', null, true],
  ['ZED', 'B1', 'C1', 1000, false],
  ['ZED', 'B1', 'C2', 1000, false],
], 'เรียงชิปเปอร์ → BL · ตู้ละแถว · แถวที่เปลี่ยนในการส่งครั้งล่าสุดของวัน = hot');
assert.equal(d5.bls, 2);
assert.equal(d5.boxes, 3);
assert.equal(d5.lastAt, '2026-12-04T05:00:00.000Z');
assert.equal(d5.lastBy, 'ANN');
assert.deepEqual(d5.gone, [{ bl: 'B7', note: 'ยกเลิก' }, { bl: 'B4', note: 'ย้ายไป 6/12' }], 'BL ที่ต้องลบออกจากชีตของวันนี้');
assert.deepEqual(days[2].rows.map((r) => r.container), [''], 'ไม่มีเลขตู้ = 1 แถว');

const gone2 = boardDays([sent({ blKey: 'B7', bl: 'B7' })],
  [{ action: 'remove', bl: 'B7', transportDate: '2026-12-05', fromDate: '', at: '2026-12-03T00:00:00.000Z' }], new Map(), '2026-12-01');
assert.deepEqual(gone2[0].gone, [], 'ยกเลิกแล้วส่งกลับมาใหม่ = ไม่อยู่ในรายการลบ');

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

console.log('transport-board: PASS');
