import { findJob, keyOf, type JobLite } from './parse';

/**
 * ยอดชำระค่าแลก DO ที่ MAY ตั้งเบิกแล้ว ให้ตารางขนส่ง ERP SHIPME — สเปก: docs/SHIPME-TRANSPORT-REQUEST.md
 *
 * ค่า DO (jobs.do_pay_amount) ส่งเมื่องานตั้งเบิกแล้ว (do_claimed_at) เท่านั้น
 * หัวข้อค่าใช้จ่าย (do_charges — ล่าช้า · Demurrage · Detention · ค่าอื่นๆ …) ส่งเฉพาะหัวข้อที่ตั้งเบิกแล้ว (claimed_at)
 * ค่ามัดจำตู้ไม่ส่ง (ทั้ง do_deposit_amount และหัวข้อมัดจำ) — เป็นเงินที่ได้คืน ไม่ใช่ค่าใช้จ่ายของงาน
 * SHIPME จัดหัวข้อเข้าคอลัมน์เอง (แลก DO · DEM · Detention)
 */
export type DoPayCharge = { topic: string; note: string; amount: number; claimedAt: string };
export type DoPayItem =
  | { found: false }
  | { found: true; jobNo: string; claimedAt: string | null; doAmount: number | null; charges: DoPayCharge[] };

type JobPay = { doPayAmount: string | null; doClaimedAt: Date | null };
type ChargeRow = { jobId: string; topicName: string; note: string | null; amount: string; claimedAt: Date | null };

const DEPOSIT = /มัดจำ/;
const num = (v: string | null | undefined) => (v == null || v === '' ? null : Number(v));

/** ส่วนที่ไม่แตะฐานข้อมูล (เทสต์ได้) — คีย์ของคำตอบ = keyOf(BL ตามที่ถาม) */
export function doPaymentBody(
  raws: string[], found: Map<string, JobLite>, pay: Map<string, JobPay>, charges: ChargeRow[],
) {
  const items: Record<string, DoPayItem> = {};
  for (const raw of raws) {
    const key = keyOf(raw);
    if (!key || items[key]) continue;
    const job = findJob(raw, found);
    if (!job) { items[key] = { found: false }; continue; }
    const p = pay.get(job.id);
    const claimedAt = p?.doClaimedAt ? p.doClaimedAt.toISOString() : null;
    items[key] = {
      found: true, jobNo: job.jobNo, claimedAt,
      doAmount: claimedAt ? num(p?.doPayAmount) : null,
      charges: charges
        .filter((c) => c.jobId === job.id && c.claimedAt && !DEPOSIT.test(c.topicName))
        .map((c) => ({ topic: c.topicName, note: c.note ?? '', amount: Number(c.amount) || 0, claimedAt: c.claimedAt!.toISOString() })),
    };
  }
  return { ok: true as const, items };
}
