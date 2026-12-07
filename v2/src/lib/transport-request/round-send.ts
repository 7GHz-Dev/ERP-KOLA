import { appOrigin } from '@/lib/app-origin';
import { transportLineTarget } from '@/lib/line-accounts';
import { pushToLine } from '@/lib/line-notify';
import { shipmeConfigured } from '@/lib/shipme-client';
import { ttnConfigured } from '@/lib/ttn';
import { ttnRowsForSheetRows } from '@/lib/ttn-plan-rows';
import { ttnTestRow } from '@/lib/ttn-test-row';
import { boardKey } from './board';
import type { TrPreviewRow } from './parse';
import { deliverQueued, roundStatuses } from './round-store';
import { concerns, DEST_LABEL, rowFinder, shipmeOps, TTN_FIELDS, ttnOps, type RoundStatus, type TtnOp } from './rounds';
import { changeLineText, type Change } from './sent';
import { markLine, recordChanges } from './sent-store';

/**
 * ส่งรอบการส่ง 1 รอบ: บันทึกที่ KOLA → ส่งไปรอที่ SHIPME + TTN → แจ้งกลุ่ม LINE "แจ้งเตือนแพลนลากตู้"
 * ใช้ทั้งปุ่มส่งที่หน้า Transport Request (actions/transport-request.ts) และการตามงาน KOLA ที่แก้ตู้หลังส่ง (sync.ts)
 * แพลนปลายทางยังไม่เปลี่ยน — เปลี่ยนเมื่อคนปลายทางกด "รับทราบ" · งานที่ ERP TTN ยังเป็นงานทดสอบ (KTEST- · ป้าย "ทดสอบ")
 */

/** หน้าแพลนรวมรายวันสำหรับคัดลอกลงชีต (เปิดได้ไม่ต้องล็อกอิน) — ไม่มี SESSION_SECRET = ไม่ใส่ลิงก์ */
export function boardUrl(): string {
  const s = process.env.SESSION_SECRET ?? '';
  return s.length >= 32 ? `${appOrigin()}/tr/plan/${boardKey(s)}` : '';
}

export type RoundSent = { batchId: string; status: RoundStatus | null; notes: string[]; line: 'ok' | 'failed' | 'skipped' };

/** รายการของ ERP TTN — ตู้ละแถวจากงาน KOLA / ชีต (แบบเดียวกับเมนูทดสอบส่งแพลน) */
async function buildTtnOps(changes: Change[], rowOf: (c: Change) => TrPreviewRow | undefined): Promise<{ ops: TtnOp[]; notes: string[] }> {
  if (!ttnConfigured()) return { ops: [], notes: [] };
  const want = [...new Set(changes.filter((c) => c.action !== 'remove' && concerns(c, TTN_FIELDS))
    .flatMap((c) => { const r = rowOf(c); return r ? [r] : []; }))];
  try {
    const built = await ttnRowsForSheetRows(want);
    const { ops, skipped } = ttnOps(changes, (c) => (built.byLine.get(rowOf(c)?.line ?? -1) ?? []).map(ttnTestRow), true);
    return { ops, notes: skipped.length ? [`ยังไม่ส่ง ERP TTN ${skipped.length} BL (ยังไม่มีเลขตู้): ${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? ' …' : ''}`] : [] };
  } catch (e) {
    return { ops: [], notes: [`สร้างรายการของ ERP TTN ไม่ได้ — รอบนี้ไม่ได้ส่ง TTN (${e instanceof Error ? e.message : String(e)})`] };
  }
}

/**
 * merged = แถวล่าสุดของทุก BL ในรอบนี้ (จับคู่งาน KOLA แล้ว · line ไม่ซ้ำ) · บันทึกไม่ได้ = throw (ยังไม่มีอะไรถูกส่ง)
 * ส่งไม่ถึงปลายทาง / แจ้ง LINE ไม่ได้ ไม่ throw — รอบถูกบันทึกแล้ว ส่งใหม่ได้
 */
export async function sendRound(changes: Change[], merged: TrPreviewRow[], by: string): Promise<RoundSent> {
  if (!changes.length) return { batchId: '', status: null, notes: [], line: 'skipped' };
  const rowOf = rowFinder(merged);
  const ttn = await buildTtnOps(changes, rowOf);
  const batchId = await recordChanges(changes, merged, by, {
    shipme: shipmeConfigured() ? shipmeOps(changes, rowOf) : [], ttn: ttn.ops,
  });
  await deliverQueued().catch(() => undefined);
  const status = (await roundStatuses([batchId]).catch(() => new Map<string, RoundStatus>())).get(batchId) ?? null;
  const notes = [...ttn.notes];
  for (const d of ['shipme', 'ttn'] as const) {
    if (status?.[d].state === 'failed') notes.push(`ส่งไม่ถึง ${DEST_LABEL[d]} (${status[d].detail}) — บันทึกรอบไว้แล้ว กด "ส่งใหม่ / ตรวจสถานะ" ในประวัติ`);
  }

  let line: RoundSent['line'] = 'skipped';
  const waiting = (['shipme', 'ttn'] as const).filter((d) => status?.[d].state === 'pending').map((d) => DEST_LABEL[d]);
  const text = changeLineText(changes, { at: new Date(), by, link: `${appOrigin()}/tr/${batchId}`, board: boardUrl(), waiting });
  if (text) {
    try {
      const target = await transportLineTarget();
      if (target) line = (await pushToLine(text, target)).ok ? 'ok' : 'failed';
    } catch { line = 'failed'; }
    await markLine(batchId, line === 'skipped' ? null : line === 'ok').catch(() => undefined);
  }
  return { batchId, status, notes, line };
}
