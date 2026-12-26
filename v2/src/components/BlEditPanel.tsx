'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { saveBlEdit } from '@/lib/actions/jobs';
import { deleteJobs } from '@/lib/actions/job-delete';
import { PdfPageTrimmer } from '@/components/PdfPageTrimmer';
import { choiceLabel, SearchSelect, SearchText } from '@/components/SearchSelect';
import { QuickAddMaster, type QuickAddType } from '@/components/QuickAddMaster';
import { applyStates, useNameStates } from '@/components/useNameStates';
import type { Option } from '@/lib/queries/master';
import type { EditQueue } from '@/lib/queries/bl-edit';

/**
 * แผงแก้ข้อมูล BL — ฟอร์มอยู่ซ้าย ไฟล์ AN/BL อยู่ขวา
 *
 * PAINT ต้องเทียบค่าที่กรอกกับใบตัวจริงแทบทุกช่อง
 * เดิมฟอร์มอยู่ในแผงเล็กที่กางจากปุ่มในตาราง เปิดไฟล์ดูทีก็บังฟอร์ม
 * ต้องจำเลขแล้วปิดไฟล์กลับมากรอก ซึ่งพลาดง่ายมากกับเลข BL ยาว ๆ
 *
 * หัวข้อและลำดับช่องยกมาจากฟอร์มรับงาน AN/BL ทั้งชุด เพราะเป็นข้อมูลชุดเดียวกัน
 * คนที่คีย์ตอนรับงานจะได้ไม่ต้องเรียนตำแหน่งใหม่ตอนมาแก้
 */

export type BlEditJob = {
  id: string; jobNo: string;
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
};
export type BoxRow = { id: string; containerNo: string; containerType: string; sealNo: string; weight: string };

const LABEL: Record<string, string> = { ARRIVAL_NOTICE: 'Arrival Notice', BL: 'Bill of Lading' };

/** ช่องกรอกหน้าตาเดียวกับหน้ารับงาน — ป้ายตัวพิมพ์ใหญ่อยู่บน ช่องอยู่ล่าง */
function Field({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={`extract-field ${wide ? 'wide' : ''}`}>
      <div className="extract-label">{label}</div>
      <div className="extract-control">{children}</div>
    </div>
  );
}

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
  job, options, source, other, deletable, queue, containers, requestNames = false, trimmable = true,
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
  const hrefOf = (k: number) => `/bl-edit/${queue!.ids[k]}?queue=${queue!.ids.join(',')}`;
  const go = (k: number) => {
    if (!queue || k < 0 || k >= queue.ids.length || k === queue.index) return;
    if (dirty && !window.confirm('ยังไม่ได้บันทึกงานนี้ — ไปงานอื่นโดยไม่บันทึกใช่ไหม')) return;
    // replace ไม่ใช่ push: ปิดแผง (กลับ) แล้วกลับไปตารางเลย ไม่ต้องย้อนทีละงาน
    router.replace(hrefOf(k));
  };
  const next = queue && queue.index < queue.ids.length - 1 ? queue.index + 1 : null;
  // ตู้: แถวเดิมมี id · แถวใหม่ id ว่าง (ระบบออกเลขประจำตู้ให้ตอนบันทึก) · ลบ = เอาออกจากรายการ
  const [boxes, setBoxes] = useState<Array<BoxRow & { key: string }>>(() => (containers ?? []).map((c) => ({ ...c, key: c.id })));
  const defaultType = options.containerTypes[0]?.name ?? '';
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

  const src = doc ? `/files/${doc.id}` : null;
  const isImage = (doc?.mimeType ?? '').startsWith('image/');

  return (
    <div className="bl-edit">
      <form
        className="bl-edit-form"
        onChange={() => setDirty(true)}
        // onSubmit ไม่ใช่ action: action ล้างค่าที่กรอกไว้ทุกครั้งแม้บันทึกไม่สำเร็จ
        onSubmit={(e) => {
          e.preventDefault();
          setSaving(true);
          setFailed('');
          void saveBlEdit(new FormData(e.currentTarget)).then((result) => {
            if (result?.error) setFailed(result.error);
            // ชุดหลายงาน: บันทึกแล้วไปงานถัดไป · งานสุดท้าย (หรือใบเดียว) ปิดแผงกลับตาราง
            else if (next !== null) router.replace(hrefOf(next));
            else router.back();
          }).catch(() => setFailed('บันทึกไม่สำเร็จ — ตรวจการเชื่อมต่อแล้วลองใหม่'))
            .finally(() => setSaving(false));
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

        {/*
          หัวข้อ ลำดับ และหน้าตาของช่อง ยกมาจากหน้ารับงาน AN/BL ทั้งชุด
          เป็นข้อมูลชุดเดียวกัน คนที่คีย์ตอนรับงานจะได้ไม่ต้องเรียนตำแหน่งใหม่ตอนมาแก้
        */}
        <div className="extract-grid">
          <Field label="JOB TYPE">
            <select name="jobTypeId" defaultValue={job.jobTypeId ?? ''}>
              <option value="">— ไม่ระบุ —</option>
              <Opts list={options.jobTypes} nameOnly />
            </select>
          </Field>
          <Field label="PRODUCT">
            <input name="product" defaultValue={job.product ?? ''} />
          </Field>
          <Field label="BL TYPE">
            <select name="blType" defaultValue={job.blType ?? ''}>
              <option value="">— ไม่ระบุ —</option>
              {['SWB', 'OBL', 'S', 'TWB', 'HBL', 'MBL', 'Original'].map((v) => (
                <option key={v} value={v}>{v}</option>
              ))}
            </select>
          </Field>
          <Field label="SHIPLINE">
            <input name="shipline" defaultValue={job.shipline ?? ''} />
          </Field>

          <Field label="B/L NO." wide>
            <input name="blNo" defaultValue={job.blNo ?? ''} />
          </Field>

          <Field label="QUANTITY">
            <div className="pair">
              <input name="unitAmount" type="number" step="any" defaultValue={job.unitAmount ?? ''} />
              <select name="packageType" defaultValue={job.packageType ?? ''}>
                <option value="">— ไม่ระบุ —</option>
                {options.packageTypes.map((o) => <option key={o.id} value={o.name}>{o.name}</option>)}
              </select>
            </div>
          </Field>
          <Field label="WEIGHT (KG)">
            <input name="grossWeight" type="number" step="any" defaultValue={job.grossWeight ?? ''} />
          </Field>
          <Field label="VESSEL">
            <input name="vessel" defaultValue={job.vessel ?? ''} />
          </Field>
          <Field label="VOYAGE">
            <input name="voyage" defaultValue={job.voyage ?? ''} />
          </Field>
          <Field label="ETA">
            <input name="eta" type="date" defaultValue={job.eta ?? ''} />
          </Field>
          <Field label="SHIPPER" wide>
            {/*
              อยู่เหนือ CONSIGNEE ให้ตรงลำดับบนใบ AN/BL ที่กำลังเทียบอยู่ข้าง ๆ
              และเป็นช่องกว้างเพราะชื่อบริษัทผู้ส่งยาวกว่าช่องอื่นเกือบทุกช่อง

              เพิ่ม Shipper ใหม่ได้จากตรงนี้เลย เพราะตอนแก้ก็เจอรายชื่อที่ยังไม่มี
              ในระบบพอ ๆ กับตอนรับงาน ถ้าต้องออกไป Master Data แล้วกลับมา
              ค่าที่กรอกค้างไว้ในฟอร์มนี้จะหายทั้งหมด
            */}
            <input type="hidden" name="shipperId" value={shipperId} />
            {/*
              ไม่ใช้ .pair ที่เป็นกริดครึ่ง-ครึ่งเหมือนช่องอื่น เพราะปุ่มเพิ่มไม่ควรกินครึ่งแถว
              และตอนกางฟอร์มเพิ่ม Shipper มันต้องขึ้นบรรทัดใหม่เต็มความกว้าง
            */}
            <div className="bl-edit-shipper">
              <SearchSelect
                choices={listOf('shippers')}
                value={shipperId}
                placeholder="พิมพ์ค้นหา Shipper"
                onChange={setShipperId}
              />
              {quickAdd('shippers')}
            </div>
          </Field>
          <Field label="CONSIGNEE">
            <div className="field-with-add">
              <select name="consigneeId" value={consigneeId} onChange={(e) => setConsigneeId(e.target.value)}>
                <option value="">— ไม่ระบุ —</option>
                <Opts current={job.consigneeId} list={listOf('consignees')} />
              </select>
              {quickAdd('consignees')}
            </div>
          </Field>
          <Field label="NOTIFY PARTY">
            <div className="field-with-add">
              <select name="notifyPartyId" value={notifyId} onChange={(e) => setNotifyId(e.target.value)}>
                <option value="">— ไม่ระบุ —</option>
                <Opts list={listOf('notify')} current={job.notifyPartyId} />
              </select>
              {quickAdd('notify')}
            </div>
          </Field>
          <Field label="CLIENT IN CHARGE">
            {/* ค่าที่ส่งไปกับฟอร์มเก็บใน hidden เพราะ SearchSelect เป็นช่องพิมพ์ ไม่ใช่ <select> */}
            <input type="hidden" name="personId" value={personId} />
            <div className="field-with-add">
              <SearchSelect
                choices={listOf('people')}
                value={personId}
                placeholder="พิมพ์ค้นหาผู้รับผิดชอบ"
                onChange={setPersonId}
              />
              {quickAdd('people')}
            </div>
          </Field>
          <Field label="PORT OF LOADING">
            {/* กางรายการท่าต้นทางให้เลือก และยังพิมพ์ค่าที่ไม่มีในรายการได้ */}
            <SearchText
              name="originPort"
              choices={options.originPorts}
              value={originPort}
              onChange={setOriginPort}
              placeholder="เลือกหรือพิมพ์ เช่น NAGOYA"
            />
          </Field>
          <Field label="PORT OF DISCHARGE">
            <select name="portId" defaultValue={job.portId ?? ''}>
              <option value="">— ไม่ระบุ —</option>
              <Opts list={options.ports} />
            </select>
          </Field>
          <Field label="PORT TERMINAL">
            <select name="terminalId" defaultValue={job.terminalId ?? ''}>
              <option value="">— ไม่ระบุ —</option>
              <Opts list={options.terminals} />
            </select>
          </Field>
          <Field label="DEM FREE (วัน)">
            <input name="demDays" type="number" min={0} placeholder="N/A" defaultValue={job.demDays ?? ''} />
          </Field>
          <Field label="DET FREE (วัน)">
            <input name="detDays" type="number" min={0} placeholder="N/A" defaultValue={job.detDays ?? ''} />
          </Field>
          <Field label="หมายเหตุถึงลูกค้า" wide>
            <textarea name="customerNote" rows={2} defaultValue={job.customerNote ?? ''} />
          </Field>
        </div>

        {/* ---------- ตู้ Container — เฉพาะหน้าที่ส่งรายการตู้มา (ไม่ส่ง = ไม่แตะตู้ตอนบันทึก) ---------- */}
        {containers ? (<>
        <input type="hidden" name="ct_edit" value="1" />
        <div className="bl-boxes">
          <div className="bl-boxes-head">
            <b>CONTAINER {boxes.length} ตู้</b>
            <button type="button" className="button tiny"
              onClick={() => { setDirty(true); setBoxes((b) => [...b, { id: '', containerNo: '', containerType: b.at(-1)?.containerType || defaultType, sealNo: '', weight: '', key: `new-${Date.now()}` }]); }}>
              + เพิ่มตู้
            </button>
          </div>
          {boxes.length ? (
            <table className="data bl-boxes-table">
              <thead><tr><th>#</th><th>CONTAINER NO.</th><th>SIZE/TYPE</th><th>SEAL NO.</th><th>WEIGHT (KG)</th><th /></tr></thead>
              <tbody>
                {boxes.map((b, i) => (
                  <tr key={b.key}>
                    <td className="col-no">{i + 1}</td>
                    <td>
                      <input type="hidden" name="ct_id" value={b.id} />
                      <input name="ct_no" defaultValue={b.containerNo} placeholder="ABCD1234567" required
                        onBlur={(e) => { e.target.value = e.target.value.replace(/[\s-]/g, '').toUpperCase(); }} />
                    </td>
                    <td>
                      <select name="ct_type" defaultValue={b.containerType}>
                        {[...new Set([b.containerType, ...options.containerTypes.map((o) => o.name)].filter(Boolean))].map((n) => <option key={n}>{n}</option>)}
                      </select>
                    </td>
                    <td><input name="ct_seal" defaultValue={b.sealNo} /></td>
                    <td><input name="ct_weight" inputMode="decimal" defaultValue={b.weight} /></td>
                    <td>
                      <button type="button" className="icon-button" title={b.id ? 'ลบตู้นี้ (มีผลเมื่อกดบันทึก)' : 'เอาแถวนี้ออก'}
                        onClick={() => { setDirty(true); setBoxes((list) => list.filter((x) => x.key !== b.key)); }}>×</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="batch-note">ยังไม่มีตู้ในงานนี้ — กด + เพิ่มตู้</p>}
        </div>
        </>) : null}

        {/* ปุ่มติดอยู่ท้ายแผงเสมอ ฟอร์มยาวกว่าจอจึงไม่ต้องเลื่อนลงไปหา */}
        {refused.length ? (
          <div className="dup-note bad" role="alert">✗ ไม่ผ่านการอนุมัติ: {refused.join(', ')} — กลับไปใช้ชื่อเดิมให้แล้ว เลือกชื่ออื่นได้</div>
        ) : null}
        {waitingNames.length ? (
          <div className="dup-note" role="status">
            ⏳ รอ Senior หรือ Head Officer อนุมัติ: {waitingNames.join(', ')} — ยังบันทึกไม่ได้ อนุมัติแล้วปุ่มจะกดได้เอง
          </div>
        ) : null}
        <div className="bl-edit-actions">
          {/* อยู่ในแถบที่ติดล่างจอ ฟอร์มยาวกว่าจอ ถ้าวางท้ายฟอร์มจะมองไม่เห็น */}
          {failed ? <div className="dup-note bad" role="alert">✗ {failed}</div> : null}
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
          <button type="button" className="button" onClick={() => router.back()}>{queue ? 'ปิด' : 'ยกเลิก'}</button>
          <button type="submit" className="button primary" disabled={saving || waitingNames.length > 0}>
            {waitingNames.length ? 'รออนุมัติชื่อก่อนบันทึก' : saving ? 'กำลังบันทึก…' : next !== null ? `บันทึก → งานถัดไป (${next + 1}/${queue!.ids.length})` : 'บันทึก'}
          </button>
        </div>
      </form>

      <div className="bl-edit-view">
        <div className="slip-pane-head">
          {docs.length > 1 ? (
            /* มีทั้ง AN และ BL ให้สลับดูได้ บางงานเลขอยู่คนละใบ */
            <span className="chip-row">
              {docs.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  className={`button tiny${d.id === doc?.id ? ' primary' : ''}`}
                  onClick={() => setShown(d.id)}
                >
                  {LABEL[d.category] ?? d.category}
                </button>
              ))}
            </span>
          ) : (
            <span>{doc ? LABEL[doc.category] ?? doc.category : 'เอกสารต้นทาง'}</span>
          )}
          {src && !isImage && trimmable ? (
            <button type="button" className="button tiny" onClick={() => void openTrimmer()}>
              ดูตัวอย่าง / ตัดหน้า
            </button>
          ) : null}
          {src ? (
            <a className="button tiny" href={src} target="_blank" rel="noreferrer">เปิดเต็มจอ</a>
          ) : null}
        </div>
        {trimBusy ? <p className="trim-status">{trimBusy}</p> : null}
        {!src ? (
          <div className="slip-empty">ไม่มีไฟล์ AN หรือ BL ของงานนี้</div>
        ) : isImage ? (
          <img className="bl-edit-file" src={src} alt={doc?.fileName ?? ''} />
        ) : (
          <object className="bl-edit-file" data={src} type="application/pdf">
            <p className="slip-empty">
              เบราว์เซอร์นี้แสดง PDF ในหน้าไม่ได้ ·{' '}
              <a href={src} target="_blank" rel="noreferrer">เปิดในแท็บใหม่</a>
            </p>
          </object>
        )}
      </div>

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
