'use client';

import { useEffect } from 'react';
import { DoRowForm, type Choice } from '@/components/DoRowForm';
import { todayBangkok } from '@/lib/haul-risk';
import { UploadForm } from '@/components/ActionForms';

/**
 * แผงกรอกข้อมูล DO คู่กับไฟล์ Invoice DO
 *
 * หน้าตาแบบแผงแก้ข้อมูล BL (Pending jobs > 1. ใส่ข้อมูล BL > แก้ไข): ฟอร์มซ้าย ไฟล์ Invoice DO ขวา
 * FAH ต้องอ่านยอดจาก Invoice DO แล้วคีย์ ETA · Port · Terminal · Partner · DEM / DET (บังคับก่อนส่ง) · Storage
 * ถ้าให้กรอกในตาราง ช่องทั้งสี่ต้องเบียดอยู่ในเซลล์เดียวจนซ้อนกันสามบรรทัด
 * และเปิดไฟล์ทีก็บังตารางอีก ย้ายมาไว้ในแผงเดียวกับไฟล์จึงอ่านไปกรอกไปได้
 * โดยช่องไม่ต้องแคบ ส่วนตารางทางขวาเหลือไว้อ่านและใช้คลิกสลับแถว
 */

export type DoPaneJob = {
  id: string;
  jobNo: string;
  blNo: string | null;
  consigneeName: string | null;
  eta: string | null;
  originPort: string | null;
  portId: string | null;
  terminalId: string | null;
  releasePartner: string | null;
  invoiceFileId: string | null;
  invoiceFileName: string | null;
  /** สายเรือที่ออกเลข BL ตัวจริงหลังเรือเข้า จึงให้แก้เลขตรงนี้ได้ */
  canEditBl?: boolean;
  /** งาน MUO — Partner ภายนอกแลก DO เอง ไม่ต้องอัปโหลด Invoice DO */
  noInvoiceDo?: boolean;
  /** Partner เริ่มต้นของงานนี้ (MUO = ชื่อเดียวกับ Notify Party) · undefined = ใช้ค่าเริ่มต้นของหน้า */
  defaultPartnerId?: string | null;
  /** Surrender เคลียร์แล้ว — ยังไม่เคลียร์ส่ง Partner ไม่ได้ */
  surrenderCleared: boolean;
  /** วันฟรี — null = N/A · Storage ตั้งต้น 3 วัน */
  demDays: number | null;
  detDays: number | null;
  storageFreeDays: number;
  demDetCombined: boolean;
  transportDate: string | null;
};

export function DoFillPane({
  job, ports, originPorts, terminals, partners, defaultPortId, defaultPartnerId, sentAt, savedAt, onClose, onSaved, nav,
}: {
  job: DoPaneJob;
  ports: Choice[];
  originPorts: Choice[];
  terminals: Choice[];
  partners: Choice[];
  defaultPortId: string | null;
  defaultPartnerId: string | null;
  sentAt: string | null;
  /** เวลาบันทึกล่าสุดของงานนี้ */
  savedAt?: string | null;
  onClose: () => void;
  /** ส่ง Partner สำเร็จ — ไม่ใส่ = ปิดแผง (กดบันทึกเฉย ๆ แผงยังเปิดอยู่) */
  onSaved?: () => void;
  /** ชุดงานที่ติ๊กกรอกต่อกัน */
  nav?: { index: number; labels: string[]; go: (k: number) => void } | null;
}) {
  // เปิดแผงแล้วบีบตารางให้หลบไปทางซ้าย ไม่ให้แผงทับจนกดสลับแถวไม่ได้
  useEffect(() => {
    document.body.classList.add('has-fill-pane');
    return () => document.body.classList.remove('has-fill-pane');
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const src = job.invoiceFileId ? `/files/${job.invoiceFileId}` : '';

  return (
    <div className="drawer-root fill-root">
      {/* ไม่มีฉากหลังทึบ เพราะตารางข้างหลังต้องกดสลับแถวได้ขณะแผงกางอยู่ */}
      <aside className="job-drawer open wide" aria-label={`กรอกข้อมูล DO งาน ${job.jobNo}`}>
        <header className="drawer-header">
          <div>
            <small>Invoice DO · งาน {job.jobNo}</small>
            <h2 className="drawer-file">{job.blNo ?? job.jobNo}</h2>
          </div>
          <div className="drawer-nav">
            {job.consigneeName ? <span className="wide">{job.consigneeName}</span> : null}
            {src ? (
              <a className="button tiny" href={src} target="_blank" rel="noreferrer" title="เปิดแท็บใหม่">⤢</a>
            ) : null}
            <button type="button" className="icon-button" onClick={onClose} title="ปิด (Esc)" aria-label="ปิด">
              ×
            </button>
          </div>
        </header>

        <div className="drawer-content">
          {/* แบบแผงแก้ข้อมูล BL: ฟอร์มซ้าย ไฟล์ขวา อ่านยอดไปกรอกไปได้โดยไม่ต้องเลื่อน */}
          <div className="bl-edit do-pane-grid">
          <div className="bl-edit-form do-pane-form">
            {nav ? (
              <nav className="bl-queue" aria-label="งานที่เลือกกรอก">
                <button type="button" className="button tiny" disabled={nav.index === 0} onClick={() => nav.go(nav.index - 1)}>◀ ก่อนหน้า</button>
                <select value={nav.index} onChange={(e) => nav.go(Number(e.target.value))} aria-label="เลือกงาน">
                  {nav.labels.map((l, k) => <option key={k} value={k}>{k + 1}/{nav.labels.length} · {l}</option>)}
                </select>
                <button type="button" className="button tiny" disabled={nav.index >= nav.labels.length - 1} onClick={() => nav.go(nav.index + 1)}>ถัดไป ▶</button>
              </nav>
            ) : null}
            <DoRowForm
              jobId={job.id}
              eta={job.eta}
              originPort={job.originPort}
              portId={job.portId ?? defaultPortId}
              terminalId={job.terminalId}
              partnerName={job.releasePartner}
              defaultPartnerId={job.defaultPartnerId === undefined ? defaultPartnerId : job.defaultPartnerId}
              ports={ports}
              originPorts={originPorts}
              terminals={terminals}
              partners={partners}
              sentAt={sentAt}
              savedAt={savedAt ?? null}
              blNo={job.blNo}
              canEditBl={job.canEditBl}
              demDays={job.demDays}
              detDays={job.detDays}
              storageFreeDays={job.storageFreeDays}
              combined={job.demDetCombined}
              transportDate={job.transportDate}
              onSaved={onSaved ?? onClose}
              today={todayBangkok()}
              surrenderCleared={job.surrenderCleared}
            />
          </div>
          <div className="bl-edit-view">
            {/* อัป / เปลี่ยน Invoice DO ได้ในแผงนี้เลย — อัปเสร็จไฟล์ขึ้นด้านล่างทันที */}
            {job.noInvoiceDo ? null : (
              <div className="do-pane-upload">
                <UploadForm jobId={job.id} category="INVOICE_DO" stayHere
                  label={src ? 'เปลี่ยนไฟล์ Invoice DO' : 'อัปโหลด Invoice DO'} />
              </div>
            )}
            {src ? (
              <object className="bl-edit-file" data={src} type="application/pdf">
                <p className="drawer-note warn">
                  เบราว์เซอร์นี้แสดงไฟล์นี้ในหน้าไม่ได้ ·{' '}
                  <a href={src} target="_blank" rel="noreferrer">เปิดในแท็บใหม่</a>
                </p>
              </object>
            ) : null}
            {src ? null : job.noInvoiceDo ? (
              <p className="drawer-note">งาน MUO ไม่ต้องใช้ Invoice DO — Partner แลก DO เอง กรอกข้อมูลแล้วส่งได้เลย</p>
            ) : (
              <p className="drawer-note warn">ยังไม่ได้อัปโหลด Invoice DO ของงานนี้</p>
            )}
          </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
