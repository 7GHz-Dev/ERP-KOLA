/**
 * ตู้ตกค้างของหน้ากลางแพลนลากตู้ (ลากไม่ทันวันแพลน ย้ายทั้ง BL ไปวันใหม่) — ตาราง plan_carryovers
 * สเปก: docs/superpowers/specs/2026-12-23-plan-carryover-design.md (root ของ repo)
 *
 * สร้างตารางใหม่อย่างเดียว ไม่แตะข้อมูลเดิม รันซ้ำได้ · ต้องรันก่อน deploy โค้ดชุดนี้ (หน้ากลางอ่านตารางนี้)
 *
 *   npm run migrate:plan-carryover
 */
import postgres from 'postgres';
import { loadEnv } from '../src/lib/env';

loadEnv();

async function main() {
  const sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: 1 });
  await sql`
    create table if not exists plan_carryovers (
      id text primary key,
      bl_key text not null,
      bl text not null,
      from_date text not null,
      to_date text not null,
      reason text not null,
      "row" text not null,
      batch_id text not null,
      "by" text not null,
      at timestamptz not null default now(),
      open boolean not null default true
    )`;
  await sql`create index if not exists plan_carryovers_bl_key_idx on plan_carryovers (bl_key)`;
  await sql`create index if not exists plan_carryovers_from_date_idx on plan_carryovers (from_date)`;
  await sql`alter table plan_carryovers enable row level security`;
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from plan_carryovers`;
  await sql.end();
  console.log(`✓ plan_carryovers พร้อมใช้ — ${n} แถว`);
}

main().catch((e) => { console.error(e); process.exit(1); });
