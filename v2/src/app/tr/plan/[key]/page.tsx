import type { Metadata } from 'next';
import { after } from 'next/server';
import { PlanAckBar } from '@/components/PlanAckBar';
import { PlanHub } from '@/components/PlanHub';
import { PlanPushButton } from '@/components/PlanPushButton';
import { RefreshButton } from '@/components/RefreshButton';
import { currentUser, roleAllows } from '@/lib/auth';
import { todayBangkok } from '@/lib/haul-risk';
import { pushConfigured } from '@/lib/push/plan-push';
import { isBoardKey, settledWithin } from '@/lib/transport-request/board';
import { HUB_CSS, TR_CSS } from '@/lib/transport-request/copy-css';
import { openRoundCounts } from '@/lib/transport-request/hub-ack';
import { hubBoard } from '@/lib/transport-request/hub-store';
import { syncRounds } from '@/lib/transport-request/hub-sync';

export const dynamic = 'force-dynamic';
/** ปุ่ม "รับทราบและปรับแพลน" (server action ของหน้านี้) รอ SHIPME ปรับหลายรอบได้ */
export const maxDuration = 60;

/**
 * หน้ากลางแพลนลากตู้ KOLA — ERP KOLA / ERP SHIPME / ERP TTN ดูร่วมกัน (สเปก: docs/superpowers/specs/2026-12-08-plan-hub-design.md ที่ root)
 * รายการมาจากเมนู ส่ง Transport Request → SHIPME (เข้าเป็น Waiting) · KOLA กด Confirm ชุดที่พร้อมจริงที่หน้านี้ แพลนจึงไปที่ SHIPME + TTN
 * เปิดดูได้โดยไม่ต้องล็อกอิน ด้วยลิงก์ลับคงที่ (boardKey) · ปุ่ม Confirm / ลบ / ขอยกเลิก เฉพาะ Head Officer ของ KOLA ที่ล็อกอิน
 * ?back=N = แสดงย้อนหลัง N วัน (ค่าเริ่ม 1 สูงสุด 31)
 */
export async function generateMetadata({ params }: { params: Promise<{ key: string }> }): Promise<Metadata> {
  const key = String((await params).key ?? '').toLowerCase();
  return {
    title: 'แพลนลากตู้ KOLA', robots: { index: false, follow: false },
    // ไอคอนรถบรรทุกของหน้านี้ (แท็บเบราว์เซอร์ + หน้าจอโฮม) — แยกจากไอคอนหลักของ ERP KOLA
    icons: {
      icon: [
        { url: '/truck-32.png', sizes: '32x32', type: 'image/png' },
        { url: '/truck-192.png', sizes: '192x192', type: 'image/png' },
      ],
      apple: '/truck-apple-180.png',
    },
    // manifest ต่อ key — iPhone / iPad ต้อง "เพิ่มไปยังหน้าจอโฮม" จึงรับ Web push ได้
    ...(isBoardKey(key) ? { manifest: `/tr/plan/${key}/manifest.webmanifest`, appleWebApp: { capable: true, title: 'แพลน KOLA' } } : {}),
  };
}

const hms = (iso: string) => {
  const t = new Date(new Date(iso).getTime() + 7 * 3600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${t.getUTCDate()}/${t.getUTCMonth() + 1} ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}`;
};
/** หน้ากลางรอการตามรอบการส่งได้นานสุดเท่านี้ก่อนแสดงผล */
const SYNC_WAIT_MS = 4000;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

export default async function PlanHubPage({ params, searchParams }: {
  params: Promise<{ key: string }>; searchParams: Promise<{ back?: string }>;
}) {
  const key = String((await params).key ?? '').toLowerCase();
  if (!isBoardKey(key)) {
    return <main className="trc"><style>{TR_CSS}</style><h1>ไม่พบหน้า</h1><p className="trc-sub">ลิงก์ไม่ถูกต้อง — ขอลิงก์ใหม่จาก KOLA</p></main>;
  }
  const back = Math.min(31, Math.max(0, Number((await searchParams).back) || 1));
  const today = todayBangkok();
  // ตามรอบการส่งก่อนแสดง: ส่งรอบที่ค้าง · ถามปลายทางว่ารับทราบหรือยัง · BL ที่ยกเลิกครบหายจากรายการ (เว้นระยะ 10 วินาที — หน้านี้เปิดสาธารณะ)
  // รอไม่เกิน SYNC_WAIT_MS: ปลายทางค้าง (ไม่ตอบ ~20 วินาที) หน้ากลางต้องยังเปิดได้ — งานที่เหลือทำต่อหลังตอบหน้า ผลขึ้นตอนรีเฟรชครั้งถัดไป
  const sync = syncRounds({ minSeconds: 10 });
  after(() => sync);
  await settledWithin(sync, SYNC_WAIT_MS);
  const days = await hubBoard(addDays(today, -back)).catch(() => null);
  const user = await currentUser().catch(() => null);
  const openRounds = await openRoundCounts().catch(() => ({ shipme: 0, ttn: 0 }));
  const canAct = Boolean(user && roleAllows(user.role, ['NAMKANG']));
  return (
    <main className="trc hub">
      <style>{TR_CSS + HUB_CSS}</style>
      <div className="trc-head">
        <div>
          <h1>แพลนลากตู้ KOLA</h1>
          <p className="trc-sub">
            หน้ากลางดูร่วมกัน KOLA · SHIPME · TTN — <b>Waiting</b> = เตรียมล่วงหน้า ยังไม่ส่งแพลน · <b>Confirmed</b> = ส่งแพลนไป SHIPME + TTN แล้ว ·
            <b> Request Cancellation</b> = ขอยกเลิก รอทั้งสองระบบยืนยัน · <span className="hub-legend" />แถวสีเหลือง = Waiting · <span className="hub-legend cancel" />แถวสีแดง = Request Cancellation ·
            รายตู้: น้ำหนัก = น้ำหนักรวมตามเอกสารเฉลี่ยตามจำนวนตู้{canAct && user ? ` · เข้าสู่ระบบเป็น ${user.displayName}` : ''}
          </p>
        </div>
        <div className="hub-head-tools">
          <PlanPushButton boardKey={key} vapidPublicKey={pushConfigured() ? process.env.VAPID_PUBLIC_KEY ?? '' : ''} />
          <RefreshButton stamp={hms(new Date().toISOString())} />
        </div>
      </div>
      <PlanAckBar boardKey={key} open={openRounds} />
      {days === null ? <p className="trc-gone">โหลดข้อมูลไม่ได้ — กดรีเฟรชอีกครั้ง</p>
        : <PlanHub boardKey={key} days={days} today={today} canAct={canAct} loginHref={`/login?next=${encodeURIComponent(`/tr/plan/${key}`)}`} />}
      <p className="trc-note">
        {back < 31 ? <a href={`?back=${Math.min(31, back + 7)}`}>แสดงย้อนหลังเพิ่ม 7 วัน</a> : null}
        {back > 1 ? <> · <a href="?">แสดงตั้งแต่เมื่อวาน</a></> : null}
      </p>
    </main>
  );
}
