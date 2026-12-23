/**
 * Transaction No. ที่อ่านได้จาก Slip โอนเงิน (แลก DO — MAY · ANN)
 *
 *   files.slip_txn   ว่าง (null) = ยังไม่เคยอ่าน · '' = อ่านแล้วไม่พบเลข
 *
 * เพิ่มคอลัมน์อย่างเดียว ไม่แตะข้อมูลเดิม รันซ้ำได้ — สลิปเก่าหน้าเว็บจะอ่านให้เองตอนเปิดดู
 *
 *   npm run migrate:slip-txn
 */
import postgres from 'postgres';
import { loadEnv } from '../src/lib/env';

loadEnv();

async function main() {
  const sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: 1 });
  await sql`alter table files add column if not exists slip_txn text`;
  await sql.end();
  console.log('✓ files.slip_txn พร้อมใช้');
}

main().catch((e) => { console.error(e); process.exit(1); });
