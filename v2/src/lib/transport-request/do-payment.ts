import { inArray } from 'drizzle-orm';
import { db } from '@/db';
import { doCharges, jobs } from '@/db/schema';
import { jobsByBlKeys } from './jobs';
import { blCandidates } from './parse';
import { doPaymentBody } from './do-payment-body';

export async function doPaymentFor(raws: string[]) {
  const found = await jobsByBlKeys(raws.flatMap((r) => blCandidates(r)));
  const ids = [...new Set([...found.values()].map((j) => j.id))];
  const [payRows, chargeRows] = ids.length ? await Promise.all([
    db.select({ id: jobs.id, doPayAmount: jobs.doPayAmount, doClaimedAt: jobs.doClaimedAt }).from(jobs).where(inArray(jobs.id, ids)),
    db.select({ jobId: doCharges.jobId, topicName: doCharges.topicName, note: doCharges.note, amount: doCharges.amount, claimedAt: doCharges.claimedAt })
      .from(doCharges).where(inArray(doCharges.jobId, ids)),
  ]) : [[], []];
  return doPaymentBody(raws, found, new Map(payRows.map((r) => [r.id, r])), chargeRows);
}
