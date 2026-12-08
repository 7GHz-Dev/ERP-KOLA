import { appOrigin } from '@/lib/app-origin';
import { pushAfter } from '@/lib/push/plan-push';
import { shipmeConfigured } from '@/lib/shipme-client';
import { ttnConfigured } from '@/lib/ttn';
import { ttnRowsForSheetRows } from '@/lib/ttn-plan-rows';
import { ttnTestRow } from '@/lib/ttn-test-row';
import { boardKey } from './board';
import { failedMsg } from './hub-text';
import type { TrPreviewRow } from './parse';
import { deliverQueued, roundStatuses } from './round-store';
import { concerns, DEST_LABEL, rowFinder, shipmeOps, TTN_FIELDS, ttnOps, ttnRoundRow, withReason, type RoundStatus, type TtnOp } from './rounds';
import type { Change } from './sent';
import { recordChanges } from './sent-store';

/**
 * ส่งรอบการส่ง 1 รอบ: บันทึกที่ KOLA → ส่งไปรอที่ SHIPME + TTN (แจ้งเตือนเป็น Web push ของหน้ากลาง — ไม่แจ้ง LINE แล้ว 8 ธ.ค. 69)
 * รอบเกิดจากปุ่มที่หน้ากลางแพลนลากตู้เท่านั้น: Confirm (เพิ่ม · แก้ · ย้ายวัน) / Request Cancellation (ลด) — actions/plan-hub.ts
 * แพลนปลายทางยังไม่เปลี่ยน — เปลี่ยนเมื่อคนปลายทางกด "รับทราบ" · งานที่ ERP TTN ยังเป็นงานทดสอบ (KTEST- · ป้าย "ทดสอบ")
 */

/** หน้าแพลนรวมรายวันสำหรับคัดลอกลงชีต (เปิดได้ไม่ต้องล็อกอิน) — ไม่มี SESSION_SECRET = ไม่ใส่ลิงก์ */
export function boardUrl(): string {
  const s = process.env.SESSION_SECRET ?? '';
  return s.length >= 32 ? `${appOrigin()}/tr/plan/${boardKey(s)}` : '';
}

export type RoundSent = { batchId: string; status: RoundStatus | null; notes: string[] };

/**
 * รายการของ ERP TTN — ตู้ละแถวจากงาน KOLA / ชีต (แบบเดียวกับเมนูทดสอบส่งแพลน)
 * TTN ได้ทุกอย่างยกเว้นสถานะ DO / E-OFFICE · ปลายทาง = MSFZ ของงาน MSFZ เสมอ นอกนั้น "ท่าส่งออก" ของชีต (ttnRoundRow)
 */
async function buildTtnOps(changes: Change[], rowOf: (c: Change) => TrPreviewRow | undefined): Promise<{ ops: TtnOp[]; notes: string[] }> {
  if (!ttnConfigured()) return { ops: [], notes: [] };
  const want = [...new Set(changes.filter((c) => c.action !== 'remove' && concerns(c, TTN_FIELDS))
    .flatMap((c) => { const r = rowOf(c); return r ? [r] : []; }))];
  try {
    const built = await ttnRowsForSheetRows(want);
    const { ops, skipped } = ttnOps(changes, (c) => {
      const r = rowOf(c);
      return (built.byLine.get(r?.line ?? -1) ?? []).map((x) => ttnTestRow(ttnRoundRow(x, r?.destination)));
    }, true);
    return { ops, notes: skipped.length ? [`ยังไม่ส่ง ERP TTN ${skipped.length} BL (ยังไม่มีเลขตู้): ${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? ' …' : ''}`] : [] };
  } catch (e) {
    return { ops: [], notes: [`สร้างรายการของ ERP TTN ไม่ได้ — รอบนี้ไม่ได้ส่ง TTN (${e instanceof Error ? e.message : String(e)})`] };
  }
}

/**
 * merged = แถวล่าสุดของทุก BL ในรอบนี้ (จับคู่งาน KOLA แล้ว · line ไม่ซ้ำ) · บันทึกไม่ได้ = throw (ยังไม่มีอะไรถูกส่ง)
 *   StaleStatusError = แถวไม่อยู่ในสถานะที่ปุ่มต้องการแล้ว (มีคนกดไปก่อน) — ทั้งรอบถูกย้อน
 * opts.reason = เหตุผลขอยกเลิก (เก็บที่แถว + ติดไปกับรายการ "ลด" ของทั้งสองปลายทาง)
 * ส่งไม่ถึงปลายทางไม่ throw — รอบถูกบันทึกแล้ว ระบบส่งใหม่ให้เอง (hub-sync.ts) + แจ้ง Web push ว่าส่งไม่ถึง
 */
export async function sendRound(changes: Change[], merged: TrPreviewRow[], by: string, opts: { reason?: string } = {}): Promise<RoundSent> {
  if (!changes.length) return { batchId: '', status: null, notes: [] };
  const rowOf = rowFinder(merged);
  const ttn = await buildTtnOps(changes, rowOf);
  const batchId = await recordChanges(changes, merged, by, {
    shipme: shipmeConfigured() ? withReason(shipmeOps(changes, rowOf), opts.reason) : [], ttn: withReason(ttn.ops, opts.reason),
  }, { reason: opts.reason });
  await deliverQueued().catch(() => undefined);
  const status = (await roundStatuses([batchId]).catch(() => new Map<string, RoundStatus>())).get(batchId) ?? null;
  const notes = [...ttn.notes];
  for (const d of ['shipme', 'ttn'] as const) {
    if (status?.[d].state !== 'failed') continue;
    notes.push(`ส่งไม่ถึง ${DEST_LABEL[d]} (${status[d].detail}) — บันทึกรอบไว้แล้ว ระบบส่งใหม่ให้เองเมื่อเปิดหน้ากลาง`);
    pushAfter(failedMsg(d));
  }
  return { batchId, status, notes };
}
