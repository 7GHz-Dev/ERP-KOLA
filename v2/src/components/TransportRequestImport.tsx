'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { loadSheetTransport, previewTransport, pushTransport, readTransportImages, transportHistory, type SheetDay } from '@/lib/actions/transport-request';
import { keyOf, parsePastedSheet, sourceOf, TR_SOURCES, type TrPreviewRow, type TrRow } from '@/lib/transport-request/parse';
import { MENU_TAB_LABEL, STATUS_LABEL, menuTab, menuWarn, type HubMark, type MenuTab } from '@/lib/transport-request/hub';
import { DEST_LABEL, destText, type Dest, type RoundStatus } from '@/lib/transport-request/rounds';
import { dm, fieldText, type Change, type Gone, type RowState } from '@/lib/transport-request/sent';
import type { HistoryBatch } from '@/lib/transport-request/sent-store';

/**
 * MAY — ส่งแพลนลากตู้จาก Transport Request เข้า "หน้ากลางแพลนลากตู้ KOLA" (/tr/plan/<key> · เมนูชั่วคราว)
 *
 * ขั้นตอน: ชีต Transport Request (NOTIFY = KOLA · เลือกวันที่ TRANSPORT) / รูป / ข้อความ → แถว (แก้ได้) → "ตรวจกับ SHIPME" (จับคู่งาน KOLA + สถานะใหม่/อัปเดตใน SHIPME) → "ส่งเข้าหน้าแพลนกลาง"
 * แก้แถวหลังตรวจแล้ว ต้องกดตรวจใหม่ก่อนจึงส่งได้ — สิ่งที่ส่งต้องเป็นสิ่งที่เพิ่งเห็นในตัวอย่าง
 * วันที่ของงาน = TRANSPORT (วันลากตู้) ไม่ใช่ ETA
 *
 * ผู้ใช้กำหนด 8 ธ.ค. 69: เมนูนี้ไม่ส่งปลายทางเอง — BL ใหม่เข้าเป็น Waiting · BL ที่ Confirmed แล้วชีตเปลี่ยน = "แก้ไขรอคอนเฟิร์ม"
 *   ของที่ไปถึง ERP SHIPME + ERP TTN เกิดจากปุ่ม Confirm / Request Cancellation ที่หน้ากลาง (1 ครั้ง = 1 รอบ → ปลายทางกด "รับทราบ")
 *   BL ที่หายจากชีต: Waiting ลบออกเลย · Confirmed ติดป้าย "ไม่อยู่ในชีตแล้ว" ให้ไปขอยกเลิกที่หน้ากลาง
 * แจ้งเตือนเป็น Web push ของหน้ากลาง (ไม่แจ้ง LINE แล้ว) · สถานะรับทราบของแต่ละรอบดูได้ในประวัติ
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

/** สถานะของแถวในหน้ากลางแพลนลากตู้ + สิ่งที่ชีตต่างจากหน้ากลาง (ยังไม่ได้ส่งเข้า) */
function StatusCell({ st, mark, waiting }: { st: RowState | undefined; mark: HubMark | undefined; waiting?: Dest[] }) {
  if (!st) return <span className="tr-muted">—</span>;
  if (st.kind === 'new' || !mark) return <span className="badge neutral">ยังไม่เข้าหน้ากลาง</span>;
  const who = <><small className="tr-sub">อัปเดต {sentWhen(st.sent.sentAt)} · {st.sent.sentBy}</small>
    {waiting?.length ? <small className="tr-sub" title="แพลนปลายทางเปลี่ยนเมื่อปลายทางกดรับทราบ">⏳ รอรับทราบ: {waiting.map((d) => DEST_SHORT[d]).join(' · ')}</small> : null}</>;
  if (mark.status === 'cancel_requested') {
    return <><span className="badge rejected">{STATUS_LABEL.cancel_requested}</span>
      <small className="tr-sub">รอปลายทางยืนยันยกเลิก (ส่งไม่ได้)</small>{who}</>;
  }
  const then = mark.status === 'waiting' ? 'ส่งแล้วแก้ในหน้ากลางทันที' : 'ส่งแล้วเป็นแก้ไขรอคอนเฟิร์ม';
  return <>
    <span className={`badge ${mark.status === 'waiting' ? 'pending' : 'approved'}`}>{STATUS_LABEL[mark.status]}{mark.pending ? ' · มีแก้ไขรอคอนเฟิร์ม' : ''}</span>
    {mark.missing ? <span className="badge neutral" title="ติ๊กลดออกจากแพลนไว้ — ขอยกเลิกที่หน้ากลาง หรือส่งแถวนี้อีกครั้งเพื่อเอาป้ายออก">ไม่อยู่ในชีตแล้ว</span> : null}
    {st.kind === 'move' ? <small className="tr-sub" title={then}>ชีตย้ายวัน {dm(st.sent.transportDate)} → {dm(st.fields.transportDate[1])}
      {changeDetail(st.fields, true) ? ` · ${changeDetail(st.fields, true)}` : ''}</small> : null}
    {st.kind === 'edit' ? <small className="tr-sub" title={then}>ชีตเปลี่ยน: {changeDetail(st.fields)}</small> : null}
    {who}</>;
}
const renumber = (rows: TrRow[]) => rows.map((r, i) => ({ ...r, line: i + 1 }));

export function TransportRequestImport({ shipmeReady, ttnReady = false, aiReady }:
  { shipmeReady: boolean; ttnReady?: boolean; aiReady: boolean }) {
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
  /** ป้ายสถานะในหน้ากลางแพลนลากตู้ของแต่ละ BL — คีย์ = BL (keyOf) */
  const [hubMarks, setHubMarks] = useState<Record<string, HubMark>>({});
  /** วันที่ TRANSPORT ที่จะตั้งให้หลายแถวทีเดียว */
  const [bulkDate, setBulkDate] = useState('');
  const confirmDialog = useRef<HTMLDialogElement>(null);
  /** สถานะเทียบกับค่าปัจจุบันในหน้ากลาง — คีย์ = BL (keyOf) แก้แถวแล้วสถานะไม่หลุด */
  const [states, setStates] = useState<Record<string, RowState>>({});
  /** BL ของวันนี้ในหน้ากลางที่ไม่อยู่ในชีตแล้ว (เฉพาะโหมดดึงจากชีต) */
  const [gone, setGone] = useState<Gone[]>([]);
  /** BL ที่จะลดออกจากแพลนตอนส่งรอบนี้ — BL ที่หายจากชีตติ๊กให้เอง */
  const [removeKeys, setRemoveKeys] = useState<Set<string>>(new Set());
  const [history, setHistory] = useState<HistoryBatch[] | null>(null);
  /** สถานะที่ปลายทางของแต่ละรอบ (batchId) + BL ที่ปลายทางยังไม่รับทราบ */
  const [rounds, setRounds] = useState<Record<string, RoundStatus>>({});
  const [waiting, setWaiting] = useState<Record<string, Dest[]>>({});
  const [checking, setChecking] = useState(false);
  /** แท็บสถานะของตาราง (ผู้ใช้กำหนด 13 ธ.ค. 69) — กดส่งยังส่งทุกแถวที่ต้องส่ง ไม่ใช่เฉพาะแท็บที่เปิด */
  const [tab, setTab] = useState<'all' | MenuTab>('all');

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
    setStates({}); setHubMarks({}); setGone([]); setRemoveKeys(new Set());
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
    // BL ในหน้ากลางที่ชีตเลื่อนไปวันอื่น = ย้ายวันให้เอง · หายจากชีต = ติ๊กลดออกจากแพลนให้เอง (ผู้ใช้ไม่ต้องติ๊กทีละรายการ ยกเลิกได้ก่อนส่ง)
    const moved = res.gone.filter((g) => g.movedTo);
    const dropped = res.gone.filter((g) => !g.movedTo);
    load([...res.rows, ...moved.map((g) => ({ ...g.movedTo!, source: g.movedTo!.source || g.sent.source }))]);
    setStates({
      ...statesByKey(res.rows, res.states),
      ...Object.fromEntries(moved.map((g) => [g.sent.blKey, { kind: 'move', sent: g.sent, fields: { transportDate: [g.sent.transportDate, g.movedTo!.transportDate] } } as RowState])),
    });
    setHubMarks(res.hub);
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
      setHubMarks((cur) => ({ ...cur, ...res.hub }));
      const shipme = res.shipme ? new Map(res.shipme.preview.map((p) => [p.line, p])) : null;
      setChecked({ merged, shipme, summary: res.shipme?.summary ?? null, shipmeError: res.shipmeError ?? '', committed: false });
      if (res.shipmeError) setMessage({ tone: 'warn', text: res.shipmeError });
      return;
    }
    // ส่งเฉพาะแถวที่ผ่านการตรวจ — แถวที่ SHIPME แจ้งผิดพลาดค้างในตารางให้แก้แล้วตรวจใหม่
    const sentRemove = new Set(plan.removeKeys);
    const res = await pushTransport(sendableRows, { remove: plan.removeKeys }).catch(() => ({ ok: false as const, detail: 'เชื่อมต่อไม่ได้' }));
    setBusy('');
    if (!res.ok) { setMessage({ tone: 'warn', text: res.detail }); return; }
    const done: PushOk = res;
    // Waiting ที่ลดออก = ลบจากหน้ากลางแล้ว แถวในตารางกลับเป็น "ยังไม่เข้าหน้ากลาง" (ไม่ติ๊กค้าง)
    // Confirmed ที่ลดออก = ติดป้าย "ไม่อยู่ในชีตแล้ว" คงติ๊กไว้ (ส่งซ้ำไม่ทำอะไร) จนกว่าจะเอาติ๊กออกเพื่อส่งกลับเข้าแพลน
    const deleted = new Set(done.removed);
    const inTable = new Set(rows.map((r) => keyOf(r.bl)));
    const drop = <T,>(cur: Record<string, T>) => Object.fromEntries(Object.entries(cur).filter(([k]) => !deleted.has(k)));
    setRemoveKeys((cur) => new Set([...cur].filter((k) => inTable.has(k) && !deleted.has(k))));
    setGone((cur) => cur.filter((g) => !sentRemove.has(g.sent.blKey)));
    setStates((cur) => ({ ...drop(cur), ...statesByKey(done.rows, done.states) }));
    setHubMarks((cur) => ({ ...drop(cur), ...done.hub }));
    setChecked((cur) => (cur ? { ...cur, committed: true } : cur));
    const s = done.intake;
    const parts = [
      s.added ? `งานใหม่ ${s.added} BL (Waiting)` : '', s.edited ? `แก้ไข ${s.edited} BL` : '', s.pending ? `แก้ไขรอคอนเฟิร์ม ${s.pending} BL` : '',
      s.missing ? `ติดป้ายไม่อยู่ในชีตแล้ว ${s.missing} BL` : '', s.removed ? `ลบออก ${s.removed} BL` : '',
    ].filter(Boolean);
    const some = (list: { bl: string }[]) => `${list.slice(0, 5).map((x) => x.bl).join(', ')}${list.length > 5 ? ' …' : ''}`;
    const warns = [
      done.blocked.length ? `ไม่รับ ${done.blocked.length} BL ที่ขอยกเลิกอยู่ (รอปลายทางยืนยันก่อน): ${some(done.blocked)}` : '',
      done.dupes.length ? `BL ซ้ำในรอบนี้ ${done.dupes.length} แถว (หน้ากลางรับแถวแรก): ${some(done.dupes)}` : '',
    ].filter(Boolean);
    const warn = warns.length ? ` · ⚠ ${warns.join(' · ')}` : '';
    setMessage({
      tone: warn ? 'warn' : 'ok',
      text: parts.length
        ? `ส่งเข้าหน้าแพลนกลางแล้ว · ${parts.join(' · ')} — ยังไม่ส่ง SHIPME / TTN จนกว่าจะกด Confirm ที่หน้ากลาง${warn}`
        : `ไม่มีอะไรเปลี่ยนจากที่อยู่ในหน้าแพลนกลาง${warn}`,
      link: done.boardUrl ? `${done.boardUrl}${s.dates.length === 1 ? `#d-${s.dates[0]}` : ''}` : undefined,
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
  // สิ่งที่จะเกิดเมื่อกดส่ง — แถวผิดพลาด / เหมือนเดิม / ที่ขอลบ / ที่ขอยกเลิกอยู่ ไม่ถูกส่ง
  const plan = useMemo(() => {
    const blocked = (k: string) => hubMarks[k]?.status === 'cancel_requested';
    const live = rows.filter((r) => !removeKeys.has(keyOf(r.bl)) && !blocked(keyOf(r.bl)) && !checked?.merged.get(r.line)?.error
      && checked?.shipme?.get(r.line)?.status !== 'error');
    const of = (kind: RowState['kind'] | 'none') => live.filter((r) => (states[keyOf(r.bl)]?.kind ?? 'none') === kind);
    // Confirmed ที่ติดป้าย "ไม่อยู่ในชีตแล้ว" แต่กลับมาอยู่ในชีต (ค่าเหมือนเดิม) — ส่งเพื่อเอาป้ายออก
    const back = of('same').filter((r) => hubMarks[keyOf(r.bl)]?.missing);
    // ที่ติดป้ายไปแล้ว / ขอยกเลิกอยู่ ไม่ต้องส่งซ้ำ
    const removing = [...removeKeys].filter((k) => !hubMarks[k]?.missing && !blocked(k));
    const blOf = (k: string) => (states[k] && 'sent' in states[k] ? (states[k] as { sent: { bl: string } }).sent.bl
      : gone.find((g) => g.sent.blKey === k)?.sent.bl ?? k);
    return { add: [...of('new'), ...of('none')], edit: of('edit'), move: of('move'), back, remove: removing.map(blOf), removeKeys: removing };
  }, [rows, states, hubMarks, removeKeys, gone, checked]);
  // แท็บของแต่ละแถว / BL ที่ไม่อยู่ในชีต + จำนวนต่อแท็บ
  const tabs = useMemo(() => {
    const row: Record<number, MenuTab> = {}, goneTab: Record<string, MenuTab> = {};
    const count: Record<MenuTab, number> = { unsent: 0, waiting: 0, complete: 0, cancel: 0 };
    let warnComplete = 0;
    for (const r of rows) {
      const k = keyOf(r.bl), t = menuTab(states[k], hubMarks[k]);
      row[r.line] = t; count[t] += 1;
      if (t === 'complete' && menuWarn(t, hubMarks[k])) warnComplete += 1;
    }
    for (const g of gone) {
      const k = g.sent.blKey, t = menuTab(undefined, hubMarks[k], { removing: removeKeys.has(k) });
      goneTab[k] = t; count[t] += 1;
      if (t === 'complete' && menuWarn(t, hubMarks[k])) warnComplete += 1;
    }
    return { row, gone: goneTab, count, warnComplete };
  }, [rows, gone, states, hubMarks, removeKeys]);
  const shownTab = (t: MenuTab) => tab === 'all' || tab === t;
  const notComplete = tabs.count.unsent + tabs.count.waiting + tabs.count.cancel;
  const rowsToSend = plan.add.length + plan.edit.length + plan.move.length + plan.back.length;
  const pushCount = rowsToSend + plan.remove.length;
  // แถวที่จะส่งต้องผ่าน "ตรวจกับ SHIPME" ก่อน · ลดออกอย่างเดียวไม่ต้องตรวจ · ส่งเข้าหน้ากลางได้แม้ยังไม่ได้ตั้งค่าการเชื่อมปลายทาง
  const canPush = !busy && pushCount > 0 && (rowsToSend === 0 || (!!checked && !checked.committed && (!!checked.shipme || !shipmeReady)));
  const destNames = ttnReady ? 'SHIPME + TTN' : 'SHIPME';
  const sendableRows = [...plan.add, ...plan.edit, ...plan.move, ...plan.back];

  return (
    <div className="tr-import">
      {shipmeReady ? null : (
        <p className="drawer-note warn">ยังไม่ได้ตั้งค่าการเชื่อม SHIPME (SHIPME_API_URL / SHIPME_SYNC_TOKEN) — ส่งเข้าหน้าแพลนกลางได้ แต่กด Confirm แล้วจะยังไม่ถึง SHIPME</p>
      )}
      {shipmeReady && !ttnReady ? (
        <p className="drawer-note warn">ยังไม่ได้ตั้งค่าการเชื่อม ERP TTN (TTN_SUPABASE_URL / TTN_SUPABASE_ANON_KEY / TTN_INBOUND_KEY) — กด Confirm ที่หน้ากลางแล้วรอบจะไปที่ SHIPME อย่างเดียว</p>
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
        {message.link ? <> · <a href={message.link} target="_blank" rel="noreferrer"><b>🗂 เปิดหน้าแพลนกลางเพื่อ Confirm</b></a></> : null}
      </p> : null}

      {/* ไม่มีแถวในชีตวันนี้แต่มี BL ในหน้ากลาง (ถูกเอาออกจากชีตหมด) ยังต้องเห็นตารางเพื่อลดออกจากแพลนได้ */}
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
          <div className="tr-tabs" role="tablist" aria-label="สถานะในหน้าแพลนกลาง">
            <button type="button" role="tab" aria-selected={tab === 'all'} className={`button tiny${tab === 'all' ? ' primary' : ''}`}
              onClick={() => setTab('all')}>ทั้งหมด {rows.length + gone.length}</button>
            {(['unsent', 'waiting', 'complete', 'cancel'] as const).filter((t) => t !== 'cancel' || tabs.count.cancel).map((t) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t}
                className={`button tiny${tab === t ? ' primary' : ''}${t !== 'complete' && tabs.count[t] ? ' tr-tab-warn' : ''}`}
                onClick={() => setTab(t)}>{t !== 'complete' && tabs.count[t] ? '⚠️ ' : ''}{MENU_TAB_LABEL[t]} {tabs.count[t]}</button>
            ))}
          </div>
          {notComplete || tabs.warnComplete ? (
            <p className="drawer-note warn tr-incomplete" role="status">
              ⚠️ <b>ยังไม่ Complete {notComplete} BL</b>
              {tabs.count.unsent ? ` · ยังไม่ส่งตารางกลาง ${tabs.count.unsent} (กด "ส่งเข้าหน้าแพลนกลาง")` : ''}
              {tabs.count.waiting ? ` · Waiting ${tabs.count.waiting} (รอ Head Officer กด Confirm ที่หน้าแพลนกลาง)` : ''}
              {tabs.count.cancel ? ` · Request Cancellation ${tabs.count.cancel} (รอปลายทางยืนยัน)` : ''}
              {tabs.warnComplete ? ` · Confirmed แต่ไม่อยู่ในชีตแล้ว ${tabs.warnComplete} (ไปกด Request Cancellation ที่หน้ากลาง ถ้าไม่ลากแล้ว)` : ''}
            </p>
          ) : rows.length && Object.keys(states).length ? <p className="drawer-note">✅ ทุก BL Complete — Confirmed ในหน้าแพลนกลางแล้ว ไม่มีอะไรค้าง</p> : null}
          {tab !== 'all' ? <p className="tr-hint">แสดงเฉพาะแท็บ {MENU_TAB_LABEL[tab]} — ปุ่ม &quot;ส่งเข้าหน้าแพลนกลาง&quot; ยังส่งทุกแถวที่ต้องส่ง</p> : null}
          <div className="tr-scroll">
            <table className="tr-preview">
              <thead>
                <tr>
                  <th className="tr-h-no">#</th>
                  <th className="tr-status">หน้าแพลนกลาง</th>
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
                {rows.filter((r) => shownTab(tabs.row[r.line] ?? 'unsent')).map((r) => {
                  const m = checked?.merged.get(r.line);
                  const s = checked?.shipme?.get(r.line);
                  const notes = [...new Set([...(readNotes[r.line] ?? []), ...(m?.warnings ?? []), ...(s?.warning ? [s.warning] : [])])];
                  const error = m?.error || s?.error || '';
                  const blKey = keyOf(r.bl);
                  const st = states[blKey];
                  const removing = removeKeys.has(blKey);
                  const t = tabs.row[r.line] ?? 'unsent';
                  const warnClass = menuWarn(t, hubMarks[blKey]) ? `tr-row-${t === 'complete' ? 'waiting' : t}` : '';
                  return (
                    <tr key={r.line} className={error ? 'tr-row-error' : removing ? 'tr-row-removing' : warnClass}>
                      <td className="tr-no">{r.line}</td>
                      <td className="tr-status"><StatusCell st={st} mark={hubMarks[blKey]} waiting={waiting[blKey]} />
                        {st && st.kind !== 'new' && hubMarks[blKey] && hubMarks[blKey].status !== 'cancel_requested' ? (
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
                {gone.filter((g) => shownTab(tabs.gone[g.sent.blKey] ?? 'unsent')).map((g) => (
                  <tr key={`gone-${g.sent.blKey}`} className={`tr-row-gone${removeKeys.has(g.sent.blKey) ? ' tr-row-removing' : ''}`}>
                    <td className="tr-no">—</td>
                    <td className="tr-status"><span className="badge neutral">{STATUS_LABEL[hubMarks[g.sent.blKey]?.status ?? 'confirmed']} · ไม่อยู่ในชีตวันนี้</span>
                      <small className="tr-sub">อัปเดต {sentWhen(g.sent.sentAt)} · {g.sent.sentBy}</small></td>
                    <td colSpan={15}>
                      <span className="tr-mono">{g.sent.bl}</span> · {SRC_SHORT[g.sent.source] ?? g.sent.source} · {g.sent.containers.length || g.sent.quantity} ตู้ · {g.sent.customer}
                      {' — '}<label className="tr-remove"><input type="checkbox" checked={removeKeys.has(g.sent.blKey)} disabled={!!busy}
                        onChange={() => toggleRemove(g.sent.blKey)} /> ลดออกจากแพลน (ติ๊กให้แล้วเพราะไม่อยู่ในชีต — เอาออกถ้ายังต้องลาก) ·{' '}
                        {hubMarks[g.sent.blKey]?.status === 'waiting' ? 'ยัง Waiting = ลบออกจากหน้ากลางเลย' : 'Confirmed แล้ว = ติดป้ายไว้ ไปกด Request Cancellation ที่หน้ากลาง'}</label>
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
              {busy === 'push' ? 'กำลังส่ง…' : `ส่งเข้าหน้าแพลนกลาง${pushCount ? ` (${pushCount} BL)` : ''}`}
            </button>
            {checked?.summary && !checked.committed ? (
              <span className="tr-summary">SHIPME: ใหม่ {checked.summary.new} · อัปเดต {checked.summary.update}
                {checked.summary.error ? ` · ผิดพลาด ${checked.summary.error}` : ''}
                {checked.summary.noShipping ? ` · ยังไม่มีชิปปิ้งประจำท่า ${checked.summary.noShipping}` : ''}</span>
            ) : !checked && rowsToSend ? <span className="tr-summary">แก้ตารางแล้วต้องกดตรวจใหม่ก่อนส่ง</span>
              : !pushCount && Object.keys(states).length ? <span className="tr-summary">ทุกแถวอยู่ในหน้าแพลนกลางแล้ว ไม่มีอะไรเปลี่ยน</span> : null}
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
        {history === null ? <p className="tr-muted">กำลังโหลด…</p> : !history.length ? <p className="tr-muted">ยังไม่มีประวัติ</p> : (
          <div className="tr-history-list">
            {history.map((b) => {
              const n = (a: Change['action']) => b.changes.filter((c) => c.action === a).length;
              return (
                <details key={b.batchId}>
                  <summary>
                    <b>{sentWhen(b.at)}</b> · {b.by} · {(['add', 'edit', 'move', 'remove'] as const).filter((a) => n(a)).map((a) => `${ACTION_ICON[a]} ${n(a)}`).join(' · ')}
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
        <p className="confirm-text">ส่งแพลนลากตู้ {pushCount} BL เข้าหน้าแพลนกลางใช่ไหม</p>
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
          {plan.back.length ? <li>↩️ กลับมาอยู่ในชีต {plan.back.length}: {plan.back.slice(0, 10).map((r) => r.bl).join(', ')}</li> : null}
          {plan.remove.length ? <li>{ACTION_ICON.remove} {plan.remove.length}: {plan.remove.slice(0, 10).join(', ')}</li> : null}
        </ul>
        <p className="confirm-detail">ไฟล์งาน {bySource(sendableRows) || '-'} · BL ใหม่เข้าเป็น <b>Waiting</b> · BL ที่ Confirmed แล้วเป็น <b>แก้ไขรอคอนเฟิร์ม</b> —
          ยังไม่ส่ง {destNames} จนกว่าจะกด Confirm ที่หน้าแพลนกลาง · BL ที่ลดออก: ยัง Waiting ลบเลย / Confirmed แล้วติดป้ายไว้ให้ไปกด Request Cancellation ที่หน้ากลาง ·
          แจ้งเตือนเป็น Web push ของหน้ากลาง · แถวที่ผิดพลาดไม่ถูกส่ง</p>
        <div className="dialog-actions">
          <button type="button" className="button" onClick={() => confirmDialog.current?.close()}>ยกเลิก</button>
          <button type="button" className="button primary" onClick={() => void run(true)}>ส่งเข้าหน้าแพลนกลาง</button>
        </div>
      </dialog>
    </div>
  );
}
