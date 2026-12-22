import {
  YANG_MING, YM_RECIPIENT_EMAIL, YM_RECIPIENT_PHONE, letterDate,
  type CompanyNo, type DoLetterForm,
} from '@/lib/do-letter';
import {
  PAGE_H, PAGE_W, createLetterKit,
  type DoLetterData, type PageWriter, type RenderOptions,
} from '@/lib/do-letter-pdf';
import { blChoice } from '@/lib/do-letter-evergreen';
import { drawCoordinateGrid } from '@/lib/pdf-grid';

/**
 * ชุดเอกสารแลก D/O ของ YANG MING — ตามไฟล์ Word ของสายเรือ (v2/test/Yang Ming จดหมายแลกดีโอ …)
 *
 *   1. LETTER OF UNDERTAKING ในนาม MAESOT FREEZONE (ผู้รับสินค้า) ระบุ KOLA เป็นผู้รับ D/O
 *   2. Letter of Indemnity ในนาม MAESOT FREEZONE
 *   3. Letter of Indemnity ฉบับเดียวกันในนาม KOLA
 *
 * Letter of Indemnity มีสองแบบตาม BL TYPE ของงาน
 *   SWB (Sea Waybill)  → "Letter of Indemnity for Sea Waybill or Electronic Bill of Lading"
 *   อย่างอื่น (OBL/Surrender) → "Letter of Indemnity for Telex Release" (ตารางผู้ส่ง ท่าต้นทาง สินค้า)
 *
 * ช่องที่ต้นฉบับไฮไลต์สีเขียวมาจากข้อมูลงาน — เลข BL · วันที่ · เรือ/เที่ยว · เลขตู้
 * (แบบ OBL เพิ่ม ผู้ส่งสินค้า · ท่าต้นทาง · สินค้า) ที่เหลือเป็นถ้อยคำตายตัวของสายเรือ
 * ชื่อบริษัท ที่อยู่ ผู้ลงนาม ตำแหน่ง ตราและลายเซ็นมาจาก /master/do-letter ชุดเดียวกับสายอื่น
 */

export type YangMingForm = 'SWB' | 'OBL';

/** แบบไหนของ YANG MING — Sea Waybill ใช้แบบ SWB นอกนั้น (OBL / Surrender / ไม่ระบุ) ใช้แบบ Telex Release */
export function yangMingForm(blType: string | null | undefined): YangMingForm {
  return blChoice(blType) === 'SEAWAY' ? 'SWB' : 'OBL';
}

/**
 * ฟอนต์มาตรฐานของ PDF เข้ารหัสได้แค่ WinAnsi — อักษรอื่นในข้อมูลงาน (เช่นอักษรจีนในชื่อผู้ส่ง)
 * จะทำให้ออก PDF ไม่ได้ทั้งไฟล์ จึงแทนด้วย ? ส่วนอักษรไทยแยกไปวาดด้วยฟอนต์ไทยอยู่แล้ว
 */
export function winAnsiSafe(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7E\u00A0-\u00FF‘’“”–—•…\u0E00-\u0E7F]/g, '?')
    .trim();
}

const THAI = /[\u0E00-\u0E7F]/;
/** ท่อนไทยต่อเนื่อง (รวมช่องว่างระหว่างคำไทย) — ท่อนนี้วาดด้วยฟอนต์ไทย ที่เหลือฟอนต์มาตรฐาน */
const THAI_RUN = /([\u0E00-\u0E7F]+(?:\s+[\u0E00-\u0E7F]+)*)/;
/** Angsana ตัวเล็กกว่า Times/Arial ที่ขนาดเดียวกัน — ขยายท่อนไทยให้สูงพอ ๆ กับอักษรละตินข้างเคียง */
const THAI_SCALE = 1.35;

/*
 * ขอบกระดาษตามไฟล์ Word (ซ้าย 1588 · ขวา 1361 twip) — ขอบขวาคิดจาก PAGE_W ในตัววาด
 * เพราะ do-letter-pdf กับไฟล์นี้ import กันไปมา อ่าน PAGE_W ตอนโหลดโมดูลจะยังไม่มีค่า
 */
const LEFT = 79.4;

const TO_LINES: Array<[string, number]> = [
  ['To: Yang Ming Marine Transport Corp.,', LEFT],
  ['or Yang Ming (UK) LTD or Yang Ming (SINGAPORE) PTE. LTD as the Carrier', LEFT + 21],
  ['and/or the offices/agents of the Carrier', LEFT + 22.5],
  ['and/or the provider, owner, operator of the Vessel', LEFT + 22.5],
];

const ESIGN = 'Where this Letter of Indemnity is signed electronically, we confirm we agree and have the capacity to sign this Letter of Indemnity by electronic signature using a digital signature which is based on public key encryption technology (e.g. DocuSign, AdobeSign) and that this method of signature shall, for the purposes of validity, enforceability and admissibility be conclusive evidence of our intention to be bound by this Letter of Indemnity as if signed by our manuscript signature.';
const CONSIDERATION = 'In consideration of your complying with our above request, we do hereby undertake to hold you, your servant and your agent free and harmless from any liability, loss, claim or whatsoever nature which you, your servant or your agent may sustain in connection with the above-mentioned request and to indemnify you, your servant or your agent against all consequences of your so doing. In addition, we shall be responsible to bear any extra cost(s) and liability that may arise from the above subject request.';

export async function renderYangMingDoLetterPdf(
  data: DoLetterData,
  f: DoLetterForm,
  options: RenderOptions = {},
): Promise<Buffer> {
  const RIGHT = PAGE_W - 68;
  const CENTER = (LEFT + RIGHT) / 2;
  const kit = await createLetterKit();
  const { StandardFonts } = await import('@cantoo/pdf-lib');
  const embedded = await kit.embedStamps(options.stamps);
  const font = {
    times: await kit.doc.embedFont(StandardFonts.TimesRoman),
    timesBold: await kit.doc.embedFont(StandardFonts.TimesRomanBold),
    helv: await kit.doc.embedFont(StandardFonts.Helvetica),
    helvBold: await kit.doc.embedFont(StandardFonts.HelveticaBold),
  };
  type Std = typeof font.times;
  type Color = ReturnType<typeof kit.rgb>;
  const black = kit.rgb(0, 0, 0);

  // ---------- ค่าจากงาน · ที่ผู้ใช้แก้เองบนหน้าจดหมายมาก่อน ----------
  const edited = (row: keyof NonNullable<DoLetterData['overrides']>) =>
    (data.overrides?.[row] ?? '').trim();
  const blNo = winAnsiSafe(edited('blNo') || data.blNo);
  const vesselVoy = winAnsiSafe(edited('vessel') || [data.vessel, data.voyage].filter(Boolean).join('  V. '));
  const loadingPort = winAnsiSafe(edited('origin') || data.originName);
  const shipper = winAnsiSafe(data.shipperName);
  const goods = winAnsiSafe(data.goods);
  const dateText = letterDate(data.letterDate ?? new Date());
  const containers = (data.containers ?? []).map((c) => winAnsiSafe(c)).filter(Boolean);
  const kind = yangMingForm(data.blType);

  const company = (co: CompanyNo) => f.coValue(co, 'companyName', YANG_MING);
  const signerTitle = f.value('signerTitle', YANG_MING) || 'DIRECTOR';
  const email = f.value(YM_RECIPIENT_EMAIL, YANG_MING);
  const phone = f.value(YM_RECIPIENT_PHONE, YANG_MING);

  const newPage = () => {
    const w = kit.addPage();
    if (options.grid) drawCoordinateGrid(w.page, kit.latin.regular, PAGE_W, PAGE_H, kit.rgb);
    return w;
  };

  // ---------- ตัววาดข้อความ (y นับจากขอบบน = เส้นฐานของบรรทัด) ----------
  type Style = { font: Std; pt: number; bold?: boolean; underline?: boolean; color?: Color };

  /** ข้อความปนไทย-อังกฤษ — ท่อนไทยใช้ฟอนต์ไทยของชุดจดหมาย ท่อนอื่นใช้ฟอนต์มาตรฐาน */
  const parts = (s: string) => s.split(THAI_RUN).filter(Boolean);
  const measure = (s: string, st: Style) => parts(s).reduce((sum, p) => sum + (THAI.test(p)
    ? kit.widthOf(p, kit.size(st.pt * THAI_SCALE), st.bold)
    : st.font.widthOfTextAtSize(p, st.pt)), 0);

  const text = (w: PageWriter, s: string, x: number, y: number, st: Style) => {
    let cx = x;
    for (const p of parts(s)) {
      if (THAI.test(p)) {
        w.draw(p, { x: cx, y }, { bold: st.bold, pt: st.pt * THAI_SCALE });
        cx += kit.widthOf(p, kit.size(st.pt * THAI_SCALE), st.bold);
      } else {
        w.page.drawText(p, { x: cx, y: PAGE_H - y, size: st.pt, font: st.font, color: st.color ?? black });
        cx += st.font.widthOfTextAtSize(p, st.pt);
      }
    }
    if (st.underline && cx > x) {
      w.page.drawLine({
        start: { x, y: PAGE_H - y - 1.6 }, end: { x: cx, y: PAGE_H - y - 1.6 },
        thickness: st.pt / 16, color: st.color ?? black,
      });
    }
    return cx;
  };
  const centered = (w: PageWriter, s: string, y: number, st: Style, cx = CENTER) =>
    text(w, s, cx - measure(s, st) / 2, y, st);
  const right = (w: PageWriter, s: string, x: number, y: number, st: Style) =>
    text(w, s, x - measure(s, st), y, st);

  /** ตัดบรรทัดตามความกว้าง (ตรงเว้นวรรค) — คำที่ยาวเกินบรรทัดปล่อยล้นดีกว่าตัดกลางคำ */
  const wrapWords = (s: string, st: Style, width: number) => {
    const out: string[] = [];
    let line = '';
    for (const word of s.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && measure(next, st) > width) { out.push(line); line = word; } else line = next;
    }
    if (line) out.push(line);
    return out;
  };

  /**
   * ย่อหน้าภาษาอังกฤษ — justify = กระจายช่องไฟให้ชนขอบขวาเหมือนต้นฉบับ (ยกเว้นบรรทัดสุดท้าย)
   * ท่อน __ข้อความ__ ขีดเส้นใต้ตามต้นฉบับ · คืน y ของบรรทัดถัดไป
   */
  const paragraph = (
    w: PageWriter, s: string, x: number, y: number, width: number, st: Style, lh: number,
    justify = true,
  ) => {
    const words: Array<{ t: string; u: boolean }> = [];
    s.split(/(__.+?__)/).filter(Boolean).forEach((chunk) => {
      const u = chunk.startsWith('__') && chunk.endsWith('__');
      const body = u ? chunk.slice(2, -2) : chunk;
      // วงเล็บติดคำที่ขีดเส้นใต้ไม่มีช่องว่างคั่น — ต่อเข้ากับคำข้างเคียงตอนวาด
      body.split(/(\s+)/).forEach((t) => { if (t) words.push({ t, u }); });
    });
    const lines: Array<Array<{ t: string; u: boolean }>> = [];
    let cur: Array<{ t: string; u: boolean }> = [];
    const widthOfLine = (ws: typeof cur) => ws.reduce((n, wd) => n + measure(wd.t, st), 0);
    for (const wd of words) {
      if (/^\s+$/.test(wd.t)) { if (cur.length) cur.push({ t: ' ', u: wd.u }); continue; }
      if (cur.length && widthOfLine([...cur, wd]) > width) {
        while (cur.length && cur[cur.length - 1].t === ' ') cur.pop();
        lines.push(cur);
        cur = [];
      }
      cur.push(wd);
    }
    while (cur.length && cur[cur.length - 1].t === ' ') cur.pop();
    if (cur.length) lines.push(cur);

    lines.forEach((ln, i) => {
      const spaces = ln.filter((wd) => wd.t === ' ').length;
      const extra = justify && i < lines.length - 1 && spaces
        ? (width - widthOfLine(ln)) / spaces : 0;
      let cx = x;
      for (const wd of ln) {
        const ww = measure(wd.t, st) + (wd.t === ' ' ? extra : 0);
        if (wd.t !== ' ') text(w, wd.t, cx, y + i * lh, st);
        if (wd.u) {
          w.page.drawLine({
            start: { x: cx, y: PAGE_H - (y + i * lh) - 1.6 },
            end: { x: cx + ww, y: PAGE_H - (y + i * lh) - 1.6 },
            thickness: st.pt / 16, color: black,
          });
        }
        cx += ww;
      }
    });
    return y + lines.length * lh;
  };

  /** ป้ายตามด้วยค่า — ค่ายาวตัดขึ้นบรรทัดใหม่ที่คอลัมน์ของค่า · คืน y ของบรรทัดถัดไป */
  const labelled = (
    w: PageWriter, label: string, value: string, x: number, valueX: number, y: number,
    labelSt: Style, valueSt: Style, lh: number, width = RIGHT - valueX,
  ) => {
    text(w, label, x, y, labelSt);
    const lines = value ? wrapWords(value, valueSt, width) : [''];
    lines.forEach((t, i) => text(w, t, valueX, y + i * lh, valueSt));
    return y + lines.length * lh;
  };

  /** เลขตู้ทุกตู้ คั่นด้วยจุลภาค */
  const containerText = containers.join(', ');

  const bullet = (w: PageWriter, y: number) => {
    w.page.drawCircle({ x: LEFT + 22, y: PAGE_H - y + 3.4, size: 2.4, color: black });
  };

  /** ช่องติ๊ก ☐ / ☑ */
  const checkbox = (w: PageWriter, x: number, y: number, ticked: boolean) => {
    const s = 11;
    w.page.drawRectangle({ x, y: PAGE_H - y - 1.5, width: s, height: s, borderColor: black, borderWidth: 0.9 });
    if (ticked) {
      w.page.drawLine({ start: { x: x + 2, y: PAGE_H - y + 4 }, end: { x: x + 4.6, y: PAGE_H - y + 1 }, thickness: 1.4, color: black });
      w.page.drawLine({ start: { x: x + 4.6, y: PAGE_H - y + 1 }, end: { x: x + 10, y: PAGE_H - y + 8.5 }, thickness: 1.4, color: black });
    }
  };

  /** หัวจดหมาย — ชื่อบริษัทตัวหนา ที่อยู่ตัวเล็กตัดบรรทัดกึ่งกลาง · คืน y ใต้หัวจดหมาย */
  const letterhead = (w: PageWriter, co: CompanyNo) => {
    centered(w, company(co), 57, { font: font.timesBold, pt: 14, bold: true });
    const addrSt = { font: font.times, pt: 8 };
    const address = winAnsiSafe(f.coValue(co, 'companyAddress', YANG_MING));
    const lines = wrapWords(address, addrSt, 400);
    lines.forEach((t, i) => centered(w, t, 68 + i * 9.5, addrSt));
    return 68 + lines.length * 9.5;
  };

  /**
   * ผู้ลงนาม — ชื่อในวงเล็บ ตำแหน่ง แล้วบรรทัดใต้ลายเซ็น
   * ลายเซ็นวางเหนือชื่อ ตราประทับวางขวาของชื่อ (ชื่อชิดซ้ายของหน้า วางตราไว้ซ้ายจะหลุดกระดาษ)
   */
  const signature = (
    w: PageWriter, co: CompanyNo, y: number, st: Style, titleSt: Style, caption: string, captionSt: Style,
  ) => {
    const signer = winAnsiSafe(f.coValue(co, 'signerName', YANG_MING));
    const name = signer ? `(${signer})` : '';
    const nameW = measure(name, st);
    const stampW = f.block(`ym.stamp${co}`, YANG_MING).gap;
    const signW = f.block(`ym.sign${co}`, YANG_MING).gap;
    w.image(embedded[co]?.sign, { x: LEFT + 6, y: y - 50, width: signW });
    w.image(embedded[co]?.stamp, { x: LEFT + Math.max(nameW, 120) + 18, y: y - stampW * 0.7, width: stampW });
    if (name) text(w, name, LEFT + 2, y, st);
    text(w, signerTitle, LEFT + 10, y + 22, titleSt);
    text(w, caption, LEFT, y + 22 + 24, captionSt);
  };

  // ---------- 1 · LETTER OF UNDERTAKING (ในนามผู้รับสินค้า) ----------
  const undertaking = () => {
    const co: CompanyNo = 2;
    const w = newPage();
    letterhead(w, co);
    const body: Style = { font: font.times, pt: 11 };
    const lh = 12.7;
    centered(w, 'LETTER OF UNDERTAKING', 90, body);

    let x = text(w, 'Re : :', LEFT, 103, body);
    x = text(w, blNo, x + 1, 103, body);
    text(w, ' (shipment details – B/L no. or Booking no.)', x, 103, body);
    paragraph(w, 'The undersigned undertake to provide you for the recipient of Delivery Order (D/O) regarding the shipment in question but not limited to:', LEFT, 115.5, RIGHT - LEFT, body, lh, false);

    const TEXT_X = LEFT + 36;
    bullet(w, 143);
    x = text(w, 'Name of Recipient for Delivery Order (D/O) (ชื่อผู้รับใบปล่อยสินค้า) : ', TEXT_X, 143, body);
    text(w, winAnsiSafe(company(1)), x, 143, { font: font.times, pt: 9 });

    // กล่องอีเมลผู้รับ D/O
    const narrow: Style = { font: font.helv, pt: 8.5 };
    text(w, 'E-Mail address', LEFT + 1, 162, narrow);
    text(w, '(อีเมลของผู้รับใบปล่อยสินค้า (D/O))', LEFT + 1, 174, narrow);
    w.page.drawRectangle({
      x: 214.5, y: PAGE_H - 186, width: 337.5, height: 30, borderColor: black, borderWidth: 0.7,
    });
    text(w, winAnsiSafe(email), 219, 165, {
      font: font.helv, pt: 10.5, underline: true, color: kit.rgb(0.07, 0.33, 0.8),
    });
    const remark: Style = { font: font.helvBold, pt: 8.5, bold: true };
    right(w, 'Remark (หมายเหตุ)', 208, 198, remark);
    text(w, 'Please indicate personal email only (กรุณาระบุอีเมลที่ใช้ส่วนตัวหรือส่วนบุคคลเท่านั้น)', 220, 198,
      { ...remark, underline: true });

    bullet(w, 214);
    x = text(w, 'Telephone number (เบอร์โทรติดต่อของผู้รับใบปล่อยสินค้า (D/O) ข้างต้น): ', TEXT_X, 214, body);
    text(w, winAnsiSafe(phone), x, 214, { font: font.helvBold, pt: 12, color: kit.rgb(0.12, 0.23, 0.37) });
    bullet(w, 230);
    text(w, `Name of Consignee : ${winAnsiSafe(company(2))}`, TEXT_X, 230, body);

    let y = 252;
    y = paragraph(w, 'The undersigned guarantee that the Recipient for Delivery Order (D/O) as above is responsible for receiving the Delivery Order (D/O) of this shipment from Yang Ming Line (Thailand) Co., Ltd.', LEFT, y, RIGHT - LEFT, body, lh, false);
    y = paragraph(w, 'I am aware that a risk will may be occurred by related party in respect of any incomplete or wrong information regarding subject shipment.', LEFT, y, RIGHT - LEFT, body, lh, false);
    y = paragraph(w, 'In consideration of you accepting our demand with above, we also hereby agree as follows:', LEFT, y, RIGHT - LEFT, body, lh, false);

    const items = [
      'In view of the risk mentioned above, the undersigned also guarantee that we will be responsible to settle all handling expenses for this shipment would be occurred',
      'To indemnify you, your servants and agents and to hold all of you harmless in respect of any liability loss, damage, fines, expense or costs (including all legal costs) of whatsoever nature which you may sustain by reason of or in relation to your compliance of our above request.',
      'In the event of any proceedings being commenced against you or any of your servants and/or agents in connection with the foregoing, we hereby provide any of you on your demand with sufficient funds to defend the same.',
      'This undertaking shall be governed by and construed in accordance with the laws of England and any dispute arising out thereof shall be subject to the terms and conditions of the governing Yang Ming Marine Transport Corp. Bill of Lading. The Carrier reserves the right to bring any action before any competent jurisdiction at its sole and absolute discretion.',
      ESIGN,
    ];
    const ITEM_X = LEFT + 18;
    items.forEach((item, i) => {
      y += 12;
      text(w, `${i + 1}.`, LEFT, y, body);
      y = paragraph(w, item, ITEM_X, y, RIGHT - ITEM_X, body, 12.9);
    });

    y += 18;
    text(w, 'Yours faithfully', LEFT + 5, y, body);
    text(w, 'For and on behalf of', LEFT, y + lh, body);
    signature(w, co, y + lh + 52,
      { font: font.timesBold, pt: 14, bold: true },
      { font: font.timesBold, pt: 8, bold: true },
      '(Consignee’s Company Chop & Signature)', body);
  };

  // ---------- 2–3 · Letter of Indemnity ----------
  const arial: Style = { font: font.helv, pt: 11 };
  const LH = 12.5;

  /** วันที่ชิดขวา + ผู้รับจดหมาย (To:) · คืน y ใต้บล็อก */
  const dateAndTo = (w: PageWriter, y: number, bracket: boolean) => {
    const date = bracket ? `[${dateText}]` : dateText;
    const end = 511.5;
    const dx = end - arial.font.widthOfTextAtSize(date, 11);
    right(w, 'Date: ', dx, y, arial);
    text(w, date, dx, y, arial);
    TO_LINES.forEach(([t, x], i) => text(w, t, x, y + 13 + i * LH, arial));
    return y + 13 + TO_LINES.length * LH;
  };

  const signBlock = (w: PageWriter, co: CompanyNo, y: number, caption: string) => {
    text(w, 'Yours faithfully,', LEFT, y, arial);
    signature(w, co, y + 50,
      { font: font.helvBold, pt: 11, bold: true },
      { font: font.helvBold, pt: 9.5, bold: true },
      caption, arial);
  };

  /** แบบ Sea Waybill / eB/L */
  const indemnitySwb = (co: CompanyNo) => {
    const w = newPage();
    const top = letterhead(w, co);
    let y = Math.max(top + 22, 106);
    centered(w, 'Letter of Indemnity for Sea Waybill or Electronic Bill of Lading', y,
      { font: font.helvBold, pt: 13, bold: true, underline: true });
    y = dateAndTo(w, y + 26, false);

    y += 22;
    const valueSt = arial;
    const lbl = (label: string, value: string) => {
      const x = text(w, `${label} `, LEFT, y, arial);
      y = labelled(w, '', value, x, x, y, arial, valueSt, LH);
    };
    lbl('Vessel/Voyage:', vesselVoy);
    lbl('Sea Waybill or eB/L number: :', blNo);
    lbl('Container number:', containerText);

    y += 24;
    checkbox(w, LEFT + 1, y, kind === 'SWB');
    text(w, 'For Sea Waybill Shipment', LEFT + 18, y, arial);
    y = paragraph(w, 'We the undersigned, as the party named as consignee and the sole party entitled to take delivery of the subject cargo, hereby request you to release the corresponding import release order or delivery order to the bearer of this letter of Indemnity with the original signature and company stamp of the Consignee upon all due charges paid to you.', LEFT, y + 16, RIGHT - LEFT, arial, LH);

    y += 22;
    checkbox(w, LEFT + 1, y, false);
    text(w, 'For the eB/L Shipment', LEFT + 18, y, arial);
    y = paragraph(w, 'The electronic original bills of lading (the eB/L) which is consigned or endorsed to us, we confirm that we are the only entitled party to take delivery of the subject cargo and had already transferred the eB/L to your platform. We hereby request you to release the corresponding import release order or delivery order to the bearer of this letter of Indemnity with the original signature and company stamp of the Consignee upon all due charges paid to you.', LEFT, y + 16, RIGHT - LEFT, arial, LH);

    y = paragraph(w, CONSIDERATION, LEFT, y + LH, RIGHT - LEFT, arial, LH);
    y = paragraph(w, ESIGN, LEFT, y + LH, RIGHT - LEFT, arial, LH, false);
    signBlock(w, co, y + LH + 4, '(Consignee’s Seal & Signature)');
  };

  /** แบบ OBL — Telex Release */
  const indemnityObl = (co: CompanyNo) => {
    const w = newPage();
    const top = letterhead(w, co);
    let y = Math.max(top + 20, 104);
    centered(w, 'Letter of Indemnity for Telex Release', y, { font: font.times, pt: 12, underline: true });
    y = dateAndTo(w, y + 22, true);

    // ตารางรายละเอียด — ป้ายคอลัมน์ซ้าย ค่าเริ่มที่คอลัมน์เดียวกัน
    y += 22;
    const VALUE_X = LEFT + 109;
    const ROW = 15;
    const small: Style = { font: font.helv, pt: 10 };
    const row = (label: string, value: string, st: Style = arial, width?: number) => {
      const next = labelled(w, label, value, LEFT, VALUE_X, y, arial, st, 12, width);
      y = Math.max(next - 12 + ROW, y + ROW);
    };
    row('Vessel / Voyage:', vesselVoy);
    row('Name of Shipper:', shipper, small);
    row('Name of Consignee:', winAnsiSafe(company(2)), small);
    row('B/L No.:', blNo);
    // ตู้เยอะ ย่อตัวอักษรลงให้ทั้งหน้ายังจบในแผ่นเดียว
    row('Container No.:', containerText, containers.length > 8 ? small : arial);
    // ท่าต้นทางกับปลายทางอยู่แถวเดียวกัน
    const DELIVERY_X = LEFT + 241;
    text(w, 'Place of Delivery:', DELIVERY_X, y, small);
    text(w, 'LAEM CHABANG', DELIVERY_X + 90, y, small);
    row('Loading Port:', loadingPort, small, DELIVERY_X - VALUE_X - 6);
    row('Goods:', goods, small);

    const width = RIGHT - LEFT;
    const gap = 9;
    y = paragraph(w, 'The above cargo was shipped on the above ship by [__insert name of Shipper__] and consigned to [__insert name of Consignee or party to whose order the bill of lading is made out, as appropriate__] for delivery at the port of [__insert name of discharge port stated in the bill of lading__].', LEFT, y + gap, width, arial, LH);
    y = paragraph(w, 'The original bills of lading were already surrendered to your agents for telex release. We the undersigned, as the party named as consignee and the sole party entitled to take delivery of the subject cargo, hereby request you to release the corresponding import release order or delivery order to to the bearer of this letter of Indemnity with the original signature and company stamp of the Consignee upon all due charges paid to you.', LEFT, y + gap, width, arial, LH);
    y = paragraph(w, CONSIDERATION, LEFT, y + gap, width, arial, LH);
    y = paragraph(w, 'We agree that all rights and liabilities in respect of the said carriage shall be subject to this Letter of Indemnity and both sides of YM’s Bill of Lading which terms and conditions on the reverse side can be viewed on YM website “https://www.yangming.com/service/Useful_Info/BL_Clause.aspx” as adopted by the latest edition before the on board date of the subject shipment.', LEFT, y + gap, width, arial, LH, false);
    y = paragraph(w, ESIGN, LEFT, y + gap, width, arial, LH);
    signBlock(w, co, y + gap + 4, '(Consignee’s Company Seal & Signature)');
  };

  undertaking();
  // ในนามผู้รับสินค้า (MAESOT FREEZONE) ก่อน แล้วตามด้วย KOLA — ตามลำดับในไฟล์ต้นฉบับ
  for (const co of [2, 1] as const) {
    if (kind === 'SWB') indemnitySwb(co);
    else indemnityObl(co);
  }

  return kit.save();
}
