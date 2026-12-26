/**
 * กันชื่อซ้ำใน Master Data — ซ้ำ (เพิ่มไม่ได้) กับใกล้เคียง (เตือน)
 * รัน: npm run test:intake
 */
import assert from 'node:assert/strict';
import { nameKey, nameLikeness, similarNames } from '../src/lib/name-similar';

const same = (a: string, b: string) => assert.equal(nameKey(a), nameKey(b), `${a} = ${b}`);
const close = (a: string, b: string) => assert.ok(nameLikeness(a, b) > 0, `${a} ใกล้เคียง ${b}`);
const apart = (a: string, b: string) => assert.equal(nameLikeness(a, b), 0, `${a} คนละรายกับ ${b}`);

same('ABC TRADING CO., LTD.', 'Abc Trading  Co Ltd');
same('S.K. MOTORS', 'SK MOTORS');
same('บริษัท เอบีซี จำกัด', 'บริษัทเอบีซีจำกัด');
assert.notEqual(nameKey('กา'), nameKey('กี'), 'สระไทยต้องไม่ถูกตัดทิ้ง');
assert.notEqual(nameKey('...'), nameKey('---'), 'ชื่อที่มีแต่เครื่องหมายไม่นับว่าซ้ำกันหมด');

close('ABC TRADING CO., LTD.', 'ABC TRADING LIMITED');
close('ABC TRADING CO., LTD.', 'ABC TRADING');
close('SANKYO TRADING', 'SANKIO TRADING CO.,LTD');
close('SANKYO', 'SANKYO OSAKA CO., LTD.');
close('YUKI TANAKA', 'TANAKA YUKI');
close('คุณสมชาย', 'สมชาย');
close('สมชาย ใจดี', 'คุณสมชาย');
close('MR. SOMCHAI', 'SOMCHAI');
close('บริษัท เอบีซี จำกัด', 'เอบีซี');

apart('ABC TRADING CO., LTD.', 'XYZ TRADING CO., LTD.');
apart('AAA INTERNATIONAL TRADING CO., LTD.', 'BBB INTERNATIONAL TRADING CO., LTD.');
apart('KMW', 'KMV');
apart('สมชาย', 'สมหญิง');

const rows = [
  { id: '1', code: 'SHP0001', name: 'SANKYO OSAKA' },
  { id: '2', code: 'SHP0002', name: 'SANKYO CO., LTD.' },
  { id: '3', code: 'SHP0003', name: 'KOLA SHIPPING' },
];
assert.deepEqual(similarNames('SANKYO', rows).map((r) => r.id), ['2', '1'], 'เหมือนที่สุดมาก่อน');

console.log('name-similar: ผ่านทั้งหมด');
