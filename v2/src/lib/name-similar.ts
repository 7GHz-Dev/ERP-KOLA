/**
 * เทียบชื่อใน Master Data กันเพิ่มรายเดิมซ้ำในชื่อที่สะกดต่างกันเล็กน้อย
 *
 * ซ้ำ      = ต่างกันแค่ตัวพิมพ์เล็กใหญ่ เว้นวรรค หรือเครื่องหมาย (ABC CO., LTD. = Abc Co Ltd) — เพิ่มไม่ได้
 * ใกล้เคียง = อาจเป็นรายเดียวกัน (คนละคำลงท้ายบริษัท สะกดผิดเล็กน้อย ชื่อย่อกว่า สลับคำ) — เตือนให้คนตัดสิน
 */
export type NameRow = { id: string; code: string | null; name: string; shortName?: string | null };

const words = (name: string) => name.normalize('NFKC').toUpperCase().split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean);

/** ชื่อที่ตัดทุกอย่างที่ไม่ใช่ตัวอักษรและตัวเลข — เท่ากัน = ชื่อเดียวกัน */
export const nameKey = (name: string) => words(name).join('') || name.trim().toUpperCase();

// ภาษาไทยเขียนติดกัน จึงตัดก่อนแยกคำ
const THAI_COMPANY = /ห้างหุ้นส่วนจำกัด|ห้างหุ้นส่วน|บริษัท|จำกัด|มหาชน|หจก\.?|บจก\.?|บมจ\.?/g;
const THAI_TITLE = /^\s*(คุณ|นางสาว|น\.ส\.|นาย|นาง)\s*/;
// คำที่บอกชนิดบริษัทหรือคำนำหน้าคน ไม่ได้บอกว่าเป็นใคร
const FORM = new Set(('CO COMPANY LTD LIMITED CORP CORPORATION INC INCORPORATED LLC PLC PTE PTY PVT PRIVATE GMBH SDN BHD KK '
  + 'MR MRS MS MISS KHUN').split(' '));
// คำที่บริษัทจำนวนมากมีเหมือนกัน — ถ้านับด้วย "AAA TRADING" จะดูคล้าย "BBB TRADING"
const COMMON = new Set(('TRADING TRADE INTERNATIONAL INTER IMPORT EXPORT IMPEX GROUP LOGISTICS SHIPPING TRANSPORT ENTERPRISE '
  + 'ENTERPRISES INDUSTRY INDUSTRIES INDUSTRIAL MOTOR MOTORS AUTO AUTOMOBILE AUTOPARTS CAR CARS PARTS GLOBAL SERVICE SERVICES '
  + 'JAPAN THAILAND THAI CHINA AND THE OF').split(' '));

function parts(name: string) {
  const all = words(name.normalize('NFC').replace(THAI_TITLE, '').replace(THAI_COMPANY, ' '));
  const core = all.filter((w) => !FORM.has(w));
  const own = core.filter((w) => !COMMON.has(w));
  return { core: (core.length ? core : all).join(''), own: own.length ? own : core.length ? core : all };
}

function distance(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

const ratio = (a: string, b: string) => 1 - distance(a, b) / Math.max(a.length, b.length, 1);

/** สะกดต่างกันได้ราวหนึ่งในห้าของชื่อ — SANKYO กับ SANKIO ใช่ · ABC กับ ABD ไม่ใช่ */
const CLOSE = 0.8;

/** 0 = คนละราย · มากกว่า 0 = อาจเป็นรายเดียวกัน ยิ่งมากยิ่งเหมือน (1 = เหมือนกันเมื่อไม่นับ CO.,LTD.) */
export function nameLikeness(a: string, b: string): number {
  const x = parts(a);
  const y = parts(b);
  if (x.core === y.core) return 1;
  const joined = (w: string[]) => w.join('');
  const spelled = Math.max(
    ratio(joined(x.own), joined(y.own)),
    ratio(joined([...x.own].sort()), joined([...y.own].sort())),
  );
  if (spelled >= CLOSE) return spelled * 0.99;
  // ชื่อหนึ่งเป็นส่วนหนึ่งของอีกชื่อ เช่น SANKYO กับ SANKYO OSAKA
  const [short, long] = joined(x.own).length <= joined(y.own).length ? [x.own, y.own] : [y.own, x.own];
  return joined(short).length >= 3 && short.every((w) => long.includes(w)) ? CLOSE * 0.99 : 0;
}

/** ชื่อเดิมที่อาจเป็นรายเดียวกัน เรียงจากเหมือนที่สุด */
export function similarNames<T extends NameRow>(name: string, rows: T[], max = 5): T[] {
  return rows
    .map((row) => ({ row, score: Math.max(nameLikeness(name, row.name), row.shortName ? nameLikeness(name, row.shortName) : 0) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.row.name.localeCompare(b.row.name))
    .slice(0, max)
    .map((r) => r.row);
}
