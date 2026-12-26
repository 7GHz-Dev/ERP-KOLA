'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { isKolaNotify } from '@/lib/job-types';
import type { Option } from '@/lib/queries/master';
import { extractPdfPieces, parseArrivalText } from '@/lib/parse-arrival';
import { combineRead, matchTemplate, type ParseTemplate } from '@/lib/parse-template';
import { matchShipper } from '@/lib/match-shipper';
import { choiceLabel, SearchSelect, SearchText } from '@/components/SearchSelect';
import { QuickAddMaster, type AddedMaster, type QuickAddType, type RequestContext } from '@/components/QuickAddMaster';
import { PdfPageTrimmer } from '@/components/PdfPageTrimmer';
import { applyStates, useNameStates } from '@/components/useNameStates';
import { findDuplicateBls } from '@/lib/actions/intake';
import {
  averageWeight, dedupeContainers, DEFAULT_PRODUCT, duplicateBlMessage, duplicateContainers, normalizeContainerNo,
  type DuplicateBl,
} from '@/lib/intake-checks';

/**
 * ฟอร์มรับงาน
 *
 * ต้องเป็น client component เพราะสองอย่าง: แถว BL/ตู้ที่เพิ่มลดได้
 * และการอ่าน PDF ซึ่งทำในเบราว์เซอร์ ไฟล์จึงไม่ถูกส่งขึ้นเซิร์ฟเวอร์จนกว่าจะกดบันทึก
 */

export type IntakeOptions = {
  shippers: Option[]; consignees: Option[]; notify: Option[]; people: Option[];
  ports: Option[]; originPorts: Option[]; terminals: Option[]; jobTypes: Option[];
  containerTypes: Option[]; packageTypes: Option[];
  /** เลือกหรือพิมพ์เองก็ได้ — เก็บเป็นข้อความ ไม่ใช่ id */
  products: Option[]; shiplines: Option[];
};

export type IntakeDefaults = {
  consigneeId: string | null; notifyId: string | null;
  portId: string | null; jobTypeId: string | null;
  demDays: string; detDays: string;
  containerType: string; packageType: string;
};

type BlRow = { blNo: string; shipperId: string; shipperName: string };
type ContainerRow = { containerNo: string; containerType: string };

const byCode = (list: Option[], code: string) => list.find((o) => o.code?.toUpperCase() === code)?.name ?? '';

/** id ของ master จากรหัส — ไม่ผูก id ตรง ๆ เผื่อ Master Data ถูกสร้างใหม่ */
const idByCode = (list: Option[], code: string) =>
  list.find((o) => o.code?.toUpperCase() === code)?.id ?? '';

/*
 * รถยนต์เก่าที่ notify ไม่ใช่ KOLA ต้องเป็นงานประเภท MUO
 *
 * MU (MSFZ - USED CAR) ใช้กับงานที่ KOLA เป็น notify เอง
 * ถ้า notify เป็นบริษัทอื่น แปลว่าเป็นงานที่เดินผ่านชิปปิ้งรายอื่น
 * ซึ่งคิดค่าใช้จ่ายและเดินเอกสารคนละแบบ จึงต้องแยกประเภทตั้งแต่ตอนรับงาน
 * เดิมต้องจำแล้วเปลี่ยนเองทุกครั้ง ซึ่งลืมกันบ่อยและไปรู้ตอนออกรายงานแล้ว
 */
const USED_CAR_CODES = ['MU', 'MUO'];
const isUsedCarProduct = (product: string) =>
  /รถยนต์|USED\s*CAR|USED\s*VEHICLE/i.test(product);

/**
 * ช่องที่ "สำคัญพอจะยอมรอ (และยอมจ่าย)" ให้ชั้น OCR/AI ช่วยอ่าน
 *
 * ถ้าครบแล้วไม่ต้องเรียกชั้นที่ช้ากว่า ช่องที่เหลือคนกรอกเองเร็วกว่ารอ
 */
const MUST_HAVE = ['blNo', 'vessel', 'voyage', 'eta', 'grossWeight', 'containers'] as const;

/**
 * ฟอร์มนี้เป็นใบหนึ่งในคิวไฟล์ (IntakeQueue) — ไฟล์มาจากคิว ไม่มีช่องเลือกไฟล์ของตัวเอง
 *
 * ทุกใบที่ยังไม่บันทึกมีฟอร์มของตัวเองค้างไว้ สลับไปดูใบอื่นแล้วกลับมา ค่าที่แก้ไว้ยังอยู่ครบ
 */
export type QueuedFile = {
  file: File;
  /** ใบที่เปิดอยู่ — แผงดูเอกสารกางเฉพาะใบนี้ */
  active: boolean;
  /** เหลือใบนี้ใบเดียว — บันทึกแล้วไม่มีใบถัดไป */
  last: boolean;
  /** ถึงคิวอ่านไฟล์แล้ว */
  readNow: boolean;
  onRead: (found: boolean) => void;
  onSaved: (jobNo: string) => void;
  /** ใบนี้รออนุมัติชื่อ ไปทำใบอื่นก่อน */
  onLater: () => void;
  /** ชั้น OCR/AI ของทุกใบเข้าแถวเดียวกัน ไม่ยิงขึ้นเซิร์ฟเวอร์พร้อมกันทั้งชุด */
  runDeep: (job: () => Promise<void>) => void;
};

export function IntakeForm({
  sourceType, options, defaults, action, templates = [], queued, requestNames = false,
}: {
  sourceType: 'AN' | 'BL';
  options: IntakeOptions;
  defaults: IntakeDefaults;
  /** แบบร่างพื้นที่อ่านค่าที่ผู้ดูแลตั้งไว้ — ค่าจากกรอบมาก่อนตัวอ่านอัตโนมัติ */
  templates?: ParseTemplate[];
  /** คืนเลขงานที่สร้าง เพื่อขึ้นข้อความแล้วล้างฟอร์มรอใบถัดไป · คืน error = แสดงในฟอร์มนี้ */
  action: (formData: FormData) => Promise<string | { error: string } | undefined>;
  queued?: QueuedFile;
  /** เพิ่มชื่อใหม่เป็นคำขออนุมัติ — หน้าของ Import Officer */
  requestNames?: boolean;
}) {
  const [blRows, setBlRows] = useState<BlRow[]>([{ blNo: '', shipperId: '', shipperName: '' }]);
  const [personId, setPersonId] = useState('');
  /*
   * สามช่องนี้ต้องคุมค่าเอง เพราะกฎ MUO ต้องเปลี่ยน JOB TYPE ให้อัตโนมัติ
   * เมื่อผู้ใช้เปลี่ยน notify หรือชื่อสินค้า — <select> แบบ uncontrolled สั่งไม่ได้
   */
  const [jobTypeId, setJobTypeId] = useState(defaults.jobTypeId ?? '');
  const [notifyId, setNotifyId] = useState(defaults.notifyId ?? '');
  const [consigneeId, setConsigneeId] = useState(defaults.consigneeId ?? '');
  // ชื่อที่เพิ่งเพิ่ม — ใส่ในรายการเองก่อน router.refresh() ดึงรายการใหม่มาถึง
  const [added, setAdded] = useState<Record<QuickAddType, Option[]>>({ shippers: [], consignees: [], notify: [], people: [] });
  const all = (type: QuickAddType) => withAdded(options[type], added[type]);
  // ชื่อที่เลือกไว้ในใบนี้ — ที่ยังรออนุมัติบันทึกงานไม่ได้ ถามผลเป็นระยะโดยไม่ต้องรีเฟรช
  const chosen = (['shippers', 'consignees', 'notify', 'people'] as const).flatMap((type) => {
    const ids = type === 'shippers' ? blRows.map((r) => r.shipperId) : [{ consignees: consigneeId, notify: notifyId, people: personId }[type]];
    return all(type).filter((o) => ids.includes(o.id));
  });
  const { decided, forget } = useNameStates(chosen.filter((o) => o.pending).map((o) => o.id));
  const waitingNames = chosen.filter((o) => o.pending && !decided[o.id]).map((o) => o.name);
  const approvedNames = chosen.filter((o) => o.pending && decided[o.id]?.state === 'APPROVED')
    .map((o) => (decided[o.id].name === o.name ? o.name : `${decided[o.id].name} (ผู้อนุมัติแก้จาก ${o.name})`));
  const [refused, setRefused] = useState<string[]>([]);
  useEffect(() => {
    // ไม่ผ่าน — เอาออกจากช่องให้เลือกใหม่ พร้อมบอกเหตุผล
    const out = chosen.filter((o) => decided[o.id]?.state === 'REJECTED');
    if (!out.length) return;
    const gone = (id: string) => out.some((o) => o.id === id);
    setRefused((list) => [...list, ...out.map((o) => `${o.name}${decided[o.id].reason ? ` (${decided[o.id].reason})` : ''}`)]);
    setBlRows((rows) => rows.map((r) => (gone(r.shipperId) ? { ...r, shipperId: '', shipperName: '' } : r)));
    if (gone(consigneeId)) setConsigneeId('');
    if (gone(notifyId)) setNotifyId('');
    if (gone(personId)) setPersonId('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decided]);
  const listOf = (type: QuickAddType) => applyStates(all(type), decided);

  /** เอกสารและข้อมูลที่กรอกอยู่ ส่งไปกับคำขอ — ไม่ส่งค่าเดิมของช่องที่กำลังขอชื่อใหม่ จะอ่านสับสน */
  const requestContext = (type: QuickAddType): RequestContext => {
    const field = (name: string) => {
      const el = formRef.current?.elements.namedItem(name);
      return el instanceof HTMLInputElement ? el.value.trim() : '';
    };
    const nameIn = (of: QuickAddType, id: string) => (of === type ? '' : listOf(of).find((o) => o.id === id)?.name ?? '');
    return {
      file: trimmedFile ?? queued?.file ?? pickedFile,
      details: [
        ['B/L No.', blRows.map((r) => r.blNo.trim()).filter(Boolean).join(', ')],
        ['Vessel / Voyage', [field('vessel'), field('voyage')].filter(Boolean).join(' / ')],
        ['ETA', field('eta').split('-').reverse().join('/')],
        ['Shipper', [...new Set(blRows.map((r) => nameIn('shippers', r.shipperId)))].filter(Boolean).join(', ')],
        ['Consignee', nameIn('consignees', consigneeId)],
        ['Notify Party', nameIn('notify', notifyId)],
        ['สินค้า', product],
      ],
    };
  };
  const quickAdd = (type: QuickAddType, select: (row: AddedMaster) => void) => (
    <QuickAddMaster
      type={type}
      compact={type !== 'shippers'}
      request={requestNames}
      context={() => requestContext(type)}
      client={{ choices: listOf('people'), value: personId, onChange: setPersonId }}
      onAdded={(row) => {
        forget(row.id);
        setRefused([]);
        setAdded((all) => ({ ...all, [type]: [...all[type], row] }));
        select(row);
      }}
    />
  );
  const [product, setProduct] = useState(DEFAULT_PRODUCT);
  const [shipline, setShipline] = useState('');
  // น้ำหนักรวมทั้งใบ — น้ำหนักต่อตู้คิดเฉลี่ยจากช่องนี้
  const [weight, setWeight] = useState('');
  /*
   * เมืองต้นทางต้องคุมค่าเอง เพราะเป็นช่องพิมพ์ค้นหาที่เลือกจากรายการได้ด้วย
   * ค่าที่อ่านจากไฟล์เติมให้ตอนอ่าน แล้วผู้ใช้แก้ทับได้
   */
  const [originPort, setOriginPort] = useState('');
  const [saved, setSaved] = useState('');
  // ข้อผิดพลาดที่ตรวจเจอบนหน้าจอก่อนส่ง (เลขตู้ซ้ำ) — ไม่ต้องส่งขึ้นเซิร์ฟเวอร์ให้เสียเวลา
  const [formError, setFormError] = useState('');
  // เลข BL ที่ซ้ำกับงานที่มีอยู่ — ขึ้นเตือนใต้ช่องทันทีที่กรอกเสร็จ
  const [blDuplicates, setBlDuplicates] = useState<DuplicateBl[]>([]);
  const formRef = useRef<HTMLFormElement>(null);
  // เปลี่ยน key แล้ว React สร้างฟอร์มใหม่ทั้งชุด ช่องทุกช่องกลับไปเป็นค่าตั้งต้น
  const [formKey, setFormKey] = useState(0);
  const [containerRows, setContainerRows] = useState<ContainerRow[]>([
    { containerNo: '', containerType: defaults.containerType },
  ]);
  const [readStatus, setReadStatus] = useState(queued ? 'รออ่านไฟล์…' : 'รองรับ Maersk · Evergreen · OOCL · ONE · Wan Hai · CNC · Namsung · Jinjiang · ESL');
  const [statusTone, setStatusTone] = useState<'' | 'ok' | 'error'>('');
  const [parsed, setParsed] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();

  /*
   * ไฟล์ที่เลือกไว้ กับไฟล์ที่ตัดหน้าออกแล้ว
   *
   * ช่อง input ยังถือไฟล์ต้นฉบับไว้เพื่อให้ required ของเบราว์เซอร์ทำงานตามปกติ
   * ส่วนตัวที่จะอัปโหลดจริงเลือกตอนกดบันทึก ถ้ามีตัวที่ตัดแล้วก็ใช้ตัวนั้นแทน
   */
  /*
   * กฎ MUO — รถยนต์เก่าที่ notify ไม่ใช่ KOLA
   *
   * สลับให้เฉพาะตอนที่ประเภทงานปัจจุบันเป็น MU หรือ MUB อยู่แล้ว
   * ถ้าผู้ใช้เลือกประเภทอื่นไว้เอง (เช่น TRANSIT) แปลว่าตั้งใจ ไม่ไปทับของเขา
   */
  const applyMuoRule = (
    nextNotifyId: string, nextProduct: string, currentJobType: string,
    notifyName = listOf('notify').find((o) => o.id === nextNotifyId)?.name ?? '',
  ) => {
    const currentCode = options.jobTypes
      .find((o) => o.id === currentJobType)?.code?.toUpperCase() ?? '';
    if (!USED_CAR_CODES.includes(currentCode)) return currentJobType;
    if (!isUsedCarProduct(nextProduct)) return currentJobType;

    // ยังไม่ได้เลือก notify ก็ยังตัดสินไม่ได้ คงค่าเดิมไว้ก่อน
    if (!nextNotifyId) return currentJobType;

    const want = isKolaNotify(notifyName) ? 'MU' : 'MUO';
    return idByCode(options.jobTypes, want) || currentJobType;
  };

  const jobTypeCode = options.jobTypes
    .find((o) => o.id === jobTypeId)?.code?.toUpperCase() ?? '';
  const muoApplied = jobTypeCode === 'MUO';

  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const [trimmedFile, setTrimmedFile] = useState<File | null>(null);
  const [pageInfo, setPageInfo] = useState<{ kept: number; total: number } | null>(null);
  const [droppedPages, setDroppedPages] = useState<number[]>([]);
  const [showPreview, setShowPreview] = useState(false);

  // อ่านครั้งเดียวเมื่อถึงคิว — จำไว้ใน ref เพราะ StrictMode เรียก effect ซ้ำสองรอบ
  const startedRef = useRef(false);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);
  useEffect(() => {
    if (!queued?.readNow || startedRef.current) return;
    startedRef.current = true;
    void handleFile(queued.file).then(queued.onRead);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queued?.readNow]);

  /** อ่านไฟล์แล้วเติมฟอร์ม — คืน true เมื่ออ่านพบข้อมูล */
  async function handleFile(file: File | undefined): Promise<boolean> {
    if (!file) return false;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      setStatusTone('error');
      setReadStatus('กรุณาเลือกไฟล์ PDF เท่านั้น');
      return false;
    }
    setStatusTone('');
    setReadStatus('กำลังอ่านไฟล์...');
    // เปิดแผงตัวอย่างทันทีที่เลือกไฟล์ ไม่ต้องรอผลอ่านข้อมูล
    // ถึงอ่านข้อมูลไม่ออกก็ยังต้องดูหน้าและตัดหน้าที่ไม่เอาได้
    setPickedFile(file);
    setTrimmedFile(null);
    setPageInfo(null);
    setDroppedPages([]);
    setShowPreview(true);
    // ค่าของไฟล์ก่อนหน้าต้องไม่ค้างมาถึงใบนี้
    setShipline('');
    setWeight('');
    try {
      /*
       * อ่านสองทางแล้วรวมกัน — ตัวอ่านอัตโนมัติจากรูปแบบข้อความ
       * กับกรอบที่ผู้ดูแลลากไว้สำหรับเอกสารรูปแบบนี้ (ถ้ามีแบบที่ตรง)
       * ค่าจากกรอบมาก่อน เพราะเป็นสิ่งที่คนชี้เองว่าอยู่ตรงนั้น
       */
      const read = await extractPdfPieces(file);
      const template = matchTemplate(templates, read.text);
      const result = combineRead(parseArrivalText(read.text), template, read.pieces);
      const filled: Record<string, string> = {};
      (['blNo', 'blType', 'vessel', 'voyage', 'eta', 'grossWeight', 'unitAmount', 'portOfLoading'] as const)
        .forEach((k) => { if (result[k]) filled[k] = result[k]; });
      if (result.carrier) { filled.shipline = result.carrier; setShipline(result.carrier); }
      if (filled.grossWeight) setWeight(filled.grossWeight);
      setParsed(filled);

      // จับชื่อผู้ส่งออกที่อ่านได้กับรายชื่อใน Master Data — ไม่มั่นใจก็ปล่อยให้เลือกเอง
      // เมืองต้นทางคุมค่าเอง จึงต้องเซ็ตตรงนี้ ไม่ได้มากับ parsed เหมือนช่องอื่น
      if (result.portOfLoading) setOriginPort(result.portOfLoading);

      const shipper = matchShipper(result.shipperName, options.shippers);
      if (result.blNo || shipper) {
        setBlRows((rows) => [{
          ...rows[0],
          blNo: result.blNo || rows[0].blNo,
          shipperId: shipper?.id ?? rows[0].shipperId,
          shipperName: shipper?.name ?? rows[0].shipperName,
        }, ...rows.slice(1)]);
      }
      // เอกสารบางใบพิมพ์รายการตู้ซ้ำสองที่ ตัดตู้ที่ซ้ำออกให้เหลือแถวเดียว
      const { kept: readContainers, removed: dupRemoved } = dedupeContainers(
        result.containers.map((c) => ({ containerNo: c, containerType: defaults.containerType })),
        (r) => r.containerNo,
      );
      if (readContainers.length) setContainerRows(readContainers);
      if (result.blNo) void checkBlDuplicates([result.blNo], result.carrier ?? '');

      const found = Object.keys(filled).length + (result.containers.length ? 1 : 0);
      setStatusTone(found ? 'ok' : 'error');
      // บอกด้วยว่าใช้แบบร่างไหน ผู้ดูแลจึงรู้ว่ากรอบที่ตั้งไว้ทำงานจริง
      const byTemplate = result.templateName
        ? ` · แบบร่าง ${result.templateName} (${result.fromTemplate.length} ช่อง)`
        : '';
      setReadStatus(found
        ? `อ่านได้ ${found} รายการ${byTemplate}${result.carrier ? ` · สายเรือ ${result.carrier}` : ''}` +
          `${readContainers.length ? ` · ตู้ ${readContainers.length} ตู้` : ''}` +
          `${dupRemoved.length ? ` (ตัดเลขตู้ที่ซ้ำออก ${dupRemoved.length} แถว)` : ''}` +
          `${shipper ? ` · Shipper ${shipper.name}` : ''} — กรุณาตรวจทานก่อนบันทึก`
        : 'อ่านไฟล์ได้แต่ไม่พบข้อมูลที่รู้จัก กรุณากรอกเอง');

      /*
       * ยังขาดช่องสำคัญ — ลองชั้นที่ต้องใช้เซิร์ฟเวอร์ต่อ (OCR / AI)
       *
       * ชั้นพวกนั้นช้ากว่าและบางชั้นมีค่าใช้จ่าย จึงเรียกเฉพาะตอนจำเป็นจริง ๆ
       * ใบ PDF ปกติที่กรอบอ่านได้ครบอยู่แล้วจะไม่เข้าเงื่อนไขนี้เลย
       */
      const need = MUST_HAVE.filter((k) => !filled[k]
        && !(k === 'containers' && result.containers.length));
      if (need.length) {
        setReadStatus((s) => `${s}\nกำลังลองอ่านด้วย OCR / AI...`);
        const deeper = () => readDeeper(file, filled, result.containers.length > 0);
        if (queued) queued.runDeep(deeper); else await deeper();
      }
      return found > 0;
    } catch (error) {
      setStatusTone('error');
      setReadStatus(`อ่านไฟล์ไม่สำเร็จ: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  /**
   * ชั้นที่ต้องใช้เซิร์ฟเวอร์ — OCR สำหรับไฟล์สแกน และ AI สำหรับใบที่รูปแบบยังไม่เคยเจอ
   *
   * ส่งค่าที่อ่านได้แล้วไปด้วย เซิร์ฟเวอร์จะเติมเฉพาะช่องที่ยังว่าง
   * ไม่ทับของที่กรอบอ่านมาแล้ว เพราะกรอบแม่นกว่าเสมอ
   * และไม่ทับช่องที่คนกรอกเองไปแล้วระหว่างรอ
   *
   * ชั้นนี้ล้มก็ไม่เป็นไร ค่าที่อ่านได้ก่อนหน้ายังอยู่ครบ แค่บอกให้รู้ว่าลองแล้วไม่ได้
   */
  async function readDeeper(
    file: File, have: Record<string, string>, haveContainers: boolean,
  ) {
    // รอคิวอยู่แล้วใบนี้ถูกบันทึกหรือเอาออกไปก่อน ไม่ต้องเสียค่าอ่าน
    if (!aliveRef.current) return;
    try {
      const body = new FormData();
      body.append('file', file);
      body.append('have', JSON.stringify(haveContainers ? { ...have, containers: ['x'] } : have));

      const response = await fetch('/api/read-arrival', { method: 'POST', body });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        setReadStatus((s) => `${s.split('\n')[0]}\n(ลอง OCR/AI แล้วไม่สำเร็จ: ${data?.detail ?? 'ไม่ทราบสาเหตุ'})`);
        return;
      }

      const got = data.values as Record<string, unknown>;
      const added: string[] = [];

      const scalars = ['blNo', 'blType', 'vessel', 'voyage', 'eta', 'grossWeight', 'unitAmount', 'portOfLoading'] as const;
      const extra: Record<string, string> = {};
      for (const k of scalars) {
        const v = typeof got[k] === 'string' ? String(got[k]) : '';
        if (v && !have[k] && !typed(k)) { extra[k] = v; added.push(k); }
      }
      if (Object.keys(extra).length) setParsed((p) => ({ ...p, ...extra }));
      if (extra.portOfLoading) setOriginPort((cur) => cur || extra.portOfLoading);
      if (extra.grossWeight) setWeight((cur) => cur || extra.grossWeight);

      if (typeof got.blNo === 'string' && got.blNo && !have.blNo) {
        setBlRows((rows) => [{ ...rows[0], blNo: rows[0].blNo || String(got.blNo) }, ...rows.slice(1)]);
      }
      if (typeof got.shipperName === 'string' && got.shipperName) {
        const match = matchShipper(got.shipperName, options.shippers);
        if (match) {
          setBlRows((rows) => (rows[0].shipperId ? rows : [{
            ...rows[0], shipperId: match.id, shipperName: match.name,
          }, ...rows.slice(1)]));
          added.push('shipper');
        }
      }

      const containers = Array.isArray(got.containers) ? got.containers as string[] : [];
      if (containers.length && !haveContainers) {
        setContainerRows((rows) => (rows.some((r) => r.containerNo.trim()) ? rows : containers.map((c) => ({
          containerNo: c, containerType: defaults.containerType,
        }))));
        added.push(`ตู้ ${containers.length} ตู้`);
      }

      // บอกให้ชัดว่าค่าพวกนี้มาจากการเดาของเครื่อง ต้องตรวจให้ดีกว่าปกติ
      const from = (data.layers as Array<{ label: string; error?: string }> | undefined)
        ?.filter((l) => !l.error).map((l) => l.label).join(' + ') || 'OCR/AI';
      const cost = Number(data.baht) > 0 ? ` · ~${Number(data.baht).toFixed(2)} บาท` : '';
      setReadStatus((s) => `${s.split('\n')[0]}\n${added.length
        ? `${from} เติมให้อีก ${added.length} ช่อง${cost} — ค่าจากเครื่องอ่าน ควรตรวจทุกช่องก่อนบันทึก`
        : `ลอง ${from} แล้วยังไม่พบข้อมูลเพิ่ม${cost} กรุณากรอกเอง`}`);
    } catch (error) {
      setReadStatus((s) => `${s.split('\n')[0]}\n(ลอง OCR/AI แล้วไม่สำเร็จ: ${
        error instanceof Error ? error.message : String(error)})`);
    }
  }

  /**
   * คนกรอกช่องนี้เองไปแล้วหรือยัง — ช่องพวกนี้ไม่ได้ถือค่าใน state จึงดูจากฟอร์มตรง ๆ
   * BL TYPE มีค่าตั้งต้น SWB เสมอ จึงนับว่าแก้แล้วเมื่อไม่ใช่ค่านั้น
   */
  const typed = (name: string) => {
    const el = formRef.current?.elements.namedItem(name);
    const value = el instanceof HTMLInputElement || el instanceof HTMLSelectElement ? el.value.trim() : '';
    return Boolean(value) && !(name === 'blType' && value === 'SWB');
  };

  /** บอกข้อผิดพลาดที่หัวฟอร์ม แล้วเลื่อนขึ้นไปให้เห็น เพราะปุ่มบันทึกอยู่ล่างสุด */
  const fail = (message: string) => {
    setFormError(message);
    formRef.current?.scrollIntoView({ block: 'start' });
  };

  /** ถามเซิร์ฟเวอร์ว่าเลข BL ซ้ำกับงานไหน แล้วขึ้นเตือนใต้ช่อง (SEALS ไม่เตือน) */
  async function checkBlDuplicates(blNos: string[], line = shipline) {
    const list = blNos.map((b) => b.trim()).filter(Boolean);
    if (!list.length) { setBlDuplicates([]); return []; }
    try {
      const found = await findDuplicateBls(list, line);
      setBlDuplicates(found);
      return found;
    } catch {
      return [];
    }
  }

  /** ล้างทุกอย่างให้พร้อมคีย์ใบถัดไป โดยไม่ต้องเปลี่ยนหน้า */
  function resetForNext(jobNo: string) {
    setSaved(jobNo);
    setFormError('');
    setBlDuplicates([]);
    setBlRows([{ blNo: '', shipperId: '', shipperName: '' }]);
    setContainerRows([{ containerNo: '', containerType: defaults.containerType }]);
    setPersonId('');
    setRefused([]);
    // ช่องพวกนี้ถือค่าใน state การเปลี่ยน key จึงไม่ล้างให้ ต้องคืนค่าตั้งต้นเอง
    setJobTypeId(defaults.jobTypeId ?? '');
    setNotifyId(defaults.notifyId ?? '');
    setConsigneeId(defaults.consigneeId ?? '');
    setProduct(DEFAULT_PRODUCT);
    setShipline('');
    setWeight('');
    setOriginPort('');
    setParsed({});
    setReadStatus('ยังไม่ได้อ่านไฟล์');
    setStatusTone('');
    setPickedFile(null);
    setTrimmedFile(null);
    setPageInfo(null);
    setDroppedPages([]);
    setShowPreview(false);
    setFormKey((n) => n + 1);
  }

  const boxCount = containerRows.filter((r) => r.containerNo.trim()).length;
  const boxWeight = averageWeight(weight, boxCount);

  const dupContainerSet = new Set(duplicateContainers(containerRows.map((r) => r.containerNo)));

  return (
    <>
    <form
      key={formKey}
      ref={formRef}
      /*
       * ใช้ onSubmit ไม่ใช้ action เพราะ React ล้างช่องที่ไม่ได้ถือค่าใน state กลับเป็นค่าที่อ่านได้
       * ทุกครั้งที่ action จบ — บันทึกไม่ผ่านแล้วค่าที่แก้ไว้ (เรือ ETA น้ำหนัก ฯลฯ) จะหายเงียบ ๆ
       */
      onSubmit={(e) => {
        e.preventDefault();
        const formData = new FormData(e.currentTarget);
        formData.set('blRows', JSON.stringify(blRows));
        formData.set('containerRows', JSON.stringify(containerRows));
        // ตัดหน้าแล้วให้ส่งตัวที่ตัดแล้วขึ้นไปแทนต้นฉบับที่ยังอยู่ในช่องเลือกไฟล์
        const upload = trimmedFile ?? queued?.file;
        if (upload) formData.set('file', upload);

        // ตู้เดียวกันอยู่สองแถวในงานเดียวไม่ได้ — หยุดก่อนส่ง แถวที่ซ้ำขึ้นสีแดงให้แล้ว
        const dup = duplicateContainers(containerRows.map((r) => r.containerNo));
        if (dup.length) {
          fail(`เลขตู้ซ้ำกัน: ${dup.join(', ')} — ลบแถวที่ซ้ำก่อนบันทึก`);
          return;
        }
        setFormError('');

        startTransition(async () => {
          /*
           * เลข BL ซ้ำกับงานที่มีอยู่ — เตือนแล้วให้เลือกเอง เพราะบางครั้งตั้งใจรับซ้ำจริง
           * ยืนยันแล้วจึงส่ง allowDuplicateBl ให้เซิร์ฟเวอร์ปล่อยผ่าน
           */
          const found = await checkBlDuplicates(blRows.map((r) => r.blNo), String(formData.get('shipline') ?? ''));
          if (found.length) {
            const ok = window.confirm(
              `เลข BL นี้มีในระบบแล้ว: ${duplicateBlMessage(found)}\n\nต้องการบันทึกเป็นงานใหม่อีกงานหรือไม่`,
            );
            if (!ok) return;
            formData.set('allowDuplicateBl', '1');
          }
          let result: Awaited<ReturnType<typeof action>>;
          try {
            result = await action(formData);
          } catch (error) {
            // redirect ของ Next ต้องปล่อยผ่าน · ที่เหลือคือเน็ตหลุดหรือเซิร์ฟเวอร์ไม่ตอบ
            if (String((error as { digest?: unknown } | null)?.digest ?? '').startsWith('NEXT_')) throw error;
            fail('ส่งข้อมูลไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วกดบันทึกอีกครั้ง');
            return;
          }
          if (!result) return;
          if (typeof result === 'object') { fail(result.error); return; }
          if (queued) queued.onSaved(result); else resetForNext(result);
        });
      }}
      className={queued ? undefined : 'intake'}
    >
      {formError ? (
        <div className="alert-bar bad" role="alert">
          <span>{formError}</span>
          <button type="button" onClick={() => setFormError('')} aria-label="ปิดข้อความ">✕</button>
        </div>
      ) : null}
      {saved ? (
        <div className="alert-bar good" role="status">
          <span>SENT TO DRAFT: สร้างงาน {saved} แล้ว · ฟอร์มพร้อมคีย์ใบถัดไป</span>
          <button type="button" onClick={() => setSaved('')} aria-label="ปิดข้อความ">✕</button>
        </div>
      ) : null}
      <input type="hidden" name="sourceType" value={sourceType} />

      {queued ? null : (
        <>
          <div className="section-title">อัปโหลด {sourceType === 'AN' ? 'Arrival Notice' : 'Bill of Lading'}</div>
          <label className="drop-zone">
            เลือกไฟล์ PDF เพื่อให้ระบบอ่านข้อมูลให้อัตโนมัติ
            <input type="file" name="file" accept="application/pdf,.pdf" required
              onChange={(e) => void handleFile(e.target.files?.[0])} />
          </label>
        </>
      )}
      {/*
        ในคิวหลายไฟล์ อ่านได้ปกติไม่ต้องสรุป ค่าอยู่ในฟอร์มแล้ว (ทีมขอ)
        ขึ้นเฉพาะตอนกำลังอ่าน อ่านไม่ออก หรือมีค่าจาก OCR/AI ที่ต้องตรวจให้ดีกว่าปกติ
      */}
      {queued && statusTone === 'ok' ? (
        readStatus.includes('\n')
          ? <div className="read-status">{readStatus.slice(readStatus.indexOf('\n') + 1)}</div> : null
      ) : <div className={`read-status ${statusTone}`}>{readStatus}</div>}
      {pickedFile ? (
        <div className="file-bar">
          <span>
            {pageInfo && pageInfo.kept < pageInfo.total
              ? `ตัดเหลือ ${pageInfo.kept} จาก ${pageInfo.total} หน้า`
              : pageInfo
                ? `ใช้ทั้ง ${pageInfo.total} หน้า`
                : 'ยังไม่ได้ตรวจหน้า'}
          </span>
          <button type="button" className="button tiny" onClick={() => setShowPreview(true)}>
            ดูตัวอย่าง / ตัดหน้า
          </button>
        </div>
      ) : null}

      <div className="section-title">ข้อมูลจาก {sourceType === 'AN' ? 'Arrival Notice' : 'BL'}</div>
      {/* ลำดับช่องตามแบบที่ทีมวาด */}
      <div className="intake-fields">
      <div className="intake-grid">
        <Field label="JOB TYPE" size="s6">
          <select
            name="jobTypeId"
            value={jobTypeId}
            onChange={(e) => setJobTypeId(e.target.value)}
          >
            <Options list={options.jobTypes} nameOnly />
          </select>
          {/* บอกว่าทำไมประเภทถึงเปลี่ยนเอง ไม่งั้นผู้ใช้จะงงว่าใครแก้ */}
          {muoApplied ? (
            <small className="field-note">เปลี่ยนเป็น MUO ให้เพราะ notify ไม่ใช่ KOLA</small>
          ) : null}
        </Field>
        <Field label="PRODUCT" size="s6">
          <SearchText
            name="product"
            choices={options.products}
            value={product}
            onChange={(value) => {
              setProduct(value);
              setJobTypeId((cur) => applyMuoRule(notifyId, value, cur));
            }}
            placeholder="เลือกหรือพิมพ์ชื่อสินค้า"
          />
        </Field>

        <Field label="ETA" size="s3">
          <input name="eta" type="date" key={parsed.eta} defaultValue={parsed.eta ?? ''} />
        </Field>
        <Field label="SHIPLINE" size="s3">
          <SearchText
            name="shipline"
            choices={options.shiplines}
            value={shipline}
            onChange={setShipline}
            placeholder="เลือกหรือพิมพ์"
          />
        </Field>
        <Field label="VESSEL" size="s3">
          <input name="vessel" required key={parsed.vessel} defaultValue={parsed.vessel ?? ''} />
        </Field>
        <Field label="VOYAGE" size="s3">
          <input name="voyage" key={parsed.voyage} defaultValue={parsed.voyage ?? ''} />
        </Field>

        <Field label="PORT OF LOADING" size="s4">
          {/*
            * เมืองต้นทาง อ่านจากไฟล์ให้ก่อน แล้วเลือกจากรายการหรือพิมพ์เองก็ได้
            * กางรายการให้เห็นทั้งหมดตั้งแต่กดช่อง ไม่ต้องเดาว่าพิมพ์อะไรถึงจะขึ้น
            */}
          <SearchText
            name="originPort"
            choices={options.originPorts}
            value={originPort}
            onChange={setOriginPort}
            placeholder="เลือกหรือพิมพ์ เช่น NAGOYA"
          />
        </Field>
        <Field label="PORT OF DISCHARGE" size="s4">
          <select name="portId" defaultValue={defaults.portId ?? ''}>
            <Options list={options.ports} />
          </select>
        </Field>
        <Field label="PORT TERMINAL" size="s4">
          <select name="terminalId" defaultValue="">
            <option value="">— เลือก —</option>
            <Options list={options.terminals} />
          </select>
        </Field>

        <Field label="SHIPPER / B/L">
          <div className="repeat-list">
            {blRows.map((row, i) => (
              <div className="repeat-row" key={i}>
                <SearchSelect
                  choices={listOf('shippers')}
                  value={row.shipperId}
                  placeholder="พิมพ์ค้นหา Shipper"
                  onChange={(id) => {
                    const name = listOf('shippers').find((s) => s.id === id)?.name ?? '';
                    setBlRows((rows) => rows.map((r, j) => (j === i ? { ...r, shipperId: id, shipperName: name } : r)));
                  }}
                />
                <input
                  placeholder="BILL OF LADING NO."
                  value={row.blNo}
                  className={blDuplicates.some((d) => d.blNo.replace(/\s+/g, '').toUpperCase()
                    === row.blNo.replace(/\s+/g, '').toUpperCase()) ? 'is-dup' : undefined}
                  onChange={(e) =>
                    setBlRows((rows) => rows.map((r, j) => (j === i ? { ...r, blNo: e.target.value } : r)))}
                  onBlur={() => void checkBlDuplicates(blRows.map((r) => r.blNo))}
                />
                <button type="button" className="icon-button" title="ลบแถว"
                  onClick={() => setBlRows((rows) => (rows.length > 1 ? rows.filter((_, j) => j !== i) : rows))}>×</button>
              </div>
            ))}
          </div>
          {blDuplicates.length ? (
            <small className="dup-note">
              ⚠️ เลข BL ซ้ำกับงานที่มีอยู่: {duplicateBlMessage(blDuplicates)} · บันทึกได้ แต่ระบบจะถามยืนยันอีกครั้ง
            </small>
          ) : null}
          <div className="repeat-actions">
            <button type="button" className="button tiny"
              onClick={() => setBlRows((rows) => [...rows, { blNo: '', shipperId: '', shipperName: '' }])}>
              + เพิ่ม BL
            </button>
            {/* เพิ่มเสร็จเลือกให้ในแถวแรกที่ยังว่าง ไม่ต้องไปหาในรายการเอง */}
            {quickAdd('shippers', ({ id, name }) => setBlRows((rows) => {
              const at = rows.findIndex((r) => !r.shipperId);
              const target = at >= 0 ? at : rows.length - 1;
              return rows.map((r, i) => (i === target ? { ...r, shipperId: id, shipperName: name } : r));
            }))}
          </div>
        </Field>

        <Field label="CONSIGNEE" size="s6">
          <div className="field-with-add">
            <select name="consigneeId" value={consigneeId} onChange={(e) => setConsigneeId(e.target.value)}>
              {consigneeId ? null : <option value="">— เลือก —</option>}
              <Options list={listOf('consignees')} />
            </select>
            {quickAdd('consignees', ({ id }) => setConsigneeId(id))}
          </div>
        </Field>
        <Field label="NOTIFY PARTY" size="s6">
          <div className="field-with-add">
            <select
              name="notifyPartyId"
              value={notifyId}
              onChange={(e) => {
                setNotifyId(e.target.value);
                setJobTypeId((cur) => applyMuoRule(e.target.value, product, cur));
              }}
            >
              {notifyId ? null : <option value="">— เลือก —</option>}
              <Options list={listOf('notify')} />
            </select>
            {quickAdd('notify', ({ id, name }) => {
              setNotifyId(id);
              setJobTypeId((cur) => applyMuoRule(id, product, cur, name));
            })}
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
              onChange={setPersonId}
            />
            {quickAdd('people', ({ id }) => setPersonId(id))}
          </div>
        </Field>
        <Field label="WEIGHT (KG) น้ำหนักรวม" size="s3">
          <input name="grossWeight" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} />
        </Field>
        <Field label="QUANTITY" size="s4">
          <div className="qty-pair">
            <input name="unitAmount" type="number" step="any" key={parsed.unitAmount} defaultValue={parsed.unitAmount ?? ''} />
            <select name="packageType" defaultValue={defaults.packageType}>
              {options.packageTypes.map((o) => <option key={o.id} value={o.name}>{o.name}</option>)}
            </select>
          </div>
        </Field>

        <Field label="CONTAINER NO. · ขนาดตู้ · น้ำหนักเฉลี่ยต่อตู้ (KG)">
          <div className="repeat-list">
            {containerRows.map((row, i) => (
              <div className="repeat-row container" key={i}>
                <input
                  placeholder="CONTAINER NO."
                  value={row.containerNo}
                  // ตู้ที่ซ้ำกับแถวอื่นขึ้นกรอบแดงทันที ไม่ต้องรอกดบันทึก
                  className={dupContainerSet.has(normalizeContainerNo(row.containerNo)) ? 'is-dup' : undefined}
                  onChange={(e) =>
                    setContainerRows((rows) => rows.map((r, j) => (j === i ? { ...r, containerNo: e.target.value } : r)))}
                />
                <select
                  value={row.containerType}
                  onChange={(e) =>
                    setContainerRows((rows) => rows.map((r, j) => (j === i ? { ...r, containerType: e.target.value } : r)))}
                >
                  {options.containerTypes.map((o) => <option key={o.id} value={o.name}>{o.name}</option>)}
                </select>
                {/* คิดจากน้ำหนักรวม ÷ จำนวนตู้ที่กรอกเลขแล้ว — เซิร์ฟเวอร์คิดซ้ำด้วยสูตรเดียวกันตอนบันทึก */}
                <input
                  readOnly
                  aria-label="น้ำหนักเฉลี่ยต่อตู้"
                  title="น้ำหนักรวม ÷ จำนวนตู้"
                  placeholder="น้ำหนักเฉลี่ย"
                  value={row.containerNo.trim() ? boxWeight : ''}
                />
                <button type="button" className="icon-button" title="ลบแถว"
                  onClick={() => setContainerRows((rows) => (rows.length > 1 ? rows.filter((_, j) => j !== i) : rows))}>×</button>
              </div>
            ))}
          </div>
          {dupContainerSet.size ? (
            <small className="dup-note bad">เลขตู้ซ้ำกัน: {[...dupContainerSet].join(', ')} — ตู้หนึ่งอยู่ได้แถวเดียว</small>
          ) : null}
          <button type="button" className="button tiny"
            onClick={() => setContainerRows((rows) => [...rows, { containerNo: '', containerType: defaults.containerType }])}>
            + เพิ่มตู้
          </button>
        </Field>

        <Field label="DEM FREE (วัน)" size="s3">
          <input name="demDays" type="number" min={0} placeholder="N/A" defaultValue={defaults.demDays} />
        </Field>
        <Field label="DET FREE (วัน)" size="s3">
          <input name="detDays" type="number" min={0} placeholder="N/A" defaultValue={defaults.detDays} />
        </Field>
        {/* ใบ AN ไม่มีช่อง BL TYPE ให้กรอก (ทีมขอ) — ส่งค่าที่อ่านได้ไปตามเดิม แก้ได้ที่แผงแก้ข้อมูล BL */}
        {sourceType === 'AN' ? <input type="hidden" name="blType" value={parsed.blType ?? 'SWB'} /> : (
          <Field label="BL TYPE" size="s3">
            <select name="blType" key={parsed.blType} defaultValue={parsed.blType ?? 'SWB'}>
              {['SWB', 'OBL', 'S', 'TWB', 'HBL', 'MBL', 'Original'].map((v) => <option key={v}>{v}</option>)}
            </select>
          </Field>
        )}
      </div>
      </div>

      <div className="notice">
        ตู้ {boxCount} ตู้ ·
        BL {blRows.filter((r) => r.blNo.trim()).length} ฉบับ ·
        กดบันทึก 1 ครั้ง = Job No. ใหม่ 1 เลข
      </div>

      <div className="form-actions">
        {/* อยู่ในแถบปุ่มที่ติดท้ายจอ — ต้องเห็นว่าทำไมกดบันทึกไม่ได้โดยไม่ต้องเลื่อนหา */}
        {refused.length ? (
          <div className="dup-note bad" role="alert">
            ✗ ไม่ผ่านการอนุมัติ: {refused.join(', ')} — เลือกชื่ออื่นในช่องที่ว่างไว้
          </div>
        ) : null}
        {waitingNames.length ? (
          <div className="dup-note name-wait" role="status">
            <span>
              ⏳ รอ Senior หรือ Head Officer อนุมัติ: {waitingNames.join(', ')} — ยังบันทึกงานไม่ได้
              อย่าปิดหน้านี้ ข้อมูลที่กรอกจะหาย · อนุมัติแล้วปุ่มบันทึกจะกดได้เอง
            </span>
            {queued && !queued.last ? (
              <button type="button" className="button tiny" onClick={queued.onLater}>ทำใบอื่นก่อน</button>
            ) : null}
          </div>
        ) : approvedNames.length ? (
          <div className="name-clear" role="status">✓ อนุมัติแล้ว: {approvedNames.join(', ')}{refused.length ? '' : ' — บันทึกงานได้'}</div>
        ) : null}
        <button className="button primary" type="submit" disabled={pending || waitingNames.length > 0}>
          {pending ? 'กำลังบันทึก...' : waitingNames.length ? 'รออนุมัติชื่อก่อนบันทึก' : queued && !queued.last ? 'SENT TO DRAFT → ใบถัดไป' : 'SENT TO DRAFT'}
        </button>
      </div>
    </form>

    {showPreview && pickedFile && (queued?.active ?? true) ? (
      <PdfPageTrimmer
        file={pickedFile}
        initialDropped={droppedPages}
        title={`ตัวอย่าง ${sourceType === 'AN' ? 'ARRIVAL NOTICE' : 'BILL OF LADING'}`}
        onClose={() => setShowPreview(false)}
        // ตัดเสร็จแล้วไม่ปิดแผง คนกรอกยังต้องเปิดเอกสารดูไปกรอกไป
        onApply={(trimmed, kept, total, dropped) => {
          setTrimmedFile(trimmed);
          setPageInfo({ kept, total });
          setDroppedPages(dropped);
        }}
      />
    ) : null}
    </>
  );
}

/** size — ความกว้างในแถว 12 ส่วน (ดู .intake-grid) ไม่ระบุ = เต็มแถว */
function Field({ label, size = '', children }: { label: string; size?: 's3' | 's4' | 's5' | 's6' | ''; children: React.ReactNode }) {
  return (
    <div className={`extract-field ${size}`}>
      <div className="extract-label">{label}</div>
      <div className="extract-control">{children}</div>
    </div>
  );
}

/** รายการจากเซิร์ฟเวอร์ต่อด้วยรายการที่เพิ่งเพิ่มซึ่งยังไม่อยู่ในนั้น */
function withAdded(list: Option[], added: Option[]) {
  return [...list, ...added.filter((a) => !list.some((o) => o.id === a.id))];
}

/** nameOnly — JOB TYPE แสดงชื่อเต็มอย่างเดียว ไม่มีรหัสย่อ */
function Options({ list, nameOnly = false }: { list: Option[]; nameOnly?: boolean }) {
  return (
    <>
      {list.map((o) => (
        <option key={o.id} value={o.id}>
          {nameOnly ? o.name : choiceLabel(o)}
        </option>
      ))}
    </>
  );
}
