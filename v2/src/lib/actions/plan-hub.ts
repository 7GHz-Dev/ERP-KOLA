'use server';

import { revalidatePath } from 'next/cache';
import { requireActiveSession } from '@/lib/auth';
import { isBoardKey } from '@/lib/transport-request/board';
import { cancelHub, carryHub, confirmHub, deleteHub, undoCarryHub, type HubDone, type HubFail } from '@/lib/transport-request/hub-actions';

/**
 * ปุ่มของหน้ากลางแพลนลากตู้ (/tr/plan/<key>) — Confirm / ลบ / Request Cancellation / ตกค้าง
 * หน้ากลางเปิดดูได้โดยไม่ล็อกอิน (ลิงก์ลับ) แต่ปุ่มเหล่านี้ใช้ได้เฉพาะ Head Officer ของ KOLA (NAMKANG · ADMIN ผ่านทุกด่าน)
 * การรู้ลิงก์ลับไม่พอ: ต้องมี session ที่ยังไม่ถูกเพิกถอน (ตรวจกับฐานข้อมูลทุกครั้ง — ปุ่มนี้ส่งแพลนไปอีกสองระบบ)
 * ทุก action คืน { ok:false, detail } แทนการ throw · งานจริงอยู่ที่ transport-request/hub-actions.ts
 */
type Result = HubDone | HubFail;

async function guard(key: string): Promise<{ name: string } | HubFail> {
  if (!isBoardKey(String(key ?? '').toLowerCase())) return { ok: false, detail: 'ลิงก์ไม่ถูกต้อง' };
  try {
    const user = await requireActiveSession(['NAMKANG']);
    return { name: user.displayName };
  } catch {
    return { ok: false, detail: 'ไม่มีสิทธิ์ — เข้าสู่ระบบ KOLA ด้วยบัญชี Head Officer แล้วลองใหม่' };
  }
}

async function run(key: string, work: (by: string) => Promise<Result>): Promise<Result> {
  const who = await guard(key);
  if ('ok' in who) return who;
  const res = await work(who.name);
  if (res.ok) revalidatePath(`/tr/plan/${String(key).toLowerCase()}`);
  return res;
}

/** Waiting → Confirmed · การแก้ไขที่รอ → ค่าใหม่ — ส่งรอบไปรอที่ ERP SHIPME + ERP TTN */
export async function hubConfirm(key: string, blKeys: string[]): Promise<Result> {
  return run(key, (by) => confirmHub(blKeys, by));
}

/** ลบ BL ที่ยัง Waiting (ยังไม่เคยส่งปลายทาง) */
export async function hubDelete(key: string, blKeys: string[]): Promise<Result> {
  return run(key, (by) => deleteHub(blKeys, by));
}

/** Confirmed → Request Cancellation (ถอนไม่ได้ · reason ไม่บังคับ ≤ 200 ตัวอักษร) */
export async function hubCancel(key: string, blKeys: string[], reason: string): Promise<Result> {
  return run(key, (by) => cancelHub(blKeys, reason, by));
}

/** ลากไม่ทันวันแพลน → ย้ายทั้ง BL ไปวันใหม่พร้อมเหตุผล (toDate yyyy-mm-dd) */
export async function hubCarry(key: string, blKeys: string[], toDate: string, reason: string): Promise<Result> {
  return run(key, (by) => carryHub(blKeys, toDate, reason, by));
}

/** ยกเลิกตกค้าง → ย้ายกลับวันเดิม */
export async function hubUndoCarry(key: string, blKeys: string[]): Promise<Result> {
  return run(key, (by) => undoCarryHub(blKeys, by));
}
