'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ApproveReject } from '@/components/ActionForms';
import type { PreviewDoc } from '@/components/BlEditPanel';
import { SheetDoc, SheetField, sheetTitle } from '@/components/BlSheet';
import { QueueNav } from '@/components/QueueNav';
import type { ReviewQueue, ReviewSheet } from '@/lib/queries/bl-review';

/**
 * แผงตรวจเอกสารก่อนอนุมัติ — ข้อมูลที่กรอกไว้อยู่ซ้าย ไฟล์ AN/BL อยู่ขวา
 *
 * NAMKANG ต้องเทียบว่าค่าที่ PAINT คีย์มาตรงกับใบจริงไหมก่อนกดอนุมัติ
 * ช่องเรียงและกว้างเท่ากับตอนใส่ข้อมูล (IntakeForm / BlEditPanel) ต่างกันแค่แก้ในหน้านี้ไม่ได้
 * ข้อมูลผิด กด "แก้ข้อมูล" แก้ให้ถูกได้เลยไม่ต้องตีกลับ — ประวัติเก็บว่าใครแก้อะไร (รายงานอนุมัติ / แก้ไข ของ Admin)
 */

const LABEL: Record<string, string> = { ARRIVAL_NOTICE: 'Arrival Notice', BL: 'Bill of Lading' };

/** ค่าที่อ่านอย่างเดียว — กรอบเท่าช่องกรอก ข้อความยาวขึ้นบรรทัดใหม่ให้อ่านครบ */
const Value = ({ children }: { children: string }) => <div className="sheet-value">{children || '-'}</div>;

export function BlReviewPanel({
  jobId, sheet, sourceType, approvalId, source, other, queue,
}: {
  jobId: string;
  /** ค่าที่จัดรูปแบบมาจากฝั่งเซิร์ฟเวอร์แล้ว */
  sheet: ReviewSheet;
  sourceType: string | null;
  approvalId: string | null;
  source?: PreviewDoc;
  other?: PreviewDoc;
  /** ตรวจหลายใบต่อกัน (ติ๊กจากหน้า Approve B/L) */
  queue?: ReviewQueue | null;
}) {
  const [shown, setShown] = useState('');
  return (
    <div className="bl-edit bl-sheet">
      <div className="bl-edit-form">
        {queue ? (
          <QueueNav labels={queue.labels} index={queue.index}
            hrefs={queue.jobIds.map((j) => `/bl-review/${j}?aq=${queue.approvalIds.join(',')}`)} />
        ) : null}
        <div className="section-title">{sheetTitle(sourceType)}</div>
        <div className="intake-fields">
          <div className="intake-grid">
            <SheetField label="JOB TYPE" size="s6"><Value>{sheet.jobType}</Value></SheetField>
            <SheetField label="PRODUCT" size="s6"><Value>{sheet.product}</Value></SheetField>

            <SheetField label="ETA" size="s3"><Value>{sheet.eta}</Value></SheetField>
            <SheetField label="SHIPLINE" size="s3"><Value>{sheet.shipline}</Value></SheetField>
            <SheetField label="VESSEL" size="s3"><Value>{sheet.vessel}</Value></SheetField>
            <SheetField label="VOYAGE" size="s3"><Value>{sheet.voyage}</Value></SheetField>

            <SheetField label="PORT OF LOADING" size="s4"><Value>{sheet.originPort}</Value></SheetField>
            <SheetField label="PORT OF DISCHARGE" size="s4"><Value>{sheet.port}</Value></SheetField>
            <SheetField label="PORT TERMINAL" size="s4"><Value>{sheet.terminal}</Value></SheetField>

            <SheetField label="SHIPPER / B/L">
              <div className="repeat-list">
                {sheet.bls.map((b, i) => (
                  <div className="repeat-row fixed" key={i}><Value>{b.shipper}</Value><Value>{b.blNo}</Value></div>
                ))}
              </div>
            </SheetField>

            <SheetField label="CONSIGNEE" size="s6"><Value>{sheet.consignee}</Value></SheetField>
            <SheetField label="NOTIFY PARTY" size="s6"><Value>{sheet.notify}</Value></SheetField>

            <SheetField label="CLIENT IN CHARGE" size="s5"><Value>{sheet.client}</Value></SheetField>
            <SheetField label="WEIGHT (KG) น้ำหนักรวม" size="s3"><Value>{sheet.weight}</Value></SheetField>
            <SheetField label="QUANTITY" size="s4">
              <div className="qty-pair"><Value>{sheet.quantity}</Value><Value>{sheet.packageType}</Value></div>
            </SheetField>

            <SheetField label="CONTAINER NO. · ขนาดตู้ · น้ำหนักต่อตู้ (KG)">
              <div className="repeat-list">
                {sheet.containers.length ? sheet.containers.map((b, i) => (
                  <div className="repeat-row container fixed" key={i}>
                    <Value>{b.containerNo}</Value><Value>{b.containerType}</Value><Value>{b.weight}</Value>
                  </div>
                )) : <Value>ยังไม่มีตู้ในงานนี้</Value>}
              </div>
            </SheetField>

            <SheetField label="DEM FREE (วัน)" size="s3"><Value>{sheet.dem}</Value></SheetField>
            <SheetField label="DET FREE (วัน)" size="s3"><Value>{sheet.det}</Value></SheetField>
            <SheetField label="BL TYPE" size="s3"><Value>{sheet.blType}</Value></SheetField>
            <SheetField label="มูลค่าสินค้า" size="s3"><Value>{sheet.goodsValue}</Value></SheetField>
            <SheetField label="หมายเหตุถึงลูกค้า"><Value>{sheet.customerNote}</Value></SheetField>
          </div>
        </div>
        <div className="notice">ตู้ {sheet.containers.length} ตู้ · BL {sheet.bls.length} ฉบับ</div>
        {approvalId ? (
          <div className="form-actions bl-edit-actions">
            <ApproveReject approvalId={approvalId} />
            <Link className="button bl-review-edit" href={`/bl-edit/${jobId}`}>✎ แก้ข้อมูล</Link>
          </div>
        ) : null}
      </div>

      <SheetDoc
        docs={([source, other].filter(Boolean) as PreviewDoc[]).map((d) => ({
          ...d, label: LABEL[d.category] ?? d.category, href: `/files/${d.id}`,
        }))}
        shown={shown}
        onShow={setShown}
      />
    </div>
  );
}
