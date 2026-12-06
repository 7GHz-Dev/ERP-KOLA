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

// ---- แถวจากชีต Transport Request ที่จับคู่งาน KOLA ไม่ได้ (หรืองานยังไม่มีรายการตู้) → ส่งจากข้อมูลในชีต ตู้ละแถว ----
import { sheetTtnRows } from '../src/lib/ttn-test-row';

const sheetRow = {
  transportDate: '2026-12-10', customer: 'ACME', bl: 'ABC-123(X)', containers: ['abcd 123456-7', 'EFGH7654321'],
  vessel: 'ONE', vesselName: 'ONE HARBOUR 012N', port: 'B5', eta: '2026-12-08', kind: 'MSFZ', source: 'MAESOT FREEZONE',
};
const fromSheet = sheetTtnRows(sheetRow, null);
assert.equal(fromSheet.length, 2);
assert.deepEqual(fromSheet[0], {
  source_ref: 'KTEST-SHEET-ABC123X-ABCD1234567', source_job_no: null, plan_date: '2026-12-10', container_no: 'ABCD1234567',
  bl_no: 'ABC-123(X)', weight_doc_kg: null, port: 'B5', destination: 'MSFZ', job_type: 'MSFZ', customer: 'ACME',
  shipping: 'KOLA SHIPPING', shipper: 'ACME', shipline: 'ONE', vessel: 'ONE HARBOUR 012N', eta: '2026-12-08', bl_containers: 2, test: true,
});
assert.equal(fromSheet[1].container_no, 'EFGH7654321');
// งาน KOLA ที่จับคู่ได้แต่ยังไม่มีรายการตู้ → เลขงาน KOLA ติดไปด้วย · TRANSIT ไม่เดาปลายทาง · ช่องว่างเป็น null
const transit = sheetTtnRows({ ...sheetRow, source: 'TRANSIT', kind: '', eta: '', port: '', containers: ['EFGH7654321'] }, 'KOLA-2026-0009');
assert.equal(transit[0].source_job_no, 'KOLA-2026-0009');
assert.equal(transit[0].destination, null);
assert.equal(transit[0].job_type, 'TRANSIT');
assert.equal(transit[0].eta, null);
assert.equal(transit[0].port, null);
// ไม่มีเลขตู้ = ส่งไม่ได้ (TTN รับตู้ละแถว)
assert.deepEqual(sheetTtnRows({ ...sheetRow, containers: [] }, null), []);

console.log('ttn-test sheet rows: ok');
