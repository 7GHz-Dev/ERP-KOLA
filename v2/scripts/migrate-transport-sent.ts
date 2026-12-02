/**
 * Transport Request → SHIPME: สถานะส่งแล้ว + แก้ไขหลังส่ง
 *
 *   shipme_transport_sent     สิ่งที่ส่งไปตารางขนส่ง SHIPME ล่าสุดของแต่ละ BL (1 แถวต่อ BL)
 *   shipme_transport_changes  ประวัติการส่ง / แก้ไข (เพิ่ม · แก้ · ย้ายวัน · ลบ)
 *
 * รันซ้ำได้ · ของเดิมที่ส่งไปก่อนมีตารางนี้ → npm run backfill:transport-sent
 *
 *   npm run migrate:transport-sent
 */
import postgres from 'postgres';
import { loadEnv } from '../src/lib/env';

loadEnv();

async function main() {
  const sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: 1 });
  await sql`
    create table if not exists shipme_transport_sent (
      bl_key text primary key,
      bl text not null,
      source text not null,
      transport_date text not null,
      eta text not null default '',
      customer text not null default '',
      containers text not null default '[]',
      quantity integer not null default 0,
      vessel text not null default '',
      vessel_name text not null default '',
      port text not null default '',
      job_id text,
      sent_at timestamptz not null default now(),
      sent_by text not null default ''
    )`;
  await sql`create index if not exists shipme_transport_sent_date_idx on shipme_transport_sent (transport_date)`;
  await sql`alter table shipme_transport_sent enable row level security`;
  await sql`
    create table if not exists shipme_transport_changes (
      id text primary key,
      batch_id text not null,
      at timestamptz not null default now(),
      by text not null,
      action text not null,
      bl text not null,
      source text not null default '',
      transport_date text not null default '',
      from_date text not null default '',
      fields text not null default '{}',
      line_ok boolean
    )`;
  await sql`create index if not exists shipme_transport_changes_at_idx on shipme_transport_changes (at)`;
  await sql`create index if not exists shipme_transport_changes_date_idx on shipme_transport_changes (transport_date)`;
  await sql`create index if not exists shipme_transport_changes_batch_idx on shipme_transport_changes (batch_id)`;
  await sql`alter table shipme_transport_changes enable row level security`;
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from shipme_transport_sent`;
  await sql.end();
  console.log(`✓ shipme_transport_sent / shipme_transport_changes พร้อมใช้ · สำเนาที่มีอยู่ ${n} BL`);
}

main().catch((e) => { console.error(e); process.exit(1); });
