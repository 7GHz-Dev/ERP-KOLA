import { and, asc, eq, inArray, like, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { jobs, masterRecords } from '@/db/schema';
import {
  NAME_REQUEST_LABELS, nameRequestMessage, PENDING_PREFIX, readNameRequest, REQUEST_PREFIX,
  type JobNameRequest,
} from '@/lib/name-request';

const pendingName = () => and(eq(masterRecords.isActive, false), like(masterRecords.value, `${PENDING_PREFIX}%`));

/** รายชื่อที่เลือกใช้ในงานได้ — ใช้งานอยู่ หรือขอเพิ่มไว้และรออนุมัติ */
export const selectableMaster = () => or(eq(masterRecords.isActive, true), pendingName());

/** คำขอที่รออนุมัติ พร้อมงานที่ใช้ชื่อนั้น — ผู้อนุมัติเปิดเอกสารของงานเทียบชื่อได้ */
export async function listNameRequests() {
  const rows = await db.select({
    id: masterRecords.id, type: masterRecords.type, name: masterRecords.name,
    isActive: masterRecords.isActive, value: masterRecords.value,
    jobs: sql<Array<{ id: string; label: string }> | null>`(
      select json_agg(json_build_object('id', j.id, 'label', coalesce(nullif(j.bl_no, ''), j.job_no)) order by j.created_at)
        from jobs j
       where j.is_archived = false
         and (${masterRecords}.id in (j.shipper_id, j.consignee_id, j.notify_party_id)
              or exists (select 1 from bls b where b.job_id = j.id and b.shipper_id = ${masterRecords}.id)))`,
  }).from(masterRecords).where(pendingName()).orderBy(asc(masterRecords.updatedAt));
  return rows.map((r) => ({
    id: r.id, name: r.name, label: NAME_REQUEST_LABELS[r.type] ?? r.type, jobs: r.jobs ?? [], request: readNameRequest(r)!,
  }));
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
    sql`(${masterRecords.id} in (${jobs.shipperId}, ${jobs.consigneeId}, ${jobs.notifyPartyId})
         or exists (select 1 from bls b where b.job_id = ${jobs.id} and b.shipper_id = ${masterRecords.id}))`,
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
