import { after } from 'next/server';
import { todayBangkok } from '@/lib/haul-risk';
import { syncTtnShipping } from '@/lib/transport-request/hub-store';
import { syncRounds } from '@/lib/transport-request/hub-sync';

/**
 * ช่องสะกิดของหน้ากลางแพลนลากตู้ — ERP SHIPME / ERP TTN เรียกหลังคนปลายทางกด "รับทราบ" รอบการส่ง
 * KOLA จะไปถามสถานะรับทราบเอง (hub-sync.syncRounds) แล้วแจ้ง Web push ทันที ไม่ต้องรอมีคนเปิดหน้ากลาง
 * เปิดสาธารณะได้: ไม่รับข้อมูล ไม่คืนข้อมูล และเว้นระยะขั้นต่ำ 3 วินาที (ยิงรัวไม่ทำให้ KOLA เรียกปลายทางรัว)
 * เบราว์เซอร์ของ TTN เรียกข้ามโดเมนด้วย fetch(…, { mode: 'no-cors' }) — ไม่ต้องตั้ง CORS
 * หน้า Transport plan ของ TTN สะกิดตอนเปิดหน้าด้วย → ส่งชื่อ / เบอร์ชิปปิ้งจาก SHIPME ให้ TTN (เว้นระยะ 30 วินาทีต่อ instance · ผู้ใช้กำหนด 17 ธ.ค. 69)
 */
const SHIPPING_GAP_MS = 30_000;
let shippingAt = 0;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
export const dynamic = 'force-dynamic';

export async function POST() {
  after(() => syncRounds({ minSeconds: 3 }));
  if (Date.now() - shippingAt > SHIPPING_GAP_MS) {
    shippingAt = Date.now();
    after(() => syncTtnShipping(addDays(todayBangkok(), -1)));
  }
  return new Response(null, { status: 204 });
}
