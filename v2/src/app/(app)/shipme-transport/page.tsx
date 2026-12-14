import Link from 'next/link';
import { requireUserReady } from '@/lib/auth';
import { shipmeCall, shipmeConfigured } from '@/lib/shipme-client';

export const dynamic = 'force-dynamic';

/**
 * ตารางขนส่ง ERP SHIPME — Head Officer (NAMKANG) / Senior Officer (FAH) เปิดดูได้ (ผู้ใช้กำหนด 3 ธ.ค. 69)
 * อ่านอย่างเดียว ข้อมูลมาจาก SHIPME ทุกครั้งที่เปิด (action kolaTransportTable · SHIPME_SYNC_TOKEN)
 * แสดงเหมือนมุมมอง "บัญชี" ของ SHIPME (ผู้ใช้กำหนด 3 ธ.ค. 69) — คอลัมน์ / ลำดับ / สีหัวคอลัมน์ตามหน้าตารางขนส่งของ SHIPME
 * ค่าใช้จ่ายทุกคอลัมน์ · หมายเหตุแสดงเฉพาะ * · เลขที่ใบแจ้งหนี้ · ปิดบัญชีแล้ว · แถวรวมท้ายตาราง
 * แท็บ = ไฟล์ (MAESOT FREEZONE / TRANSIT) + เดือน · ค้นหา ≥ 3 ตัวอักษร = ค้นทุกแท็บ (BL / เลขตู้ / ชิปเปอร์ / ชิปปิ้ง)
 */
type Tab = { source: string; sheet: string; bls: number; from: string; to: string; system: boolean };
type Row = {
  id: string; eta: string; transportDate: string; customer: string; vessel: string; bl: string; containerNo: string;
  quantity: number; port: string; importPort: string; shipping: string;
  /** แลก DO + ค่าใช้จ่ายของฝ่ายบัญชี (SHIPME ACCOUNT_COST_COLUMNS) */
  costs?: Record<string, number>; note?: string; invoiceNo?: string; settled?: boolean;
  docs: { do: string; eoffice: boolean; decl: boolean };
};

/** คอลัมน์มุมมอง "บัญชี" ของตารางขนส่ง SHIPME (public/transport-table.js VIEWS.account) · g = สีหัวคอลัมน์ · red = ตัวเลขแดง · hr = หัวแดง */
const B = '#a4c2f4', Y = '#ffd966', P = '#ffc7ce', O = '#ff9900';
type Col = { k: string; h: string; g: string; t?: 'date' | 'money' | 'qty' | 'wrap' | 'stack' | 'bool'; red?: boolean; hr?: boolean };
const COLS: Col[] = [
  { k: 'transportDate', h: 'TRANSPORT', t: 'date', g: B }, { k: 'customer', h: 'ชิปเปอร์', t: 'wrap', g: B }, { k: 'vessel', h: 'SHIPLINE', g: B },
  { k: 'bl', h: 'เลข BL', g: B }, { k: 'containerNo', h: 'CONTAINER NO.', t: 'stack', g: B }, { k: 'quantity', h: 'จำนวนตู้', t: 'qty', g: Y },
  { k: 'doFee', h: 'แลก DO', t: 'money', g: Y, red: true }, { k: 'dem', h: 'DEM', t: 'money', g: Y, hr: true },
  { k: 'extraMovement', h: 'EXTRA MOVEMENT', t: 'money', g: Y, hr: true, red: true }, { k: 'storage', h: 'STORAGE', t: 'money', g: Y, hr: true },
  { k: 'relocation', h: 'RELOCATION', t: 'money', g: Y, hr: true },
  { k: 'liftOn', h: 'LIFT ON', t: 'money', g: Y }, { k: 'liftOff', h: 'LIFT OFF', t: 'money', g: Y }, { k: 'orderForm', h: 'ORDER FORM', t: 'money', g: Y },
  { k: 'overtime', h: 'ค่าล่วงเวลา', t: 'money', g: P }, { k: 'sealFee', h: 'ค่าตะกั่ว', t: 'money', g: P }, { k: 'prb', h: 'พรบ.', t: 'money', g: P },
  { k: 'prbService', h: 'ค่าบริการ พรบ.', t: 'money', g: O }, { k: 'inspectorFee', h: 'ค่านายตรวจ', t: 'money', g: O },
  { k: 'er', h: 'ค่าแลก ER', t: 'money', g: O }, { k: 'knock', h: 'น็อคตู้', t: 'money', g: O }, { k: 'tire', h: 'ยางเกิน', t: 'money', g: O },
  { k: 'falseDecl', h: 'สำแดงเท็จ', t: 'money', g: O }, { k: 'detention', h: 'ค่า Detention', t: 'money', g: B },
  { k: 'repairFee', h: 'ค่าซ่อมตู้', t: 'money', g: B }, { k: 'otherFee', h: 'คชจ. อื่นๆ', t: 'money', g: B },
  { k: 'note', h: 'หมายเหตุ', g: B }, { k: 'port', h: 'ท่าส่งออก', g: B }, { k: 'importPort', h: 'ท่านำเข้า', g: B }, { k: 'shipping', h: 'ชิปปิ้ง', g: B },
  { k: 'invoiceNo', h: 'เลขที่ใบแจ้งหนี้', g: B }, { k: 'settled', h: 'ปิดบัญชีแล้ว', t: 'bool', g: B },
];
const money = (n: number) => (n > 0 ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
const valueOf = (r: Row, c: Col): unknown => (c.t === 'money' ? Number(r.costs?.[c.k]) || 0 : (r as unknown as Record<string, unknown>)[c.k]);
type Res = { tabs: Tab[]; source: string; sheet: string; q: string; truncated: boolean; rows: Row[] };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
const SOURCE_SHORT: Record<string, string> = { 'MAESOT FREEZONE': 'MSFZ', TRANSIT: 'TRANSIT' };
const short = (s: string) => SOURCE_SHORT[s] ?? s;
const dmy = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);
const tabHref = (t: Tab) => `/shipme-transport?${new URLSearchParams({ source: t.source, sheet: t.sheet })}`;

export default async function ShipmeTransportPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireUserReady(['NAMKANG', 'FAH']);
  const params = await searchParams;
  const q = one(params.q).trim().slice(0, 60);
  const head = (
    <div className="page-head">
      <h1>ตารางขนส่ง ERP SHIPME <span className="badge neutral">อ่านอย่างเดียว</span></h1>
      <p>ข้อมูลจากระบบ SHIPME ล่าสุดทุกครั้งที่เปิดหน้า · 1 แถว = 1 BL · แสดงเหมือนมุมมองบัญชีของ SHIPME (ค่าใช้จ่ายทุกคอลัมน์)</p>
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
              {COLS.map((c) => (
                <th key={c.k} style={{ background: c.g, color: c.hr ? '#c00000' : '#1d2935', whiteSpace: 'nowrap' }}>{c.h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {res.rows.length === 0 && (
              <tr><td colSpan={COLS.length + 1} style={{ textAlign: 'center', color: 'var(--muted)', padding: 24 }}>ไม่มีข้อมูล</td></tr>
            )}
            {res.rows.map((r, i) => (
              <tr key={`${r.id}-${i}`}>
                <td className="col-no">{i + 1}</td>
                {COLS.map((c) => {
                  const v = valueOf(r, c);
                  if (c.t === 'money') return <td key={c.k} style={{ textAlign: 'right', color: c.red ? '#c00000' : undefined, fontVariantNumeric: 'tabular-nums' }}>{money(Number(v))}</td>;
                  if (c.t === 'qty') return <td key={c.k} style={{ textAlign: 'center' }}>{Number(v) || ''}</td>;
                  if (c.t === 'date') return <td key={c.k}>{dmy(String(v ?? ''))}</td>;
                  if (c.t === 'bool') return <td key={c.k} style={{ textAlign: 'center' }}>{v ? '✓' : ''}</td>;
                  if (c.t === 'stack') return <td key={c.k} style={{ whiteSpace: 'pre-line', fontVariantNumeric: 'tabular-nums' }}>{String(v ?? '')}</td>;
                  if (c.k === 'bl') return <td key={c.k}><b>{String(v ?? '')}</b></td>;
                  return <td key={c.k} style={c.t === 'wrap' ? { whiteSpace: 'normal', minWidth: 160 } : undefined}>{String(v ?? '')}</td>;
                })}
              </tr>
            ))}
          </tbody>
          {res.rows.length > 0 && (
            <tfoot>
              <tr>
                <td className="col-no" />
                {COLS.map((c, k) => {
                  if (k === 0) return <td key={c.k}><b>รวม</b></td>;
                  if (c.t === 'qty') return <td key={c.k} style={{ textAlign: 'center' }}><b>{boxes}</b></td>;
                  if (c.t !== 'money') return <td key={c.k} />;
                  const sum = res.rows.reduce((n, r) => n + (Number(r.costs?.[c.k]) || 0), 0);
                  return <td key={c.k} style={{ textAlign: 'right', color: c.red ? '#c00000' : undefined, fontVariantNumeric: 'tabular-nums' }}><b>{money(sum)}</b></td>;
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </>
  );
}
