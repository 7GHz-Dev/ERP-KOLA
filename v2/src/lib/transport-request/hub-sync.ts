import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { planHubState } from '@/db/schema';
import { pushAfter } from '@/lib/push/plan-push';
import { settleCancels } from './hub-store';
import { ackMsg } from './hub-text';
import { deliverQueued, refreshAcks } from './round-store';
import { pullCarries, reportCarries } from './shipme-carry-store';

/**
 * ตามรอบการส่งของหน้ากลางแพลนลากตู้ให้ทันปลายทาง — เรียกเมื่อเปิดหน้ากลาง / ดูประวัติที่เมนู / ปลายทางสะกิดหลังกดรับทราบ (/api/tr/poke)
 *   0) ดึงตู้ตกค้างที่ ERP SHIPME กด → เกิดรอบของ TTN + แจ้ง KOLA · ปิดท้ายด้วยการรายงานกลับว่าใครรับทราบแล้ว (shipme-carry-store.ts)
 *   1) ส่งรอบที่ยังไม่ถึงปลายทางอีกครั้ง (queued / failed)
 *   2) ถามปลายทางว่ารอบไหนรับทราบแล้ว → แจ้ง Web push 1 ครั้งต่อรอบต่อปลายทาง (refreshAcks คืนเฉพาะที่เพิ่งเปลี่ยน)
 *   3) BL ที่ขอยกเลิกและปลายทางยืนยันครบ → ลบออกจากหน้ากลาง (ผู้ใช้กำหนด 8 ธ.ค. 69: หายจากรายการของวันนั้น)
 * minSeconds = เว้นระยะขั้นต่ำระหว่างการตาม (plan_hub_state แถวเดียว · update มีเงื่อนไข = คำขอพร้อมกันผ่านได้คำขอเดียว)
 *   ช่องสะกิดเปิดสาธารณะจึงต้องมี ไม่งั้นยิงรัว ๆ = เรียก SHIPME / TTN รัว ๆ · ไม่ใส่ = ตามทันที (ปุ่มของคนที่ล็อกอิน)
 * ไม่ throw — ตามไม่ได้ครั้งนี้ ครั้งหน้าตามใหม่
 */
export async function syncRounds(opts: { minSeconds?: number } = {}): Promise<void> {
  try {
    const gap = Math.max(0, Math.round(Number(opts.minSeconds) || 0));
    if (gap) {
      const hit = await db.update(planHubState).set({ syncedAt: sql`now()` })
        .where(and(eq(planHubState.id, 1), sql`${planHubState.syncedAt} < now() - make_interval(secs => ${gap})`))
        .returning({ id: planHubState.id });
      if (!hit.length) return;
    }
    await pullCarries().catch(() => 0);
    await deliverQueued().catch(() => undefined);
    const acked = await refreshAcks().catch(() => []);
    await settleCancels().catch(() => []);
    for (const a of acked) pushAfter(ackMsg(a));
    await reportCarries().catch(() => undefined);
  } catch (e) {
    console.error('[plan-hub-sync]', e instanceof Error ? e.message : e);
  }
}
