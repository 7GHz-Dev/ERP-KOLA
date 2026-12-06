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
