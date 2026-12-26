import Link from 'next/link';
import { DecideName } from '@/components/DecideName';
import { DocPane } from '@/components/DocPane';
import { requireUserReady } from '@/lib/auth';
import { formatDateTime } from '@/lib/format';
import { NAME_REQUEST_APPROVERS } from '@/lib/name-request';
import { listNameRequests } from '@/lib/queries/name-request';

export const dynamic = 'force-dynamic';

const coded = (r: { code: string | null; name: string }) => [r.code, r.name].filter(Boolean).join(' · ');

/** ข้อมูลของใบงานที่ไม่ต้องแสดงในคำขอ (ทีมขอ) — ดูจากเอกสารที่แนบด้านขวาได้อยู่แล้ว */
const HIDDEN = new Set(['B/L No.', 'Vessel / Voyage', 'ETA', 'Shipper', 'Consignee', 'Notify Party']);

/**
 * คำขอเพิ่ม Shipper / Consignee / Notify Party / Client in charge — Senior หรือ Head Officer คนใดคนหนึ่งอนุมัติ
 *
 * รายการอยู่ซ้าย เอกสารของคำขอที่เลือกอยู่ขวา · ตัดสินแล้วคำขอถัดไปขึ้นมาเอง
 */
export default async function NameRequestsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireUserReady(NAME_REQUEST_APPROVERS);
  const [query, rows] = await Promise.all([searchParams, listNameRequests()]);
  const current = rows.find((r) => r.id === query.id) ?? rows[0];
  const at = Math.max(0, current?.sources.findIndex((s) => (s.jobId ?? 'new') === query.job) ?? 0);
  const source = current?.sources[at];

  return (
    <>
      <div className="page-head">
        <h1>Approve Shipper / Consignee / Notify / Client</h1>
        <p>ชื่อใหม่ที่ Import Officer ขอเพิ่ม · ระหว่างรอ ใบงานที่ใช้ชื่อเหล่านี้ยังบันทึกไม่ได้ · สะกดไม่ตรงเอกสาร แก้ชื่อแล้วอนุมัติได้เลย</p>
      </div>
      {!current ? <div className="notice">ไม่มีคำขอที่รออนุมัติ</div> : (
        <div className="bl-edit name-review">
          {/* key: เปลี่ยนคำขอแล้วเริ่มดูจากบนสุด ไม่ค้างตำแหน่งที่เลื่อนไว้ */}
          <div key={current.id} className="bl-edit-form">
            <p className="meta">{rows.length} รายการรออนุมัติ</p>
            {/* ใบที่กำลังตรวจอยู่บนสุดเสมอ ปุ่มอนุมัติไม่ต้องเลื่อนหา */}
            {[current, ...rows.filter((r) => r !== current)].map((r) => (r.id !== current.id ? (
              <Link key={r.id} className="name-card" href={`/name-requests?id=${r.id}`} scroll={false}>
                <small><span className="name-kind">{r.label}</span>{r.sources[0]?.label}</small>
                <b>{r.name}</b>
                <small>
                  Client in charge: {r.sources[0]?.client || 'ไม่ได้ระบุ'}
                  {r.similar.length ? <span className="badge rejected">⚠ อาจซ้ำ</span> : null}
                </small>
              </Link>
            ) : (
              <section key={r.id} className="name-card open" aria-current="true">
                <span className="name-kind">{r.label}</span>
                <b className="name-asked">{r.name}</b>
                <small>ขอโดย {r.request.byName} · {formatDateTime(r.request.at)}</small>

                {r.similar.length ? (
                  <div className="name-match" role="alert">
                    <p>⚠ อาจซ้ำกับ {r.label} ที่มีอยู่ — ตรวจก่อนอนุมัติ</p>
                    <ul>{r.similar.map((s) => <li key={s.id}>{coded(s)}{s.isActive ? '' : ' (รออนุมัติ)'}</li>)}</ul>
                  </div>
                ) : <div className="name-clear">✓ ไม่พบชื่อที่ซ้ำหรือใกล้เคียง</div>}

                {r.sources.length > 1 ? (
                  <div className="chip-row">
                    {r.sources.map((s, i) => (
                      <Link key={s.jobId ?? 'new'} scroll={false} className={`button tiny${i === at ? ' primary' : ''}`}
                        href={`/name-requests?id=${r.id}&job=${s.jobId ?? 'new'}`}>{s.label}</Link>
                    ))}
                  </div>
                ) : null}
                <dl className="review-kv">
                  {r.type === 'people' ? null : (
                    <div className="review-row client"><dt>Client in charge</dt><dd>{source?.client || 'ไม่ได้ระบุ'}</dd></div>
                  )}
                  {source?.rows.filter(([k]) => !HIDDEN.has(k)).map(([k, v]) => <div key={k} className="review-row"><dt>{k}</dt><dd>{v}</dd></div>)}
                </dl>
                <DecideName id={r.id} asked={r.name} label={r.label} similar={r.similar.map(coded)} />
              </section>
            )))}
          </div>
          <DocPane key={`${current.id}/${at}`} docs={source?.docs ?? []} title="เอกสารแนบ" empty="คำขอนี้ไม่มีเอกสารแนบ" />
        </div>
      )}
    </>
  );
}
