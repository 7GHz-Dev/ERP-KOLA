/**
 * ใส่สำเนา "ส่งแล้ว" ให้ BL ที่ ERP-KOLA ส่งไปตารางขนส่ง SHIPME ก่อนมีตาราง shipme_transport_sent (ครั้งเดียว)
 *
 * อ่าน transport_records (imported_from = 'kola') จากฐานข้อมูล SHIPME โดยตรง → BL ละ 1 แถว (วัน TRANSPORT ล่าสุด)
 * sent_by = 'ก่อนมีประวัติ' · ไม่สร้างประวัติ · BL ที่มีสำเนาแล้วไม่ทับ — รันซ้ำได้
 *
 *   SHIPME_DATABASE_URL=… npm run backfill:transport-sent
 */
import postgres from 'postgres';
import { loadEnv } from '../src/lib/env';

loadEnv();

const keyOf = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

type Rec = {
  bl: string; source: string; transport_date: string; eta: string; customer: string; containers_json: string;
  quantity: number; vessel: string; vessel_name: string; port: string; updated_at: string;
};

async function main() {
  if (!process.env.SHIPME_DATABASE_URL) {
    console.error('ต้องตั้ง SHIPME_DATABASE_URL (ฐานข้อมูลของ ERP-SHIPME)');
    process.exit(1);
  }
  const shipme = postgres(process.env.SHIPME_DATABASE_URL, { prepare: false, max: 1 });
  const kola = postgres(process.env.DATABASE_URL!, { prepare: false, max: 1 });
  const recs = await shipme<Rec[]>`
    select bl, source, transport_date, eta, customer, containers_json, quantity, vessel, vessel_name, port, updated_at
      from transport_records where imported_from = 'kola' order by transport_date desc, updated_at desc`;
  await shipme.end();

  const latest = new Map<string, Rec>();
  for (const r of recs) {
    const k = keyOf(r.bl);
    if (k && !latest.has(k)) latest.set(k, r);
  }
  let added = 0;
  for (const [k, r] of latest) {
    let containers: string[] = [];
    try { containers = JSON.parse(r.containers_json); } catch { containers = []; }
    const done = await kola`
      insert into shipme_transport_sent (bl_key, bl, source, transport_date, eta, customer, containers, quantity, vessel, vessel_name, port, sent_at, sent_by)
      values (${k}, ${r.bl}, ${r.source}, ${r.transport_date}, ${r.eta ?? ''}, ${r.customer ?? ''}, ${JSON.stringify(containers)},
              ${r.quantity ?? 0}, ${r.vessel ?? ''}, ${r.vessel_name ?? ''}, ${r.port ?? ''}, ${new Date(r.updated_at)}, 'ก่อนมีประวัติ')
      on conflict (bl_key) do nothing returning bl_key`;
    added += done.length;
  }
  await kola.end();
  console.log(`✓ SHIPME มีแถวจาก KOLA ${recs.length} แถว · ${latest.size} BL · ใส่สำเนาใหม่ ${added} BL`);
}

main().catch((e) => { console.error(e); process.exit(1); });
