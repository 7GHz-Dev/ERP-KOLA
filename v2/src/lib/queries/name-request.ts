import { and, asc, eq, inArray, like, or, sql, type AnyColumn } from 'drizzle-orm';
import { db } from '@/db';
import { files, jobs, masterRecords } from '@/db/schema';
import { formatDate } from '@/lib/format';
import { masterNames } from '@/lib/master-code';
import { similarNames } from '@/lib/name-similar';
import {
  NAME_REQUEST_LABELS, nameRequestMessage, PENDING_PREFIX, readNameRequest, REQUEST_PREFIX,
  type JobNameRequest, type NameRequest,
} from '@/lib/name-request';

const pendingName = () => and(eq(masterRecords.isActive, false), like(masterRecords.value, `${PENDING_PREFIX}%`));

/** งานใช้ชื่อนี้อยู่ ในช่องใดช่องหนึ่ง */
const usesName = sql`(${masterRecords.id} in (${jobs.shipperId}, ${jobs.consigneeId}, ${jobs.notifyPartyId}, ${jobs.personId})
  or exists (select 1 from bls b where b.job_id = ${jobs.id} and b.shipper_id = ${masterRecords.id}))`;

/** รายชื่อที่ขึ้นให้เลือกในฟอร์ม — ใช้งานอยู่ หรือขอเพิ่มไว้และรออนุมัติ (เลือกไว้ได้ แต่บันทึกงานต้องรอ) */
export const selectableMaster = () => or(eq(masterRecords.isActive, true), pendingName());

export type RequestDoc = { id: string; label: string; fileName: string; href: string; mimeType: string | null };

/** งานหรือใบงานที่ใช้ชื่อที่ขอ — ให้ผู้อนุมัติเทียบกับเอกสาร */
export type RequestSource = {
  /** null = ใบที่ยังไม่ได้บันทึกเป็นงาน */
  jobId: string | null;
  label: string;
  client: string;
  rows: Array<[string, string]>;
  docs: RequestDoc[];
};

const DOC_LABELS: Record<string, string> = {
  ARRIVAL_NOTICE: 'Arrival Notice', BL: 'Bill of Lading', INVOICE_GOODS: 'Invoice สินค้า',
};

/** คำขอที่รออนุมัติ พร้อมเอกสาร Client in charge และชื่อเดิมที่ใกล้เคียง */
export async function listNameRequests() {
  const names = await masterNames(and(inArray(masterRecords.type, Object.keys(NAME_REQUEST_LABELS)), selectableMaster()));
  const waiting = names
    .map((r) => ({ ...r, request: readNameRequest(r) }))
    .filter((r): r is typeof r & { request: NameRequest } => r.request?.nameRequest === 'PENDING')
    .sort((a, b) => a.request.at.localeCompare(b.request.at));
  if (!waiting.length) return [];

  const used = await db.select({ nameId: masterRecords.id, jobId: jobs.id }).from(masterRecords).innerJoin(jobs, and(
    eq(jobs.isArchived, false), usesName,
  )).where(inArray(masterRecords.id, waiting.map((r) => r.id)));
  const jobIdsOf = (r: (typeof waiting)[number]) =>
    [...new Set([r.request.jobId, ...used.filter((u) => u.nameId === r.id).map((u) => u.jobId)].filter((id): id is string => Boolean(id)))];
  const sources = await jobSources([...new Set(waiting.flatMap(jobIdsOf))]);

  // Client in charge ที่ขอพร้อมกันก็ยังเป็นคำขอ — บอกไว้ว่ายังไม่ผ่าน
  const person = (id?: string) => {
    const row = names.find((n) => n.id === id);
    return row ? `${row.name}${row.isActive ? '' : ' (รออนุมัติ)'}` : '';
  };
  return waiting.map((r) => {
    const { doc, details = [] } = r.request;
    const own: RequestSource[] = doc || !r.request.jobId ? [{
      jobId: null,
      label: details.find(([k]) => k === 'B/L No.')?.[1] || 'ใบที่ยังไม่บันทึก',
      client: person(r.request.personId),
      rows: details,
      docs: doc ? [{ id: 'doc', label: 'เอกสารแนบ', fileName: doc.name, href: `/name-requests/${r.id}/doc`, mimeType: doc.type }] : [],
    }] : [];
    const fromJobs = jobIdsOf(r).map((id) => sources.get(id)).filter((s): s is RequestSource => Boolean(s))
      // แก้งานเดิมแล้วเลือก Client in charge คนใหม่ไว้แต่ยังไม่บันทึก — ใช้คนที่เลือกตอนขอ
      .map((s) => (s.jobId === r.request.jobId && person(r.request.personId) ? { ...s, client: person(r.request.personId) } : s));
    // ใบที่ไม่มีข้อมูลอะไรเลยไม่ต้องขึ้น ถ้ามีงานให้ดูอยู่แล้ว
    const kept = fromJobs.length ? own.filter((s) => s.docs.length) : own;
    return {
      id: r.id, type: r.type, name: r.name, label: NAME_REQUEST_LABELS[r.type] ?? r.type, request: r.request,
      sources: [...kept, ...fromJobs],
      similar: similarNames(r.name, names.filter((n) => n.type === r.type && n.id !== r.id)),
    };
  });
}

async function jobSources(ids: string[]): Promise<Map<string, RequestSource>> {
  if (!ids.length) return new Map();
  const nameOf = (column: AnyColumn) => sql<string | null>`(
    select m.name || case when m.is_active then '' else ' (ยังไม่อนุมัติ)' end from master_records m where m.id = ${column})`;
  const [rows, docs] = await Promise.all([
    db.select({
      id: jobs.id, jobNo: jobs.jobNo, blNo: jobs.blNo, vessel: jobs.vessel, voyage: jobs.voyage, eta: jobs.eta,
      client: nameOf(jobs.personId), shipper: nameOf(jobs.shipperId), consignee: nameOf(jobs.consigneeId), notify: nameOf(jobs.notifyPartyId),
    }).from(jobs).where(inArray(jobs.id, ids)),
    db.select({ id: files.id, jobId: files.jobId, category: files.category, fileName: files.fileName, mimeType: files.mimeType })
      .from(files).where(and(inArray(files.jobId, ids), eq(files.isCurrent, true), inArray(files.category, Object.keys(DOC_LABELS))))
      .orderBy(asc(files.category)),
  ]);
  return new Map(rows.map((j) => [j.id, {
    jobId: j.id,
    label: j.blNo?.trim() || j.jobNo,
    client: j.client ?? '',
    rows: ([
      ['Job No.', j.jobNo], ['B/L No.', j.blNo ?? ''], ['Vessel / Voyage', [j.vessel, j.voyage].filter(Boolean).join(' / ')],
      ['ETA', j.eta ? formatDate(j.eta) : ''], ['Shipper', j.shipper ?? ''], ['Consignee', j.consignee ?? ''], ['Notify Party', j.notify ?? ''],
    ] as Array<[string, string]>).filter(([, v]) => v),
    docs: docs.filter((d) => d.jobId === j.id).map((d) => ({
      id: d.id, label: DOC_LABELS[d.category] ?? d.category, fileName: d.fileName, mimeType: d.mimeType,
      // Excel ดูเป็น PDF ที่แปลงให้ในหน้า
      href: /\.xlsx$/i.test(d.fileName) ? `/files/${d.id}/pdf` : `/files/${d.id}`,
    })),
  }]));
}

/** ชื่อในงานที่ยังไม่ผ่านอนุมัติ (รออยู่ หรือไม่ผ่าน) — งานที่ไม่ติดอะไรไม่อยู่ใน Map */
export async function nameRequestsOfJobs(jobIds: string[]): Promise<Map<string, JobNameRequest[]>> {
  const out = new Map<string, JobNameRequest[]>();
  if (!jobIds.length) return out;
  const rows = await db.select({
    jobId: jobs.id, type: masterRecords.type, name: masterRecords.name,
    isActive: masterRecords.isActive, value: masterRecords.value,
  }).from(jobs).innerJoin(masterRecords, and(
    eq(masterRecords.isActive, false),
    like(masterRecords.value, `${REQUEST_PREFIX}%`),
    usesName,
  )).where(inArray(jobs.id, jobIds));
  for (const r of rows) {
    const request = readNameRequest(r);
    if (!request) continue;
    out.set(r.jobId, [...(out.get(r.jobId) ?? []), {
      label: NAME_REQUEST_LABELS[r.type] ?? r.type, name: r.name, state: request.nameRequest, reason: request.reason ?? '',
    }]);
  }
  return out;
}

/** งานที่ใช้ชื่อยังไม่ผ่านอนุมัติ เข้าตารางหลักไม่ได้ — ใช้ทั้งตอนส่งและตอนอนุมัติ B/L */
export async function assertNamesApproved(jobId: string) {
  const open = (await nameRequestsOfJobs([jobId])).get(jobId);
  if (open?.length) throw new Error(open.map(nameRequestMessage).join(' · '));
}

/** ชื่อที่กำลังจะบันทึกลงงานต้องอนุมัติแล้ว — ใช้ตอนรับงานและตอนแก้งาน */
export async function assertNamesUsable(ids: Array<string | null | undefined>) {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!wanted.length) return;
  const rows = await db.select({
    type: masterRecords.type, name: masterRecords.name, isActive: masterRecords.isActive, value: masterRecords.value,
  }).from(masterRecords).where(and(inArray(masterRecords.id, wanted), eq(masterRecords.isActive, false)));
  const open = rows.map((r) => ({ ...r, request: readNameRequest(r) })).filter((r) => r.request);
  if (open.length) {
    throw new Error(`ยังบันทึกงานไม่ได้ — ${open.map((r) => `${NAME_REQUEST_LABELS[r.type] ?? r.type} "${r.name}" ${
      r.request!.nameRequest === 'PENDING' ? 'รอ Senior หรือ Head Officer อนุมัติ' : 'ไม่ผ่านการอนุมัติ'}`).join(' · ')}`);
  }
}
