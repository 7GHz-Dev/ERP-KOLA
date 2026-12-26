/**
 * แถวทดสอบที่ส่งเข้า ERP TTN จากเมนูชั่วคราว "ทดสอบส่งแพลน → ERP TTN" (docs/TTN-TEST-PLAN.md)
 *
 * ใช้ช่องรับเดียวกับการสั่งลากจริง (kola_receive_plan) แต่แยกตัวตนของงานออกจากของจริง:
 *   source_ref = KTEST-<id ตู้>  → สั่งลากจริงภายหลัง (source_ref = id ตู้) ได้งานใหม่ ไม่ทับและไม่ถูกทับด้วยงานทดสอบ
 *   test = true                  → ฝั่ง TTN ติดป้าย "ทดสอบ" ให้ Sale เห็น
 */
export const TTN_TEST_PREFIX = 'KTEST-';

export function ttnTestRow<T extends Record<string, unknown>>(row: T): T & { source_ref: string; test: true } {
  const ref = String(row.source_ref ?? '');
  return { ...row, source_ref: ref.startsWith(TTN_TEST_PREFIX) ? ref : `${TTN_TEST_PREFIX}${ref}`, test: true };
}

const keyOf = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** ช่องของแถวชีต Transport Request ที่ใช้ (TrRow ใน transport-request/parse.ts) */
export type SheetRowForTtn = {
  transportDate: string; customer: string; bl: string; containers: string[];
  vessel: string; vesselName: string; port: string; eta: string; kind: string; source?: string;
  sheetCustomer?: string; weightKg?: number | null;
};

/**
 * ค่าจากคอลัมน์ในชีตที่ส่งให้ ERP TTN ทุกตู้ของแถว (ทั้งแถวจากงาน KOLA และแถวจากชีต)
 *   CUSTOMER → pic            → Person in Charge (PIC) ที่ TTN
 *   WEIGHT   → weight_doc_kg  → Cargo Weight (KG) ที่ TTN · เป็นน้ำหนักรวมของ BL ใส่ซ้ำทุกตู้ (ใช้ไปก่อนที่หน้า Sale น้ำหนักรายตู้แก้ที่ Fleet)
 * ชีตไม่มีน้ำหนัก = ไม่คืนช่อง weight_doc_kg (แถวจากงาน KOLA คงน้ำหนักของตู้ไว้)
 */
export function sheetValuesForTtn(row: Pick<SheetRowForTtn, 'sheetCustomer' | 'weightKg'>): { pic: string | null; weight_doc_kg?: number } {
  const pic = (row.sheetCustomer ?? '').replace(/\s+/g, ' ').trim() || null;
  const kg = Number(row.weightKg);
  return Number.isFinite(kg) && kg > 0 ? { pic, weight_doc_kg: kg } : { pic };
}

/**
 * แถวจากงาน KOLA + ค่าของแถวชีต / แพลน
 * ท่า: ใช้ Port Terminal ของงาน · งานไม่ได้กรอก = ใช้ท่าของแถวแพลน
 */
export function jobRowWithSheet<T extends Record<string, unknown>>(jobRow: T, row: Pick<SheetRowForTtn, 'sheetCustomer' | 'weightKg' | 'port'>) {
  const port = String(jobRow.port ?? '').trim() || (row.port ?? '').trim() || null;
  return { ...jobRow, ...sheetValuesForTtn(row), port };
}

/**
 * แถวชีตที่ไม่มีตู้ของงาน KOLA ให้ใช้ (จับคู่งานไม่ได้ หรืองานยังไม่มีรายการตู้) → แถวทดสอบจากข้อมูลในชีต ตู้ละแถว
 * source_ref = KTEST-SHEET-<BL>-<เลขตู้> (ส่งซ้ำ = อัปเดตงานทดสอบเดิม) · ไม่มีเลขตู้ = ไม่มีแถว (TTN รับตู้ละแถว)
 * ปลายทางใส่เฉพาะที่แน่ใจ (แท็บ MAESOT FREEZONE = MSFZ) เหมือนการสั่งลากจริง
 */
export function sheetTtnRows(row: SheetRowForTtn, jobNo: string | null) {
  const boxes = [...new Set(row.containers.map(keyOf).filter(Boolean))];
  const msfz = row.source === 'MAESOT FREEZONE';
  const text = (v: string) => v.trim() || null;
  return boxes.map((box) => ({
    source_ref: `${TTN_TEST_PREFIX}SHEET-${keyOf(row.bl)}-${box}`,
    source_job_no: jobNo,
    plan_date: row.transportDate,
    container_no: box,
    bl_no: text(row.bl),
    weight_doc_kg: null as number | null,
    port: text(row.port),
    destination: msfz ? 'MSFZ' : null,
    job_type: text(row.kind) ?? (msfz ? 'MSFZ' : text(row.source ?? '')),
    customer: text(row.customer),
    shipping: 'KOLA SHIPPING',
    shipper: text(row.customer),
    shipline: text(row.vessel),
    vessel: text(row.vesselName),
    eta: text(row.eta),
    bl_containers: boxes.length,
    test: true as const,
    ...sheetValuesForTtn(row),
  }));
}
