import { after } from 'next/server';
import { eq, sql } from 'drizzle-orm';
import webpush from 'web-push';
import { db } from '@/db';
import { planPushSubscriptions } from '@/db/schema';
import { boardKey } from '@/lib/transport-request/board';
import type { PushMsg } from '@/lib/transport-request/hub-text';
import { cleanSubscription, pushPayload } from './plan-push-shape';

/**
 * Web push ของหน้ากลางแพลนลากตู้ (/tr/plan/<key>) — แทนข้อความ LINE กลุ่มแพลนลากตู้ (ผู้ใช้กำหนด 8 ธ.ค. 69)
 * ใครเปิดหน้ากลางก็กด "เปิดการแจ้งเตือน" ได้ (ไม่ต้องล็อกอิน) ทุกเครื่องได้ทุกการอัปเดต — ไม่เลือกส่งตามระบบ / ตำแหน่ง
 *   VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY   npx web-push generate-vapid-keys
 *   VAPID_SUBJECT                          mailto:<อีเมลผู้ดูแล>
 * ตั้งไม่ครบ = ไม่ส่ง (ปุ่มไม่ขึ้น) · ที่นี่ไม่ throw: แจ้งเตือนล้มต้องไม่ทำให้ Confirm / ขอยกเลิกล้ม
 */
export function pushConfigured(): boolean {
  return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT);
}

/** กันคนมีลิงก์ลงทะเบียนรัว ๆ จนตารางบวม — ทีม 3 ระบบรวมกันไม่ถึงหลักร้อยเครื่อง */
const MAX_SUBSCRIPTIONS = 500;

/** เก็บเครื่องที่เปิดรับ (ลงซ้ำ = อัปเดตคีย์) · false = รูปแบบผิด / เต็ม */
export async function saveSubscription(sub: unknown, ua: string): Promise<boolean> {
  const s = cleanSubscription(sub);
  if (!s) return false;
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(planPushSubscriptions);
  const [known] = await db.select({ e: planPushSubscriptions.endpoint }).from(planPushSubscriptions)
    .where(eq(planPushSubscriptions.endpoint, s.endpoint)).limit(1);
  if (!known && n >= MAX_SUBSCRIPTIONS) return false;
  const values = { p256dh: s.p256dh, auth: s.auth, ua: ua.slice(0, 300) };
  await db.insert(planPushSubscriptions).values({ endpoint: s.endpoint, ...values })
    .onConflictDoUpdate({ target: planPushSubscriptions.endpoint, set: values });
  return true;
}

export async function removeSubscription(endpoint: string): Promise<void> {
  if (typeof endpoint !== 'string' || !endpoint) return;
  await db.delete(planPushSubscriptions).where(eq(planPushSubscriptions.endpoint, endpoint.slice(0, 1000)));
}

/** ส่งถึงทุกเครื่องที่เปิดรับ · เครื่องที่ยกเลิกการรับแล้ว (404 / 410) ลบออก · ไม่ throw */
export async function sendPlanPush(msg: PushMsg): Promise<{ sent: number; dropped: number }> {
  const out = { sent: 0, dropped: 0 };
  if (!pushConfigured()) return out;
  try {
    const subs = await db.select().from(planPushSubscriptions);
    if (!subs.length) return out;
    const payload = JSON.stringify(pushPayload(msg, boardKey()));
    const vapidDetails = {
      subject: process.env.VAPID_SUBJECT!, publicKey: process.env.VAPID_PUBLIC_KEY!, privateKey: process.env.VAPID_PRIVATE_KEY!,
    };
    await Promise.allSettled(subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload,
          { vapidDetails, TTL: 3600, timeout: 8000 });
        out.sent += 1;
      } catch (e) {
        const code = (e as { statusCode?: number })?.statusCode;
        if (code === 404 || code === 410) {
          await db.delete(planPushSubscriptions).where(eq(planPushSubscriptions.endpoint, s.endpoint)).catch(() => undefined);
          out.dropped += 1;
        }
      }
    }));
  } catch (e) {
    console.error('[plan-push]', e instanceof Error ? e.message : e);
  }
  return out;
}

/** ส่งหลังตอบหน้าเว็บ (ไม่ทำให้ปุ่มช้า) · นอก request (สคริปต์) = ส่งเลย · msg null = ไม่มีอะไรให้แจ้ง */
export function pushAfter(msg: PushMsg | null): void {
  if (!msg || !pushConfigured()) return;
  const run = async () => { await sendPlanPush(msg); };
  try { after(run); } catch { void run(); }
}
