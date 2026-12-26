import Link from 'next/link';
import { DecideNameRequest } from '@/components/ActionForms';
import { requireUserReady } from '@/lib/auth';
import { formatDateTime } from '@/lib/format';
import { NAME_REQUEST_APPROVERS } from '@/lib/name-request';
import { listNameRequests } from '@/lib/queries/name-request';

export const dynamic = 'force-dynamic';

/** คำขอเพิ่ม Shipper / Consignee / Notify Party จาก Import Officer — Senior หรือ Head Officer คนใดคนหนึ่งอนุมัติ */
export default async function NameRequestsPage() {
  await requireUserReady(NAME_REQUEST_APPROVERS);
  const rows = await listNameRequests();
  return (
    <>
      <div className="page-head">
        <h1>Approve Shipper / Consignee / Notify</h1>
        <p>ชื่อใหม่ที่ Import Officer ขอเพิ่ม · งานที่ใช้ชื่อเหล่านี้จะส่งอนุมัติ B/L ได้หลังชื่อผ่านแล้ว</p>
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr><th className="col-no">No.</th><th>ประเภท</th><th>ชื่อที่ขอเพิ่ม</th><th>ผู้ขอ</th><th>เวลาที่ขอ</th><th>งานที่ใช้ชื่อนี้ (กดดูเอกสาร)</th><th className="col-actions">จัดการ</th></tr>
          </thead>
          <tbody>
            {rows.length === 0 ? <tr><td className="empty" colSpan={7}>ไม่มีคำขอที่รออนุมัติ</td></tr> : rows.map((r, i) => (
              <tr key={r.id}>
                <td className="col-no">{i + 1}</td>
                <td>{r.label}</td>
                <td><b>{r.name}</b></td>
                <td>{r.request.byName}</td>
                <td>{formatDateTime(r.request.at)}</td>
                <td className="col-wrap">
                  {r.jobs.length
                    ? r.jobs.map((j) => <Link key={j.id} className="button tiny" href={`/job/${j.id}`}>{j.label}</Link>)
                    : 'ยังไม่มีงานที่บันทึก'}
                </td>
                <td className="col-actions"><DecideNameRequest id={r.id} name={r.name} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="meta">{rows.length} รายการ</p>
    </>
  );
}
