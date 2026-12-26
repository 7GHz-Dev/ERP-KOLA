'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { saveBlEdit } from '@/lib/actions/jobs';
import { deleteJobs } from '@/lib/actions/job-delete';
import { PdfPageTrimmer } from '@/components/PdfPageTrimmer';
import { useAskBeforeClose } from '@/components/IntakeWindow';
import { SheetDoc, SheetField as Field, sheetTitle } from '@/components/BlSheet';
import { choiceLabel, SearchSelect, SearchText } from '@/components/SearchSelect';
import { QuickAddMaster, type QuickAddType } from '@/components/QuickAddMaster';
import { applyStates, useNameStates } from '@/components/useNameStates';
import type { Option } from '@/lib/queries/master';
import type { EditQueue } from '@/lib/queries/bl-edit';
import { averageWeight } from '@/lib/intake-checks';

/**
 * แผงแก้ข้อมูล BL — ฟอร์มอยู่ซ้าย ไฟล์ AN/BL อยู่ขวา
 *
 * PAINT ต้องเทียบค่าที่กรอกกับใบตัวจริงแทบทุกช่อง
 * เดิมฟอร์มอยู่ในแผงเล็กที่กางจากปุ่มในตาราง เปิดไฟล์ดูทีก็บังฟอร์ม
 * ต้องจำเลขแล้วปิดไฟล์กลับมากรอก ซึ่งพลาดง่ายมากกับเลข BL ยาว ๆ
 *
 * หน้าต่าง หัวข้อ ลำดับและความกว้างช่องยกมาจากฟอร์มรับงาน AN/BL ทั้งชุด เพราะเป็นข้อมูลชุดเดียวกัน
 * คนที่คีย์ตอนรับงานจะได้ไม่ต้องเรียนตำแหน่งใหม่ตอนมาแก้
 */

export type BlEditJob = {
  id: string; jobNo: string; sourceType: string | null;
  blNo: string | null; vessel: string | null; voyage: string | null;
  eta: string | null; transportDate: string | null;
  demDays: number | null; detDays: number | null; product: string | null;
  blType: string | null; shipline: string | null; originPort: string | null;
  unitAmount: string | null; packageType: string | null; grossWeight: string | null;
  goodsValue: string | null; goodsCurrency: string | null;
  shipperId: string | null;
  consigneeId: string | null; notifyPartyId: string | null; personId: string | null;
  jobTypeId: string | null; portId: string | null; terminalId: string | null;
  customerNote: string | null;
};

export type PreviewDoc = { id: string; fileName: string; mimeType: string | null; category: string };

type Opts = {
  shippers: Option[];
  consignees: Option[]; notify: Option[]; people: Option[]; jobTypes: Option[];
  ports: Option[]; originPorts: Option[]; terminals: Option[]; packageTypes: Option[]; containerTypes: Option[];
  products: Option[]; shiplines: Option[];
};
export type BoxRow = { id: string; containerNo: string; containerType: string; sealNo: string; weight: string };

const LABEL: Record<string, string> = { ARRIVAL_NOTICE: 'Arrival Notice', BL: 'Bill of Lading' };

/** nameOnly — JOB TYPE แสดงชื่อเต็มอย่างเดียว ไม่มีรหัสย่อ */
function Opts({ list, nameOnly = false, current }: {
  list: Option[]; nameOnly?: boolean;
  /** ค่าเดิมของงาน — ไม่อยู่ในรายการแล้ว (ไม่ผ่านอนุมัติ / ปิดใช้) ต้องยังเห็น ไม่งั้นกดบันทึกแล้วหายเงียบ ๆ */
  current?: string | null;
}) {
  return (
    <>
      {current && !list.some((o) => o.id === current) ? <option value={current}>⚠ ชื่อเดิมใช้ไม่ได้แล้ว — เลือกใหม่</option> : null}
      {list.map((o) => (
        <option key={o.id} value={o.id}>{nameOnly ? o.name : choiceLabel(o)}</option>
      ))}
    </>
  );
}

export function BlEditPanel({
  job, options, source, other, deletable, queue, containers, moreBls = [], requestNames = false, trimmable = true,
}: {
  job: BlEditJob;
  options: Opts;
  source?: PreviewDoc;
  other?: PreviewDoc;
  /** งานยังไม่เข้าตารางหลัก ลบได้ · waiting = ส่งไปรอ Head Officer อนุมัติอยู่ */
  deletable?: { waiting: boolean; returnTo: string } | null;
  /** แก้หลายงานต่อกัน — ปุ่มก่อนหน้า/ถัดไป · บันทึกแล้วไปงานถัดไป */
  queue?: EditQueue | null;
  /** ตู้ของงาน — แก้/เพิ่ม/ลบในแผงนี้ (ส่งไปกับฟอร์มบันทึก) */
  containers?: BoxRow[];
  /** BL ใบอื่นของงานเดียวกัน — แสดงให้รู้ว่ามี แก้จากแผงนี้ไม่ได้ */
  moreBls?: Array<{ blNo: string | null; shipperName: string | null }>;
  /** เพิ่มชื่อใหม่เป็นคำขออนุมัติ — คนที่อนุมัติเองไม่ได้ (Import Officer) */
  requestNames?: boolean;
  /** ตัดหน้าไฟล์ต้นทางได้ — คนที่อัปไฟล์ AN/BL ทับไม่ได้ไม่ต้องเห็นปุ่ม */
  trimmable?: boolean;
}) {
  const router = useRouter();
  // แก้ช่องไหนแล้วยังไม่บันทึก — เลื่อนไปงานอื่นต้องถามก่อน ไม่งั้นค่าที่พิมพ์ไว้หาย
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState('');
  /** บันทึกสำเร็จ — เก็บข้อมูลงานชุดก่อนบันทึกไว้เทียบว่าชุดใหม่มาถึงหรือยัง */
  const [saved, setSaved] = useState<BlEditJob | null>(null);
  const hrefOf = (k: number) => `/bl-edit/${queue!.ids[k]}?queue=${queue!.ids.join(',')}`;
  const go = (k: number) => {
    if (!queue || k < 0 || k >= queue.ids.length || k === queue.index) return;
    if (dirty && !window.confirm('ยังไม่ได้บันทึกงานนี้ — ไปงานอื่นโดยไม่บันทึกใช่ไหม')) return;
    // replace ไม่ใช่ push: ปิดแผง (กลับ) แล้วกลับไปตารางเลย ไม่ต้องย้อนทีละงาน
    router.replace(hrefOf(k));
  };
  const next = queue && queue.index < queue.ids.length - 1 ? queue.index + 1 : null;
  /*
   * ชุดหลายงาน: บันทึกแล้วไปงานถัดไป · งานสุดท้าย (หรือใบเดียว) ปิดแผงกลับตาราง
   * เปลี่ยนหน้าหลังข้อมูลใหม่ลงหน้าจอแล้ว (job เปลี่ยนชุด) — สั่งทันทีที่คำสั่งบันทึกตอบ จะชนกับการรีเฟรชของ Next
   * แล้วค้างอยู่งานเดิม · ข้อมูลใหม่ไม่มาใน 1.5 วินาทีก็ไปต่อ
   */
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => {
      setSaving(false);
      if (next !== null) router.replace(hrefOf(next));
      else router.back();
    }, saved === job ? 1500 : 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, job]);
  // ตู้: แถวเดิมมี id · แถวใหม่ id ว่าง (ระบบออกเลขประจำตู้ให้ตอนบันทึก) · ลบ = เอาออกจากรายการ
  const [boxes, setBoxes] = useState<Array<BoxRow & { key: string }>>(() => (containers ?? []).map((c) => ({ ...c, key: c.id })));
  const defaultType = options.containerTypes[0]?.name ?? '';
  /*
   * น้ำหนักต่อตู้ = น้ำหนักรวมเฉลี่ยเท่ากันทุกตู้ เหมือนตอนใส่ข้อมูล AN — แก้น้ำหนักรวมหรือจำนวนตู้แล้วคิดใหม่ให้
   * งานที่เก็บน้ำหนักจริงรายตู้ไว้ (ไม่เท่าค่าเฉลี่ย) คงค่าเดิมและแก้รายตู้ได้ ไม่งั้นกดบันทึกครั้งเดียวค่าจริงหาย
   */
  const [weight, setWeight] = useState(job.grossWeight === null ? '' : String(Number(job.grossWeight)));
  const [ownWeights] = useState(() => {
    const average = averageWeight(job.grossWeight ?? '', containers?.length ?? 0);
    return (containers ?? []).some((b) => b.weight && Number(b.weight) !== Number(average));
  });
  const boxWeight = averageWeight(weight, boxes.length);
  const [product, setProduct] = useState(job.product ?? '');
  const [shipline, setShipline] = useState(job.shipline ?? '');
  const [deleting, setDeleting] = useState(false);
  const [shown, setShown] = useState(source?.id ?? '');
  // SearchSelect เป็นช่องพิมพ์ค้นหา ค่าจึงต้องเก็บเองแล้วส่งผ่าน hidden
  const [personId, setPersonId] = useState(job.personId ?? '');
  const [shipperId, setShipperId] = useState(job.shipperId ?? '');
  const [consigneeId, setConsigneeId] = useState(job.consigneeId ?? '');
  const [notifyId, setNotifyId] = useState(job.notifyPartyId ?? '');
  // ชื่อที่เพิ่งเพิ่ม — ใส่ในรายการเองก่อน router.refresh() ดึงรายการใหม่มาถึง
  const [added, setAdded] = useState<Array<Option & { type: QuickAddType }>>([]);
  const all = (type: QuickAddType): Option[] => [
    ...options[type], ...added.filter((a) => a.type === type && !options[type].some((o) => o.id === a.id)),
  ];
  /*
   * เปลี่ยนไปใช้ชื่อที่ยังรออนุมัติ บันทึกไม่ได้จนกว่าจะผ่าน (กติกาเดียวกับหน้ารับงาน)
   * ชื่อเดิมของงานที่ค้างอยู่ก่อนแล้วไม่ขวางการแก้ช่องอื่น
   */
  const names: Array<{ type: QuickAddType; id: string; was: string; set: (id: string) => void }> = [
    { type: 'shippers', id: shipperId, was: job.shipperId ?? '', set: setShipperId },
    { type: 'consignees', id: consigneeId, was: job.consigneeId ?? '', set: setConsigneeId },
    { type: 'notify', id: notifyId, was: job.notifyPartyId ?? '', set: setNotifyId },
    { type: 'people', id: personId, was: job.personId ?? '', set: setPersonId },
  ];
  const chosen = names.filter((n) => n.id !== n.was).flatMap((n) => all(n.type).filter((o) => o.id === n.id && o.pending));
  const { decided, forget } = useNameStates(chosen.map((o) => o.id));
  const waitingNames = chosen.filter((o) => !decided[o.id]).map((o) => o.name);
  const [refused, setRefused] = useState<string[]>([]);
  useEffect(() => {
    // ไม่ผ่าน — กลับไปใช้ชื่อเดิมของงาน พร้อมบอกเหตุผล
    const out = names.filter((n) => n.id !== n.was && decided[n.id]?.state === 'REJECTED');
    if (!out.length) return;
    setRefused(out.map((n) => `${decided[n.id].name}${decided[n.id].reason ? ` (${decided[n.id].reason})` : ''}`));
    out.forEach((n) => n.set(n.was));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decided]);
  const listOf = (type: QuickAddType) => applyStates(all(type), decided);
  // ช่องค้นหาเลือกด้วยการกดรายการ ไม่เกิด onChange ของฟอร์ม ต้องบอกเองว่ามีการแก้
  const edited = (set: (value: string) => void) => (value: string) => { set(value); setDirty(true); };
  const quickAdd = (type: QuickAddType) => (
    <QuickAddMaster
      type={type}
      compact={type !== 'shippers'}
      request={requestNames}
      context={() => ({ jobId: job.id })}
      client={{ choices: listOf('people'), value: personId, onChange: (id) => { setPersonId(id); setDirty(true); } }}
      onAdded={(row) => {
        forget(row.id);
        setRefused([]);
        setDirty(true);
        setAdded((list) => [...list, { ...row, type }]);
        names.find((n) => n.type === type)?.set(row.id);
      }}
    />
  );
  // เมืองต้นทางคุมค่าเอง เพราะเป็นช่องพิมพ์ค้นหาที่เลือกจากรายการได้ด้วย
  const [originPort, setOriginPort] = useState(job.originPort ?? '');
  const leaveAsk = 'ยังไม่ได้บันทึกงานนี้ ปิดหน้าต่างเลยไหม?\nข้อมูลที่แก้ไว้จะหายไป';
  useAskBeforeClose(dirty ? leaveAsk : '');
  const docs = [source, other].filter(Boolean) as PreviewDoc[];
  const doc = docs.find((d) => d.id === shown) ?? docs[0];

  /*
   * ตัดหน้าไฟล์ที่เก็บไว้แล้ว — ใช้แผงตัวเดียวกับตอนรับงาน
   *
   * ต่างกันตรงที่ตอนรับงานไฟล์ยังอยู่ในเครื่อง แต่ตรงนี้อยู่ใน storage แล้ว
   * จึงต้องโหลดกลับมาเป็น File ก่อน ตัดในเบราว์เซอร์ แล้วอัปกลับเป็นเวอร์ชันใหม่
   * ของเดิมไม่ถูกลบ ระบบเก็บเป็นเวอร์ชันเก่าไว้ตามปกติ
   */
  const [trimFile, setTrimFile] = useState<File | null>(null);
  const [trimBusy, setTrimBusy] = useState('');

  const openTrimmer = async () => {
    if (!doc) return;
    setTrimBusy('กำลังโหลดไฟล์…');
    try {
      const res = await fetch(`/files/${doc.id}`);
      if (!res.ok) throw new Error('โหลดไฟล์ไม่สำเร็จ');
      const blob = await res.blob();
      setTrimFile(new File([blob], doc.fileName, { type: 'application/pdf' }));
      setTrimBusy('');
    } catch (e) {
      setTrimBusy(e instanceof Error ? e.message : String(e));
    }
  };

  const saveTrimmed = async (trimmed: File | null, kept: number, total: number) => {
    // ไม่ได้ตัดหน้าไหนออก ก็ไม่ต้องอัปทับให้เปลืองเวอร์ชัน
    if (!trimmed || !doc) { setTrimFile(null); return; }
    setTrimBusy(`กำลังบันทึก ${kept} จาก ${total} หน้า…`);
    const fd = new FormData();
    fd.set('jobId', job.id);
    fd.set('category', doc.category);
    fd.set('file', trimmed);
    fd.set('changeReason', `ตัดเหลือ ${kept} จาก ${total} หน้า`);
    try {
      const res = await fetch('/api/files/upload', { method: 'POST', body: fd });
      const body = await res.json() as { ok?: boolean; detail?: string };
      if (!res.ok || !body.ok) throw new Error(body.detail ?? 'อัปโหลดไม่สำเร็จ');
      setTrimFile(null);
      setTrimBusy('');
      // โหลดข้อมูลแผงใหม่ ให้ตัวอย่างชี้ไปไฟล์เวอร์ชันล่าสุด
      router.refresh();
    } catch (e) {
      setTrimBusy(e instanceof Error ? e.message : String(e));
    }
  };

  const isImage = (doc?.mimeType ?? '').startsWith('image/');

  return (
    <div className="bl-edit bl-sheet">
      <form
        className="bl-edit-form"
        onChange={() => setDirty(true)}
        // onSubmit ไม่ใช่ action: action ล้างค่าที่กรอกไว้ทุกครั้งแม้บันทึกไม่สำเร็จ
        onSubmit={(e) => {
          e.preventDefault();
          setSaving(true);
          setFailed('');
          void saveBlEdit(new FormData(e.currentTarget)).then((result) => {
            // สำเร็จแล้วปุ่มยังล็อกอยู่จนเปลี่ยนหน้า กันกดซ้ำ
            if (!result?.error) { setSaved(job); return; }
            setFailed(result.error);
            setSaving(false);
          }).catch(() => { setFailed('บันทึกไม่สำเร็จ — ตรวจการเชื่อมต่อแล้วลองใหม่'); setSaving(false); });
        }}
      >
        <input type="hidden" name="jobId" value={job.id} />
        {queue ? (
          <nav className="bl-queue" aria-label="งานที่เลือกแก้">
            <button type="button" className="button tiny" disabled={queue.index === 0 || saving} onClick={() => go(queue.index - 1)}>◀ ก่อนหน้า</button>
            <select value={queue.index} disabled={saving} onChange={(e) => go(Number(e.target.value))} aria-label="เลือกงาน">
              {queue.labels.map((l, k) => <option key={queue.ids[k]} value={k}>{k + 1}/{queue.ids.length} · {l}</option>)}
            </select>
            <button type="button" className="button tiny" disabled={next === null || saving} onClick={() => next !== null && go(next)}>ถัดไป ▶</button>
            {dirty ? <small className="bl-queue-dirty">● ยังไม่บันทึก</small> : null}
          </nav>
        ) : null}

        {doc ? (
          <div className="file-bar">
            <span>ไฟล์ {LABEL[doc.category] ?? doc.category}</span>
            {!isImage && trimmable ? (
              <button type="button" className="button tiny" onClick={() => void openTrimmer()}>
                ดูตัวอย่าง / ตัดหน้า
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="section-title">{sheetTitle(job.sourceType)}</div>
        {/* ลำดับและความกว้างช่องต้องตรงกับ IntakeForm และ BlReviewPanel — แก้ที่หนึ่งแล้วแก้ให้ครบ */}
        <div className="intake-fields">
        <div className="intake-grid">
          <Field label="JOB TYPE" size="s6">
            <select name="jobTypeId" defaultValue={job.jobTypeId ?? ''}>
              <option value="">— ไม่ระบุ —</option>
              <Opts list={options.jobTypes} nameOnly />
            </select>
          </Field>
          <Field label="PRODUCT" size="s6">
            <SearchText name="product" choices={options.products} value={product} onChange={edited(setProduct)}
              placeholder="เลือกหรือพิมพ์ชื่อสินค้า" />
          </Field>

          <Field label="ETA" size="s3">
            <input name="eta" type="date" defaultValue={job.eta ?? ''} />
          </Field>
          <Field label="SHIPLINE" size="s3">
            <SearchText name="shipline" choices={options.shiplines} value={shipline} onChange={edited(setShipline)}
              placeholder="เลือกหรือพิมพ์" />
          </Field>
          <Field label="VESSEL" size="s3">
            <input name="vessel" defaultValue={job.vessel ?? ''} />
          </Field>
          <Field label="VOYAGE" size="s3">
            <input name="voyage" defaultValue={job.voyage ?? ''} />
          </Field>

          <Field label="PORT OF LOADING" size="s4">
            {/* กางรายการท่าต้นทางให้เลือก และยังพิมพ์ค่าที่ไม่มีในรายการได้ */}
            <SearchText name="originPort" choices={options.originPorts} value={originPort} onChange={edited(setOriginPort)}
              placeholder="เลือกหรือพิมพ์ เช่น NAGOYA" />
          </Field>
          <Field label="PORT OF DISCHARGE" size="s4">
            <select name="portId" defaultValue={job.portId ?? ''}>
              <option value="">— ไม่ระบุ —</option>
              <Opts list={options.ports} />
            </select>
          </Field>
          <Field label="PORT TERMINAL" size="s4">
            <select name="terminalId" defaultValue={job.terminalId ?? ''}>
              <option value="">— ไม่ระบุ —</option>
              <Opts list={options.terminals} />
            </select>
          </Field>

          <Field label="SHIPPER / B/L">
            <input type="hidden" name="shipperId" value={shipperId} />
            <div className="repeat-list">
              <div className="repeat-row fixed">
                <SearchSelect
                  choices={listOf('shippers')}
                  value={shipperId}
                  placeholder="พิมพ์ค้นหา Shipper"
                  onChange={edited(setShipperId)}
                />
                <input name="blNo" placeholder="BILL OF LADING NO." defaultValue={job.blNo ?? ''} />
              </div>
              {moreBls.map((b, i) => (
                <div className="repeat-row fixed" key={i}>
                  <input readOnly tabIndex={-1} aria-label={`Shipper ของ BL ใบที่ ${i + 2}`} value={b.shipperName ?? ''} />
                  <input readOnly tabIndex={-1} aria-label={`BL ใบที่ ${i + 2}`} value={b.blNo ?? ''} />
                </div>
              ))}
            </div>
            {/* เพิ่มจากตรงนี้ได้เลย ออกไป Master Data แล้วกลับมา ค่าที่กรอกค้างไว้หายหมด */}
            <div className="repeat-actions">{quickAdd('shippers')}</div>
          </Field>

          <Field label="CONSIGNEE" size="s6">
            <div className="field-with-add">
              <select name="consigneeId" value={consigneeId} onChange={(e) => setConsigneeId(e.target.value)}>
                <option value="">— ไม่ระบุ —</option>
                <Opts current={job.consigneeId} list={listOf('consignees')} />
              </select>
              {quickAdd('consignees')}
            </div>
          </Field>
          <Field label="NOTIFY PARTY" size="s6">
            <div className="field-with-add">
              <select name="notifyPartyId" value={notifyId} onChange={(e) => setNotifyId(e.target.value)}>
                <option value="">— ไม่ระบุ —</option>
                <Opts list={listOf('notify')} current={job.notifyPartyId} />
              </select>
              {quickAdd('notify')}
            </div>
          </Field>

          <Field label="CLIENT IN CHARGE" size="s5">
            {/* ค่าที่ส่งไปกับฟอร์มเก็บใน hidden เพราะ SearchSelect เป็นช่องพิมพ์ ไม่ใช่ <select> */}
            <input type="hidden" name="personId" value={personId} />
            <div className="field-with-add">
              <SearchSelect
                choices={listOf('people')}
                value={personId}
                placeholder="พิมพ์ค้นหาผู้รับผิดชอบ"
                onChange={edited(setPersonId)}
              />
              {quickAdd('people')}
            </div>
          </Field>
          <Field label="WEIGHT (KG) น้ำหนักรวม" size="s3">
            <input name="grossWeight" type="number" step="any" value={weight} onChange={(e) => setWeight(e.target.value)} />
          </Field>
          <Field label="QUANTITY" size="s4">
            <div className="qty-pair">
              <input name="unitAmount" type="number" step="any" defaultValue={job.unitAmount === null ? '' : Number(job.unitAmount)} />
              <select name="packageType" defaultValue={job.packageType ?? ''}>
                <option value="">— ไม่ระบุ —</option>
                {options.packageTypes.map((o) => <option key={o.id} value={o.name}>{o.name}</option>)}
              </select>
            </div>
          </Field>

          {/* เฉพาะหน้าที่ส่งรายการตู้มา (ไม่ส่ง = ไม่แตะตู้ตอนบันทึก) */}
          {containers ? (
            <Field label={`CONTAINER NO. · ขนาดตู้ · ${ownWeights ? 'น้ำหนักตู้' : 'น้ำหนักเฉลี่ยต่อตู้'} (KG)`}>
              <input type="hidden" name="ct_edit" value="1" />
              <div className="repeat-list">
                {boxes.map((b) => (
                  <div className="repeat-row container" key={b.key}>
                    <input type="hidden" name="ct_id" value={b.id} />
                    {/* ไม่มีช่อง SEAL NO. แล้ว — ส่งค่าเดิมกลับไป ไม่งั้นเลขที่เคยบันทึกไว้หาย */}
                    <input type="hidden" name="ct_seal" value={b.sealNo} />
                    <input name="ct_no" defaultValue={b.containerNo} placeholder="CONTAINER NO." required
                      onBlur={(e) => { e.target.value = e.target.value.replace(/[\s-]/g, '').toUpperCase(); }} />
                    <select name="ct_type" defaultValue={b.containerType} aria-label="ขนาดตู้">
                      {[...new Set([b.containerType, ...options.containerTypes.map((o) => o.name)].filter(Boolean))].map((n) => <option key={n}>{n}</option>)}
                    </select>
                    {ownWeights ? (
                      <input name="ct_weight" inputMode="decimal" aria-label="น้ำหนักตู้" placeholder="น้ำหนักตู้" defaultValue={b.weight} />
                    ) : (
                      <input name="ct_weight" readOnly aria-label="น้ำหนักเฉลี่ยต่อตู้" title="น้ำหนักรวม ÷ จำนวนตู้"
                        placeholder="น้ำหนักเฉลี่ย" value={boxWeight} />
                    )}
                    <button type="button" className="icon-button" title={b.id ? 'ลบตู้นี้ (มีผลเมื่อกดบันทึก)' : 'ลบแถว'}
                      onClick={() => { setDirty(true); setBoxes((list) => list.filter((x) => x.key !== b.key)); }}>×</button>
                  </div>
                ))}
              </div>
              <button type="button" className="button tiny"
                onClick={() => { setDirty(true); setBoxes((b) => [...b, { id: '', containerNo: '', containerType: b.at(-1)?.containerType || defaultType, sealNo: '', weight: '', key: `new-${Date.now()}` }]); }}>
                + เพิ่มตู้
              </button>
            </Field>
          ) : null}

          <Field label="DEM FREE (วัน)" size="s3">
            <input name="demDays" type="number" min={0} placeholder="N/A" defaultValue={job.demDays ?? ''} />
          </Field>
          <Field label="DET FREE (วัน)" size="s3">
            <input name="detDays" type="number" min={0} placeholder="N/A" defaultValue={job.detDays ?? ''} />
          </Field>
          {/* สองช่องนี้ไม่มีในฟอร์มใส่ข้อมูล AN จึงต่อท้าย */}
          <Field label="BL TYPE" size="s3">
            <select name="blType" defaultValue={job.blType ?? ''}>
              <option value="">— ไม่ระบุ —</option>
              {['SWB', 'OBL', 'S', 'TWB', 'HBL', 'MBL', 'Original'].map((v) => (
                <option key={v} value={v}>{v}</option>
              ))}
            </select>
          </Field>
          <Field label="หมายเหตุถึงลูกค้า">
            <textarea name="customerNote" rows={2} defaultValue={job.customerNote ?? ''} />
          </Field>
        </div>
        </div>

        <div className="notice">
          {containers ? `ตู้ ${boxes.length} ตู้ · ` : ''}BL {1 + moreBls.length} ฉบับ · Job No. {job.jobNo}
        </div>

        {/* แถบปุ่มติดท้ายหน้าต่าง — ข้อความที่บอกว่าทำไมบันทึกไม่ได้อยู่ในนี้ด้วย ฟอร์มยาวกว่าจอจะได้ไม่ต้องเลื่อนหา */}
        <div className="form-actions bl-edit-actions">
          {failed ? <div className="dup-note bad" role="alert">✗ {failed}</div> : null}
          {refused.length ? (
            <div className="dup-note bad" role="alert">✗ ไม่ผ่านการอนุมัติ: {refused.join(', ')} — กลับไปใช้ชื่อเดิมให้แล้ว เลือกชื่ออื่นได้</div>
          ) : null}
          {waitingNames.length ? (
            <div className="dup-note" role="status">
              ⏳ รอ Senior หรือ Head Officer อนุมัติ: {waitingNames.join(', ')} — ยังบันทึกไม่ได้ อนุมัติแล้วปุ่มจะกดได้เอง
            </div>
          ) : null}
          <button type="submit" className="button primary" disabled={saving || waitingNames.length > 0}>
            {waitingNames.length ? 'รออนุมัติชื่อก่อนบันทึก' : saving ? 'กำลังบันทึก…' : next !== null ? `บันทึก → งานถัดไป (${next + 1}/${queue!.ids.length})` : 'บันทึก'}
          </button>
          <button type="button" className="button" onClick={() => { if (!dirty || window.confirm(leaveAsk)) router.back(); }}>
            {queue ? 'ปิด' : 'ยกเลิก'}
          </button>
          {/* ปุ่มธรรมดา (ไม่ใช่ฟอร์มซ้อนในฟอร์มบันทึก) เรียกคำสั่งลบตรง ๆ หลังยืนยัน */}
          {deletable ? (
            <button
              type="button"
              className="button danger bl-edit-delete"
              disabled={deleting}
              onClick={() => {
                const ok = window.confirm(`ลบงาน ${job.jobNo} ถาวรใช่ไหม\n\n`
                  + 'ข้อมูลงาน ไฟล์ AN/BL รายการตู้ และประวัติจะถูกลบทั้งหมด กู้คืนไม่ได้'
                  + (deletable.waiting ? '\nงานนี้ส่งไปรอ Head Officer อนุมัติอยู่ — คำขออนุมัติจะถูกยกเลิกไปด้วย' : ''));
                if (!ok) return;
                setDeleting(true);
                const fd = new FormData();
                fd.set('jobIds', job.id);
                fd.set('returnTo', deletable.returnTo);
                void deleteJobs(fd).finally(() => setDeleting(false));
              }}
            >
              {deleting ? 'กำลังลบ…' : 'ลบงานนี้'}
            </button>
          ) : null}
        </div>
      </form>

      <SheetDoc
        docs={docs.map((d) => ({ ...d, label: LABEL[d.category] ?? d.category, href: `/files/${d.id}` }))}
        shown={shown}
        onShow={setShown}
        note={trimBusy}
      />

      {trimFile && doc ? (
        <PdfPageTrimmer
          file={trimFile}
          title={`${LABEL[doc.category] ?? doc.category} · ${job.jobNo}`}
          onApply={(trimmed, kept, total) => void saveTrimmed(trimmed, kept, total)}
          onClose={() => setTrimFile(null)}
        />
      ) : null}
    </div>
  );
}
