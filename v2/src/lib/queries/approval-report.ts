import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '@/db';
import { activityLog, approvals, jobs, users } from '@/db/schema';
import { nameHistory, personTitle, readChanges, type Change, type NameHistory } from '@/lib/approval-report';
import { NAME_REQUEST_LABELS } from '@/lib/name-request';

export const REPORT_PAGE = 50;
export type ReportFilter = {
  q: string;
  /** YYYY-MM-DD ตามเวลาไทย — ว่าง = ไม่จำกัด */
  from: string; to: string;
  /** เฉพาะรายการที่มีการแก้ไข */
  edited: boolean;
  page: number;
};

const NAME_ACTIONS = ['REQUEST_MASTER', 'APPROVED_MASTER', 'REJECTED_MASTER', 'CREATE_MASTER', 'UPDATE_MASTER'];
const EDIT_ACTIONS = ['UPDATE_BL_INFO', 'ADMIN_UPDATE_JOB'];
const thaiDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });

/** ประวัติชื่อ Shipper / Consignee / Notify Party / Client in charge — ใครขอ ใครแก้ ใครอนุมัติ */
export async function nameReport(f: ReportFilter): Promise<{ rows: NameHistory[]; total: number }> {
  const logs = await db.select({
    action: activityLog.action, entityType: activityLog.entityType, entityId: activityLog.entityId, detail: activityLog.detail,
    at: activityLog.createdAt, who: users.displayName, role: users.role,
  }).from(activityLog).leftJoin(users, eq(users.id, activityLog.userId))
    .where(and(inArray(activityLog.action, NAME_ACTIONS), inArray(activityLog.entityType, Object.keys(NAME_REQUEST_LABELS))))
    .orderBy(asc(activityLog.createdAt));
  const q = f.q.toUpperCase();
  const rows = nameHistory(logs.map((l) => ({ ...l, at: l.at.toISOString(), who: personTitle(l.who, l.role) })))
    .filter((r) => (!f.edited || r.edits.length)
      && (!f.from || thaiDay(r.createdAt) >= f.from) && (!f.to || thaiDay(r.createdAt) <= f.to)
      && (!q || [r.asked, r.name, r.createdBy, r.decidedBy, NAME_REQUEST_LABELS[r.type], ...r.edits.flatMap((e) => [e.by, e.before])]
        .some((v) => v?.toUpperCase().includes(q))))
    .reverse();
  return { rows: rows.slice((f.page - 1) * REPORT_PAGE, f.page * REPORT_PAGE), total: rows.length };
}

export type JobReportRow = {
  id: string; jobNo: string; blNo: string;
  createdBy: string; createdAt: string;
  rounds: Array<{ id: string; status: string; by: string; at: string; decidedBy: string; decidedAt: string; reason: string }>;
  /** changes = null คือบันทึกก่อนมีรายงานนี้ ไม่ได้เก็บว่าแก้อะไร · waiting = แก้ระหว่างรออนุมัติ */
  edits: Array<{ id: string; by: string; at: string; waiting: boolean; changes: Change[] | null }>;
};

/** ประวัติงานที่เคยส่งอนุมัติ B/L — ใครสร้าง ใครส่ง ใครแก้อะไร ใครอนุมัติ */
export async function jobReport(f: ReportFilter): Promise<{ rows: JobReportRow[]; total: number }> {
  const creator = alias(users, 'creator');
  // แถวที่กดบันทึกโดยไม่มีอะไรเปลี่ยน ไม่ใช่การแก้
  const isEdit = sql`l.entity_id = ${jobs.id} and l.action in ('UPDATE_BL_INFO', 'ADMIN_UPDATE_JOB') and coalesce(l.detail, '') not like '%"changes":[]%'`;
  const sent = sql`select 1 from approvals a where a.job_id = ${jobs.id} and a.approval_type = 'AN'`;
  const day = sql`(a.requested_at at time zone 'Asia/Bangkok')::date`;
  const where: Array<SQL | undefined> = [
    sql`exists (${sent}${f.from ? sql` and ${day} >= ${f.from}::date` : sql``}${f.to ? sql` and ${day} <= ${f.to}::date` : sql``})`,
    f.edited ? sql`exists (select 1 from activity_log l where ${isEdit})` : undefined,
  ];
  if (f.q) {
    const like = `%${f.q}%`;
    where.push(or(
      ilike(jobs.blNo, like), ilike(jobs.jobNo, like), ilike(creator.displayName, like),
      sql`exists (select 1 from approvals a join users u on u.id in (a.requested_by, a.decided_by)
        where a.job_id = ${jobs.id} and a.approval_type = 'AN' and u.display_name ilike ${like})`,
      sql`exists (select 1 from activity_log l join users u on u.id = l.user_id where ${isEdit} and u.display_name ilike ${like})`,
    ));
  }
  const cond = and(...where);
  const [list, [count]] = await Promise.all([
    db.select({
      id: jobs.id, jobNo: jobs.jobNo, blNo: jobs.blNo, createdAt: jobs.createdAt, creator: creator.displayName, creatorRole: creator.role,
    }).from(jobs).leftJoin(creator, eq(creator.id, jobs.createdBy)).where(cond)
      .orderBy(sql`(select max(a.requested_at) from approvals a where a.job_id = ${jobs.id} and a.approval_type = 'AN') desc`, desc(jobs.id))
      .limit(REPORT_PAGE).offset((f.page - 1) * REPORT_PAGE),
    db.select({ n: sql<number>`count(*)::int` }).from(jobs).leftJoin(creator, eq(creator.id, jobs.createdBy)).where(cond),
  ]);
  if (!list.length) return { rows: [], total: count.n };

  const ids = list.map((j) => j.id);
  const sender = alias(users, 'sender');
  const decider = alias(users, 'decider');
  const [rounds, logs] = await Promise.all([
    db.select({
      id: approvals.id, jobId: approvals.jobId, status: approvals.status, reason: approvals.reason, at: approvals.requestedAt,
      decidedAt: approvals.decidedAt, sender: sender.displayName, senderRole: sender.role, decider: decider.displayName, deciderRole: decider.role,
    }).from(approvals).leftJoin(sender, eq(sender.id, approvals.requestedBy)).leftJoin(decider, eq(decider.id, approvals.decidedBy))
      .where(and(inArray(approvals.jobId, ids), eq(approvals.approvalType, 'AN'))).orderBy(asc(approvals.requestedAt)),
    db.select({
      id: activityLog.id, jobId: activityLog.entityId, detail: activityLog.detail, at: activityLog.createdAt, who: users.displayName, role: users.role,
    }).from(activityLog).leftJoin(users, eq(users.id, activityLog.userId))
      .where(and(inArray(activityLog.entityId, ids), inArray(activityLog.action, EDIT_ACTIONS))).orderBy(asc(activityLog.createdAt)),
  ]);
  return {
    total: count.n,
    rows: list.map((j) => {
      const own = rounds.filter((r) => r.jobId === j.id);
      return {
        id: j.id, jobNo: j.jobNo, blNo: j.blNo ?? '', createdBy: personTitle(j.creator, j.creatorRole), createdAt: j.createdAt.toISOString(),
        rounds: own.map((r) => ({
          id: r.id, status: r.status, by: personTitle(r.sender, r.senderRole), at: r.at.toISOString(),
          decidedBy: personTitle(r.decider, r.deciderRole), decidedAt: r.decidedAt?.toISOString() ?? '', reason: r.reason ?? '',
        })),
        edits: logs.filter((l) => l.jobId === j.id).map((l) => ({
          id: l.id, by: personTitle(l.who, l.role), at: l.at.toISOString(), changes: readChanges(l.detail),
          waiting: own.some((r) => r.at <= l.at && (!r.decidedAt || l.at <= r.decidedAt)),
        })).filter((e) => e.changes === null || e.changes.length),
      };
    }),
  };
}
