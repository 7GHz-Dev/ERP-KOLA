import { and, desc, eq, gte, inArray, lt, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { files, jobs } from '@/db/schema';
import { DO_DOC_CATEGORIES, DO_SLIP_CATEGORIES } from '@/lib/do-attachments';
import { parseBlTerms } from '@/lib/queries/invoice-print';

/**
 * ฝ่ายบัญชี — Slip ค่าแลก D/O และเอกสารประกอบที่ MAY อัปไว้
 *
 * ค้นจากไฟล์ ไม่ใช่จากขั้นตอนงาน เพราะบัญชีต้องย้อนดูได้ทุกช่วง รวมถึงงานที่จบไปแล้ว
 * แถวละไฟล์ (ไม่ใช่แถวละงาน) เพราะงานหนึ่งมี Slip หลายใบ และบัญชีมักเลือกเฉพาะบางใบ
 */

export type DoFileKind = 'all' | 'slip' | 'doc';

export const DO_FILE_KINDS: { key: DoFileKind; label: string }[] = [
  { key: 'all', label: 'ทั้งหมด' },
  { key: 'slip', label: 'Slip' },
  { key: 'doc', label: 'Invoice / เอกสารอื่น' },
];

export const ACCOUNT_DO_FILE_LIMIT = 500;

function categoriesFor(kind: DoFileKind) {
  if (kind === 'slip') return DO_SLIP_CATEGORIES;
  if (kind === 'doc') return DO_DOC_CATEGORIES;
  return [...DO_SLIP_CATEGORIES, ...DO_DOC_CATEGORIES];
}

/** วันที่แบบ YYYY-MM-DD ตามเวลาไทย → ขอบเวลาจริง (ขอบบนเป็นเที่ยงคืนของวันถัดไป) */
function bangkokDay(value: string | undefined, nextDay = false) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const at = new Date(`${value}T00:00:00+07:00`);
  if (Number.isNaN(at.getTime())) return null;
  if (nextDay) at.setUTCDate(at.getUTCDate() + 1);
  return at;
}

export async function listAccountDoFiles(opts: {
  search?: string; kind?: DoFileKind; from?: string; to?: string;
}) {
  const terms = parseBlTerms(opts.search ?? '');
  const from = bangkokDay(opts.from);
  const to = bangkokDay(opts.to, true);

  /*
   * วางหลายเลข = ค้นเฉพาะเลข BL (เจอเลขไหนก็เอามาหมด)
   * คำเดียว = ค้นได้ทั้ง BL · Job No. · Consignee · ชื่อไฟล์ · หัวข้อค่าใช้จ่าย (note)
   */
  const match = terms.length > 1
    ? or(...terms.map((t) => sql`${jobs.blNo} ilike ${`%${t}%`}`))
    : terms[0]
      ? sql`(${jobs.blNo} ilike ${`%${terms[0]}%`} or ${jobs.jobNo} ilike ${`%${terms[0]}%`}
             or consignee.name ilike ${`%${terms[0]}%`} or ${files.fileName} ilike ${`%${terms[0]}%`}
             or ${files.note} ilike ${`%${terms[0]}%`})`
      : undefined;

  return db
    .select({
      fileId: files.id,
      category: files.category,
      fileName: files.fileName,
      mimeType: files.mimeType,
      sizeBytes: files.sizeBytes,
      note: files.note,
      uploadedAt: files.uploadedAt,
      jobId: jobs.id,
      jobNo: jobs.jobNo,
      blNo: jobs.blNo,
      shipline: jobs.shipline,
      consigneeName: sql<string | null>`consignee.name`,
    })
    .from(files)
    .innerJoin(jobs, eq(files.jobId, jobs.id))
    .leftJoin(sql`master_records as consignee`, sql`consignee.id = ${jobs.consigneeId}`)
    .where(and(
      eq(files.isCurrent, true),
      inArray(files.category, categoriesFor(opts.kind ?? 'all')),
      from ? gte(files.uploadedAt, from) : undefined,
      to ? lt(files.uploadedAt, to) : undefined,
      match,
    ))
    .orderBy(desc(files.uploadedAt))
    .limit(ACCOUNT_DO_FILE_LIMIT);
}
