import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { db } from '@/db';
import { formatDate } from '@/lib/format';
import { approvals, files, jobs, masterRecords } from '@/db/schema';
import { MAX_ROWS } from '@/lib/table-filter';
import { PARTNER_RELEASE_JOB_TYPE } from '@/lib/job-types';
import { OTHER_CARGO_TYPES } from '@/lib/other-cargo';
import { periodRange, type Period, type PeriodCount } from '@/lib/eta-period';

/**
 * ตัวดึงรายการงานกลางที่ทุกหน้าใช้ร่วมกัน
 *
 * ระบบเดิมแต่ละหน้าดึงข้อมูลทั้งระบบมาแล้วกรองในเบราว์เซอร์
 * ตรงนี้ให้ Postgres กรอง เรียง และนับให้ในรอบเดียว หน้าไหนต้องการอะไรก็ส่งเงื่อนไขเข้ามา
 */

export type JobFilter = {
  archived?: boolean;
  where?: (ctx: JoinContext) => (SQL | undefined)[];
  search?: Record<string, string>;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
};

/** มุมมองของคิว Upload Invoice of D/O (ดู QUEUE.fahDo) */
export type FahDoView = 'cleared' | 'uncleared' | 'wait' | 'sent';

export type JoinContext = {
  an: ReturnType<typeof latestApproval>;
  fn: ReturnType<typeof latestApproval>;
};

/** สถานะอนุมัติล่าสุดของแต่ละงาน ให้ Postgres หาด้วย DISTINCT ON ซึ่งใช้ index ได้ */
export function latestApproval(type: 'AN' | 'FN') {
  return db
    .selectDistinctOn([approvals.jobId], {
      jobId: approvals.jobId,
      status: approvals.status,
      id: approvals.id,
      reason: approvals.reason,
    })
    .from(approvals)
    .where(eq(approvals.approvalType, type))
    .orderBy(approvals.jobId, desc(approvals.requestedAt))
    .as(`latest_${type.toLowerCase()}`);
}

const SORTABLE: Record<string, AnyPgColumn | SQL> = {
  jobNo: jobs.jobNo,
  blNo: jobs.blNo,
  eta: jobs.eta,
  doExchangedAt: jobs.doExchangedAt,
  doCompletedAt: jobs.doCompletedAt,
  doClaimedAt: jobs.doClaimedAt,
  // เวลาที่รายการเข้าคิวแลก DO — เป็นนิพจน์ ไม่ใช่คอลัมน์ตรง ๆ จึงเรียงด้วย SQL เดียวกัน
  arrivedAt: sql`least(${jobs.eofficeSentAt}, handoff.sent_at)`,
  demDays: jobs.demDays,
  detDays: jobs.detDays,
  draftRefNo: jobs.draftRefNo,
  vessel: jobs.vessel,
  voyage: jobs.voyage,
  createdAt: jobs.createdAt,
};

const SEARCHABLE: Record<string, (value: string) => SQL> = {
  jobNo: (v) => ilike(jobs.jobNo, `%${v}%`),
  blNo: (v) => ilike(jobs.blNo, `%${v}%`),
  /*
   * ค้นชื่อเรือกับเที่ยวเรือต่อกันเป็นข้อความเดียว
   *
   * เรือลำเดียวกันวิ่งหลายเที่ยว งานคนละเที่ยวจึงคนละชุดกัน การค้นด้วยชื่อเรือ
   * อย่างเดียวได้งานปนกันทุกเที่ยว ซึ่งไม่ตรงกับที่คนทำงานถามว่า
   * "ของเที่ยวนี้มีอะไรบ้าง"
   *
   * ตัดอักขระที่ไม่ใช่ตัวอักษรหรือตัวเลขออกทั้งสองฝั่งก่อนเทียบ เพราะตัวคั่น
   * เขียนกันหลายแบบ — บนจอเป็น "BANGKOK BRIDGE / 0518W" ในไฟล์ตารางเป็น
   * "BANGKOK BRIDGE V.0518W" ส่วนคนพิมพ์มักเว้นวรรคเฉย ๆ ถ้าเทียบตรง ๆ
   * จะพิมพ์ตามที่เห็นบนจอแล้วไม่เจอ ซึ่งงงกว่าไม่มีช่องค้นหาเลย
   *
   * ผลข้างเคียงคือพิมพ์ชื่อเรืออย่างเดียวก็ยังเจอทุกเที่ยวเหมือนเดิม
   * เพราะเป็นการค้นแบบมีคำนั้นอยู่ข้างใน ไม่ใช่ตรงกันทั้งหมด
   */
  vessel: (v) => {
    /*
     * "V." ที่คั่นระหว่างชื่อเรือกับเที่ยวเป็นตัวคั่น ไม่ใช่ส่วนหนึ่งของเลขเที่ยว
     *
     * ไฟล์ตารางงานเขียน "BANGKOK BRIDGE V.0518W" ซึ่งคนคัดลอกมาวางในช่องค้นหาตรง ๆ
     * แต่ฐานข้อมูลเก็บชื่อเรือกับเที่ยวแยกช่อง ต่อกันแล้วไม่มี V คั่น
     * ถ้าไม่ตัดออกก่อน จะค้นด้วยรูปแบบที่คนเห็นบ่อยที่สุดแล้วไม่เจอ
     *
     * ตัดเฉพาะ V ที่ตามด้วยจุดหรือคั่นด้วยช่องว่างแล้วตามด้วยตัวเลข
     * เพื่อไม่ให้ไปโดนชื่อเรือที่ลงท้ายด้วย V จริง ๆ
     */
    const key = v
      // "V." ที่มีจุดกำกับเป็นตัวคั่นเสมอ ไม่ว่าจะมีอะไรตามหลังหรือไม่
      .replace(/\bV\.\s*/gi, '')
      // "V" ที่คั่นด้วยช่องว่างแล้วตามด้วยตัวเลข เช่น "BANGKOK BRIDGE V 0518W"
      .replace(/\bV\s+(?=\d)/gi, '')
      .replace(/[^a-zA-Z0-9]/g, '');
    // พิมพ์มาแต่ตัวคั่นอย่าง "/" หรือ "V." — ไม่เหลืออะไรให้ค้น ถือว่าไม่ตรงกับงานไหน
    // ปล่อยผ่านจะกลายเป็นค้นด้วยค่าว่างซึ่ง match ทุกแถว แล้วดูเหมือนตัวกรองไม่ทำงาน
    if (!key) return sql`false`;
    return sql`regexp_replace(
                 coalesce(${jobs.vessel}, '') || coalesce(${jobs.voyage}, ''),
                 '[^a-zA-Z0-9]', '', 'g')
               ilike ${`%${key}%`}`;
  },
  /*
   * วันที่รายการถูกส่งเข้ามาถึงคิวแลก DO — เทียบเป็น "วัน" ไม่ใช่ช่วงเวลา
   *
   * arrivedAt เก็บเป็น timestamp แต่สิ่งที่คนถามคือ "ของที่ส่งมาวันที่ 22 มีอะไรบ้าง"
   * จึงตัดเวลาทิ้งก่อนเทียบ ไม่งั้นต้องระบุวินาทีให้ตรงเป๊ะถึงจะเจอ
   *
   * ใช้เขตเวลาไทยตัดวัน เพราะ timestamp เก็บเป็น UTC ของที่ส่งตอนเย็นวันที่ 22
   * เวลาไทยจะกลายเป็นวันที่ 23 ใน UTC แล้วไปโผล่ผิดวันในตัวกรอง
   * ต้องตรงกับที่ formatDateTime() แสดงบนหน้าจอ ซึ่งใช้ Asia/Bangkok เหมือนกัน
   */
  arrivedOn: (v) => sql`(least(${jobs.eofficeSentAt}, handoff.sent_at)
                           at time zone 'Asia/Bangkok')::date = ${v}::date`,
  refNo: (v) => ilike(jobs.draftRefNo, `%${v}%`),
  // คอลัมน์ VOYAGE ของทะเบียนงาน — ค้นเที่ยวเรืออย่างเดียว (ช่อง VESSEL ค้นชื่อเรือต่อเที่ยวได้อยู่แล้ว)
  voyage: (v) => ilike(jobs.voyage, `%${v}%`),
  entryNo: (v) => sql`entry.declaration_no ilike ${`%${v}%`}`,
  shipper: (v) => sql`shipper.name ilike ${`%${v}%`}`,
  consignee: (v) => sql`consignee.name ilike ${`%${v}%`}`,
  person: (v) => sql`person.name ilike ${`%${v}%`}`,
  // ช่อง NOTIFY ของทะเบียนงานแสดงชื่อย่อ ค้นได้ทั้งชื่อย่อและชื่อเต็ม
  notify: (v) => sql`(notify.name ilike ${`%${v}%`} or notify.short_name ilike ${`%${v}%`})`,
  // เลขตู้อยู่อีกตาราง — งานหนึ่งมีหลายตู้ จึงใช้ EXISTS ไม่ให้แถวงานซ้ำ
  container: (v) => sql`exists (select 1 from containers c
                                 where c.job_id = ${jobs.id} and c.container_no ilike ${`%${v.replace(/\s+/g, '')}%`})`,
  jobType: (v) => sql`job_type.name ilike ${`%${v}%`}`,
  port: (v) => sql`port.name ilike ${`%${v}%`}`,
};

/**
 * เงื่อนไขค้นหาของช่องหนึ่ง — คืน undefined ถ้าไม่รู้จักช่องนั้นหรือคำค้นว่าง
 *
 * แยกออกมาเพื่อให้ตรวจ SQL ที่ประกอบออกมาได้โดยไม่ต้องต่อฐานข้อมูล
 * ซึ่งจำเป็นกับการค้นที่ไม่ตรงไปตรงมาอย่างชื่อเรือต่อเที่ยวเรือ
 */
export function searchCondition(key: string, value: string): SQL | undefined {
  const build = SEARCHABLE[key];
  if (!build || !value.trim()) return undefined;
  return build(value.trim());
}

export async function listJobs(filter: JobFilter = {}) {
  const an = latestApproval('AN');
  const fn = latestApproval('FN');

  const conditions: (SQL | undefined)[] = [eq(jobs.isArchived, filter.archived ?? false)];
  if (filter.where) conditions.push(...filter.where({ an, fn }));

  Object.entries(filter.search ?? {}).forEach(([key, value]) => {
    conditions.push(searchCondition(key, value));
  });

  const sortColumn = SORTABLE[filter.sortBy ?? 'createdAt'] ?? jobs.createdAt;
  const order = filter.sortDir === 'asc' ? asc(sortColumn) : desc(sortColumn);
  /*
   * แสดงครบทุกรายการ ตัวกรองหัวคอลัมน์ทำงานในหน้าเว็บกับแถวที่ได้มา (components/TableFilter)
   * เดิมตัดที่ 100 โดยไม่มีปุ่มหน้าถัดไป งานที่เกินจึงหายไปเงียบ ๆ · เพดาน 5,000 กันหน้าใหญ่เกิน
   */
  const pageSize = Math.min(Math.max(filter.pageSize ?? MAX_ROWS, 1), MAX_ROWS);
  const page = Math.max(filter.page ?? 1, 1);
  const where = and(...(conditions.filter(Boolean) as SQL[]));

  const rows = await db
    .select({
      id: jobs.id,
      jobNo: jobs.jobNo,
      status: jobs.status,
      createdAt: jobs.createdAt,
      isArchived: jobs.isArchived,
      blNo: jobs.blNo,
      vessel: jobs.vessel,
      voyage: jobs.voyage,
      eta: jobs.eta,
      etaIsOfficial: jobs.etaIsOfficial,
      transportDate: jobs.transportDate,
      demDays: jobs.demDays,
      detDays: jobs.detDays,
      storageFreeDays: jobs.storageFreeDays,
      demDetCombined: jobs.demDetCombined,
      sourceType: jobs.sourceType,
      product: jobs.product,
      unitAmount: jobs.unitAmount,
      packageType: jobs.packageType,
      grossWeight: jobs.grossWeight,
      draftRefNo: jobs.draftRefNo,
      draftStatus: jobs.draftStatus,
      draftTaskId: jobs.draftTaskId,
      draftRejectReason: jobs.draftRejectReason,
      customsStatus: jobs.customsStatus,
      surrenderStatus: jobs.surrenderStatus,
      releaseStatus: jobs.releaseStatus,
      releasePartner: jobs.releasePartner,
      hasInvoiceAlert: jobs.hasInvoiceAlert,
      shipperName: sql<string | null>`shipper.name`,
      consigneeName: sql<string | null>`consignee.name`,
      personName: sql<string | null>`person.name`,
      personId: jobs.personId,
      customerConfirmedAt: jobs.customerConfirmedAt,
      eofficeHandoverAt: jobs.eofficeHandoverAt,
      eofficeSentAt: jobs.eofficeSentAt,
      doShippingLine: jobs.doShippingLine,
      shipline: jobs.shipline,
      originPort: jobs.originPort,
      doLetterAt: jobs.doLetterAt,
      doExchangedAt: jobs.doExchangedAt,
      doCompletedAt: jobs.doCompletedAt,
      doPayAmount: jobs.doPayAmount,
      doDepositAmount: jobs.doDepositAmount,
      doOtherAmount: jobs.doOtherAmount,
      doOtherLabel: jobs.doOtherLabel,
      doClaimedAt: jobs.doClaimedAt,
      /*
       * เวลาที่รายการถูกส่งเข้ามาถึงคิวแลก DO
       *
       * ส่งเข้ามาได้สองทางคนละแผนก (PAINT ที่ jobs.eoffice_sent_at และ
       * FAH ที่ do_handoffs.sent_at) งานหนึ่งอาจถูกส่งทั้งสองทาง
       * เอาเวลาแรกสุดเพราะนั่นคือตอนที่รายการมาโผล่ให้ ANN เห็นจริง ๆ
       */
      arrivedAt: sql<string | null>`least(${jobs.eofficeSentAt}, handoff.sent_at)`,
      jobTypeName: sql<string | null>`job_type.name`,
      jobTypeCode: sql<string | null>`job_type.code`,
      /*
       * ชื่อย่อตามตารางงานเดิม (MSFZ · KOLA · KMW) — ทะเบียนงานใช้ ว่างก็ใช้ชื่อเต็ม
       * มาจาก master_records.short_name ที่ผู้ดูแลแก้ได้ที่หน้า Master Data
       */
      jobTypeShort: sql<string | null>`job_type.short_name`,
      consigneeShort: sql<string | null>`consignee.short_name`,
      notifyName: sql<string | null>`notify.name`,
      notifyShort: sql<string | null>`notify.short_name`,
      // เลขตู้ทั้งงานคั่นด้วย "," แบบช่อง CONTAINER NO. ของตารางเดิม (หนึ่งแถวต่อหนึ่งงาน)
      containerNos: sql<string | null>`ct.nos`,
      containerCount: sql<number>`coalesce(ct.n, 0)::int`,
      /*
       * ส่งแพลนลากตู้ครบทุกตู้แล้ว (เงื่อนไขเดียวกับแท็บ "ส่งแพลนแล้ว" ของ QUEUE.haul)
       * ทะเบียนงานใช้ลงสี: งาน MU ที่ยังไม่ส่งแพลนเป็นพื้นขาว ส่งแล้วเป็นเขียว
       */
      haulPlanned: sql<boolean>`(coalesce(ct.n, 0) > 0 and not exists (
        select 1 from containers c
         where c.job_id = ${jobs.id}
           and not exists (select 1 from haul_plans hp
                            where hp.container_id = c.id and hp.sent_at is not null)))`,
      portName: sql<string | null>`port.name`,
      portCode: sql<string | null>`port.code`,
      terminalId: jobs.terminalId,
      portId: jobs.portId,
      // ไอดีของ master ที่หน้าแก้ BL ต้องใช้เติมค่าเดิมลงในช่องเลือก
      consigneeId: jobs.consigneeId,
      notifyPartyId: jobs.notifyPartyId,
      jobTypeId: jobs.jobTypeId,
      shipperId: jobs.shipperId,
      blType: jobs.blType,
      goodsValue: jobs.goodsValue,
      goodsCurrency: jobs.goodsCurrency,
      customerNote: jobs.customerNote,
      terminalName: sql<string | null>`terminal.name`,
      declarationNo: sql<string | null>`entry.declaration_no`,
      eofficeRequestNo: sql<string | null>`eof.request_no`,
      eofficeAttention: sql<string | null>`eof.attention_name`,
      // คำร้องใบก่อน — เติมกลับให้ตอนออกใหม่
      eofficeOfficerPrefix: sql<string | null>`eof.officer_prefix`,
      eofficeOfficerSurname: sql<string | null>`eof.officer_surname`,
      eofficeOfficerPosition: sql<string | null>`eof.officer_position`,
      eofficeSection: sql<string | null>`eof.section_code`,
      anStatus: an.status,
      anId: an.id,
      anReason: an.reason,
      fnStatus: fn.status,
      fnId: fn.id,
      fnReason: fn.reason,
      // ไฟล์ปัจจุบันของแต่ละหมวด รวมมาในรอบเดียวกัน หน้าที่ต้องใช้ไฟล์จึงไม่ต้องยิง query ซ้ำ
      // at = เวลาอัป (ISO) — ใช้เทียบว่าไฟล์ที่แปลงแล้ว (เช่น FINAL_INVOICE_PDF) ใหม่ทันไฟล์ต้นทางไหม
      currentFiles: sql<Record<string, { id: string; fileName: string; at?: string }> | null>`cf.files`,
      // นับทั้งหมดมาพร้อมกันในรอบเดียว ประหยัดการไป-กลับฐานข้อมูล
      total: sql<number>`count(*) over()::int`,
    })
    .from(jobs)
    .leftJoin(an, eq(an.jobId, jobs.id))
    .leftJoin(fn, eq(fn.jobId, jobs.id))
    .leftJoin(sql`${masterRecords} as shipper`, sql`shipper.id = ${jobs.shipperId}`)
    .leftJoin(sql`${masterRecords} as consignee`, sql`consignee.id = ${jobs.consigneeId}`)
    .leftJoin(sql`${masterRecords} as person`, sql`person.id = ${jobs.personId}`)
    .leftJoin(sql`${masterRecords} as job_type`, sql`job_type.id = ${jobs.jobTypeId}`)
    .leftJoin(sql`${masterRecords} as port`, sql`port.id = ${jobs.portId}`)
    .leftJoin(sql`${masterRecords} as terminal`, sql`terminal.id = ${jobs.terminalId}`)
    .leftJoin(sql`${masterRecords} as notify`, sql`notify.id = ${jobs.notifyPartyId}`)
    .leftJoin(
      sql`(select job_id, count(*)::int as n,
                  string_agg(container_no, ',' order by container_no) as nos
             from containers group by job_id) as ct`,
      sql`ct.job_id = ${jobs.id}`,
    )
    .leftJoin(
      sql`(select distinct on (job_id) job_id, declaration_no from customs_entries order by job_id, updated_at desc) as entry`,
      sql`entry.job_id = ${jobs.id}`,
    )
    .leftJoin(sql`eoffice_requests as eof`, sql`eof.job_id = ${jobs.id}`)
    .leftJoin(
      sql`(select job_id, min(sent_at) as sent_at from do_handoffs
            where sent_at is not null group by job_id) as handoff`,
      sql`handoff.job_id = ${jobs.id}`,
    )
    .leftJoin(
      sql`(select job_id,
                  jsonb_object_agg(category, jsonb_build_object('id', id, 'fileName', file_name, 'at', uploaded_at)) as files
             from files where is_current = true group by job_id) as cf`,
      sql`cf.job_id = ${jobs.id}`,
    )
    .where(where)
    .orderBy(order)
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return { rows, total: rows.length ? rows[0].total : 0, page, pageSize };
}

export type JobRow = Awaited<ReturnType<typeof listJobs>>['rows'][number];

/** ETA ตั้งแต่วันที่นี้เป็นต้นไป (รวมเรือที่ยังไม่เข้า) — แถบ "12 เดือนล่าสุด" ของ Bookings table */
export function etaSince(from: string): SQL {
  return sql`${jobs.eta} >= ${from}::date`;
}

/** ETA อยู่ในปี/เดือนที่เลือก (ปุ่มปี/เดือนเหนือตาราง) — ไม่ได้เลือกคืน undefined = ไม่กรอง */
export function etaInPeriod(p: Period): SQL | undefined {
  const range = periodRange(p);
  return range ? sql`${jobs.eta} >= ${range.from}::date and ${jobs.eta} < ${range.to}::date` : undefined;
}

/**
 * จำนวนงานต่อปี/เดือนของ ETA ภายใต้เงื่อนไขของหน้า (แท็บ) — ตัวเลขบนปุ่มปี/เดือน
 * ไม่นับคำค้นในหัวคอลัมน์ ปุ่มจึงบอกว่าทั้งแท็บมีงานเดือนไหนบ้าง · งานที่ยังไม่มี ETA ไม่อยู่ในปุ่มใด (อยู่ใน "ทั้งหมด")
 */
export async function etaPeriodCounts(where?: JobFilter['where']): Promise<PeriodCount[]> {
  const an = latestApproval('AN');
  const fn = latestApproval('FN');
  const conditions = [eq(jobs.isArchived, false), isNotNull(jobs.eta), ...(where?.({ an, fn }) ?? [])];
  const rows = await db
    .select({
      year: sql<number>`extract(year from ${jobs.eta})::int`,
      month: sql<number>`extract(month from ${jobs.eta})::int`,
      count: sql<number>`count(*)::int`,
    })
    .from(jobs)
    .leftJoin(an, eq(an.jobId, jobs.id))
    .leftJoin(fn, eq(fn.jobId, jobs.id))
    .where(and(...(conditions.filter(Boolean) as SQL[])))
    .groupBy(sql`1`, sql`2`);
  return rows.map((r) => ({ year: Number(r.year), month: Number(r.month), count: Number(r.count) }));
}

/** ไฟล์ปัจจุบันของหลายงานพร้อมกัน ไม่ยิงทีละแถว */
export async function currentFilesFor(jobIds: string[]) {
  const map = new Map<string, Record<string, { id: string; fileName: string }>>();
  if (!jobIds.length) return map;

  const rows = await db
    .select({ jobId: files.jobId, category: files.category, id: files.id, fileName: files.fileName })
    .from(files)
    .where(and(inArray(files.jobId, jobIds), eq(files.isCurrent, true)));

  for (const row of rows) {
    const entry = map.get(row.jobId) ?? {};
    entry[row.category] = { id: row.id, fileName: row.fileName };
    map.set(row.jobId, entry);
  }
  return map;
}

/* ---------- เงื่อนไขของแต่ละคิวงาน แปลตรงจากระบบเดิม ---------- */

/**
 * งานที่ถูกส่งให้ Partner แล้ว ไม่ว่าจะส่งจากทางไหน — จุดที่งานเข้าคิวแลก DO
 *
 * ส่งได้สองทางคนละแผนก PAINT บันทึกที่ jobs.eoffice_sent_at
 * ส่วน FAH บันทึกที่ do_handoffs.sent_at ต้องนับทั้งสองทาง
 * แยกออกมาเพราะทั้งคิวของ ANN และของ MAY ใช้เงื่อนไขนี้เหมือนกัน
 */
export function sentToPartner() {
  return or(
    isNotNull(jobs.eofficeSentAt),
    sql`exists (select 1 from do_handoffs dh
                 where dh.job_id = ${jobs.id} and dh.sent_at is not null)`,
  );
}

/**
 * ไม่ใช่งาน MUO — Partner ภายนอกแลก DO และลากตู้เอง (ดู lib/job-types.ts)
 *
 * ใช้ตัดออกจากคิวแลก DO ของ ANN · ตั้งเบิกของ MAY · หน้าจัดการลากตู้ และตัวเลขบนเมนูของคิวเหล่านั้น
 * รับได้ทั้งคอลัมน์ของ drizzle และ SQL ดิบ (เช่น sql`j.job_type_id` ในคำสั่งที่เขียนเอง)
 */
export function notPartnerRelease(jobTypeId: AnyPgColumn | SQL): SQL {
  return sql`not exists (select 1 from master_records jt
                          where jt.id = ${jobTypeId} and jt.code = ${PARTNER_RELEASE_JOB_TYPE})`;
}

/**
 * เป็นงาน Other cargo (MO / TO) หรือไม่ — Head Officer ทำเองทั้งเส้น (lib/other-cargo.ts)
 *
 * is=false ใช้ตัดงานกลุ่มนี้ออกจากคิวของ PAINT / FAH · is=true ใช้กับหน้า Other job
 * codes = เฉพาะบางประเภท (หน้า MSFZ ใช้ ['MO'] หน้า Transit ใช้ ['TO'])
 */
export function otherCargo(is: boolean, codes: string[] = OTHER_CARGO_TYPES): SQL {
  const list = sql.join(codes.map((c) => sql`${c}`), sql`, `);
  return sql`${is ? sql`exists` : sql`not exists`} (select 1 from master_records ot
                   where ot.id = ${jobs.jobTypeId} and upper(ot.code) in (${list}))`;
}

/**
 * คัดงานตามว่ามีไฟล์เอกสารต้นเรื่องแนบอยู่หรือยัง — Arrival Notice หรือ BL
 *
 * `has: false` = ไม่มีทั้งสองหมวด ใช้คัดงานที่นำเข้ามาจากไฟล์ตาราง (CSV/Excel)
 * ซึ่งมีข้อมูลครบแล้วแต่ยังไม่มีไฟล์แนบ จะได้ไล่อัปไฟล์ให้ครบโดยไม่ต้องเปิดดูทีละงาน
 *
 * `has: true` = มีอย่างน้อยหนึ่งหมวด คือฝั่งตรงข้ามกันพอดี
 * งานที่มี AN แล้วแต่ยังขาด BL ถือว่ามีเอกสารต้นเรื่องแล้ว จึงอยู่ฝั่งนี้
 *
 * รวมสองฝั่งไว้ในฟังก์ชันเดียวเพราะต่างกันแค่ exists กับ not exists
 * ถ้าแยกเขียนสองชุด จะมีวันที่แก้หมวดไฟล์ที่ฝั่งหนึ่งแล้วลืมอีกฝั่ง
 * แล้วทั้งสองปุ่มรวมกันได้ไม่ครบทุกงาน ซึ่งดูจากหน้าจอไม่ออกว่าหายไปไหน
 *
 * exists อ่านเร็วเพราะ files มี index (job_id, category, is_current) อยู่แล้ว
 * และหยุดทันทีที่เจอแถวแรก ไม่ได้นับทั้งหมดก่อนค่อยเทียบ
 */
export const hasArrivalFiles = (has: boolean) =>
  sql`${has ? sql`exists` : sql`not exists`} (select 1 from files f
                   where f.job_id = ${jobs.id}
                     and f.category in ('ARRIVAL_NOTICE', 'BL')
                     and f.is_current = true)`;

const BASE_QUEUE = {
  /*
   * Waiting list (Senior / Head Officer) — งานที่เพิ่มจาก BL (BL Waiting Confirm) ยังไม่เข้าตารางหลัก
   * คือ AN ยังไม่ผ่าน: ยังไม่ส่ง · รอ Head Officer อนุมัติ · หรือถูกตีกลับ
   */
  waitingList: () => ({ an }: JoinContext) => [
    eq(jobs.sourceType, 'BL'),
    or(isNull(an.status), ne(an.status, 'APPROVED')),
  ],
  /** Waiting list แท็บ "เข้าตารางหลักแล้ว" — งานจาก BL ที่ AN ผ่านแล้ว */
  waitingListDone: () => ({ an }: JoinContext) => [
    eq(jobs.sourceType, 'BL'),
    eq(an.status, 'APPROVED'),
  ],

  /** งานคงค้าง แท็บ 1 — รอส่งอนุมัติ AN / รออนุมัติ */
  pendingBl: (sub: 'wait' | 'approve') => ({ an }: JoinContext) => [
    sub === 'wait'
      ? or(isNull(an.status), eq(an.status, 'REJECTED'))
      : eq(an.status, 'PENDING'),
  ],
  pendingFn: (sub: 'wait' | 'approve') => ({ an, fn }: JoinContext) => [
    eq(an.status, 'APPROVED'),
    sub === 'wait'
      ? or(isNull(fn.status), eq(fn.status, 'REJECTED'))
      : eq(fn.status, 'PENDING'),
  ],
  /*
   * แท็บ 3 Draft ใบขน — ฝั่ง "รออนุมัติรายการ" ต้องตัดงานที่ FAH ทำใบขนเสร็จแล้วออก
   *
   * ตอนออกเลขใบขน ระบบตั้งแค่ customs_status = 'FILED' ส่วน draft_status ยังค้าง
   * เป็น SUBMITTED อยู่ ถ้าดูแค่ค่านั้น งานที่เสร็จแล้วจะค้างในคิวนี้ตลอดไป
   * งานที่ได้เลขใบขนแล้วจะไปโผล่ที่แท็บ 4 เตรียมเอกสารเดิน E แทน
   */
  pendingDraft: (sub: 'wait' | 'approve') => ({ fn }: JoinContext) => [
    eq(fn.status, 'APPROVED'),
    sub === 'wait'
      ? or(isNull(jobs.draftStatus), sql`${jobs.draftStatus} not in ('SUBMITTED','FILED')`)
      : and(eq(jobs.draftStatus, 'SUBMITTED'), ne(jobs.customsStatus, 'FILED')),
  ],
  /*
   * แท็บ 4 เตรียมเอกสารเดิน E — งานที่ได้เลขใบขนแล้ว จนกว่าจะส่งมอบคนเดินเอกสาร
   *
   * PAINT สร้างคำร้อง รวมชุด แล้วเลือกหลายรายการกด "ส่งมอบคนเดินเอกสาร"
   * งานจึงย้ายไปรออัปโหลดชุดที่เซ็นแล้วที่หน้า "Upload ชุดปล่อย E-Office"
   * งานเก่าที่อัปไฟล์ชุดปล่อยไปก่อนมีขั้นส่งมอบ ถือว่าพ้นขั้นนี้แล้วเหมือนเดิม
   */
  pendingEdoc: () => () => [
    eq(jobs.customsStatus, 'FILED'),
    isNull(jobs.eofficeHandoverAt),
    sql`not exists (select 1 from files f
                     where f.job_id = ${jobs.id}
                       and f.category = 'EOFFICE_SIGNED'
                       and f.is_current = true)`,
  ],

  /*
   * PAINT — Upload ชุดปล่อย E-Office ที่เซ็นแล้ว แล้วส่งให้ Partner
   *
   * แยกสองแท็บด้วยเวลาที่กดส่ง Partner
   * แท็บแรกมีเฉพาะงานที่ส่งมอบคนเดินเอกสารแล้ว (รายการรอไว้ให้อัปชุดที่สแกนกลับมา)
   * บวกงานเก่าที่อัปไฟล์ไว้ก่อนมีขั้นส่งมอบ — ไม่งั้นงานพวกนั้นหายจากทั้งสองหน้า
   */
  eofficeSigned: (sub: 'wait' | 'sent') => () => [
    eq(jobs.customsStatus, 'FILED'),
    ...(sub === 'sent'
      ? [isNotNull(jobs.eofficeSentAt)]
      : [
          isNull(jobs.eofficeSentAt),
          or(
            isNotNull(jobs.eofficeHandoverAt),
            sql`exists (select 1 from files f
                         where f.job_id = ${jobs.id}
                           and f.category = 'EOFFICE_SIGNED'
                           and f.is_current = true)`,
          ),
        ]),
  ],

  /** FAH */
  /*
   * Invoice DO แยกสองแท็บด้วยเวลาที่ส่ง Partner
   *
   * do_handoffs มีได้แถวเดียวต่องาน แต่ยังไม่ได้ join ไว้ใน listJobs
   * ใช้ EXISTS แทนการ join เพราะต้องการแค่ตรวจว่ามี sent_at หรือยัง
   * ไม่ได้เอาค่ามาแสดง และไม่ทำให้แถวงานซ้ำ
   */
  /*
   * ฝั่งที่ยังไม่ส่งแบ่งต่อด้วยสถานะ Surrender ที่ Head Officer อัปเดตในหน้า Upload cargo Invoice
   *   cleared    เคลียร์แล้วเท่านั้น (แท็บ "Surrender แล้ว")
   *   uncleared  รอตรวจ หรือมีปัญหา (แท็บ "รอ Surrender")
   *   wait       ทั้งสองแท็บรวมกัน — ตัวเลขข้างเมนู / Pending Jobs / DASHBOARD
   */
  fahDo: (sub: FahDoView) => ({ an }: JoinContext) => [
    eq(an.status, 'APPROVED'),
    sub === 'cleared' ? eq(jobs.surrenderStatus, 'CLEARED')
      : sub === 'uncleared' ? ne(jobs.surrenderStatus, 'CLEARED')
      : undefined,
    sub === 'sent'
      ? sql`exists (select 1 from do_handoffs dh where dh.job_id = ${jobs.id} and dh.sent_at is not null)`
      : sql`not exists (select 1 from do_handoffs dh where dh.job_id = ${jobs.id} and dh.sent_at is not null)`,
  ],
  fahFn: () => ({ fn }: JoinContext) => [eq(fn.status, 'PENDING')],
  fahDraftReview: () => () => [
    eq(jobs.draftStatus, 'SUBMITTED'),
    isNull(jobs.customsTaskId),
    sql`${jobs.customsStatus} <> 'FILED'`,
  ],
  fahDraftWaiting: () => () => [
    sql`${jobs.customsTaskId} is not null`,
    sql`${jobs.customsStatus} <> 'FILED'`,
  ],
  fahDraftDone: () => () => [eq(jobs.customsStatus, 'FILED')],

  /*
   * จัดการแลก DO — งานเข้ามาเมื่อถูกส่งให้ Partner แล้ว ไม่ว่าจะส่งจากทางไหน
   *
   * ส่ง Partner ได้สองทางและเป็นคนละแผนกกัน
   *   PAINT ที่หน้า "Upload ชุดปล่อย E-Office" → บันทึกที่ jobs.eoffice_sent_at
   *   FAH   ที่หน้า "Upload InvDO / ETA Official / Terminal / Send Partner" → บันทึกที่ do_handoffs.sent_at
   * ANN เป็นพนักงาน SHIPME ที่รับงานต่อจาก Partner จึงต้องเห็นทั้งสองทาง
   * เดิมดูแค่ทางของ PAINT งานที่ FAH ส่งไปแล้วจึงตกหล่นไม่เข้าคิวนี้เลย
   *
   * แยกแท็บด้วยเวลาที่กดส่งแลก DO แล้วเวลาที่สายเรืออนุมัติ (DO Complete)
   * ขั้นทำจดหมาย · อัปโหลด Slip · รวมชุด อยู่ในแท็บเดียวกันทั้งหมด
   * เพราะเป็นงานของคนเดียวกันบนงานเดียวกัน กดส่งแล้วจึงย้ายไปอีกแท็บ
   * ส่งแลกแล้ว → กดได้รับอนุมัติ → DO Complete (ที่ Transport Request / ✓ DO ของ SHIPME ใช้)
   */
  doExchange: (sub: 'wait' | 'sent' | 'complete' = 'wait') => () => [
    sentToPartner(),
    // งาน MUO Partner แลก DO เอง ไม่ต้องมีจดหมาย/สลิปจากฝั่งเรา
    notPartnerRelease(jobs.jobTypeId),
    ...(sub === 'wait' ? [isNull(jobs.doExchangedAt)]
      : sub === 'sent' ? [isNotNull(jobs.doExchangedAt), isNull(jobs.doCompletedAt)]
      : [isNotNull(jobs.doCompletedAt)]),
  ],

  /*
   * MAY — รายการเดียวกับคิวรอแลก DO ของ ANN แยกด้วยเวลาที่กดตั้งเบิก
   *
   * ต่อยอดจาก doExchange('wait') ตัวเดียวกัน ไม่เขียนเงื่อนไขซ้ำ
   * งานที่ ANN กดส่งแลกแล้วจึงหายจากทั้งสองแท็บของ MAY เองโดยไม่ต้องทำอะไรเพิ่ม
   */
  mayDoPay: (sub: 'wait' | 'claimed') => () => [
    sentToPartner(),
    notPartnerRelease(jobs.jobTypeId),
    /*
     * แบ่งสองแท็บด้วยการตั้งเบิกของ MAY อย่างเดียว ไม่ดูว่า ANN ส่งแลกแล้วหรือยัง
     *
     * เดิมตัดงานที่ ANN ส่งแลกแล้วออกจากแท็บ "รอตั้งเบิก" โดยเชื่อว่า ANN ส่งแลก
     * หลัง MAY ตั้งเบิกเสมอ แต่ใช้งานจริงกลับกัน — ANN มักส่งแลกภายในไม่กี่นาที
     * หลัง MAY กรอกยอด พอส่งแลกแล้วงานหลุดจากแท็บรอตั้งเบิก กดตั้งเบิกไม่ได้
     * และไม่เคยไปถึงแท็บตั้งเบิกแล้ว งานจึงหายจากทั้งสองแท็บ
     * การตั้งเบิกเป็นเรื่องเงินของ MAY คนละขั้นกับการส่งเอกสารของ ANN
     */
    sub === 'claimed' ? isNotNull(jobs.doClaimedAt) : isNull(jobs.doClaimedAt),
  ],

  /** NAMKANG */
  namApprove: () => ({ an }: JoinContext) => [eq(an.status, 'PENDING')],
  /*
   * ใส่ Client in Charge — แยกสองแท็บด้วยเวลาที่กดยืนยันข้อมูล
   * เก็บเป็นคอลัมน์ในตาราง jobs เพราะต้องใช้เป็นเงื่อนไขกรองและนับบนเมนู
   */
  namCustomer: (sub: 'wait' | 'done') => ({ an }: JoinContext) => [
    eq(an.status, 'APPROVED'),
    sub === 'done' ? isNotNull(jobs.customerConfirmedAt) : isNull(jobs.customerConfirmedAt),
  ],
  namRelease: () => ({ an }: JoinContext) => [eq(an.status, 'APPROVED')],

  /*
   * จัดการลากตู้ (NAMKANG) / แพลนลากตู้ (MAY) — แถวละงานแบบทะเบียนงาน แพลนเก็บรายตู้ใน haul_plans
   *
   * เข้ามาเมื่อ PAINT ส่งชุดปล่อย E-Office ให้ Partner แล้ว และมีรายการตู้
   * งาน MUO ไม่เข้า เพราะ Partner ภายนอกลากตู้เอง
   *   wait  ยังมีตู้ที่ไม่ได้ส่งแพลน (รวมตู้ที่เพิ่มเข้ามาทีหลัง)
   *   sent  ส่งแพลนครบทุกตู้แล้ว
   *   new   MAY ยังรับไม่ครบทุกตู้ที่ส่งมา (รวมแพลนที่ NAMKANG เปลี่ยนวันแล้วส่งใหม่)
   *   ack   MAY รับครบทุกตู้ที่ส่งมาแล้ว
   */
  haul: (view: 'wait' | 'sent' | 'new' | 'ack') => () => {
    const unplanned = sql`exists (select 1 from containers c
                                   where c.job_id = ${jobs.id}
                                     and not exists (select 1 from haul_plans hp
                                                      where hp.container_id = c.id and hp.sent_at is not null))`;
    const planned = sql`exists (select 1 from haul_plans hp where hp.job_id = ${jobs.id} and hp.sent_at is not null)`;
    const unacked = sql`exists (select 1 from haul_plans hp
                                 where hp.job_id = ${jobs.id} and hp.sent_at is not null and hp.ack_at is null)`;
    return [
      isNotNull(jobs.eofficeSentAt),
      notPartnerRelease(jobs.jobTypeId),
      sql`exists (select 1 from containers c where c.job_id = ${jobs.id})`,
      view === 'wait' ? unplanned
        : view === 'sent' ? sql`not ${unplanned}`
        : view === 'new' ? unacked
        : and(planned, sql`not ${unacked}`),
    ];
  },
} as const;

type QueueFn<A extends unknown[]> = (...args: A) => (ctx: JoinContext) => (SQL | undefined)[];
/** คิวเดิมบวกเงื่อนไข "ไม่ใช่ Other cargo" — งาน MO / TO ไม่เข้าคิวของ Import Officer / Senior Officer */
const withoutOther = <A extends unknown[]>(q: QueueFn<A>): QueueFn<A> =>
  (...args: A) => (ctx: JoinContext) => [...q(...args)(ctx), otherCargo(false)];

/**
 * คิวที่หน้างานใช้ — คิวของ PAINT / FAH (และอนุมัติ AN ของ NAMKANG) ตัดงาน Other cargo ออก
 * งานกลุ่มนั้น Head Officer ทำเองทั้งเส้นที่หน้า Other job (ใช้ OTHER_QUEUE แทน)
 */
export const QUEUE = {
  ...BASE_QUEUE,
  pendingBl: withoutOther(BASE_QUEUE.pendingBl),
  /*
   * แท็บ 2 Final Invoice ของ Import Officer — แท็บ "รอทำ" แสดงเฉพาะงานที่ Head Officer อัป Invoice สินค้าแล้ว
   * และกดยืนยันข้อมูลแล้ว (หน้า Upload cargo Invoice) — ยังไม่ยืนยันไม่ต้องแสดง
   * งานที่ถูกตีกลับ (REJECTED) ก็ใช้เงื่อนไขเดียวกัน · แท็บรออนุมัติไม่กรอง
   */
  /*
   * ไม่มีขั้นอนุมัติ Final Invoice แล้ว (ทีมขอ) — แท็บ 2 รวม Final Invoice + Draft ใบขน
   *   รอทำ          AN ผ่านแล้ว · ยังไม่ได้ส่ง Draft ให้ Senior Officer · ยังไม่ได้เลขใบขน
   *                 (Head Officer ยืนยันข้อมูล + มี Invoice สินค้าแล้ว — หรือมี Final Invoice อยู่แล้วจากขั้นเดิม)
   *   รออนุมัติรายการ  ส่ง Draft ให้ Senior Officer ตรวจแล้ว (หน้า Submit import decl.)
   */
  pendingFn: (sub: 'wait' | 'approve') => ({ an }: JoinContext) => [
    otherCargo(false),
    eq(an.status, 'APPROVED'),
    sql`coalesce(${jobs.customsStatus}, '') <> 'FILED'`,
    ...(sub === 'wait'
      ? [
          or(isNull(jobs.draftStatus), sql`${jobs.draftStatus} not in ('SUBMITTED','FILED')`),
          or(
            and(isNotNull(jobs.customerConfirmedAt),
              sql`exists (select 1 from files f where f.job_id = ${jobs.id} and f.category = 'INVOICE_GOODS' and f.is_current = true)`),
            sql`exists (select 1 from files f where f.job_id = ${jobs.id} and f.category = 'FINAL_INVOICE' and f.is_current = true)`,
          ),
        ]
      : [eq(jobs.draftStatus, 'SUBMITTED')]),
  ],
  pendingDraft: withoutOther(BASE_QUEUE.pendingDraft),
  pendingEdoc: withoutOther(BASE_QUEUE.pendingEdoc),
  eofficeSigned: withoutOther(BASE_QUEUE.eofficeSigned),
  fahDo: withoutOther(BASE_QUEUE.fahDo),
  fahFn: withoutOther(BASE_QUEUE.fahFn),
  fahDraftReview: withoutOther(BASE_QUEUE.fahDraftReview),
  fahDraftWaiting: withoutOther(BASE_QUEUE.fahDraftWaiting),
  fahDraftDone: withoutOther(BASE_QUEUE.fahDraftDone),
  namApprove: withoutOther(BASE_QUEUE.namApprove),
};

/** คิวขั้นเดียวกันแต่เฉพาะงาน Other cargo ประเภทที่ระบุ (MO หรือ TO) — หน้า Other job ของ Head Officer */
export function otherQueue(code: string) {
  const only = <A extends unknown[]>(q: QueueFn<A>): QueueFn<A> =>
    (...args: A) => (ctx: JoinContext) => [...q(...args)(ctx), otherCargo(true, [code])];
  return {
    pendingBl: only(BASE_QUEUE.pendingBl),
    pendingFn: only(BASE_QUEUE.pendingFn),
    // ไม่มีขั้นส่งให้ Senior Officer ตรวจ — Head Officer บันทึกเลขใบขนต่อจาก Draft เลย ได้เลขแล้วจึงออกจากแท็บนี้
    pendingDraft: (sub: 'wait' | 'approve') => (ctx: JoinContext) =>
      [...only(BASE_QUEUE.pendingDraft)(sub)(ctx), sql`${jobs.customsStatus} <> 'FILED'`],
    pendingEdoc: only(BASE_QUEUE.pendingEdoc),
    eofficeSigned: only(BASE_QUEUE.eofficeSigned),
  };
}

/**
 * รายการเรือ/เที่ยวที่ยังมีงานค้างอยู่ในคิว Upload InvDO — ใช้เป็นตัวเลือกในช่องกรอง
 *
 * ให้เลือกจากรายการแทนพิมพ์เอง เพราะชื่อเรือสะกดยาวและมีเที่ยวต่อท้าย
 * พิมพ์ผิดตัวเดียวก็ได้ตารางว่างโดยไม่รู้ว่าพิมพ์ผิดหรือไม่มีงานจริง ๆ
 *
 * แท็บ "Surrender แล้ว" / "รอ Surrender" ได้เฉพาะเที่ยวที่มีงานในแท็บนั้น
 * ส่วนแท็บ "ส่ง Partner แล้ว" ได้งานที่ยังไม่ส่งทั้งหมด ('wait')
 * เพราะสิ่งที่คนทำงานถามคือ "เที่ยวไหนยังเหลือให้ทำ" ไม่ใช่ "เที่ยวไหนเคยมีงาน"
 * ใช้เงื่อนไขจาก QUEUE.fahDo ตัวเดียวกับตาราง จำนวนใบจึงตรงกัน
 *
 * คืนค่าเป็นข้อความสำหรับส่งเข้าช่องค้นหาเดิม ไม่ได้เปลี่ยนวิธีกรองที่ฝั่ง SQL
 * ตัวเลือกจึงใช้เส้นทางเดียวกับการพิมพ์เอง และลิงก์ที่แชร์กันยังเปิดได้เหมือนเดิม
 */
export async function fahDoVessels(
  view: Exclude<FahDoView, 'sent'>,
): Promise<Array<{ value: string; label: string; count: number }>> {
  return vesselOptions(await fahDoVesselQuery(view));
}

/** คำสั่ง SQL ของ fahDoVessels — แยกไว้ให้ทดสอบเงื่อนไขได้โดยไม่ต้องต่อฐานข้อมูล */
export function fahDoVesselQuery(view: Exclude<FahDoView, 'sent'>) {
  const an = latestApproval('AN');
  const fn = latestApproval('FN');
  return db
    .select({ vessel: jobs.vessel, voyage: jobs.voyage, count: sql<number>`count(*)::int` })
    .from(jobs)
    .leftJoin(an, eq(an.jobId, jobs.id))
    .leftJoin(fn, eq(fn.jobId, jobs.id))
    .where(and(eq(jobs.isArchived, false), ne(jobs.vessel, ''), ...QUEUE.fahDo(view)({ an, fn })))
    .groupBy(jobs.vessel, jobs.voyage)
    .orderBy(jobs.vessel, jobs.voyage);
}

/** เรือ/เที่ยวเป็นตัวเลือกในช่องกรอง */
export function vesselOptions(rows: Array<{ vessel: string | null; voyage: string | null; count: number }>) {
  return rows.map((r) => {
    const label = [r.vessel, r.voyage].filter(Boolean).join(' / ');
    return {
      // ค่าที่ส่งเข้าช่องค้นหา — ตัวคั่นเป็นอะไรก็ได้ ฝั่ง SQL ตัดทิ้งก่อนเทียบอยู่แล้ว
      value: [r.vessel, r.voyage].filter(Boolean).join(' '),
      label,
      count: r.count,
    };
  });
}

/**
 * วันที่รายการถูกส่งเข้าคิวแลก DO ที่ยังมีงานค้างอยู่ — ใช้เป็นตัวเลือกในช่องกรอง
 *
 * ANN กับ MAY รับงานเป็นรอบ ๆ ตามที่ FAH กับ PAINT ทยอยส่งมา คำถามประจำวันคือ
 * "ของที่ส่งมาวันนี้ทำครบหรือยัง" ซึ่งเดิมตอบได้แค่เรียงตามวันแล้วกวาดตาดูเอง
 * พอมีหลายวันปนกันในหน้าเดียวก็นับไม่ถูกว่าของวันไหนเหลือกี่ใบ
 *
 * ตัวเลือกตามแท็บที่เปิดอยู่ ต่างจากตัวกรองเรือที่หน้า Upload InvDO ซึ่งดูงานค้างเสมอ
 * เพราะสองแท็บนี้ตอบคนละคำถาม — ฝั่งที่ยังไม่ได้ทำถามว่า "วันไหนยังเหลือ"
 * ส่วนฝั่งที่ทำไปแล้วเป็นบันทึกย้อนหลัง ถามว่า "ของวันนั้นทำอะไรไปบ้าง"
 * ถ้าใช้ชุดเดียวกันทั้งสองแท็บ ฝั่งบันทึกย้อนหลังจะได้ช่องเลือกที่ว่างเปล่า
 * ทั้งที่ในตารางมีรายการอยู่เต็ม ซึ่งดูเหมือนตัวกรองเสีย
 *
 * คืนค่าเป็นข้อความ YYYY-MM-DD สำหรับส่งเข้าช่องค้นหาเดิม ไม่ได้เปลี่ยนวิธีกรอง
 * ตัวเลือกจึงใช้เส้นทางเดียวกับการพิมพ์ค่าเองบน URL และลิงก์ที่แชร์กันยังเปิดได้
 */
export async function doQueueArrivalDates(
  /**
   * 'wait' = วันที่ยังมีงานค้าง · 'sent' = ส่งแลกแล้ว รออนุมัติ · 'complete' = DO Complete
   * 'mayWait' / 'mayClaimed' = สองแท็บของ MAY ซึ่งแบ่งด้วยการตั้งเบิก ไม่ใช่การส่งแลก
   */
  scope: 'wait' | 'sent' | 'complete' | 'mayWait' | 'mayClaimed' = 'wait',
): Promise<Array<{ value: string; label: string; count: number }>> {
  /*
   * ตัดวันด้วยเขตเวลาไทยให้ตรงกับที่หน้าจอแสดง
   * ถ้าใช้ UTC ของที่ส่งตอนเย็นจะกลายเป็นวันถัดไป แล้วตัวเลือกกับคอลัมน์ในตารางไม่ตรงกัน
   */
  const rows = await db.execute(sql`
    select (least(j.eoffice_sent_at, dh.sent_at) at time zone 'Asia/Bangkok')::date as day,
           count(*)::int as count
      from jobs j
      left join (select job_id, min(sent_at) as sent_at from do_handoffs
                  where sent_at is not null group by job_id) dh on dh.job_id = j.id
     where j.is_archived = false
       and ${scope === 'sent' ? sql`j.do_exchanged_at is not null and j.do_completed_at is null`
         : scope === 'complete' ? sql`j.do_completed_at is not null`
         : scope === 'mayWait' ? sql`j.do_claimed_at is null`
         : scope === 'mayClaimed' ? sql`j.do_claimed_at is not null`
         : sql`j.do_exchanged_at is null`}
       and (j.eoffice_sent_at is not null or dh.sent_at is not null)
       and ${notPartnerRelease(sql`j.job_type_id`)}
     group by day
     order by day desc
  `) as unknown as Array<{ day: string | Date; count: number }>;

  return rows.map((r) => {
    // ค่าจาก Postgres เป็น date ซึ่ง driver คืนมาเป็น Date หรือข้อความแล้วแต่กรณี
    const value = r.day instanceof Date
      ? r.day.toISOString().slice(0, 10)
      : String(r.day).slice(0, 10);
    return { value, label: formatDate(value), count: r.count };
  });
}
