import { notFound } from 'next/navigation';
import { BlEditPanel } from '@/components/BlEditPanel';
import { IntakeWindow } from '@/components/IntakeWindow';
import { roleAllows } from '@/lib/auth';
import { canDeleteBl, requireBlEditorPage } from '@/lib/job-actor';
import { NAME_REQUEST_APPROVERS } from '@/lib/name-request';
import { backTo, canTrimFile, editQueue, loadBlEdit } from '@/lib/queries/bl-edit';
import { intakeFormOptions } from '@/lib/queries/intake-setup';

export const dynamic = 'force-dynamic';

/**
 * แผงแก้ข้อมูล BL คู่กับไฟล์ AN/BL
 *
 * เป็น intercepting route แบบเดียวกับแผงอื่น กดแก้ไขจากตารางได้แผงนี้ทับหน้าเดิม
 * ปิดแล้วกลับมาที่รายการตำแหน่งเดิมพร้อมแท็บและคำค้นเดิม
 */
export default async function BlEditDrawer({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  // Other cargo (MO / TO): Head Officer · งานที่รออนุมัติ B/L และงานใน Waiting list: Senior / Head Officer เปิดได้ด้วย
  const user = await requireBlEditorPage(id);
  const [data, options, queue] = await Promise.all([loadBlEdit(id), intakeFormOptions(), editQueue(id, (await searchParams).queue)]);
  if (!data) notFound();

  return (
    <IntakeWindow
      title={`แก้ข้อมูล BL · ${data.job.blNo ?? data.job.jobNo}`}
      meta={queue ? `งาน ${data.job.jobNo} · ${queue.index + 1}/${queue.ids.length}` : `งาน ${data.job.jobNo}`}
    >
      <BlEditPanel
        key={data.job.id}
        queue={queue}
        containers={data.containers}
        moreBls={data.moreBls}
        job={data.job}
        options={options}
        source={data.source}
        other={data.other}
        requestNames={!roleAllows(user.role, NAME_REQUEST_APPROVERS)}
        trimmable={canTrimFile(data, user.role)}
        deletable={data.deletable && await canDeleteBl(user, [id]) ? { waiting: data.waitingApproval, returnTo: backTo(data, user.role) } : null}
      />
    </IntakeWindow>
  );
}
