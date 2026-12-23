import { carryLabel, type CarryOp, type CarryRecord, type CarryState } from './carry';
import { keyOf, type TrPreviewRow, type TrRow } from './parse';
import type { RoundStatus } from './rounds';
import { compareRow, dm, sentDrift, sheetCustomerText, weightText, type Change, type FieldDiff, type RowState, type SentRow } from './sent';

/**
 * หน้ากลางแพลนลากตู้ KOLA (/tr/plan/<key>) — กติกาสถานะ · ฟังก์ชันล้วน (ไม่แตะฐานข้อมูล / เครือข่าย)
 * สเปก: docs/superpowers/specs/2026-12-08-plan-hub-design.md (root ของ repo)
 *
 * ผู้ใช้กำหนด 8 ธ.ค. 69: ทุกอย่างที่ไปถึง ERP SHIPME / ERP TTN ต้องเกิดจากปุ่มที่หน้ากลางเท่านั้น
 *   เมนูส่ง Transport Request / การแก้งาน KOLA → "ป้อนเข้า" หน้ากลาง (planIntake / planJobDrift) ไม่ส่งปลายทาง
 *   Waiting           รอ KOLA คอนเฟิร์ม — ค่าของแถวแก้ได้ทันที ลบได้เลย
 *   Confirmed         ส่งปลายทางแล้ว — ค่าของแถว = ค่าที่ปลายทางถือ · ชีต / งานเปลี่ยน = "แก้ไขรอคอนเฟิร์ม" (pending)
 *   Request Cancellation  ขอยกเลิกแล้ว ถอนไม่ได้ — ปลายทางรับทราบครบ = ลบแถว (hub-store.settleCancels) แล้วจึงส่งเข้ามาใหม่ได้
 * ตัวตนของงาน = BL (1 BL = 1 แถว)
 */

export type HubStatus = 'waiting' | 'confirmed' | 'cancel_requested';
export const STATUS_LABEL: Record<HubStatus, string> = { waiting: 'Waiting', confirmed: 'Confirmed', cancel_requested: 'Request Cancellation' };

/** ค่าของแถวที่เก็บในสำเนา — sheetCustomer / weightKg / destination: null = ยังไม่เคยรู้ค่า */
export type RowValues = Pick<SentRow, 'bl' | 'source' | 'transportDate' | 'eta' | 'customer' | 'containers' | 'quantity'
  | 'vessel' | 'vesselName' | 'port' | 'jobId' | 'sheetCustomer' | 'weightKg' | 'destination'>;
/** การแก้ไขของ BL ที่ Confirmed แล้ว รอกด Confirm ที่หน้ากลาง — fields เทียบกับค่าของแถว (ค่าที่ปลายทางถือ) */
export type PendingEdit = { values: RowValues; fields: FieldDiff; at: string; by: string };
export type HubRow = SentRow & {
  status: HubStatus; pending: PendingEdit | null;
  /** ติ๊ก "ลดออกจากแพลน" ที่เมนูส่ง — ไม่อยู่ในชีตแล้ว (ยังไม่ได้ขอยกเลิก) */
  missing: boolean;
  cancelReason: string; cancelBatchId: string | null;
  /** ตู้ตกค้างที่ยังนับอยู่ (carry.ts · hub-store เติมจาก plan_carryovers) — ไม่มี = ไม่ตกค้าง */
  carry?: CarryState | null;
};

type Extra = 'sheetCustomer' | 'weightKg' | 'destination' | 'jobId';
const EXTRAS: Extra[] = ['sheetCustomer', 'weightKg', 'destination', 'jobId'];

/** สิ่งที่ต้องเขียนลงสำเนาหลังเมนูส่ง / งาน KOLA เปลี่ยน — ไม่มีอะไรไปปลายทาง (hub-store.applyIntake) */
export type Intake = {
  /** เข้า / แก้ค่าของ Waiting · prevKey = เลข BL เดิมของแถว (งาน KOLA แก้เลข BL) */
  upserts: { blKey: string; prevKey?: string; values: RowValues; isNew: boolean }[];
  /** Confirmed: ตั้ง / ล้างการแก้ไขที่รอ */
  pendings: { blKey: string; pending: { values: RowValues; fields: FieldDiff } | null }[];
  /** Confirmed: ค่าที่แถวยังไม่เคยจำ (แถวก่อนมีคอลัมน์) แล้วรอบนี้รู้ค่า — เติมเงียบ ๆ ไม่ใช่การแก้ */
  fills: { blKey: string; values: Partial<Pick<RowValues, Extra>> }[];
  /** Confirmed ที่อยู่ในชีตรอบนี้ → เอาป้าย "ไม่อยู่ในชีตแล้ว" ออก */
  present: string[];
  /** Waiting ที่ลดออก → ลบ */
  deletes: string[];
  /** Confirmed ที่ลดออก → ติดป้าย "ไม่อยู่ในชีตแล้ว" */
  missing: string[];
  /** BL ที่ขอยกเลิกอยู่ — ไม่รับจนปลายทางยืนยัน */
  blocked: { line: number; bl: string }[];
  /** BL เดียวกันมากกว่า 1 แถวในรอบเดียว (แบ่งลากหลายวัน) — หน้ากลางรับแถวแรก */
  dupes: { line: number; bl: string }[];
  summary: { added: number; edited: number; pending: number; missing: number; removed: number; dates: string[] };
};

export const emptyIntake = (): Intake => ({
  upserts: [], pendings: [], fills: [], present: [], deletes: [], missing: [], blocked: [], dupes: [],
  summary: { added: 0, edited: 0, pending: 0, missing: 0, removed: 0, dates: [] },
});

const boxKeys = (list: string[]) => [...new Set(list.map(keyOf).filter(Boolean))];

/** ค่าของแถวในหน้ากลาง / สำเนา */
export function hubValues(h: SentRow): RowValues {
  return {
    bl: h.bl, source: h.source, transportDate: h.transportDate, eta: h.eta, customer: h.customer, containers: h.containers,
    quantity: h.quantity, vessel: h.vessel, vesselName: h.vesselName, port: h.port, jobId: h.jobId,
    sheetCustomer: h.sheetCustomer ?? null, weightKg: h.weightKg ?? null, destination: h.destination ?? null,
  };
}

/** แถวจากเมนู (จับคู่งาน KOLA แล้ว) → ค่าที่เก็บ · ช่องที่ที่มาไม่มีคอลัมน์ (undefined) คงค่าจาก keep */
export function rowValues(r: TrPreviewRow, keep?: Pick<RowValues, 'sheetCustomer' | 'weightKg' | 'destination'>): RowValues {
  return {
    bl: r.bl, source: r.source ?? '', transportDate: r.transportDate, eta: r.eta ?? '', customer: r.customer ?? '',
    containers: boxKeys(r.containers), quantity: r.quantity || 0, vessel: r.vessel ?? '', vesselName: r.vesselName ?? '',
    port: r.port ?? '', jobId: r.jobId,
    sheetCustomer: sheetCustomerText(r.sheetCustomer) ?? keep?.sheetCustomer ?? null,
    weightKg: weightText(r.weightKg) ?? keep?.weightKg ?? null,
    destination: sheetCustomerText(r.destination) ?? keep?.destination ?? null,
  };
}

/** ค่าที่เก็บ → แถวแบบเดียวกับที่เมนูส่ง (ใช้สร้างรายการของรอบการส่ง: SHIPME row / TTN rows) */
function previewOf(v: RowValues, line: number): TrPreviewRow {
  return {
    line, eta: v.eta, kind: '', transportDate: v.transportDate, customer: v.customer, quantity: v.quantity, bl: v.bl,
    containers: v.containers, vessel: v.vessel, vesselName: v.vesselName, port: v.port, source: v.source,
    ...(v.sheetCustomer != null ? { sheetCustomer: v.sheetCustomer } : {}),
    ...(v.weightKg != null ? { weightKg: Number(v.weightKg) > 0 ? Number(v.weightKg) : null } : {}),
    ...(v.destination != null ? { destination: v.destination } : {}),
    jobId: v.jobId, jobNo: null, doComplete: null, warnings: [], error: '',
  };
}

/** ค่าใหม่ต่างจากค่าของแถว (ที่ปลายทางถือ) ตรงไหน — ช่องที่ไม่รู้ค่าฝั่งใดฝั่งหนึ่งไม่นับ */
function diffFields(next: RowValues, base: SentRow): FieldDiff {
  const st = compareRow(previewOf(next, 0) as TrRow, base);
  const fields: FieldDiff = keyOf(next.bl) !== base.blKey ? { bl: [base.bl, next.bl] } : {};
  return st.kind === 'edit' || st.kind === 'move' ? { ...fields, ...st.fields } : fields;
}

/**
 * หาแถวในหน้ากลางจากเลข BL — ของแถวเอง หรือเลขใหม่ของการแก้ไขที่รอ
 * (งาน KOLA เปลี่ยนเลข BL แล้วแต่ยังไม่ Confirm: แถวอยู่ใต้เลขเดิม เมนูส่งมาด้วยเลขใหม่ ต้องเจอแถวเดิม ไม่เข้าเป็น BL ใหม่ซ้ำ)
 */
export function hubFinder(hub: Map<string, HubRow>): (blKey: string) => HubRow | undefined {
  const alias = new Map<string, HubRow>();
  for (const h of hub.values()) if (h.pending && keyOf(h.pending.values.bl) !== h.blKey) alias.set(keyOf(h.pending.values.bl), h);
  return (key) => hub.get(key) ?? alias.get(key);
}

/** ค่าปัจจุบันของแถว = การแก้ไขที่รอ (ถ้ามี) ทับค่าที่ปลายทางถือ — สิ่งที่เมนูส่งใช้เทียบว่าชีตเปลี่ยนอีกหรือยัง */
export function hubCurrent(h: HubRow): SentRow {
  const v = h.pending?.values;
  const { status: _s, pending: _p, missing: _m, cancelReason: _r, cancelBatchId: _b, carry: _c, ...sent } = h;
  return v ? { ...sent, ...v, blKey: keyOf(v.bl) } : sent;
}

/**
 * BL ที่กดตกค้างแล้ว แต่ชีตยังอยู่วันเก่าที่เคยค้าง = ใช้วันของหน้ากลาง (ไม่ใช่ชีตเลื่อนวัน ไม่พา BL ย้อนกลับ)
 * ชีตอยู่วันอื่นที่ไม่เคยค้าง = เลื่อนวันตามปกติ · ช่องอื่นที่เปลี่ยนยังเทียบตามเดิม
 */
export function holdCarry<T extends TrRow>(row: T, h: HubRow | undefined): T {
  if (!h?.carry || row.transportDate === h.transportDate || !h.carry.oldDates.includes(row.transportDate)) return row;
  return { ...row, transportDate: h.transportDate };
}

/** ป้ายสถานะของ BL ที่เมนูส่งแสดง (คีย์ = เลข BL ที่เมนูใช้) · carry = ชีตยังอยู่วันเก่าของ BL ที่ตกค้าง */
export type HubMark = { status: HubStatus; pending: boolean; missing: boolean; carry?: string };

/**
 * แถวของเมนูส่งเทียบกับหน้ากลาง — states: คีย์ = เลขแถว (new = ยังไม่เข้าหน้ากลาง · นอกนั้นเทียบกับค่าปัจจุบันของแถว)
 * hub: ป้ายสถานะของ BL ในแถว + BL ใน extraKeys (ที่ติ๊กลดออก) ที่มีในหน้ากลาง
 */
export function menuStates(merged: TrPreviewRow[], hub: Map<string, HubRow>, extraKeys: string[] = []):
  { states: Record<number, RowState>; hub: Record<string, HubMark> } {
  const find = hubFinder(hub);
  const states: Record<number, RowState> = {}, marks: Record<string, HubMark> = {};
  const mark = (key: string, h: HubRow | undefined) => {
    if (key && h) marks[key] = { status: h.status, pending: Boolean(h.pending), missing: h.missing };
  };
  for (const r of merged) {
    const key = keyOf(r.bl), h = find(key), held = holdCarry(r, h);
    states[r.line] = compareRow(held, h ? hubCurrent(h) : undefined);
    mark(key, h);
    if (h && held !== r) marks[key].carry = `ตกค้าง → ลาก ${dm(h.transportDate)}`;
  }
  for (const k of extraKeys.map(keyOf)) mark(k, find(k));
  return { states, hub: marks };
}

/**
 * แท็บของเมนูส่ง Transport Request (ผู้ใช้กำหนด 13 ธ.ค. 69) — แยกตามสถานะ และเน้นเตือนชุดที่ยังไม่ Complete
 *   unsent   ยังไม่ส่งตารางกลาง = BL ที่ยังไม่เข้าหน้ากลาง + ชีตเปลี่ยน / ย้ายวัน / กลับมาอยู่ในชีตที่ยังไม่ได้ส่ง + ที่ติ๊กลดออกแต่ยังไม่ส่ง
 *   waiting  อยู่ในหน้ากลางแล้ว รอ Head Officer กด Confirm (Waiting / มีแก้ไขรอคอนเฟิร์ม)
 *   complete Confirmed ไม่มีอะไรค้าง
 *   cancel   Request Cancellation รอปลายทางยืนยัน (แท็บขึ้นเฉพาะเมื่อมี)
 * gone = BL ที่ไม่อยู่ในชีตวันนี้แล้ว (removing = ติ๊กลดออกไว้)
 */
export type MenuTab = 'unsent' | 'waiting' | 'complete' | 'cancel';
export const MENU_TAB_LABEL: Record<MenuTab, string> = {
  unsent: 'ยังไม่ส่งตารางกลาง', waiting: 'Waiting', complete: 'Complete', cancel: 'Request Cancellation',
};
export function menuTab(st: RowState | undefined, mark: HubMark | undefined, gone?: { removing: boolean }): MenuTab {
  if (mark?.status === 'cancel_requested') return 'cancel';
  if (gone) return gone.removing && !mark?.missing ? 'unsent' : mark?.status === 'waiting' ? 'waiting' : 'complete';
  if (!mark || !st || st.kind === 'new' || st.kind !== 'same' || mark.missing) return 'unsent';
  return mark.status === 'waiting' || mark.pending ? 'waiting' : 'complete';
}
/** แถวที่ต้องเน้นเตือน: ยังไม่ Complete หรือ Confirmed แล้วแต่ไม่อยู่ในชีต (ต้องไปขอยกเลิก) */
export const menuWarn = (tab: MenuTab, mark: HubMark | undefined) => tab !== 'complete' || Boolean(mark?.missing);

const fieldsKey = (f: FieldDiff) => JSON.stringify(Object.keys(f).sort().map((k) => [k, f[k]]));
const boxesOf = (v: { containers: string[]; quantity: number }) => v.containers.length || v.quantity;

/** ตั้ง / ล้าง / คงการแก้ไขที่รอของแถว Confirmed — คืน true เมื่อเป็นการแก้ไขชุดใหม่ (ควรนับ / แจ้งเตือน) */
function setPending(out: Intake, h: HubRow, next: RowValues): boolean {
  const fields = diffFields(next, h);
  if (!Object.keys(fields).length) {
    if (h.pending) out.pendings.push({ blKey: h.blKey, pending: null });
    return false;
  }
  if (h.pending && fieldsKey(h.pending.fields) === fieldsKey(fields)) return false;
  out.pendings.push({ blKey: h.blKey, pending: { values: next, fields } });
  return true;
}

/**
 * แถวจากเมนูส่ง (จับคู่งาน KOLA แล้ว) + แถวในหน้ากลาง → สิ่งที่ต้องเขียนลงสำเนา
 * hub = แถวของ BL ในรอบนี้ + แถวของงาน KOLA เดียวกัน (hub-store.hubForRows) — BL ที่งาน KOLA เปลี่ยนเลขแล้ว
 *   แต่การแก้ไขยังรอคอนเฟิร์ม ต้องหาแถวเดิมเจอจากเลขใหม่ ไม่งั้นจะเข้าเป็น BL ใหม่ซ้ำ
 * removeKeys = BL ที่ติ๊ก "ลดออกจากแพลน"
 */
export function planIntake(merged: TrPreviewRow[], hub: Map<string, HubRow>, removeKeys: string[]): Intake {
  const out = emptyIntake();
  const find = hubFinder(hub);
  const dates = new Set<string>();
  const remove = new Set(removeKeys.map(keyOf).filter((k) => find(k)));
  const seen = new Set<string>();

  for (const sheetRow of merged) {
    const key = keyOf(sheetRow.bl);
    if (sheetRow.error || !key || remove.has(key)) continue;
    if (seen.has(key)) { out.dupes.push({ line: sheetRow.line, bl: sheetRow.bl }); continue; }
    seen.add(key);
    const h = find(key), r = holdCarry(sheetRow, h);
    if (!h) {
      const values = rowValues(r);
      out.upserts.push({ blKey: key, values, isNew: true });
      out.summary.added += 1;
      dates.add(values.transportDate);
    } else if (h.status === 'cancel_requested') {
      out.blocked.push({ line: r.line, bl: r.bl });
    } else if (h.status === 'waiting') {
      const values = rowValues(r, h);
      const edited = compareRow(r, h).kind !== 'same';
      if (edited || EXTRAS.some((k) => (values[k] ?? null) !== (h[k] ?? null))) out.upserts.push({ blKey: key, values, isNew: false });
      if (edited) { out.summary.edited += 1; dates.add(values.transportDate); }
    } else {
      out.present.push(h.blKey);
      const values = rowValues(r, h);
      if (setPending(out, h, values)) {
        out.summary.pending += 1;
        dates.add(h.transportDate); dates.add(values.transportDate);
      }
      const fill = Object.fromEntries(EXTRAS.filter((k) => h[k] == null && values[k] != null).map((k) => [k, values[k]]));
      if (Object.keys(fill).length) out.fills.push({ blKey: h.blKey, values: fill });
    }
  }

  for (const key of remove) {
    const h = find(key)!;
    if (h.status === 'waiting') { out.deletes.push(h.blKey); out.summary.removed += 1; dates.add(h.transportDate); }
    else if (h.status === 'confirmed' && !h.missing) { out.missing.push(h.blKey); out.summary.missing += 1; dates.add(h.transportDate); }
  }
  out.summary.dates = [...dates].filter(Boolean).sort();
  return out;
}

/**
 * งาน KOLA แก้เลข BL / เลขตู้หลังเข้าหน้ากลาง (KOLA เป็นหลัก — sync.ts) · jobs = jobId → งานตอนนี้
 * Waiting แก้ค่าทันที · Confirmed เป็นการแก้ไขที่รอ (รวมกับการแก้ไขจากชีตที่รออยู่) · ขอยกเลิกอยู่ไม่แตะ
 */
export function planJobDrift(rows: HubRow[], jobs: Map<string, { blNo: string; containers: string[] }>): Intake {
  const out = emptyIntake();
  const dates = new Set<string>();
  // สำเนา 2 แถวของงานเดียวกัน (แบ่งลาก) จะกลายเป็น BL เดียวกัน — ตามให้แถวแรก แถวที่เหลือรอผู้ใช้จัดการที่เมนู
  const taken = new Set<string>();
  for (const h of rows) {
    const job = h.jobId ? jobs.get(h.jobId) : undefined;
    if (!job || h.status === 'cancel_requested') continue;
    const cur = h.pending?.values ?? hubValues(h);
    const d = sentDrift({ bl: cur.bl, blKey: keyOf(cur.bl), containers: cur.containers, quantity: cur.quantity }, job);
    if (!d) continue;
    const key = keyOf(d.bl);
    if (taken.has(key)) continue;
    taken.add(key);
    const values: RowValues = { ...cur, bl: d.bl, containers: boxKeys(d.containers), quantity: d.quantity };
    if (h.status === 'waiting') {
      out.upserts.push({ blKey: key, ...(key !== h.blKey ? { prevKey: h.blKey } : {}), values, isNew: false });
      out.summary.edited += 1;
      dates.add(values.transportDate);
    } else if (setPending(out, h, values)) {
      out.summary.pending += 1;
      dates.add(h.transportDate); dates.add(values.transportDate);
    }
  }
  out.summary.dates = [...dates].filter(Boolean).sort();
  return out;
}

export type Skip = { bl: string; reason: string };

const changeOf = (action: Change['action'], v: RowValues, more: Partial<Change> = {}): Change => ({
  action, blKey: keyOf(v.bl), bl: v.bl, source: v.source, transportDate: v.transportDate, fromDate: '', fields: {},
  boxes: boxesOf(v), customer: (v.customer ?? '').trim(), port: (v.port ?? '').trim(), ...more,
});

/** การแก้ไขที่รอเปลี่ยนเลข BL = บอกเลขเดิมไปกับรายการ */
const renamedFrom = (h: HubRow, v: RowValues): Partial<Change> => (keyOf(v.bl) !== h.blKey ? { prevBlKey: h.blKey, prevBl: h.bl } : {});

/**
 * กด Confirm ที่หน้ากลาง → รายการของรอบการส่ง + แถวล่าสุดของแต่ละ BL (ให้ round-send สร้างรายการของปลายทาง)
 * Waiting = เพิ่ม · Confirmed ที่มีการแก้ไขรอ = แก้ / ย้ายวัน (เลข BL เปลี่ยน = บอกเลขเดิม) · นอกนั้นรายงานใน skipped
 */
export function confirmChanges(rows: HubRow[]): { changes: Change[]; merged: TrPreviewRow[]; skipped: Skip[] } {
  const changes: Change[] = [], merged: TrPreviewRow[] = [], skipped: Skip[] = [];
  const take = (c: Change, v: RowValues) => { changes.push(c); merged.push(previewOf(v, merged.length + 1)); };
  for (const h of rows) {
    if (h.status === 'cancel_requested') skipped.push({ bl: h.bl, reason: 'ขอยกเลิกอยู่ — รอปลายทางยืนยัน' });
    else if (h.status === 'waiting') take(changeOf('add', hubValues(h)), hubValues(h));
    else if (!h.pending) skipped.push({ bl: h.bl, reason: 'Confirmed แล้ว ไม่มีการแก้ไขที่รอ' });
    else {
      const v = h.pending.values, moved = Boolean(h.pending.fields.transportDate);
      take(changeOf(moved ? 'move' : 'edit', v, {
        fromDate: moved ? h.transportDate : '', fields: h.pending.fields,
        ...renamedFrom(h, v),
      }), v);
    }
  }
  return { changes, merged, skipped };
}

/** ย้ายวันของ BL ตกค้าง / ยกเลิกตกค้าง — การแก้ไขที่รอ (ถ้ามี) ไปพร้อมกัน ใช้วันที่กำหนดแทนวันที่ชีตขอ */
function carryMove(h: HubRow, toDate: string, next: CarryOp): { change: Change; values: RowValues } {
  const values: RowValues = { ...(h.pending?.values ?? hubValues(h)), transportDate: toDate };
  const fields: FieldDiff = { ...diffFields(values, h), carry: [h.carry ? carryLabel(h.carry) : '', carryLabel(next)] };
  return { change: changeOf('move', values, { fromDate: h.transportDate, fields, carry: next, ...renamedFrom(h, values) }), values };
}

/**
 * กด "ตกค้าง" ที่หน้ากลาง = ลากไม่ทันวันแพลน ย้ายทั้ง BL ไป toDate (ผู้ใช้กำหนด 23 ธ.ค. 69) · ได้เฉพาะ Confirmed ที่ถึงวันลากแล้ว
 * records = แถวประวัติที่ต้องเขียนพร้อมรอบการส่ง (คีย์ = เลข BL หลังรอบนี้) · values = ค่าของแถวที่วันเดิม
 */
export function carryChanges(rows: HubRow[], toDate: string, reason: string, today: string):
  { changes: Change[]; merged: TrPreviewRow[]; skipped: Skip[]; records: CarryRecord[] } {
  const changes: Change[] = [], merged: TrPreviewRow[] = [], skipped: Skip[] = [], records: CarryRecord[] = [];
  for (const h of rows) {
    const from = h.transportDate;
    const why = h.status === 'cancel_requested' ? 'ขอยกเลิกอยู่ — รอปลายทางยืนยัน'
      : h.status === 'waiting' ? 'ยังไม่ได้ Confirm — แก้วันที่ชีตได้เลย'
        : from > today ? `ยังไม่ถึงวันลาก (${dm(from)}) — เลื่อนวันที่ชีต`
          : toDate <= from ? `วันใหม่ต้องหลังวันเดิม (${dm(from)})` : '';
    if (why) { skipped.push({ bl: h.bl, reason: why }); continue; }
    const { change, values } = carryMove(h, toDate, { count: (h.carry?.count ?? 0) + 1, first: h.carry?.first ?? from, from, reason });
    changes.push(change);
    merged.push(previewOf(values, merged.length + 1));
    records.push({ blKey: change.blKey, bl: values.bl, fromDate: from, toDate, reason, values: { ...values, transportDate: from } });
  }
  return { changes, merged, skipped, records };
}

/** BL นี้กด "ยกเลิกตกค้าง" ได้ไหม — ยังอยู่วันที่ย้ายไปครั้งล่าสุด และชีตไม่ได้ขอเลื่อนต่อ */
export const canUndoCarry = (h: HubRow): boolean => h.status === 'confirmed' && Boolean(h.carry) && h.transportDate === h.carry!.to
  && (!h.pending || h.pending.values.transportDate === h.transportDate);

/** กด "ยกเลิกตกค้าง" → ย้ายกลับวันเดิมของครั้งล่าสุด · undoIds = แถวประวัติที่ต้องลบพร้อมรอบการส่ง */
export function undoCarryChanges(rows: HubRow[]): { changes: Change[]; merged: TrPreviewRow[]; skipped: Skip[]; undoIds: string[] } {
  const changes: Change[] = [], merged: TrPreviewRow[] = [], skipped: Skip[] = [], undoIds: string[] = [];
  for (const h of rows) {
    if (!h.carry || !canUndoCarry(h)) {
      skipped.push({ bl: h.bl, reason: h.status === 'cancel_requested' ? 'ขอยกเลิกอยู่ — รอปลายทางยืนยัน'
        : h.carry ? 'เลื่อนวันต่อจากวันที่ตกค้างแล้ว — แก้วันที่ชีต' : 'ไม่ได้ตกค้าง' });
      continue;
    }
    const { change, values } = carryMove(h, h.carry.from, h.carry.prev);
    changes.push(change);
    merged.push(previewOf(values, merged.length + 1));
    undoIds.push(h.carry.lastId);
  }
  return { changes, merged, skipped, undoIds };
}

/** กด Request Cancellation → รายการ "ลด" ด้วยค่าที่ปลายทางถืออยู่ (การแก้ไขที่รอทิ้งไป) · ได้เฉพาะ Confirmed */
export function cancelChanges(rows: HubRow[]): { changes: Change[]; skipped: Skip[] } {
  const changes: Change[] = [], skipped: Skip[] = [];
  for (const h of rows) {
    if (h.status === 'confirmed') changes.push(changeOf('remove', hubValues(h)));
    else skipped.push({ bl: h.bl, reason: h.status === 'waiting' ? 'ยังไม่ได้ Confirm — ลบได้เลย' : 'ขอยกเลิกไปแล้ว' });
  }
  return { changes, skipped };
}

/**
 * ปลายทางยืนยันคำขอยกเลิกครบหรือยัง — ทุกปลายทางที่รอบนั้นมีรายการให้ (state ≠ none) ต้องรับทราบแล้ว
 * ปลายทางที่ไม่เคยได้ BL นี้ (เช่น TTN เพราะยังไม่มีเลขตู้) ไม่ต้องรอ · ไม่พบรอบ = ยังไม่ครบ
 */
export function cancelSettled(round: RoundStatus | undefined): boolean {
  if (!round) return false;
  return [round.shipme, round.ttn].every((d) => d.state === 'none' || d.state === 'acked');
}
