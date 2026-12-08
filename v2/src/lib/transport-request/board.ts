import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * หน้ากลางแพลนลากตู้ KOLA (/tr/plan/<key>) — ลิงก์ลับคงที่ที่ ERP KOLA / ERP SHIPME / ERP TTN ใช้ร่วมกัน (ดูได้โดยไม่ล็อกอิน)
 * ข้อมูลของหน้า: hub-board.ts · hub-store.hubBoard
 */

const PURPOSE = 'transport-plan-board';

/** ลิงก์ลับคงที่ของหน้าแพลนรวม — สร้างจาก SESSION_SECRET (เปลี่ยน secret = ลิงก์เดิมใช้ไม่ได้) */
export function boardKey(secret = process.env.SESSION_SECRET ?? ''): string {
  return createHmac('sha256', secret).update(PURPOSE).digest('hex').slice(0, 24);
}

/** ทางไปหน้ากลางในเว็บเดียวกัน (ไม่มีโดเมน) — secret สั้นเกิน = '' (ไม่มีลิงก์) */
export function boardPath(secret = process.env.SESSION_SECRET ?? ''): string {
  return secret.length >= 32 ? `/tr/plan/${boardKey(secret)}` : '';
}

export function isBoardKey(key: string, secret = process.env.SESSION_SECRET ?? ''): boolean {
  if (!secret || secret.length < 32 || !/^[0-9a-f]{24}$/.test(key)) return false;
  return timingSafeEqual(Buffer.from(key), Buffer.from(boardKey(secret)));
}

/**
 * ทางกลับหลังล็อกอิน (/login?next=…) — รับเฉพาะทางของหน้ากลางแบบตรงตัว ไม่รับโดเมน / query / ทางอื่น (กันถูกพาไปที่อื่น)
 * ไม่ตรวจว่าคีย์ถูก: คีย์ผิดหน้ากลางขึ้น "ไม่พบหน้า" เอง
 */
export function planNextPath(next: unknown): string {
  return typeof next === 'string' && /^\/tr\/plan\/[0-9a-f]{24}$/.test(next) ? next : '';
}

/**
 * รอ work ไม่เกิน ms — true = จบแล้ว (สำเร็จหรือล้มก็ตาม) · false = ยังไม่จบ ไม่รอต่อ (ไม่ throw ทั้งสองกรณี)
 * หน้ากลางใช้กับการตามรอบการส่ง: ปลายทางค้าง (SHIPME / TTN ไม่ตอบ) หน้าต้องยังเปิดได้ งานที่เหลือทำต่อหลังตอบหน้า
 */
export function settledWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), Math.max(0, ms));
    const done = () => { clearTimeout(timer); resolve(true); };
    work.then(done, done);
  });
}
