import { and, eq, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { masterRecords } from '@/db/schema';

type MasterTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * ทำทีละคนต่อหัวข้อ — ตรวจชื่อซ้ำกับเพิ่มแถวต้องอยู่ในก้อนเดียวกัน
 * ไม่งั้นสองคนเพิ่มชื่อเดียวกันพร้อมกันจะผ่านการตรวจทั้งคู่
 */
export function withMasterLock<T>(type: string, work: (tx: MasterTx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`master:${type}`}))`);
    return work(tx);
  });
}

/** ชื่อทั้งหมดของหัวข้อ ไว้เทียบว่าซ้ำหรือใกล้เคียง (lib/name-similar.ts) */
export const masterNames = (type: SQL | undefined, tx: Pick<MasterTx, 'select'> = db) => tx.select({
  id: masterRecords.id, type: masterRecords.type, code: masterRecords.code, name: masterRecords.name,
  shortName: masterRecords.shortName, isActive: masterRecords.isActive, value: masterRecords.value,
}).from(masterRecords).where(type);

const CODE_PREFIX: Record<string, string> = {
  shippers: 'SHP',
  consignees: 'CNE',
  notify: 'NTP',
  people: 'PSN',
  ports: 'PORT',
  // ท่าต้นทาง แยกรหัสจาก ports (ท่าปลายทาง) เพราะเป็นคนละชุดข้อมูล
  originPorts: 'POL',
  terminals: 'TML',
  jobTypes: 'JT',
  partners: 'PTN',
  loadingTypes: 'LT',
  containerTypes: 'CT',
  packageTypes: 'PKG',
  settings: 'SET',
};

/**
 * รหัส Master Data ถัดไป — รันต่อจากเลขสูงสุดที่ใช้อยู่ในหัวข้อนั้น
 * ไม่นับจำนวนแถว เพราะถ้าเคยลบแถวไปเลขจะชนกับของเดิม
 */
export async function nextMasterCode(type: string, tx: Pick<MasterTx, 'select'> = db): Promise<string> {
  const prefix = CODE_PREFIX[type] ?? 'MD';
  const [row] = await tx
    .select({
      max: sql<number>`coalesce(max(nullif(regexp_replace(code, ${`^${prefix}`}, ''), '')::int), 0)`,
    })
    .from(masterRecords)
    .where(and(eq(masterRecords.type, type), sql`code ~ ${`^${prefix}[0-9]+$`}`));
  return `${prefix}${String(Number(row?.max ?? 0) + 1).padStart(4, '0')}`;
}
