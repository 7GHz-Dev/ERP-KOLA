import assert from 'node:assert/strict';
import { shipmeLineQuota, toLineQuota } from '../src/lib/shipme-line';

/**
 * โควต้า LINE ของ SHIPME ในหน้าการใช้งานและค่าใช้จ่าย — แปลงรูปแบบจาก SHIPME ให้ใช้กล่องโควต้าเดียวกับ OA ของ KOLA
 * ไม่ได้ตั้งการเชื่อม SHIPME (เช่น erp-kola-test) ต้องไม่ยิงออกไปและไม่ทำให้หน้าพัง
 */
async function main() {
  assert.deepEqual(toLineQuota({ ok: true, type: 'limited', limit: 300, used: 300, left: 0 }),
    { configured: true, type: 'limited', limit: 300, used: 300, left: 0, percent: 100 });
  assert.deepEqual(toLineQuota({ ok: true, type: 'limited', limit: 15000, used: 1200 }),
    { configured: true, type: 'limited', limit: 15000, used: 1200, left: 13800, percent: 8 });
  const none = toLineQuota({ ok: true, type: 'none', limit: null, used: 50 });
  assert.equal(none.type, 'none'); assert.equal(none.percent, null); assert.equal(none.left, null);
  assert.equal(toLineQuota({ ok: false, error: 'LINE ตอบ 401' }).error, 'LINE ตอบ 401');
  assert.ok(toLineQuota(undefined).error);

  const saved = { url: process.env.SHIPME_API_URL, token: process.env.SHIPME_SYNC_TOKEN };
  delete process.env.SHIPME_API_URL; delete process.env.SHIPME_SYNC_TOKEN;
  try {
    assert.deepEqual(await shipmeLineQuota(), { configured: false });
  } finally {
    if (saved.url !== undefined) process.env.SHIPME_API_URL = saved.url;
    if (saved.token !== undefined) process.env.SHIPME_SYNC_TOKEN = saved.token;
  }
  console.log('shipme-line: ok');
}

main().catch((e) => { console.error(e); process.exit(1); });
