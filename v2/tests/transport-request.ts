import assert from 'node:assert/strict';
import {
  blCandidates, classifyDocFile, docStatusBody, findJob, keyOf, mergeWithJob, parseCsv, parsePastedSheet, parseSheetCsv, sanitizeAiRows, sourceOf, toIsoDate,
  type JobLite, type TrRow,
} from '../src/lib/transport-request/parse';

/**
 * Transport Request → SHIPME (เมนูชั่วคราวของ MAY)
 *
 * สิ่งที่ต้องรับประกันคือ "ไม่ส่งข้อมูลผิดไปให้ชิปปิ้ง" — AI อ่านรูปพลาดได้ แถวที่จับคู่งาน KOLA ได้จึงใช้ค่าจาก KOLA
 * และวันที่ของงาน = คอลัมน์ TRANSPORT เสมอ ไม่เอา ETA มาแทน
 */

// ---- key / BL ----
assert.equal(keyOf(' amp-0572751a '), 'AMP0572751A');
assert.deepEqual(blCandidates('KG1042026-74915(AMP0574862)'), ['KG104202674915AMP0574862', 'KG104202674915', 'AMP0574862']);
assert.deepEqual(blCandidates('AMP0572751A'), ['AMP0572751A']);

// ---- วันที่ ----
assert.equal(toIsoDate('27/11/2026'), '2026-11-27');
assert.equal(toIsoDate('27/11/2569'), '2026-11-27');
assert.equal(toIsoDate('27/11/26'), '2026-11-27');
assert.equal(toIsoDate('2026-11-27'), '2026-11-27');
assert.equal(toIsoDate('31/02/2026'), '');
assert.equal(toIsoDate(''), '');

// ---- วางข้อความจากชีต ----
const head = 'ETA\tประเภท\tINV.\tSUR\tTRANSPORT\tSHIPPER\tCON\tBILL OF LADING\tCONTAINER NO.\tSHIPLINE\tVESSEL\tPORT';
const line = '25/11/2026\tMSFZ\tY\tSWB\t27/11/2026\tAHMED ULLAH OLD SPARE PART\t2\tAMP0572751A\tSEKU6323323,TLLU7829812\tCNC\tCNC SULAWESI V.JTV0E0S89\tKERRY';
const pasted = parsePastedSheet(`${head}\n${line}\n`);
assert.equal(pasted.length, 1);
assert.equal(pasted[0].transportDate, '2026-11-27');
assert.equal(pasted[0].eta, '2026-11-25');
assert.equal(pasted[0].quantity, 2);
assert.deepEqual(pasted[0].containers, ['SEKU6323323', 'TLLU7829812']);
assert.equal(pasted[0].vessel, 'CNC');
assert.equal(pasted[0].vesselName, 'CNC SULAWESI V.JTV0E0S89');
assert.equal(pasted[0].port, 'KERRY');
assert.equal(pasted[0].customer, 'AHMED ULLAH OLD SPARE PART');
assert.equal(pasted[0].kind, 'MSFZ');
// ไม่มีคอลัมน์ TRANSPORT → วันที่ว่าง (ไม่ใช้ ETA แทน)
const noTransport = parsePastedSheet('ETA\tSHIPPER\tCON\tBILL OF LADING\n25/11/2026\tX\t1\tBL1\n');
assert.equal(noTransport[0].transportDate, '');

// ---- ผล AI ----
assert.deepEqual(sanitizeAiRows('nope'), []);
const ai = sanitizeAiRows([
  { transport: '27/11/2026', bl: '', containers: ['ABCU1234567'] },
  { eta: '25/11/2026', transport: '27/11/2026', shipper: 'FUJI STAR', con: 'x', bl: 'AMP0573687', containers: ['CMAU6397688', 'bad'], shipline: 'CNC', vessel: 'CNC SULAWESI', port: 'KERRY' },
]);
assert.equal(ai.length, 1);
assert.equal(ai[0].quantity, 0);
assert.deepEqual(ai[0].containers, ['CMAU6397688', 'BAD']);
assert.equal(ai[0].transportDate, '2026-11-27');
assert.equal(ai[0].line, 1);

// ---- รวมกับงาน KOLA ----
const row = (over: Partial<TrRow> = {}): TrRow => ({
  line: 1, eta: '2026-11-25', kind: 'MSFZ', transportDate: '2026-11-27', customer: 'AHMED', quantity: 2,
  bl: 'AMP0572751A', containers: ['SEKU632332', 'TLLU7829812'], vessel: 'CNC', vesselName: 'CNC SULAWESI', port: 'KERRY', ...over,
});
const job: JobLite = {
  id: 'J1', jobNo: 'KL-001', blNo: 'AMP0572751A', containers: ['SEKU6323323', 'TLLU7829812'],
  shipline: 'CNC', vessel: 'CNC SULAWESI', eta: '2026-11-25', doExchangedAt: null, doCompletedAt: null,
};
const merged = mergeWithJob(row(), job);
assert.deepEqual(merged.containers, ['SEKU6323323', 'TLLU7829812']);
assert.ok(merged.warnings.includes('เลขตู้ในรูปไม่ตรง KOLA: SEKU632332'));
assert.equal(merged.jobId, 'J1');
assert.equal(merged.doComplete, false);
assert.equal(merged.error, '');

const lonely = mergeWithJob(row(), null);
assert.ok(lonely.warnings.includes('ไม่พบใน KOLA'));
assert.equal(lonely.jobId, null);
assert.equal(lonely.doComplete, null);
assert.deepEqual(lonely.containers, ['SEKU632332', 'TLLU7829812']);

assert.ok(mergeWithJob(row({ quantity: 3 }), job).warnings.includes('CON 3 แต่มีเลขตู้ 2 ตู้'));
assert.equal(mergeWithJob(row({ transportDate: '' }), job).error, 'ไม่มีวันที่ TRANSPORT');
// ETA: ค่าจากชีตส่งต่อ SHIPME · ไม่มีในชีต = ใช้ ETA ของงาน KOLA
assert.equal(merged.eta, '2026-11-25');
assert.equal(mergeWithJob(row({ eta: '' }), { ...job, eta: '2026-11-24T00:00:00.000Z' }).eta, '2026-11-24');
assert.equal(mergeWithJob(row({ eta: '' }), null).eta, '');
// ✓ DO = สายเรืออนุมัติแล้ว (แถบ DO Complete) — ส่งแลกแล้วแต่ยังไม่อนุมัติ ยังไม่นับ
assert.equal(mergeWithJob(row(), { ...job, doExchangedAt: '2026-11-20T03:00:00Z' }).doComplete, false);
assert.equal(mergeWithJob(row(), { ...job, doExchangedAt: '2026-11-20T03:00:00Z', doCompletedAt: '2026-11-21T03:00:00Z' }).doComplete, true);

// ---- แยกไฟล์ใบขน / E-Office ----
assert.deepEqual(classifyDocFile('A0310691002615.pdf'), { kind: 'DECL', declarationNo: 'A0310691002615', blHint: '', by: 'filename' });
assert.deepEqual(
  classifyDocFile('A0310691002615.pdf', 'ใบตราส่งเลขที่ (EGLV060600257813)'),
  { kind: 'DECL', declarationNo: 'A0310691002615', blHint: 'EGLV060600257813', by: 'filename' },
);
assert.deepEqual(classifyDocFile('AMP0572751A E-744810.pdf'), { kind: 'EOFFICE', declarationNo: '', blHint: 'AMP0572751A', by: 'filename' });
assert.deepEqual(
  classifyDocFile('scan001.pdf', 'ใบตราส่งเลขที่ (EGLV060600257813) ... เลขที่ใบขนฯ A031-0-6910-02615'),
  { kind: 'DECL', declarationNo: 'A0310691002615', blHint: 'EGLV060600257813', by: 'text' },
);
assert.deepEqual(
  classifyDocFile('scan002.pdf', 'คำร้องขอนำของที่นำเข้ามาในราชอาณาจักรเข้าไปในเขตปลอดอากร'),
  { kind: 'EOFFICE', declarationNo: '', blHint: '', by: 'text' },
);
assert.deepEqual(classifyDocFile('x.pdf'), { kind: null, declarationNo: '', blHint: '', by: '' });

// ---- ค้นงาน / คำตอบ doc-status ----
const byKey = new Map<string, JobLite>([['AMP0574862', { ...job, id: 'J2', jobNo: 'KL-002', blNo: 'AMP0574862', doExchangedAt: '2026-11-21T00:00:00Z', doCompletedAt: '2026-11-22T00:00:00Z' }]]);
assert.equal(findJob('KG1042026-74915(AMP0574862)', byKey)?.id, 'J2');
assert.equal(findJob('AMP057486', byKey), null);
const status = docStatusBody(['AMP0574862', 'ZZ1'], byKey);
assert.equal(status.ok, true);
assert.deepEqual(status.items.ZZ1, { found: false });
assert.deepEqual(status.items.AMP0574862, { found: true, jobNo: 'KL-002', doExchangedAt: '2026-11-21T00:00:00Z', doCompleteAt: '2026-11-22T00:00:00Z' });

// ---- ชีต Transport Request (CSV) — เฉพาะ NOTIFY = KOLA ----
assert.deepEqual(parseCsv('a,"b,c","d\ne",""""\n1,2,3,4'), [['a', 'b,c', 'd\ne', '"'], ['1', '2', '3', '4']]);
const sheetCsv = [
  ',CUSTOMER,ETA,ประเภท,TRANSPORT,SHIPPER,CON,BILL OF LADING,CONTAINER NO.,SHIPLINE,VESSEL,PORT,CONSIGNEE,NOTIFY',
  ',X,22/11/2026,MSFZ,01/12/2026,AE TRADING,2,AMP0571774,"CMAU5662684\nCMAU6409264",CNC,CNC SATURN V.JTV0GOS89,C3,Y,KOLA',
  ',X,22/11/2026,MSFZ,01/12/2026,OTHER CO,1,AMP0000001,TCNU1111111,CNC,CNC SATURN,C3,Y,BLUE MARINE',
  ',X,22/11/2026,MSFZ,02/12/2026,KTK,1,KG1042026-75148-1(AMP0571951A),TIIU6170966,KNOT GLOBAL,CNC SATURN,C3,Y, kola ',
  ',X,,,-,,,,,,,,,KOLA',
].join('\n');
const kola = parseSheetCsv(sheetCsv);
assert.equal(kola.length, 2);                                   // BLUE MARINE ไม่เอา · แถวว่างไม่เอา
assert.equal(kola[0].transportDate, '2026-12-01');
assert.equal(kola[0].eta, '2026-11-22');
assert.equal(kola[0].customer, 'AE TRADING');                   // SHIPPER ไม่ใช่ CUSTOMER
assert.equal(kola[0].sheetCustomer, 'X');                       // คอลัมน์ CUSTOMER เก็บแยก (ส่งเป็น PIC ให้ ERP TTN)
assert.equal(kola[0].weightKg, undefined);                      // ชีตนี้ไม่มีคอลัมน์ WEIGHT = ไม่รู้ค่า (ไม่นับเป็นการแก้ ไม่ทับค่าที่ส่งไปแล้ว)
assert.deepEqual(kola[0].containers, ['CMAU5662684', 'CMAU6409264']);
assert.equal(kola[0].vessel, 'CNC');
assert.equal(kola[1].transportDate, '2026-12-02');              // " kola " ไม่สนช่องว่าง/ตัวพิมพ์
assert.equal(parseSheetCsv(sheetCsv.replace('NOTIFY', 'REMARK')).length, 0);   // ไม่มีคอลัมน์ NOTIFY = ไม่คืนอะไร
assert.equal(parseSheetCsv(sheetCsv, 'KOLA', 'MAESOT FREEZONE')[0].source, 'MAESOT FREEZONE');               // ชีต MSFZ → ไฟล์งาน MAESOT FREEZONE

// ---- ชีต TRANSIT (แท็บ TS 2026) — ไม่มี NOTIFY · ตู้ที่ 2+ อยู่แถวถัดไปที่ไม่มี BL · TOTAL = จำนวนตู้ · มี "ท่าส่งออก" ก่อน PORT ----
const tsCsv = [
  ' ,CUSTOMER,ส่วนงาน,ETA,TRANSPORT,OPEN,ท่าส่งออก,INV.,SUR,SHIPPER,BILL OF LADING,CONTAINER NO.,DESCRIPTION,TOTAL,UNIT,SIZE,WEIGHT,SHIPLINE,VESSEL ,PORT,REF-ขาเข้า',
  '1,MEHRAN,KOLA SP,29/11/2026,02/12/2026,,ท่า 18 แม่สอด,Y,S,"\nAICHI AUTOMOBILES",AMP0537271,SEKU6445620,USED VEHICLES,3,52,40,"57,250",CNC,CNC SATURN V.0QIO3,SIAM COMMERCIAL,1390',
  ',,,,,,,,,,,BEAU4099352,,,,,,,,,',
  ',,,,,,,,,,,CMAU3604159,,,,,,,,,',
  '2,KO TUN,,29/11/2026,02/12/2026,,ท่า 18 แม่สอด,Y,SWB,LAMP GLOBAL,AMP0575550D,CMAU8461770,USED VEHICLES,1,3,,"5,550",CNC,ASL HONG KONG,KERRY,1479',
  ',,,,,,,,,,,,รวมทั้งหมด,113,,,,,,,',
].join('\n');
const ts = parseSheetCsv(tsCsv, null, 'TRANSIT');
assert.equal(ts.length, 2);                                     // แถวตู้ต่อท้าย / แถวรวมไม่เป็นงานใหม่
assert.deepEqual(ts[0].containers, ['SEKU6445620', 'BEAU4099352', 'CMAU3604159']);
assert.equal(ts[0].quantity, 3);
assert.equal(ts[0].customer, 'AICHI AUTOMOBILES');
assert.equal(ts[0].sheetCustomer, 'MEHRAN');                    // คอลัมน์ CUSTOMER
assert.equal(ts[0].weightKg, 57250);                            // คอลัมน์ WEIGHT "57,250" = น้ำหนักรวมของ BL (3 ตู้)
assert.equal(ts[1].weightKg, 5550);
assert.equal(parseSheetCsv(tsCsv.replace('"57,250"', '-'), null, 'TRANSIT')[0].weightKg, null);   // ไม่ใช่ตัวเลข = ไม่มีน้ำหนัก
// ปลายทาง = คอลัมน์ ท่าส่งออก ของแท็บ TRANSIT (หน้ากลางแพลนลากตู้) · แท็บที่ไม่มีคอลัมน์ = ไม่รู้ค่า
assert.equal(ts[0].destination, 'ท่า 18 แม่สอด');
assert.equal(ts[0].port, 'SIAM COMMERCIAL');
assert.equal('destination' in kola[0], false);
assert.equal(ts[0].port, 'SIAM COMMERCIAL');                    // PORT ไม่ใช่ ท่าส่งออก
assert.equal(ts[0].transportDate, '2026-12-02');
assert.equal(ts[0].eta, '2026-11-29');
assert.equal(ts[0].source, 'TRANSIT');
assert.deepEqual(ts[1].containers, ['CMAU8461770']);
assert.equal(ts[1].line, 2);
// ตู้ต่อท้ายของแถวที่ถูกกรองทิ้ง (NOTIFY อื่น) ต้องไม่ไปปนกับงาน KOLA ก่อนหน้า
const mixed = parseSheetCsv([
  'BILL OF LADING,CONTAINER NO.,TRANSPORT,NOTIFY',
  'BL1,AAAU1111111,01/12/2026,KOLA',
  'BL2,BBBU2222222,01/12/2026,KMW',
  ',CCCU3333333,,',
].join('\n'));
assert.deepEqual(mixed.map((r) => r.containers), [['AAAU1111111']]);

// ---- ไฟล์งาน SHIPME จากคอลัมน์ ประเภท (รูป / วางข้อความ) ----
assert.equal(sourceOf('TRANSIT'), 'TRANSIT');
assert.equal(sourceOf('TRANSIT - USED CAR'), 'TRANSIT');
assert.equal(sourceOf('MSFZ - รถยนต์เก่า'), 'MAESOT FREEZONE');
assert.equal(sourceOf(''), 'MAESOT FREEZONE');

console.log('transport-request: PASS');
