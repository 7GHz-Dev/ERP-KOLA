import { requireUserReady } from '@/lib/auth';
import { col, readParams } from '@/lib/columns';
import { JobTable, Tabs, FileChip, type Column } from '@/components/JobTable';
import { RequestEditButton, UploadForm } from '@/components/ActionForms';
import { DoRowForm } from '@/components/DoRowForm';
import { DoFillBoard } from '@/components/DoFillBoard';
import { BulkBar, PickAllBox, PickBox } from '@/components/BulkBar';
import { VesselFilter } from '@/components/VesselFilter';
import { canEditBlAtDo } from '@/lib/do-letter';
import { sendDoHandoffMany } from '@/lib/actions/jobs';
import { isPartnerRelease } from '@/lib/job-types';
import { isShipmePartner } from '@/lib/partner-message';
import { fahDoVessels, listJobs, QUEUE, type JobRow } from '@/lib/queries/jobs';
import { listMaster } from '@/lib/queries/master';
import { doHandoffSavedAt, doHandoffSentAt, queueCounts } from '@/lib/queries/dashboard';
import { formatDate } from '@/lib/format';
import { freeUrgency, storageLastDate } from '@/lib/free-time';
import { todayBangkok } from '@/lib/haul-risk';

export const dynamic = 'force-dynamic';
const TABS = [
  // แท็บแรก = หน้าที่เปิดมาเจอ — เฉพาะงานที่ Head Officer อัปเดต Surrender เป็น "เคลียร์แล้ว" (หน้า Upload cargo Invoice)
  { key: 'cleared', label: 'Surrender แล้ว' },
  { key: 'wait', label: 'รอ Surrender' },
  { key: 'sent', label: 'ส่ง Partner แล้ว' },
] as const;
const SEARCH_KEYS = ['shipper', 'blNo', 'consignee', 'vessel'];

export default async function FahDoPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireUserReady(['FAH']);
  const params = readParams(await searchParams, SEARCH_KEYS);
  const { search, carry, one } = params;
  const tab = TABS.find((t) => t.key === one('tab'))?.key ?? 'cleared';
  const view = tab === 'wait' ? 'uncleared' : tab;
  // หน้านี้ทำงานไล่จากงานที่ ETA ใกล้ที่สุดก่อน จึงเรียงน้อยไปมากเป็นค่าตั้งต้น
  const sortBy = params.sortBy ?? 'eta';
  const sortDir = params.sortBy ? params.sortDir : 'asc';

  const [{ rows, total }, portRows, originPortRows, terminalRows, partnerRows, vessels, counts] = await Promise.all([
    listJobs({ where: QUEUE.fahDo(view), search, sortBy, sortDir }),
    listMaster('ports'),
    // ท่าต้นทางเป็นรายการให้เลือก แต่พิมพ์ค่าที่ไม่มีในรายการได้ด้วย
    listMaster('originPorts'),
    listMaster('terminals'),
    listMaster('partners'),
    // เที่ยวที่ยังมีงานค้างในแท็บนั้น · แท็บที่ส่งแล้วใช้เที่ยวที่ยังมีงานรอส่งทั้งหมด
    fahDoVessels(view === 'sent' ? 'wait' : view),
    queueCounts({ cleared: QUEUE.fahDo('cleared'), wait: QUEUE.fahDo('uncleared') }),
  ]);
  const active = (list: typeof portRows) =>
    list.filter((p) => p.isActive).map((p) => ({ id: p.id, code: p.code, name: p.name }));
  const ports = active(portRows);
  const originPorts = active(originPortRows);
  const terminals = active(terminalRows);
  const partners = active(partnerRows);
  /*
   * ค่าเริ่มต้นของงานที่ยังไม่ได้เลือก — เกือบทุกงานเข้าแหลมฉบังและใช้ SHIPME
   * จับจาก Master Data ด้วยรหัส/ชื่อ ไม่ผูก id ตรง ๆ เผื่อ Master Data ถูกสร้างใหม่
   */
  const defaultPortId =
    ports.find((p) => p.code === 'THLCH')?.id
    ?? ports.find((p) => /แหลมฉบัง|laem\s*chabang/i.test(p.name))?.id
    ?? null;
  // SHIPME = Partner พื้นฐานของงาน MU (MSFZ)
  const defaultPartnerId =
    partners.find((p) => isShipmePartner(p.name))?.id ?? null;
  /*
   * งาน MUO — Partner ภายนอก (KMW · A&M …) เป็นคนปล่อยของ ซึ่งคือบริษัทเดียวกับ Notify Party ของงาน
   * ตั้งค่าเริ่มต้นเป็น Partner ชื่อเดียวกับ Notify Party ไม่ใช่ SHIPME · ไม่เจอก็ปล่อยว่างให้ FAH เลือกเอง
   * งานอื่นคืน undefined = ใช้ค่าเริ่มต้นของหน้า (SHIPME)
   */
  const partnerDefaultFor = (r: JobRow): string | null | undefined => {
    if (!isPartnerRelease(r.jobTypeCode)) return undefined;
    const notify = (r.notifyName ?? '').trim().toUpperCase();
    return partners.find((p) => p.name.trim().toUpperCase() === notify)?.id ?? null;
  };
  const [sentMap, savedMap] = await Promise.all([doHandoffSentAt(rows.map((r) => r.id)), doHandoffSavedAt(rows.map((r) => r.id))]);
  const today = todayBangkok();
  // แถบ Urgent สีแดงบนหัวตารางเอาออกแล้ว (ทีมขอ) — ยังเห็น Urgent ที่คอลัมน์ Last STORAGE date ของแต่ละแถว
  const sent = tab === 'sent';

  const columns: Column[] = [
    ...(sent ? [] : [{
      label: '', kind: 'actions' as const, className: 'col-pick',
      header: <PickAllBox />,
      render: (r: JobRow) => <PickBox id={r.id} />,
    }]),
    col.shipper(), col.blNo(), col.consignee(),
    /*
     * เรือ/เที่ยว — มีไว้ดูว่าแถวไหนเป็นของเที่ยวไหน
     * การกรองอยู่ที่ dropdown เหนือตาราง ไม่ใช่ช่องพิมพ์ในหัวคอลัมน์
     * เพราะชื่อเรือพิมพ์ผิดง่ายและเลือกจากรายการที่มีอยู่จริงแม่นกว่า
     */
    { ...col.vessel(), searchKey: undefined, searchHint: undefined },
    // แท็บนี้มีทั้ง "รอตรวจ" และ "มีปัญหา" จึงบอกไว้ว่าใบไหนเป็นแบบไหน
    ...(tab === 'wait' ? [col.surrender()] : []),
    col.lastDem(),
    {
      /*
       * Storage free time — นับ ETA เป็นวันที่ 1 (ตั้งต้น 3 วัน) · Last Date = วันที่เริ่มมีค่าใช้จ่าย
       * เหลือ ≤ 1 วันขึ้น Urgent สีแดง ให้รีบส่ง Partner / ลากตู้ก่อนเกิดค่าฝาก
       */
      label: 'Last STORAGE date', kind: 'wrap', sortKey: 'eta',
      render: (r) => {
        const last = storageLastDate(r.eta, r.storageFreeDays);
        const u = freeUrgency(last, today);
        if (!last) return '-';
        return (
          <span className="haul-port">
            <span>{formatDate(last)} <small>({r.storageFreeDays} วัน)</small></span>
            {u && u.level !== 'ok' ? <span className="badge rejected">{u.text}</span> : <small>{u?.text}</small>}
          </span>
        );
      },
    },
    {
      // ชื่อไฟล์อยู่คนละบรรทัดกับปุ่ม ช่องจึงแคบลงและชื่อยาวขึ้นบรรทัดใหม่ได้
      label: 'Invoice DO', kind: 'wrap', className: 'col-file',
      render: (r) => (isPartnerRelease(r.jobTypeCode) ? (
        // MUO ไม่ต้องใช้ Invoice DO — Partner ภายนอกแลก DO เอง ไม่มียอดค่าแลกให้เราตั้งเบิก
        <span className="badge neutral" title="งาน MUO — Partner แลก DO เอง">ไม่ต้องใช้ (MUO)</span>
      ) : (
        <div className="file-cell">
          <FileChip file={r.currentFiles?.INVOICE_DO} />
          {/*
            ส่ง Partner แล้วล็อกไว้ ต้องขออนุมัติก่อนจึงแก้ได้

            อัปหรือเปลี่ยนไฟล์เสร็จให้กลับมาที่หน้าเดิมพร้อม ?fill=<งาน>
            แผงกรอกคู่กับไฟล์จะเปิดให้เอง ได้กรอกต่อทันทีโดยไม่ต้องกดปุ่มอีกที
            ไม่ใช้แผงดูไฟล์ปกติ เพราะแผงของหน้านี้แสดงไฟล์อยู่แล้ว
          */}
          {sent ? null : (
            <UploadForm
              jobId={r.id}
              category="INVOICE_DO"
              thenOpen={`/fah/do?${new URLSearchParams({ ...carry, tab, fill: r.id })}`}
              label={r.currentFiles?.INVOICE_DO ? 'เปลี่ยนไฟล์' : 'อัปโหลด'}
            />
          )}
        </div>
      )),
    },
    {
      /*
       * ฝั่งรอส่งกรอกในแผงซ้ายคู่กับไฟล์ ตารางจึงเหลือไว้อ่านอย่างเดียว
       * เดิมยัดสี่ช่องกับสองปุ่มไว้ในเซลล์เดียวจนซ้อนกันสามบรรทัด
       * และพอเปิดไฟล์ดูยอดก็บังตารางอีก กรอกไปดูไปไม่ได้สักทาง
       *
       * ฝั่งที่ส่งแล้วยังเป็นแผงอ่านค่าแบบเดิม เพราะแก้อะไรไม่ได้อยู่แล้ว
       */
      label: 'ETA official · POL · Port · Terminal · Partner', kind: 'wrap',
      render: (r) => (
        <DoRowForm
          readOnly
          jobId={r.id}
          eta={r.eta}
          originPort={r.originPort}
          portId={r.portId ?? defaultPortId}
          terminalId={r.terminalId}
          partnerName={r.releasePartner}
          defaultPartnerId={partnerDefaultFor(r) === undefined ? defaultPartnerId : partnerDefaultFor(r)}
          ports={ports}
          originPorts={originPorts}
          terminals={terminals}
          partners={partners}
          sentAt={sentMap.get(r.id) ?? null}
          blNo={r.blNo}
          canEditBl={canEditBlAtDo(r.shipline)}
          demDays={r.demDays}
          detDays={r.detDays}
          storageFreeDays={r.storageFreeDays}
          combined={r.demDetCombined}
          today={today}
        />
      ),
    },
    // แถบรอส่งไม่ต้องมีคอลัมน์นี้ จะได้ไม่เหลือช่องว่างเปล่า ๆ ทั้งตาราง
    ...(sent
      ? [{
          label: 'จัดการ', kind: 'actions' as const,
          render: (r: JobRow) => <RequestEditButton jobId={r.id} />,
        }]
      : [{
          /*
           * ปุ่มเปิดแผงกรอกคู่กับไฟล์
           * เป็นปุ่มเปล่า ๆ ที่ตารางเรนเดอร์ฝั่งเซิร์ฟเวอร์ได้ ส่วนตัวจัดการคลิก
           * อยู่ที่ DoFillBoard ซึ่งดักจาก data-fill-job ที่ชั้นนอกทีเดียว
           */
          label: 'กรอกข้อมูล', kind: 'actions' as const,
          render: (r: JobRow) => (
            <button type="button" className="button tiny fill-open" data-fill-job={r.id}>
              กรอกข้อมูล
            </button>
          ),
        }]),
  ];

  const table = (
    <JobTable
      basePath="/fah/do"
      columns={columns}
      rows={rows} total={total} carry={{ ...carry, tab }} sortBy={sortBy} sortDir={sortDir}
      empty={sent ? 'ยังไม่มีงานที่ส่ง Partner แล้ว'
        : tab === 'cleared' ? 'ไม่มีงานที่ Surrender เคลียร์แล้วรอส่ง Partner' : 'ไม่มีงานรอ Surrender'}
      hint={sent
        ? 'ขอแก้ไขได้ที่ปุ่มท้ายแถว'
        : `${tab === 'wait' ? 'กรอกและบันทึกไว้ก่อนได้ · ส่ง Partner ได้เมื่อ Surrender เคลียร์แล้ว · ' : ''}กดปุ่ม "กรอกข้อมูล" เพื่อเปิดแผงกรอกคู่กับ Invoice DO · ดับเบิลคลิกที่แถวเพื่อดูสรุปงาน · อัปไฟล์แล้วแผงเปิดให้เอง`}
    />
  );

  return (
    <>
      <div className="page-head">
        <h1>Upload Invoice of D/O</h1>
        <p>อัป Invoice DO แล้วกรอกคู่กับไฟล์: ETA official (ขึ้น OFC) · Port of Loading · Port · Terminal · Partner · DEM / DET (บังคับก่อนส่ง) · Storage free time (ตั้งต้น 3 วัน นับ ETA เป็นวันที่ 1)</p>
      </div>
      {/* Head Officer เป็นคนอัปเดต Surrender จากอีกเครื่อง — กดแท็บแล้วต้องได้รายการล่าสุด */}
      <Tabs basePath="/fah/do" prefetch={false}
        items={TABS.map((t) => (t.key === 'sent' ? t : { ...t, count: counts[t.key] }))} active={tab} carry={carry} />

      {/*
        กรองทั้งตารางด้วยเรือ/เที่ยว — เลือกจากรายการที่ยังมีงานค้างจริง
        อยู่เหนือตารางเพราะกรองทั้งหน้า ไม่ใช่ค้นเฉพาะคอลัมน์เดียวแบบช่องในหัวตาราง
      */}
      <VesselFilter
        options={vessels}
        value={one('vessel')}
        basePath="/fah/do"
        carry={{ ...carry, tab }}
      />
      {sent ? table : (
        <DoFillBoard
          jobs={rows.map((r) => ({
            id: r.id,
            jobNo: r.jobNo,
            blNo: r.blNo,
            consigneeName: r.consigneeName,
            eta: r.eta,
            originPort: r.originPort,
            portId: r.portId,
            terminalId: r.terminalId,
            releasePartner: r.releasePartner,
            invoiceFileId: r.currentFiles?.INVOICE_DO?.id ?? null,
            invoiceFileName: r.currentFiles?.INVOICE_DO?.fileName ?? null,
            canEditBl: canEditBlAtDo(r.shipline),
            noInvoiceDo: isPartnerRelease(r.jobTypeCode),
            defaultPartnerId: partnerDefaultFor(r),
            surrenderCleared: r.surrenderStatus === 'CLEARED',
            demDays: r.demDays,
            detDays: r.detDays,
            storageFreeDays: r.storageFreeDays,
            demDetCombined: r.demDetCombined,
            transportDate: r.transportDate,
          }))}
          ports={ports}
          originPorts={originPorts}
          terminals={terminals}
          partners={partners}
          defaultPortId={defaultPortId}
          defaultPartnerId={defaultPartnerId}
          sentAt={Object.fromEntries(sentMap)}
          savedAt={Object.fromEntries(savedMap)}
          openFor={one('fill') || null}
          queue={one('fq') ? one('fq').split(',') : undefined}
          openKey={one('n')}
        >
          {/*
            ติ๊กหลายงานแล้วกรอกต่อกันในแผงเดียว (ก่อนหน้า/ถัดไป)
            หรือส่ง Partner ทีเดียว — ส่งเฉพาะงานที่บันทึกข้อมูลบังคับครบแล้ว งานที่ขาดข้ามไปพร้อมบอกว่าขาดอะไร
            แท็บ "รอ Surrender" กรอกไว้ก่อนได้อย่างเดียว ไม่มีปุ่มส่ง · key = เปลี่ยนแท็บแล้วไม่พารายการที่ติ๊กจากแท็บก่อนไปด้วย
          */}
          <BulkBar key={tab} idName="jobIds"
            action={tab === 'cleared' ? sendDoHandoffMany : undefined}
            label="ส่ง Partner {n} รายการ"
            confirmText={'ส่งข้อมูลให้ Partner {n} รายการใช่ไหม\n\nส่งเฉพาะงานที่บันทึก ETA · Port of Loading · Partner · DEM / DET ครบแล้ว\nงานที่ยังขาดข้อมูลจะข้ามไปและแจ้งให้ทราบ'}
            open={{ label: '✎ กรอกข้อมูล {n} รายการ', href: `/fah/do?${new URLSearchParams({ ...carry, tab })}&fill={first}&fq={ids}&n={t}` }}>
            {table}
          </BulkBar>
        </DoFillBoard>
      )}
    </>
  );
}
