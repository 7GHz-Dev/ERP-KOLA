'use client';

import Link from 'next/link';
import { ApproveReject } from '@/components/ActionForms';
import { DocPane } from '@/components/DocPane';
import type { PreviewDoc } from '@/components/BlEditPanel';
import { QueueNav } from '@/components/QueueNav';
import type { ReviewQueue } from '@/lib/queries/bl-review';

/**
 * แผงตรวจเอกสารก่อนอนุมัติ — ข้อมูลที่กรอกไว้อยู่ซ้าย ไฟล์ AN/BL อยู่ขวา
 *
 * NAMKANG ต้องเทียบว่าค่าที่ PAINT คีย์มาตรงกับใบจริงไหมก่อนกดอนุมัติ
 * เดิมต้องเปิดไฟล์คนละหน้าแล้วสลับไปมา จำเลขข้ามหน้าพลาดง่าย
 * ข้อมูลผิด กด "แก้ข้อมูล" แก้ให้ถูกได้เลยไม่ต้องตีกลับ — ประวัติเก็บว่าใครแก้อะไร (รายงานอนุมัติ / แก้ไข ของ Admin)
 */

const LABEL: Record<string, string> = { ARRIVAL_NOTICE: 'Arrival Notice', BL: 'Bill of Lading' };

export function BlReviewPanel({
  jobId, rows, approvalId, source, other, queue,
}: {
  jobId: string;
  /** คู่ป้าย-ค่า ที่เรนเดอร์มาจากฝั่งเซิร์ฟเวอร์แล้ว */
  rows: Array<[string, string]>;
  approvalId: string | null;
  source?: PreviewDoc;
  other?: PreviewDoc;
  /** ตรวจหลายใบต่อกัน (ติ๊กจากหน้า Approve B/L) */
  queue?: ReviewQueue | null;
}) {
  return (
    <div className="bl-edit">
      <div className="bl-edit-form">
        {queue ? (
          <QueueNav labels={queue.labels} index={queue.index}
            hrefs={queue.jobIds.map((j) => `/bl-review/${j}?aq=${queue.approvalIds.join(',')}`)} />
        ) : null}
        <p className="edit-bl-group">ข้อมูลที่กรอกไว้</p>
        <dl className="review-kv">
          {rows.map(([k, v]) => (
            <div key={k} className="review-row">
              <dt>{k}</dt>
              <dd>{v || '-'}</dd>
            </div>
          ))}
        </dl>
        {approvalId ? (
          <div className="bl-edit-actions">
            <Link className="button tiny bl-review-edit" href={`/bl-edit/${jobId}`}>✎ แก้ข้อมูล</Link>
            <ApproveReject approvalId={approvalId} />
          </div>
        ) : null}
      </div>

      <DocPane
        docs={([source, other].filter(Boolean) as PreviewDoc[]).map((d) => ({
          id: d.id, label: LABEL[d.category] ?? d.category, fileName: d.fileName, mimeType: d.mimeType, href: `/files/${d.id}`,
        }))}
        title="เอกสารต้นทาง"
        empty="ไม่มีไฟล์ AN หรือ BL ของงานนี้"
      />
    </div>
  );
}
