import Link from 'next/link';
import { requireUserReady } from '@/lib/auth';
import type { Change, NameHistory } from '@/lib/approval-report';
import { formatDateTime } from '@/lib/format';
import { NAME_REQUEST_LABELS } from '@/lib/name-request';
import { jobReport, nameReport, REPORT_PAGE, type JobReportRow, type ReportFilter } from '@/lib/queries/approval-report';

export const dynamic = 'force-dynamic';

const BASE = '/approval-report';
const TABS = [
  { key: 'jobs', label: 'งาน B/L ที่ส่งอนุมัติ' },
  { key: 'names', label: 'Shipper / Consignee / Notify / Client' },
];
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : '');

/**
 * รายงานอนุมัติ / แก้ไข — ADMIN เท่านั้น · ใครสร้าง ใครแก้อะไร ใครอนุมัติ
 *
 * อ่านจากบันทึกการทำงานที่ระบบเก็บอยู่แล้ว อ่านอย่างเดียว ลบหรือแก้จากหน้านี้ไม่ได้
 */
export default async function ApprovalReportPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireUserReady(['ADMIN']);
  const query = await searchParams;
  const tab = query.tab === 'names' ? 'names' : 'jobs';
  const filter: ReportFilter = {
    q: typeof query.q === 'string' ? query.q.trim().slice(0, 100) : '',
    from: day(query.from), to: day(query.to), edited: query.edited === '1',
    page: Math.min(Math.max(1, Math.floor(Number(query.page)) || 1), 100_000),
  };
  const href = (next: Record<string, string>) => {
    const params = new URLSearchParams();
    const all: Record<string, string> = { tab, q: filter.q, from: filter.from, to: filter.to, edited: filter.edited ? '1' : '', ...next };
    for (const [k, v] of Object.entries(all)) if (v) params.set(k, v);
    return `${BASE}?${params}`;
  };
  const report = tab === 'names' ? { names: await nameReport(filter) } : { jobs: await jobReport(filter) };
  const total = (report.names ?? report.jobs)!.total;
  const pages = Math.max(1, Math.ceil(total / REPORT_PAGE));

  return (
    <>
      <div className="page-head">
        <h1>รายงานอนุมัติ / แก้ไข <span className="badge neutral">อ่านอย่างเดียว</span></h1>
        <p>ใครสร้าง ใครแก้อะไร และใครอนุมัติ · การแก้ก่อนเริ่มใช้รายงานนี้ บอกได้ว่าใครแก้เมื่อไหร่ แต่ไม่ได้เก็บว่าแก้อะไร</p>
      </div>
      <nav className="tabs" aria-label="ชนิดรายงาน">
        {TABS.map((t) => (
          <Link key={t.key} href={href({ tab: t.key })} aria-current={t.key === tab ? 'page' : undefined}>{t.label}</Link>
        ))}
      </nav>
      <form key={`${tab}/${filter.q}/${filter.from}/${filter.to}/${filter.edited}`} method="get" action={BASE} className="search-form report-filter">
        <input type="hidden" name="tab" value={tab} />
        <input name="q" defaultValue={filter.q} aria-label="ค้นหา"
          placeholder={tab === 'names' ? 'ค้นหาชื่อ หรือคนที่ขอ / แก้ / อนุมัติ' : 'ค้นหา B/L · Job No. หรือคนที่สร้าง / แก้ / อนุมัติ'} />
        <label>{tab === 'names' ? 'วันที่ขอ' : 'วันที่ส่งอนุมัติ'} <input type="date" name="from" defaultValue={filter.from} /></label>
        <label>ถึง <input type="date" name="to" defaultValue={filter.to} /></label>
        <label><input type="checkbox" name="edited" value="1" defaultChecked={filter.edited} /> เฉพาะที่มีการแก้ไข</label>
        <button className="button" type="submit">ค้นหา</button>
        {filter.q || filter.from || filter.to || filter.edited ? <Link className="button" href={`${BASE}?tab=${tab}`}>ล้าง</Link> : null}
      </form>

      <div className="table-wrap">
        {report.names ? <NamesTable rows={report.names.rows} /> : <JobsTable rows={report.jobs!.rows} />}
      </div>
      <div className="chip-row">
        {filter.page > 1 ? <Link className="button tiny" href={href({ page: String(filter.page - 1) })}>หน้าก่อนหน้า</Link> : null}
        <span className="meta">{total} รายการ · หน้า {filter.page} / {pages}</span>
        {filter.page < pages ? <Link className="button tiny" href={href({ page: String(filter.page + 1) })}>หน้าถัดไป</Link> : null}
      </div>
    </>
  );
}

const Who = ({ name, at }: { name: string; at: string }) => <><b>{name}</b><small>{at ? formatDateTime(at) : ''}</small></>;

const RESULT: Record<string, [label: string, tone: string]> = {
  PENDING: ['รออนุมัติ', 'pending'], APPROVED: ['อนุมัติ', 'approved'], REJECTED: ['ไม่อนุมัติ', 'rejected'],
  DIRECT: ['เพิ่มเอง ไม่ต้องอนุมัติ', 'neutral'], EDITED: ['แก้ชื่อที่มีอยู่แล้ว', 'neutral'],
};
const Result = ({ status }: { status: string }) => {
  const [label, tone] = RESULT[status] ?? [status, 'neutral'];
  return <span className={`badge ${tone}`}>{label}</span>;
};

function Changes({ list }: { list: Change[] | null }) {
  if (!list) return <small>ไม่ได้เก็บรายละเอียด</small>;
  return (
    <ul className="report-changes">
      {list.map(([label, before, after], i) => (
        <li key={i}>{label}: <s>{before || 'ว่าง'}</s> → <b>{after || (before && (label === 'ตู้' || label === 'BL') ? 'ลบออก' : 'ว่าง')}</b></li>
      ))}
    </ul>
  );
}

function JobsTable({ rows }: { rows: JobReportRow[] }) {
  return (
    <table className="data report-table">
      <thead><tr><th>B/L No.</th><th>ผู้สร้าง</th><th>การแก้ไข</th><th>ส่งอนุมัติ / ผล</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <td><Link className="cell-link" href={`/job/${r.id}`} scroll={false}>{r.blNo || r.jobNo}</Link>{r.blNo ? <small>{r.jobNo}</small> : null}</td>
            <td><Who name={r.createdBy} at={r.createdAt} /></td>
            <td className="col-wrap">
              {r.edits.length ? r.edits.map((e) => (
                <div key={e.id} className="report-event">
                  <Who name={e.by} at={e.at} />
                  {e.waiting ? <span className="badge pending">แก้ระหว่างรออนุมัติ</span> : null}
                  <Changes list={e.changes} />
                </div>
              )) : <small>ไม่มีการแก้ไข</small>}
            </td>
            <td className="col-wrap">
              {r.rounds.map((a) => (
                <div key={a.id} className="report-event">
                  <small>ส่งโดย {a.by} · {formatDateTime(a.at)}</small>
                  <span><Result status={a.status} /></span>
                  {a.decidedAt ? <Who name={a.decidedBy} at={a.decidedAt} /> : null}
                  {a.reason ? <small>เหตุผล: {a.reason}</small> : null}
                </div>
              ))}
            </td>
          </tr>
        ))}
        {rows.length ? null : <tr><td colSpan={4}>ไม่พบรายการ</td></tr>}
      </tbody>
    </table>
  );
}

function NamesTable({ rows }: { rows: NameHistory[] }) {
  return (
    <table className="data report-table">
      <thead><tr><th>ชื่อ</th><th>ผู้ขอ / ผู้สร้าง</th><th>การแก้ไข</th><th>ผล</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td className="col-wrap"><small>{NAME_REQUEST_LABELS[r.type] ?? r.type}</small><b>{r.name}</b></td>
            <td>{r.result === 'EDITED' ? <small>สร้างก่อนมีบันทึก</small> : <Who name={r.createdBy} at={r.createdAt} />}</td>
            <td className="col-wrap">
              {r.edits.length ? r.edits.map((e, i) => (
                <div key={i} className="report-event"><Who name={e.by} at={e.at} /><Changes list={[['ชื่อ', e.before, e.after]]} /></div>
              )) : <small>ไม่มีการแก้ไข</small>}
            </td>
            <td className="col-wrap">
              <div className="report-event">
                <span><Result status={r.result} /></span>
                {r.decidedAt ? <Who name={r.decidedBy} at={r.decidedAt} /> : null}
                {r.reason ? <small>เหตุผล: {r.reason}</small> : null}
              </div>
            </td>
          </tr>
        ))}
        {rows.length ? null : <tr><td colSpan={4}>ไม่พบรายการ</td></tr>}
      </tbody>
    </table>
  );
}
