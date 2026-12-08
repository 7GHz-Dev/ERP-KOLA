'use server';

import { requireUser } from '@/lib/auth';
import { pushAfter } from '@/lib/push/plan-push';
import { shipmeCall } from '@/lib/shipme-client';
import { aiConfigured, readTransportImage } from '@/lib/transport-request/ai-read';
import { menuStates, planIntake, type HubMark, type HubRow, type Intake } from '@/lib/transport-request/hub';
import { boardPath } from '@/lib/transport-request/board';
import { applyIntake, hubForRows, hubLiveOnDate } from '@/lib/transport-request/hub-store';
import { syncRounds } from '@/lib/transport-request/hub-sync';
import { intakeMsg } from '@/lib/transport-request/hub-text';
import { jobsByBlKeys, jobsByDeclarationNos } from '@/lib/transport-request/jobs';
import { roundStatuses, waitingByBl } from '@/lib/transport-request/round-store';
import type { Dest, RoundStatus } from '@/lib/transport-request/rounds';
import { goneRows, markDuplicates, type Gone, type RowState, type SentRow } from '@/lib/transport-request/sent';
import { historyBatches, type HistoryBatch } from '@/lib/transport-request/sent-store';
import { syncSentJobs } from '@/lib/transport-request/sync';
import { bangkokDate, QUICK_DAYS, readSheetTab, SHEETS } from '@/lib/transport-request/sheet';
import {
  blCandidates, classifyDocFile, findJob, keyOf, mergeWithJob, sourceOf, toIsoDate, TR_SOURCES, type TrPreviewRow, type TrRow,
} from '@/lib/transport-request/parse';

/**
 * เมนูชั่วคราวของ MAY — ส่ง Transport Request / ไฟล์ใบขน·E-Office ไป ERP SHIPME (docs/SHIPME-TRANSPORT-REQUEST.md)
 * แพลนลากตู้ (ผู้ใช้กำหนด 8 ธ.ค. 69): เมนูนี้ "ป้อนเข้า" หน้ากลางแพลนลากตู้เท่านั้น (สถานะ Waiting / แก้ไขรอคอนเฟิร์ม) — ไม่ส่งปลายทาง
 *   ของที่ไปถึง ERP SHIPME / ERP TTN เกิดจากปุ่ม Confirm / Request Cancellation ที่หน้ากลาง (actions/plan-hub.ts · transport-request/hub.ts)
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
 * ชีตหนึ่งอ่านไม่ได้ยังคืนของอีกชีต พร้อมบอกใน notes · อ่านอย่างเดียว — ส่งต่อด้วย "ตรวจกับ SHIPME" / "ส่งเข้าหน้าแพลนกลาง"
 * states = เทียบกับค่าปัจจุบันของแถวในหน้ากลาง (การแก้ไขที่รอ = ค่าปัจจุบัน) · hub = ป้ายสถานะ (คีย์ = เลข BL)
 * gone = BL ของวันนี้ในหน้ากลางที่ไม่อยู่ในชีตแล้ว (ไม่รวมที่ขอยกเลิกอยู่ / ติดป้ายไปแล้ว) · waiting = BL ที่ปลายทางยังไม่รับทราบ
 */
export async function loadSheetTransport(date?: string): Promise<
  { ok: true; date: string; rows: TrRow[]; days: SheetDay[]; totalKola: number; notes: string[]; states: Record<number, RowState>; gone: Gone[];
    hub: Record<string, HubMark>; waiting: Record<string, Dest[]> } | Fail
> {
  if (!(await allowed())) return fail('ไม่มีสิทธิ์ใช้เมนูนี้');
  const want = date ? toIsoDate(date) : bangkokDate();
  if (!want) return fail('วันที่ไม่ถูกต้อง');
  // ข้อมูล KOLA เป็นหลัก — BL ของวันนี้ในหน้ากลาง ถ้างาน KOLA แก้ BL / ตู้ไปแล้ว ตามให้ก่อนแสดง (กันตกหล่นจากหน้าที่ไม่ได้ผูก)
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
  // ไม่อยู่ในชีตแล้ว — เฉพาะแท็บที่อ่านได้รอบนี้ (แท็บที่อ่านไม่ได้ไม่รู้ว่า BL ไหนหายไปจริง)
  const readTabs = tabs.map((t, i) => ({ t, source: SHEETS[i].source })).filter(({ t }) => !t.error);
  const merged = await mergeAll(rows);
  const [hub, live, waiting] = await Promise.all([
    safeHub(merged), hubLiveOnDate(want).catch(() => ({ sent: [] as SentRow[], marks: {} as Record<string, HubMark> })),
    waitingByBl().catch(() => ({} as Record<string, Dest[]>)),
  ]);
  const gone = goneRows(want, readTabs.map((x) => x.source), merged, live.sent, readTabs.flatMap((x) => x.t.rows));
  const menu = menuStates(merged, hub);
  const goneMarks = Object.fromEntries(gone.flatMap((g) => (live.marks[g.sent.blKey] ? [[g.sent.blKey, live.marks[g.sent.blKey]]] : [])));
  return { ok: true, date: want, rows, days, totalKola: all.length, notes, states: menu.states, gone, hub: { ...goneMarks, ...menu.hub }, waiting };
}

/** จับคู่งาน KOLA (BL / ตู้ของงานเป็นหลัก) */
async function mergeAll(rows: TrRow[]): Promise<TrPreviewRow[]> {
  const jobs = await jobsByBlKeys(rows.flatMap((r) => blCandidates(r.bl)));
  return rows.map((r) => mergeWithJob(r, findJob(r.bl, jobs)));
}

/** แถวในหน้ากลางของ BL / งานในรอบนี้ — อ่านไม่ได้ (เช่นยังไม่ได้ migrate) = ถือว่ายังไม่เคยเข้า หน้าเมนูยังใช้ได้ */
async function safeHub(rows: { bl: string; jobId: string | null }[]): Promise<Map<string, HubRow>> {
  return hubForRows(rows).catch(() => new Map<string, HubRow>());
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

/** ให้ SHIPME ตรวจแถว (kolaTransportPush แบบไม่บันทึก) แยกตามไฟล์งานแล้วรวมผล — การส่งจริงเกิดเมื่อกด Confirm ที่หน้ากลาง (รอบการส่ง) */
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
 * ตรวจกับ SHIPME — จับคู่งาน KOLA ใหม่ที่เซิร์ฟเวอร์ (BL / ตู้ที่ส่งมาจากงาน KOLA ไม่ใช่จากหน้าเว็บ) + สถานะเทียบกับหน้ากลาง
 * แถวของ MAESOT FREEZONE / TRANSIT ตรวจทีเดียว — แยกเรียก SHIPME ตามไฟล์งานแล้วรวมผล
 */
export async function previewTransport(input: TrRow[]) {
  const user = await allowed();
  if (!user) return fail('ไม่มีสิทธิ์ใช้เมนูนี้');
  const rows = cleanRows(input);
  if (!rows.length) return fail('ไม่มีแถวให้ตรวจ');
  const merged = markDuplicates(await mergeAll(rows));
  const menu = menuStates(merged, await safeHub(merged));
  const sendable = merged.filter((r) => !r.error);
  if (!sendable.length) return { ok: true as const, rows: merged, ...menu, shipme: null, shipmeError: 'ทุกแถวมีข้อผิดพลาด แก้ก่อนส่ง' };
  const { shipme, errors } = await checkBySource(sendable, user.displayName);
  return { ok: true as const, rows: merged, ...menu, shipme, shipmeError: errors.join(' · ') };
}

const MIGRATE_HINT = 'ถ้าเพิ่งอัปเดตระบบ ให้รัน npm run migrate:plan-hub ก่อน';

/**
 * ส่งเข้าหน้ากลางแพลนลากตู้ (ไม่ส่งปลายทาง — ERP SHIPME / ERP TTN ได้เมื่อกด Confirm ที่หน้ากลาง) · hub.planIntake
 *   BL ใหม่ → Waiting · Waiting ที่ชีตเปลี่ยน → แก้ค่าทันที · Confirmed ที่ชีตเปลี่ยน → แก้ไขรอคอนเฟิร์ม
 *   remove = BL ที่ลดออกจากแพลน: Waiting ลบเลย · Confirmed ติดป้าย "ไม่อยู่ในชีตแล้ว" (ขอยกเลิกที่หน้ากลาง)
 *   BL ที่ขอยกเลิกอยู่ไม่รับ (blocked) · BL เดียวกันหลายแถวรับแถวแรก (dupes) · แถวที่ผิดพลาดไม่เข้า
 * แจ้ง Web push 1 ครั้งเมื่อมีอะไรเปลี่ยน · removed = BL ที่ถูกลบออกจากหน้ากลาง (Waiting ที่ลดออก)
 */
export async function pushTransport(input: TrRow[], opts: { remove?: string[] } = {}) {
  const user = await allowed();
  if (!user) return fail('ไม่มีสิทธิ์ใช้เมนูนี้');
  const rows = cleanRows(input);
  const removeKeys = (Array.isArray(opts?.remove) ? opts.remove : []).map((k) => keyOf(k)).filter(Boolean).slice(0, MAX_ROWS);
  if (!rows.length && !removeKeys.length) return fail('ไม่มีแถวให้ส่ง');
  const merged = markDuplicates(await mergeAll(rows));
  const lookup = [...merged, ...removeKeys.map((k) => ({ bl: k, jobId: null }))];
  // อ่านหน้ากลางไม่ได้ = ไม่รู้ว่าอะไรเข้าไปแล้ว — หยุด ไม่ส่งทุกแถวซ้ำเป็น "งานใหม่"
  let hub: Map<string, HubRow>;
  try { hub = await hubForRows(lookup); } catch { return fail(`อ่านหน้าแพลนกลางไม่ได้ — ยังไม่ได้ส่ง · ${MIGRATE_HINT}`); }
  const intake: Intake = planIntake(merged, hub, removeKeys);
  try {
    await applyIntake(intake, user.displayName);
  } catch (e) {
    return fail(`บันทึกเข้าหน้าแพลนกลางไม่สำเร็จ (${e instanceof Error ? e.message.slice(0, 160) : 'ไม่ทราบสาเหตุ'}) · ${MIGRATE_HINT}`);
  }
  pushAfter(intakeMsg(intake.summary));
  const after = await hubForRows(lookup).catch(() => hub);
  return {
    ok: true as const, rows: merged, ...menuStates(merged, after, removeKeys), intake: intake.summary, blocked: intake.blocked,
    dupes: intake.dupes, removed: intake.deletes, boardUrl: boardPath(),
  };
}

/**
 * ประวัติรอบการส่ง (รอบ = การกด Confirm / Request Cancellation ที่หน้ากลาง) — ล่าสุดก่อน 50 รอบ · date = เฉพาะรอบที่แตะวันนั้น
 * ก่อนอ่าน: ส่งรอบที่ยังไม่ถึงปลายทางอีกครั้ง + ถามปลายทางว่ารอบไหนรับทราบแล้ว (ใคร · เมื่อไร) — hub-sync.syncRounds
 * rounds = สถานะที่ปลายทางของแต่ละรอบ · รอบเก่าก่อนมีระบบรอบไม่มีในนี้ (ตอนนั้นปลายทางเปลี่ยนทันที)
 */
export async function transportHistory(date?: string): Promise<
  { ok: true; batches: HistoryBatch[]; rounds: Record<string, RoundStatus>; waiting: Record<string, Dest[]> } | Fail
> {
  if (!(await allowed())) return fail('ไม่มีสิทธิ์ใช้เมนูนี้');
  const d = date ? toIsoDate(date) : '';
  await syncRounds();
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
