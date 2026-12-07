import assert from 'node:assert/strict';
import { auditJobs, auditSheetRows, vesselText, type AuditJob } from '../src/lib/sheet-audit/rules';

/**
 * เมนู ตรวจข้อมูลกับชีต Transport Request (ADMIN) — เทียบงานใน KOLA ทุกงานกับชีตทั้งแผ่น
 *
 * สิ่งที่ต้องรับประกัน: ช่องที่ต่างจริงต้องขึ้น (O กับ 0 ในเที่ยวเรือ · ตู้ขาด) และช่องที่เขียนต่างรูปแบบแต่ค่าเดียวกันต้องไม่ขึ้น
 * (ช่องว่าง / ตัวพิมพ์ / ลูกน้ำในน้ำหนัก / RORO ที่ไม่ใช่เลขตู้) ไม่งั้นรายการจริงจะจมอยู่ในรายการปลอม
 * ข้อมูลในไฟล์นี้สมมติทั้งหมด (รูปแบบคอลัมน์เหมือนชีตจริง)
 */

const MSFZ = [
  ',CUSTOMER,ETA,ประเภท,INV.,SUR,TRANSPORT,AT-MAESOT,OPEN,SHIPPER,CON,BILL OF LADING,CONTAINER NO.,UNIT,WEIGHT,SHIPLINE,VESSEL ,PORT,REF,REMARK,CONSIGNEE,NOTIFY',
  '1,CUST A,6/12/2026,MSFZ - รถยนต์เก่า,Y,SWB,8/12/2026,,,"ALPHA MOTORS CO.,LTD",2,TESTBL0001,"AAAU1000001,AAAU1000002",8,"11,180",LINE A,SHIP ALPHA V.646S,A0,1,x,MSFZ,KOLA',
  '2,CUST B,1/1/2026,MSFZ - รถยนต์เก่า,Y,S,-,,,BETA JAPAN,3,XX0001-00001(INNERBL000001),"BBBU2000001,BBBU2000002,BBBU2000003",12,"40,180",LINE B,SHIP BETA V.522S,B4,2,x,MSFZ,KOLA',
  '3,CUST C,2/2/2026,MSFZ - งาน Roro,Y,S,-,,,GAMMA AUTO,1,ROROBL0001,RORO,2,"3,000",LINE C,SHIP GAMMA V.7,C3,3,x,MSFZ,KOLA',
  '4,CUST D,3/3/2026,MSFZ - รถยนต์เก่า,Y,S,-,,,DELTA CO,1,OTHERCO0001,DDDU4000001,4,"1,000",LINE D,SHIP DELTA V.1,C3,4,x,MSFZ,SOMEONE ELSE',
  '5,CUST E,4/4/2026,MSFZ - รถยนต์เก่า,Y,S,-,,,EPSILON LTD,1,ORPHANBL001,EEEU5000001,4,"1,000",LINE E,SHIP EPSILON V.2,C3,5,x,MSFZ,KOLA',
  '6,CUST F,5/5/2026,MSFZ - รถยนต์เก่า,Y,S,-,,,ZETA LTD,1,ARCHIVED001,FFFU6000001,4,"1,000",LINE F,SHIP ZETA V.3,C3,6,x,MSFZ,KOLA',
].join('\n');

const TRANSIT = [
  ' ,CUSTOMER,ส่วนงาน,ETA,TRANSPORT,OPEN,ท่าส่งออก,INV.,SUR,SHIPPER,BILL OF LADING,CONTAINER NO.,DESCRIPTION,TOTAL,UNIT,SIZE,WEIGHT,SHIPLINE,VESSEL ,PORT',
  '1,CUST T,SP,6/4/2026,7/4/2026,8/4/2026,ท่าทดสอบ,Y,S,"\nTHETA AUTOMOBILES\n",TRANSITBL01,GGGU7000001,USED VEHICLES,2,52,40,"57,250",LINE T,SHIP THETA V.001,PORT ONE',
  ',,,,,,,,,,,GGGU7000002,,,,,,,,',
].join('\n');

const rows = [...auditSheetRows(MSFZ, 'MAESOT FREEZONE'), ...auditSheetRows(TRANSIT, 'TRANSIT')];

// ---- อ่านชีต ----
assert.equal(rows.length, 7);
assert.deepEqual(rows[0], {
  tab: 'MAESOT FREEZONE', rowNo: 2, bl: 'TESTBL0001', eta: '2026-12-06', kind: 'MSFZ - รถยนต์เก่า', customer: 'CUST A', shipper: 'ALPHA MOTORS CO.,LTD',
  quantity: 2, containers: ['AAAU1000001', 'AAAU1000002'], unit: 8, weight: 11180, shipline: 'LINE A', vessel: 'SHIP ALPHA V.646S', port: 'A0', notify: 'KOLA',
});
// RORO / SLIDE ไม่ใช่เลขตู้
assert.deepEqual(rows[2].containers, []);
// แท็บ TRANSIT: ตู้ละแถว · ไม่มีคอลัมน์ ประเภท / NOTIFY (undefined = ไม่เทียบ) · จำนวนตู้จาก TOTAL · PORT ไม่ใช่ ท่าส่งออก
const transit = rows[6];
assert.deepEqual(transit.containers, ['GGGU7000001', 'GGGU7000002']);
assert.equal(transit.shipper, 'THETA AUTOMOBILES');
assert.equal(transit.quantity, 2);
assert.equal(transit.port, 'PORT ONE');
assert.equal(transit.kind, undefined);
assert.equal(transit.notify, undefined);
assert.equal(transit.rowNo, 2);
// หัวตารางไม่เจอ (ชีตปิดสิทธิ์ ตอบเป็นหน้าเข้าสู่ระบบ) = ไม่มีแถว
assert.deepEqual(auditSheetRows('<html>Sign in</html>', 'MAESOT FREEZONE'), []);

// ---- ชื่อเรือ + เที่ยว ----
assert.equal(vesselText('SHIP ALPHA', '646S'), 'SHIP ALPHA V.646S');
assert.equal(vesselText('SHIP ALPHA', 'V.646S'), 'SHIP ALPHA V.646S');
assert.equal(vesselText('SHIP ALPHA', ''), 'SHIP ALPHA');
assert.equal(vesselText('', ''), '');

const job = (over: Partial<AuditJob> = {}): AuditJob => ({
  id: 'JOB-1', jobNo: 'KOLA-2026-0001', bls: ['TESTBL0001'], eta: '2026-12-06', kind: 'MSFZ - รถยนต์เก่า', customer: 'CUST A', shipper: 'ALPHA MOTORS CO.,LTD',
  containers: ['AAAU1000001', 'AAAU1000002'], unit: 8, weight: 11180, shipline: 'LINE A', vessel: 'SHIP ALPHA V.646S', port: 'A0', notify: 'KOLA', archived: false, ...over,
});
const one = (j: AuditJob) => auditJobs([j], rows).items[0];
const fields = (r: { diffs: { field: string }[] }) => r.diffs.map((d) => d.field);

// ---- ตรงกัน: ไม่สนช่องว่าง / ตัวพิมพ์ / ทศนิยมของน้ำหนัก ----
let r = one(job({ shipper: 'alpha motors co., ltd', vessel: 'SHIP  ALPHA V.646S', weight: 11180.4, containers: ['AAAU1000002', 'AAAU1000001'] }));
assert.equal(r.status, 'match');
assert.deepEqual(r.diffs, []);
assert.equal(r.tab, 'MAESOT FREEZONE');
assert.equal(r.sheetRow, 2);

// ---- ทุกช่องที่ต่างต้องขึ้น ----
r = one(job({
  eta: '2026-12-05', kind: 'MSFZ - งาน Roro', customer: 'CUST Z', shipper: 'OTHER', containers: ['AAAU1000001'], unit: 4, weight: 9000,
  shipline: 'LINE Z', vessel: 'SHIP ALPHA V.6O6S', port: 'B1', notify: 'OTHER',
}));
assert.equal(r.status, 'diff');
assert.deepEqual(fields(r), ['containers', 'quantity', 'eta', 'shipline', 'vessel', 'shipper', 'port', 'unit', 'weight', 'kind', 'customer', 'notify']);
assert.deepEqual(r.diffs[0], { field: 'containers', kola: 'AAAU1000001', sheet: 'AAAU1000001, AAAU1000002', detail: 'KOLA ไม่มี AAAU1000002' });
assert.deepEqual(r.diffs[1], { field: 'quantity', kola: '1', sheet: '2' });
assert.deepEqual(r.diffs[2], { field: 'eta', kola: '2026-12-05', sheet: '2026-12-06' });
assert.deepEqual(r.diffs[4], { field: 'vessel', kola: 'SHIP ALPHA V.6O6S', sheet: 'SHIP ALPHA V.646S' });
assert.deepEqual(r.diffs[8], { field: 'weight', kola: '9,000', sheet: '11,180' });

// ---- ค่าว่างฝั่ง KOLA ก็คือไม่ตรง ----
r = one(job({ shipper: '', unit: null }));
assert.deepEqual(fields(r), ['shipper', 'unit']);
assert.deepEqual(r.diffs[1], { field: 'unit', kola: '', sheet: '8' });

// ---- BL แบบ X(Y): จับได้จากส่วนในวงเล็บ แต่ข้อความ BL ต่าง = ขึ้นช่อง BL · BL รองของงาน (ตาราง bls) ใช้จับได้ ----
r = one(job({ bls: ['INNERBL000001'], eta: '2026-01-01', customer: 'CUST B', shipper: 'BETA JAPAN', containers: ['BBBU2000001', 'BBBU2000002', 'BBBU2000003'],
  unit: 12, weight: 40180, shipline: 'LINE B', vessel: 'SHIP BETA V.522S', port: 'B4' }));
assert.equal(r.sheetRow, 3);
assert.deepEqual(r.diffs, [{ field: 'bl', kola: 'INNERBL000001', sheet: 'XX0001-00001(INNERBL000001)' }]);
r = one(job({ bls: ['MAINBL999', 'XX0001-00001(INNERBL000001)'], eta: '2026-01-01', customer: 'CUST B', shipper: 'BETA JAPAN',
  containers: ['BBBU2000001', 'BBBU2000002', 'BBBU2000003'], unit: 12, weight: 40180, shipline: 'LINE B', vessel: 'SHIP BETA V.522S', port: 'B4' }));
assert.equal(r.status, 'match');

// ---- RORO: ไม่มีเลขตู้ทั้งสองฝั่ง ไม่เทียบจำนวนตู้ ----
r = one(job({ bls: ['ROROBL0001'], eta: '2026-02-02', kind: 'MSFZ - งาน Roro', customer: 'CUST C', shipper: 'GAMMA AUTO', containers: ['RORO'],
  unit: 2, weight: 3000, shipline: 'LINE C', vessel: 'SHIP GAMMA V.7', port: 'C3' }));
assert.equal(r.status, 'match');

// ---- แท็บ TRANSIT: ช่องที่แท็บไม่มี (ประเภท / NOTIFY) ไม่เทียบ ----
r = one(job({ bls: ['TRANSITBL01'], eta: '2026-04-06', kind: 'TRANSIT', customer: 'CUST T', shipper: 'THETA AUTOMOBILES', containers: ['GGGU7000001', 'GGGU7000002'],
  unit: 52, weight: 57250, shipline: 'LINE T', vessel: 'SHIP THETA V.001', port: 'PORT ONE', notify: 'KOLA' }));
assert.equal(r.status, 'match');
assert.equal(r.tab, 'TRANSIT');

// ---- งานที่ไม่มีในชีต ----
r = one(job({ bls: ['NOTINSHEET01'] }));
assert.equal(r.status, 'missing');
assert.equal(r.sheetRow, null);
r = one(job({ bls: [] }));
assert.equal(r.status, 'missing');

// ---- สรุป + แถวในชีตที่ไม่มีงานใน KOLA ----
const all = auditJobs([
  job(),
  job({ id: 'JOB-2', jobNo: 'KOLA-2026-0002', eta: '2026-12-05' }),
  job({ id: 'JOB-3', jobNo: 'KOLA-2026-0003', bls: ['NOTINSHEET01'] }),
  // งานที่เก็บเข้าคลังแล้ว: ไม่อยู่ในรายการตรวจ แต่แถวชีตของมันไม่ถือว่า "ไม่มีงานใน KOLA"
  job({ id: 'JOB-4', jobNo: 'KOLA-2026-0004', bls: ['ARCHIVED001'], archived: true }),
], rows);
assert.equal(all.items.length, 3);
assert.deepEqual(all.summary, { total: 3, match: 1, diff: 1, missing: 1 });
assert.deepEqual(all.fields, { eta: 1 });
// แถว NOTIFY อื่น (OTHERCO0001) ไม่ใช่งานของ KOLA · แท็บ TRANSIT ไม่มี NOTIFY จึงนับทุกแถว
assert.deepEqual(all.orphans.map((o) => o.bl), ['INNERBL000001', 'ROROBL0001', 'ORPHANBL001', 'TRANSITBL01'].map((b) => rows.find((x) => x.bl.includes(b))!.bl));
// เรียงงาน: ไม่ตรง → ไม่พบในชีต → ตรงกัน
assert.deepEqual(all.items.map((i) => i.status), ['diff', 'missing', 'match']);

console.log('sheet-audit: ok');
