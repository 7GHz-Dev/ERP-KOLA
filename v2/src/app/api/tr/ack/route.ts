import { NextResponse } from 'next/server';
import { isBoardKey } from '@/lib/transport-request/board';
import { ackAll } from '@/lib/transport-request/hub-ack';

/**
 * ปุ่ม "รับทราบและปรับแพลน" บนการแจ้งเตือน Web push ของหน้ากลางแพลนลากตู้ (service worker public/plan-sw.js เรียก) — ผู้ใช้กำหนด 13 ธ.ค. 69
 *   POST { key, by }   key = ลิงก์ลับของหน้ากลาง (ด่านเดียว เหมือนการเปิดแจ้งเตือน) · by = ชื่อที่ตั้งไว้ในเครื่อง
 * ตอบ { ok, text } — text = ผลของ SHIPME / TTN ที่ service worker แสดงเป็นแจ้งเตือนอีกอัน
 */
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: Request) {
  const body = await req.json().catch(() => null) as { key?: unknown; by?: unknown } | null;
  if (!body || !isBoardKey(String(body.key ?? '').toLowerCase())) return NextResponse.json({ ok: false, text: 'ลิงก์ไม่ถูกต้อง' }, { status: 404 });
  return NextResponse.json(await ackAll(body.by));
}
