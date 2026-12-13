/*
 * service worker ของหน้ากลางแพลนลากตู้ KOLA (/tr/plan/<key>) — รับ Web push อย่างเดียว ไม่ cache อะไร
 * ลงทะเบียนด้วยขอบเขต /tr/plan/ (components/PlanPushButton.tsx) จึงไม่ยุ่งกับหน้าอื่นของ ERP
 * payload: { title, body, url, ack?, key? } (lib/push/plan-push-shape.ts pushPayload)
 * ack = มีรอบรอปลายทางรับทราบ → ปุ่ม "รับทราบและปรับแพลน" บนการแจ้งเตือน (ผู้ใช้กำหนด 13 ธ.ค. 69)
 *   กดแล้วเรียก POST /api/tr/ack ปรับแพลนทั้ง SHIPME และ TTN ทันที แล้วแจ้งผลเป็นการแจ้งเตือนอีกอัน
 *   ชื่อผู้กดอ่านจาก Cache Storage (lib/push/plan-name.ts ตั้งไว้ตอนเปิดการแจ้งเตือน) · iPhone ไม่มีปุ่มบนการแจ้งเตือน: กดแล้วไปกดที่หน้ากลาง
 */
const ICON = { icon: '/icon-192.png', badge: '/icon-96.png' };
const NAME_URL = '/tr/plan/__ack-name';

async function ackName() {
  try {
    const hit = await caches.match(NAME_URL);
    return hit ? (await hit.text()).trim() : '';
  } catch { return ''; }
}
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  const title = typeof data.title === 'string' && data.title ? data.title : 'แพลนลากตู้ KOLA';
  const url = typeof data.url === 'string' && data.url.startsWith('/tr/plan/') ? data.url : '';
  const key = data.ack === true && typeof data.key === 'string' && /^[0-9a-f]{24}$/.test(data.key) ? data.key : '';
  event.waitUntil(self.registration.showNotification(title, {
    body: typeof data.body === 'string' ? data.body : '', ...ICON, data: { url, key },
    ...(key ? { actions: [{ action: 'ack', title: '✅ รับทราบและปรับแพลน' }], requireInteraction: true } : {}),
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '';
  const key = (event.notification.data && event.notification.data.key) || '';
  if (event.action === 'ack' && key) {
    event.waitUntil((async () => {
      let text = '';
      try {
        const res = await fetch('/api/tr/ack', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, by: await ackName() }),
        });
        const out = await res.json().catch(() => null);
        text = (out && typeof out.text === 'string' && out.text) || (res.ok ? 'รับทราบแล้ว' : 'รับทราบไม่สำเร็จ — เปิดหน้ากลางแล้วกดใหม่');
      } catch {
        text = 'รับทราบไม่สำเร็จ (เชื่อมต่อไม่ได้) — เปิดหน้ากลางแล้วกดใหม่';
      }
      await self.registration.showNotification('แพลนลากตู้ KOLA — ผลการรับทราบ', { body: text, ...ICON, data: { url }, tag: 'plan-ack' });
    })());
    return;
  }
  if (!url) return;
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = tabs.find((c) => new URL(c.url).pathname.startsWith('/tr/plan/'));
    if (open) {
      await open.focus();
      if ('navigate' in open) await open.navigate(url).catch(() => undefined);
      return;
    }
    await self.clients.openWindow(url);
  })());
});
