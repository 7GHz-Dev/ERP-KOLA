import assert from 'node:assert/strict';
import * as pdfLib from '@cantoo/pdf-lib';
import {
  DO_LETTER_FIELDS, EVERGREEN_BLOCKS, LETTER_BLOCKS, YANG_MING, YANG_MING_BLOCKS, blocksFor, fieldsFor,
  SHIPPING_LINE_COMPANIES, matchShippingLine, vesselVoyage,
  type DoLetterForm,
} from '../src/lib/do-letter';
import { renderDoLetterPdf } from '../src/lib/do-letter-pdf';
import {
  amountText, blChoice, depositTotal, slashDate, thaiLetterDate,
} from '../src/lib/do-letter-evergreen';
import { winAnsiSafe, yangMingForm } from '../src/lib/do-letter-yangming';

/** แบบฟอร์มที่ใช้แต่ค่าตั้งต้นในโค้ด — ไม่ต้องต่อฐานข้อมูล */
function defaultForm(): DoLetterForm {
  const fallback = new Map(DO_LETTER_FIELDS.map((f) => [f.key, f.fallback]));
  return {
    raw: () => '',
    value: (k) => fallback.get(k) ?? '',
    coValue: (co, k) => fallback.get(`co${co}.${k}`) ?? '',
    attentionCompany: () => '',
    block: (k) => {
      const b = [...LETTER_BLOCKS, ...EVERGREEN_BLOCKS, ...YANG_MING_BLOCKS].find((x) => x.key === k)!;
      return { ...b, gap: b.gap ?? 21 };
    },
  };
}

async function main() {
  assert.equal(matchShippingLine('EVERGREEN LINE'), 'EVERGREEN');
  assert.equal(matchShippingLine('EVERGREEN'), 'EVERGREEN');

  assert.equal(thaiLetterDate('2026-10-01'), 'วันที่ 1 เดือน ตุลาคม พ.ศ. 2569');
  assert.equal(slashDate('2026-10-01'), '01/10/2026');
  // ข้อความวันที่ที่ผู้ใช้พิมพ์เองคืนตามเดิม
  assert.equal(slashDate('1 OCTOBER 2026'), '1 OCTOBER 2026');

  assert.equal(blChoice('SWB'), 'SEAWAY');
  assert.equal(blChoice('S'), 'SURRENDER');
  assert.equal(blChoice('Surrendered'), 'SURRENDER');
  assert.equal(blChoice('OBL'), null);
  assert.equal(blChoice(null), null);

  const base = {
    shippingLine: 'EVERGREEN', blNo: 'EGLV300600019781', vessel: 'EVER LUCKY', voyage: '0012-084E',
    eta: '2026-10-01', portName: null, originName: null, blType: 'SWB',
  };
  const pages = async (data: Parameters<typeof renderDoLetterPdf>[0]) =>
    (await pdfLib.PDFDocument.load(await renderDoLetterPdf(data, defaultForm()))).getPageCount();

  // จดหมาย KOLA + MAESOT FREEZONE + ยืนยันค่ามัดจำ + ใบลากตู้ 4 แผ่น (เลขตู้ครบในแผ่นเดียว)
  assert.equal(await pages({ ...base, containers: ['TRHU6287406'] }), 7);
  assert.equal(await pages({ ...base, containers: ['TRHU6287406', 'TCLU1122336', 'SEGU9025014'] }), 7);
  // ยังไม่มีเลขตู้ก็ยังออกใบลากตู้ให้เขียนมือ
  assert.equal(await pages({ ...base, containers: [] }), 7);
  // ตู้เยอะก็ยังเป็น 7 หน้า
  const many = Array.from({ length: 24 }, (_, i) => `EGHU${String(1000000 + i)}`);
  assert.equal(await pages({ ...base, containers: many }), 7);

  // ค่ามัดจำ = ต่อตู้ × จำนวนตู้ · ไม่ได้ตั้งใช้ 8,000
  assert.equal(depositTotal('', 3), 24000);
  assert.equal(depositTotal('9,500', 2), 19000);
  assert.equal(depositTotal('abc', 1), 8000);
  // ยังไม่มีเลขตู้ใช้ยอดที่บันทึกไว้กับงาน ไม่มีก็เว้นว่างให้เขียนมือ
  assert.equal(depositTotal('8000', 0, '16000'), 16000);
  assert.equal(depositTotal('8000', 0, null), null);
  assert.equal(amountText(24000), '24,000');

  // แท็บ EVERGREEN มีชุดช่องและตำแหน่งของตัวเอง ไม่ปนกับจดหมายโครงกลาง
  assert.ok(blocksFor('EVERGREEN').every((b) => b.key.startsWith('eg.')));
  assert.ok(blocksFor('WAN HAI').every((b) => !b.key.startsWith('eg.')));
  assert.ok(fieldsFor('EVERGREEN').some((f) => f.key === 'eg.depositPerContainer'));
  assert.ok(!fieldsFor('EVERGREEN').some((f) => f.key === 'subject'));
  assert.ok(!fieldsFor('').some((f) => f.key === 'eg.depositPerContainer'));
  // สายอื่นยังเป็นจดหมายสองใบเหมือนเดิม
  assert.equal(await pages({ ...base, shippingLine: 'WAN HAI' }), 2);

  // ยอดมัดจำที่แก้เองบนหน้า 3 ยังออกครบ 7 หน้า
  assert.equal(await pages({ ...base, containers: ['TRHU6287406'], overrides: { deposit: '12,345 บาท' } }), 7);

  // ---------- YANG MING ----------
  assert.equal(matchShippingLine('YANG MING'), YANG_MING);
  assert.equal(yangMingForm('SWB'), 'SWB');
  assert.equal(yangMingForm('S'), 'OBL');
  assert.equal(yangMingForm('OBL'), 'OBL');
  assert.equal(yangMingForm(null), 'OBL');
  // อักษรนอก WinAnsi ในข้อมูลงานต้องไม่ทำให้ออก PDF ไม่ได้
  assert.equal(winAnsiSafe('上海 FOODS\nCO'), '?? FOODS CO');
  const ym = {
    ...base, shippingLine: YANG_MING, blNo: 'YMJAZ580088019', originName: 'KHOR AL FAKKAN',
    shipperName: 'ACHAKZAI 上海 INDUSTRIES', goods: 'CIGARETTES', containers: ['SEGU1392667'],
  };
  // LETTER OF UNDERTAKING + Letter of Indemnity ในนาม MAESOT FREEZONE และ KOLA
  assert.equal(await pages({ ...ym, blType: 'SWB' }), 3);
  assert.equal(await pages({ ...ym, blType: 'S' }), 3);
  assert.equal(await pages({ ...ym, blType: 'S', containers: many }), 3);
  assert.ok(blocksFor(YANG_MING).every((b) => b.key.startsWith('ym.')));
  assert.ok(fieldsFor(YANG_MING).some((f) => f.key === 'ym.recipientEmail'));
  assert.ok(fieldsFor(YANG_MING).some((f) => f.key === 'co1.signerName'));
  assert.ok(!fieldsFor(YANG_MING).some((f) => f.key === 'eg.depositPerContainer'));
  assert.ok(!fieldsFor('').some((f) => f.key === 'ym.recipientEmail'));

  // ---------- DSV — จดหมายสองใบโครงกลาง ชื่อเรือคั่นด้วย / ตามต้นฉบับ ----------
  assert.equal(matchShippingLine('DSV'), 'DSV');
  assert.equal(matchShippingLine('DSV Air & Sea Ltd.'), 'DSV');
  assert.equal(SHIPPING_LINE_COMPANIES.DSV, 'DSV AIR & SEA LTD.');
  assert.equal(vesselVoyage('DSV', 'INFINITY', '2650S'), 'INFINITY / 2650S');
  assert.equal(vesselVoyage('DSV', 'INFINITY', null), 'INFINITY');
  assert.equal(vesselVoyage('WAN HAI', 'WAN HAI 1', 'S001'), 'WAN HAI 1  V. S001');
  assert.equal(vesselVoyage('EVERGREEN', 'EVER LUCKY', '0012-084E'), 'EVER LUCKY 0012-084E');
  assert.equal(vesselVoyage(null, null, null), null);
  assert.equal(await pages({ ...base, shippingLine: 'DSV' }), 2);

  console.log('do-letter-evergreen ok');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
