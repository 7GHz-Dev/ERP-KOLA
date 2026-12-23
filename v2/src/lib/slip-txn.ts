import { extractPdfTextServer } from '@/lib/port-of-loading';
import { driveOcrConfigured, driveOcrText } from '@/lib/drive-ocr';
import { findTxn, txnFromFileName } from '@/lib/slip-parse';
import { downloadFile } from '@/lib/storage';

/**
 * อ่าน Transaction No. (เลขที่รายการ) จากไฟล์สลิปที่เก็บไว้แล้ว
 *
 * เรียงจากทางที่แม่นและไม่มีโควตาก่อน
 *   1. ชื่อไฟล์ — K BIZ ตั้งชื่อรูปเป็นเลขรายการให้เลย (e-slip-trts261105099750194.jpg)
 *   2. ข้อความใน PDF — สลิปที่โหลดเป็น PDF มีตัวหนังสือจริงอยู่ในไฟล์
 *   3. Google Drive OCR — รูป และ PDF ที่เป็นภาพสแกน
 *
 * คืน '' เมื่ออ่านแล้วไม่พบเลข · โยนข้อผิดพลาดเมื่ออ่านไม่ได้ (ผู้เรียกต้องไม่บันทึกว่าอ่านแล้ว)
 */
export async function readSlipTxn(file: {
  storageKey: string; fileName: string; mimeType: string | null;
}): Promise<string> {
  const named = txnFromFileName(file.fileName);
  if (named) return named;

  const mime = slipMime(file.fileName, file.mimeType);
  if (!mime) return '';

  const { body } = await downloadFile(file.storageKey);
  if (mime === 'application/pdf') {
    const txn = findTxn(await extractPdfTextServer(body));
    if (txn) return txn;
  }
  if (!driveOcrConfigured()) throw new Error('ยังไม่ได้ตั้งค่า Google OAuth สำหรับอ่าน Slip');
  return findTxn(await driveOcrText(`data:${mime};base64,${body.toString('base64')}`));
}

/** ชนิดไฟล์ที่ส่งให้ OCR ได้ — บางเครื่องอัปรูปมาเป็น octet-stream จึงดูนามสกุลประกอบ · '' = ไม่ใช่รูปหรือ PDF */
function slipMime(fileName: string, mimeType: string | null): string {
  const mime = (mimeType ?? '').toLowerCase();
  if (mime.startsWith('image/') || mime === 'application/pdf') return mime;
  const ext = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase() ?? '';
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  return ['png', 'webp', 'heic'].includes(ext) ? `image/${ext}` : '';
}
