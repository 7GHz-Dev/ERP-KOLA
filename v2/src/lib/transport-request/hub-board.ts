import { carryText, type CarryRow } from './carry';
import { canUndoCarry, STATUS_LABEL, type HubRow, type HubStatus } from './hub';
import { keyOf } from './parse';
import type { Dest, DestStatus, RoundStatus } from './rounds';
import { dm, fieldText } from './sent';

/**
 * หน้ากลางแพลนลากตู้ KOLA (/tr/plan/<key>) — ข้อมูลรายวันที่ ERP KOLA / ERP SHIPME / ERP TTN ดูร่วมกัน · ฟังก์ชันล้วน
 * (โหลดจากฐานข้อมูลที่ hub-store.hubBoard · แถวคัดลอกที่ hub-copy.ts)
 *
 * คอลัมน์ตามที่ผู้ใช้กำหนด 8 ธ.ค. 69 — ที่มาของแต่ละช่อง:
 *   ชนิดงาน = ไฟล์งานของชีต (MSFZ / TRANSIT) · PIC = คอลัมน์ CUSTOMER ของชีต · ชนิดสินค้า / PORT OF DISCHARGE = งาน KOLA
 *   น้ำหนักรวมตามเอกสาร = WEIGHT ของชีต ไม่มี = น้ำหนักรวมของงาน KOLA · ปลายทาง = MSFZ เสมอสำหรับงาน MSFZ นอกนั้น "ท่าส่งออก" ของชีต
 *   DO = สถานะของงาน KOLA · E-OFFICE = ไฟล์ E-Office ที่อัปให้ SHIPME (เชื่อม SHIPME ไม่ได้ = ใช้สถานะส่ง E-Office ของงาน KOLA) (ไม่ส่งให้ ERP TTN)
 *   ชิปปิ้ง = ชิปปิ้งที่รับผิดชอบในแพลนงานของ SHIPME (คอลัมน์ท้ายตาราง — ผู้ใช้กำหนด 17 ธ.ค. 69)
 *   DO ยังไม่อนุมัติ / ยังไม่มีไฟล์ E-Office = ช่องเน้นสีเหลือง (doReady / eofficeReady)
 * ตู้ตกค้าง (ผู้ใช้กำหนด 23 ธ.ค. 69): วันใหม่ = แถวบนสุดพร้อมป้าย นับยอดตามปกติ · วันเดิม = carriedOut (ค่าตอนที่ค้าง ไม่นับยอด ไม่คัดลอก กดอะไรไม่ได้)
 * แถวอยู่ที่วันลากที่ปลายทางถือ · การแก้ไขที่รอคอนเฟิร์มแสดงเป็นค่าใหม่ + บอกช่องที่เปลี่ยน
 */

export type JobInfo = {
  product: string; pod: string; grossWeight: number | null;
  doExchangedAt: string | null; doCompletedAt: string | null; eofficeSentAt: string | null;
};

/**
 * ข้อมูลจาก SHIPME ต่อ BL (hub-store ถาม kolaHubInfo) — eofficeAt = เวลาอัปไฟล์ E-Office ปัจจุบัน ('' = ยังไม่มีไฟล์)
 * phone = เบอร์ชิปปิ้ง: ไม่แสดงที่หน้ากลาง ส่งต่อให้ Transport plan ของ ERP TTN เท่านั้น (ttnShippingRows · ผู้ใช้กำหนด 17 ธ.ค. 69)
 */
export type ShipmeInfo = { shipping: string; phone: string; eofficeAt: string; eofficeBy: string };

/** แถวที่ส่งให้ ERP TTN (kola_set_shipping_contacts) — ตู้ใน Transport plan ของ TTN จับคู่ด้วย BL + วันรับตู้ */
export type TtnShippingRow = { bl: string; plan_date: string; name: string; phone: string };

/**
 * ชื่อ / เบอร์ชิปปิ้งของ BL ที่ TTN มีงานแล้ว = Confirmed · ใช้ค่าที่ปลายทางถืออยู่ (การแก้ไขที่รอคอนเฟิร์มยังไม่ถึง TTN)
 * ไม่มีทั้งชื่อและเบอร์ = ไม่ส่ง
 */
export function ttnShippingRows(rows: HubRow[], info: Map<string, ShipmeInfo>): TtnShippingRow[] {
  return rows.flatMap((h) => {
    const s = info.get(h.blKey);
    if (h.status !== 'confirmed' || !s || (!s.shipping.trim() && !s.phone.trim())) return [];
    return [{ bl: h.bl, plan_date: h.transportDate, name: s.shipping.trim(), phone: s.phone.trim() }];
  });
}

export type HubItem = {
  /** คีย์ของแถวในฐานข้อมูล (ปุ่ม Confirm / ลบ / ขอยกเลิกใช้คีย์นี้) — bl อาจเป็นเลขใหม่ที่รอคอนเฟิร์ม */
  blKey: string; bl: string;
  /** วันลากที่ปลายทางถือ (การแก้ไขที่รออาจขอเลื่อน = moveTo) */
  date: string;
  kind: 'MSFZ' | 'TRANSIT'; pic: string; eta: string; shipper: string; product: string;
  quantity: number; containers: string[]; weightKg: number | null; shipline: string; port: string; pod: string; destination: string;
  doText: '' | 'รอสายเรืออนุมัติ' | 'อนุมัติเรียบร้อย'; eoffice: boolean;
  /** DO อนุมัติเรียบร้อย · มีไฟล์ E-Office (ไม่พร้อม = เน้นสีเหลือง) */
  doReady: boolean; eofficeReady: boolean;
  /** สถานะ E-OFFICE ที่แสดง เช่น 'ส่งไฟล์แล้ว 17/12 10:05' · 'ยังไม่มีไฟล์' */
  eofficeText: string;
  /** ชิปปิ้งจาก SHIPME ('' = ยังไม่กำหนด / เชื่อม SHIPME ไม่ได้) */
  shipping: string;
  status: HubStatus;
  /** สถานะที่ปลายทางของรอบล่าสุด เช่น 'SHIPME ✓ 9/12 14:05' · 'TTN ⏳' · 'TTN: รอเลขตู้' */
  dests: string[];
  /** การแก้ไขที่รอคอนเฟิร์ม (ข้อความสั้นต่อช่อง) · ว่าง = ไม่มี */
  pending: string[];
  /** ชื่อช่องของ HubItem ที่แสดงค่าใหม่ (หน้าเว็บเน้นสี) */
  changed: string[];
  /** วันลากใหม่ที่รอคอนเฟิร์ม ('' = ไม่ได้ย้ายวัน) */
  moveTo: string;
  missing: boolean; cancelReason: string;
  /** ตู้ตกค้างจากวันก่อน · canUndo = กด "ยกเลิกตกค้าง" ได้ */
  carry: { text: string; canUndo: boolean } | null;
  /** TTN รับทราบแล้วแต่บางตู้รับไปก่อน จึงไม่ถูกย้าย ('' = ไม่มี) */
  carryWarn: string;
  /** แถวที่อัปเดตล่าสุดของวันนั้น */
  hot: boolean;
  at: string; by: string;
};

/** แถวเทาของวันเดิม: BL ที่ตกค้างไปลากวันอื่น — ค่าตอนที่ค้าง */
export type CarriedOut = {
  id: string; bl: string; kind: 'MSFZ' | 'TRANSIT'; pic: string; eta: string; shipper: string; containers: string[]; boxes: number;
  weightKg: number | null; shipline: string; port: string; destination: string; toDate: string; text: string;
};

export type HubDay = {
  date: string; items: HubItem[]; bls: number; boxes: number; counts: Record<HubStatus, number>;
  lastAt: string; lastBy: string;
  /** BL ที่ขอเลื่อนมาวันนี้แต่ยังไม่คอนเฟิร์ม (แถวยังอยู่วันเดิม) */
  notes: string[];
  /** ตกค้างมาจากวันก่อน (รวมอยู่ในยอดของวันแล้ว) · ตกค้างไปวันอื่น (ไม่รวม) */
  carriedIn: { bls: number; boxes: number }; carriedOut: CarriedOut[];
};

const DEST_SHORT: Record<Dest, string> = { shipme: 'SHIPME', ttn: 'TTN' };
/** ช่องของสำเนา → ช่องของ HubItem (transportDate ไม่ใช่คอลัมน์ — แสดงเป็นการย้ายวัน · vesselName ไม่แสดง) */
const CHANGED: Record<string, string> = {
  bl: 'bl', source: 'kind', eta: 'eta', customer: 'shipper', containers: 'containers', quantity: 'quantity', vessel: 'shipline',
  port: 'port', sheetCustomer: 'pic', weightKg: 'weightKg', destination: 'destination',
};

/** เวลาไทย d/m HH:mm */
function when(iso: string | null): string {
  const t = iso ? new Date(iso).getTime() : NaN;
  if (Number.isNaN(t)) return '';
  const d = new Date(t + 7 * 3600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCDate()}/${d.getUTCMonth() + 1} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

function destLabel(dest: Dest, s: DestStatus): string {
  const name = DEST_SHORT[dest];
  if (s.state === 'acked') return [name, '✓', when(s.ackedAt)].filter(Boolean).join(' ');
  if (s.state === 'pending') return `${name} ⏳`;
  if (s.state === 'failed') return `${name} ❗ ส่งไม่ถึง`;
  return `${name} รอส่ง`;
}

const kg = (v: string | number | null | undefined) => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) && n > 0 ? n : null; };

const kindOf = (source: string) => (source === 'MAESOT FREEZONE' ? 'MSFZ' : 'TRANSIT');

/** ผลรับทราบของ TTN บอกว่ามีตู้ของ BL นี้ที่คนขับรับไปแล้วจึงไม่ย้าย — "รับตู้แล้วไม่ย้าย 1 (BL1, BL2)" (ERP-TTN 2026122302_kola_carryover.sql) */
function pickedUp(round: RoundStatus | undefined, bl: string): boolean {
  if (round?.ttn.state !== 'acked') return false;
  const from = round.ttn.detail.split('รับตู้แล้วไม่ย้าย ')[1]?.replace(/^\d+ \(/, '');
  // เลข BL มีวงเล็บได้ (KG…(JJ…)) — ตัดท้ายที่ ")" ตัวสุดท้ายก่อนหัวข้อถัดไป
  return Boolean(from) && from!.split(' · ')[0].replace(/\)$/, '').split(', ').some((x) => keyOf(x) === keyOf(bl));
}

const carriedOutOf = (r: CarryRow): CarriedOut => ({
  id: r.id, bl: r.values.bl, kind: kindOf(r.values.source), pic: (r.values.sheetCustomer ?? '').trim(), eta: r.values.eta, shipper: r.values.customer,
  containers: r.values.containers, boxes: r.values.containers.length || r.values.quantity, weightKg: kg(r.values.weightKg),
  shipline: r.values.vessel, port: r.values.port, destination: kindOf(r.values.source) === 'MSFZ' ? 'MSFZ' : (r.values.destination ?? '').trim(),
  toDate: r.toDate, text: `ตกค้าง → ลาก ${dm(r.toDate)}${r.reason ? ` · ${r.reason}` : ''}`,
});

/** shipme: undefined = เชื่อม SHIPME ไม่ได้ (ใช้สถานะของงาน KOLA) · null = SHIPME ไม่มีข้อมูลของ BL นี้ */
function itemOf(h: HubRow, job: JobInfo | undefined, round: RoundStatus | undefined, shipme: ShipmeInfo | null | undefined): HubItem {
  const v = h.pending?.values ?? h;
  const kind = kindOf(v.source);
  const fields = h.pending?.fields ?? {};
  // Waiting ยังไม่เคยส่งปลายทาง — รอบเก่าของ BL เดียวกัน (ยกเลิกแล้วส่งเข้ามาใหม่) ไม่เกี่ยว
  const dests = h.status === 'waiting' || !round ? []
    : (['shipme', 'ttn'] as const).filter((d) => round[d].state !== 'none').map((d) => destLabel(d, round[d]));
  if (h.status === 'confirmed' && !h.containers.length && (!round || round.ttn.state === 'none')) dests.push('TTN: รอเลขตู้');
  const eofficeReady = shipme === undefined ? Boolean(job?.eofficeSentAt) : Boolean(shipme?.eofficeAt);
  const eofficeText = shipme === undefined ? (eofficeReady ? '✓' : '')
    : shipme?.eofficeAt ? ['ส่งไฟล์แล้ว', when(shipme.eofficeAt)].filter(Boolean).join(' ') : 'ยังไม่มีไฟล์';
  return {
    blKey: h.blKey, bl: v.bl, date: h.transportDate, kind, pic: (v.sheetCustomer ?? '').trim(), eta: v.eta, shipper: v.customer, product: job?.product ?? '',
    quantity: v.containers.length || v.quantity, containers: v.containers, weightKg: kg(v.weightKg) ?? kg(job?.grossWeight),
    shipline: v.vessel, port: v.port, pod: job?.pod ?? '', destination: kind === 'MSFZ' ? 'MSFZ' : (v.destination ?? '').trim(),
    doText: job?.doCompletedAt ? 'อนุมัติเรียบร้อย' : job?.doExchangedAt ? 'รอสายเรืออนุมัติ' : '', eoffice: Boolean(job?.eofficeSentAt),
    doReady: Boolean(job?.doCompletedAt), eofficeReady, eofficeText, shipping: shipme?.shipping ?? '',
    status: h.status, dests,
    pending: Object.entries(fields).map(([k, f]) => fieldText(k, f)),
    changed: Object.keys(fields).flatMap((k) => (CHANGED[k] ? [CHANGED[k]] : [])),
    moveTo: h.pending && h.pending.values.transportDate !== h.transportDate ? h.pending.values.transportDate : '',
    missing: h.missing, cancelReason: h.cancelReason,
    carry: h.carry ? { text: carryText(h.carry), canUndo: canUndoCarry(h) } : null,
    carryWarn: h.carry && pickedUp(round, v.bl) ? 'TTN: คนขับรับตู้แล้วบางตู้ — ตู้นั้นไม่ถูกย้าย ตรวจกับ Fleet' : '',
    hot: false, at: h.sentAt, by: h.sentBy,
  };
}

/**
 * rows = แถวของหน้ากลาง (hub-store.hubFrom) · jobs = jobId → ข้อมูลงาน KOLA · rounds = blKey → รอบการส่งล่าสุดของ BL นั้น
 * carried = ประวัติตู้ตกค้างของช่วงนี้ (รวมของ BL ที่ยกเลิกไปแล้ว)
 * วันก่อน from ไม่แสดง — ยกเว้นแถวที่รอคอนเฟิร์มย้ายเข้ามาในช่วง: ไปอยู่ที่วันใหม่ (ไม่งั้นไม่มีที่ให้กด Confirm)
 */
export function hubDays(rows: HubRow[], jobs: Map<string, JobInfo>, rounds: Map<string, RoundStatus>, from: string,
  shipme: Map<string, ShipmeInfo> | null = null, carried: CarryRow[] = []): HubDay[] {
  const days = new Map<string, HubDay>();
  const day = (date: string) => {
    let d = days.get(date);
    if (!d) days.set(date, (d = { date, items: [], bls: 0, boxes: 0, counts: { waiting: 0, confirmed: 0, cancel_requested: 0 }, lastAt: '', lastBy: '', notes: [], carriedIn: { bls: 0, boxes: 0 }, carriedOut: [] }));
    return d;
  };
  for (const h of rows) {
    const item = itemOf(h, h.jobId ? jobs.get(h.jobId) : undefined, rounds.get(h.blKey), shipme ? shipme.get(h.blKey) ?? null : undefined);
    const here = h.transportDate >= from ? h.transportDate : item.moveTo >= from ? item.moveTo : '';
    if (!here) continue;
    const d = day(here);
    d.items.push(item);
    d.bls += 1;
    d.boxes += item.quantity;
    d.counts[item.status] += 1;
    if (item.carry) { d.carriedIn.bls += 1; d.carriedIn.boxes += item.quantity; }
    if (item.at > d.lastAt) { d.lastAt = item.at; d.lastBy = item.by; }
    if (item.moveTo && item.moveTo !== here && item.moveTo >= from) day(item.moveTo).notes.push(`${item.bl} ขอเลื่อนมาจาก ${dm(h.transportDate)} · รอคอนเฟิร์ม`);
  }
  const at = new Set(rows.map((h) => `${h.blKey}|${h.transportDate}`));
  for (const r of carried) {
    if (r.fromDate < from || at.has(`${r.blKey}|${r.fromDate}`)) continue;   // BL กลับมาอยู่วันนั้นแล้ว = แสดงแถวจริง
    day(r.fromDate).carriedOut.push(carriedOutOf(r));
  }
  for (const d of days.values()) {
    d.carriedOut.sort((a, b) => a.shipper.localeCompare(b.shipper) || a.bl.localeCompare(b.bl));
    d.items.sort((a, b) => Number(Boolean(b.carry)) - Number(Boolean(a.carry)) || a.shipper.localeCompare(b.shipper) || a.bl.localeCompare(b.bl));
    d.items = d.items.map((i) => ({ ...i, hot: i.at === d.lastAt }));
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** "Confirmed · SHIPME ✓ 9/12 14:05 · TTN ⏳ · ✏️ แก้ไขรอคอนเฟิร์ม: ท่า A0 → B4" */
export function statusText(i: HubItem): string {
  return [
    i.carry?.text ?? '', STATUS_LABEL[i.status], ...i.dests, i.carryWarn,
    i.pending.length ? `✏️ แก้ไขรอคอนเฟิร์ม: ${i.pending.join(', ')}` : '',
    i.missing ? 'ไม่อยู่ในชีตแล้ว' : '',
    i.status === 'cancel_requested' && i.cancelReason.trim() ? `เหตุผล: ${i.cancelReason.trim()}` : '',
  ].filter(Boolean).join(' · ');
}

export type HubFilter = 'all' | HubStatus | 'carry';

/** ตัวกรองสถานะ + คำค้น (BL / เลขตู้ ไม่สนขีด-เว้นวรรค · ชิปเปอร์ / PIC ไม่สนตัวเล็กใหญ่) */
export function hubMatch(i: HubItem, filter: HubFilter, q: string): boolean {
  if (filter === 'carry' ? !i.carry : filter !== 'all' && i.status !== filter) return false;
  return textMatch(i, i.blKey, q);
}
function textMatch(i: Pick<HubItem, 'bl' | 'containers' | 'shipper' | 'pic'>, blKey: string, q: string): boolean {
  const text = q.trim().toLowerCase();
  if (!text) return true;
  const key = keyOf(text);
  if (key && (keyOf(i.bl).includes(key) || blKey.includes(key) || i.containers.some((c) => c.includes(key)))) return true;
  return i.shipper.toLowerCase().includes(text) || i.pic.toLowerCase().includes(text);
}
/** แถวเทาของวันเดิม — แสดงเมื่อดูทั้งหมด หรือกรองตกค้าง */
export const outMatch = (o: CarriedOut, filter: HubFilter, q: string): boolean => (filter === 'all' || filter === 'carry') && textMatch(o, keyOf(o.bl), q);

/**
 * BL ที่แต่ละปุ่มของ Head Officer ทำได้ (คีย์ของแถว) — ตรงกับกติกาใน hub.ts (confirmChanges / cancelChanges) และ hub-store.deleteWaiting
 *   Confirm: Waiting + Confirmed ที่มีการแก้ไขรอ · ลบ: Waiting · ขอยกเลิก: Confirmed
 *   ตกค้าง: Confirmed ที่ถึงวันลากแล้ว (hub.carryChanges) — "ยกเลิกตกค้าง" กดที่แถว (HubItem.carry.canUndo)
 */
export function hubActionKeys(items: HubItem[], today: string): { confirm: string[]; remove: string[]; cancel: string[]; carry: string[] } {
  return {
    confirm: items.filter((i) => i.status === 'waiting' || (i.status === 'confirmed' && i.pending.length > 0)).map((i) => i.blKey),
    remove: items.filter((i) => i.status === 'waiting').map((i) => i.blKey),
    cancel: items.filter((i) => i.status === 'confirmed').map((i) => i.blKey),
    carry: items.filter((i) => i.status === 'confirmed' && i.date <= today).map((i) => i.blKey),
  };
}

/**
 * PORT OF DISCHARGE แบบย่อ (ผู้ใช้กำหนด 8 ธ.ค. 69: แสดง "LCH" พอ ไม่ใช่ "LAEM CHABANG PORT")
 * ชื่อย่อที่ตั้งในทะเบียนท่าเรือ → รหัส UN/LOCODE ตัดรหัสประเทศ (THLCH → LCH) → รหัสอื่นตามที่ตั้ง → ชื่อแหลมฉบัง = LCH → ชื่อเต็ม
 */
export function podShort(port: { code?: string | null; name?: string | null; shortName?: string | null }): string {
  const short = (port.shortName ?? '').trim();
  if (short) return short;
  const code = (port.code ?? '').trim().toUpperCase();
  if (/^[A-Z]{2}[A-Z0-9]{3}$/.test(code)) return code.slice(2);
  if (code) return code;
  const name = (port.name ?? '').trim();
  return /laem\s*chabang|แหลมฉบัง/i.test(name) ? 'LCH' : name;
}

export type HubDayTab = { date: string; label: string; bls: number; boxes: number; carried: number };

const plusDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/**
 * ปุ่มเลือกวันของหน้ากลาง (แสดงทีละวัน — ผู้ใช้กำหนด 8 ธ.ค. 69): วันนี้ / พรุ่งนี้ / 2 วันหน้า มีเสมอ แม้ยังไม่มีแพลน
 * others = วันอื่นที่มีแพลนในช่วงที่โหลดมา (เมื่อวาน · เกิน 2 วันหน้า) · first = วันที่แสดงเมื่อเปิดหน้า = พรุ่งนี้เสมอ
 */
export function hubDayTabs(days: HubDay[], today: string): { main: HubDayTab[]; others: HubDayTab[]; first: string } {
  const by = new Map(days.map((d) => [d.date, d]));
  const tab = (date: string, label: string): HubDayTab => ({ date, label, bls: by.get(date)?.bls ?? 0, boxes: by.get(date)?.boxes ?? 0, carried: by.get(date)?.carriedIn.bls ?? 0 });
  const main = [tab(today, 'วันนี้'), tab(plusDays(today, 1), 'พรุ่งนี้'), tab(plusDays(today, 2), '2 วันหน้า')];
  const fixed = new Set(main.map((t) => t.date));
  return { main, others: days.filter((d) => !fixed.has(d.date) && (d.bls > 0 || d.carriedOut.length > 0)).map((d) => tab(d.date, '')), first: main[1].date };
}

/** #d-YYYY-MM-DD (ลิงก์จากการแจ้งเตือน / เมนูส่ง) → วันนั้น · รูปแบบอื่น / วันที่ไม่มีจริง = '' */
export function hashDay(hash: string): string {
  const m = /^#d-(\d{4}-\d{2}-\d{2})$/.exec(String(hash ?? ''));
  if (!m) return '';
  const t = Date.parse(`${m[1]}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === m[1] ? m[1] : '';
}
