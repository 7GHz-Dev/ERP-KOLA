import type { Metadata } from 'next';
import { CopyTable } from '@/components/CopyTable';
import { RefreshButton } from '@/components/RefreshButton';
import { todayBangkok } from '@/lib/haul-risk';
import { isBoardKey } from '@/lib/transport-request/board';
import { TR_CSS } from '@/lib/transport-request/copy-css';
import { planBoard } from '@/lib/transport-request/sent-store';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'แพลนลากตู้ KOLA — รวมรายวัน', robots: { index: false, follow: false } };

/**
 * แพลนลากตู้รวมรายวัน — ทุกอย่างที่ส่งเข้าตารางขนส่ง SHIPME (เมนู ส่ง Transport Request → SHIPME) ค่าล่าสุด แยกตามวันลากตู้
 * คนดูแพลนเปิดเมื่อได้แจ้งเตือน LINE → กดรีเฟรช → คัดลอกทั้งวันไปแทนที่แถวเดิมในชีต
 * เปิดได้โดยไม่ต้องล็อกอิน ด้วยลิงก์ลับคงที่ (boardKey) · อ่านอย่างเดียว · ?back=N = แสดงย้อนหลัง N วัน (ค่าเริ่ม 1 สูงสุด 31)
 */
const WD = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const dayLabel = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${WD[d.getUTCDay()]} ${d.getUTCDate()}/${d.getUTCMonth() + 1}/${d.getUTCFullYear()}`;
};
const hm = (iso: string, sec = false) => {
  const t = new Date(new Date(iso).getTime() + 7 * 3600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${t.getUTCDate()}/${t.getUTCMonth() + 1} ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}${sec ? `:${p(t.getUTCSeconds())}` : ''}`;
};
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

export default async function PlanBoardPage({ params, searchParams }: {
  params: Promise<{ key: string }>; searchParams: Promise<{ back?: string }>;
}) {
  const { key } = await params;
  if (!isBoardKey(String(key ?? '').toLowerCase())) {
    return <main className="trc"><style>{TR_CSS}</style><h1>ไม่พบหน้า</h1><p className="trc-sub">ลิงก์ไม่ถูกต้อง — ขอลิงก์ใหม่จาก KOLA</p></main>;
  }
  const back = Math.min(31, Math.max(0, Number((await searchParams).back) || 1));
  const today = todayBangkok();
  const days = await planBoard(addDays(today, -back)).catch(() => null);
  const now = new Date().toISOString();
  return (
    <main className="trc">
      <style>{TR_CSS}</style>
      <div className="trc-head">
        <div>
          <h1>แพลนลากตู้ KOLA — รวมรายวัน</h1>
          <p className="trc-sub">
            ค่าล่าสุดที่ส่งเข้าตารางขนส่ง SHIPME · ได้แจ้งเตือนแก้ไขแพลน → กดรีเฟรช → คัดลอกทั้งวันไปแทนที่แถวเดิมในชีต ·
            <span className="trc-legend" />แถวสีเหลือง = เปลี่ยนในการส่งครั้งล่าสุดของวันนั้น · น้ำหนักตามเอกสาร = น้ำหนักรวมของ BL ใส่ทุกตู้
          </p>
        </div>
        <RefreshButton stamp={hm(now, true)} />
      </div>
      {days === null ? <p className="trc-gone">โหลดข้อมูลไม่ได้ — กดรีเฟรชอีกครั้ง</p> : !days.length ? (
        <p className="trc-sub">ยังไม่มีแพลนตั้งแต่ {dayLabel(addDays(today, -back))}</p>
      ) : <>
        <nav className="trc-days">
          {days.map((d) => (
            <a key={d.date} href={`#d-${d.date}`} className={d.date === today ? 'today' : undefined}>
              {dayLabel(d.date)} · {d.boxes} ตู้
            </a>
          ))}
        </nav>
        {days.map((d) => (
          <section key={d.date} id={`d-${d.date}`} className="trc-day">
            <h2>
              📅 {dayLabel(d.date)}{d.date === today ? ' (วันนี้)' : ''}{' '}
              <span>{d.bls} BL · {d.boxes} ตู้ · อัปเดตล่าสุด {hm(d.lastAt)}{d.lastBy ? ` โดย ${d.lastBy}` : ''}</span>
            </h2>
            {d.gone.length ? (
              <p className="trc-gone">❌ ลบออกจากชีตของวันนี้: {d.gone.map((g) => `${g.bl} (${g.note})`).join(' · ')}</p>
            ) : null}
            {d.rows.length ? <CopyTable key={d.lastAt} rows={d.rows} label="ตารางทั้งวัน" /> : <p className="trc-sub">วันนี้ไม่มีงานแล้ว</p>}
          </section>
        ))}
      </>}
      <p className="trc-note">
        {back < 31 ? <a href={`?back=${Math.min(31, back + 7)}`}>แสดงย้อนหลังเพิ่ม 7 วัน</a> : null}
        {back > 1 ? <> · <a href="?">แสดงตั้งแต่เมื่อวาน</a></> : null}
      </p>
    </main>
  );
}
