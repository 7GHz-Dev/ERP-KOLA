import { NextResponse } from 'next/server';
import { pushConfigured, removeSubscription, saveSubscription } from '@/lib/push/plan-push';
import { isBoardKey } from '@/lib/transport-request/board';

/**
 * เปิด / ปิดการแจ้งเตือน Web push ของหน้ากลางแพลนลากตู้ — ไม่ต้องล็อกอิน (คนของ SHIPME / TTN ไม่มีบัญชี KOLA)
 * ใช้ลิงก์ลับของหน้ากลาง (key) เป็นด่าน: ไม่รู้ลิงก์ = ลงทะเบียนไม่ได้
 *   POST   { key, subscription }   subscription = PushSubscription.toJSON()
 *   DELETE { key, endpoint }
 */
export const dynamic = 'force-dynamic';

async function read(req: Request): Promise<Record<string, unknown> | null> {
  const body = await req.json().catch(() => null);
  return body && typeof body === 'object' && isBoardKey(String((body as { key?: unknown }).key ?? '').toLowerCase())
    ? (body as Record<string, unknown>) : null;
}

export async function POST(req: Request) {
  const body = await read(req);
  if (!body) return NextResponse.json({ ok: false }, { status: 404 });
  if (!pushConfigured()) return NextResponse.json({ ok: false, detail: 'ยังไม่ได้ตั้งค่าการแจ้งเตือน' }, { status: 503 });
  const ok = await saveSubscription(body.subscription, req.headers.get('user-agent') ?? '').catch(() => false);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ ok: false }, { status: 400 });
}

export async function DELETE(req: Request) {
  const body = await read(req);
  if (!body) return NextResponse.json({ ok: false }, { status: 404 });
  await removeSubscription(String(body.endpoint ?? '')).catch(() => undefined);
  return NextResponse.json({ ok: true });
}
