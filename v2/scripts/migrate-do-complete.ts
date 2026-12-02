/**
 * แถบ DO Complete ในหน้าจัดการแลก DO — สายเรืออนุมัติ DO แล้ว
 *
 *   jobs.do_completed_at / do_completed_by
 *
 * รันซ้ำได้ · งานที่ส่งแลกไปแล้วก่อนหน้านี้ยังอยู่แถบ ส่งแลก DO แล้ว จนกว่า ANN จะกดได้รับอนุมัติ
 *
 *   npm run migrate:do-complete
 */
import postgres from 'postgres';
import { loadEnv } from '../src/lib/env';

loadEnv();

async function main() {
  const sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: 1 });
  await sql`alter table jobs add column if not exists do_completed_at timestamptz`;
  await sql`alter table jobs add column if not exists do_completed_by text`;
  const [row] = await sql`select count(*)::int as n from jobs where do_completed_at is not null`;
  console.log(`jobs.do_completed_at พร้อม · DO Complete แล้ว ${row.n} งาน`);
  await sql.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
