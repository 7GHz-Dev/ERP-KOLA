import { cache } from 'react';
import { and, asc, eq, ilike, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { masterRecords } from '@/db/schema';
import { readNameRequest } from '@/lib/name-request';
import { selectableMaster } from '@/lib/queries/name-request';
import { MAX_ROWS } from '@/lib/table-filter';
import { sortJobTypes } from '@/lib/job-types';

export const MASTER_TYPES = [
  { key: 'shippers', label: 'Shipper' },
  { key: 'consignees', label: 'Consignee' },
  { key: 'notify', label: 'Notify Party' },
  { key: 'people', label: 'ผู้รับผิดชอบ' },
  { key: 'ports', label: 'Port of Discharge' },
  { key: 'originPorts', label: 'Port of Loading' },
  { key: 'terminals', label: 'Port Terminal' },
  { key: 'jobTypes', label: 'Job Type' },
  { key: 'partners', label: 'Port Release Partner' },
  { key: 'loadingTypes', label: 'Loading Type' },
  { key: 'containerTypes', label: 'ขนาดตู้' },
  { key: 'packageTypes', label: 'หน่วยนับ' },
  // dropdown หัวข้อค่าใช้จ่ายของ MAY ที่หน้ารอแลก DO — ยอดชำระ (ค่ามัดจำตู้ · ค่าแลก DO ล่าช้า · DEM · DET …)
  { key: 'doCharges', label: 'หัวข้อค่าใช้จ่ายแลก DO' },
  { key: 'settings', label: 'ค่าตั้งต้น' },
] as const;

export type MasterType = (typeof MASTER_TYPES)[number]['key'];

export async function listMaster(type: string, search?: string) {
  const conditions = [eq(masterRecords.type, type)];
  if (search?.trim()) {
    const like = `%${search.trim()}%`;
    conditions.push(
      or(ilike(masterRecords.code, like), ilike(masterRecords.name, like))!,
    );
  }
  const rows = await db
    .select()
    .from(masterRecords)
    .where(and(...conditions))
    .orderBy(asc(masterRecords.code), asc(masterRecords.name))
    .limit(MAX_ROWS);
  return type === 'jobTypes' ? sortJobTypes(rows) : rows;
}

/** cache ไว้ต่อ request เพราะทุกหน้าในหมวด Master Data เรียกเหมือนกันหมด */
export const masterCounts = cache(async function masterCounts() {
  const rows = await db
    .select({ type: masterRecords.type, count: sql<number>`count(*)::int` })
    .from(masterRecords)
    .groupBy(masterRecords.type);
  return new Map(rows.map((r) => [r.type, r.count]));
})

/** pending = ชื่อที่ขอเพิ่มไว้ ยังรอ Senior หรือ Head Officer อนุมัติ */
export type Option = { id: string; code: string | null; name: string; pending?: boolean };

/** ตัวเลือกทั้งหมดของ master ที่หน้ารับงานต้องใช้ ดึงรอบเดียวแล้วแยกตามชนิด */
export async function intakeOptions() {
  const rows = await db
    .select({
      id: masterRecords.id, type: masterRecords.type, code: masterRecords.code, name: masterRecords.name,
      isActive: masterRecords.isActive, value: masterRecords.value,
    })
    .from(masterRecords)
    .where(selectableMaster())
    .orderBy(asc(masterRecords.code), asc(masterRecords.name));

  const group = (type: string): Option[] =>
    rows.filter((r) => r.type === type)
      .map((r) => ({ id: r.id, code: r.code, name: r.name, ...(readNameRequest(r) ? { pending: true } : {}) }));

  return {
    shippers: group('shippers'),
    consignees: group('consignees'),
    notify: group('notify'),
    people: group('people'),
    ports: group('ports'),
    originPorts: group('originPorts'),
    terminals: group('terminals'),
    jobTypes: sortJobTypes(group('jobTypes')),
    containerTypes: group('containerTypes'),
    packageTypes: group('packageTypes'),
    settings: group('settings'),
    // ใช้ในหน้าแก้ไข JOB ของ ADMIN ซึ่งแก้ได้ทุกหัวข้อ
    loadingTypes: group('loadingTypes'),
    partners: group('partners'),
  };
}

/**
 * ค่าตั้งต้นทั้งหมดในรอบเดียว — cache ต่อหนึ่ง request
 *
 * หน้าหนึ่งมักอ่านหลายค่า เดิมยิงทีละค่าจึงเสียเวลาไป-กลับฐานข้อมูลค่าละรอบ
 * ตารางนี้มีไม่กี่สิบแถว ดึงมาทั้งก้อนถูกกว่าการถามทีละใบ
 */
const allSettings = cache(async () => {
  const rows = await db
    .select({ code: masterRecords.code, value: masterRecords.value })
    .from(masterRecords)
    .where(and(eq(masterRecords.type, 'settings'), eq(masterRecords.isActive, true)));
  return new Map(rows.map((r) => [r.code ?? '', (r.value ?? '').trim()]));
});

/** ค่าตั้งต้นที่ผู้ดูแลแก้ได้จากหน้า Master Data */
export async function settingValue(code: string, fallback: string): Promise<string> {
  return (await allSettings()).get(code) || fallback;
}
