'use server';

import { revalidatePath } from 'next/cache';
import { eq } from 'drizzle-orm';
import { masterRecords } from '@/db/schema';
import { requireActiveSession } from '@/lib/auth';
import { MASTER_TYPES } from '@/lib/queries/master';
import { masterNames, nextMasterCode, withMasterLock } from '@/lib/master-code';
import { NAME_REQUEST_LABELS, readNameRequest } from '@/lib/name-request';
import { nameKey, similarNames } from '@/lib/name-similar';
import { isShipmePartner, parseEmails } from '@/lib/partner-message';
import { setCustomsSimulation } from '@/lib/customs-simulation';
import { clearGmailSender, describeResults, partnerById, saveGmailSender, testPartner } from '@/lib/partner-notify';
import { backWithOk, logActivity, newId, required, runAction, text } from './common';

/** เพิ่มและแก้ Master Data ทุกหัวข้อ — รหัสเว้นว่างได้ ระบบรันต่อให้ (lib/master-code.ts) */
async function saveMasterRecordImpl(formData: FormData) {
  const user = await requireActiveSession(['ADMIN']);
  const type = required(formData.get('type'), 'หัวข้อ', 40);
  if (!MASTER_TYPES.some((t) => t.key === type)) throw new Error('หัวข้อไม่ถูกต้อง');

  const id = text(formData.get('id'), 80);
  const created = newId('MD');
  const name = required(formData.get('name'), 'ชื่อ', 200);
  const description = text(formData.get('description'), 500);
  const value = text(formData.get('value'), 500);
  const isActive = text(formData.get('isActive'), 4) !== '0';
  let code = text(formData.get('code'), 60).toUpperCase();
  /*
   * ช่องที่มีเฉพาะบางฟอร์ม — ฟอร์มไหนไม่ได้ส่งมาต้องคงค่าเดิมไว้ ไม่ใช่ล้างทิ้ง
   * ชื่อย่อ: ทะเบียนงานแสดงแทนชื่อเต็ม · อีเมล/กลุ่ม LINE: ช่องทางแจ้งของ Port Release Partner
   */
  const extra: { shortName?: string | null; email?: string | null; lineGroupId?: string | null; address?: string | null } = {};
  if (formData.has('shortName')) extra.shortName = text(formData.get('shortName'), 60) || null;
  // ที่อยู่ Shipper — พิมพ์ใต้ชื่อบนหัว Final Invoice แบบ NORMAL (สูงสุด 4 บรรทัด)
  if (type === 'shippers' && formData.has('address')) {
    const lines = String(formData.get('address') ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length > 4) throw new Error('ที่อยู่ใส่ได้ไม่เกิน 4 บรรทัด (หัว Final Invoice มีที่ให้ 4 บรรทัด)');
    extra.address = lines.map((l) => l.slice(0, 160)).join('\n') || null;
  }
  // SHIPME ส่งผ่าน ERP SHIPME (เชื่อมภายหลัง) ไม่มีช่อง Email/LINE ให้กรอก
  const channels = type === 'partners' && !isShipmePartner(name);
  if (channels && formData.has('email')) {
    const raw = text(formData.get('email'), 500);
    const emails = parseEmails(raw);
    if (raw && emails.length < raw.split(/[\s,;]+/).filter(Boolean).length) {
      throw new Error('อีเมลบางรายการไม่ถูกต้อง — คั่นหลายอีเมลด้วย , เช่น a@x.com, b@y.com');
    }
    extra.email = emails.join(', ') || null;
  }
  if (channels && formData.has('lineGroupId')) {
    const group = text(formData.get('lineGroupId'), 80);
    // Group ID ของ LINE = C + 32 ตัว (ห้องแชท R… / ผู้ใช้ U… ก็ส่งได้)
    if (group && !/^[CRU][0-9a-f]{32}$/.test(group)) {
      throw new Error('Group ID ของ LINE ไม่ถูกต้อง — ขึ้นต้นด้วย C ตามด้วย 32 ตัวอักษร (เลือกจากรายการกลุ่มที่ bot เห็น)');
    }
    extra.lineGroupId = group || null;
  }

  let before = '';
  const similar = await withMasterLock(type, async (tx) => {
    // ชื่อซ้ำในหัวข้อเดียวกันไม่ได้ เพราะทุกหน้าจอเลือกจากชื่อ
    const rows = await masterNames(eq(masterRecords.type, type), tx);
    const others = rows.filter((r) => r.id !== id);
    const dup = others.find((r) => r.name.toUpperCase() === name.toUpperCase());
    if (dup) throw new Error(`มี "${name}" อยู่ในหัวข้อนี้แล้ว`);

    const [existing] = id ? await tx.select().from(masterRecords).where(eq(masterRecords.id, id)).limit(1) : [];
    if (id && !existing) throw new Error('ไม่พบรายการที่จะแก้');
    before = existing?.name ?? '';
    /*
     * ชื่อบริษัทและคน: ต่างแค่เว้นวรรค จุด หรือตัวพิมพ์ก็ถือว่าซ้ำ
     * ตรวจเมื่อเพิ่ม เปลี่ยนชื่อ หรือเปิดใช้ — แก้ช่องอื่นของชื่อที่ซ้ำอยู่ก่อนแล้วต้องยังทำได้
     */
    const checkName = Boolean(NAME_REQUEST_LABELS[type]) && isActive
      && (!existing || !existing.isActive || nameKey(existing.name) !== nameKey(name));
    const near = checkName ? others.filter((r) => r.isActive || readNameRequest(r)?.nameRequest === 'PENDING') : [];
    const same = near.find((r) => nameKey(r.name) === nameKey(name));
    if (same) throw new Error(`ซ้ำกับ ${[same.code, same.name].filter(Boolean).join(' · ')}${same.isActive ? '' : ' (รออนุมัติ)'}`);

    if (existing) {
      await tx.update(masterRecords)
        .set({
          code: code || existing.code || (isActive ? await nextMasterCode(type, tx) : null), name, description, isActive,
          // คำขอเพิ่มชื่อที่ยังไม่เปิดใช้ ต้องคงสถานะคำขอไว้ · เปิดใช้จากตรงนี้ = อนุมัติ
          value: !isActive && readNameRequest(existing) ? existing.value : value,
          ...extra, updatedAt: new Date(),
        })
        .where(eq(masterRecords.id, id));
    } else {
      if (!code) code = await nextMasterCode(type, tx);
      await tx.insert(masterRecords).values({
        id: created, type, code, name, description, value, isActive, ...extra,
      });
    }
    return similarNames(name, near, 3);
  });
  await logActivity(user.id, id ? 'UPDATE_MASTER' : 'CREATE_MASTER', type, id || created, id ? { name, before, isActive } : { code, name });

  revalidatePath('/master');
  revalidatePath('/intake/an');
  revalidatePath('/intake/bl');
  revalidatePath('/name-requests');
  revalidatePath('/fah/do');
  if (similar.length) {
    return backWithOk(`บันทึก ${name} แล้ว · ⚠ มีชื่อใกล้เคียง: ${similar.map((r) => [r.code, r.name].filter(Boolean).join(' · ')).join(', ')} — ตรวจว่าไม่ใช่รายเดียวกัน`);
  }
}

export async function saveMasterRecord(formData: FormData) {
  return runAction(() => saveMasterRecordImpl(formData));
}

/* ---------- โหมดจำลองสร้างใบขน ---------- */

async function toggleCustomsSimulationImpl(formData: FormData) {
  const user = await requireActiveSession(['ADMIN']);
  const on = text(formData.get('on'), 4) === '1';
  await setCustomsSimulation(on);
  await logActivity(user.id, 'SET_CUSTOMS_SIMULATION', 'SETTING', 'customsSimulation', { on });
  revalidatePath('/master');
  revalidatePath('/fah/draft');
  return backWithOk(on
    ? 'เปิดโหมดจำลองแล้ว — กด "สร้างใบขนแล้ว" จะได้เลขใบขนทดสอบ (A999…) ทันที ไม่ผ่าน NETBAY'
    : 'ปิดโหมดจำลองแล้ว — สร้างใบขนผ่าน NETBAY ตามปกติ');
}

export async function toggleCustomsSimulation(formData: FormData) {
  return runAction(() => toggleCustomsSimulationImpl(formData));
}

/* ---------- Port Release Partner: บัญชี Gmail ที่ใช้ส่ง · ทดสอบช่องทาง ---------- */

async function saveGmailImpl(formData: FormData) {
  const user = await requireActiveSession(['ADMIN']);
  if (text(formData.get('clear'), 4) === '1') {
    await clearGmailSender();
    await logActivity(user.id, 'CLEAR_GMAIL_SENDER', 'SETTING', 'gmail', {});
    revalidatePath('/master');
    return backWithOk('ลบบัญชี Gmail ที่ใช้ส่งแล้ว');
  }
  const address = required(formData.get('gmailUser'), 'อีเมล Gmail', 200);
  const pass = required(formData.get('gmailPass'), 'App Password', 100).replace(/\s+/g, '');
  if (!parseEmails(address).length) throw new Error('อีเมล Gmail ไม่ถูกต้อง');
  // App Password ของ Google ยาว 16 ตัวอักษรเสมอ — รหัสผ่านบัญชีใช้ส่งผ่าน SMTP ไม่ได้
  if (!/^[a-z]{16}$/i.test(pass)) throw new Error('App Password ต้องเป็นตัวอักษร 16 ตัว (สร้างที่ myaccount.google.com/apppasswords)');
  await saveGmailSender(address, pass);
  await logActivity(user.id, 'SET_GMAIL_SENDER', 'SETTING', 'gmail', { address });
  revalidatePath('/master');
  return backWithOk(`บันทึกบัญชี Gmail ${address} แล้ว — กด "ทดสอบส่ง" ที่ Partner เพื่อลองส่งจริง`);
}

async function testPartnerImpl(formData: FormData) {
  const user = await requireActiveSession(['ADMIN']);
  const partner = await partnerById(required(formData.get('id'), 'Partner', 80));
  if (!partner) throw new Error('ไม่พบ Partner');
  const results = await testPartner(partner);
  if (!results.length) throw new Error('Partner นี้ยังไม่ได้ผูก Email หรือกลุ่ม LINE');
  await logActivity(user.id, 'TEST_PARTNER_CHANNELS', 'partners', partner.id, { results: describeResults(results) });
  return backWithOk(`ทดสอบส่งให้ ${partner.name} · ${describeResults(results)}`);
}

export async function saveGmail(formData: FormData) { return runAction(() => saveGmailImpl(formData)); }
export async function testPartnerChannels(formData: FormData) { return runAction(() => testPartnerImpl(formData)); }
