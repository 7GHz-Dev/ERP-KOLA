import { and, desc, ne, sql } from 'drizzle-orm';
import { db } from '@/db';
import { jobs } from '@/db/schema';
import { intakeDefaults } from '@/lib/actions/intake';
import { SHIPPING_LINES } from '@/lib/do-letter';
import { activeParseTemplates } from '@/lib/parse-template-store';
import { intakeOptions } from '@/lib/queries/master';
import { DEFAULT_PRODUCT } from '@/lib/intake-checks';

const choice = (name: string) => ({ id: name, code: null, name });

/** สินค้าที่เคยกรอกในงาน เรียงตามที่ใช้บ่อย — ไม่มีใน Master Data จึงดึงจากงานจริง */
async function usedProducts() {
  const rows = await db.select({ name: jobs.product }).from(jobs)
    .where(and(ne(jobs.product, ''), sql`length(${jobs.product}) <= 60`))
    .groupBy(jobs.product).orderBy(desc(sql`count(*)`)).limit(30);
  return [...new Set([DEFAULT_PRODUCT, ...rows.map((r) => r.name!.trim())])].map(choice);
}

/** ตัวเลือกในช่องของฟอร์มรับงาน — แผงแก้ข้อมูล BL ใช้ชุดเดียวกัน */
export async function intakeFormOptions() {
  const [master, products] = await Promise.all([intakeOptions(), usedProducts()]);
  return {
    ...master,
    products,
    // รายชื่อเดียวกับแบบฟอร์มจดหมายแลก DO · ที่นั่นเก็บ YANG MING ไว้เป็น "KOLA YANG MING"
    shiplines: SHIPPING_LINES.map((l) => choice(l.replace('KOLA ', ''))),
  };
}

/**
 * ข้อมูลตั้งต้นของฟอร์มรับงาน (ตัวเลือก Master Data · ค่าตั้งต้น · แบบร่างพื้นที่อ่าน PDF)
 * ใช้ร่วมกันระหว่างหน้า Arrival notice upload กับหน้า Waiting list — ฟอร์มเดียวกัน ค่าตั้งต้นต้องตรงกัน
 */
export async function intakeSetup() {
  const [options, ids, templates] = await Promise.all([
    intakeFormOptions(),
    intakeDefaults(),
    activeParseTemplates(),
  ]);
  // DEM / DET ตั้งต้นเป็น N/A (ว่าง) — FAH กรอกจาก Invoice DO ที่หน้า Upload Invoice of D/O ก่อนส่ง Partner
  const demDays = '';
  const detDays = '';
  const pick = (list: { code: string | null; name: string }[], code: string) =>
    list.find((o) => o.code?.toUpperCase() === code)?.name ?? list[0]?.name ?? '';
  const defaults = {
    consigneeId: ids.consigneeId,
    notifyId: ids.notifyId,
    portId: ids.portId,
    jobTypeId: ids.jobTypeId,
    demDays,
    detDays,
    containerType: pick(options.containerTypes, '40'),
    packageType: pick(options.packageTypes, 'UNIT'),
  };
  return { options, ids, defaults, templates };
}

