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
};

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
    weight_doc_kg: null,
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
  }));
}
