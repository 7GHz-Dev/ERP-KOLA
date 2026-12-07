import { sql } from 'drizzle-orm';
import { db } from '@/db';
import { fetchSheetCsv, sheetLink, SHEETS } from '@/lib/transport-request/sheet';
import { auditJobs, auditSheetRows, vesselText, type AuditJob, type AuditResult, type AuditSheetRow } from './rules';

/**
 * เมนู ตรวจข้อมูลกับชีต Transport Request (ADMIN) — ดึงชีตทั้ง 2 แท็บ + งานทุกงาน แล้วเทียบ (rules.ts)
 * อ่านอย่างเดียวทั้งสองฝั่ง · อ่านชีตสดทุกครั้งที่เปิดหน้า (ชีตเดียวกับเมนู ส่ง Transport Request → SHIPME)
 */

type Row = {
  id: string; job_no: string; bl_no: string | null; vessel: string | null; voyage: string | null; eta: string | null; shipline: string | null;
  unit_amount: string | null; gross_weight: string | null; is_archived: boolean;
  shipper: string | null; notify: string | null; terminal: string | null; job_type: string | null; person: string | null;
  containers: string[] | null; bls: string[] | null;
};

async function loadJobs(): Promise<AuditJob[]> {
  // ชื่อจาก Master Data ต่อด้วย id ตรง ๆ (ไม่กรอง type — id ไม่ซ้ำข้ามประเภท) · NOTIFY / ประเภท ในชีตเป็นชื่อย่อ
  const rows = await db.execute<Row>(sql`
    select j.id, j.job_no, j.bl_no, j.vessel, j.voyage, j.eta::text as eta, j.shipline, j.unit_amount::text as unit_amount,
           j.gross_weight::text as gross_weight, j.is_archived,
           sh.name as shipper, coalesce(nullif(nt.short_name, ''), nt.name) as notify, tm.name as terminal,
           coalesce(nullif(jt.short_name, ''), jt.name) as job_type, ps.name as person,
           (select array_agg(c.container_no order by c.container_no) from containers c where c.job_id = j.id and c.container_no is not null) as containers,
           (select array_agg(b.bl_no) from bls b where b.job_id = j.id and b.bl_no is not null) as bls
      from jobs j
      left join master_records sh on sh.id = j.shipper_id
      left join master_records nt on nt.id = j.notify_party_id
      left join master_records tm on tm.id = j.terminal_id
      left join master_records jt on jt.id = j.job_type_id
      left join master_records ps on ps.id = j.person_id`);
  const num = (v: string | null) => { const n = Number(v); return v != null && Number.isFinite(n) && n > 0 ? n : null; };
  return [...rows].map((r) => ({
    id: r.id, jobNo: r.job_no,
    bls: [...new Set([r.bl_no, ...(r.bls ?? [])].map((b) => String(b ?? '').trim()).filter(Boolean))],
    eta: (r.eta ?? '').slice(0, 10), kind: r.job_type ?? '', customer: r.person ?? '', shipper: r.shipper ?? '',
    containers: (r.containers ?? []).filter(Boolean), unit: num(r.unit_amount), weight: num(r.gross_weight),
    shipline: r.shipline ?? '', vessel: vesselText(r.vessel, r.voyage), port: r.terminal ?? '', notify: r.notify ?? '', archived: r.is_archived,
  }));
}

export type SheetAuditTab = { source: string; gid: string; rows: number; error: string; url: string };
export type SheetAuditData = Omit<AuditResult, 'orphans'> & {
  checkedAt: string;
  tabs: SheetAuditTab[];
  /** แถวงาน KOLA ในชีตที่ไม่มีงานใน KOLA — ETA ใหม่ก่อน */
  orphans: AuditSheetRow[];
  /** ลิงก์เปิดชีตของแต่ละแท็บ — หน้าเว็บต่อ &range=A<แถว> เอง */
  links: Record<string, string>;
};

export async function loadSheetAudit(): Promise<SheetAuditData> {
  const [jobs, ...csvs] = await Promise.all([loadJobs(), ...SHEETS.map((s) => fetchSheetCsv(s))]);
  const rows: AuditSheetRow[] = [];
  const tabs = SHEETS.map((s, i) => {
    const got = csvs[i];
    const list = got.error ? [] : auditSheetRows(got.csv, s.source);
    rows.push(...list);
    return {
      source: s.source, gid: s.gid, rows: list.length, url: sheetLink(s.gid),
      error: got.error || (list.length ? '' : `ไม่พบหัวคอลัมน์ BILL OF LADING ในชีต ${s.source}`),
    };
  });
  // แท็บที่อ่านไม่ได้: งานของแท็บนั้นจะขึ้น "ไม่พบในชีต" ทั้งหมด — หน้าเว็บขึ้นคำเตือนจาก tabs[].error ให้รู้ว่าผลยังเชื่อไม่ได้
  const res = auditJobs(jobs, rows);
  const orphans = [...res.orphans].sort((a, b) => (b.eta || '').localeCompare(a.eta || '') || b.rowNo - a.rowNo);
  return {
    ...res, orphans, checkedAt: new Date().toISOString(), tabs,
    links: Object.fromEntries(SHEETS.map((s) => [s.source, sheetLink(s.gid)])),
  };
}
