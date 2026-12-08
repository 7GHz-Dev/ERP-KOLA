import { STATUS_LABEL, type HubRow, type HubStatus } from './hub';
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
 *   DO / E-OFFICE = สถานะของงาน KOLA (ไม่ส่งให้ ERP TTN)
 * แถวอยู่ที่วันลากที่ปลายทางถือ · การแก้ไขที่รอคอนเฟิร์มแสดงเป็นค่าใหม่ + บอกช่องที่เปลี่ยน
 */

export type JobInfo = {
  product: string; pod: string; grossWeight: number | null;
  doExchangedAt: string | null; doCompletedAt: string | null; eofficeSentAt: string | null;
};

export type HubItem = {
  /** คีย์ของแถวในฐานข้อมูล (ปุ่ม Confirm / ลบ / ขอยกเลิกใช้คีย์นี้) — bl อาจเป็นเลขใหม่ที่รอคอนเฟิร์ม */
  blKey: string; bl: string; kind: 'MSFZ' | 'TRANSIT'; pic: string; eta: string; shipper: string; product: string;
  quantity: number; containers: string[]; weightKg: number | null; shipline: string; port: string; pod: string; destination: string;
  doText: '' | 'ส่งแลกแล้ว' | '✓'; eoffice: boolean;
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
  /** แถวที่อัปเดตล่าสุดของวันนั้น */
  hot: boolean;
  at: string; by: string;
};

export type HubDay = {
  date: string; items: HubItem[]; bls: number; boxes: number; counts: Record<HubStatus, number>;
  lastAt: string; lastBy: string;
  /** BL ที่ขอเลื่อนมาวันนี้แต่ยังไม่คอนเฟิร์ม (แถวยังอยู่วันเดิม) */
  notes: string[];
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

function itemOf(h: HubRow, job: JobInfo | undefined, round: RoundStatus | undefined): HubItem {
  const v = h.pending?.values ?? h;
  const kind = v.source === 'MAESOT FREEZONE' ? 'MSFZ' : 'TRANSIT';
  const fields = h.pending?.fields ?? {};
  // Waiting ยังไม่เคยส่งปลายทาง — รอบเก่าของ BL เดียวกัน (ยกเลิกแล้วส่งเข้ามาใหม่) ไม่เกี่ยว
  const dests = h.status === 'waiting' || !round ? []
    : (['shipme', 'ttn'] as const).filter((d) => round[d].state !== 'none').map((d) => destLabel(d, round[d]));
  if (h.status === 'confirmed' && !h.containers.length && (!round || round.ttn.state === 'none')) dests.push('TTN: รอเลขตู้');
  return {
    blKey: h.blKey, bl: v.bl, kind, pic: (v.sheetCustomer ?? '').trim(), eta: v.eta, shipper: v.customer, product: job?.product ?? '',
    quantity: v.containers.length || v.quantity, containers: v.containers, weightKg: kg(v.weightKg) ?? kg(job?.grossWeight),
    shipline: v.vessel, port: v.port, pod: job?.pod ?? '', destination: kind === 'MSFZ' ? 'MSFZ' : (v.destination ?? '').trim(),
    doText: job?.doCompletedAt ? '✓' : job?.doExchangedAt ? 'ส่งแลกแล้ว' : '', eoffice: Boolean(job?.eofficeSentAt),
    status: h.status, dests,
    pending: Object.entries(fields).map(([k, f]) => fieldText(k, f)),
    changed: Object.keys(fields).flatMap((k) => (CHANGED[k] ? [CHANGED[k]] : [])),
    moveTo: h.pending && h.pending.values.transportDate !== h.transportDate ? h.pending.values.transportDate : '',
    missing: h.missing, cancelReason: h.cancelReason, hot: false, at: h.sentAt, by: h.sentBy,
  };
}

/**
 * rows = แถวของหน้ากลาง (hub-store.hubFrom) · jobs = jobId → ข้อมูลงาน KOLA · rounds = blKey → รอบการส่งล่าสุดของ BL นั้น
 * วันก่อน from ไม่แสดง — ยกเว้นแถวที่รอคอนเฟิร์มย้ายเข้ามาในช่วง: ไปอยู่ที่วันใหม่ (ไม่งั้นไม่มีที่ให้กด Confirm)
 */
export function hubDays(rows: HubRow[], jobs: Map<string, JobInfo>, rounds: Map<string, RoundStatus>, from: string): HubDay[] {
  const days = new Map<string, HubDay>();
  const day = (date: string) => {
    let d = days.get(date);
    if (!d) days.set(date, (d = { date, items: [], bls: 0, boxes: 0, counts: { waiting: 0, confirmed: 0, cancel_requested: 0 }, lastAt: '', lastBy: '', notes: [] }));
    return d;
  };
  for (const h of rows) {
    const item = itemOf(h, h.jobId ? jobs.get(h.jobId) : undefined, rounds.get(h.blKey));
    const here = h.transportDate >= from ? h.transportDate : item.moveTo >= from ? item.moveTo : '';
    if (!here) continue;
    const d = day(here);
    d.items.push(item);
    d.bls += 1;
    d.boxes += item.quantity;
    d.counts[item.status] += 1;
    if (item.at > d.lastAt) { d.lastAt = item.at; d.lastBy = item.by; }
    if (item.moveTo && item.moveTo !== here && item.moveTo >= from) day(item.moveTo).notes.push(`${item.bl} ขอเลื่อนมาจาก ${dm(h.transportDate)} · รอคอนเฟิร์ม`);
  }
  for (const d of days.values()) {
    d.items.sort((a, b) => a.shipper.localeCompare(b.shipper) || a.bl.localeCompare(b.bl));
    d.items = d.items.map((i) => ({ ...i, hot: i.at === d.lastAt }));
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** "Confirmed · SHIPME ✓ 9/12 14:05 · TTN ⏳ · ✏️ แก้ไขรอคอนเฟิร์ม: ท่า A0 → B4" */
export function statusText(i: HubItem): string {
  return [
    STATUS_LABEL[i.status], ...i.dests,
    i.pending.length ? `✏️ แก้ไขรอคอนเฟิร์ม: ${i.pending.join(', ')}` : '',
    i.missing ? 'ไม่อยู่ในชีตแล้ว' : '',
    i.status === 'cancel_requested' && i.cancelReason.trim() ? `เหตุผล: ${i.cancelReason.trim()}` : '',
  ].filter(Boolean).join(' · ');
}

export type HubFilter = 'all' | HubStatus;

/** ตัวกรองสถานะ + คำค้น (BL / เลขตู้ ไม่สนขีด-เว้นวรรค · ชิปเปอร์ / PIC ไม่สนตัวเล็กใหญ่) */
export function hubMatch(i: HubItem, filter: HubFilter, q: string): boolean {
  if (filter !== 'all' && i.status !== filter) return false;
  const text = q.trim().toLowerCase();
  if (!text) return true;
  const key = keyOf(text);
  if (key && (keyOf(i.bl).includes(key) || i.blKey.includes(key) || i.containers.some((c) => c.includes(key)))) return true;
  return i.shipper.toLowerCase().includes(text) || i.pic.toLowerCase().includes(text);
}

/**
 * BL ที่แต่ละปุ่มของ Head Officer ทำได้ (คีย์ของแถว) — ตรงกับกติกาใน hub.ts (confirmChanges / cancelChanges) และ hub-store.deleteWaiting
 *   Confirm: Waiting + Confirmed ที่มีการแก้ไขรอ · ลบ: Waiting · ขอยกเลิก: Confirmed
 */
export function hubActionKeys(items: HubItem[]): { confirm: string[]; remove: string[]; cancel: string[] } {
  return {
    confirm: items.filter((i) => i.status === 'waiting' || (i.status === 'confirmed' && i.pending.length > 0)).map((i) => i.blKey),
    remove: items.filter((i) => i.status === 'waiting').map((i) => i.blKey),
    cancel: items.filter((i) => i.status === 'confirmed').map((i) => i.blKey),
  };
}
