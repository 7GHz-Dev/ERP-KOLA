'use client';

import { useEffect, useState } from 'react';
import { useCopy } from '@/components/CopyText';

/**
 * Transaction No. ของสลิป พร้อมปุ่มคัดลอก
 *
 * สลิปที่ยังไม่เคยอ่าน (txn = null) สั่งอ่านให้เองตอนขึ้นจอ แล้วเซิร์ฟเวอร์เก็บไว้กับไฟล์
 * ครั้งต่อไปเลขมากับหน้าเลย ไม่ต้องอ่านซ้ำ
 */
type Out = { ok: boolean; txn?: string; detail?: string };
type Task = { fileId: string; force: boolean; users: number; promise: Promise<Out>; resolve: (out: Out) => void };

/*
 * คิวเดียวทั้งหน้า อ่านทีละใบ — Drive OCR มีโควตาต่อช่วงเวลา ตารางหนึ่งหน้ามีสลิปได้เป็นร้อยใบ
 * สลิปใบเดียวกันอยู่ทั้งในตารางและการ์ดมือถือ (สลับด้วย CSS) จึงรวมเป็นงานเดียวด้วย fileId
 */
const queue: Task[] = [];
const tasks = new Map<string, Task>();
let running = false;
/** พลาดติดกันเท่านี้ถือว่าระบบอ่านมีปัญหา หยุดคิวไว้ ไม่ยิงซ้ำทั้งตาราง */
const MAX_FAILS = 3;

function enqueue(fileId: string, force: boolean): Task {
  const existing = tasks.get(fileId);
  if (existing) { existing.users += 1; return existing; }
  let resolve!: (out: Out) => void;
  const promise = new Promise<Out>((done) => { resolve = done; });
  const task: Task = { fileId, force, users: 1, promise, resolve };
  tasks.set(fileId, task);
  // มาทีหลังระหว่างที่คิวเดินอยู่ = เพิ่งอัปหรือเพิ่งกด ให้ได้คิวก่อนสลิปเก่าที่ค้างอยู่
  if (running) queue.unshift(task); else queue.push(task);
  if (!running) { running = true; setTimeout(() => void pump(), 0); }
  return task;
}

async function pump() {
  let fails = 0;
  for (let task = queue.shift(); task; task = queue.shift()) {
    let out: Out = { ok: false };
    // ออกจากหน้าไปแล้วไม่ต้องอ่านต่อ · พลาดติดกันหลายใบให้รอคนกดเอง
    if (task.users > 0 && fails < MAX_FAILS) {
      out = await fetch('/api/do-slip-txn', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fileId: task.fileId, force: task.force }),
      }).then((res) => res.json() as Promise<Out>).catch(() => ({ ok: false, detail: 'เชื่อมต่อไม่ได้' }));
      fails = out.ok ? 0 : fails + 1;
    }
    tasks.delete(task.fileId);
    task.resolve(out);
  }
  running = false;
}

export function SlipTxn({ fileId, txn }: { fileId: string; txn?: string | null }) {
  // null = ยังไม่เคยอ่าน · '' = อ่านแล้วไม่พบเลข
  const [read, setRead] = useState<string | null>(null);
  const [state, setState] = useState<'reading' | 'idle'>('reading');
  const [detail, setDetail] = useState('');
  /** กดอ่านเองกี่ครั้งแล้ว — 0 คืออ่านอัตโนมัติตอนขึ้นจอ */
  const [tries, setTries] = useState(0);
  const value = read ?? txn ?? null;
  const need = tries > 0 || (txn ?? null) === null;

  useEffect(() => {
    if (!need) return undefined;
    let gone = false;
    setState('reading');
    setDetail('');
    const task = enqueue(fileId, tries > 0);
    void task.promise.then((out) => {
      if (gone) return;
      if (out.ok) setRead(out.txn ?? '');
      else setDetail(out.detail ?? '');
      setState('idle');
    });
    return () => { gone = true; task.users -= 1; };
  }, [fileId, need, tries]);

  if (value) return <CopyTxn txn={value} />;
  if (need && state === 'reading') return <small className="slip-txn muted">กำลังอ่าน Transaction No.…</small>;
  return (
    <small className="slip-txn muted" title={detail || undefined}>
      {value === '' ? 'ไม่พบ Transaction No.' : detail ? 'อ่าน Transaction No. ไม่สำเร็จ' : 'ยังไม่ได้อ่าน Transaction No.'}
      <button type="button" className="link-button" onClick={() => setTries((n) => n + 1)}>
        {value === '' || detail ? 'อ่านใหม่' : 'อ่าน'}
      </button>
    </small>
  );
}

/** เลขที่อ่านได้แล้ว + ปุ่มคัดลอก */
export function CopyTxn({ txn }: { txn: string }) {
  const { target, note, copy } = useCopy<HTMLElement>(txn);
  return (
    <span className="slip-txn">
      <small>Transaction No.</small>
      <span className="slip-txn-row">
        <code ref={target}>{txn}</code>
        <button type="button" className="button tiny" aria-label={`คัดลอก Transaction No. ${txn}`} onClick={() => void copy()}>
          {note || 'คัดลอก'}
        </button>
      </span>
    </span>
  );
}
