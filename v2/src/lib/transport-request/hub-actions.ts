import { pushAfter } from '@/lib/push/plan-push';
import { cancelChanges, confirmChanges, type Skip } from './hub';
import { deleteWaiting, hubByKeys } from './hub-store';
import { cancelMsg, confirmMsg, deleteMsg } from './hub-text';
import { keyOf } from './parse';
import { sendRound } from './round-send';
import type { Dest } from './rounds';
import { StaleStatusError } from './sent-store';

/**
 * ปุ่มของหน้ากลางแพลนลากตู้ — งานหลังผ่านการตรวจสิทธิ์แล้ว (actions/plan-hub.ts เป็นคนตรวจ) · ไม่ throw
 * ที่นี่ที่เดียวที่ทำให้แพลนไปถึง ERP SHIPME / ERP TTN (ผู้ใช้กำหนด 8 ธ.ค. 69):
 *   Confirm               Waiting → Confirmed · การแก้ไขที่รอของ Confirmed → ค่าใหม่ — 1 ครั้ง = 1 รอบการส่ง
 *   ลบ                    เฉพาะ Waiting (ยังไม่เคยส่งปลายทาง) — ไม่มีรอบ
 *   Request Cancellation  Confirmed → ขอยกเลิก (ถอนไม่ได้) — 1 ครั้ง = 1 รอบ · แถวหายเมื่อปลายทางยืนยันครบ (hub-sync.ts)
 * สองคนกดพร้อมกัน: คำสั่งที่สองได้ StaleStatusError จาก sent-store.recordChanges (ไม่เกิดรอบซ้ำ)
 */
export type HubDone = { ok: true; done: number; skipped: Skip[]; notes: string[] };
export type HubFail = { ok: false; detail: string };

const MAX_KEYS = 300;
const NONE: HubFail = { ok: false, detail: 'ยังไม่ได้เลือก BL' };
const clean = (blKeys: unknown) => [...new Set((Array.isArray(blKeys) ? blKeys : []).map((k) => keyOf(String(k ?? ''))).filter(Boolean))].slice(0, MAX_KEYS);

async function load(blKeys: unknown) {
  const keys = clean(blKeys);
  const hub = keys.length ? await hubByKeys(keys) : new Map();
  const missing: Skip[] = keys.filter((k) => !hub.has(k)).map((k) => ({ bl: k, reason: 'ไม่พบในหน้ากลาง (อาจถูกลบไปแล้ว)' }));
  return { keys, rows: keys.flatMap((k) => (hub.has(k) ? [hub.get(k)!] : [])), missing };
}

const failed = (e: unknown): HubFail => (e instanceof StaleStatusError
  ? { ok: false, detail: e.message }
  : { ok: false, detail: `บันทึกรอบการส่งไม่สำเร็จ — ยังไม่มีอะไรถูกส่ง (${e instanceof Error ? e.message.slice(0, 160) : 'ไม่ทราบสาเหตุ'})` });

export async function confirmHub(blKeys: unknown, by: string): Promise<HubDone | HubFail> {
  try {
    const { keys, rows, missing } = await load(blKeys);
    if (!keys.length) return NONE;
    const { changes, merged, skipped } = confirmChanges(rows);
    if (!changes.length) return { ok: true, done: 0, skipped: [...skipped, ...missing], notes: [] };
    const sent = await sendRound(changes, merged, by);
    const waiting = (['shipme', 'ttn'] as Dest[]).filter((d) => sent.status?.[d].state === 'pending');
    pushAfter(confirmMsg(changes, waiting));
    return { ok: true, done: changes.length, skipped: [...skipped, ...missing], notes: sent.notes };
  } catch (e) {
    return failed(e);
  }
}

export async function deleteHub(blKeys: unknown, _by: string): Promise<HubDone | HubFail> {
  try {
    const { keys, rows, missing } = await load(blKeys);
    if (!keys.length) return NONE;
    const gone = await deleteWaiting(rows.filter((r) => r.status === 'waiting').map((r) => r.blKey));
    const deleted = new Set(gone.map((r) => r.blKey));
    const skipped: Skip[] = rows.filter((r) => !deleted.has(r.blKey)).map((r) => ({
      bl: r.bl, reason: r.status === 'cancel_requested' ? 'ขอยกเลิกอยู่ — รอปลายทางยืนยัน' : 'Confirm แล้ว — ต้องกด Request Cancellation',
    }));
    if (gone.length) pushAfter(deleteMsg(gone));
    return { ok: true, done: gone.length, skipped: [...skipped, ...missing], notes: [] };
  } catch (e) {
    return { ok: false, detail: `ลบไม่สำเร็จ (${e instanceof Error ? e.message.slice(0, 160) : 'ไม่ทราบสาเหตุ'})` };
  }
}

export async function cancelHub(blKeys: unknown, reason: unknown, by: string): Promise<HubDone | HubFail> {
  try {
    const { keys, rows, missing } = await load(blKeys);
    if (!keys.length) return NONE;
    const why = String(reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const { changes, skipped } = cancelChanges(rows);
    if (!changes.length) return { ok: true, done: 0, skipped: [...skipped, ...missing], notes: [] };
    const sent = await sendRound(changes, [], by, { reason: why });
    const waiting = (['shipme', 'ttn'] as Dest[]).filter((d) => sent.status?.[d].state === 'pending');
    pushAfter(cancelMsg(changes, why, waiting));
    return { ok: true, done: changes.length, skipped: [...skipped, ...missing], notes: sent.notes };
  } catch (e) {
    return failed(e);
  }
}
