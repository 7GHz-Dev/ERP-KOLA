'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { loadSheetTransport, previewTransport, pushTransport, readTransportImages, testTransportLine, transportHistory, type SheetDay } from '@/lib/actions/transport-request';
import { keyOf, parsePastedSheet, sourceOf, TR_SOURCES, type TrPreviewRow, type TrRow } from '@/lib/transport-request/parse';
import { DEST_LABEL, destText, type Dest, type RoundStatus } from '@/lib/transport-request/rounds';
import { dm, fieldText, type Change, type Gone, type RowState } from '@/lib/transport-request/sent';
import type { HistoryBatch } from '@/lib/transport-request/sent-store';

/**
 * MAY — ส่งแพลนลากตู้จาก Transport Request ไป ERP SHIPME (ตารางขนส่ง / แพลนงาน) และ ERP TTN (Sale KOLA) ในการกดครั้งเดียว (เมนูชั่วคราว)
 *
 * ขั้นตอน: ชีต Transport Request (NOTIFY = KOLA · เลือกวันที่ TRANSPORT) / รูป / ข้อความ → แถว (แก้ได้) → "ตรวจกับ SHIPME" (จับคู่งาน KOLA + สถานะใหม่/อัปเดตใน SHIPME) → "ส่ง"
 * แก้แถวหลังตรวจแล้ว ต้องกดตรวจใหม่ก่อนจึงส่งได้ — สิ่งที่ส่งต้องเป็นสิ่งที่เพิ่งเห็นในตัวอย่าง
 * วันที่ของงาน = TRANSPORT (วันลากตู้) ไม่ใช่ ETA
 *
 * KOLA เป็นหลัก: ทุกแถวเทียบกับแพลนที่ KOLA ส่งไปล่าสุด (ยังไม่ส่ง / ส่งแล้ว / มีแก้ / ย้ายวัน) · BL ที่หายจากชีต = ลดออกจากแพลนให้เอง
 * กดส่ง 1 ครั้ง = 1 รอบ (เพิ่ม · แก้ · ย้ายวัน · ลด) เก็บที่ KOLA → ไปรอที่ SHIPME + TTN → ปลายทางกด "รับทราบ" แพลนจึงเปลี่ยนตาม KOLA
 * + แจ้งกลุ่ม LINE "แจ้งเตือนแพลนลากตู้" · สถานะรับทราบของแต่ละรอบดูได้ในประวัติ
 */
type ShipmeLine = { line: number; status: 'new' | 'update' | 'error'; error: string; warning: string; shipping: string };
type Checked = {
  merged: Map<number, TrPreviewRow>;
  shipme: Map<number, ShipmeLine> | null;
  summary: { total: number; new: number; update: number; error: number; noShipping: number } | null;
  shipmeError: string;
  committed: boolean;
};
type Img = { key: string; file: File; url: string };
type PushOk = Extract<Awaited<ReturnType<typeof pushTransport>>, { ok: true }>;

/** ไฟล์งาน SHIPME ของแถว — ชีตบอกมาแล้ว / ผู้ใช้เลือก · ไม่มี = เดาจากคอลัมน์ ประเภท */
const srcOf = (r: TrRow) => r.source || sourceOf(r.kind);
const SRC_SHORT: Record<string, string> = { 'MAESOT FREEZONE': 'MSFZ', TRANSIT: 'TRANSIT' };
/** "MSFZ 5 · TRANSIT 2" */
const bySource = (list: TrRow[]) => TR_SOURCES.map((s) => [SRC_SHORT[s], list.filter((r) => srcOf(r) === s).length] as const)
  .filter(([, n]) => n).map(([s, n]) => `${s} ${n}`).join(' · ');
const STATUS: Record<ShipmeLine['status'], [string, string]> = {
  new: ['ใหม่', 'approved'], update: ['อัปเดต', 'pending'], error: ['ผิดพลาด', 'rejected'],
};
const dmy = (iso: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
/** เวลาส่ง d/m HH:mm (เวลาไทย) */
const sentWhen = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('th-TH-u-ca-gregory', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
};
const ACTION_ICON: Record<Change['action'], string> = { add: '➕ เพิ่ม', edit: '✏️ แก้', move: '📅 ย้ายวัน', remove: '🗑 ลด' };
const DEST_SHORT: Record<Dest, string> = { shipme: 'SHIPME', ttn: 'TTN' };
const DESTS: Dest[] = ['shipme', 'ttn'];
const DEST_BADGE: Record<string, string> = { acked: 'approved', pending: 'pending', failed: 'rejected', queued: 'neutral' };

/** สถานะที่ปลายทางของรอบ — "SHIPME รอรับทราบ · TTN รับทราบแล้ว 7/12 14:05 โดย สมชาย" */
function RoundBadges({ round }: { round: RoundStatus | undefined }) {
  if (!round) return <span className="tr-muted">ก่อนมีระบบรับทราบ</span>;
  const shown = DESTS.filter((d) => round[d].state !== 'none');
  if (!shown.length) return <span className="tr-muted">ไม่มีรายการของปลายทาง</span>;
  return <>{shown.map((d) => {
    const s = round[d];
    const title = s.state === 'acked' ? [s.ackedAt ? `รับทราบ ${sentWhen(s.ackedAt)}` : '', s.ackedBy, s.detail].filter(Boolean).join(' · ') : s.detail;
    return (
      <span key={d} className={`badge ${DEST_BADGE[s.state] ?? 'neutral'}`} title={title || undefined}>
        {DEST_SHORT[d]} {destText(s)}{s.state === 'acked' && s.ackedAt ? ` ${sentWhen(s.ackedAt)}` : ''}
      </span>
    );
  })}</>;
}
/** รายละเอียดสั้นของการแก้ (ช่องที่เปลี่ยน · วันย้าย) */
const changeDetail = (fields: Record<string, [string, string]>, skipDate = false) =>
  Object.entries(fields).filter(([k]) => !skipDate || k !== 'transportDate').map(([k, v]) => fieldText(k, v)).join(' · ');

function StatusCell({ st, waiting }: { st: RowState | undefined; waiting?: Dest[] }) {
  if (!st) return <span className="tr-muted">—</span>;
  if (st.kind === 'new') return <span className="badge neutral">ยังไม่ส่ง</span>;
  const who = <><small className="tr-sub">ส่งเมื่อ {sentWhen(st.sent.sentAt)} · {st.sent.sentBy}</small>
    {waiting?.length ? <small className="tr-sub" title="แพลนปลายทางเปลี่ยนเมื่อปลายทางกดรับทราบ">⏳ รอรับทราบ: {waiting.map((d) => DEST_SHORT[d]).join(' · ')}</small> : null}</>;
  if (st.kind === 'same') return <><span className="badge approved">ส่งแล้ว</span>{who}</>;
  if (st.kind === 'move') {
    return <><span className="badge pending">ย้ายวัน {dm(st.sent.transportDate)} → {dm(st.fields.transportDate[1])}</span>
      {changeDetail(st.fields, true) ? <small className="tr-sub">{changeDetail(st.fields, true)}</small> : null}{who}</>;
  }
  return <><span className="badge pending" title={changeDetail(st.fields)}>ส่งแล้ว · มีแก้</span>
    <small className="tr-sub">{changeDetail(st.fields)}</small>{who}</>;
}
const renumber = (rows: TrRow[]) => rows.map((r, i) => ({ ...r, line: i + 1 }));

/** ADMIN — ทดสอบส่งข้อความ LINE แจ้งเตือนแพลนลากตู้ (หัว "ทดสอบ" · รายการของชุดที่ส่งล่าสุด) */
function TestLineButton() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  async function send() {
    if (!window.confirm('ส่งข้อความทดสอบเข้ากลุ่ม LINE แจ้งเตือนแพลนลากตู้ (กลุ่มจริง)?\nข้อความมีหัว "ทดสอบ — ไม่ใช่แพลนจริง" · ใช้รายการของการส่งล่าสุด')) return;
    setBusy(true); setResult(null);
    const res = await testTransportLine().catch(() => ({ ok: false as const, detail: 'เชื่อมต่อไม่ได้' }));
    setBusy(false);
    setResult(res.ok ? { ok: true, text: res.text } : { ok: false, text: res.detail });
  }
  return (
    <div className="tr-test-line">
      <button type="button" className="button tiny" onClick={send} disabled={busy}>{busy ? 'กำลังส่ง…' : '🧪 ทดสอบส่งข้อความ LINE (ADMIN)'}</button>
      {result ? result.ok
        ? <details open><summary className="drawer-note">ส่งข้อความทดสอบเข้ากลุ่มแล้ว — ข้อความที่ส่ง</summary><pre className="tr-line-preview">{result.text}</pre></details>
        : <p className="drawer-note warn" role="alert">{result.text}</p> : null}
    </div>
  );
}

export function TransportRequestImport({ shipmeReady, ttnReady = false, aiReady, isAdmin = false }:
  { shipmeReady: boolean; ttnReady?: boolean; aiReady: boolean; isAdmin?: boolean }) {
  const [mode, setMode] = useState<'sheet' | 'image' | 'paste'>('sheet');
  /** วันที่ TRANSPORT ที่ดึงจากชีตล่าสุด + จำนวนงานของวันนี้ / พรุ่งนี้ / อีก 2 วัน */
  const [sheetDate, setSheetDate] = useState('');
  const [days, setDays] = useState<SheetDay[]>([]);
  const [images, setImages] = useState<Img[]>([]);
  const [paste, setPaste] = useState('');
  const [rows, setRows] = useState<TrRow[]>([]);
  /** คำเตือนจากการตรวจครั้งแรกหลังอ่าน (เช่น เลขตู้ในรูปไม่ตรง KOLA) — ตรวจซ้ำหลังแทนค่าด้วยของ KOLA แล้วคำเตือนนี้จะหาย จึงเก็บไว้ */
  const [readNotes, setReadNotes] = useState<Record<number, string[]>>({});
  const [checked, setChecked] = useState<Checked | null>(null);
  const [busy, setBusy] = useState<'' | 'read' | 'check' | 'push'>('');
  const [message, setMessage] = useState<{ tone: 'ok' | 'warn'; text: string; link?: string } | null>(null);
  /** วันที่ TRANSPORT ที่จะตั้งให้หลายแถวทีเดียว */
  const [bulkDate, setBulkDate] = useState('');
  const confirmDialog = useRef<HTMLDialogElement>(null);
  /** สถานะเทียบกับที่ส่งไปล่าสุด — คีย์ = BL (keyOf) แก้แถวแล้วสถานะไม่หลุด */
  const [states, setStates] = useState<Record<string, RowState>>({});
  /** BL ที่ส่งไปแล้วของวันนี้แต่ไม่อยู่ในชีตแล้ว (เฉพาะโหมดดึงจากชีต) */
  const [gone, setGone] = useState<Gone[]>([]);
  /** BL ที่จะลดออกจากแพลนตอนส่งรอบนี้ — BL ที่หายจากชีตติ๊กให้เอง */
  const [removeKeys, setRemoveKeys] = useState<Set<string>>(new Set());
  const [history, setHistory] = useState<HistoryBatch[] | null>(null);
  /** สถานะที่ปลายทางของแต่ละรอบ (batchId) + BL ที่ปลายทางยังไม่รับทราบ */
  const [rounds, setRounds] = useState<Record<string, RoundStatus>>({});
  const [waiting, setWaiting] = useState<Record<string, Dest[]>>({});
  const [checking, setChecking] = useState(false);

  // วางรูปด้วย Ctrl+V ได้ทั้งหน้า (ภาพหน้าจอจากชีตมักอยู่ในคลิปบอร์ด)
  useEffect(() => {
    if (mode !== 'image') return;
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
      if (files.length) { e.preventDefault(); addImages(files); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });
  useEffect(() => () => images.forEach((i) => URL.revokeObjectURL(i.url)), []); // eslint-disable-line react-hooks/exhaustive-deps

  function addImages(files: File[]) {
    setImages((cur) => [...cur, ...files.filter((f) => f.type.startsWith('image/'))
      .map((file) => ({ key: `${file.name}-${file.size}-${Math.random()}`, file, url: URL.createObjectURL(file) }))].slice(0, 5));
  }

  function load(next: TrRow[]) {
    setRows(renumber(next).map((r) => ({ ...r, source: srcOf(r) })));
    setReadNotes({});
    setChecked(null);
    setStates({}); setGone([]); setRemoveKeys(new Set());
    setMessage(next.length ? null : { tone: 'warn', text: 'ไม่พบแถวที่มีเลข BL' });
  }

  /** ดึงงานของวันที่ TRANSPORT ที่เลือกจากชีต Transport Request ทั้ง MAESOT FREEZONE (NOTIFY = KOLA) และ TRANSIT ทีเดียว */
  async function loadSheet(date?: string) {
    setBusy('read'); setMessage(null);
    const res = await loadSheetTransport(date).catch(() => ({ ok: false as const, detail: 'เชื่อมต่อไม่ได้' }));
    setBusy('');
    if (!res.ok) { setMessage({ tone: 'warn', text: res.detail }); return; }
    setDays(res.days);
    setSheetDate(res.date);
    // BL ที่ส่งไปแล้วแต่ชีตเลื่อนไปวันอื่น = ย้ายวันให้เอง · หายจากชีต = ลดออกจากแพลนให้เอง (ผู้ใช้ไม่ต้องติ๊กทีละรายการ ยกเลิกได้ก่อนส่ง)
    const moved = res.gone.filter((g) => g.movedTo);
    const dropped = res.gone.filter((g) => !g.movedTo);
    load([...res.rows, ...moved.map((g) => ({ ...g.movedTo!, source: g.movedTo!.source || g.sent.source }))]);
    setStates({
      ...statesByKey(res.rows, res.states),
      ...Object.fromEntries(moved.map((g) => [g.sent.blKey, { kind: 'move', sent: g.sent, fields: { transportDate: [g.sent.transportDate, g.movedTo!.transportDate] } } as RowState])),
    });
    setGone(dropped);
    setRemoveKeys(new Set(dropped.map((g) => g.sent.blKey)));
    setWaiting(res.waiting);
    const notes = res.notes.length ? ` · ⚠ ${res.notes.join(' · ')}` : '';
    const auto = [moved.length ? `ชีตเลื่อนวัน ${moved.length} BL (ใส่เป็นย้ายวันให้แล้ว)` : '', dropped.length ? `ไม่อยู่ในชีตแล้ว ${dropped.length} BL (จะลดออกจากแพลน)` : '']
      .filter(Boolean).join(' · ');
    setMessage(res.rows.length || res.gone.length
      ? { tone: res.notes.length ? 'warn' : 'ok', text: `ชีต Transport Request · TRANSPORT ${dmy(res.date)}: ${res.rows.length} BL${res.rows.length ? ` (${bySource(res.rows)})` : ''}${auto ? ` · ${auto}` : ''} — ตรวจค่าในตาราง แล้วกด "ตรวจกับ SHIPME"${notes}` }
      : { tone: 'warn', text: `ไม่มีงานที่วันที่ TRANSPORT ${dmy(res.date)} ในชีต MAESOT FREEZONE / TRANSIT${notes}` });
  }
  /** สถานะจากเซิร์ฟเวอร์ (คีย์ = เลขแถว) → คีย์ = BL ของแถวนั้น */
  function statesByKey(list: TrRow[], byLine: Record<number, RowState>) {
    return Object.fromEntries(list.filter((r) => byLine[r.line]).map((r) => [keyOf(r.bl), byLine[r.line]]));
  }
  /** ประวัติ + สถานะรับทราบ — เซิร์ฟเวอร์ส่งรอบที่ยังไม่ถึงปลายทางใหม่ และถามปลายทางว่ารับทราบแล้วหรือยังก่อนตอบ */
  async function refreshHistory(date = sheetDate) {
    setChecking(true);
    const res = await transportHistory(date || undefined).catch(() => null);
    setChecking(false);
    setHistory(res?.ok ? res.batches : []);
    if (res?.ok) { setRounds(res.rounds); setWaiting(res.waiting); }
  }
  useEffect(() => { void refreshHistory(); }, [sheetDate]); // eslint-disable-line react-hooks/exhaustive-deps
  // เปิดหน้ามา = ดึงงานของวันนี้ให้เลย
  useEffect(() => { if (mode === 'sheet' && !sheetDate && !busy) void loadSheet(); }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps

  async function readImages() {
    if (!images.length) return;
    setBusy('read'); setMessage(null);
    const fd = new FormData();
    images.forEach((i) => fd.append('images', i.file));
    const res = await readTransportImages(fd).catch(() => ({ ok: false as const, detail: 'เชื่อมต่อไม่ได้' }));
    setBusy('');
    if (!res.ok) { setMessage({ tone: 'warn', text: res.detail }); return; }
    load(res.rows);
    setMessage({ tone: 'ok', text: `อ่านได้ ${res.rows.length} แถว · ค่า AI ประมาณ ฿${res.baht.toFixed(2)} — ตรวจค่าในตาราง แล้วกด "ตรวจกับ SHIPME"` });
  }

  function readPaste() {
    const parsed = parsePastedSheet(paste);
    load(parsed);
    if (parsed.length) setMessage({ tone: 'ok', text: `อ่านได้ ${parsed.length} แถว — ตรวจค่าในตาราง แล้วกด "ตรวจกับ SHIPME"` });
  }

  function edit(line: number, patch: Partial<TrRow>) {
    setRows((cur) => cur.map((r) => (r.line === line ? { ...r, ...patch } : r)));
    setChecked(null);
  }
  /** ตั้งวันที่ TRANSPORT ทีเดียว — ทุกแถว หรือเฉพาะแถวที่ยังไม่มีวันที่ · แก้แล้วต้องตรวจกับ SHIPME ใหม่ */
  function setAllDates(onlyEmpty: boolean) {
    if (!bulkDate) return;
    const n = rows.filter((r) => !onlyEmpty || !r.transportDate).length;
    setRows((cur) => cur.map((r) => (!onlyEmpty || !r.transportDate ? { ...r, transportDate: bulkDate } : r)));
    setChecked(null);
    setMessage({ tone: 'ok', text: `ตั้งวันที่ TRANSPORT ${dmy(bulkDate)} ให้ ${n} แถวแล้ว — กด "ตรวจกับ SHIPME" ใหม่ก่อนส่ง` });
  }
  function remove(line: number) {
    setRows((cur) => renumber(cur.filter((r) => r.line !== line)));
    setReadNotes((cur) => Object.fromEntries(Object.entries(cur).filter(([k]) => Number(k) < line)
      .concat(Object.entries(cur).filter(([k]) => Number(k) > line).map(([k, v]) => [String(Number(k) - 1), v]))));
    setChecked(null);
  }

  async function run(commit: boolean) {
    confirmDialog.current?.close();
    setBusy(commit ? 'push' : 'check'); setMessage(null);
    if (!commit) {
      const res = await previewTransport(rows).catch(() => ({ ok: false as const, detail: 'เชื่อมต่อไม่ได้' }));
      setBusy('');
      if (!res.ok) { setMessage({ tone: 'warn', text: res.detail }); return; }
      const merged = new Map(res.rows.map((r) => [r.line, r]));
      // แถวที่จับคู่งาน KOLA ได้ แทนค่าด้วย BL / ตู้จาก KOLA ให้เห็นตรงกับที่ส่งจริง
      setRows(res.rows.map(({ jobId: _j, jobNo: _n, doComplete: _d, warnings: _w, error: _e, ...r }) => r));
      setReadNotes((cur) => {
        const next = { ...cur };
        for (const r of res.rows) {
          const keep = r.warnings.filter((w) => w.startsWith('เลขตู้ในรูปไม่ตรง'));
          if (keep.length) next[r.line] = [...new Set([...(next[r.line] ?? []), ...keep])];
        }
        return next;
      });
      // BL ที่ไม่อยู่ในตาราง (ลด) คงสถานะเดิมไว้
      setStates((cur) => ({ ...cur, ...statesByKey(res.rows, res.states) }));
      const shipme = res.shipme ? new Map(res.shipme.preview.map((p) => [p.line, p])) : null;
      setChecked({ merged, shipme, summary: res.shipme?.summary ?? null, shipmeError: res.shipmeError ?? '', committed: false });
      if (res.shipmeError) setMessage({ tone: 'warn', text: res.shipmeError });
      return;
    }
    // ส่งเฉพาะแถวที่ผ่านการตรวจ — แถวที่ SHIPME แจ้งผิดพลาดค้างในตารางให้แก้แล้วตรวจใหม่
    const res = await pushTransport(sendableRows, { remove: [...removeKeys] }).catch(() => ({ ok: false as const, detail: 'เชื่อมต่อไม่ได้' }));
    setBusy('');
    if (!res.ok) { setMessage({ tone: 'warn', text: res.detail }); return; }
    const done: PushOk = res;
    const removed = new Set(done.removed);
    setRemoveKeys((cur) => new Set([...cur].filter((k) => !removed.has(k))));
    setGone((cur) => cur.filter((g) => !removed.has(g.sent.blKey)));
    // แถวในตารางที่ลดออกแล้ว = กลับเป็น "ยังไม่ส่ง" (ไม่ติ๊กลดค้าง)
    setStates((cur) => ({ ...Object.fromEntries(Object.entries(cur).filter(([k]) => !removed.has(k))), ...statesByKey(done.rows, done.states) }));
    setChecked((cur) => (cur ? { ...cur, committed: true } : cur));
    setWaiting(done.waiting);
    const count = (a: Change['action']) => done.applied.filter((c) => c.action === a).length;
    const summary = (['add', 'edit', 'move', 'remove'] as const).filter((a) => count(a)).map((a) => `${ACTION_ICON[a]} ${count(a)}`).join(' · ');
    const dest = done.round ? DESTS.filter((d) => done.round![d].state !== 'none').map((d) => `${DEST_LABEL[d]}: ${destText(done.round![d])}`).join(' · ') : '';
    const lineText = !done.applied.length ? '' : done.line === 'ok' ? ' · แจ้งกลุ่ม LINE แล้ว'
      : done.line === 'failed' ? ' · ⚠ แจ้ง LINE ไม่สำเร็จ' : ' · ยังไม่ได้ตั้ง OA แจ้งตารางขนส่ง (ไม่ได้แจ้ง LINE)';
    const warn = done.notes.length ? ` · ⚠ ${done.notes.join(' · ')}` : '';
    setMessage({
      tone: warn || done.line === 'failed' ? 'warn' : 'ok',
      text: done.applied.length
        ? `บันทึกรอบการส่งแล้ว · ${summary}${dest ? ` · ${dest}` : ''} — แพลนปลายทางจะเปลี่ยนเมื่อปลายทางกด "รับทราบ"${lineText}${warn}`
        : `ไม่มีอะไรเปลี่ยนจากที่ส่งไปแล้ว${warn}`,
      link: done.batchId ? `/tr/${done.batchId}` : undefined,
    });
    void refreshHistory();
  }

  function toggleRemove(blKey: string) {
    setRemoveKeys((cur) => {
      const next = new Set(cur);
      if (next.has(blKey)) next.delete(blKey); else next.add(blKey);
      return next;
    });
  }

  const totals = useMemo(() => ({
    bl: rows.length, boxes: rows.reduce((n, r) => n + (r.containers.length || r.quantity), 0),
  }), [rows]);
  // สิ่งที่จะเกิดเมื่อกดส่ง — แถวผิดพลาด / เหมือนเดิม / ที่ขอลบไม่ถูกส่ง
  const plan = useMemo(() => {
    const live = rows.filter((r) => !removeKeys.has(keyOf(r.bl)) && !checked?.merged.get(r.line)?.error
      && checked?.shipme?.get(r.line)?.status !== 'error');
    const of = (kind: RowState['kind'] | 'none') => live.filter((r) => (states[keyOf(r.bl)]?.kind ?? 'none') === kind);
    const removeBls = [...removeKeys].map((k) => states[k] && 'sent' in states[k] ? (states[k] as { sent: { bl: string } }).sent.bl
      : gone.find((g) => g.sent.blKey === k)?.sent.bl ?? k);
    return { add: [...of('new'), ...of('none')], edit: of('edit'), move: of('move'), remove: removeBls };
  }, [rows, states, removeKeys, gone, checked]);
  const pushCount = plan.add.length + plan.edit.length + plan.move.length + plan.remove.length;
  const isEdit = plan.edit.length + plan.move.length + plan.remove.length > 0;
  const rowsToSend = plan.add.length + plan.edit.length + plan.move.length;
  // แถวที่จะส่งต้องผ่าน "ตรวจกับ SHIPME" ก่อน · ลบอย่างเดียวไม่ต้องตรวจ
  const canPush = shipmeReady && !busy && pushCount > 0 && (rowsToSend === 0 || (!!checked?.shipme && !checked.committed));
  const destNames = ttnReady ? 'SHIPME + TTN' : 'SHIPME';
  const sendableRows = [...plan.add, ...plan.edit, ...plan.move];

  return (
    <div className="tr-import">
      {shipmeReady ? null : (
        <p className="drawer-note warn">ยังไม่ได้ตั้งค่าการเชื่อม SHIPME (SHIPME_API_URL / SHIPME_SYNC_TOKEN) — อ่านและตรวจกับงาน KOLA ได้ แต่ยังส่งไม่ได้</p>
      )}
      {shipmeReady && !ttnReady ? (
        <p className="drawer-note warn">ยังไม่ได้ตั้งค่าการเชื่อม ERP TTN (TTN_SUPABASE_URL / TTN_SUPABASE_ANON_KEY / TTN_INBOUND_KEY) — รอบการส่งจะไปที่ SHIPME อย่างเดียว</p>
      ) : null}

      <div className="tr-toolbar">
        <div className="tr-modes" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'sheet'} className={`button tiny${mode === 'sheet' ? ' primary' : ''}`}
            onClick={() => setMode('sheet')}>จากชีต Transport Request</button>
          <button type="button" role="tab" aria-selected={mode === 'image'} className={`button tiny${mode === 'image' ? ' primary' : ''}`}
            onClick={() => setMode('image')} disabled={!aiReady}>รูปตาราง</button>
          <button type="button" role="tab" aria-selected={mode === 'paste'} className={`button tiny${mode === 'paste' ? ' primary' : ''}`}
            onClick={() => setMode('paste')}>วางข้อความจากชีต</button>
        </div>
      </div>

      {mode === 'sheet' ? (
        <div className="tr-input">
          <span className="tr-hint">ดึงจากชีต Transport Request ทีเดียวทั้ง <b>MAESOT FREEZONE</b> (เฉพาะ NOTIFY = KOLA) และ <b>TRANSIT</b> (แท็บ TS 2026) ตามวันที่ TRANSPORT (วันลากตู้) — แทนสคริปต์แจ้งลากตู้ใน Google Sheet</span>
          <div className="tr-toolbar tr-days" role="group" aria-label="วันที่ TRANSPORT">
            {(days.length ? days : [{ label: 'วันนี้', date: '', bl: 0, boxes: 0 }, { label: 'พรุ่งนี้', date: '', bl: 0, boxes: 0 }, { label: 'อีก 2 วัน', date: '', bl: 0, boxes: 0 }])
              .map((d, i) => (
                <button key={d.label} type="button" disabled={!!busy || (!d.date && i > 0)} aria-pressed={!!d.date && d.date === sheetDate}
                  className={`button${d.date && d.date === sheetDate ? ' primary' : ''}`} onClick={() => void loadSheet(d.date || undefined)}>
                  {d.label}{d.date ? ` ${dmy(d.date).slice(0, 5)}` : ''}{d.date ? <small className="tr-sub">{d.bl} BL · {d.boxes} ตู้</small> : null}
                </button>
              ))}
            <label className="mini">
              <span>หรือเลือกวันที่</span>
              <input type="date" value={sheetDate} disabled={!!busy} onChange={(e) => e.target.value && void loadSheet(e.target.value)} />
            </label>
            <button type="button" className="button tiny" disabled={!!busy} onClick={() => void loadSheet(sheetDate || undefined)}>
              {busy === 'read' ? 'กำลังดึง…' : '↻ ดึงใหม่'}
            </button>
          </div>
        </div>
      ) : mode === 'image' ? (
        <div className="tr-input">
          <label className="drop-zone" onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); addImages([...e.dataTransfer.files]); }}>
            <b>วางรูป (Ctrl+V) · ลากมาวาง · หรือเลือกรูปตาราง Transport Request</b>
            <span className="tr-hint">ได้ครั้งละไม่เกิน 5 รูป · AI อ่านให้ ประมาณ ฿1–2 ต่อรูป · ต้องมีหัวตาราง TRANSPORT และ BILL OF LADING ในรูป</span>
            <input type="file" accept="image/png,image/jpeg,image/webp" multiple disabled={!!busy}
              onChange={(e) => { addImages([...(e.target.files ?? [])]); e.target.value = ''; }} />
          </label>
          {images.length ? (
            <div className="tr-thumbs">
              {images.map((i) => (
                <figure key={i.key}>
                  <a href={i.url} target="_blank" rel="noreferrer"><img src={i.url} alt={i.file.name} /></a>
                  <button type="button" className="icon-button" aria-label={`เอา ${i.file.name} ออก`} disabled={!!busy}
                    onClick={() => { URL.revokeObjectURL(i.url); setImages((cur) => cur.filter((x) => x.key !== i.key)); }}>×</button>
                </figure>
              ))}
            </div>
          ) : null}
          <button type="button" className="button primary" disabled={!images.length || !!busy} onClick={() => void readImages()}>
            {busy === 'read' ? 'กำลังอ่านรูป…' : `อ่านรูป (${images.length})`}
          </button>
        </div>
      ) : (
        <div className="tr-input paste-import">
          <label htmlFor="tr-paste">Copy จาก Google Sheet / Excel รวมแถวหัวตาราง (TRANSPORT · SHIPPER · CON · BILL OF LADING · CONTAINER NO. · SHIPLINE · VESSEL · PORT)</label>
          <textarea id="tr-paste" rows={6} value={paste} onChange={(e) => setPaste(e.target.value)} disabled={!!busy} />
          <button type="button" className="button primary" disabled={!paste.trim() || !!busy} onClick={readPaste}>อ่านข้อความ</button>
        </div>
      )}

      {message ? <p className={`drawer-note${message.tone === 'warn' ? ' warn' : ''}`} role="status">
        {message.text}
        {message.link ? <> · <a href={message.link} target="_blank" rel="noreferrer"><b>📋 เปิดตารางคัดลอกลงชีต</b></a></> : null}
      </p> : null}

      {/* ไม่มีแถวในชีตวันนี้แต่มี BL ที่ส่งไปแล้ว (ถูกเอาออกจากชีตหมด) ยังต้องเห็นตารางเพื่อลดออกจากแพลนได้ */}
      {rows.length || gone.length ? (
        <>
          {/* ตั้งวันที่ TRANSPORT ได้ทีเดียว (ทีมขอ) — ยังแก้รายแถวในตารางได้ */}
          <div className="tr-toolbar tr-bulk-date">
            <label className="mini">
              <span>ตั้งวันที่ TRANSPORT ทีเดียว</span>
              <input type="date" value={bulkDate} disabled={!!busy} onChange={(e) => setBulkDate(e.target.value)} />
            </label>
            <button type="button" className="button primary" disabled={!bulkDate || !!busy} onClick={() => setAllDates(false)}>
              ใช้กับทุกแถว ({rows.length})
            </button>
            <button type="button" className="button" disabled={!bulkDate || !!busy || rows.every((r) => r.transportDate)} onClick={() => setAllDates(true)}>
              เฉพาะแถวที่ยังว่าง ({rows.filter((r) => !r.transportDate).length})
            </button>
          </div>
          <div className="tr-scroll">
            <table className="tr-preview">
              <thead>
                <tr>
                  <th className="tr-h-no">#</th>
                  <th className="tr-status">สถานะส่ง</th>
                  <th className="tr-h-blue tr-c-src">ไฟล์งาน</th>
                  <th className="tr-h-blue tr-c-date">TRANSPORT</th>
                  <th className="tr-h-blue tr-c-cust" title="คอลัมน์ CUSTOMER ในชีต → Person in Charge (PIC) ที่ ERP TTN · SHIPME ไม่ใช้">CUSTOMER</th>
                  <th className="tr-h-blue tr-c-shipper">ชิปเปอร์</th>
                  <th className="tr-h-blue tr-c-vessel">VESSEL</th>
                  <th className="tr-h-blue tr-c-bl">เลข BL</th>
                  <th className="tr-h-blue tr-c-box">CONTAINER<br />NO.</th>
                  <th className="tr-h-yellow tr-c-qty">จำนวนตู้</th>
                  <th className="tr-h-blue tr-c-kg" title="คอลัมน์ WEIGHT ในชีต = น้ำหนักรวมของ BL (กก.) → Cargo Weight ที่ ERP TTN · SHIPME ไม่ใช้">WEIGHT<br />(KG)</th>
                  <th className="tr-h-blue tr-c-port">ท่า</th>
                  <th className="tr-c-job">KOLA</th>
                  <th className="tr-c-do">DO</th>
                  <th className="tr-c-shipme">SHIPME</th>
                  <th className="tr-c-notes">คำเตือน</th>
                  <th className="tr-c-del" aria-label="ลบแถว" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const m = checked?.merged.get(r.line);
                  const s = checked?.shipme?.get(r.line);
                  const notes = [...new Set([...(readNotes[r.line] ?? []), ...(m?.warnings ?? []), ...(s?.warning ? [s.warning] : [])])];
                  const error = m?.error || s?.error || '';
                  const blKey = keyOf(r.bl);
                  const st = states[blKey];
                  const removing = removeKeys.has(blKey);
                  return (
                    <tr key={r.line} className={error ? 'tr-row-error' : removing ? 'tr-row-removing' : ''}>
                      <td className="tr-no">{r.line}</td>
                      <td className="tr-status"><StatusCell st={st} waiting={waiting[blKey]} />
                        {st && st.kind !== 'new' ? (
                          <label className="tr-remove"><input type="checkbox" checked={removing} disabled={!!busy} onChange={() => toggleRemove(blKey)} /> ลดออกจากแพลน</label>
                        ) : null}</td>
                      <td className="tr-c-src"><select value={srcOf(r)} disabled={!!busy} aria-label="ไฟล์งาน SHIPME"
                        onChange={(e) => edit(r.line, { source: e.target.value })}>
                        {TR_SOURCES.map((x) => <option key={x} value={x}>{SRC_SHORT[x]}</option>)}
                      </select></td>
                      <td className="tr-c-date"><input type="date" value={r.transportDate} disabled={!!busy} aria-label="TRANSPORT"
                        onChange={(e) => edit(r.line, { transportDate: e.target.value })} />
                        {r.eta ? <small className="tr-sub">ETA {dmy(r.eta)}</small> : null}</td>
                      <td className="tr-c-cust">{r.sheetCustomer || <span className="tr-muted">—</span>}</td>
                      <td className="tr-c-shipper"><input value={r.customer} disabled={!!busy} aria-label="ชิปเปอร์" onChange={(e) => edit(r.line, { customer: e.target.value })} /></td>
                      <td className="tr-c-vessel"><input className="tr-short" value={r.vessel} disabled={!!busy} aria-label="SHIPLINE" onChange={(e) => edit(r.line, { vessel: e.target.value })} />
                        {r.vesselName ? <small className="tr-sub" title={r.vesselName}>{r.vesselName}</small> : null}</td>
                      <td className="tr-c-bl"><input className="tr-mono" value={r.bl} disabled={!!busy} aria-label="เลข BL" onChange={(e) => edit(r.line, { bl: e.target.value })} /></td>
                      <td className="tr-c-box"><textarea className="tr-mono" rows={Math.max(1, r.containers.length)} value={r.containers.join('\n')} disabled={!!busy}
                        aria-label="เลขตู้" onChange={(e) => edit(r.line, { containers: e.target.value.split(/[\s,]+/).map(keyOf).filter(Boolean) })} /></td>
                      <td className="tr-c-qty"><input className="tr-num" inputMode="numeric" maxLength={3} value={r.quantity || ''} disabled={!!busy} aria-label="จำนวนตู้"
                        onChange={(e) => edit(r.line, { quantity: Math.max(0, Math.min(999, Math.round(Number(e.target.value) || 0))) })} /></td>
                      <td className="tr-c-kg">{r.weightKg ? r.weightKg.toLocaleString('en-US') : <span className="tr-muted">—</span>}</td>
                      <td className="tr-c-port"><input className="tr-short" value={r.port} disabled={!!busy} aria-label="ท่า" onChange={(e) => edit(r.line, { port: e.target.value })} /></td>
                      <td>{!m ? <span className="tr-muted">—</span> : m.jobNo ? <span className="badge approved">{m.jobNo}</span> : <span className="badge pending">ไม่พบ</span>}</td>
                      <td>{!m || m.doComplete === null ? <span className="tr-muted">—</span>
                        : m.doComplete ? <span className="badge approved" title="สายเรืออนุมัติ DO แล้ว (แถบ DO Complete)">✓ DO</span>
                        : <span className="badge rejected" title="ยังไม่อยู่แถบ DO Complete">ยัง</span>}</td>
                      <td>{s ? <><span className={`badge ${STATUS[s.status][1]}`} title="สถานะในแพลน SHIPME ตอนตรวจ (ก่อนรับทราบรอบที่ค้าง)">{STATUS[s.status][0]}</span>
                        {s.shipping ? <small className="tr-sub">ชิปปิ้ง {s.shipping}</small> : null}</> : <span className="tr-muted">—</span>}</td>
                      <td className="tr-notes">{error ? <b className="tr-error">{error}</b> : null}{notes.map((n) => <span key={n}>{n}</span>)}</td>
                      <td className="tr-c-del"><button type="button" className="icon-button" aria-label={`ลบแถว ${r.line}`} disabled={!!busy} onClick={() => remove(r.line)}>×</button></td>
                    </tr>
                  );
                })}
                {gone.map((g) => (
                  <tr key={`gone-${g.sent.blKey}`} className={`tr-row-gone${removeKeys.has(g.sent.blKey) ? ' tr-row-removing' : ''}`}>
                    <td className="tr-no">—</td>
                    <td className="tr-status"><span className="badge neutral">ส่งแล้ว · ไม่อยู่ในชีตวันนี้</span>
                      <small className="tr-sub">ส่งเมื่อ {sentWhen(g.sent.sentAt)} · {g.sent.sentBy}</small></td>
                    <td colSpan={15}>
                      <span className="tr-mono">{g.sent.bl}</span> · {SRC_SHORT[g.sent.source] ?? g.sent.source} · {g.sent.containers.length || g.sent.quantity} ตู้ · {g.sent.customer}
                      {' — '}<label className="tr-remove"><input type="checkbox" checked={removeKeys.has(g.sent.blKey)} disabled={!!busy}
                        onChange={() => toggleRemove(g.sent.blKey)} /> ลดออกจากแพลน (ติ๊กให้แล้วเพราะไม่อยู่ในชีต — เอาออกถ้ายังต้องลาก)</label>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={9}>รวม {totals.bl} BL{rows.length ? ` (${bySource(rows)})` : ''}</td>
                  <td className="tr-num tr-c-qty">{totals.boxes}</td>
                  <td colSpan={7} />
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="tr-actions">
            <button type="button" className="button" disabled={!!busy} onClick={() => void run(false)}>
              {busy === 'check' ? 'กำลังตรวจ…' : 'ตรวจกับ SHIPME'}
            </button>
            <button type="button" className="button primary" disabled={!canPush} onClick={() => confirmDialog.current?.showModal()}>
              {busy === 'push' ? 'กำลังส่ง…' : isEdit ? `ส่งการแก้ไข → ${destNames} (${pushCount})` : `ส่ง → ${destNames}${pushCount ? ` (${pushCount} BL)` : ''}`}
            </button>
            {checked?.summary && !checked.committed ? (
              <span className="tr-summary">SHIPME: ใหม่ {checked.summary.new} · อัปเดต {checked.summary.update}
                {checked.summary.error ? ` · ผิดพลาด ${checked.summary.error}` : ''}
                {checked.summary.noShipping ? ` · ยังไม่มีชิปปิ้งประจำท่า ${checked.summary.noShipping}` : ''}</span>
            ) : !checked && rowsToSend ? <span className="tr-summary">แก้ตารางแล้วต้องกดตรวจใหม่ก่อนส่ง</span>
              : !pushCount && Object.keys(states).length ? <span className="tr-summary">ทุกแถวส่งแล้ว ไม่มีอะไรเปลี่ยน</span> : null}
          </div>
        </>
      ) : null}

      <section className="tr-history">
        <h2 className="section-title">ประวัติรอบการส่ง · สถานะรับทราบ{sheetDate ? ` · TRANSPORT ${dmy(sheetDate)}` : ''}</h2>
        <div className="tr-toolbar">
          <button type="button" className="button tiny" disabled={checking} onClick={() => void refreshHistory()}>
            {checking ? 'กำลังตรวจ…' : '↻ ตรวจสถานะรับทราบ / ส่งรอบที่ค้างใหม่'}
          </button>
          <span className="tr-hint">แพลนที่ SHIPME / TTN เปลี่ยนเมื่อปลายทางกด &quot;รับทราบ&quot; — รอบที่ส่งไม่ถึงระบบส่งใหม่ให้เองทุกครั้งที่เปิดหน้านี้</span>
        </div>
        {isAdmin ? <TestLineButton /> : null}
        {history === null ? <p className="tr-muted">กำลังโหลด…</p> : !history.length ? <p className="tr-muted">ยังไม่มีประวัติ</p> : (
          <div className="tr-history-list">
            {history.map((b) => {
              const n = (a: Change['action']) => b.changes.filter((c) => c.action === a).length;
              return (
                <details key={b.batchId}>
                  <summary>
                    <b>{sentWhen(b.at)}</b> · {b.by} · {(['add', 'edit', 'move', 'remove'] as const).filter((a) => n(a)).map((a) => `${ACTION_ICON[a]} ${n(a)}`).join(' · ')}
                    {' · '}LINE {b.lineOk === true ? '✓' : b.lineOk === false ? '✗' : '—'}
                    {' · '}<a href={`/tr/${b.batchId}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>ตาราง</a>
                    {' · '}<RoundBadges round={rounds[b.batchId]} />
                  </summary>
                  {rounds[b.batchId] ? (
                    <p className="tr-hint">
                      {DESTS.filter((d) => rounds[b.batchId][d].state !== 'none').map((d) => {
                        const x = rounds[b.batchId][d];
                        const more = x.state === 'acked' ? [x.ackedAt ? sentWhen(x.ackedAt) : '', x.ackedBy ? `โดย ${x.ackedBy}` : '', x.detail].filter(Boolean).join(' · ') : x.detail;
                        return `${DEST_LABEL[d]}: ${destText(x)}${more ? ` (${more})` : ''}`;
                      }).join(' · ')}
                    </p>
                  ) : null}
                  <ul>
                    {b.changes.map((c) => (
                      <li key={`${c.action}-${c.blKey}`}>
                        {ACTION_ICON[c.action]} <span className="tr-mono">{c.bl}</span> · {SRC_SHORT[c.source] ?? c.source}
                        {c.action === 'move' ? ` · ${dm(c.fromDate)} → ${dm(c.transportDate)}` : ` · ${dm(c.transportDate)}`}
                        {changeDetail(c.fields, c.action === 'move') ? ` · ${changeDetail(c.fields, c.action === 'move')}` : ''}
                      </li>
                    ))}
                  </ul>
                </details>
              );
            })}
          </div>
        )}
      </section>

      <dialog ref={confirmDialog} className="confirm-dialog">
        <div className="popover-head">
          <b>ยืนยัน</b>
          <button type="button" className="popover-close" aria-label="ปิด" onClick={() => confirmDialog.current?.close()}>×</button>
        </div>
        <p className="confirm-text">{isEdit ? `ส่งการแก้ไขแพลนลากตู้ไป ${destNames} ใช่ไหม` : `ส่งแพลนลากตู้ ${pushCount} BL ไป ${destNames} ใช่ไหม`}</p>
        <ul className="tr-confirm-list">
          {plan.add.length ? <li>{ACTION_ICON.add} {plan.add.length}: {plan.add.slice(0, 10).map((r) => r.bl).join(', ')}{plan.add.length > 10 ? ' …' : ''}</li> : null}
          {plan.edit.length ? <li>{ACTION_ICON.edit} {plan.edit.length}: {plan.edit.slice(0, 10).map((r) => {
            const st = states[keyOf(r.bl)];
            return `${r.bl}${st && st.kind === 'edit' ? ` (${changeDetail(st.fields)})` : ''}`;
          }).join(' · ')}</li> : null}
          {plan.move.length ? <li>{ACTION_ICON.move} {plan.move.length}: {plan.move.slice(0, 10).map((r) => {
            const st = states[keyOf(r.bl)];
            return `${r.bl} ${st && st.kind === 'move' ? `${dm(st.sent.transportDate)} → ` : ''}${dm(r.transportDate)}`;
          }).join(' · ')}</li> : null}
          {plan.remove.length ? <li>{ACTION_ICON.remove} {plan.remove.length}: {plan.remove.slice(0, 10).join(', ')}</li> : null}
        </ul>
        <p className="confirm-detail">ไฟล์งาน {bySource(sendableRows) || '-'} · บันทึกเป็น 1 รอบที่ KOLA แล้วไปรอที่ {destNames} — แพลนปลายทางเปลี่ยนเมื่อปลายทางกด &quot;รับทราบ&quot;
          {ttnReady ? ' (งานที่ ERP TTN เป็นงานทดสอบ ป้าย "ทดสอบ")' : ''} · แจ้งกลุ่ม LINE &quot;แจ้งเตือนแพลนลากตู้&quot; · ย้ายวันใช้ระบบเลื่อนวันของ SHIPME (ค่าใช้จ่ายไม่หาย) ·
          BL ที่ลดและ SHIPME กรอกค่าใช้จ่ายไว้แล้ว ทีม SHIPME เป็นคนยืนยันตอนรับทราบ · แถวที่ผิดพลาดไม่ถูกส่ง</p>
        <div className="dialog-actions">
          <button type="button" className="button" onClick={() => confirmDialog.current?.close()}>ยกเลิก</button>
          <button type="button" className="button primary" onClick={() => void run(true)}>{isEdit ? 'ส่งการแก้ไข' : 'ส่ง'}</button>
        </div>
      </dialog>
    </div>
  );
}
