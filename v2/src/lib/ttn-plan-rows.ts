import { inArray } from 'drizzle-orm';
import { db } from '@/db';
import { containers } from '@/db/schema';
import { ttnRows, type TtnRow } from '@/lib/ttn';
import { jobRowWithSheet, sheetTtnRows } from '@/lib/ttn-test-row';
import type { TrPreviewRow } from '@/lib/transport-request/parse';

/**
 * แถวชีต Transport Request (จับคู่งาน KOLA แล้ว) → แถวที่ส่ง ERP TTN ตู้ละแถว
 * ใช้ร่วมกันโดยเมนู ทดสอบส่งแพลน → ERP TTN (ส่งตรง) และรอบการส่งจากเมนู ส่ง Transport Request (รอ TTN รับทราบ)
 *   จับคู่งานได้และงานมีรายการตู้ → ทุกตู้ของงาน ข้อมูลประกอบจากงาน KOLA เหมือนการสั่งลากจริง วันลาก = TRANSPORT ในชีต
 *   นอกนั้น → ตู้ตามที่ชีตระบุ ข้อมูลจากชีต · ไม่มีเลขตู้เลย = ไม่มีแถว (TTN รับตู้ละแถว)
 * ทุกแถวได้ CUSTOMER → pic และ WEIGHT → weight_doc_kg จากชีต (ttn-test-row.ts) · อ่านอย่างเดียว ไม่เขียนฐานข้อมูล
 */
export type TtnSkip = { line: number; bl: string; reason: string };

export async function ttnRowsForSheetRows(merged: TrPreviewRow[]): Promise<{ byLine: Map<number, TtnRow[]>; skipped: TtnSkip[] }> {
  // ตู้ของงาน KOLA ที่จับคู่ได้ (id ตู้ → ใช้ดึงข้อมูลประกอบแบบเดียวกับการสั่งลากจริง)
  const jobIds = [...new Set(merged.flatMap((r) => (r.jobId ? [r.jobId] : [])))];
  const boxes = jobIds.length
    ? await db.select({ id: containers.id, jobId: containers.jobId }).from(containers).where(inArray(containers.jobId, jobIds))
    : [];
  const boxIdsOf = new Map<string, string[]>();
  for (const b of boxes) boxIdsOf.set(b.jobId, [...(boxIdsOf.get(b.jobId) ?? []), b.id]);

  const byLine = new Map<number, TtnRow[]>();
  const skipped: TtnSkip[] = [];
  const doneJobs = new Set<string>();
  for (const r of merged) {
    const skip = (reason: string) => skipped.push({ line: r.line, bl: r.bl, reason });
    if (!r.transportDate) { skip('ไม่มีวันที่ TRANSPORT'); continue; }
    if (!r.bl) { skip('ไม่มีเลข BL'); continue; }
    if (r.jobId && doneJobs.has(r.jobId)) { skip('งาน KOLA เดียวกับแถวก่อนหน้า (ส่งไปแล้วในรอบนี้)'); continue; }
    const ids = r.jobId ? boxIdsOf.get(r.jobId) ?? [] : [];
    // แถวจากงาน KOLA ก็ใช้ CUSTOMER / WEIGHT ของชีต (PIC · น้ำหนักรวม) และท่าของชีตเมื่องานไม่ได้กรอก — sheetTtnRows ใส่ให้เองอยู่แล้ว
    const fromJob = ids.length ? (await ttnRows(ids, r.transportDate)).map((x) => jobRowWithSheet(x, r)) : [];
    const built = fromJob.length ? fromJob : sheetTtnRows(r, r.jobNo);
    if (!built.length) { skip(r.jobId ? 'งาน KOLA และชีตยังไม่มีเลขตู้' : 'ไม่พบใน KOLA และชีตไม่มีเลขตู้'); continue; }
    if (r.jobId) doneJobs.add(r.jobId);
    byLine.set(r.line, built);
  }
  return { byLine, skipped };
}
