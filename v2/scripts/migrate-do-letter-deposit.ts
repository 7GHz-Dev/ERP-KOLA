/**
 * ยอดมัดจำที่แก้เองบนจดหมายยืนยันค่ามัดจำของ EVERGREEN (หน้า 3)
 *
 *   jobs.do_letter_deposit   ข้อความในช่อง "เป็นผู้ที่สำรองจ่ายค่ามัดจำตู้ไปจริง เป็นจำนวนเงิน …"
 *                            ว่าง = ใช้ค่ามัดจำต่อตู้ × จำนวนตู้ตามเดิม
 *
 * รันซ้ำได้
 *
 *   npm run migrate:do-letter-deposit
 */
import postgres from 'postgres';
import { loadEnv } from '../src/lib/env';

loadEnv();

async function main() {
  const sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: 1 });
  await sql`alter table jobs add column if not exists do_letter_deposit text`;
  await sql.end();
  console.log('✓ jobs.do_letter_deposit พร้อมใช้');
}

main().catch((e) => { console.error(e); process.exit(1); });
