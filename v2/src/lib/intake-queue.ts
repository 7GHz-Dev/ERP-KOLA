/**
 * คิวไฟล์ของหน้ารับงาน — ฟังก์ชันล้วน ไม่แตะหน้าจอ
 *
 * เลือก PDF ได้หลายไฟล์ หนึ่งไฟล์เป็นหนึ่งงาน เปิดตรวจทีละใบ บันทึกแล้วไปใบถัดไปเอง
 *
 * อ่านไฟล์ทีละใบ ไม่อ่านพร้อมกัน เพราะ pdf.js กินหน่วยความจำมาก เปิด 20 ไฟล์พร้อมกันแท็บค้างได้
 * ใบที่เปิดอยู่ได้อ่านก่อนเสมอ คนกรอกจึงไม่ต้องรอใบที่ยังไม่ได้ดู
 */

/** wait = รออ่าน · reading = กำลังอ่าน · found = อ่านพบข้อมูล · empty = อ่านไม่ออก ต้องกรอกเอง */
export type ReadState = 'wait' | 'reading' | 'found' | 'empty';

export type QueueFile = { name: string; size: number; lastModified: number };

export type QueueItem<F extends QueueFile> = {
  id: number;
  file: F;
  read: ReadState;
  /** เลขงานหลังบันทึกแล้ว */
  jobNo?: string;
};

export type QueueState<F extends QueueFile> = {
  items: QueueItem<F>[];
  /** ใบที่เปิดกรอกอยู่ — null เมื่อยังไม่มีไฟล์ หรือบันทึกครบทุกใบแล้ว */
  activeId: number | null;
  nextId: number;
};

export type QueueEvent<F extends QueueFile> =
  | { type: 'add'; files: F[] }
  | { type: 'read'; id: number; found: boolean }
  | { type: 'saved'; id: number; jobNo: string }
  /** ใบนี้รออนุมัติชื่ออยู่ ทำใบอื่นก่อน — ไปต่อท้ายคิว */
  | { type: 'later'; id: number }
  | { type: 'remove'; id: number };

export const emptyQueue = { items: [], activeId: null, nextId: 1 };

const sameFile = (a: QueueFile, b: QueueFile) =>
  a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

/** ใบที่ยังไม่บันทึกถัดจากใบนี้ */
function openAfter<F extends QueueFile>(items: QueueItem<F>[], id: number): number | null {
  const at = items.findIndex((i) => i.id === id);
  return items.slice(at + 1).find((i) => !i.jobNo)?.id ?? null;
}

/** ไม่มีใบไหนกำลังอ่านอยู่ ก็เริ่มอ่านใบที่เปิดอยู่ก่อน แล้วค่อยไล่ตามลำดับ */
function startReading<F extends QueueFile>(state: QueueState<F>): QueueState<F> {
  if (state.items.some((i) => i.read === 'reading')) return state;
  const waiting = state.items.filter((i) => i.read === 'wait' && !i.jobNo);
  const next = waiting.find((i) => i.id === state.activeId) ?? waiting[0];
  if (!next) return state;
  return { ...state, items: state.items.map((i) => (i === next ? { ...i, read: 'reading' } : i)) };
}

function apply<F extends QueueFile>(state: QueueState<F>, event: QueueEvent<F>): QueueState<F> {
  switch (event.type) {
    case 'add': {
      // ชุดเดิมบันทึกครบแล้ว เลือกไฟล์ใหม่คือเริ่มชุดใหม่ ไม่ต้องลากรายการเก่าไปด้วย
      const items = state.items.every((i) => i.jobNo) ? [] : [...state.items];
      let nextId = state.nextId;
      for (const file of event.files) {
        // ไฟล์เดียวกันที่ยังไม่บันทึกอยู่ในคิวแล้ว ไม่เพิ่มซ้ำ
        if (items.some((i) => !i.jobNo && sameFile(i.file, file))) continue;
        items.push({ id: nextId, file, read: 'wait' });
        nextId += 1;
      }
      const activeId = items.some((i) => i.id === state.activeId)
        ? state.activeId
        : items.find((i) => !i.jobNo)?.id ?? null;
      return { items, activeId, nextId };
    }
    case 'read':
      return {
        ...state,
        items: state.items.map((i) => (
          i.id === event.id ? { ...i, read: event.found ? 'found' : 'empty' } : i)),
      };
    case 'saved': {
      const items = state.items.map((i) => (i.id === event.id ? { ...i, jobNo: event.jobNo } : i));
      const activeId = state.activeId === event.id ? openAfter(items, event.id) : state.activeId;
      return { ...state, items, activeId };
    }
    case 'later': {
      const item = state.items.find((i) => i.id === event.id);
      if (!item) return state;
      const items = [...state.items.filter((i) => i !== item), item];
      const next = openAfter(state.items, event.id) ?? items.find((i) => !i.jobNo)?.id ?? null;
      return { ...state, items, activeId: state.activeId === event.id ? next : state.activeId };
    }
    case 'remove': {
      const activeId = state.activeId === event.id ? openAfter(state.items, event.id) : state.activeId;
      return { ...state, items: state.items.filter((i) => i.id !== event.id), activeId };
    }
  }
}

export function intakeQueue<F extends QueueFile>(state: QueueState<F>, event: QueueEvent<F>): QueueState<F> {
  return startReading(apply(state, event));
}
