import assert from 'node:assert/strict';
import { isKolaNotify, usedCarJobType } from '../src/lib/job-types';
import { lookupMaster, type MasterRow } from '../src/lib/master-lookup';

/**
 * JOB TYPE ของงานรถยนต์เก่า — MU (KOLA ปล่อยเอง) / MUO (Partner ภายนอกปล่อย)
 *
 * เหตุที่มีไฟล์นี้: 18 พ.ย. 2026 ชื่อ Job Type ถูกเปลี่ยนเป็น "MSFZ - USED CAR (KOLA SP)" / "(OTHER SP)"
 * ชื่อย่อ "MSFZ - รถยนต์เก่า" ในไฟล์ Excel จับชื่อแบบ /MSFZ - USED CAR/ จึงได้ MUO (อยู่ก่อนในรายการ)
 * งาน notify KOLA ที่นำเข้าจาก Excel กลายเป็น MUO หมด (KOLA-2026-0555…0579)
 */

// ชื่อจริงใน Master ตามลำดับที่ฐานข้อมูลคืนมา — MUO มาก่อน MU
const POOL: MasterRow[] = [
  { id: 'SHEX', type: 'jobTypes', code: 'SHEX', name: 'SHIPMENT EXPORT' },
  { id: 'MO', type: 'jobTypes', code: 'MO', name: 'MSFZ - OTHER GOODS (KOLA SP)' },
  { id: 'TU', type: 'jobTypes', code: 'TU', name: 'TRANSIT - USED CAR' },
  { id: 'MUO', type: 'jobTypes', code: 'MUO', name: 'MSFZ - USED CAR (OTHER SP)' },
  { id: 'MU', type: 'jobTypes', code: 'MU', name: 'MSFZ - USED CAR (KOLA SP)' },
  { id: 'NTP1', type: 'notify', code: 'NTP0001', name: 'KOLA SHIPPING CO.,LTD.' },
  { id: 'NTP2', type: 'notify', code: 'NTP0002', name: 'A&M TRADING (THAILAND) CO.,LTD.' },
];

/* ---- ชื่อย่อในไฟล์ → Master ---- */
assert.equal(lookupMaster(POOL, 'jobTypes', 'MSFZ - รถยนต์เก่า'), 'MU', 'ชื่อย่อรถยนต์เก่าต้องได้ MU ไม่ใช่ตัวแรกที่ชื่อคล้าย');
assert.equal(lookupMaster(POOL, 'jobTypes', 'MUO'), 'MUO', 'รหัสตรงยังใช้ได้');
assert.equal(lookupMaster(POOL, 'jobTypes', 'MSFZ - USED CAR (OTHER SP)'), 'MUO', 'ชื่อเต็มตรงยังใช้ได้');
assert.equal(lookupMaster(POOL, 'notify', 'KOLA'), 'NTP1');
assert.equal(lookupMaster(POOL, 'notify', 'A&M TRADING'), 'NTP2', 'ชื่อถูกตัดท้ายยังจับได้');
assert.equal(lookupMaster(POOL, 'jobTypes', 'NOPE'), null);

/* ---- notify ของ KOLA ---- */
assert.equal(isKolaNotify('KOLA SHIPPING CO.,LTD.'), true);
assert.equal(isKolaNotify('A&M TRADING (THAILAND) CO.,LTD.'), false);
assert.equal(isKolaNotify(null), false);

/* ---- กติกา MU / MUO ---- */
assert.equal(usedCarJobType('MUO', 'KOLA SHIPPING CO.,LTD.'), 'MU', 'notify KOLA → MU');
assert.equal(usedCarJobType('MU', 'A&M TRADING (THAILAND) CO.,LTD.'), 'MUO', 'notify ไม่ใช่ KOLA → MUO');
assert.equal(usedCarJobType('mu', 'KOLA SHIPPING CO.,LTD.'), 'MU');
assert.equal(usedCarJobType('TU', 'A&M TRADING'), 'TU', 'ประเภทอื่นไม่แตะ');
assert.equal(usedCarJobType('MU', ''), 'MU', 'ไม่มี notify ไม่เปลี่ยน');

console.log('used-car-type: PASS');
