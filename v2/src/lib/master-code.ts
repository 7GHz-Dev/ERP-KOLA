import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { masterRecords } from '@/db/schema';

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
export async function nextMasterCode(type: string): Promise<string> {
  const prefix = CODE_PREFIX[type] ?? 'MD';
  const [row] = await db
    .select({
      max: sql<number>`coalesce(max(nullif(regexp_replace(code, ${`^${prefix}`}, ''), '')::int), 0)`,
    })
    .from(masterRecords)
    .where(and(eq(masterRecords.type, type), sql`code ~ ${`^${prefix}[0-9]+$`}`));
  return `${prefix}${String(Number(row?.max ?? 0) + 1).padStart(4, '0')}`;
}
