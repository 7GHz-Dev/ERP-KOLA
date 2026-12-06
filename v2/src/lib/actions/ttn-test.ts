'use server';

import { inArray } from 'drizzle-orm';
import { db } from '@/db';
import { containers } from '@/db/schema';
import { requireActiveSession } from '@/lib/auth';
import { formatDate } from '@/lib/format';
import { pushTtnTest } from '@/lib/ttn';
import { backWithOk, day, runAction } from './common';

/**
 * เมนูชั่วคราว "ทดสอบส่งแพลน → ERP TTN" (docs/TTN-TEST-PLAN.md)
 *
 * ส่งทุกตู้ของงานที่เลือกเข้า ERP TTN เป็น "งานทดสอบ" ด้วยวันลากที่เลือก ให้ฝั่ง Sale ของ TTN ลองทำงานต่อ
 * ไม่รบกวนระบบหลัก: ไม่เขียน haul_plans · ไม่ลงไทม์ไลน์งาน · ไม่แจ้ง MAY / LINE / SHIPME — ฝั่ง KOLA ไม่มีอะไรถูกบันทึก
 */
async function sendTtnTestImpl(formData: FormData) {
  await requireActiveSession(['NAMKANG']);
  const jobIds = [...new Set(String(formData.get('jobIds') ?? '').split(',').map((v) => v.trim()).filter(Boolean))];
  if (!jobIds.length) throw new Error('ยังไม่ได้เลือกงาน');
  const haulDate = day(formData.get('haulDate'));
  if (!haulDate) throw new Error('กรุณาเลือกวันลากตู้');

  const boxes = await db.select({ id: containers.id }).from(containers).where(inArray(containers.jobId, jobIds));
  if (!boxes.length) throw new Error('งานที่เลือกไม่มีรายการตู้');

  const r = await pushTtnTest(boxes.map((b) => b.id), haulDate);
  if (!r.ok) throw new Error(`ส่งทดสอบเข้า ERP TTN ไม่สำเร็จ: ${r.error}`);
  await backWithOk(
    `ส่งทดสอบเข้า ERP TTN แล้ว ${r.sent} ตู้ (${jobIds.length} งาน) วันลาก ${formatDate(haulDate)} · `
    + `งานใหม่ ${r.inserted} · อัปเดต ${r.updated}${r.locked ? ` · ไม่เปลี่ยนวัน ${r.locked} (TTN ยืนยันแพลนวันนั้นแล้ว)` : ''}`
    + ' — ดูที่ ERP TTN หน้า Sale KOLA (ป้าย "ทดสอบ") · ฝั่ง KOLA ไม่ได้บันทึกแพลน',
  );
}

export async function sendTtnTest(formData: FormData) {
  return runAction(() => sendTtnTestImpl(formData));
}
