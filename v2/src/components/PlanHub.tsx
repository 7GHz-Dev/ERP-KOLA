'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { hubCancel, hubCarry, hubConfirm, hubDelete, hubUndoCarry } from '@/lib/actions/plan-hub';
import { CARRY_REASONS, defaultCarryDate, MAX_REASON, minCarryDate } from '@/lib/transport-request/carry';
import { STATUS_LABEL } from '@/lib/transport-request/hub';
import { hashDay, hubActionKeys, hubDayTabs, hubMatch, outMatch, statusText, type HubDay, type HubFilter, type HubItem } from '@/lib/transport-request/hub-board';
import { HUB_HEADERS, hubAppendHtml, hubAppendRows, hubAppendTsv, hubCells, perBoxKg, type HubView } from '@/lib/transport-request/hub-copy';

/**
 * หน้ากลางแพลนลากตู้ KOLA — ERP KOLA / ERP SHIPME / ERP TTN ดูร่วมกัน (ผู้ใช้กำหนด 8 ธ.ค. 69)
 *   แสดงทีละวัน: ปุ่ม วันนี้ / พรุ่งนี้ / 2 วันหน้า + เลือกวันอื่นจากปฏิทิน (ผู้ใช้กำหนด 14 ธ.ค. 69) (เปิดหน้า = พรุ่งนี้เสมอ · ลิงก์ #d-YYYY-MM-DD จากการแจ้งเตือน / เมนูส่ง เปิดที่วันนั้น) — ผู้ใช้กำหนด 8 ธ.ค. 69
 *   ดูได้ 2 แบบ: รายชุด BL (หุบ / ขยายตามจำนวนตู้ แบบแพลนงานของ SHIPME) · รายตู้ (น้ำหนักรวมเฉลี่ยตามจำนวนตู้)
 *   หัวตารางของวัน: 📋 คัดลอก (ต่อท้ายชีต) = 6 คอลัมน์ของชีต SHIPME ตู้ละแถว (ปุ่มเดียวกับหน้า /tr/<ชุดที่ส่ง>) — ปุ่มคัดลอกตาราง 16 คอลัมน์เอาออกแล้ว (ผู้ใช้กำหนด 13 ธ.ค. 69)
 *   DO ยังไม่อนุมัติเรียบร้อย / E-OFFICE ยังไม่มีไฟล์ที่อัปให้ SHIPME = ช่องเน้นสีเหลืองเข้ม (ยกเว้นแถวขอยกเลิก) · ชิปปิ้ง (จากแพลนงาน SHIPME) = คอลัมน์ท้ายตาราง — ผู้ใช้กำหนด 17 ธ.ค. 69
 *   สีแถว: Waiting = เหลือง · Request Cancellation = แดง · Confirmed = ขาว (เลิกไฮไลต์แถวที่ส่งล่าสุด — ผู้ใช้กำหนด 13 ธ.ค. 69)
 *   สถานะ: Waiting (ให้เตรียมล่วงหน้า ยังไม่ส่งปลายทาง) · Confirmed (ส่งแพลนไป SHIPME + TTN แล้ว) · Request Cancellation (ขอให้ทั้งสองระบบยกเลิก)
 *   ตู้ตกค้าง (ผู้ใช้กำหนด 23 ธ.ค. 69): ลากไม่ทันวันแพลน → ปุ่ม "ตกค้าง" ย้ายทั้ง BL ไปวันใหม่พร้อมเหตุผล · วันใหม่ = แถวส้มบนสุด (กดยกเลิกตกค้างได้ที่แถว)
 *     วันเดิม = แถวเทาท้ายตาราง ไม่นับยอด ไม่คัดลอก
 *   ปุ่ม Confirm / ลบ / ขอยกเลิก / ตกค้าง มีเฉพาะ Head Officer ของ KOLA ที่ล็อกอิน (canAct) — คนอื่นดูและคัดลอกอย่างเดียว
 * ค่าในตารางแก้ที่นี่ไม่ได้: มาจากชีต Transport Request / งาน KOLA ผ่านเมนูส่ง (การแก้ไขของ BL ที่ Confirmed แล้วขึ้นเป็น "แก้ไขรอคอนเฟิร์ม")
 */
const WD = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const dayLabel = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${WD[d.getUTCDay()]} ${d.getUTCDate()}/${d.getUTCMonth() + 1}/${d.getUTCFullYear()}`;
};
const hm = (iso: string) => {
  if (!iso) return '';
  const t = new Date(new Date(iso).getTime() + 7 * 3600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${t.getUTCDate()}/${t.getUTCMonth() + 1} ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}`;
};
const dmy = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
const dm = (iso: string) => (iso ? `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}` : '');
const kg = (n: number | null) => (n == null ? '' : n.toLocaleString('en-US'));
const FILTERS: [HubFilter, string][] = [['all', 'ทั้งหมด'], ['waiting', STATUS_LABEL.waiting], ['confirmed', STATUS_LABEL.confirmed], ['cancel_requested', STATUS_LABEL.cancel_requested], ['carry', 'ตกค้าง']];
const VIEW_KEY = 'plan-hub-view';
/** หัวคอลัมน์ที่มีสไตล์เฉพาะ: BL NO. ตรึงซ้าย · หัวยาว (น้ำหนัก / PORT OF DISCHARGE) ตัดบรรทัดได้ · สถานะ + ชิปปิ้ง ตรึงขวาบนจอกว้าง */
const HEAD_CLASS: Record<number, string> = { 4: 'hub-bl', 8: 'hub-wrap', 11: 'hub-wrap', 15: 'hub-status', 16: 'hub-shipping' };
type Kind = 'confirm' | 'delete' | 'cancel' | 'carry' | 'undo';
const OTHER = 'อื่น ๆ';

function Status({ i, onUndo, busy }: { i: HubItem; /** มีเฉพาะผู้ที่กดได้ */ onUndo?: () => void; busy: boolean }) {
  return (
    <td className="hub-status" title={statusText(i)}>
      <span className={`hub-badge ${i.status}`}>{STATUS_LABEL[i.status]}</span>
      {i.carry ? <span className="hub-carry">🟠 {i.carry.text}</span> : null}
      {i.carry?.canUndo && onUndo ? <button type="button" className="hub-undo" disabled={busy} onClick={onUndo}>ยกเลิกตกค้าง</button> : null}
      {i.carryWarn ? <small className="hub-pend">⚠ {i.carryWarn}</small> : null}
      {i.status === 'waiting' ? <small>รอ KOLA คอนเฟิร์ม — ยังไม่ส่ง SHIPME / TTN</small> : null}
      {i.dests.map((d) => <small key={d}>{d}</small>)}
      {i.pending.length ? <small className="hub-pend">✏️ แก้ไขรอคอนเฟิร์ม: {i.pending.join(', ')}</small> : null}
      {i.missing ? <small className="hub-pend">ไม่อยู่ในชีตแล้ว — ถ้าไม่ลากแล้วให้ขอยกเลิก</small> : null}
      {i.status === 'cancel_requested' ? <small>รอปลายทางยืนยันยกเลิก{i.cancelReason ? ` · เหตุผล: ${i.cancelReason}` : ''}</small> : null}
    </td>
  );
}

/** ปฏิทินเลือกย้อนหลังได้ไม่เกินเท่านี้ (เท่ากับ ?back สูงสุดของหน้า) */
const MAX_BACK = 31;
const shiftDay = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

export function PlanHub({ boardKey, days, today, from, canAct }: {
  /** from = วันแรกที่โหลดมา (วันนี้ − ?back) — เลือกวันก่อนหน้านั้นจากปฏิทินต้องโหลดหน้าใหม่ */
  boardKey: string; days: HubDay[]; today: string; from: string; canAct: boolean;
}) {
  const router = useRouter();
  const [, startRefresh] = useTransition();
  const [view, setView] = useState<HubView>('bl');
  const [filter, setFilter] = useState<HubFilter>('all');
  const [q, setQ] = useState('');
  /** BL ที่ขยายดูเลขตู้ (รายชุด BL) */
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<'' | Kind>('');
  const [result, setResult] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);
  const [copied, setCopied] = useState<{ date: string; text: string } | null>(null);
  /** คัดลอกอัตโนมัติไม่ได้ (เช่นเปิดในแอป LINE) — แสดงข้อความ "ต่อท้ายชีต" ให้คัดลอกเอง */
  const [manual, setManual] = useState('');
  const tabs = useMemo(() => hubDayTabs(days, today), [days, today]);
  /** วันที่กำลังแสดง — เปิดหน้า = พรุ่งนี้เสมอ */
  const [day, setDay] = useState(tabs.first);
  const [reason, setReason] = useState('');
  const cancelDialog = useRef<HTMLDialogElement>(null);
  /** หน้าต่างตกค้าง: วันลากใหม่ + เหตุผล (เลือก หรือพิมพ์เองเมื่อเลือก อื่น ๆ) */
  const [carryTo, setCarryTo] = useState('');
  const [carryWhy, setCarryWhy] = useState('');
  const [carryOther, setCarryOther] = useState('');
  const carryDialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    try { const v = window.localStorage.getItem(VIEW_KEY); if (v === 'bl' || v === 'box') setView(v); } catch { /* โหมดส่วนตัว */ }
  }, []);
  function chooseView(v: HubView) {
    setView(v);
    try { window.localStorage.setItem(VIEW_KEY, v); } catch { /* จำไม่ได้ก็ไม่เป็นไร */ }
  }

  function chooseDay(date: string) {
    setDay(date); setPicked(new Set()); setCopied(null); setManual('');
  }
  /** เลือกจากปฏิทิน — วันก่อน from = โหลดย้อนหลังเพิ่ม (?back=N) แล้วเปิดที่วันนั้น (#d-) */
  function pickDate(v: string) {
    if (!hashDay(`#d-${v}`)) return;
    if (v >= from) { chooseDay(v); return; }
    const back = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${v}T00:00:00Z`)) / 86400_000);
    if (back <= MAX_BACK) window.location.assign(`?back=${back}#d-${v}`);
  }
  // ลิงก์ #d-YYYY-MM-DD (การแจ้งเตือน / เมนูส่ง) → เปิดที่วันนั้น แล้วเอา # ออก (รีโหลดครั้งถัดไปกลับไปเปิดที่พรุ่งนี้)
  useEffect(() => {
    const fromHash = () => {
      const d = hashDay(window.location.hash);
      if (!d) return;
      setDay(d); setPicked(new Set()); setCopied(null); setManual('');
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    return () => window.removeEventListener('hashchange', fromHash);
  }, []);

  const all = useMemo(() => days.flatMap((d) => d.items), [days]);
  const cur = useMemo(() => days.find((d) => d.date === day), [days, day]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map(([f]) => [f, (cur?.items ?? []).filter((i) => hubMatch(i, f, '')).length])) as Record<HubFilter, number>, [cur]);
  // แถวที่ติ๊กไว้แต่ไม่อยู่แล้ว (ถูกลบ / ยกเลิกครบ หลังโหลดใหม่) ไม่นับ
  const chosen = useMemo(() => all.filter((i) => picked.has(i.blKey)), [all, picked]);
  const can = useMemo(() => hubActionKeys(chosen, today), [chosen, today]);
  const late = useMemo(() => chosen.filter((i) => can.carry.includes(i.blKey)), [chosen, can]);
  const lateFrom = late.reduce((d, i) => (i.date > d ? i.date : d), '');
  const carryReason = (carryWhy === OTHER ? carryOther : carryWhy).trim();
  function openCarry() {
    if (!late.length) return;
    // ชีตขอเลื่อนไว้วันเดียวกันทุก BL แล้ว = ตั้งต้นที่วันนั้น
    const asked = [...new Set(late.map((i) => i.moveTo))];
    setCarryTo(defaultCarryDate(lateFrom, today, asked.length === 1 ? asked[0] : ''));
    setCarryWhy(''); setCarryOther('');
    carryDialog.current?.showModal();
  }

  // โหลดใหม่เองทุก 60 วินาที — เฉพาะตอนเปิดหน้าอยู่ และไม่มีแถวที่ติ๊กค้าง (กันรายการขยับตอนกำลังเลือก)
  const idle = useRef(true);
  idle.current = chosen.length === 0 && !busy;
  useEffect(() => {
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible' && idle.current) router.refresh();
    }, 60_000);
    return () => window.clearInterval(t);
  }, [router]);

  const toggle = (set: Set<string>, keys: string[], on: boolean) => {
    const next = new Set(set);
    for (const k of keys) { if (on) next.add(k); else next.delete(k); }
    return next;
  };

  async function act(kind: Kind, one?: HubItem) {
    const keys = one ? [one.blKey] : kind === 'confirm' ? can.confirm : kind === 'delete' ? can.remove : kind === 'carry' ? can.carry : can.cancel;
    if (!keys.length || busy) return;
    if (kind === 'confirm' && !window.confirm(`Confirm ${keys.length} BL — ส่งแพลนไปรอที่ ERP SHIPME และ ERP TTN ใช่ไหม`)) return;
    if (kind === 'delete' && !window.confirm(`ลบ ${keys.length} BL ที่ยัง Waiting ออกจากแพลนใช่ไหม\n(ยังไม่เคยส่ง SHIPME / TTN — ลบได้เลย)`)) return;
    if (kind === 'undo' && !window.confirm(`ยกเลิกตกค้าง ${one?.bl ?? ''} — ย้ายกลับไปวันเดิม แล้วส่งไป SHIPME / TTN ใช่ไหม`)) return;
    cancelDialog.current?.close(); carryDialog.current?.close();
    setBusy(kind); setResult(null);
    const call = kind === 'confirm' ? hubConfirm(boardKey, keys) : kind === 'delete' ? hubDelete(boardKey, keys)
      : kind === 'carry' ? hubCarry(boardKey, keys, carryTo, carryReason) : kind === 'undo' ? hubUndoCarry(boardKey, keys) : hubCancel(boardKey, keys, reason);
    const res = await call.catch(() => ({ ok: false as const, detail: 'เชื่อมต่อไม่ได้ — ลองใหม่อีกครั้ง' }));
    setBusy('');
    if (!res.ok) {
      setResult({ tone: 'warn', text: res.detail });
    } else {
      const verb = kind === 'confirm' ? '✓ Confirm แล้ว' : kind === 'delete' ? '🗑 ลบแล้ว'
        : kind === 'carry' ? `🟠 ตกค้าง — ย้ายไปลาก ${dm(carryTo)} แล้ว` : kind === 'undo' ? '↩️ ยกเลิกตกค้างแล้ว' : '⚠️ ส่งคำขอยกเลิกแล้ว';
      const tail = kind === 'confirm' || kind === 'carry' || kind === 'undo' ? ' — แพลนไปรอที่ SHIPME / TTN จนปลายทางกดรับทราบ' : kind === 'cancel' ? ' — BL จะหายจากรายการเมื่อ SHIPME และ TTN ยืนยันครบ' : '';
      const skipped = res.skipped.length
        ? ` · ข้าม ${res.skipped.length} BL: ${res.skipped.slice(0, 5).map((s) => `${s.bl} (${s.reason})`).join(' · ')}${res.skipped.length > 5 ? ' …' : ''}` : '';
      const notes = res.notes.length ? ` · ⚠ ${res.notes.join(' · ')}` : '';
      setResult({ tone: skipped || notes || !res.done ? 'warn' : 'ok', text: `${res.done ? `${verb} ${res.done} BL${tail}` : 'ไม่มี BL ที่ทำรายการได้'}${skipped}${notes}` });
      setPicked(new Set()); setReason('');
    }
    startRefresh(() => router.refresh());
  }

  /** 6 คอลัมน์ของชีต SHIPME ตู้ละแถว ไม่มีหัวตาราง — วางต่อท้ายชีตได้เลย */
  async function copyAppend(date: string, items: HubItem[]) {
    const text = hubAppendTsv(items);
    const n = hubAppendRows(items).length;
    const skipped = items.filter((i) => i.status === 'cancel_requested').length;
    const tail = skipped ? ` · ไม่รวมที่ขอยกเลิกอยู่ ${skipped} BL` : '';
    setManual('');
    if (!n) { setCopied({ date, text: `ไม่มีแถวให้คัดลอก${tail}` }); return; }
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({
          'text/plain': new Blob([text], { type: 'text/plain' }),
          'text/html': new Blob([hubAppendHtml(items)], { type: 'text/html' }),
        })]);
      } else await navigator.clipboard.writeText(text);
      setCopied({ date, text: `คัดลอก ${n} แถว (ต่อท้ายชีต: Customer Name · BL · เลขตู้ · น้ำหนักตามเอกสารเฉลี่ยต่อตู้ · น้ำหนักจริง · เลขท่าเรือ) แล้ว — ไปวางต่อท้ายชีตได้เลย${tail}` });
    } catch {
      setManual(text);
      setCopied({ date, text: `คัดลอกอัตโนมัติไม่ได้ — เลือกข้อความในกล่องด้านล่างแล้วคัดลอกเอง (${n} แถว)${tail}` });
    }
  }

  const filtering = filter !== 'all' || q.trim() !== '';
  const items = (cur?.items ?? []).filter((i) => hubMatch(i, filter, q));
  const outs = (cur?.carriedOut ?? []).filter((o) => outMatch(o, filter, q));
  // ค้นหาแล้วเจอในวันอื่น — บอกให้กดไปดูได้ (หน้านี้แสดงทีละวัน)
  const elsewhere = q.trim() ? days.filter((d) => d.date !== day).map((d) => ({ date: d.date, n: d.items.filter((i) => hubMatch(i, 'all', q)).length })).filter((x) => x.n) : [];
  const dayName = tabs.main.find((t) => t.date === day)?.label ?? '';

  return (
    <>
      <div className="hub-days" role="group" aria-label="เลือกวันลากตู้">
        {tabs.main.map((t) => (
          <button key={t.date} type="button" className="hub-day" aria-pressed={day === t.date} onClick={() => chooseDay(t.date)}>
            <b>{t.label}</b> {dm(t.date)}<small>{t.bls} BL · {t.boxes} ตู้{t.carried ? ` · 🟠 ค้างมา ${t.carried}` : ''}</small>
          </button>
        ))}
        <label className="hub-day-more">📅 เลือกวัน
          <input type="date" value={day} min={shiftDay(today, -MAX_BACK)} aria-label="เลือกวันจากปฏิทิน"
            onChange={(e) => pickDate(e.target.value)} />
        </label>
      </div>
      <div className="hub-tools">
        <div className="hub-seg" role="group" aria-label="รูปแบบการแสดง">
          <button type="button" aria-pressed={view === 'bl'} onClick={() => chooseView('bl')}>รายชุด BL</button>
          <button type="button" aria-pressed={view === 'box'} onClick={() => chooseView('box')}>รายตู้</button>
        </div>
        {FILTERS.map(([f, label]) => (
          <button key={f} type="button" className="hub-chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>{label} {counts[f]}</button>
        ))}
        <input className="hub-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหา BL / เลขตู้ / ชิปเปอร์ / PIC" aria-label="ค้นหา" />
      </div>

      {canAct ? (
        <div className="hub-actions">
          <b>เลือก {chosen.length} BL</b>
          <button type="button" className="trc-btn primary" disabled={!can.confirm.length || !!busy} onClick={() => void act('confirm')}
            title="Waiting → Confirmed · BL ที่มีแก้ไขรอคอนเฟิร์ม → ส่งการแก้ไข — แพลนไปรอที่ SHIPME + TTN">
            {busy === 'confirm' ? 'กำลังส่ง…' : `✓ Confirm ที่เลือก${can.confirm.length ? ` (${can.confirm.length})` : ''}`}
          </button>
          <button type="button" className="trc-btn" disabled={!can.remove.length || !!busy} onClick={() => void act('delete')} title="ลบได้เฉพาะ BL ที่ยัง Waiting">
            {busy === 'delete' ? 'กำลังลบ…' : `🗑 ลบที่เลือก${can.remove.length ? ` (${can.remove.length})` : ''}`}
          </button>
          <button type="button" className="trc-btn carry" disabled={!can.carry.length || !!busy} onClick={openCarry}
            title="ลากไม่ทันวันแพลน — ย้ายทั้ง BL ไปลากวันใหม่ (เฉพาะ Confirmed ที่ถึงวันลากแล้ว)">
            {busy === 'carry' ? 'กำลังส่ง…' : `🟠 ตกค้าง${can.carry.length ? ` (${can.carry.length})` : ''}`}
          </button>
          <button type="button" className="trc-btn danger" disabled={!can.cancel.length || !!busy} onClick={() => cancelDialog.current?.showModal()}
            title="ขอให้ SHIPME และ TTN ยกเลิก BL ที่ Confirmed ไปแล้ว">
            {busy === 'cancel' ? 'กำลังส่ง…' : `ขอยกเลิกที่เลือก${can.cancel.length ? ` (${can.cancel.length})` : ''}`}
          </button>
          {chosen.length ? <button type="button" className="trc-btn" disabled={!!busy} onClick={() => setPicked(new Set())}>ล้างที่เลือก</button> : null}
        </div>
      ) : null}
      {result ? <p className={`hub-result${result.tone === 'warn' ? ' warn' : ''}`} role="status">{result.text}</p> : null}

      {elsewhere.length ? (
        <p className="trc-note">พบคำค้นในวันอื่น:{' '}
          {elsewhere.map((x) => <button key={x.date} type="button" className="hub-chip" onClick={() => chooseDay(x.date)}>{dayLabel(x.date)} · {x.n} BL</button>)}
        </p>
      ) : null}

      {[cur ?? { date: day, items: [], bls: 0, boxes: 0, counts: { waiting: 0, confirmed: 0, cancel_requested: 0 }, lastAt: '', lastBy: '', notes: [], carriedIn: { bls: 0, boxes: 0 }, carriedOut: [] }].map((d) => {
        const keys = items.map((i) => i.blKey);
        const allPicked = keys.length > 0 && keys.every((k) => picked.has(k));
        const withBoxes = items.filter((i) => i.containers.length).map((i) => i.blKey);
        return (
          <section key={d.date} id={`d-${d.date}`} className="trc-day">
            <h2>
              📅 {dayLabel(d.date)}{dayName ? ` (${dayName})` : ''}{' '}
              <span>{d.bls} BL · {d.boxes} ตู้ · Waiting {d.counts.waiting} · Confirmed {d.counts.confirmed}
                {d.counts.cancel_requested ? ` · ขอยกเลิก ${d.counts.cancel_requested}` : ''}
                {d.carriedIn.bls ? ` · 🟠 ตกค้างมา ${d.carriedIn.bls} BL (${d.carriedIn.boxes} ตู้)` : ''}
                {d.carriedOut.length ? ` · ตกค้างไปวันอื่น ${d.carriedOut.length} BL (${d.carriedOut.reduce((n, o) => n + o.boxes, 0)} ตู้)` : ''}
                {d.lastAt ? ` · อัปเดตล่าสุด ${hm(d.lastAt)}${d.lastBy ? ` โดย ${d.lastBy}` : ''}` : ''}</span>
            </h2>
            {!filtering ? d.notes.map((n) => <p key={n} className="hub-note">↪ {n}</p>) : null}
            {items.length || outs.length ? (
              <div className="trc-block">
                <div className="trc-bar">
                  <h2>{view === 'bl' ? 'รายชุด BL' : 'รายตู้'} <span>{hubCells(items, view).length} แถว{filtering ? ' (ตามตัวกรอง)' : ''}</span></h2>
                  {view === 'bl' && withBoxes.length ? <>
                    <button type="button" className="trc-btn" onClick={() => setOpen((cur) => toggle(cur, withBoxes, true))}>ขยายทั้งหมด</button>
                    <button type="button" className="trc-btn" onClick={() => setOpen((cur) => toggle(cur, withBoxes, false))}>หุบทั้งหมด</button>
                  </> : null}
                  <button type="button" className="trc-btn primary" onClick={() => void copyAppend(d.date, items)}
                    title="6 คอลัมน์ของชีต SHIPME ตู้ละแถว ไม่มีหัวตาราง: Customer Name · BL · เลขตู้ · น้ำหนักตามเอกสาร (เฉลี่ยตามจำนวนตู้ในชุด) · น้ำหนักจริง · เลขท่าเรือ">📋 คัดลอก (ต่อท้ายชีต)</button>
                </div>
                {copied?.date === d.date ? <p className="trc-done" role="status">{copied.text}</p> : null}
                {manual && copied?.date === d.date ? <textarea className="hub-manual" readOnly rows={6} value={manual} onFocus={(e) => e.currentTarget.select()} aria-label="ข้อความสำหรับวางต่อท้ายชีต" /> : null}
                <div className="trc-scroll">
                  <table id={`t-${d.date}`} className="trc-table hub-table">
                    <thead>
                      <tr>
                        {canAct ? <th className="hub-pick"><input type="checkbox" checked={allPicked} aria-label={`เลือกทั้งวัน ${dayLabel(d.date)}`}
                          onChange={(e) => setPicked((cur) => toggle(cur, keys, e.target.checked))} /></th> : null}
                        {HUB_HEADERS.map((h, n) => <th key={h} className={HEAD_CLASS[n]}>{h}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {items.flatMap((i) => {
                        const ch = (name: string, more = '') => [more, i.changed.includes(name) ? 'chg' : ''].filter(Boolean).join(' ') || undefined;
                        const rowClass = i.status === 'waiting' ? 'waiting' : i.status === 'cancel_requested' ? 'cancel' : i.carry ? 'carried' : undefined;
                        const notReady = (ready: boolean) => (ready || i.status === 'cancel_requested' ? undefined : 'hub-notready');
                        const pick = (first: boolean) => (canAct ? (
                          <td className="hub-pick">{first ? <input type="checkbox" checked={picked.has(i.blKey)} aria-label={`เลือก ${i.bl}`}
                            onChange={(e) => setPicked((cur) => toggle(cur, [i.blKey], e.target.checked))} /> : null}</td>
                        ) : null);
                        const cells = (box: React.ReactNode, weight: number | null, first: boolean) => <>
                          {pick(first)}
                          <td className={ch('kind')}>{i.kind}</td>
                          <td className={ch('pic')}>{i.pic}</td>
                          <td className={ch('eta')}>{dmy(i.eta)}</td>
                          <td className={ch('shipper', 'hub-left')}>{i.shipper}</td>
                          <td className={ch('bl', 'hub-bl hub-mono')}>{i.bl}</td>
                          <td>{i.product}</td>
                          <td className={ch('quantity')}>{i.quantity}</td>
                          <td className={ch('containers')}>{box}</td>
                          <td className={ch('weightKg', 'num')}>{kg(weight)}</td>
                          <td className={ch('shipline')}>{i.shipline}</td>
                          <td className={ch('port')}>{i.port}</td>
                          <td>{i.pod}</td>
                          <td className={ch('destination')}>{i.destination}{i.moveTo ? <small className="hub-move">→ ขอเลื่อนไป {dm(i.moveTo)}</small> : null}</td>
                          <td className={notReady(i.doReady)} title={i.doReady ? undefined : 'DO ยังไม่อนุมัติเรียบร้อย'}>{i.doText}</td>
                          <td className={notReady(i.eofficeReady)} title={i.eofficeReady ? undefined : 'ยังไม่มีไฟล์ E-Office ที่อัปให้ SHIPME'}>{i.eofficeText}</td>
                          <Status i={i} busy={!!busy} onUndo={canAct ? () => void act('undo', i) : undefined} />
                          <td className="hub-shipping">{i.shipping}</td>
                        </>;
                        if (view === 'box') {
                          const per = perBoxKg(i.weightKg, i.containers.length);
                          return (i.containers.length ? i.containers : ['']).map((box, n) => (
                            <tr key={`${i.blKey}-${box || n}`} className={[rowClass, n === 0 ? 'hub-first' : ''].filter(Boolean).join(' ') || undefined}>
                              {cells(box ? <span className="hub-mono">{box}</span> : '–', box ? per : i.weightKg, n === 0)}
                            </tr>
                          ));
                        }
                        const isOpen = open.has(i.blKey);
                        const per = perBoxKg(i.weightKg, i.containers.length);
                        return [
                          <tr key={i.blKey} className={rowClass}>
                            {cells(i.containers.length ? (
                              <button type="button" className="hub-toggle" aria-expanded={isOpen}
                                onClick={() => setOpen((cur) => toggle(cur, [i.blKey], !isOpen))}>{isOpen ? '▾' : '▸'} {i.containers.length} ตู้</button>
                            ) : '–', i.weightKg, true)}
                          </tr>,
                          ...(isOpen ? i.containers.map((box) => (
                            <tr key={`${i.blKey}-${box}`} className="hub-sub">
                              {canAct ? <td /> : null}
                              <td colSpan={7} />
                              <td className="hub-mono">{box}</td>
                              <td className="num">{kg(per)}</td>
                              <td colSpan={8} />
                            </tr>
                          )) : []),
                        ];
                      })}
                      {outs.map((o) => (
                        <tr key={o.id} className="hub-out">
                          {canAct ? <td className="hub-pick" /> : null}
                          <td>{o.kind}</td>
                          <td>{o.pic}</td>
                          <td>{dmy(o.eta)}</td>
                          <td className="hub-left">{o.shipper}</td>
                          <td className="hub-bl hub-mono">{o.bl}</td>
                          <td />
                          <td>{o.boxes}</td>
                          <td title={o.containers.join(', ')}>{o.containers.length ? `${o.containers.length} ตู้` : '–'}</td>
                          <td className="num">{kg(o.weightKg)}</td>
                          <td>{o.shipline}</td>
                          <td>{o.port}</td>
                          <td />
                          <td>{o.destination}</td>
                          <td /><td />
                          <td className="hub-status">{o.text}<small>ไม่นับในยอดของวันนี้</small></td>
                          <td className="hub-shipping" />
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : <p className="trc-sub">{filtering && (d.items.length || d.carriedOut.length) ? 'ไม่พบรายการตามตัวกรอง / คำค้นในวันนี้' : 'ยังไม่มีแพลนของวันนี้'}</p>}
          </section>
        );
      })}

      <dialog ref={carryDialog} className="hub-dialog" aria-labelledby="carry-title">
        <b id="carry-title">🟠 ตกค้าง {late.length} BL · {late.reduce((n, i) => n + i.quantity, 0)} ตู้</b>
        <p className="trc-note">ลากไม่ทันวันแพลน — ย้ายทั้ง BL ไปลากวันใหม่ แล้วส่งไปรอรับทราบที่ ERP SHIPME และ ERP TTN{late.some((i) => i.pending.length) ? ' (การแก้ไขที่รอคอนเฟิร์มไปพร้อมกัน)' : ''}</p>
        <p className="trc-note">{late.slice(0, 8).map((i) => `${i.bl} (${dm(i.date)})`).join(' · ')}{late.length > 8 ? ' …' : ''}</p>
        <label>ลากใหม่วันที่
          <input type="date" value={carryTo} min={lateFrom ? minCarryDate(lateFrom, today) : today} onChange={(e) => setCarryTo(e.target.value)} />
          {carryTo ? <small>{dayLabel(carryTo)}</small> : null}
        </label>
        <fieldset className="hub-why">
          <legend>เหตุผล</legend>
          {[...CARRY_REASONS, OTHER].map((r) => (
            <label key={r}><input type="radio" name="carry-why" checked={carryWhy === r} onChange={() => setCarryWhy(r)} /> {r}</label>
          ))}
        </fieldset>
        {carryWhy === OTHER ? <input className="hub-why-text" value={carryOther} maxLength={MAX_REASON} onChange={(e) => setCarryOther(e.target.value)} placeholder="พิมพ์เหตุผล" aria-label="เหตุผลอื่น ๆ" /> : null}
        <div className="row">
          <button type="button" className="trc-btn" onClick={() => carryDialog.current?.close()}>ปิด</button>
          <button type="button" className="trc-btn carry" disabled={!late.length || !carryTo || !carryReason || !!busy} onClick={() => void act('carry')}>ย้ายไปลากวันใหม่</button>
        </div>
      </dialog>

      <dialog ref={cancelDialog} className="hub-dialog">
        <b>ขอยกเลิก {can.cancel.length} BL ที่ Confirmed แล้ว</b>
        <p className="trc-note">
          ส่งคำขอไปที่ ERP SHIPME และ ERP TTN ให้ยกเลิกชุดงานนี้ — <b>ถอนคำขอไม่ได้</b> · BL จะหายจากรายการเมื่อทั้งสองระบบกดยืนยัน
          แล้วจึงส่งแพลนของ BL นี้เข้ามาใหม่ได้
        </p>
        <p className="trc-note">{chosen.filter((i) => can.cancel.includes(i.blKey)).slice(0, 8).map((i) => i.bl).join(' · ')}{can.cancel.length > 8 ? ' …' : ''}</p>
        <label>เหตุผล (ไม่บังคับ)
          <textarea rows={2} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="เช่น ลูกค้าเลื่อน / ตู้ยังไม่ปล่อย" />
        </label>
        <div className="row">
          <button type="button" className="trc-btn" onClick={() => cancelDialog.current?.close()}>ไม่ขอยกเลิก</button>
          <button type="button" className="trc-btn danger" disabled={!can.cancel.length || !!busy} onClick={() => void act('cancel')}>ส่งคำขอยกเลิก</button>
        </div>
      </dialog>
    </>
  );
}
