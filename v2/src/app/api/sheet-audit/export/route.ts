import { currentUser, roleAllows } from '@/lib/auth';
import { loadSheetAudit } from '@/lib/sheet-audit/load';
import { sheetAuditFileName, sheetAuditXlsx } from '@/lib/sheet-audit/xlsx';

export const dynamic = 'force-dynamic';

/**
 * ดาวน์โหลดผลการตรวจข้อมูลกับชีต Transport Request เป็น Excel — ADMIN เท่านั้น (สิทธิ์เดียวกับหน้า /sheet-audit)
 * ตรวจใหม่ตอนกดดาวน์โหลด (อ่านชีตสด + งานล่าสุด) เวลาที่ตรวจอยู่ในไฟล์และชื่อไฟล์ · อ่านอย่างเดียวทั้งสองฝั่ง
 */
export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) return new Response('กรุณาเข้าสู่ระบบ', { status: 401 });
  if (!roleAllows(user.role, ['ADMIN'])) return new Response('คุณไม่มีสิทธิ์ดำเนินการนี้', { status: 403 });

  const data = await loadSheetAudit();
  const body = await sheetAuditXlsx(data, new URL(request.url).origin);
  return new Response(new Uint8Array(body), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(sheetAuditFileName(data.checkedAt))}`,
      'Cache-Control': 'no-store',
    },
  });
}
