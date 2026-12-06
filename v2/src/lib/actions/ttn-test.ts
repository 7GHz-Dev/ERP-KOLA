'use server';

import { inArray } from 'drizzle-orm';
import { db } from '@/db';
import { containers } from '@/db/schema';
import { requireUser } from '@/lib/auth';
import { sendTtnTestRows, ttnConfigured, ttnRows, type TtnRow } from '@/lib/ttn';
import { sheetTtnRows, sheetValuesForTtn } from '@/lib/ttn-test-row';
import { jobsByBlKeys } from '@/lib/transport-request/jobs';
import {
  blCandidates, findJob, keyOf, mergeWithJob, sourceOf, toIsoDate, TR_SOURCES, type TrPreviewRow, type TrRow,
} from '@/lib/transport-request/parse';
import { bangkokDate, QUICK_DAYS, readSheetTab, SHEETS } from '@/lib/transport-request/sheet';

/**
 * เมนูชั่วคราว "ทดสอบส่งแพลน → ERP TTN" (docs/TTN-TEST-PLAN.md)
 *
 * ขั้นตอนเดียวกับ ส่ง Transport Request → SHIPME: อ่านชีต Transport Request ตามวันที่ TRANSPORT → จับคู่งาน KOLA → กดส่ง
 * แต่ปลายทางคือ ERP TTN (หน้า Sale KOLA) และส่งเป็น "งานทดสอบ"
 * ไม่รบกวนระบบหลัก: อ่านชีตและงาน KOLA อย่างเดียว — ไม่เรียก SHIPME · ไม่ส่ง LINE · ไม่เขียน haul_plans /
 * shipme_transport_sent / ไทม์ไลน์งาน · ฝั่ง KOLA ไม่มีอะไรถูกบันทึก
 * ทุก action คืน { ok:false, detail } แทนการ throw หน้าเว็บจะได้แสดงเหตุผลได้
 */
type Fail = { ok: false; detail: string };
const fail = (detail: string): Fail => ({ ok: false, detail });
const SOURCES: readonly string[] = TR_SOURCES;
const MAX_ROWS = 300;

/** เมนูชั่วคราวของ Head Officer (NAMKANG) — ADMIN ผ่านทุกด่านอยู่แล้ว */
async function allowed() {
  try {
    return await requireUser(['NAMKANG']);
  } catch {
    return null;
  }
}

/** จับคู่งาน KOLA (BL / ตู้ของงานเป็นหลัก) — แบบเดียวกับเมนู SHIPME */
async function mergeAll(rows: TrRow[]): Promise<TrPreviewRow[]> {
  const jobs = await jobsByBlKeys(rows.flatMap((r) => blCandidates(r.bl)));
  return rows.map((r) => mergeWithJob(r, findJob(r.bl, jobs)));
}

export type TtnTestDay = { label: string; date: string; bl: number; boxes: number };

/** แถวของชีต Transport Request (MAESOT FREEZONE ที่ NOTIFY = KOLA + TRANSIT) ที่วันที่ TRANSPORT = date พร้อมงาน KOLA ที่จับคู่ได้ */
export async function loadTtnTestSheet(date?: string): Promise<
  { ok: true; date: string; rows: TrPreviewRow[]; days: TtnTestDay[]; notes: string[]; ready: boolean } | Fail
> {
  if (!(await allowed())) return fail('ไม่มีสิทธิ์ใช้เมนูนี้');
  const want = date ? toIsoDate(date) : bangkokDate();
  if (!want) return fail('วันที่ไม่ถูกต้อง');
  const tabs = await Promise.all(SHEETS.map(readSheetTab));
  const all = tabs.flatMap((t) => t.rows);
  const notes = tabs.map((t) => t.error).filter(Boolean);
  if (!all.length) return fail(notes.join(' · ') || 'ไม่พบแถวในชีต Transport Request');
  const days = QUICK_DAYS.map(([label, add]) => {
    const d = bangkokDate(add);
    const list = all.filter((r) => r.transportDate === d);
    return { label, date: d, bl: list.length, boxes: list.reduce((n, r) => n + (r.containers.length || r.quantity), 0) };
  });
  const rows = all.filter((r) => r.transportDate === want).slice(0, MAX_ROWS).map((r, i) => ({ ...r, line: i + 1 }));
  return { ok: true, date: want, rows: await mergeAll(rows), days, notes, ready: ttnConfigured() };
}

/** ค่าที่หน้าเว็บส่งมาเชื่อไม่ได้ — ตัดความยาว / แปลงชนิดก่อนใช้ */
function cleanRows(input: unknown): TrRow[] {
  if (!Array.isArray(input)) return [];
  return input.slice(0, MAX_ROWS).map((r: Partial<TrRow>, i) => ({
    line: Math.max(1, Math.round(Number(r?.line) || i + 1)), eta: toIsoDate(String(r?.eta ?? '')), kind: String(r?.kind ?? '').slice(0, 40),
    transportDate: toIsoDate(String(r?.transportDate ?? '')), customer: String(r?.customer ?? '').slice(0, 200),
    quantity: Math.max(0, Math.round(Number(r?.quantity) || 0)), bl: String(r?.bl ?? '').trim().slice(0, 120),
    containers: (Array.isArray(r?.containers) ? r.containers : []).map(keyOf).filter(Boolean).slice(0, 60),
    vessel: String(r?.vessel ?? '').slice(0, 80), vesselName: String(r?.vesselName ?? '').slice(0, 120),
    port: String(r?.port ?? '').slice(0, 60),
    source: SOURCES.includes(String(r?.source)) ? String(r?.source) : sourceOf(String(r?.kind ?? '')),
    sheetCustomer: String(r?.sheetCustomer ?? '').slice(0, 200),
    weightKg: Number.isFinite(Number(r?.weightKg)) && Number(r?.weightKg) > 0 && Number(r?.weightKg) < 1e7 ? Number(r?.weightKg) : null,
  }));
}

export type TtnTestSkip = { line: number; bl: string; reason: string };

/**
 * ส่งแถวที่เลือกเข้า ERP TTN เป็นงานทดสอบ — จับคู่งาน KOLA ใหม่ที่เซิร์ฟเวอร์ (ไม่เชื่อค่าจากหน้าเว็บ)
 *   จับคู่งานได้และงานมีรายการตู้ → ทุกตู้ของงาน ข้อมูลประกอบจากงาน KOLA เหมือนการสั่งลากจริง วันลาก = TRANSPORT ในชีต
 *   นอกนั้น → ตู้ตามที่ชีตระบุ ข้อมูลจากชีต · ไม่มีเลขตู้เลย = ข้ามแถว (TTN รับตู้ละแถว)
 */
export async function sendTtnTestSheet(input: TrRow[]): Promise<
  { ok: true; rows: number; sent: number; inserted: number; updated: number; locked: number; skipped: TtnTestSkip[] } | Fail
> {
  if (!(await allowed())) return fail('ไม่มีสิทธิ์ใช้เมนูนี้');
  if (!ttnConfigured()) return fail('ยังไม่ได้ตั้งค่าการเชื่อม ERP TTN (TTN_SUPABASE_URL / TTN_SUPABASE_ANON_KEY / TTN_INBOUND_KEY)');
  const rows = cleanRows(input);
  if (!rows.length) return fail('ยังไม่ได้เลือกแถว');
  const merged = await mergeAll(rows);

  // ตู้ของงาน KOLA ที่จับคู่ได้ (id ตู้ → ใช้ดึงข้อมูลประกอบแบบเดียวกับการสั่งลากจริง)
  const jobIds = [...new Set(merged.flatMap((r) => (r.jobId ? [r.jobId] : [])))];
  const boxes = jobIds.length
    ? await db.select({ id: containers.id, jobId: containers.jobId }).from(containers).where(inArray(containers.jobId, jobIds))
    : [];
  const boxIdsOf = new Map<string, string[]>();
  for (const b of boxes) boxIdsOf.set(b.jobId, [...(boxIdsOf.get(b.jobId) ?? []), b.id]);

  const out: TtnRow[] = [];
  const skipped: TtnTestSkip[] = [];
  let sentRows = 0;
  const doneJobs = new Set<string>();
  try {
    for (const r of merged) {
      const skip = (reason: string) => skipped.push({ line: r.line, bl: r.bl, reason });
      if (!r.transportDate) { skip('ไม่มีวันที่ TRANSPORT'); continue; }
      if (!r.bl) { skip('ไม่มีเลข BL'); continue; }
      if (r.jobId && doneJobs.has(r.jobId)) { skip('งาน KOLA เดียวกับแถวก่อนหน้า (ส่งไปแล้วในรอบนี้)'); continue; }
      const ids = r.jobId ? boxIdsOf.get(r.jobId) ?? [] : [];
      // แถวจากงาน KOLA ก็ใช้ CUSTOMER / WEIGHT ของชีต (PIC · น้ำหนักรวม) — sheetTtnRows ใส่ให้เองอยู่แล้ว
      const fromJob = ids.length ? (await ttnRows(ids, r.transportDate)).map((x) => ({ ...x, ...sheetValuesForTtn(r) })) : [];
      const built = fromJob.length ? fromJob : sheetTtnRows(r, r.jobNo);
      if (!built.length) { skip(r.jobId ? 'งาน KOLA และชีตยังไม่มีเลขตู้' : 'ไม่พบใน KOLA และชีตไม่มีเลขตู้'); continue; }
      if (r.jobId) doneJobs.add(r.jobId);
      out.push(...built);
      sentRows += 1;
    }
  } catch (e) {
    return fail(`อ่านข้อมูลงาน KOLA ไม่ได้: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!out.length) return fail(`ไม่มีแถวที่ส่งได้ — ${skipped.map((s) => `แถว ${s.line}: ${s.reason}`).join(' · ')}`);

  const res = await sendTtnTestRows(out);
  if (!res.ok) return fail(`ส่งทดสอบเข้า ERP TTN ไม่สำเร็จ: ${res.error}`);
  return { ok: true, rows: sentRows, sent: res.sent, inserted: res.inserted, updated: res.updated, locked: res.locked, skipped };
}
