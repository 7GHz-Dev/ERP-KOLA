'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import { IntakeForm, type IntakeDefaults, type IntakeOptions } from '@/components/IntakeForm';
import { emptyQueue, intakeQueue, type QueueEvent, type QueueItem, type QueueState } from '@/lib/intake-queue';
import type { ParseTemplate } from '@/lib/parse-template';

/**
 * รับงานจากไฟล์ PDF — เลือกได้หลายไฟล์ หนึ่งไฟล์เป็นหนึ่งงาน ตรวจและบันทึกทีละใบ
 *
 * เดิมแยกเป็นสองแท็บ "ทีละใบ" กับ "หลายใบพร้อมกัน" ซึ่งแบบหลังแก้ได้แค่ไม่กี่ช่องในตาราง
 * ดูเอกสารคู่กับฟอร์มไม่ได้และตัดหน้าไม่ได้ ตรงนี้รวมกัน — เลือกไฟล์รวดเดียว
 * แล้วทุกใบได้ฟอร์มเต็มพร้อมแผงดูเอกสารเหมือนทีละใบ
 *
 * ไฟล์ยังอยู่ในเบราว์เซอร์ ไม่ถูกส่งขึ้นเซิร์ฟเวอร์จนกว่าจะกดบันทึกใบนั้น
 */
export function IntakeQueue({
  sourceType, options, defaults, action, templates = [], onLeft,
}: {
  sourceType: 'AN' | 'BL';
  options: IntakeOptions;
  defaults: IntakeDefaults;
  templates?: ParseTemplate[];
  action: (formData: FormData) => Promise<string | { error: string } | undefined>;
  /** จำนวนใบที่ยังไม่บันทึก — หน้าต่าง popup ใช้ถามก่อนปิด */
  onLeft?: (left: number) => void;
}) {
  const [queue, send] = useReducer(
    intakeQueue as (state: QueueState<File>, event: QueueEvent<File>) => QueueState<File>,
    emptyQueue,
  );
  const [saved, setSaved] = useState('');
  const [skipped, setSkipped] = useState('');
  const topRef = useRef<HTMLDivElement>(null);
  const deepLane = useRef<Promise<void>>(Promise.resolve());

  const { items, activeId } = queue;
  // บันทึกเสร็จทีหลังได้ — ต้องรู้ว่าตอนนั้นยังเปิดใบเดิมอยู่ไหม ไม่ใช่ตอนที่กดบันทึก
  const activeNow = useRef(activeId);
  useEffect(() => { activeNow.current = activeId; }, [activeId]);
  const savedCount = items.filter((i) => i.jobNo).length;
  const left = items.length - savedCount;
  const current = items.find((i) => i.id === activeId);

  // ไฟล์อยู่ในเบราว์เซอร์อย่างเดียว ปิดหรือรีเฟรชแล้วหายทั้งคิว
  useEffect(() => {
    onLeft?.(left);
    if (!left) return undefined;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [left, onLeft]);

  function pick(list: FileList | null) {
    const files = [...(list ?? [])];
    const pdfs = files.filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
    const others = files.filter((f) => !pdfs.includes(f)).map((f) => f.name);
    setSkipped(others.length ? `ข้ามไฟล์ที่ไม่ใช่ PDF: ${others.join(', ')}` : '');
    setSaved('');
    if (pdfs.length) send({ type: 'add', files: pdfs });
  }

  function remove(item: QueueItem<File>) {
    if (!window.confirm(`เอาไฟล์ ${item.file.name} ออก?\nข้อมูลที่กรอกไว้ของใบนี้จะหายไป`)) return;
    setSaved('');
    send({ type: 'remove', id: item.id });
  }

  function skip() {
    setSaved('');
    send({ type: 'skip' });
    topRef.current?.scrollIntoView({ block: 'start' });
  }

  const fileInput = (
    <input
      type="file"
      accept="application/pdf,.pdf"
      multiple
      onChange={(e) => {
        pick(e.target.files);
        // ล้างช่อง ไม่งั้นเลือกไฟล์เดิมซ้ำหลังเอาออกแล้วเบราว์เซอร์จะไม่แจ้งว่าเปลี่ยน
        e.target.value = '';
      }}
    />
  );

  return (
    <div className="intake" ref={topRef}>
      {saved ? (
        <div className="alert-bar good" role="status">
          <span>
            SENT TO DRAFT: สร้างงาน {saved} แล้ว
            {activeId === null ? ` · บันทึกครบ ${savedCount} ใบแล้ว เลือกไฟล์ชุดถัดไปได้เลย` : ' · เปิดใบถัดไปให้แล้ว'}
          </span>
          <button type="button" onClick={() => setSaved('')} aria-label="ปิดข้อความ">✕</button>
        </div>
      ) : null}
      {skipped ? (
        <div className="alert-bar bad" role="alert">
          <span>{skipped}</span>
          <button type="button" onClick={() => setSkipped('')} aria-label="ปิดข้อความ">✕</button>
        </div>
      ) : null}

      {current ? (
        /* ทำทีละใบ ไม่กางรายชื่อไฟล์ทั้งชุด — บอกแค่ว่าถึงใบไหน แล้วบันทึกไปใบถัดไปเรื่อย ๆ */
        <div className="intake-step">
          <div>
            <b>ใบที่ {items.indexOf(current) + 1} / {items.length}</b>
            <small>บันทึกแล้ว {savedCount} · เหลือ {left}</small>
          </div>
          <span title={current.file.name}>{current.file.name}</span>
          <div className="row-actions">
            {left > 1 ? (
              <button type="button" className="button tiny" title="ยังไม่บันทึกใบนี้ วนกลับมาทำหลังใบอื่น" onClick={skip}>
                ข้ามไปก่อน
              </button>
            ) : null}
            <button type="button" className="button tiny" onClick={() => remove(current)}>เอาใบนี้ออก</button>
            <label className="button tiny intake-add">+ เพิ่มไฟล์{fileInput}</label>
          </div>
        </div>
      ) : (
        <>
          <div className="section-title">อัปโหลด {sourceType === 'AN' ? 'Arrival Notice' : 'Bill of Lading'}</div>
          <label className="drop-zone">
            เลือกไฟล์ PDF ได้หลายไฟล์พร้อมกัน · หนึ่งไฟล์เป็นหนึ่งงาน
            {fileInput}
          </label>
        </>
      )}

      {/* ทุกใบที่ยังไม่บันทึกมีฟอร์มค้างไว้ แค่ซ่อน — สลับใบแล้วค่าที่แก้ไว้ไม่หาย */}
      {items.filter((i) => !i.jobNo).map((item) => (
        <div key={item.id} hidden={item.id !== activeId}>
          <IntakeForm
            sourceType={sourceType}
            options={options}
            defaults={defaults}
            templates={templates}
            action={action}
            queued={{
              file: item.file,
              active: item.id === activeId,
              last: left === 1,
              readNow: item.read === 'reading',
              onRead: (found) => send({ type: 'read', id: item.id, found }),
              onSaved: (jobNo) => {
                send({ type: 'saved', id: item.id, jobNo });
                setSaved(jobNo);
                setSkipped('');
                // ปุ่มบันทึกอยู่ล่างสุด ใบถัดไปต้องเริ่มดูจากด้านบน
                if (activeNow.current === item.id) topRef.current?.scrollIntoView({ block: 'start' });
              },
              runDeep: (job) => { deepLane.current = deepLane.current.then(job, job); },
            }}
          />
        </div>
      ))}
    </div>
  );
}
