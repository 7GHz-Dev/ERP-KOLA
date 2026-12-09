import { NextResponse } from 'next/server';
import { isBoardKey } from '@/lib/transport-request/board';

/**
 * manifest ของหน้ากลางแพลนลากตู้ — iPhone / iPad รับ Web push ได้เฉพาะเมื่อ "เพิ่มไปยังหน้าจอโฮม" แล้วเปิดจากไอคอน
 * start_url ต้องเป็นลิงก์ลับของหน้ากลาง จึงสร้างต่อ key (ไม่ใช่ไฟล์คงที่ใน public)
 */
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ key: string }> }) {
  const key = String((await params).key ?? '').toLowerCase();
  if (!isBoardKey(key)) return new NextResponse('not found', { status: 404 });
  return NextResponse.json({
    name: 'แพลนลากตู้ KOLA', short_name: 'แพลน KOLA', start_url: `/tr/plan/${key}`, scope: '/tr/plan/', display: 'standalone',
    background_color: '#ffffff', theme_color: '#0f172a', lang: 'th',
    icons: [
      { src: '/truck-pwa-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/truck-pwa-512.png', sizes: '512x512', type: 'image/png' },
    ],
  }, { headers: { 'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': 'private, max-age=3600' } });
}
