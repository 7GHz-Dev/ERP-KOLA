/**
 * หน้ากลางแพลนลากตู้ KOLA (/tr/plan/<key>) — Waiting → Confirmed → Request Cancellation + Web push
 * สเปก: docs/superpowers/specs/2026-12-08-plan-hub-design.md (root ของ repo)
 *
 *   shipme_transport_sent.status            waiting | confirmed | cancel_requested — แถวเดิม (ส่งไปก่อนมีหน้ากลาง) = confirmed
 *   shipme_transport_sent.destination       คอลัมน์ ท่าส่งออก ของชีต TRANSIT (ปลายทาง) · null = ยังไม่เคยจำค่า
 *   shipme_transport_sent.pending           การแก้ไขของ BL ที่ Confirmed แล้ว รอกด Confirm ที่หน้ากลาง (JSON) · null = ไม่มี
 *   shipme_transport_sent.missing           ติ๊ก "ลดออกจากแพลน" ที่เมนูส่ง — ไม่อยู่ในชีตแล้ว (ยังไม่ได้ขอยกเลิก)
 *   shipme_transport_sent.cancel_*          เหตุผล + รอบการส่งของคำขอยกเลิก (ปลายทางรับทราบครบ = ลบแถว)
 *   plan_push_subscriptions                 เครื่องที่กด "เปิดการแจ้งเตือน" ที่หน้ากลาง (Web push)
 *   plan_hub_state                          แถวเดียว — เวลาที่ถามสถานะปลายทางล่าสุด (กันถี่)
 *
 * รันซ้ำได้ · ต้องรันก่อน deploy โค้ดชุดนี้ (โค้ดอ่านคอลัมน์ใหม่) · ต้องรัน migrate:transport-rounds มาก่อน
 *
 *   npm run migrate:plan-hub
 */
import postgres from 'postgres';
import { loadEnv } from '../src/lib/env';

loadEnv();

async function main() {
  const sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: 1 });
  await sql`alter table shipme_transport_sent add column if not exists status text not null default 'confirmed'`;
  await sql`alter table shipme_transport_sent add column if not exists destination text`;
  await sql`alter table shipme_transport_sent add column if not exists pending text`;
  await sql`alter table shipme_transport_sent add column if not exists missing boolean not null default false`;
  await sql`alter table shipme_transport_sent add column if not exists cancel_reason text not null default ''`;
  await sql`alter table shipme_transport_sent add column if not exists cancel_batch_id text`;
  await sql`alter table shipme_transport_sent add column if not exists status_at timestamptz`;
  await sql`alter table shipme_transport_sent add column if not exists status_by text not null default ''`;
  await sql`
    create table if not exists plan_push_subscriptions (
      endpoint text primary key,
      p256dh text not null,
      auth text not null,
      ua text not null default '',
      created_at timestamptz not null default now()
    )`;
  await sql`alter table plan_push_subscriptions enable row level security`;
  await sql`
    create table if not exists plan_hub_state (
      id integer primary key,
      synced_at timestamptz not null
    )`;
  await sql`alter table plan_hub_state enable row level security`;
  await sql`insert into plan_hub_state (id, synced_at) values (1, 'epoch') on conflict (id) do nothing`;
  const rows = await sql<{ status: string; n: number }[]>`select status, count(*)::int as n from shipme_transport_sent group by 1 order by 1`;
  await sql.end();
  console.log(`✓ หน้ากลางแพลนลากตู้พร้อมใช้ — สำเนาแพลน: ${rows.map((r) => `${r.status} ${r.n}`).join(' · ') || 'ยังไม่มีแถว'}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
