/*
 * service worker ของหน้ากลางแพลนลากตู้ KOLA (/tr/plan/<key>) — รับ Web push อย่างเดียว ไม่ cache อะไร
 * ลงทะเบียนด้วยขอบเขต /tr/plan/ (components/PlanPushButton.tsx) จึงไม่ยุ่งกับหน้าอื่นของ ERP
 * payload: { title, body, url } (lib/push/plan-push-shape.ts pushPayload)
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  const title = typeof data.title === 'string' && data.title ? data.title : 'แพลนลากตู้ KOLA';
  const url = typeof data.url === 'string' && data.url.startsWith('/tr/plan/') ? data.url : '';
  event.waitUntil(self.registration.showNotification(title, {
    body: typeof data.body === 'string' ? data.body : '', icon: '/icon-192.png', badge: '/icon-96.png', data: { url },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '';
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
