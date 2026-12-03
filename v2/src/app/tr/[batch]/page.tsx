import type { Metadata } from 'next';
import { CopyTable } from '@/components/CopyTable';
import { copyRows } from '@/lib/transport-request/copy-table';
import { dm } from '@/lib/transport-request/sent';
import { batchCopy, COPY_LINK_DAYS } from '@/lib/transport-request/sent-store';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'ตารางลากตู้ KOLA → SHIPME', robots: { index: false, follow: false } };

/**
 * ตารางคัดลอกลงชีตของ SHIPME — 1 หน้าต่อการกด "ส่งให้ SHIPME" 1 ครั้ง (ลิงก์อยู่ท้ายข้อความ LINE แจ้งเตือนแพลนลากตู้)
 * เปิดได้โดยไม่ต้องล็อกอิน (คนในกลุ่ม LINE ไม่มีบัญชี KOLA) — ลิงก์สุ่มเดาไม่ได้ · อ่านอย่างเดียว · หมดอายุ COPY_LINK_DAYS วัน
 * ค่าในตาราง = ค่าล่าสุดที่ส่งไป SHIPME (แก้ภายหลังจะเห็นค่าใหม่)
 */
function stamp(iso: string) {
  const t = new Date(new Date(iso).getTime() + 7 * 3600_000);
  return `${t.getUTCDate()}/${t.getUTCMonth() + 1}/${t.getUTCFullYear()} ${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`;
}

const CSS = `
body{background:#f4f6fb;color:#1c2333;margin:0}
.trc{max-width:1100px;margin:0 auto;padding:20px 16px 48px;font-size:14px}
.trc h1{font-size:20px;margin:0 0 4px}
.trc-sub{color:#5b6478;margin:0 0 16px}
.trc-block{background:#fff;border:1px solid #dfe3ec;border-radius:10px;padding:14px;margin:0 0 16px}
.trc-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px}
.trc-bar h2{font-size:16px;margin:0 auto 0 0}
.trc-bar h2 span{font-weight:400;color:#5b6478;font-size:13px}
.trc-btn{border:1px solid #c7cddb;background:#fff;border-radius:8px;padding:8px 12px;font:inherit;cursor:pointer}
.trc-btn.primary{background:#2f3d6b;border-color:#2f3d6b;color:#fff;font-weight:600}
.trc-done{background:#e7f6ec;color:#1e6b3a;border-radius:8px;padding:8px 10px;margin:0 0 10px}
.trc-scroll{overflow-x:auto}
.trc-table{border-collapse:collapse;width:100%;min-width:720px}
.trc-table th{background:#2f3d6b;color:#fff;font-weight:600;padding:8px;border:1px solid #2f3d6b;white-space:nowrap}
.trc-table td{border:1px solid #dfe3ec;padding:6px 8px;text-align:center;white-space:nowrap}
.trc-table td.num{text-align:right}
.trc-note{color:#5b6478;font-size:13px}
.trc-list{margin:6px 0 0;padding-left:20px}
`;

export default async function TransportCopyPage({ params }: { params: Promise<{ batch: string }> }) {
  const { batch } = await params;
  const data = await batchCopy(String(batch ?? '').toUpperCase()).catch(() => null);
  if (!data || data.expired) {
    return <main className="trc"><style>{CSS}</style>
      <h1>ไม่พบตาราง</h1>
      <p className="trc-sub">{data?.expired ? `ลิงก์นี้หมดอายุแล้ว (เปิดได้ ${COPY_LINK_DAYS} วันหลังส่ง)` : 'ลิงก์ไม่ถูกต้อง'} — ขอลิงก์ใหม่จาก KOLA</p>
    </main>;
  }
  const dates = [...new Set([...data.added, ...data.updated].map((s) => s.transportDate))].sort();
  const added = copyRows(data.added, data.weights);
  const updated = copyRows(data.updated, data.weights);
  const moved = data.updated.filter((s) => s.fromDate);
  return (
    <main className="trc">
      <style>{CSS}</style>
      <h1>ตารางลากตู้ KOLA → SHIPME</h1>
      <p className="trc-sub">
        {dates.length ? `วันลากตู้ ${dates.map(dm).join(', ')} · ` : ''}ส่งโดย {data.by} · {stamp(data.at)} ·
        น้ำหนักตามเอกสาร = น้ำหนักรวมของ BL ใส่ทุกตู้ · น้ำหนักจริงเว้นว่างไว้กรอกเอง
      </p>
      {added.length ? <CopyTable rows={added} label="🟢 งานใหม่" /> : null}
      {updated.length ? <>
        <CopyTable rows={updated} label="✏️ แก้ไข / เลื่อนวันลาก (แก้แถวเดิมในชีต)" />
        {moved.length ? <p className="trc-note">เลื่อนวันลาก: {moved.map((s) => `${s.bl} ${dm(s.fromDate)} → ${dm(s.transportDate)}`).join(' · ')}</p> : null}
      </> : null}
      {data.removed.length ? <section className="trc-block">
        <h2 style={{ fontSize: 16, margin: 0 }}>❌ ยกเลิก (ลบออกจากชีต) {data.removed.length} BL</h2>
        <ul className="trc-list">{data.removed.map((r) => <li key={r.bl}>{r.bl} (เดิมลาก {dm(r.transportDate)})</li>)}</ul>
      </section> : null}
      {!added.length && !updated.length && !data.removed.length ? <p className="trc-sub">ชุดนี้ไม่มีรายการ</p> : null}
    </main>
  );
}
