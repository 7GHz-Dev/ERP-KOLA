import type { LineQuota } from '@/lib/queries/usage';
import { shipmeCall, shipmeConfigured } from '@/lib/shipme-client';

/**
 * โควตา LINE ของ ERP SHIPME (การ์ดงานปล่อยตู้เข้ากลุ่มชิปปิ้ง) — แสดงในหน้าการใช้งานและค่าใช้จ่าย
 *
 * SHIPME มี LINE OA ของตัวเอง (หลัก + ที่เพิ่มใน SHIPME → ตั้งค่าระบบ → LINE OA) โควตาหมดแล้วการ์ดส่งไม่ออก
 * ถาม SHIPME ผ่าน action kolaLineQuota (SHIPME_SYNC_TOKEN) — อ่านอย่างเดียว ไม่มี token ของ OA ไม่กินโควตา
 * สลับ OA ทำที่ SHIPME เท่านั้น (ต้องเชิญ OA เข้ากลุ่มชิปปิ้งเองอยู่ดี)
 */
export type ShipmeLineAccount = { name: string; basicId: string; fromEnv: boolean; active: boolean; quota: LineQuota };
export type ShipmeLine = { configured: false } | { configured: true; ok: true; accounts: ShipmeLineAccount[] } | { configured: true; ok: false; error: string };

type Raw = { ok?: boolean; type?: string; limit?: number | null; used?: number | null; left?: number | null; error?: string };

export function toLineQuota(q: Raw | null | undefined): LineQuota {
  if (!q?.ok) return { configured: true, type: null, limit: null, used: null, left: null, percent: null, error: q?.error || 'อ่านโควต้าไม่ได้' };
  const limit = typeof q.limit === 'number' ? q.limit : null, used = typeof q.used === 'number' ? q.used : null;
  return {
    configured: true, type: q.type ?? null, limit, used,
    left: limit !== null && used !== null ? limit - used : null,
    percent: limit && used !== null ? Math.round((used / limit) * 100) : null,
  };
}

export async function shipmeLineQuota(): Promise<ShipmeLine> {
  if (!shipmeConfigured()) return { configured: false };
  const res = await shipmeCall<{ accounts: Array<Omit<ShipmeLineAccount, 'quota'> & { quota: Raw }> }>('kolaLineQuota', {}, 15000);
  if (!res.ok) return { configured: true, ok: false, error: res.error };
  return {
    configured: true, ok: true,
    accounts: (res.accounts ?? []).map((a) => ({
      name: String(a.name || '-'), basicId: String(a.basicId || ''), fromEnv: Boolean(a.fromEnv), active: Boolean(a.active), quota: toLineQuota(a.quota),
    })),
  };
}
