'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { hubCancel, hubConfirm, hubDelete } from '@/lib/actions/plan-hub';
import { STATUS_LABEL } from '@/lib/transport-request/hub';
import { hubActionKeys, hubMatch, statusText, type HubDay, type HubFilter, type HubItem } from '@/lib/transport-request/hub-board';
import { HUB_HEADERS, hubCells, hubHtml, hubTsv, perBoxKg, type HubView } from '@/lib/transport-request/hub-copy';

/**
 * หน้ากลางแพลนลากตู้ KOLA — ERP KOLA / ERP SHIPME / ERP TTN ดูร่วมกัน (ผู้ใช้กำหนด 8 ธ.ค. 69)
 *   ดูได้ 2 แบบ: รายชุด BL (หุบ / ขยายตามจำนวนตู้ แบบแพลนงานของ SHIPME) · รายตู้ (น้ำหนักรวมเฉลี่ยตามจำนวนตู้) — คัดลอกได้ทั้งสองแบบ
 *   สถานะ: Waiting (ให้เตรียมล่วงหน้า ยังไม่ส่งปลายทาง) · Confirmed (ส่งแพลนไป SHIPME + TTN แล้ว) · Request Cancellation (ขอให้ทั้งสองระบบยกเลิก)
 *   ปุ่ม Confirm / ลบ / ขอยกเลิก มีเฉพาะ Head Officer ของ KOLA ที่ล็อกอิน (canAct) — คนอื่นดูและคัดลอกอย่างเดียว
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
const FILTERS: [HubFilter, string][] = [['all', 'ทั้งหมด'], ['waiting', STATUS_LABEL.waiting], ['confirmed', STATUS_LABEL.confirmed], ['cancel_requested', STATUS_LABEL.cancel_requested]];
const VIEW_KEY = 'plan-hub-view';
/** หัวคอลัมน์ที่มีสไตล์เฉพาะ: BL NO. ตรึงซ้าย · หัวยาว (น้ำหนัก / PORT OF DISCHARGE) ตัดบรรทัดได้ · สถานะ ตรึงขวาบนจอกว้าง */
const HEAD_CLASS: Record<number, string> = { 4: 'hub-bl', 8: 'hub-wrap', 11: 'hub-wrap', 15: 'hub-status' };
type Kind = 'confirm' | 'delete' | 'cancel';

function Status({ i }: { i: HubItem }) {
  return (
    <td className="hub-status" title={statusText(i)}>
      <span className={`hub-badge ${i.status}`}>{STATUS_LABEL[i.status]}</span>
      {i.status === 'waiting' ? <small>รอ KOLA คอนเฟิร์ม — ยังไม่ส่ง SHIPME / TTN</small> : null}
      {i.dests.map((d) => <small key={d}>{d}</small>)}
      {i.pending.length ? <small className="hub-pend">✏️ แก้ไขรอคอนเฟิร์ม: {i.pending.join(', ')}</small> : null}
      {i.missing ? <small className="hub-pend">ไม่อยู่ในชีตแล้ว — ถ้าไม่ลากแล้วให้ขอยกเลิก</small> : null}
      {i.status === 'cancel_requested' ? <small>รอปลายทางยืนยันยกเลิก{i.cancelReason ? ` · เหตุผล: ${i.cancelReason}` : ''}</small> : null}
    </td>
  );
}

export function PlanHub({ boardKey, days, today, canAct, loginHref }: {
  boardKey: string; days: HubDay[]; today: string; canAct: boolean; loginHref: string;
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
  const [reason, setReason] = useState('');
  const cancelDialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    try { const v = window.localStorage.getItem(VIEW_KEY); if (v === 'bl' || v === 'box') setView(v); } catch { /* โหมดส่วนตัว */ }
  }, []);
  function chooseView(v: HubView) {
    setView(v);
    try { window.localStorage.setItem(VIEW_KEY, v); } catch { /* จำไม่ได้ก็ไม่เป็นไร */ }
  }

  const all = useMemo(() => days.flatMap((d) => d.items), [days]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map(([f]) => [f, all.filter((i) => hubMatch(i, f, '')).length])) as Record<HubFilter, number>, [all]);
  // แถวที่ติ๊กไว้แต่ไม่อยู่แล้ว (ถูกลบ / ยกเลิกครบ หลังโหลดใหม่) ไม่นับ
  const chosen = useMemo(() => all.filter((i) => picked.has(i.blKey)), [all, picked]);
  const can = useMemo(() => hubActionKeys(chosen), [chosen]);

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

  async function act(kind: Kind) {
    const keys = kind === 'confirm' ? can.confirm : kind === 'delete' ? can.remove : can.cancel;
    if (!keys.length || busy) return;
    if (kind === 'confirm' && !window.confirm(`Confirm ${keys.length} BL — ส่งแพลนไปรอที่ ERP SHIPME และ ERP TTN ใช่ไหม`)) return;
    if (kind === 'delete' && !window.confirm(`ลบ ${keys.length} BL ที่ยัง Waiting ออกจากแพลนใช่ไหม\n(ยังไม่เคยส่ง SHIPME / TTN — ลบได้เลย)`)) return;
    cancelDialog.current?.close();
    setBusy(kind); setResult(null);
    const call = kind === 'confirm' ? hubConfirm(boardKey, keys) : kind === 'delete' ? hubDelete(boardKey, keys) : hubCancel(boardKey, keys, reason);
    const res = await call.catch(() => ({ ok: false as const, detail: 'เชื่อมต่อไม่ได้ — ลองใหม่อีกครั้ง' }));
    setBusy('');
    if (!res.ok) {
      setResult({ tone: 'warn', text: res.detail });
    } else {
      const verb = kind === 'confirm' ? '✓ Confirm แล้ว' : kind === 'delete' ? '🗑 ลบแล้ว' : '⚠️ ส่งคำขอยกเลิกแล้ว';
      const tail = kind === 'confirm' ? ' — แพลนไปรอที่ SHIPME / TTN จนปลายทางกดรับทราบ' : kind === 'cancel' ? ' — BL จะหายจากรายการเมื่อ SHIPME และ TTN ยืนยันครบ' : '';
      const skipped = res.skipped.length
        ? ` · ข้าม ${res.skipped.length} BL: ${res.skipped.slice(0, 5).map((s) => `${s.bl} (${s.reason})`).join(' · ')}${res.skipped.length > 5 ? ' …' : ''}` : '';
      const notes = res.notes.length ? ` · ⚠ ${res.notes.join(' · ')}` : '';
      setResult({ tone: skipped || notes || !res.done ? 'warn' : 'ok', text: `${res.done ? `${verb} ${res.done} BL${tail}` : 'ไม่มี BL ที่ทำรายการได้'}${skipped}${notes}` });
      setPicked(new Set()); setReason('');
    }
    startRefresh(() => router.refresh());
  }

  async function copy(date: string, items: HubItem[], withHeader: boolean) {
    const text = hubTsv(items, view, withHeader);
    const n = hubCells(items, view).length;
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({
          'text/plain': new Blob([text], { type: 'text/plain' }),
          'text/html': new Blob([hubHtml(items, view, withHeader)], { type: 'text/html' }),
        })]);
      } else await navigator.clipboard.writeText(text);
      setCopied({ date, text: `คัดลอก ${n} แถว (${view === 'bl' ? 'รายชุด BL' : 'รายตู้'})${withHeader ? ' พร้อมหัวตาราง' : ''}แล้ว — ไปวางในชีตได้เลย` });
    } catch {
      // เบราว์เซอร์ไม่ให้เขียนคลิปบอร์ด (เช่นเปิดในแอป LINE) — เลือกตารางให้ กดคัดลอกเองได้
      const body = (document.getElementById(`t-${date}`) as HTMLTableElement | null)?.tBodies[0];
      if (body) {
        const range = document.createRange();
        range.selectNodeContents(body);
        const sel = window.getSelection();
        sel?.removeAllRanges(); sel?.addRange(range);
      }
      setCopied({ date, text: 'คัดลอกอัตโนมัติไม่ได้ — เลือกตารางให้แล้ว กดค้างแล้วเลือก "คัดลอก" (หรือ Ctrl+C)' });
    }
  }

  const filtering = filter !== 'all' || q.trim() !== '';
  const shown = days.map((d) => ({ d, items: d.items.filter((i) => hubMatch(i, filter, q)) })).filter((x) => x.items.length || (!filtering && x.d.notes.length));

  return (
    <>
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
          <button type="button" className="trc-btn danger" disabled={!can.cancel.length || !!busy} onClick={() => cancelDialog.current?.showModal()}
            title="ขอให้ SHIPME และ TTN ยกเลิก BL ที่ Confirmed ไปแล้ว">
            {busy === 'cancel' ? 'กำลังส่ง…' : `ขอยกเลิกที่เลือก${can.cancel.length ? ` (${can.cancel.length})` : ''}`}
          </button>
          {chosen.length ? <button type="button" className="trc-btn" disabled={!!busy} onClick={() => setPicked(new Set())}>ล้างที่เลือก</button> : null}
        </div>
      ) : (
        <p className="trc-note">ดูและคัดลอกได้ทุกคนที่มีลิงก์ · Confirm / ขอยกเลิกทำได้เฉพาะ Head Officer ของ KOLA — <a href={loginHref}>เข้าสู่ระบบ KOLA เพื่อ Confirm</a></p>
      )}
      {result ? <p className={`hub-result${result.tone === 'warn' ? ' warn' : ''}`} role="status">{result.text}</p> : null}

      {!shown.length ? <p className="trc-sub">{filtering ? 'ไม่พบรายการตามตัวกรอง / คำค้น' : 'ยังไม่มีแพลนในช่วงนี้'}</p> : (
        <nav className="trc-days">
          {shown.map(({ d }) => (
            <a key={d.date} href={`#d-${d.date}`} className={d.date === today ? 'today' : undefined}>{dayLabel(d.date)} · {d.bls} BL · {d.boxes} ตู้</a>
          ))}
        </nav>
      )}

      {shown.map(({ d, items }) => {
        const keys = items.map((i) => i.blKey);
        const allPicked = keys.length > 0 && keys.every((k) => picked.has(k));
        const withBoxes = items.filter((i) => i.containers.length).map((i) => i.blKey);
        return (
          <section key={d.date} id={`d-${d.date}`} className="trc-day">
            <h2>
              📅 {dayLabel(d.date)}{d.date === today ? ' (วันนี้)' : ''}{' '}
              <span>{d.bls} BL · {d.boxes} ตู้ · Waiting {d.counts.waiting} · Confirmed {d.counts.confirmed}
                {d.counts.cancel_requested ? ` · ขอยกเลิก ${d.counts.cancel_requested}` : ''}
                {d.lastAt ? ` · อัปเดตล่าสุด ${hm(d.lastAt)}${d.lastBy ? ` โดย ${d.lastBy}` : ''}` : ''}</span>
            </h2>
            {!filtering ? d.notes.map((n) => <p key={n} className="hub-note">↪ {n}</p>) : null}
            {items.length ? (
              <div className="trc-block">
                <div className="trc-bar">
                  <h2>{view === 'bl' ? 'รายชุด BL' : 'รายตู้'} <span>{hubCells(items, view).length} แถว{filtering ? ' (ตามตัวกรอง)' : ''}</span></h2>
                  {view === 'bl' && withBoxes.length ? <>
                    <button type="button" className="trc-btn" onClick={() => setOpen((cur) => toggle(cur, withBoxes, true))}>ขยายทั้งหมด</button>
                    <button type="button" className="trc-btn" onClick={() => setOpen((cur) => toggle(cur, withBoxes, false))}>หุบทั้งหมด</button>
                  </> : null}
                  <button type="button" className="trc-btn primary" onClick={() => void copy(d.date, items, false)}>📋 คัดลอก</button>
                  <button type="button" className="trc-btn" onClick={() => void copy(d.date, items, true)}>คัดลอกพร้อมหัวตาราง</button>
                </div>
                {copied?.date === d.date ? <p className="trc-done" role="status">{copied.text}</p> : null}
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
                        const rowClass = [i.hot ? 'hot' : '', i.status === 'cancel_requested' ? 'cancel' : ''].filter(Boolean).join(' ') || undefined;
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
                          <td>{i.doText}</td>
                          <td>{i.eoffice ? '✓' : ''}</td>
                          <Status i={i} />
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
                              <td colSpan={7} />
                            </tr>
                          )) : []),
                        ];
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
          </section>
        );
      })}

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
