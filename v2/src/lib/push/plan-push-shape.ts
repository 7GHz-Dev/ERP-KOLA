/**
 * Web push ของหน้ากลางแพลนลากตู้ — รูปแบบที่รับจากเบราว์เซอร์ / ส่งให้ service worker · ฟังก์ชันล้วน
 * ช่องลงทะเบียนเปิดให้ทุกคนที่มีลิงก์หน้ากลาง (ไม่ต้องล็อกอิน) จึงตรวจรูปแบบเข้มก่อนเก็บ
 */
export type PushSub = { endpoint: string; p256dh: string; auth: string };

/** PushSubscription.toJSON() จากเบราว์เซอร์ → ค่าที่เก็บ · รูปแบบผิด = null */
export function cleanSubscription(sub: unknown): PushSub | null {
  if (!sub || typeof sub !== 'object') return null;
  const { endpoint, keys } = sub as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof endpoint !== 'string' || endpoint.length > 1000 || !/^https:\/\/[^\s/]+\/\S*$/.test(endpoint)) return null;
  const ok = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200;
  return keys && ok(keys.p256dh) && ok(keys.auth) ? { endpoint, p256dh: keys.p256dh, auth: keys.auth } : null;
}

/**
 * ข้อความ → payload ของ service worker (public/plan-sw.js) · url = หน้ากลาง (+ วันลากถ้าเป็นวันเดียว)
 * ack = แจ้งเตือนมีปุ่ม "รับทราบและปรับแพลน" (service worker เรียก POST /api/tr/ack ด้วย key)
 */
export function pushPayload(msg: { title: string; body: string; date: string; ack?: boolean }, boardKey: string) {
  const base = { title: msg.title, body: msg.body, url: `/tr/plan/${boardKey}${msg.date ? `#d-${msg.date}` : ''}` };
  return msg.ack ? { ...base, ack: true, key: boardKey } : base;
}
