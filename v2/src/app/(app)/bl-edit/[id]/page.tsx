import { notFound } from 'next/navigation';
import Link from 'next/link';
import { BlEditPanel } from '@/components/BlEditPanel';
import { roleAllows } from '@/lib/auth';
import { canDeleteBl, requireBlEditorPage } from '@/lib/job-actor';
import { NAME_REQUEST_APPROVERS } from '@/lib/name-request';
import { backTo, canTrimFile, editQueue, loadBlEdit } from '@/lib/queries/bl-edit';
import { intakeFormOptions } from '@/lib/queries/intake-setup';

export const dynamic = 'force-dynamic';

/** หน้าเต็มของแผงแก้ข้อมูล BL — ใช้ตอนเปิด URL ตรง ๆ หรือกดรีเฟรช */
export default async function BlEditPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  // Other cargo (MO / TO): Head Officer · งานที่รออนุมัติ B/L และงานใน Waiting list: Senior / Head Officer เปิดได้ด้วย
  const user = await requireBlEditorPage(id);
  const [data, options, queue] = await Promise.all([loadBlEdit(id), intakeFormOptions(), editQueue(id, (await searchParams).queue)]);
  if (!data) notFound();

  return (
    <>
      <div className="page-head">
        <h1>แก้ข้อมูล BL · {data.job.jobNo}</h1>
        <p>
          BL {data.job.blNo ?? '-'} ·{' '}
          {roleAllows(user.role, ['PAINT'])
            ? <Link className="cell-link" href="/pending">กลับไปหน้างานคงค้าง</Link>
            : <Link className="cell-link" href={data.waitingApproval ? '/nam/approve' : '/waiting-list'}>กลับไปหน้ารายการ</Link>}
        </p>
      </div>
      <BlEditPanel key={data.job.id} queue={queue} containers={data.containers} moreBls={data.moreBls} job={data.job} options={options} source={data.source} other={data.other}
        requestNames={!roleAllows(user.role, NAME_REQUEST_APPROVERS)}
        trimmable={canTrimFile(data, user.role)}
        deletable={data.deletable && await canDeleteBl(user, [id]) ? { waiting: data.waitingApproval, returnTo: backTo(data, user.role) } : null} />
    </>
  );
}
