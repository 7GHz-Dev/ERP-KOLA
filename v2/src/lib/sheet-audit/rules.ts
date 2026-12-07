import { blCandidates, keyOf, parseCsv, toIsoDate } from '../transport-request/parse';

/**
 * เมนู ตรวจข้อมูลกับชีต Transport Request (ADMIN) — ผู้ใช้กำหนด 7 ธ.ค. 69
 * เทียบ "งานใน ERP KOLA ทุกงาน" กับ "ชีตทั้งแผ่น" (แท็บ MSFZ + TRANSIT) ว่าตอนนี้ช่องไหนไม่ตรง — ไม่ได้เลือกตามวันลาก
 * ฟังก์ชันล้วน ไม่แตะฐานข้อมูล / เครือข่าย (ทดสอบได้ tests/sheet-audit.ts) · ตัวดึงชีต + งานอยู่ที่ load.ts
 *
 * จับคู่ด้วยเลข BL (ค่าเต็ม / นอกวงเล็บ / ในวงเล็บ · BL หลักของงาน + ตาราง bls) แล้วเทียบ:
 *   เลข BL · เลขตู้ · จำนวนตู้ (CON) · ETA · SHIPLINE · VESSEL · SHIPPER · PORT · UNIT · WEIGHT · ประเภท · CUSTOMER · NOTIFY
 * ไม่เทียบวันลาก (TRANSPORT) — KOLA ไม่ได้เก็บวันลากไว้ที่งาน · ไม่เทียบเลขใบขน (REMARK) — งานส่วนใหญ่ยังไม่มีเลขใบขนใน KOLA
 * ค่าที่เขียนต่างรูปแบบแต่ความหมายเดียวกันไม่นับว่าต่าง: ช่องว่าง · ตัวพิมพ์ · "-" = ว่าง · ลูกน้ำ / ทศนิยมของน้ำหนัก · RORO / SLIDE ไม่ใช่เลขตู้
 */

export type AuditSheetRow = {
  /** ไฟล์งาน: MAESOT FREEZONE | TRANSIT */
  tab: string;
  /** เลขแถวจริงในชีต — ใช้ทำลิงก์เปิดชีตที่แถวนั้น */
  rowNo: number;
  bl: string; eta: string;
  /** คอลัมน์ที่แท็บนั้นไม่มี = undefined (ไม่เทียบ) — แท็บ TRANSIT ไม่มี ประเภท / NOTIFY */
  kind?: string; customer?: string; shipper?: string;
  quantity: number; containers: string[];
  unit?: number | null; weight?: number | null;
  shipline?: string; vessel?: string; port?: string; notify?: string;
};

export type AuditJob = {
  id: string; jobNo: string;
  /** BL หลักของงานก่อน ตามด้วย BL ในตาราง bls */
  bls: string[];
  eta: string;
  /** ชื่อย่อ Job Type (เช่น MSFZ - รถยนต์เก่า) */
  kind: string;
  /** ชื่อลูกค้า (Person ของงาน) = คอลัมน์ CUSTOMER */
  customer: string; shipper: string; containers: string[];
  unit: number | null; weight: number | null;
  shipline: string;
  /** ชื่อเรือ + เที่ยว (vesselText) */
  vessel: string;
  /** ชื่อ Terminal = คอลัมน์ PORT */
  port: string;
  /** ชื่อย่อ Notify Party */
  notify: string;
  archived: boolean;
};

/** ช่องที่ไม่ตรง — field = ชื่อช่อง (หน้าเว็บแปลเป็นหัวคอลัมน์) · detail = คำอธิบายเพิ่ม (เลขตู้ที่ขาด) */
export type AuditDiff = { field: string; kola: string; sheet: string; detail?: string };
export type JobAudit = {
  jobId: string; jobNo: string; bl: string; eta: string;
  status: 'match' | 'diff' | 'missing';
  diffs: AuditDiff[];
  /** แท็บ + แถวในชีตที่ใช้เทียบ */
  tab: string; sheetRow: number | null;
  /** ชีตมี BL ของงานนี้กี่แถว (มากกว่า 1 = เลข BL ซ้ำในชีต) */
  sheetRows: number;
};
export type AuditResult = {
  items: JobAudit[];
  summary: { total: number; match: number; diff: number; missing: number };
  /** จำนวนงานที่ไม่ตรงในแต่ละช่อง */
  fields: Record<string, number>;
  /** แถวงานของ KOLA ในชีต (NOTIFY = KOLA · แท็บที่ไม่มี NOTIFY นับทุกแถว) ที่ไม่มีงานใน KOLA อ้างเลข BL นี้เลย */
  orphans: AuditSheetRow[];
};

const HEADER_SEARCH_ROWS = 15;
const str = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
const loose = (v: unknown) => { const s = String(v ?? '').toUpperCase().replace(/\s+/g, ''); return s === '-' ? '' : s; };
const same = (a: unknown, b: unknown) => loose(a) === loose(b);
/** เลขตู้ = มีตัวเลขอยู่ด้วย — RORO / SLIDE ที่กรอกในช่องเลขตู้ไม่นับ */
const containersOf = (list: unknown[]) => [...new Set(list.map(keyOf).filter((x) => x.length >= 4 && /\d/.test(x)))];
const numOf = (v: unknown) => {
  const n = Number(String(v ?? '').replace(/,/g, '').trim());
  return Number.isFinite(n) && n > 0 ? n : null;
};
const numText = (n: number | null | undefined) => (n == null ? '' : n.toLocaleString('en-US', { maximumFractionDigits: 3 }));

/** "SHIP NAME" + "646S" → "SHIP NAME V.646S" (รูปแบบเดียวกับคอลัมน์ VESSEL) · เที่ยวที่ขึ้นต้น V. อยู่แล้วไม่ใส่ซ้ำ */
export function vesselText(vessel: unknown, voyage: unknown): string {
  const name = str(vessel), voy = str(voyage).replace(/^V\.?\s*(?=\S)/i, '');
  return [name, voy ? `V.${voy}` : ''].filter(Boolean).join(' ');
}

// ลำดับสำคัญ: SHIPLINE ก่อน VESSEL · CON ต้องตรงทั้งคำ (ไม่ใช่ CONTAINER / CONSIGNEE) · ท่า ต้องตรงทั้งคำ (แท็บ TRANSIT มี "ท่าส่งออก" อยู่ก่อน PORT)
const HEADERS: [string, RegExp][] = [
  ['eta', /^ETA/i],
  ['kind', /^(ประเภท|TYPE)/i],
  ['customer', /^CUSTOMER/i],
  ['shipper', /SHIPPER|ชิปเปอร์/i],
  ['quantity', /^(CON|CONT|QTY)\.?$|^TOTAL$|จำนวนตู้/i],
  ['bl', /BILL\s*OF\s*LADING|^B\s*\/?\s*L$|เลข\s*BL/i],
  ['containers', /^CONTAINER/i],
  ['unit', /^UNIT/i],
  ['weight', /^WEIGHT/i],
  ['shipline', /SHIP\s*LINE|สายเรือ/i],
  ['vessel', /^VESSEL/i],
  ['port', /^PORT\b|^ท่า$/i],
  ['notify', /^NOTIFY/i],
];
const IS_BL_HEAD = /BILL\s*OF\s*LADING|^B\s*\/?\s*L$/i;

/** CSV ของแท็บ Transport Request → แถวงานราย BL (ทุก NOTIFY) · หาหัวตารางไม่เจอ (ชีตปิดสิทธิ์ / ไม่ใช่ CSV) = [] */
export function auditSheetRows(csv: string, tab: string): AuditSheetRow[] {
  const table = parseCsv(csv);
  const headIdx = table.slice(0, HEADER_SEARCH_ROWS).findIndex((cells) => cells.some((c) => IS_BL_HEAD.test(str(c))));
  if (headIdx < 0) return [];
  const col = new Map<string, number>();
  table[headIdx].forEach((cell, i) => {
    const head = str(cell);
    const hit = HEADERS.find(([k, re]) => !col.has(k) && re.test(head));
    if (hit) col.set(hit[0], i);
  });
  const out: AuditSheetRow[] = [];
  let last: AuditSheetRow | null = null;
  for (let i = headIdx + 1; i < table.length; i++) {
    const cells = table[i];
    const get = (k: string) => (col.has(k) ? str(cells[col.get(k)!]) : '');
    /** คอลัมน์ที่แท็บนี้ไม่มี = ไม่ใส่ key เลย (ไม่เทียบ) */
    const opt = <T,>(k: string, value: () => T) => (col.has(k) ? { [k]: value() } : {});
    if (!get('bl') && !get('containers')) continue;
    if (!get('bl')) {
      // แถวที่มีแต่เลขตู้ = ตู้ที่ 2+ ของ BL แถวบน (แท็บ TRANSIT ใส่ตู้ละแถว)
      if (last && !get('eta') && !get('shipper')) last.containers = [...new Set([...last.containers, ...containersOf(get('containers').split(/[\s,;/]+/))])];
      continue;
    }
    out.push(last = {
      tab, rowNo: i + 1, bl: get('bl'), eta: toIsoDate(get('eta')),
      ...opt('kind', () => get('kind')), ...opt('customer', () => get('customer')), ...opt('shipper', () => get('shipper')),
      quantity: Math.round(numOf(get('quantity')) ?? 0), containers: containersOf(get('containers').split(/[\s,;/]+/)),
      ...opt('unit', () => numOf(get('unit'))), ...opt('weight', () => numOf(get('weight'))),
      ...opt('shipline', () => get('shipline')), ...opt('vessel', () => get('vessel')), ...opt('port', () => get('port')),
      ...opt('notify', () => get('notify')),
    } as AuditSheetRow);
  }
  return out;
}

const TEXT_FIELDS = ['shipline', 'vessel', 'shipper', 'port'] as const;

/** ชีตมี BL นี้หลายแถว (เลข BL สั้น ๆ ถูกใช้ซ้ำข้ามเดือน) — เลือกแถวที่ตู้ตรงกันมากสุด · แล้ว ETA · แล้วช่องอื่น · เท่ากัน = แถวล่างสุด (ใหม่สุด) */
function pick(job: AuditJob, mine: string[], rows: AuditSheetRow[]): AuditSheetRow {
  const score = (s: AuditSheetRow) => s.containers.filter((c) => mine.includes(c)).length * 100
    + (s.eta && s.eta === job.eta ? 10 : 0) + TEXT_FIELDS.filter((f) => s[f] !== undefined && same(job[f], s[f])).length;
  return rows.reduce((best, s) => (score(s) > score(best) || (score(s) === score(best) && s.rowNo > best.rowNo) ? s : best));
}

function diffsOf(job: AuditJob, s: AuditSheetRow): AuditDiff[] {
  const diffs: AuditDiff[] = [];
  const text = (field: 'shipline' | 'vessel' | 'shipper' | 'port' | 'kind' | 'customer' | 'notify') => {
    if (s[field] !== undefined && !same(job[field], s[field])) diffs.push({ field, kola: str(job[field]), sheet: str(s[field]) });
  };
  const mine = containersOf(job.containers);

  if (!job.bls.some((b) => keyOf(b) === keyOf(s.bl))) diffs.push({ field: 'bl', kola: job.bls.join(' / '), sheet: s.bl });
  const noKola = s.containers.filter((c) => !mine.includes(c)), noSheet = mine.filter((c) => !s.containers.includes(c));
  if (noKola.length || noSheet.length) {
    diffs.push({
      field: 'containers', kola: mine.join(', '), sheet: s.containers.join(', '),
      detail: [noKola.length ? `KOLA ไม่มี ${noKola.join(', ')}` : '', noSheet.length ? `ชีตไม่มี ${noSheet.join(', ')}` : ''].filter(Boolean).join(' · '),
    });
  }
  // จำนวนตู้: CON ของชีตเทียบกับจำนวนเลขตู้ของงาน — งานที่ยังไม่มีเลขตู้ (RORO / ยังไม่กรอก) ไม่เทียบ
  if (mine.length && s.quantity > 0 && mine.length !== s.quantity) diffs.push({ field: 'quantity', kola: String(mine.length), sheet: String(s.quantity) });
  if (job.eta !== s.eta) diffs.push({ field: 'eta', kola: job.eta, sheet: s.eta });
  text('shipline'); text('vessel'); text('shipper'); text('port');
  if (s.unit !== undefined && (job.unit ?? 0) !== (s.unit ?? 0)) diffs.push({ field: 'unit', kola: numText(job.unit), sheet: numText(s.unit) });
  // น้ำหนักเทียบเป็นกิโลกรัมเต็ม — ชีตไม่มีทศนิยม
  if (s.weight !== undefined && Math.round(job.weight ?? 0) !== Math.round(s.weight ?? 0)) {
    diffs.push({ field: 'weight', kola: numText(job.weight == null ? null : Math.round(job.weight)), sheet: numText(s.weight == null ? null : Math.round(s.weight)) });
  }
  text('kind'); text('customer'); text('notify');
  return diffs;
}

const ORDER = { diff: 0, missing: 1, match: 2 } as const;

/** เทียบงานทุกงาน (ที่ไม่ได้เก็บเข้าคลัง) กับแถวในชีต · งานที่เก็บเข้าคลังใช้แค่กันไม่ให้แถวชีตของมันขึ้นเป็น "ไม่มีงานใน KOLA" */
export function auditJobs(jobs: AuditJob[], rows: AuditSheetRow[]): AuditResult {
  const index = new Map<string, AuditSheetRow[]>();
  for (const r of rows) for (const k of blCandidates(r.bl)) index.set(k, [...(index.get(k) ?? []), r]);
  const claimed = new Set<AuditSheetRow>();
  const summary = { total: 0, match: 0, diff: 0, missing: 0 };
  const fields: Record<string, number> = {};
  const items: JobAudit[] = [];

  for (const job of jobs) {
    const found = [...new Set(job.bls.flatMap((b) => blCandidates(b)).filter((k) => k.length >= 4).flatMap((k) => index.get(k) ?? []))];
    for (const r of found) claimed.add(r);
    if (job.archived) continue;
    const base = { jobId: job.id, jobNo: job.jobNo, bl: job.bls[0] ?? '', eta: job.eta };
    summary.total += 1;
    if (!found.length) {
      summary.missing += 1;
      items.push({ ...base, status: 'missing', diffs: [], tab: '', sheetRow: null, sheetRows: 0 });
      continue;
    }
    const s = pick(job, containersOf(job.containers), found);
    const diffs = diffsOf(job, s);
    for (const d of diffs) fields[d.field] = (fields[d.field] || 0) + 1;
    summary[diffs.length ? 'diff' : 'match'] += 1;
    items.push({ ...base, status: diffs.length ? 'diff' : 'match', diffs, tab: s.tab, sheetRow: s.rowNo, sheetRows: found.length });
  }
  // ไม่ตรง → ไม่พบในชีต → ตรงกัน · ในกลุ่มเดียวกันเลขงานใหม่ก่อน
  items.sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.jobNo.localeCompare(a.jobNo));

  const orphans = rows.filter((r) => !claimed.has(r) && (r.notify === undefined || keyOf(r.notify) === 'KOLA'));
  return { items, summary, fields, orphans };
}
