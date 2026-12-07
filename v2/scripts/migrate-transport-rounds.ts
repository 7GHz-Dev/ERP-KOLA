/**
 * แพลนลากตู้: รอบการส่ง + ปลายทางกดรับทราบ (docs/SHIPME-TRANSPORT-REQUEST.md)
 *
 *   transport_rounds                       1 แถวต่อการกดส่ง 1 ครั้ง — รายการที่ส่งให้ SHIPME / TTN + สถานะส่งถึง / รับทราบ
 *   shipme_transport_sent.sheet_customer   คอลัมน์ CUSTOMER ของชีต (ไป ERP TTN เป็น PIC)
 *   shipme_transport_sent.weight_kg        คอลัมน์ WEIGHT ของชีต (ไป ERP TTN เป็น Cargo Weight)
 *     ทั้งสองคอลัมน์ null = สำเนาเก่าที่ยังไม่เคยจำค่า (ไม่นับเป็นการแก้)
 *
 * รันซ้ำได้ · ต้องรันก่อน deploy โค้ดชุดนี้ (โค้ดอ่านคอลัมน์ใหม่)
 *
 *   npm run migrate:transport-rounds
 */
import postgres from 'postgres';
import { loadEnv } from '../src/lib/env';

loadEnv();

async function main() {
  const sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: 1 });
  await sql`alter table shipme_transport_sent add column if not exists sheet_customer text`;
  await sql`alter table shipme_transport_sent add column if not exists weight_kg text`;
  await sql`
    create table if not exists transport_rounds (
      batch_id text primary key,
      at timestamptz not null default now(),
      by text not null default '',
      shipme_ops text not null default '[]',
      ttn_ops text not null default '[]',
      shipme_state text not null default 'none',
      shipme_detail text not null default '',
      shipme_acked_at timestamptz,
      shipme_acked_by text not null default '',
      ttn_state text not null default 'none',
      ttn_detail text not null default '',
      ttn_acked_at timestamptz,
      ttn_acked_by text not null default ''
    )`;
  await sql`create index if not exists transport_rounds_at_idx on transport_rounds (at)`;
  await sql`alter table transport_rounds enable row level security`;
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from transport_rounds`;
  await sql.end();
  console.log(`✓ transport_rounds พร้อมใช้ (${n} รอบ) · shipme_transport_sent มีคอลัมน์ sheet_customer / weight_kg แล้ว`);
}

main().catch((e) => { console.error(e); process.exit(1); });
