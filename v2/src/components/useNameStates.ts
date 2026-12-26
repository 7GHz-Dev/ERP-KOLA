'use client';

import { useCallback, useEffect, useState } from 'react';
import { nameStates } from '@/lib/actions/name-request';
import type { NameState } from '@/lib/name-request';

const EVERY_MS = 15_000;

/**
 * รอผลอนุมัติชื่อระหว่างที่ฟอร์มเปิดค้างอยู่ — ถามเป็นระยะ และทันทีที่กลับมาดูแท็บนี้
 *
 * ชื่อที่รออนุมัติบันทึกงานไม่ได้ ถ้าต้องรีเฟรชหน้าเพื่อดูผล ไฟล์และค่าที่กรอกไว้จะหายหมด
 * decided เก็บเฉพาะชื่อที่ตัดสินแล้ว · forget ใช้ตอนขอชื่อที่ไม่ผ่านซ้ำอีกครั้ง (id เดิม)
 */
export function useNameStates(waitingIds: string[]) {
  const [decided, setDecided] = useState<Record<string, NameState>>({});
  const key = [...new Set(waitingIds)].filter((id) => !decided[id]).sort().join(',');

  useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    const check = async () => {
      if (document.hidden) return;
      try {
        const done = (await nameStates(key.split(','))).filter((r) => r.state !== 'PENDING');
        if (alive && done.length) setDecided((all) => ({ ...all, ...Object.fromEntries(done.map((r) => [r.id, r])) }));
      } catch {
        // เน็ตสะดุดรอบเดียวไม่ต้องบอก รอบหน้าถามใหม่
      }
    };
    const timer = setInterval(check, EVERY_MS);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [key]);

  const forget = useCallback((id: string) => setDecided(({ [id]: _, ...rest }) => rest), []);
  return { decided, forget };
}

/** ปรับรายการเลือกตามผลล่าสุด — อนุมัติแล้วเลิกติดป้ายรอ (ใช้ชื่อที่ผู้อนุมัติแก้ให้) · ไม่ผ่านเอาออก */
export function applyStates<T extends { id: string; code: string | null; name: string; pending?: boolean }>(
  list: T[], decided: Record<string, NameState>,
): T[] {
  return list
    .filter((o) => decided[o.id]?.state !== 'REJECTED')
    .map((o) => (decided[o.id] ? { ...o, code: decided[o.id].code, name: decided[o.id].name, pending: false } : o));
}
