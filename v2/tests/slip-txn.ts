import assert from 'node:assert/strict';
import { cleanTxn, findTxn, knownTxn, parseText, txnFromFileName } from '../src/lib/slip-parse';

/** Transaction No. จากสลิป — เลขถูกคัดลอกไปใช้ต่อ จึงต้อง "ถูกหรือว่าง" ไม่มีเลขครึ่ง ๆ */

// K BIZ ของจริง
const kbiz = ['ธนาคารกรุงเทพ', 'xxx-x-x0128-x', 'จำนวนเงิน', '11,800.00 บาท', 'วันที่เงินเข้าบัญชี 5 พ.ย. 69',
  'เลขที่รายการ TRTS261105099750194', 'บันทึกช่วยจำ 279696785'].join('\n');
assert.equal(findTxn(kbiz), 'TRTS261105099750194');
assert.equal(parseText(kbiz).txn, 'TRTS261105099750194');
// OCR แยกป้ายกับค่าเป็นคนละคอลัมน์ · บรรทัดถัดไปเป็นตัวเลขต้องไม่ถูกดูดมาด้วย
assert.equal(findTxn('เลขที่รายการ\nบันทึกช่วยจำ\nTRTS261105099750194\n279696785'), 'TRTS261105099750194');
// OCR สับสน 0/O · 1/I และแทรกช่องว่าง
assert.equal(findTxn('เลขที่รายการ TRTS2611O5099 75OI94'), 'TRTS261105099750194');
// หลักขาดหรือเกิน = อ่านไม่ได้ ไม่เอาเลขบรรทัดถัดไปมาเติม
assert.equal(findTxn('เลขที่รายการ TRTS26110509975019\n279696785'), '');
assert.equal(findTxn('เลขที่รายการ TRTS2611050997501945'), '');
// ธนาคารอื่น
assert.equal(findTxn('รหัสอ้างอิง: 2026110512345678abcDEF'), '2026110512345678abcDEF');
assert.equal(findTxn('Transaction Successful\nTransaction No. 016274101530BPP01234'), '016274101530BPP01234');
assert.equal(findTxn('Transaction Successful\n11,800.00 THB'), '');
assert.equal(findTxn(''), '');

assert.equal(txnFromFileName('DO_SLIP__e-slip-trts261006896754615.jpeg'), 'TRTS261006896754615');
assert.equal(txnFromFileName('3803.jpg'), '');
assert.equal(cleanTxn(' TRTS261105099750194 '), 'TRTS261105099750194');
assert.equal(cleanTxn('<b>x</b>'), '');
assert.equal(cleanTxn(null), '');
assert.equal(knownTxn({ slipTxn: null, fileName: '3803.jpg' }), null);
assert.equal(knownTxn({ slipTxn: '', fileName: '3803.jpg' }), '');
assert.equal(knownTxn({ slipTxn: null, fileName: 'e-slip-trts261105099750194.jpg' }), 'TRTS261105099750194');

console.log('slip-txn ok');
