import assert from 'node:assert/strict';
import { doPaymentBody } from '../src/lib/transport-request/do-payment-body';
import type { JobLite } from '../src/lib/transport-request/parse';

const job = (id: string, blNo: string): JobLite => ({ id, jobNo: `KOLA-${id}`, blNo, containers: [], shipline: '', vessel: '', eta: null, doExchangedAt: null, doCompletedAt: null });
const found = new Map<string, JobLite>([['AMP0571953B', job('J1', 'AMP0571953B')], ['ONEYABC123', job('J2', 'ONEYABC123')]]);
const t = new Date('2026-12-01T03:00:00Z');
const pay = new Map([['J1', { doPayAmount: '18400.00', doClaimedAt: t }], ['J2', { doPayAmount: '9000.00', doClaimedAt: null }]]);
const charges = [
  { jobId: 'J1', topicName: 'ค่าแลก DO ล่าช้า', note: null, amount: '500.00', claimedAt: t },
  { jobId: 'J1', topicName: 'ค่า Demurrage', note: null, amount: '1500.00', claimedAt: t },
  { jobId: 'J1', topicName: 'ค่ามัดจำตู้', note: null, amount: '20000.00', claimedAt: t },     // ไม่ส่ง
  { jobId: 'J1', topicName: 'ค่า Detention', note: null, amount: '800.00', claimedAt: null },  // ยังไม่ตั้งเบิก
  { jobId: 'J2', topicName: 'ค่า Demurrage', note: null, amount: '700.00', claimedAt: t },
];
const out = doPaymentBody(['KG1042026-75670-2(AMP0571953B)', 'ONEYABC123', 'NOPE9999'], found, pay, charges);
const a = out.items['KG1042026756702AMP0571953B'];
assert.ok(a.found);
if (a.found) {
  assert.equal(a.doAmount, 18400);
  assert.deepEqual(a.charges.map((c) => [c.topic, c.amount]), [['ค่าแลก DO ล่าช้า', 500], ['ค่า Demurrage', 1500]]);
}
const b = out.items['ONEYABC123'];
assert.ok(b.found && b.doAmount === null && b.claimedAt === null);     // งานยังไม่ตั้งเบิก — ไม่ส่งค่า DO
if (b.found) assert.deepEqual(b.charges.map((c) => c.amount), [700]);  // หัวข้อที่ตั้งเบิกแยกแล้วส่งได้
assert.deepEqual(out.items['NOPE9999'], { found: false });
console.log('do-payment: PASS');
