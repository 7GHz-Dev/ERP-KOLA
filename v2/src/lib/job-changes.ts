import { asc, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { bls, containers, jobs, masterRecords } from '@/db/schema';
import { diffSnapshots, type JobSnapshot } from '@/lib/approval-report';
import { CUSTOMS_STATUSES, DRAFT_STATUSES, RELEASE_STATUSES, SURRENDER_STATUSES } from '@/lib/admin-job-options';
import { formatDate } from '@/lib/format';
import { STATUS_LABELS } from '@/lib/status';

/**
 * ภาพข้อมูลงาน ณ ตอนนี้ เป็นป้าย-ค่าที่คนอ่านออก — ถ่ายก่อนและหลังบันทึกแล้วเทียบกัน ลงประวัติว่าใครแก้อะไรจากอะไรเป็นอะไร
 *
 * เก็บชื่อ ไม่เก็บ id ของ Master Data: รายงานต้องอ่านได้ตามที่เป็นตอนแก้ แม้ชื่อนั้นถูกเปลี่ยนหรือปิดใช้ภายหลัง
 */
export async function jobSnapshot(jobId: string): Promise<JobSnapshot> {
  const [[job], boxes, blRows] = await Promise.all([
    db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1),
    db.select().from(containers).where(eq(containers.jobId, jobId)).orderBy(asc(containers.createdAt), asc(containers.containerNo)),
    db.select({ id: bls.id, blNo: bls.blNo, shipperName: bls.shipperName }).from(bls).where(eq(bls.jobId, jobId)),
  ]);
  if (!job) return { fields: [], rows: [] };
  const ids = [job.shipperId, job.consigneeId, job.notifyPartyId, job.personId, job.jobTypeId, job.loadingTypeId, job.portId, job.terminalId]
    .filter((v): v is string => Boolean(v));
  const masters = ids.length
    ? await db.select({ id: masterRecords.id, name: masterRecords.name }).from(masterRecords).where(inArray(masterRecords.id, ids))
    : [];
  const nameOf = (id: string | null) => (id ? masters.find((m) => m.id === id)?.name ?? '(ไม่พบชื่อ)' : '');
  const num = (v: string | number | null) => (v === null ? '' : String(Number(v)));
  const label = (list: ReadonlyArray<{ value: string; label: string }>, v: string | null) => (v ? list.find((o) => o.value === v)?.label ?? v : '');
  const date = (v: string | null) => (v ? formatDate(v) : '');
  return {
    fields: [
      ['Job No.', job.jobNo], ['B/L No.', job.blNo ?? ''], ['BL Type', job.blType ?? ''], ['Shipline', job.shipline ?? ''],
      ['Job Type', nameOf(job.jobTypeId)], ['Loading Type', nameOf(job.loadingTypeId)],
      ['Vessel', job.vessel ?? ''], ['Voyage', job.voyage ?? ''], ['ETD', date(job.etd)], ['ETA', date(job.eta)],
      ['วันที่ขนย้าย', date(job.transportDate)],
      ['DEM FREE', num(job.demDays)], ['DET FREE', num(job.detDays)], ['STORAGE FREE', num(job.storageFreeDays)],
      ['Shipper', nameOf(job.shipperId)], ['Consignee', nameOf(job.consigneeId)], ['Notify Party', nameOf(job.notifyPartyId)],
      ['Client in charge', nameOf(job.personId)],
      ['Port of Loading', job.originPort ?? ''], ['Port of Discharge', nameOf(job.portId)], ['Port Terminal', nameOf(job.terminalId)],
      ['Product', job.product ?? ''], ['Quantity', num(job.unitAmount)], ['Package', job.packageType ?? ''],
      ['Weight (KG)', num(job.grossWeight)], ['มูลค่าสินค้า', num(job.goodsValue)], ['สกุลเงิน', job.goodsCurrency ?? ''],
      ['หมายเหตุถึงลูกค้า', job.customerNote ?? ''], ['Port Release Partner', job.releasePartner ?? ''],
      ['สถานะงาน', STATUS_LABELS[job.status] ?? job.status], ['สถานะ Surrender', label(SURRENDER_STATUSES, job.surrenderStatus)],
      ['สถานะใบขน', label(CUSTOMS_STATUSES, job.customsStatus)], ['สถานะปล่อยของ', label(RELEASE_STATUSES, job.releaseStatus)],
      ['สถานะ Draft', label(DRAFT_STATUSES, job.draftStatus)], ['Draft Ref', job.draftRefNo ?? ''],
      ['ยอดค่า DO', num(job.doPayAmount)],
    ],
    rows: [
      // BL ใบเดียวคือเลข BL กับ Shipper ของงานซึ่งอยู่ข้างบนแล้ว
      ...(blRows.length > 1 ? blRows.map((b) => ({ id: b.id, label: 'BL', value: [b.blNo, b.shipperName].filter(Boolean).join(' · ') })) : []),
      ...boxes.map((c) => ({
        id: c.id, label: 'ตู้',
        value: [c.containerNo, c.containerType, c.sealNo ? `ซีล ${c.sealNo}` : '', c.weight === null ? '' : `${num(c.weight)} KG`]
          .filter(Boolean).join(' · '),
      })),
    ],
  };
}

/** สิ่งที่เปลี่ยนตั้งแต่ถ่ายภาพ before */
export const changesSince = async (jobId: string, before: JobSnapshot) => diffSnapshots(before, await jobSnapshot(jobId));
