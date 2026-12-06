/**
 * ทดสอบการทำเครื่องหมายแถวทดสอบที่ส่งเข้า ERP TTN (เมนูชั่วคราว "ทดสอบส่งแพลน → ERP TTN")
 * ฟังก์ชันล้วน ไม่แตะฐานข้อมูล — รัน: npx tsx scripts/test-ttn-test.ts
 */
import assert from 'node:assert/strict';
import { TTN_TEST_PREFIX, ttnTestRow } from '../src/lib/ttn-test-row';

const row = { source_ref: 'CONT-1', source_job_no: 'KOLA-2026-0001', plan_date: '2026-12-10', container_no: 'ABCD1234567', bl_no: null };
const t = ttnTestRow(row);

assert.equal(TTN_TEST_PREFIX, 'KTEST-');
// อ้างอิงคนละตัวกับของจริง — สั่งลากจริงภายหลัง (source_ref = id ตู้) จะไม่ทับ/ไม่ถูกทับด้วยงานทดสอบ
assert.equal(t.source_ref, 'KTEST-CONT-1');
assert.equal(t.test, true);
assert.equal(t.container_no, 'ABCD1234567');
assert.equal(t.source_job_no, 'KOLA-2026-0001');
assert.equal(t.plan_date, '2026-12-10');
// ไม่แก้แถวต้นทาง และส่งซ้ำไม่ซ้อน prefix
assert.equal(row.source_ref, 'CONT-1');
assert.equal(ttnTestRow(t).source_ref, 'KTEST-CONT-1');

console.log('ttn-test: ok');
