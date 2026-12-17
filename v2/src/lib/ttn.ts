import { inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { haulPlans } from '@/db/schema';
import { demUntil, detUntil, doStage, DO_TEXT } from '@/lib/haul-risk';
import { ttnTestRow } from '@/lib/ttn-test-row';
import { podShort } from '@/lib/transport-request/hub-board';

/**
 * ส่งแพลนลากตู้เข้า ERP TTN (ทีมจัดรถ) — เรียกตอน NAMKANG กด "สั่งลาก" ที่หน้า Transport Request
 *
 * ฝั่ง TTN เป็น Supabase แยกโปรเจกต์ รับผ่าน RPC public.kola_receive_plan (security definer)
 * ด้วย publishable key ของ TTN + คีย์ลับของการเชื่อม — ไม่ต้องถือ secret key ของ TTN
 *   TTN_SUPABASE_URL       https://<ref>.supabase.co
 *   TTN_SUPABASE_ANON_KEY  publishable key ของ TTN
 *   TTN_INBOUND_KEY        คีย์ลับ (ฝั่ง TTN เก็บเป็น sha256 ใน integration_keys)
 *
 * ตู้ละแถว ผูกด้วย id ตู้ของ KOLA — ส่งซ้ำได้ (เปลี่ยนวันลาก) ฝั่ง TTN ไม่ทับคนขับ/ราคาที่จัดไว้
 * ผลการส่งเก็บใน haul_plans.ttn_sent_at / ttn_error ให้หน้าเว็บบอกว่าตู้ไหนยังไม่ถึง TTN
 */
export function ttnConfigured() {
  return Boolean(process.env.TTN_SUPABASE_URL && process.env.TTN_SUPABASE_ANON_KEY && process.env.TTN_INBOUND_KEY);
}

type Row = {
  container_id: string; container_no: string | null; weight: string | null; job_no: string; bl_no: string | null;
  shipper: string | null; shipline: string | null; vessel: string | null; voyage: string | null; eta: string | null;
  eta_official: boolean; dem_days: number; det_days: number; combined: boolean; terminal: string | null;
  job_type: string | null; job_type_short: string | null; do_exchanged_at: string | null; do_pay_amount: string | null;
  do_claimed_at: string | null; bl_containers: number; haul_date: string; product: string | null; pod: string | null;
  pod_code: string | null; pod_short: string | null;
};

export type TtnRow = Record<string, string | number | boolean | null>;

/**
 * แถวที่ส่ง TTN ของตู้ในแพลน (วันลากจาก haul_plans)
 * testDate = เมนูทดสอบ: ตู้ไม่ต้องมีแพลน ใช้วันลากที่ส่งมาแทน (ไม่อ่าน/ไม่เขียน haul_plans)
 */
export async function ttnRows(containerIds: string[], testDate?: string): Promise<TtnRow[]> {
  if (!containerIds.length) return [];
  const from = testDate
    ? sql`containers c
      join jobs j on j.id = c.job_id`
    : sql`haul_plans hp
      join containers c on c.id = hp.container_id
      join jobs j on j.id = hp.job_id`;
  const haulDate = testDate ? sql`${testDate}::text` : sql`hp.haul_date::text`;
  const idCol = testDate ? sql`c.id` : sql`hp.container_id`;
  const rows = await db.execute<Row>(sql`
    select c.id as container_id, c.container_no, c.weight::text as weight, j.job_no, j.bl_no,
           shipper.name as shipper, j.shipline, j.vessel, j.voyage, j.eta::text as eta, j.eta_is_official as eta_official,
           j.dem_days, j.det_days, j.dem_det_combined as combined, terminal.name as terminal, jt.name as job_type, jt.short_name as job_type_short,
           j.do_exchanged_at::text as do_exchanged_at, j.do_pay_amount::text as do_pay_amount,
           j.do_claimed_at::text as do_claimed_at,
           (select count(*)::int from containers x where x.job_id = j.id) as bl_containers,
           j.product, pod.name as pod, pod.code as pod_code, pod.short_name as pod_short,
           ${haulDate} as haul_date
      from ${from}
      left join master_records shipper on shipper.id = j.shipper_id
      left join master_records terminal on terminal.id = j.terminal_id
      left join master_records jt on jt.id = j.job_type_id
      left join master_records pod on pod.id = j.port_id
     where ${idCol} in (${sql.join(containerIds.map((id) => sql`${id}`), sql`, `)})
  `);
  return rows.map((r) => {
    const msfz = /MSFZ/i.test(`${r.job_type_short ?? ''} ${r.job_type ?? ''}`);
    return {
      source_ref: r.container_id,
      source_job_no: r.job_no,
      plan_date: r.haul_date,
      container_no: (r.container_no ?? '').replace(/[\s-]/g, '').toUpperCase(),
      bl_no: r.bl_no?.trim() || null,
      weight_doc_kg: r.weight ? Number(r.weight) : null,
      port: r.terminal,
      // ปลายทาง/ประเภทงานใช้ค่าตามตัวเลือกของ TTN เฉพาะที่แน่ใจ (MSFZ) — นอกนั้นให้ทีมจัดรถเลือกเอง
      destination: msfz ? 'MSFZ' : null,
      job_type: msfz ? 'MSFZ - รถยนต์เก่า' : (r.job_type_short || r.job_type),
      customer: r.shipper,
      shipping: 'KOLA SHIPPING',
      shipper: r.shipper,
      shipline: r.shipline,
      vessel: [r.vessel, r.voyage].filter(Boolean).join(' ') || null,
      eta: r.eta,
      eta_official: Boolean(r.eta_official),
      do_status: DO_TEXT[doStage({ doExchangedAt: r.do_exchanged_at, doPayAmount: r.do_pay_amount, doClaimedAt: r.do_claimed_at })],
      dem_free_until: demUntil({ eta: r.eta, demDays: Number(r.dem_days) || 0 }),
      det_days: Number(r.det_days) || null,
      // Last DET date: ปกติ = วันลาก + DET − 1 · Combine = ETA + DET − 1
      return_due_date: detUntil({ eta: r.eta, detDays: Number(r.det_days) || 0, combined: Boolean(r.combined) }, r.haul_date),
      bl_containers: Number(r.bl_containers) || null,
      // ชนิดสินค้า / PORT OF DISCHARGE ของงาน KOLA (หน้ากลางแพลนลากตู้ 8 ธ.ค. 69) — TTN ใช้แทนค่าคงที่ Used car / LCH เมื่อมีค่า
      product: r.product?.trim() || null,
      // pod แบบย่อ (LCH) — ตรงกับรหัสสถานที่ของ TTN จึงจับคู่ Origin ได้เอง
      pod: podShort({ code: r.pod_code, name: r.pod, shortName: r.pod_short }) || null,
    };
  }).filter((r) => r.container_no);
}

export type TtnResult = { ok: true; inserted: number; updated: number; locked: number } | { ok: false; error: string };

/**
 * เรียก RPC ของ ERP TTN (ฟังก์ชัน kola_* รับคีย์ลับใน p_key) — ไม่ throw
 * missing = ข้อความเมื่อ TTN ยังไม่มีฟังก์ชันนี้ (ยังไม่ได้รัน migration ฝั่ง TTN)
 */
export async function ttnRpc<T>(fn: string, args: Record<string, unknown>, missing: string): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  if (!ttnConfigured()) {
    return { ok: false, error: 'ยังไม่ได้ตั้งค่าการเชื่อม ERP TTN (TTN_SUPABASE_URL / TTN_SUPABASE_ANON_KEY / TTN_INBOUND_KEY)' };
  }
  try {
    const res = await fetch(`${process.env.TTN_SUPABASE_URL!.replace(/\/$/, '')}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: {
        apikey: process.env.TTN_SUPABASE_ANON_KEY!,
        authorization: `Bearer ${process.env.TTN_SUPABASE_ANON_KEY!}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ p_key: process.env.TTN_INBOUND_KEY, ...args }),
      signal: AbortSignal.timeout(20_000),
      cache: 'no-store',
    });
    const text = await res.text();
    if (!res.ok) {
      let msg = text.slice(0, 200);
      try { msg = (JSON.parse(text) as { message?: string }).message ?? msg; } catch { /* ข้อความดิบ */ }
      return { ok: false, error: res.status === 404 ? missing : `ERP TTN ตอบ ${res.status}: ${msg}` };
    }
    return { ok: true, data: JSON.parse(text) as T };
  } catch (e) {
    return { ok: false, error: `ติดต่อ ERP TTN ไม่ได้: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** เรียกช่องรับแพลนของ TTN ด้วยแถวที่ load คืนมา — ไม่ throw และไม่เขียนฐานข้อมูล */
async function sendRows(load: () => Promise<TtnRow[]>): Promise<TtnResult> {
  let rows: TtnRow[];
  try { rows = await load(); } catch (e) {
    return { ok: false, error: `ติดต่อ ERP TTN ไม่ได้: ${e instanceof Error ? e.message : String(e)}` };
  }
  const res = await ttnRpc<{ inserted?: number; updated?: number; locked?: number }>('kola_receive_plan', { p_rows: rows },
    'ERP TTN ยังไม่มีช่องรับแพลน (ยังไม่ได้รัน migration kola_inbound)');
  if (!res.ok) return res;
  return { ok: true, inserted: res.data.inserted ?? 0, updated: res.data.updated ?? 0, locked: res.data.locked ?? 0 };
}

const SHIPPING_MISSING = 'ERP TTN ยังไม่มีช่องรับชิปปิ้ง (ยังไม่ได้รัน migration kola_shipping_contacts)';
/** ชุดที่ส่งล่าสุดของ instance นี้ — เหมือนเดิมภายในเวลานี้ = ไม่ส่งซ้ำ (หน้ากลางเปิดถี่ / TTN สะกิดทุกครั้งที่เปิดหน้า) */
const SHIPPING_SAME_MS = 5 * 60_000;
let lastShipping = { body: '', at: 0 };

/** ชื่อ / เบอร์ชิปปิ้งจาก SHIPME → plan_shipping_contacts ของตู้ใน Transport plan (ค่าที่ Senior Fleet แก้เองที่ TTN ไม่ถูกทับ) */
export async function sendTtnShipping(rows: { bl: string; plan_date: string; name: string; phone: string }[]) {
  if (!rows.length || !ttnConfigured()) return { ok: true as const, skipped: true };
  const body = JSON.stringify(rows);
  if (body === lastShipping.body && Date.now() - lastShipping.at < SHIPPING_SAME_MS) return { ok: true as const, skipped: true };
  const res = await ttnRpc<{ set?: number }>('kola_set_shipping_contacts', { p_rows: rows }, SHIPPING_MISSING);
  if (res.ok) lastShipping = { body, at: Date.now() };
  else console.error('[ttn-shipping]', res.error);
  return res;
}

const ROUND_MISSING = 'ERP TTN ยังไม่มีช่องรับรอบการส่ง (ยังไม่ได้รัน migration kola_rounds)';

/** ส่งรอบการส่งไปรอที่ ERP TTN (ยังไม่เปลี่ยนงานที่ TTN จนกว่า Sale KOLA กดรับทราบ) — คืนสถานะของรอบที่ TTN */
export async function sendTtnRound(round: { id: string; sent_at: string; sent_by: string; ops: unknown[] }) {
  return ttnRpc<{ status: string }>('kola_receive_round', { p_round: round }, ROUND_MISSING);
}

export type TtnRoundStatus = { id: string; status: string; acked_at: string | null; acked_by: string | null; summary: string | null };

/**
 * "รับทราบและปรับแพลน" แทน Sale KOLA — กดจากการแจ้งเตือน / หน้ากลางของ KOLA (ผู้ใช้กำหนด 13 ธ.ค. 69)
 * ids = รอบที่ KOLA เห็นว่ารอรับทราบ · by = ชื่อที่ผู้กดตั้งไว้ในเครื่อง (TTN ต่อท้าย "(หน้ากลาง KOLA)")
 */
export async function ttnRoundAck(ids: string[], by: string) {
  return ttnRpc<{ done: { id: string; summary: string }[] }>('kola_round_ack_by_key', { p_ids: ids, p_by: by },
    'ERP TTN ยังไม่มีช่องรับทราบจาก KOLA (ยังไม่ได้รัน migration kola_round_ack_by_key)');
}

/** สถานะรับทราบของรอบที่ส่งไป ERP TTN */
export async function ttnRoundStatus(ids: string[]) {
  return ttnRpc<TtnRoundStatus[]>('kola_round_status', { p_ids: ids }, ROUND_MISSING);
}

/**
 * เมนูชั่วคราว "ทดสอบส่งแพลน → ERP TTN" — ส่งแถวที่เตรียมไว้เข้า TTN เป็นงานทดสอบ (ทุกแถวติด KTEST- + test · ttn-test-row.ts)
 * ไม่อ่าน/ไม่เขียน haul_plans และไม่บันทึกอะไรฝั่ง KOLA · แบ่งส่งครั้งละ 400 แถว (TTN รับไม่เกิน 500) หยุดที่ก้อนแรกที่ไม่ผ่าน
 */
export async function sendTtnTestRows(rows: TtnRow[]): Promise<TtnResult & { sent: number }> {
  const all = rows.map(ttnTestRow);
  const total = { inserted: 0, updated: 0, locked: 0 };
  let sent = 0;
  for (let i = 0; i < all.length; i += 400) {
    const part = all.slice(i, i + 400);
    const r = await sendRows(async () => part);
    if (!r.ok) return { ok: false, error: sent ? `${r.error} (ส่งไปแล้ว ${sent} ตู้ ก่อนติดปัญหา)` : r.error, sent };
    total.inserted += r.inserted; total.updated += r.updated; total.locked += r.locked;
    sent += part.length;
  }
  return { ok: true, ...total, sent };
}

/** ส่งตู้เข้า TTN แล้วบันทึกผลลง haul_plans — ไม่ throw (แพลนฝั่ง KOLA บันทึกไปแล้ว) */
export async function pushToTtn(containerIds: string[]): Promise<TtnResult> {
  const ids = [...new Set(containerIds)];
  if (!ids.length) return { ok: true, inserted: 0, updated: 0, locked: 0 };
  const result = await sendRows(() => ttnRows(ids));
  const now = new Date();
  await db.update(haulPlans)
    .set(result.ok ? { ttnSentAt: now, ttnError: null } : { ttnError: result.error.slice(0, 300) })
    .where(inArray(haulPlans.containerId, ids));
  return result;
}
