import { shipmeAuthorized } from '@/lib/shipme-auth';
import { doPaymentFor } from '@/lib/transport-request/do-payment';

export const dynamic = 'force-dynamic';

/**
 * ยอดชำระค่าแลก DO ที่ตั้งเบิกแล้ว ให้ตารางขนส่ง ERP SHIPME — สเปก: docs/SHIPME-TRANSPORT-REQUEST.md
 *
 * GET /api/shipme/do-payment?bl=A&bl=B   Authorization: Bearer <SHIPME_API_KEY>   (สูงสุด 300 BL · ส่ง BL ตามที่เขียน X(Y) ได้)
 * → { ok, items: { <BL (A-Z0-9)>: { found:false } | { found:true, jobNo, claimedAt, doAmount, charges:[{ topic, note, amount, claimedAt }] } } }
 * doAmount = ค่า DO (null = ยังไม่ตั้งเบิก) · charges = หัวข้อที่ตั้งเบิกแล้ว ไม่รวมค่ามัดจำตู้
 */
const MAX_BLS = 300;
const err = (status: number, error: string) => Response.json({ ok: false, error }, { status });

export async function GET(request: Request) {
  if (!process.env.SHIPME_API_KEY) return err(503, 'ยังไม่ได้ตั้ง SHIPME_API_KEY บนเซิร์ฟเวอร์');
  if (!shipmeAuthorized(request)) return err(401, 'API key ไม่ถูกต้อง');
  const raws = [...new Set(new URL(request.url).searchParams.getAll('bl').map((v) => v.trim().slice(0, 120)).filter(Boolean))];
  if (!raws.length) return err(400, 'ไม่มี bl');
  if (raws.length > MAX_BLS) return err(400, `ถามได้ครั้งละไม่เกิน ${MAX_BLS} BL`);
  try {
    return Response.json(await doPaymentFor(raws));
  } catch (e) {
    return err(500, e instanceof Error ? e.message : 'อ่านข้อมูลไม่สำเร็จ');
  }
}
