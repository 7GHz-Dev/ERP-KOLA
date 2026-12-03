import Link from 'next/link';
import { requireUserReady } from '@/lib/auth';
import { shipmeCall, shipmeConfigured } from '@/lib/shipme-client';

export const dynamic = 'force-dynamic';

/**
 * ตารางขนส่ง ERP SHIPME — Head Officer (NAMKANG) / Senior Officer (FAH) เปิดดูได้ (ผู้ใช้กำหนด 3 ธ.ค. 69)
 * อ่านอย่างเดียว ข้อมูลมาจาก SHIPME ทุกครั้งที่เปิด (action kolaTransportTable · SHIPME_SYNC_TOKEN)
 * SHIPME ส่งเฉพาะคอลัมน์งาน — ไม่มีค่าใช้จ่าย / หมายเหตุ / เลขใบแจ้งหนี้
 * แท็บ = ไฟล์ (MAESOT FREEZONE / TRANSIT) + เดือน · ค้นหา ≥ 3 ตัวอักษร = ค้นทุกแท็บ (BL / เลขตู้ / ชิปเปอร์ / ชิปปิ้ง)
 */
type Tab = { source: string; sheet: string; bls: number; from: string; to: string; system: boolean };
type Row = {
  id: string; eta: string; transportDate: string; customer: string; vessel: string; bl: string; containerNo: string;
  quantity: number; port: string; importPort: string; shipping: string;
  docs: { do: string; eoffice: boolean; decl: boolean };
};
type Res = { tabs: Tab[]; source: string; sheet: string; q: string; truncated: boolean; rows: Row[] };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
const SOURCE_SHORT: Record<string, string> = { 'MAESOT FREEZONE': 'MSFZ', TRANSIT: 'TRANSIT' };
const short = (s: string) => SOURCE_SHORT[s] ?? s;
const dmy = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);
const tabHref = (t: Tab) => `/shipme-transport?${new URLSearchParams({ source: t.source, sheet: t.sheet })}`;

function DocChips({ docs }: { docs: Row['docs'] }) {
  const doLabel = docs.do === 'yes' ? 'DO ✓' : docs.do === 'no' ? 'DO รอ' : null;
  return (
    <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
      {doLabel && <span className={`badge ${docs.do === 'yes' ? 'approved' : 'pending'}`}>{doLabel}</span>}
      {docs.eoffice && <span className="badge approved">E-Office ✓</span>}
      {docs.decl && <span className="badge approved">ใบขน ✓</span>}
      {!doLabel && !docs.eoffice && !docs.decl && <span style={{ color: 'var(--muted)' }}>-</span>}
    </span>
  );
}

export default async function ShipmeTransportPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireUserReady(['NAMKANG', 'FAH']);
  const params = await searchParams;
  const q = one(params.q).trim().slice(0, 60);
  const head = (
    <div className="page-head">
      <h1>ตารางขนส่ง ERP SHIPME <span className="badge neutral">อ่านอย่างเดียว</span></h1>
      <p>ข้อมูลจากระบบ SHIPME ล่าสุดทุกครั้งที่เปิดหน้า · 1 แถว = 1 BL · ไม่แสดงค่าใช้จ่าย</p>
    </div>
  );
  if (!shipmeConfigured()) return <>{head}<p className="badge rejected">ยังไม่ได้ตั้งค่าการเชื่อม SHIPME</p></>;

  const res = await shipmeCall<Res>('kolaTransportTable', q.length >= 3 ? { q } : { source: one(params.source), sheet: one(params.sheet) });
  if (!res.ok) return <>{head}<p className="badge rejected">โหลดตารางไม่สำเร็จ — {res.error}</p></>;

  const searching = Boolean(res.q);
  const boxes = res.rows.reduce((n, r) => n + (r.quantity || 0), 0);
  return (
    <>
      {head}
      <form method="get" action="/shipme-transport" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <input name="q" type="search" defaultValue={q} placeholder="ค้นหา BL / เลขตู้ / ชิปเปอร์ / ชิปปิ้ง (อย่างน้อย 3 ตัว)"
          aria-label="ค้นหา" minLength={3} style={{ flex: '1 1 260px', minWidth: 0 }} />
        <button className="button" type="submit">ค้นหา</button>
        {searching && <Link className="button" href="/shipme-transport">ล้างการค้นหา</Link>}
      </form>

      {q && q.length < 3 && <p style={{ color: 'var(--amber)' }}>พิมพ์อย่างน้อย 3 ตัวอักษรเพื่อค้นหา</p>}

      {!searching && (
        <nav className="tabs" aria-label="แท็บเดือน">
          {res.tabs.map((t) => (
            <Link key={`${t.source}|${t.sheet}`} href={tabHref(t)}
              aria-current={t.source === res.source && t.sheet === res.sheet ? 'page' : undefined}>
              {short(t.source)} · {t.sheet} <small>{t.bls} BL</small>
            </Link>
          ))}
        </nav>
      )}

      <p style={{ margin: '0 0 8px', color: 'var(--muted)' }}>
        {searching ? <>ผลค้นหา “{res.q}” · </> : <>{short(res.source)} · {res.sheet} · </>}
        {res.rows.length} BL · {boxes} ตู้
        {res.truncated && ' · ผลค้นหาเยอะเกิน แสดง 300 BL แรก — พิมพ์ให้เจาะจงขึ้น'}
      </p>

      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th className="col-no">#</th>
              <th>ETA</th>
              <th>TRANSPORT</th>
              <th>ชิปเปอร์</th>
              <th>SHIPLINE</th>
              <th>เลข BL</th>
              <th>CONTAINER NO.</th>
              <th>จำนวนตู้</th>
              <th>สถานะเอกสาร</th>
              <th>ท่าส่งออก</th>
              <th>ท่านำเข้า</th>
              <th>ชิปปิ้ง</th>
            </tr>
          </thead>
          <tbody>
            {res.rows.length === 0 && (
              <tr><td colSpan={12} style={{ textAlign: 'center', color: 'var(--muted)', padding: 24 }}>ไม่มีข้อมูล</td></tr>
            )}
            {res.rows.map((r, i) => (
              <tr key={`${r.id}-${i}`}>
                <td className="col-no">{i + 1}</td>
                <td>{dmy(r.eta) || '-'}</td>
                <td>{dmy(r.transportDate) || '-'}</td>
                <td style={{ whiteSpace: 'normal', minWidth: 160 }}>{r.customer || '-'}</td>
                <td>{r.vessel || '-'}</td>
                <td><b>{r.bl || '-'}</b></td>
                <td style={{ whiteSpace: 'pre-line', fontVariantNumeric: 'tabular-nums' }}>{r.containerNo || '-'}</td>
                <td style={{ textAlign: 'center' }}>{r.quantity || '-'}</td>
                <td><DocChips docs={r.docs} /></td>
                <td>{r.port || '-'}</td>
                <td>{r.importPort || '-'}</td>
                <td>{r.shipping || '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
