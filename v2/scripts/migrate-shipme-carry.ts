/**
 * เหตุการณ์ตู้ตกค้างที่ ERP SHIPME กด — ตาราง shipme_carries
 * สเปก: docs/superpowers/specs/2026-12-23-shipme-carryover-design.md (root ของ repo)
 *
 * สร้างตารางใหม่อย่างเดียว ไม่แตะข้อมูลเดิม รันซ้ำได้ · ต้องรันก่อน deploy โค้ดชุดนี้ (หน้ากลางอ่านตารางนี้)
 *
 *   npm run migrate:shipme-carry
 */
import postgres from 'postgres';
import { loadEnv } from '../src/lib/env';

loadEnv();

async function main() {
  const sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: 1 });
  await sql`
    create table if not exists shipme_carries (
      id text primary key,
      kind text not null,
      ref_id text not null default '',
      bl_key text not null,
      bl text not null,
      from_date text not null,
      to_date text not null,
      reason text not null default '',
      "by" text not null default '',
      at timestamptz not null,
      boxes integer not null default 0,
      batch_id text not null default '',
      state text not null,
      detail text not null default '',
      ttn_note text not null default '',
      acked_at timestamptz,
      acked_by text not null default '',
      reported text not null default ''
    )`;
  await sql`create index if not exists shipme_carries_bl_key_idx on shipme_carries (bl_key)`;
  await sql`create index if not exists shipme_carries_state_idx on shipme_carries (state)`;
  await sql`alter table shipme_carries enable row level security`;
  const [n] = await sql<{ events: number; carried: number }[]>`
    select (select count(*)::int from shipme_carries) as events, (select count(*)::int from plan_carryovers) as carried`;
  await sql.end();
  console.log(`✓ shipme_carries พร้อมใช้ — ${n.events} แถว · plan_carryovers เดิม ${n.carried} แถว`);
}

main().catch((e) => { console.error(e); process.exit(1); });
