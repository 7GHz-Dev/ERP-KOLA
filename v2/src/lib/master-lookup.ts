/**
 * จับชื่อในไฟล์ตารางงาน (Excel / ข้อความที่วาง) กับ Master Data — ฟังก์ชันล้วน ไม่แตะฐานข้อมูล
 *
 * ไล่จากชื่อย่อที่รู้จัก ไปรหัส ไปชื่อเต็ม แล้วค่อยแบบขึ้นต้นตรงกัน
 * ชั้นสุดท้ายจำเป็นเพราะชื่อในไฟล์มักถูกตัดท้ายจากคอลัมน์ที่แคบ เช่น "SALIM AND"
 */
export type MasterRow = { id: string; type: string; code: string | null; name: string };

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9ก-๙]/g, '');

/**
 * ชื่อย่อในไฟล์ที่ไม่ตรงกับชื่อใน Master — คู่ตรงข้ามของ shortName() ใน job-template.ts ที่ย่อชื่อตอน export
 *
 * "MSFZ - รถยนต์เก่า" ชี้ที่รหัส MU ตรง ๆ — ห้ามจับด้วยชื่อ เพราะ MU / MUO ชื่อขึ้นต้นเหมือนกัน
 * ("MSFZ - USED CAR (KOLA SP)" / "(OTHER SP)") และตัวที่อยู่ก่อนในรายการคือ MUO
 * งานที่ notify ไม่ใช่ KOLA ถูกเปลี่ยนเป็น MUO ต่อโดย usedCarJobType()
 */
const ALIAS: Record<string, (m: MasterRow) => boolean> = {
  MSFZ: (m) => /MAESOT\s*FREEZONE/i.test(m.name),
  KOLA: (m) => /KOLA\s*SHIPPING/i.test(m.name),
  'MSFZ - รถยนต์เก่า': (m) => (m.code ?? '').toUpperCase() === 'MU',
};

/** หา id จากชื่อในไฟล์ — ไม่เจอคืน null ให้ไปขึ้นเป็นคำเตือน */
export function lookupMaster(pool: MasterRow[], type: string, value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  const list = pool.filter((m) => m.type === type);

  const alias = ALIAS[v];
  if (alias) {
    const hit = list.find(alias);
    if (hit) return hit.id;
  }

  const t = norm(v);
  return (
    list.find((m) => norm(m.code ?? '') === t)?.id
    ?? list.find((m) => norm(m.name) === t)?.id
    ?? list.find((m) => norm(m.name).startsWith(t) && t.length >= 4)?.id
    ?? null
  );
}
