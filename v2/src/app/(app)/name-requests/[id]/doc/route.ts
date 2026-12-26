import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { masterRecords } from '@/db/schema';
import { currentUser, roleAllows } from '@/lib/auth';
import { NAME_REQUEST_APPROVERS, readNameRequest } from '@/lib/name-request';
import { downloadFile } from '@/lib/storage';

/** เอกสารที่แนบมากับคำขอเพิ่มชื่อ — ใบงานยังไม่ถูกบันทึก จึงยังไม่อยู่ใน /files/[id] */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new NextResponse('กรุณาเข้าสู่ระบบ', { status: 401 });
  if (!roleAllows(user.role, NAME_REQUEST_APPROVERS)) return new NextResponse('เปิดได้เฉพาะ Senior หรือ Head Officer', { status: 403 });

  const { id } = await params;
  const [row] = await db.select({ isActive: masterRecords.isActive, value: masterRecords.value })
    .from(masterRecords).where(eq(masterRecords.id, id)).limit(1);
  const doc = row ? readNameRequest(row)?.doc : null;
  if (!doc) return new NextResponse('ไม่พบไฟล์', { status: 404 });

  try {
    const { body } = await downloadFile(doc.key);
    return new NextResponse(new Uint8Array(body), {
      headers: {
        // หน้ารับงานรับเฉพาะ PDF — ไม่ใช้ชนิดที่เบราว์เซอร์แจ้งมา กันไฟล์อื่นถูกเปิดเป็นหน้าเว็บ
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(doc.name)}`,
        'Cache-Control': 'private, max-age=300',
      },
    });
  } catch (error) {
    return new NextResponse(`เปิดไฟล์ไม่สำเร็จ: ${error instanceof Error ? error.message : String(error)}`, { status: 502 });
  }
}
