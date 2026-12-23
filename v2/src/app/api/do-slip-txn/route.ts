import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { files } from '@/db/schema';
import { currentUser, roleAllows } from '@/lib/auth';
import { DO_SLIP_CATEGORIES } from '@/lib/do-attachments';
import { readSlipTxn } from '@/lib/slip-txn';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Transaction No. ของสลิปหนึ่งใบ — อ่านครั้งเดียวแล้วเก็บไว้กับไฟล์
 *
 * หน้าจอเรียกเองเมื่อเจอสลิปที่ยังไม่เคยอ่าน จึงครอบทุกทางที่อัปเข้ามา รวมถึงสลิปเก่าก่อนมีช่องนี้
 * อ่านไม่ได้ (โควตาเต็ม ต่อไม่ติด) ไม่บันทึก ครั้งหน้าจะลองใหม่ · อ่านแล้วไม่พบเลขบันทึกเป็นค่าว่าง ไม่อ่านซ้ำเอง
 */
export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) return Response.json({ ok: false, detail: 'กรุณาเข้าสู่ระบบ' }, { status: 401 });
  if (!roleAllows(user.role, ['ANN', 'MAY'])) {
    return Response.json({ ok: false, detail: 'ไม่มีสิทธิ์' }, { status: 403 });
  }

  const { fileId, force } = (await request.json().catch(() => ({}))) as { fileId?: string; force?: boolean };
  if (!fileId) return Response.json({ ok: false, detail: 'ไม่ได้ระบุไฟล์' }, { status: 400 });

  try {
    const [slip] = await db
      .select({
        storageKey: files.storageKey, mimeType: files.mimeType, fileName: files.fileName, slipTxn: files.slipTxn,
      })
      .from(files)
      .where(and(eq(files.id, fileId), eq(files.isCurrent, true), inArray(files.category, DO_SLIP_CATEGORIES)))
      .limit(1);
    if (!slip) return Response.json({ ok: false, detail: 'ไม่พบไฟล์ Slip' }, { status: 404 });
    // อ่านไว้แล้ว — อ่านซ้ำเฉพาะใบที่ไม่พบเลขและคนกดอ่านใหม่เอง
    if (slip.slipTxn || (slip.slipTxn === '' && !force)) return Response.json({ ok: true, txn: slip.slipTxn });

    const txn = await readSlipTxn(slip);
    await db.update(files).set({ slipTxn: txn }).where(eq(files.id, fileId));
    return Response.json({ ok: true, txn });
  } catch (error) {
    return Response.json(
      { ok: false, detail: error instanceof Error ? error.message : 'อ่าน Slip ไม่สำเร็จ' },
      { status: 400 },
    );
  }
}
