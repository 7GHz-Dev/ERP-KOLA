import { after } from 'next/server';
import { syncRounds } from '@/lib/transport-request/hub-sync';

/**
 * ช่องสะกิดของหน้ากลางแพลนลากตู้ — ERP SHIPME / ERP TTN เรียกหลังคนปลายทางกด "รับทราบ" รอบการส่ง
 * KOLA จะไปถามสถานะรับทราบเอง (hub-sync.syncRounds) แล้วแจ้ง Web push ทันที ไม่ต้องรอมีคนเปิดหน้ากลาง
 * เปิดสาธารณะได้: ไม่รับข้อมูล ไม่คืนข้อมูล และเว้นระยะขั้นต่ำ 3 วินาที (ยิงรัวไม่ทำให้ KOLA เรียกปลายทางรัว)
 * เบราว์เซอร์ของ TTN เรียกข้ามโดเมนด้วย fetch(…, { mode: 'no-cors' }) — ไม่ต้องตั้ง CORS
 */
export const dynamic = 'force-dynamic';

export async function POST() {
  after(() => syncRounds({ minSeconds: 3 }));
  return new Response(null, { status: 204 });
}
