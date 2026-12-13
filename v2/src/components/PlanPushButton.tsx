'use client';

import { useEffect, useState } from 'react';
import { askAckName } from '@/lib/push/plan-name';

/**
 * เปิด / ปิดการแจ้งเตือน Web push ของหน้ากลางแพลนลากตู้ — ใครมีลิงก์หน้ากลางก็เปิดได้ ไม่ต้องล็อกอิน (ผู้ใช้กำหนด 8 ธ.ค. 69)
 * ทุกเครื่องที่เปิดได้ทุกการอัปเดต (ส่งเข้าหน้ากลาง · Confirm · ขอยกเลิก · ปลายทางรับทราบ) · service worker: public/plan-sw.js (ขอบเขต /tr/plan/)
 * iPhone / iPad รับได้เฉพาะเมื่อ "เพิ่มไปยังหน้าจอโฮม" แล้วเปิดจากไอคอน (ข้อจำกัดของ iOS)
 * vapidPublicKey '' = เซิร์ฟเวอร์ยังไม่ได้ตั้งค่า → ไม่แสดงอะไร
 */
type State = 'checking' | 'off' | 'on' | 'denied' | 'ios' | 'unsupported';
const SW = '/plan-sw.js';
const SCOPE = '/tr/plan/';

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let n = 0; n < raw.length; n++) out[n] = raw.charCodeAt(n);
  return out;
}

export function PlanPushButton({ boardKey, vapidPublicKey }: { boardKey: string; vapidPublicKey: string }) {
  const [state, setState] = useState<State>('checking');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!vapidPublicKey) return;
    (async () => {
      const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
      if (!supported) {
        const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
        setState(ios && !standalone ? 'ios' : 'unsupported');
        return;
      }
      if (Notification.permission === 'denied') { setState('denied'); return; }
      const reg = await navigator.serviceWorker.getRegistration(SCOPE).catch(() => undefined);
      const sub = await reg?.pushManager.getSubscription().catch(() => null);
      setState(sub && Notification.permission === 'granted' ? 'on' : 'off');
    })();
  }, [vapidPublicKey]);

  if (!vapidPublicKey || state === 'checking') return null;
  if (state === 'ios') {
    return <span className="hub-push-note">📱 iPhone / iPad: กดแชร์ → &quot;เพิ่มไปยังหน้าจอโฮม&quot; แล้วเปิดจากไอคอน จึงเปิดการแจ้งเตือนได้</span>;
  }
  if (state === 'unsupported') return <span className="hub-push-note">เบราว์เซอร์นี้รับการแจ้งเตือนไม่ได้</span>;
  if (state === 'denied') {
    return <span className="hub-push-note">🔕 การแจ้งเตือนถูกปิดไว้ — เปิดสิทธิ์ &quot;การแจ้งเตือน&quot; ของเว็บนี้ในการตั้งค่าเบราว์เซอร์ แล้วรีเฟรช</span>;
  }

  async function turnOn() {
    // ชื่อสำหรับปุ่ม "รับทราบและปรับแพลน" บนการแจ้งเตือน (ถามครั้งเดียว · ยกเลิก = ไม่เปิด)
    if (await askAckName() === null) return;
    setBusy(true); setNote('');
    try {
      await navigator.serviceWorker.register(SW, { scope: SCOPE });
      const reg = await navigator.serviceWorker.ready;
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') { setState(permission === 'denied' ? 'denied' : 'off'); return; }
      const sub = await reg.pushManager.getSubscription()
        ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(vapidPublicKey) });
      const res = await fetch('/api/tr/push', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: boardKey, subscription: sub.toJSON() }),
      });
      if (!res.ok) {
        await sub.unsubscribe().catch(() => undefined);
        setNote('ลงทะเบียนไม่สำเร็จ — ลองใหม่อีกครั้ง');
        return;
      }
      setState('on');
      setNote('เปิดแล้ว — เครื่องนี้จะได้แจ้งเตือนทุกการอัปเดตของแพลน · แจ้งเตือนที่รอรับทราบมีปุ่ม "รับทราบและปรับแพลน"');
    } catch {
      setNote('เปิดการแจ้งเตือนไม่สำเร็จ — ลองใหม่ หรือใช้ Chrome / Edge / Safari รุ่นใหม่');
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true); setNote('');
    try {
      const reg = await navigator.serviceWorker.getRegistration(SCOPE);
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await fetch('/api/tr/push', {
          method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: boardKey, endpoint: sub.endpoint }),
        }).catch(() => undefined);
        await sub.unsubscribe().catch(() => undefined);
      }
      setState('off');
      setNote('ปิดการแจ้งเตือนของเครื่องนี้แล้ว');
    } catch {
      setNote('ปิดไม่สำเร็จ — ลองใหม่อีกครั้ง');
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="hub-push">
      {state === 'on'
        ? <button type="button" className="trc-btn" disabled={busy} onClick={() => void turnOff()}>🔕 ปิดการแจ้งเตือน</button>
        : <button type="button" className="trc-btn" disabled={busy} onClick={() => void turnOn()}>🔔 เปิดการแจ้งเตือน</button>}
      {note ? <span className="hub-push-note" role="status">{note}</span> : null}
    </span>
  );
}
