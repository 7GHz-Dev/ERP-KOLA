'use server';

import { appOrigin } from '@/lib/app-origin';
import { requireActiveSession, requireUser } from '@/lib/auth';
import { transportLineTarget } from '@/lib/line-accounts';
import { pushToLine } from '@/lib/line-notify';
import { shipmeCall } from '@/lib/shipme-client';
import { aiConfigured, readTransportImage } from '@/lib/transport-request/ai-read';
import { jobsByBlKeys, jobsByDeclarationNos } from '@/lib/transport-request/jobs';
import { boardUrl, sendRound, type RoundSent } from '@/lib/transport-request/round-send';
import { deliverQueued, refreshAcks, roundStatuses, waitingByBl } from '@/lib/transport-request/round-store';
import type { Dest, RoundStatus } from '@/lib/transport-request/rounds';
import {
  changeLineText, compareRow, goneRows, markDuplicates, planChanges, type Change, type Gone, type RowState, type SentRow,
} from '@/lib/transport-request/sent';
import { historyBatches, latestBatch, sentByKeys, sentOnDate, type HistoryBatch } from '@/lib/transport-request/sent-store';
import { syncSentJobs } from '@/lib/transport-request/sync';
import { bangkokDate, QUICK_DAYS, readSheetTab, SHEETS } from '@/lib/transport-request/sheet';
import {
  blCandidates, classifyDocFile, findJob, keyOf, mergeWithJob, sourceOf, toIsoDate, TR_SOURCES, type TrPreviewRow, type TrRow,
} from '@/lib/transport-request/parse';

/**
 * เมนูชั่วคราวของ MAY — ส่ง Transport Request / ไฟล์ใบขน·E-Office ไป ERP SHIPME (docs/SHIPME-TRANSPORT-REQUEST.md)
 * แพลนลากตู้: KOLA เป็นหลัก — กดส่ง 1 ครั้ง = 1 รอบ เก็บที่ KOLA แล้วไปรอที่ ERP SHIPME + ERP TTN จนปลายทางกดรับทราบ (transport-request/rounds.ts)
 * ทุก action คืน { ok:false, detail } แทนการ throw หน้าเว็บจะได้แสดงเหตุผลได้
 */
type Fail = { ok: false; detail: string };
const fail = (detail: string): Fail => ({ ok: false, detail });
const SOURCES: readonly string[] = TR_SOURCES;
const MAX_IMAGES = 5;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_ROWS = 300;

/** เมนูชั่วคราวของ Head Officer (NAMKANG) — ADMIN ผ่านทุกด่านอยู่แล้ว */
async function allowed() {
  try {
    return await requireUser(['NAMKANG']);
  } catch {
    return null;
  }
}

// ---------------- Transport Request ----------------

/** อ่านรูปตาราง Transport Request (สูงสุด 5 รูป) — แถวเรียงต่อกันข้ามรูป */
export async function readTransportImages(fd: FormData): Promise<{ ok: true; rows: TrRow[]; baht: number } | Fail> {
  if (!(await allowed())) return fail('ไม่มีสิทธิ์ใช้เมนูนี้');
  if (!aiConfigured()) return fail('ยังไม่ได้ตั้งค่า AI (ANTHROPIC_API_KEY) — ใช้แบบวางข้อความแทนได้');
  const images = fd.getAll('images').filter((f): f is File => f instanceof File && f.size > 0);
  if (!images.length) return fail('ยังไม่ได้เลือกรูป');
  if (images.length > MAX_IMAGES) return fail(`อ่านได้ครั้งละไม่เกิน ${MAX_IMAGES} รูป`);
  for (const f of images) {
    if (!IMAGE_TYPES.includes(f.type)) return fail(`${f.name}: รับเฉพาะรูป PNG / JPG / WEBP`);
    if (f.size > MAX_IMAGE_BYTES) return fail(`${f.name}: รูปใหญ่เกิน 10MB`);
  }
  const rows: TrRow[] = [];
  let baht = 0;
  for (const f of images) {
    try {
      const read = await readTransportImage(Buffer.from(await f.arrayBuffer()), f.type);
      baht += read.baht;
      for (const r of read.rows) rows.push({ ...r, line: rows.length + 1 });
    } catch (e) {
      return fail(`${f.name}: ${e instanceof Error ? e.message : 'อ่านไม่สำเร็จ'}`);
    }
  }
  if (!rows.length) return fail('อ่านรูปแล้วไม่พบแถวที่มีเลข BL');
  return { ok: true, rows, baht };
}

// ---------------- จากชีต Transport Request (แทนสคริปต์แจ้งลากตู้ใน Google Sheet) ----------------

export type SheetDay = { label: string; date: string; bl: number; boxes: number };

/**
 * แถวของทั้งสองชีตที่วันที่ TRANSPORT = date (ค่าเริ่มต้นวันนี้) + จำนวนงานของวันนี้ / พรุ่งนี้ / อีก 2 วัน
 * ชีตหนึ่งอ่านไม่ได้ยังคืนของอีกชีต พร้อมบอกใน notes · อ่านอย่างเดียว — ส่งต่อด้วย "ตรวจกับ SHIPME" / "ส่ง" ตามเดิม
 * waiting = BL ที่ปลายทางยังไม่รับทราบ (ป้าย "รอรับทราบ")
 */
export async function loadSheetTransport(date?: string): Promise<
  { ok: true; date: string; rows: TrRow[]; days: SheetDay[]; totalKola: number; notes: string[]; states: Record<number, RowState>; gone: Gone[];
    waiting: Record<string, Dest[]> } | Fail
> {
  if (!(await allowed())) return fail('ไม่มีสิทธิ์ใช้เมนูนี้');
  const want = date ? toIsoDate(date) : bangkokDate();
  if (!want) return fail('วันที่ไม่ถูกต้อง');
  // ข้อมูล KOLA เป็นหลัก — BL ที่ส่งไปแล้วของวันนี้ ถ้างาน KOLA แก้ BL / ตู้ไปแล้ว ส่งรอบตามให้ปลายทางก่อนแสดง (กันตกหล่นจากหน้าที่ไม่ได้ผูก)
  await syncSentJobs({ date: want }, 'ERP KOLA (อัปเดตตามงาน)').catch(() => undefined);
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
  // สถานะส่งแล้ว / ไม่อยู่ในชีตแล้ว — เฉพาะแท็บที่อ่านได้รอบนี้ (แท็บที่อ่านไม่ได้ไม่รู้ว่า BL ไหนหายไปจริง)
  const readTabs = tabs.map((t, i) => ({ t, source: SHEETS[i].source })).filter(({ t }) => !t.error);
  const merged = await mergeAll(rows);
  const [sent, onDate, waiting] = await Promise.all([
    safeSentByKeys(merged.map((r) => r.bl)), sentOnDate(want).catch(() => [] as SentRow[]), waitingByBl().catch(() => ({} as Record<string, Dest[]>)),
  ]);
  const gone = goneRows(want, readTabs.map((x) => x.source), merged, onDate, readTabs.flatMap((x) => x.t.rows));
  return { ok: true, date: want, rows, days, totalKola: all.length, notes, states: statesOf(merged, sent), gone, waiting };
}

/** จับคู่งาน KOLA (BL / ตู้ของงานเป็นหลัก) */
async function mergeAll(rows: TrRow[]): Promise<TrPreviewRow[]> {
  const jobs = await jobsByBlKeys(rows.flatMap((r) => blCandidates(r.bl)));
  return rows.map((r) => mergeWithJob(r, findJob(r.bl, jobs)));
}

/** สำเนาที่ส่งไป — อ่านไม่ได้ (เช่นยังไม่ได้ migrate) = ถือว่ายังไม่เคยส่ง หน้าเมนูยังใช้ได้ */
async function safeSentByKeys(bls: string[]): Promise<Map<string, SentRow>> {
  return sentByKeys(bls).catch(() => new Map<string, SentRow>());
}

function statesOf(merged: TrPreviewRow[], sent: Map<string, SentRow>): Record<number, RowState> {
  return Object.fromEntries(merged.map((r) => [r.line, compareRow(r, sent.get(keyOf(r.bl)))]));
}

type ShipmePreview = {
  preview: { line: number; status: 'new' | 'update' | 'error'; error: string; warning: string; shipping: string }[];
  summary: { total: number; new: number; update: number; error: number; noShipping: number };
  committed: boolean;
};

/**
 * ค่าที่หน้าเว็บส่งมาเชื่อไม่ได้ — ตัดความยาว / แปลงชนิดก่อนใช้ · เลขแถวคงตามหน้าเว็บ (ซ้ำ = นับใหม่) ผลตรวจจะได้ตรงแถว
 * CUSTOMER / WEIGHT: ไม่มีค่ามา (แถวจากรูป / ข้อความที่ไม่มีคอลัมน์นี้) = คง undefined ไว้ ไม่นับเป็นการแก้
 */
function cleanRows(input: unknown): TrRow[] {
  if (!Array.isArray(input)) return [];
  const rows = input.slice(0, MAX_ROWS).map((r: Partial<TrRow>, i): TrRow => {
    const kg = Number(r?.weightKg);
    return {
      line: Math.max(1, Math.round(Number(r?.line) || i + 1)), eta: toIsoDate(String(r?.eta ?? '')), kind: String(r?.kind ?? '').slice(0, 40),
      transportDate: toIsoDate(String(r?.transportDate ?? '')), customer: String(r?.customer ?? '').slice(0, 200),
      quantity: Math.max(0, Math.min(999, Math.round(Number(r?.quantity) || 0))), bl: String(r?.bl ?? '').trim().slice(0, 120),
      containers: (Array.isArray(r?.containers) ? r.containers : []).map(keyOf).filter(Boolean).slice(0, 60),
      vessel: String(r?.vessel ?? '').slice(0, 80), vesselName: String(r?.vesselName ?? '').slice(0, 120),
      port: String(r?.port ?? '').slice(0, 60),
      source: SOURCES.includes(String(r?.source)) ? String(r?.source) : sourceOf(String(r?.kind ?? '')),
      ...(typeof r?.sheetCustomer === 'string' ? { sheetCustomer: r.sheetCustomer.replace(/\s+/g, ' ').trim().slice(0, 200) } : {}),
      ...(r?.weightKg !== undefined ? { weightKg: Number.isFinite(kg) && kg > 0 && kg < 1e7 ? kg : null } : {}),
      ...(typeof r?.destination === 'string' ? { destination: r.destination.replace(/\s+/g, ' ').trim().slice(0, 80) } : {}),
    };
  });
  return new Set(rows.map((r) => r.line)).size === rows.length ? rows : rows.map((r, i) => ({ ...r, line: i + 1 }));
}

const toShipme = (r: TrPreviewRow) => ({
  line: r.line, transportDate: r.transportDate, eta: r.eta, customer: r.customer, quantity: r.quantity, bl: r.bl,
  containers: r.containers.join(','), vessel: r.vessel, vesselName: r.vesselName, port: r.port,
});

/** ให้ SHIPME ตรวจแถว (kolaTransportPush แบบไม่บันทึก) แยกตามไฟล์งานแล้วรวมผล — การส่งจริงไปเป็นรอบ (sendRound) */
async function checkBySource(rows: TrPreviewRow[], sentBy: string) {
  const commit = false;
  const groups = SOURCES.map((source) => ({ source, rows: rows.filter((r) => r.source === source) })).filter((g) => g.rows.length);
  const results = await Promise.all(groups.map(async (g) => ({
    source: g.source,
    res: await shipmeCall<ShipmePreview>('kolaTransportPush', { source: g.source, commit, sentBy, rows: g.rows.map(toShipme) }),
  })));
  const ok = results.flatMap((x) => (x.res.ok ? [x.res] : []));
  const errors = results.flatMap((x) => (x.res.ok ? [] : [`${x.source}: ${x.res.error}`]));
  if (!ok.length) return { shipme: null, errors };
  const summary = { total: 0, new: 0, update: 0, error: 0, noShipping: 0 };
  for (const r of ok) for (const k of Object.keys(summary) as (keyof typeof summary)[]) summary[k] += Number(r.summary?.[k]) || 0;
  return { shipme: { preview: ok.flatMap((r) => r.preview), summary, committed: ok.every((r) => r.committed) }, errors };
}

/**
 * ตรวจกับ SHIPME — จับคู่งาน KOLA ใหม่ที่เซิร์ฟเวอร์ (BL / ตู้ที่ส่งมาจากงาน KOLA ไม่ใช่จากหน้าเว็บ) + สถานะเทียบกับที่ส่งไปล่าสุด
 * แถวของ MAESOT FREEZONE / TRANSIT ตรวจทีเดียว — แยกเรียก SHIPME ตามไฟล์งานแล้วรวมผล
 */
export async function previewTransport(input: TrRow[]) {
  const user = await allowed();
  if (!user) return fail('ไม่มีสิทธิ์ใช้เมนูนี้');
  const rows = cleanRows(input);
  if (!rows.length) return fail('ไม่มีแถวให้ตรวจ');
  const merged = markDuplicates(await mergeAll(rows));
  const states = statesOf(merged, await safeSentByKeys(merged.map((r) => r.bl)));
  const sendable = merged.filter((r) => !r.error);
  if (!sendable.length) return { ok: true as const, rows: merged, states, shipme: null, shipmeError: 'ทุกแถวมีข้อผิดพลาด แก้ก่อนส่ง' };
  const { shipme, errors } = await checkBySource(sendable, user.displayName);
  return { ok: true as const, rows: merged, states, shipme, shipmeError: errors.join(' · ') };
}

const MIGRATE_HINT = 'ถ้าเพิ่งอัปเดตระบบ ให้รัน npm run migrate:transport-rounds ก่อน';

/**
 * ส่งรอบการส่ง 1 รอบ (เพิ่ม · แก้ · ย้ายวัน · ลด) ไปทั้ง ERP SHIPME และ ERP TTN ในการกดครั้งเดียว — round-send.ts
 *   1) เทียบแถวกับสำเนาแพลนของ KOLA → รายการของรอบ (แถวที่เหมือนเดิม / ผิดพลาดไม่ส่ง) · remove = BL ที่ลดออกจากแพลน
 *   2) บันทึกรอบที่ KOLA (สำเนา + ประวัติ + รายการของแต่ละปลายทาง) — บันทึกไม่ได้ = ไม่มีอะไรถูกส่ง
 *   3) ส่งรอบไป "รอ" ที่ปลายทาง — แพลนปลายทางเปลี่ยนเมื่อคนปลายทางกด "รับทราบ" (งานที่ TTN ยังเป็นงานทดสอบ KTEST-)
 *      ส่งไม่ถึง = รอบค้างไว้ ระบบส่งใหม่ให้เองทุกครั้งที่เปิดหน้านี้ / ดูประวัติ
 *   4) แจ้งกลุ่ม LINE "แจ้งเตือนแพลนลากตู้" + ลิงก์ตารางคัดลอก /tr/<batchId> (แจ้งไม่ได้ไม่ทำให้การส่งล้ม)
 */
export async function pushTransport(input: TrRow[], opts: { remove?: string[] } = {}) {
  const user = await allowed();
  if (!user) return fail('ไม่มีสิทธิ์ใช้เมนูนี้');
  const rows = cleanRows(input);
  const removeKeys = (Array.isArray(opts?.remove) ? opts.remove : []).map((k) => keyOf(k)).filter(Boolean).slice(0, MAX_ROWS);
  if (!rows.length && !removeKeys.length) return fail('ไม่มีแถวให้ส่ง');
  const merged = markDuplicates(await mergeAll(rows));
  const allKeys = [...merged.map((r) => r.bl), ...removeKeys];
  // อ่านสำเนาไม่ได้ = ไม่รู้ว่าอะไรส่งไปแล้ว — หยุด ไม่ส่งทุกแถวซ้ำเป็น "งานใหม่"
  let sent: Map<string, SentRow>;
  try { sent = await sentByKeys(allKeys); } catch { return fail(`อ่านสำเนาแพลนที่ส่งไปแล้วไม่ได้ — ยังไม่ได้ส่ง · ${MIGRATE_HINT}`); }
  const planned = planChanges(merged, sent, removeKeys);
  let done: RoundSent = { batchId: '', status: null, notes: [], line: 'skipped' };
  if (planned.changes.length) {
    try {
      done = await sendRound(planned.changes, merged, user.displayName);
    } catch (e) {
      return fail(`บันทึกรอบการส่งไม่สำเร็จ — ยังไม่มีอะไรถูกส่ง (${e instanceof Error ? e.message.slice(0, 160) : 'ไม่ทราบสาเหตุ'}) · ${MIGRATE_HINT}`);
    }
  }
  const [after, waiting] = await Promise.all([safeSentByKeys(allKeys), waitingByBl().catch(() => ({} as Record<string, Dest[]>))]);
  return {
    ok: true as const, rows: merged, states: statesOf(merged, after), applied: planned.changes, line: done.line,
    removed: planned.removes.map((r) => r.blKey), batchId: done.batchId, round: done.status, notes: done.notes, waiting,
  };
}

/**
 * ADMIN — ทดสอบส่งข้อความ LINE แจ้งเตือนแพลนลากตู้ (รูปแบบจริง + หัว "ทดสอบ") เข้ากลุ่มเดียวกับการส่งจริง
 * ใช้รายการของชุดที่ส่งล่าสุด ลิงก์ตารางจึงเปิดได้จริง · ไม่เรียก SHIPME ไม่บันทึกประวัติ
 */
export async function testTransportLine(): Promise<{ ok: true; text: string } | Fail> {
  try { await requireActiveSession(['ADMIN']); } catch { return fail('เฉพาะ ADMIN'); }
  const target = await transportLineTarget().catch(() => null);
  if (!target) return fail('ยังไม่ได้ตั้ง OA แจ้งตารางขนส่ง (หน้า /master/monitor)');
  const last = await latestBatch().catch(() => null);
  const changes: Change[] = last?.changes.length ? last.changes : [{
    action: 'add', blKey: 'TEST0000001', bl: 'TEST0000001', source: 'MAESOT FREEZONE', transportDate: new Date().toISOString().slice(0, 10),
    fromDate: '', fields: {}, boxes: 2, customer: 'ตัวอย่าง', port: 'C3',
  }];
  const text = changeLineText(changes, { at: new Date(), by: 'ADMIN', link: last ? `${appOrigin()}/tr/${last.batchId}` : '', board: boardUrl(), test: true });
  const res = await pushToLine(text, target).catch(() => ({ ok: false, error: 'เชื่อมต่อ LINE ไม่ได้' }));
  return res.ok ? { ok: true, text } : fail(`ส่ง LINE ไม่สำเร็จ${'error' in res && res.error ? ` (${res.error})` : ''}`);
}

/**
 * ประวัติรอบการส่ง — ล่าสุดก่อน 50 รอบ · date = เฉพาะรอบที่แตะวันนั้น
 * ก่อนอ่าน: ส่งรอบที่ยังไม่ถึงปลายทางอีกครั้ง + ถามปลายทางว่ารอบไหนรับทราบแล้ว (ใคร · เมื่อไร)
 * rounds = สถานะที่ปลายทางของแต่ละรอบ · รอบเก่าก่อนมีระบบรอบไม่มีในนี้ (ตอนนั้นปลายทางเปลี่ยนทันที)
 */
export async function transportHistory(date?: string): Promise<
  { ok: true; batches: HistoryBatch[]; rounds: Record<string, RoundStatus>; waiting: Record<string, Dest[]> } | Fail
> {
  if (!(await allowed())) return fail('ไม่มีสิทธิ์ใช้เมนูนี้');
  const d = date ? toIsoDate(date) : '';
  await deliverQueued().catch(() => undefined);
  await refreshAcks().catch(() => undefined);
  try {
    const batches = await historyBatches(d || null);
    const [rounds, waiting] = await Promise.all([
      roundStatuses(batches.map((b) => b.batchId)).catch(() => new Map<string, RoundStatus>()), waitingByBl().catch(() => ({} as Record<string, Dest[]>)),
    ]);
    return { ok: true, batches, rounds: Object.fromEntries(rounds), waiting };
  } catch {
    return fail(`อ่านประวัติไม่ได้ · ${MIGRATE_HINT}`);
  }
}

// ---------------- ไฟล์ใบขน / E-Office ----------------

export type DocMatch = {
  name: string; kind: 'DECL' | 'EOFFICE' | null; bl: string; jobId: string; jobNo: string;
  declarationNo: string; doComplete: boolean | null; by: 'filename' | 'text' | '';
};

/** แยกประเภท + หา BL ของแต่ละไฟล์ (ชื่อไฟล์ / ข้อความหน้าแรก ๆ ที่เบราว์เซอร์อ่านมา) */
export async function matchDocFiles(files: { name: string; text: string }[]): Promise<{ ok: true; items: DocMatch[] } | Fail> {
  if (!(await allowed())) return fail('ไม่มีสิทธิ์ใช้เมนูนี้');
  const list = (Array.isArray(files) ? files : []).slice(0, 100)
    .map((f) => ({ name: String(f?.name ?? '').slice(0, 200), text: String(f?.text ?? '').slice(0, 20000) }));
  const guesses = list.map((f) => ({ f, g: classifyDocFile(f.name, f.text) }));
  const [byDecl, byBl] = await Promise.all([
    jobsByDeclarationNos(guesses.map(({ g }) => g.declarationNo).filter(Boolean)),
    jobsByBlKeys(guesses.flatMap(({ g }) => (g.blHint ? blCandidates(g.blHint) : []))),
  ]);
  return {
    ok: true,
    items: guesses.map(({ f, g }) => {
      const job = (g.declarationNo ? byDecl.get(g.declarationNo) : undefined) ?? (g.blHint ? findJob(g.blHint, byBl) : null);
      return {
        name: f.name, kind: g.kind, bl: job?.blNo || g.blHint, jobId: job?.id ?? '', jobNo: job?.jobNo ?? '',
        declarationNo: g.declarationNo, doComplete: job ? Boolean(job.doCompletedAt) : null, by: g.by,
      };
    }),
  };
}

/** BL ที่ MAY พิมพ์เองในหน้าอัป → งาน KOLA (ไม่เจอ = ยังอัปได้ แต่ไม่มีเลขงานกำกับ) */
export async function lookupBl(bl: string): Promise<{ ok: true; jobId: string; jobNo: string; bl: string; doComplete: boolean | null } | Fail> {
  if (!(await allowed())) return fail('ไม่มีสิทธิ์ใช้เมนูนี้');
  const job = findJob(String(bl ?? ''), await jobsByBlKeys(blCandidates(String(bl ?? ''))));
  return { ok: true, jobId: job?.id ?? '', jobNo: job?.jobNo ?? '', bl: job?.blNo || String(bl ?? '').trim(), doComplete: job ? Boolean(job.doCompletedAt) : null };
}

type DocInput = { bl: string; kind: string; fileName: string; size: number };
const docInput = (i: DocInput) => ({
  bl: String(i?.bl ?? '').trim().slice(0, 120), kind: String(i?.kind ?? ''), fileName: String(i?.fileName ?? '').slice(0, 200),
  size: Math.round(Number(i?.size) || 0),
});

export async function docUploadUrl(input: DocInput) {
  if (!(await allowed())) return fail('ไม่มีสิทธิ์ใช้เมนูนี้');
  const res = await shipmeCall<{ storageKey: string; signedUrl: string }>('kolaDocUploadUrl', docInput(input));
  return res.ok ? res : fail(res.error);
}

export async function registerDoc(input: DocInput & { storageKey: string; kolaJobId: string; declarationNo: string }) {
  const user = await allowed();
  if (!user) return fail('ไม่มีสิทธิ์ใช้เมนูนี้');
  const res = await shipmeCall<{ id: string }>('kolaDocRegister', {
    ...docInput(input), storageKey: String(input?.storageKey ?? '').slice(0, 300),
    kolaJobId: String(input?.kolaJobId ?? '').slice(0, 60), declarationNo: String(input?.declarationNo ?? '').slice(0, 40),
    sentBy: user.displayName,
  });
  return res.ok ? res : fail(res.error);
}

export type SentDoc = { id: string; bl: string; kind: string; fileName: string; size: number; current: boolean; uploadedBy: string; uploadedAt: string; url: string };

export async function listDocs(): Promise<{ ok: true; rows: SentDoc[] } | Fail> {
  if (!(await allowed())) return fail('ไม่มีสิทธิ์ใช้เมนูนี้');
  const res = await shipmeCall<{ rows: SentDoc[] }>('kolaDocList', { limit: 50 });
  return res.ok ? res : fail(res.error);
}

export async function deleteDoc(id: string) {
  if (!(await allowed())) return fail('ไม่มีสิทธิ์ใช้เมนูนี้');
  const res = await shipmeCall('kolaDocDelete', { id: String(id ?? '').slice(0, 60) });
  return res.ok ? { ok: true as const } : fail(res.error);
}
