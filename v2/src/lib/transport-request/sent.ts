import type { CarryOp } from './carry';
import { blCandidates, keyOf, type TrPreviewRow, type TrRow } from './parse';

/**
 * แพลนลากตู้ที่ KOLA ส่งแล้ว + แก้ไขหลังส่ง — ฟังก์ชันล้วน (ไม่แตะฐานข้อมูล / SHIPME / TTN / LINE)
 * สเปก: docs/superpowers/specs/2026-12-02-transport-request-sent-status-and-edits-design.md (root ของ repo)
 *
 * KOLA เป็นหลัก: เก็บสำเนาแพลนล่าสุดของแต่ละ BL (shipme_transport_sent) แล้วเทียบกับแถวในหน้า
 *   ตัวตนของงาน = BL (keyOf) · BL เดิมต่างวัน TRANSPORT = ย้ายวัน ไม่ใช่งานใหม่
 *   เทียบค่าหลังจับคู่งาน KOLA แล้ว (mergeWithJob) · ตู้เทียบเป็นเซต ไม่สนลำดับ
 * สิ่งที่ต่าง = "รอบการส่ง" 1 รอบ ไปรอที่ SHIPME / TTN จนปลายทางกดรับทราบ (rounds.ts · docs/SHIPME-TRANSPORT-REQUEST.md)
 */

export type SentRow = {
  blKey: string; bl: string; source: string; transportDate: string; eta: string; customer: string;
  containers: string[]; quantity: number; vessel: string; vesselName: string; port: string; jobId: string | null;
  /** คอลัมน์ CUSTOMER / WEIGHT ของชีต (ไป ERP TTN) — null / ไม่มี = สำเนาเก่าที่ยังไม่เคยจำค่านี้ (ไม่นับเป็นการแก้) */
  sheetCustomer?: string | null; weightKg?: string | null;
  /** คอลัมน์ ท่าส่งออก ของชีต TRANSIT (ปลายทาง) — null / ไม่มี = ยังไม่เคยจำค่านี้ (ไม่นับเป็นการแก้) */
  destination?: string | null;
  sentAt: string; sentBy: string;
};
export type FieldDiff = Record<string, [before: string, after: string]>;
export type RowState =
  | { kind: 'new' }
  | { kind: 'same'; sent: SentRow }
  | { kind: 'edit'; sent: SentRow; fields: FieldDiff }
  | { kind: 'move'; sent: SentRow; fields: FieldDiff };

/** ช่องที่เทียบ (ลำดับ = ลำดับที่แสดง) + ชื่อที่ใช้ในข้อความ */
export const FIELD_LABEL: Record<string, string> = {
  // bl ไม่อยู่ใน valuesOf (สำเนาจำตาม BL อยู่แล้ว) — มีเฉพาะในประวัติเมื่อ KOLA แก้เลข BL หลังส่ง (sync.ts)
  bl: 'เลข BL',
  transportDate: 'วันที่ TRANSPORT', source: 'ไฟล์งาน', containers: 'ตู้', quantity: 'จำนวนตู้', eta: 'ETA',
  port: 'ท่า', customer: 'ชิปเปอร์', vessel: 'สายเรือ', vesselName: 'เรือ',
  sheetCustomer: 'CUSTOMER', weightKg: 'WEIGHT', destination: 'ปลายทาง',
  // carry ไม่อยู่ใน valuesOf — มีเฉพาะในรายการย้ายวันที่ SHIPME แจ้งตกค้าง / ยกเลิกตกค้าง (shipme-carry.carryChange)
  carry: 'ตกค้าง',
};

const boxesText = (list: string[]) => [...new Set(list.map(keyOf).filter(Boolean))].sort().join(', ');

/** คอลัมน์ CUSTOMER / WEIGHT ของชีตในรูปข้อความที่เก็บในสำเนา — undefined = ที่มาไม่มีคอลัมน์นี้ (ไม่รู้ค่า) */
export const sheetCustomerText = (v: string | null | undefined) => (v == null ? undefined : v.replace(/\s+/g, ' ').trim());
export const weightText = (v: number | string | null | undefined) => {
  if (v === undefined) return undefined;
  const n = Number(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? String(n) : '';
};

/** ค่าของแถวในรูปข้อความ — ใช้เทียบและแสดง */
function valuesOf(r: { source?: string; transportDate: string; eta: string; customer: string; containers: string[];
  quantity: number; vessel: string; vesselName: string; port: string }): Record<string, string> {
  return {
    transportDate: r.transportDate, source: r.source ?? '', containers: boxesText(r.containers), quantity: String(r.quantity || 0),
    eta: r.eta ?? '', port: (r.port ?? '').trim(), customer: (r.customer ?? '').trim(), vessel: (r.vessel ?? '').trim(),
    vesselName: (r.vesselName ?? '').trim(),
  };
}

export function compareRow(row: TrRow, sent: SentRow | undefined): RowState {
  if (!sent) return { kind: 'new' };
  const now = valuesOf(row), was = valuesOf(sent);
  // CUSTOMER / WEIGHT / ปลายทาง เทียบเฉพาะเมื่อรู้ค่าทั้งสองฝั่ง (แถวจากรูป / สำเนาเก่าไม่มีค่านี้ — ไม่ใช่การแก้)
  const extra: [string, string | undefined, string | null | undefined][] = [
    ['sheetCustomer', sheetCustomerText(row.sheetCustomer), sent.sheetCustomer],
    ['weightKg', weightText(row.weightKg), sent.weightKg],
    ['destination', sheetCustomerText(row.destination), sent.destination],
  ];
  for (const [k, a, b] of extra) if (a !== undefined && b != null) { now[k] = a; was[k] = b; }
  const fields: FieldDiff = {};
  for (const k of Object.keys(FIELD_LABEL)) if (now[k] !== was[k]) fields[k] = [was[k], now[k]];
  if (fields.transportDate) return { kind: 'move', sent, fields };
  return Object.keys(fields).length ? { kind: 'edit', sent, fields } : { kind: 'same', sent };
}

/** งานที่ส่งไปแล้ว: สิ่งที่ต้องแก้ของสำเนา 1 แถว เทียบกับงาน KOLA ตอนนี้ (KOLA เป็นหลัก — sync.ts) — ไม่ต่าง = null (ฟังก์ชันล้วน ทดสอบได้) */
export function sentDrift(sent: { bl: string; blKey: string; containers: string[]; quantity: number },
  job: { blNo: string; containers: string[] }): { bl: string; containers: string[]; quantity: number; fields: FieldDiff } | null {
  const bl = (job.blNo || '').trim() || sent.bl;
  const containers = job.containers.length ? job.containers.map(keyOf).filter(Boolean) : sent.containers;
  const fields: FieldDiff = {};
  if (keyOf(bl) && keyOf(bl) !== sent.blKey) fields.bl = [sent.bl, bl];
  const was = boxesText(sent.containers), now = boxesText(containers);
  if (was !== now) fields.containers = [was, now];
  const quantity = fields.containers ? containers.length : sent.quantity;
  if (quantity !== sent.quantity) fields.quantity = [String(sent.quantity), String(quantity)];
  return Object.keys(fields).length ? { bl: fields.bl ? bl : sent.bl, containers, quantity, fields } : null;
}

/** BL ที่อยู่ในรอบนี้มากกว่า 1 วัน TRANSPORT — ไม่ย้ายวันให้เอง (อาจเป็น BL ที่แบ่งลากหลายวัน) */
export function duplicateBlDates(rows: TrRow[]): Set<string> {
  const dates = new Map<string, Set<string>>();
  for (const r of rows) {
    const k = keyOf(r.bl);
    if (!k) continue;
    dates.set(k, (dates.get(k) ?? new Set()).add(r.transportDate));
  }
  return new Set([...dates].filter(([, d]) => d.size > 1).map(([k]) => k));
}

export type Gone = { sent: SentRow; movedTo: TrRow | null };

/**
 * BL ที่ส่งไปแล้วสำหรับวันนี้ แต่ไม่อยู่ในแถวที่ดึงมา — เฉพาะไฟล์งานของแท็บที่อ่านได้รอบนี้
 * ชีตเลื่อน BL ไปวันอื่น = movedTo (เสนอย้ายวัน แทนการลบ ค่าใช้จ่ายที่ SHIPME กรอกไว้จะได้ไม่หาย)
 * carriedFrom = blKey → วันที่ BL นั้นเคยตกค้าง: ชีตยังอยู่วันเก่าเหล่านั้น = ยังไม่หาย และไม่เสนอย้ายกลับ
 */
export function goneRows(date: string, readSources: string[], rows: TrRow[], sentOnDate: SentRow[], sheetAll: TrRow[],
  carriedFrom: Map<string, string[]> = new Map()): Gone[] {
  const here = new Set(rows.map((r) => keyOf(r.bl)));
  return sentOnDate
    .filter((s) => s.transportDate === date && readSources.includes(s.source) && !here.has(s.blKey))
    .flatMap((s) => {
      const old = carriedFrom.get(s.blKey) ?? [];
      // ชีตอาจเขียน `KG…(JJ…)` ขณะที่หน้ากลางเก็บเลขสั้นของงาน KOLA — ลองทุกแบบ แล้วใช้เลขของหน้ากลาง (คีย์ตรงกับสถานะ / ป้าย)
      const hits = sheetAll.filter((r) => blCandidates(r.bl).includes(s.blKey) && r.transportDate && r.transportDate !== date);
      const hit = hits.find((r) => !old.includes(r.transportDate));
      if (!hit && hits.length) return [];
      return [{ sent: s, movedTo: hit ? { ...hit, bl: s.bl } : null }];
    });
}

export type Change = {
  action: 'add' | 'edit' | 'move' | 'remove'; blKey: string; bl: string; source: string;
  transportDate: string; fromDate: string; fields: FieldDiff; boxes: number;
  /** ชิปเปอร์ / ท่า — ใช้ในข้อความ LINE (ประวัติเก่าไม่มี) */
  customer?: string; port?: string;
  /** KOLA แก้เลข BL หลังส่ง (sync.ts) — คีย์ / เลข BL เดิมของสำเนา */
  prevBlKey?: string; prevBl?: string;
  /** ย้ายวันเพราะตกค้าง / ยกเลิกตกค้าง (carry.ts) */
  carry?: CarryOp;
};
export type Planned = {
  moves: { bl: string; fromDate: string; toDate: string }[];
  removes: { bl: string; transportDate: string; blKey: string }[];
  push: TrPreviewRow[];
  changes: Change[];
};

/** BL + วันลากเดียวกันซ้ำในรอบเดียว → แถวหลังเป็นข้อผิดพลาด (ปลายทางรับ BL ละแถวต่อวัน) */
export function markDuplicates(rows: TrPreviewRow[]): TrPreviewRow[] {
  const seen = new Set<string>();
  return rows.map((r) => {
    if (r.error) return r;
    const k = `${keyOf(r.bl)}|${r.transportDate}`;
    if (seen.has(k)) return { ...r, error: 'BL ซ้ำในรอบนี้ (วันเดียวกัน)' };
    seen.add(k);
    return r;
  });
}

/**
 * แถวในหน้า (จับคู่งาน KOLA แล้ว) + สำเนา → รายการของรอบการส่ง
 *   แถวผิดพลาดไม่ส่ง · เหมือนเดิมไม่ส่ง · ย้ายวัน = ย้าย + ส่งแถวที่วันใหม่ด้วย (อัปเดตตู้ / ETA)
 *   BL ที่ขอลบ (removeKeys) ต้องอยู่ในสำเนา และไม่ถูกส่งรอบนี้
 */
export function planChanges(merged: TrPreviewRow[], sent: Map<string, SentRow>, removeKeys: string[]): Planned {
  const remove = new Set(removeKeys.map(keyOf).filter((k) => sent.has(k)));
  const rows = merged.filter((r) => !r.error && !remove.has(keyOf(r.bl)));
  const dup = duplicateBlDates(rows);
  const out: Planned = { moves: [], removes: [], push: [], changes: [] };
  for (const r of rows) {
    const blKey = keyOf(r.bl);
    const st = compareRow(r, sent.get(blKey));
    if (st.kind === 'same') continue;
    const base = {
      blKey, bl: r.bl, source: r.source ?? '', transportDate: r.transportDate, boxes: r.containers.length || r.quantity,
      customer: (r.customer ?? '').trim(), port: (r.port ?? '').trim(),
    };
    out.push.push(r);
    if (st.kind === 'move' && !dup.has(blKey)) {
      out.moves.push({ bl: st.sent.bl, fromDate: st.sent.transportDate, toDate: r.transportDate });
      out.changes.push({ ...base, action: 'move', fromDate: st.sent.transportDate, fields: st.fields });
    } else if (st.kind === 'edit') out.changes.push({ ...base, action: 'edit', fromDate: '', fields: st.fields });
    else out.changes.push({ ...base, action: 'add', fromDate: '', fields: {} });
  }
  for (const k of remove) {
    const s = sent.get(k)!;
    out.removes.push({ bl: s.bl, transportDate: s.transportDate, blKey: k });
    out.changes.push({
      action: 'remove', blKey: k, bl: s.bl, source: s.source, transportDate: s.transportDate, fromDate: '', fields: {},
      boxes: s.containers.length || s.quantity, customer: (s.customer ?? '').trim(), port: (s.port ?? '').trim(),
    });
  }
  return out;
}

// ---------------- ข้อความสั้นของช่องที่แก้ (หน้าเมนู · หน้ากลาง · Web push) ----------------

const SRC_SHORT: Record<string, string> = { 'MAESOT FREEZONE': 'MSFZ', TRANSIT: 'TRANSIT' };
/** yyyy-mm-dd → d/m */
export const dm = (iso: string) => (iso ? `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}` : '-');

/** ช่องที่แก้ในรูปข้อความสั้น — ตู้บอกจำนวน + ตู้ที่เพิ่ม/ออก · วันที่เป็น d/m */
export function fieldText(k: string, [before, after]: [string, string]): string {
  if (k === 'containers') {
    const a = before ? before.split(', ') : [], b = after ? after.split(', ') : [];
    const plus = b.filter((x) => !a.includes(x)), minus = a.filter((x) => !b.includes(x));
    const detail = [...plus.map((x) => `+${x}`), ...minus.map((x) => `−${x}`)].join(' ');
    return `ตู้ ${a.length}→${b.length}${detail ? ` (${detail})` : ''}`;
  }
  if (k === 'carry') return after || 'ยกเลิกตกค้าง';
  const show = (v: string) => (k === 'transportDate' || k === 'eta' ? dm(v)
    : k === 'weightKg' && v ? Number(v).toLocaleString('en-US') : SRC_SHORT[v] ?? (v || '-'));
  return `${FIELD_LABEL[k] ?? k} ${show(before)} → ${show(after)}`;
}
