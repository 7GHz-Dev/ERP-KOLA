/**
 * หน้ากลางแพลนลากตู้ — ทดสอบชั้นฐานข้อมูล (hub-store.ts + sent-store.recordChanges) กับฐานข้อมูลจริง
 * สร้างแถวทดสอบของตัวเอง (BL ขึ้นต้น ZZHUB) แล้วลบทิ้งตอนจบ · ไม่เรียก SHIPME / TTN / Web push
 *
 * เขียนฐานข้อมูลจริง จึงต้องตั้ง PLAN_HUB_TEST_DB=1 และชี้ DATABASE_URL ไปฐานทดสอบเอง (ไม่อยู่ใน test:transport):
 *   DATABASE_URL=<ฐานทดสอบ> PLAN_HUB_TEST_DB=1 npx tsx --tsconfig tsconfig.json scripts/test-plan-hub.ts
 */
import assert from 'node:assert/strict';
import { like, eq } from 'drizzle-orm';

if (process.env.PLAN_HUB_TEST_DB !== '1') {
  console.error('ข้าม: ตั้ง PLAN_HUB_TEST_DB=1 และ DATABASE_URL ของฐานทดสอบก่อน (สคริปต์นี้เขียนฐานข้อมูล)');
  process.exit(1);
}

const BY = 'ZZHUB-TEST';

async function main() {
  const { db } = await import('../src/db');
  const { planHubState, shipmeTransportChanges, shipmeTransportSent, transportRounds } = await import('../src/db/schema');
  const { cancelChanges, confirmChanges, planIntake, planJobDrift } = await import('../src/lib/transport-request/hub');
  const store = await import('../src/lib/transport-request/hub-store');
  const { recordChanges, StaleStatusError } = await import('../src/lib/transport-request/sent-store');
  type Row = import('../src/lib/transport-request/parse').TrPreviewRow;

  const row = (bl: string, over: Partial<Row> = {}): Row => ({
    line: 1, eta: '2026-12-08', kind: '', transportDate: '2026-12-10', customer: 'ZZHUB CO.', quantity: 1, bl,
    containers: [`${bl.slice(0, 4)}1111111`], vessel: 'CNC', vesselName: 'CNC SATURN', port: 'A0', source: 'TRANSIT',
    destination: 'ท่า 18 แม่สอด', sheetCustomer: 'AOM', weightKg: 40180,
    jobId: null, jobNo: null, doComplete: null, warnings: [], error: '', ...over,
  });
  const clean = async () => {
    await db.delete(shipmeTransportSent).where(like(shipmeTransportSent.blKey, 'ZZHUB%'));
    await db.delete(shipmeTransportChanges).where(like(shipmeTransportChanges.bl, 'ZZHUB%'));
    await db.delete(transportRounds).where(eq(transportRounds.by, BY));
  };
  const get = async (key: string) => (await store.hubByKeys([key])).get(key);
  const rounds = async () => (await db.select({ id: transportRounds.batchId }).from(transportRounds).where(eq(transportRounds.by, BY))).length;
  const confirm = async (...keys: string[]) => {
    const c = confirmChanges([...(await store.hubByKeys(keys)).values()]);
    return recordChanges(c.changes, c.merged, BY);
  };

  await clean();
  try {
    // ---- เมนูส่ง → Waiting (จำ CUSTOMER / WEIGHT / ปลายทาง) ----
    await store.applyIntake(planIntake([row('ZZHUBA'), row('ZZHUBB', { line: 2 }), row('ZZHUBC', { line: 3 })], new Map(), []), BY);
    const a0 = await get('ZZHUBA');
    assert.deepEqual([a0?.status, a0?.destination, a0?.sheetCustomer, a0?.weightKg, a0?.sentBy], ['waiting', 'ท่า 18 แม่สอด', 'AOM', '40180', BY]);
    assert.equal((await store.hubOnDate('2026-12-10')).filter((r) => r.blKey.startsWith('ZZHUB')).length, 3);

    // ---- Waiting: ชีตเปลี่ยน = แก้ค่าทันที ----
    await store.applyIntake(planIntake([row('ZZHUBC', { port: 'KERRY' })], await store.hubByKeys(['ZZHUBC']), []), BY);
    assert.deepEqual([(await get('ZZHUBC'))?.port, (await get('ZZHUBC'))?.status], ['KERRY', 'waiting']);

    // ---- Confirm → Confirmed + 1 รอบ ----
    const batch1 = await confirm('ZZHUBA');
    assert.match(batch1, /^TRB-/);
    assert.equal((await get('ZZHUBA'))?.status, 'confirmed');
    assert.equal(await rounds(), 1);

    // ---- Review Focus 1: กด Confirm ซ้ำด้วยข้อมูลเก่า → ปฏิเสธ ไม่เกิดรอบที่สอง ----
    const stale = confirmChanges([a0!]);
    await assert.rejects(() => recordChanges(stale.changes, stale.merged, BY), StaleStatusError);
    assert.equal(await rounds(), 1);
    // สองคนกดพร้อมกัน → สำเร็จคนเดียว
    const b0 = confirmChanges([(await get('ZZHUBB'))!]);
    const both = await Promise.allSettled([recordChanges(b0.changes, b0.merged, BY), recordChanges(b0.changes, b0.merged, BY)]);
    assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    assert.equal(await rounds(), 2);

    // ---- Confirmed: ชีตเปลี่ยน = แก้ไขรอคอนเฟิร์ม (ค่าของแถวคงเดิม) ----
    await store.applyIntake(planIntake([row('ZZHUBA', { port: 'B4' })], await store.hubByKeys(['ZZHUBA']), []), BY);
    const a1 = await get('ZZHUBA');
    assert.deepEqual([a1?.port, a1?.pending?.fields, a1?.pending?.by], ['A0', { port: ['A0', 'B4'] }, BY]);
    // ชีตกลับมาเท่าเดิม → ล้าง
    await store.applyIntake(planIntake([row('ZZHUBA')], await store.hubByKeys(['ZZHUBA']), []), BY);
    assert.equal((await get('ZZHUBA'))?.pending, null);

    // ---- งาน KOLA เปลี่ยนเลข BL ของ Confirmed → รอคอนเฟิร์ม · Confirm แล้วแถวย้ายไปเลขใหม่ ----
    await db.update(shipmeTransportSent).set({ jobId: 'ZZHUB-JOB' }).where(eq(shipmeTransportSent.blKey, 'ZZHUBA'));
    await store.applyIntake(planJobDrift(await store.hubByJobIds(['ZZHUB-JOB']), new Map([['ZZHUB-JOB', { blNo: 'ZZHUBAX', containers: ['ZZHU1111111'] }]])), BY);
    assert.deepEqual((await get('ZZHUBA'))?.pending?.fields, { bl: ['ZZHUBA', 'ZZHUBAX'] });
    // เมนูส่งมาด้วยเลขใหม่ (เลขของงาน KOLA) → ต้องเจอแถวเดิมจากงานเดียวกัน
    const found = await store.hubForRows([{ bl: 'ZZHUBAX', jobId: 'ZZHUB-JOB' }]);
    assert.deepEqual([...found.keys()], ['ZZHUBA']);
    // ไม่รู้งาน (BL ที่ติ๊กลดออก ส่งมาแต่เลข) ก็ต้องเจอจากเลขใหม่ของการแก้ไขที่รอ
    assert.deepEqual([...(await store.hubForRows([{ bl: 'ZZHUBAX', jobId: null }])).keys()], ['ZZHUBA']);
    await confirm('ZZHUBA');
    assert.equal(await get('ZZHUBA'), undefined);
    const ax = await get('ZZHUBAX');
    assert.deepEqual([ax?.status, ax?.bl, ax?.pending], ['confirmed', 'ZZHUBAX', null]);

    // ---- ติ๊กลดออก: Confirmed ติดป้าย · กลับมาในชีต = เอาป้ายออก ----
    await store.applyIntake(planIntake([], await store.hubByKeys(['ZZHUBAX']), ['ZZHUBAX']), BY);
    assert.equal((await get('ZZHUBAX'))?.missing, true);
    await store.applyIntake(planIntake([row('ZZHUBAX')], await store.hubByKeys(['ZZHUBAX']), []), BY);
    assert.equal((await get('ZZHUBAX'))?.missing, false);

    // ---- ขอยกเลิก: แถวยังอยู่ (Request Cancellation) + เหตุผล + รอบ ----
    const cancel = cancelChanges([(await get('ZZHUBAX'))!]);
    const cancelBatch = await recordChanges(cancel.changes, [], BY, { shipme: [], ttn: [] }, { reason: 'ลูกค้าเลื่อน' });
    const cx = await get('ZZHUBAX');
    assert.deepEqual([cx?.status, cx?.cancelReason, cx?.cancelBatchId], ['cancel_requested', 'ลูกค้าเลื่อน', cancelBatch]);
    // ขอยกเลิกซ้ำ → ปฏิเสธ
    await assert.rejects(() => recordChanges(cancel.changes, [], BY, { shipme: [], ttn: [] }), StaleStatusError);
    // ปลายทางยังไม่รับทราบ → ยังไม่ลบ
    await db.update(transportRounds).set({ shipmeState: 'pending' }).where(eq(transportRounds.batchId, cancelBatch));
    assert.equal((await store.settleCancels()).some((r) => r.blKey === 'ZZHUBAX'), false);
    assert.equal((await get('ZZHUBAX'))?.status, 'cancel_requested');
    // รับทราบครบ (TTN ไม่เคยได้ = none) → ลบ
    await db.update(transportRounds).set({ shipmeState: 'acked' }).where(eq(transportRounds.batchId, cancelBatch));
    assert.deepEqual((await store.settleCancels()).filter((r) => r.blKey.startsWith('ZZHUB')).map((r) => r.blKey), ['ZZHUBAX']);
    assert.equal(await get('ZZHUBAX'), undefined);

    // ---- ลบ: ได้เฉพาะ Waiting ----
    const gone = await store.deleteWaiting(['ZZHUBC', 'ZZHUBB']);
    assert.deepEqual(gone.map((r) => r.blKey), ['ZZHUBC']);
    assert.equal((await get('ZZHUBB'))?.status, 'confirmed');

    // ---- Waiting ที่งาน KOLA เปลี่ยนเลข BL → ย้ายคีย์ทันที ----
    await store.applyIntake(planIntake([row('ZZHUBD', { jobId: 'ZZHUB-JOB2' })], new Map(), []), BY);
    await store.applyIntake(planJobDrift(await store.hubByJobIds(['ZZHUB-JOB2']), new Map([['ZZHUB-JOB2', { blNo: 'ZZHUBDX', containers: ['ZZHU1111111'] }]])), BY);
    assert.equal(await get('ZZHUBD'), undefined);
    assert.equal((await get('ZZHUBDX'))?.status, 'waiting');

    // ---- หน้ากลาง: วันก่อน from ไม่มา · แถวที่มีการแก้ไขรอย้ายเข้าช่วงยังมา ----
    assert.equal((await store.hubFrom('2026-12-11')).some((r) => r.blKey.startsWith('ZZHUB')), false);
    await store.applyIntake(planIntake([row('ZZHUBB', { transportDate: '2026-12-12' })], await store.hubByKeys(['ZZHUBB']), []), BY);
    assert.deepEqual((await store.hubFrom('2026-12-11')).filter((r) => r.blKey.startsWith('ZZHUB')).map((r) => r.blKey), ['ZZHUBB']);

    // ---- เมนูส่งหา BL ที่หายจากชีต: ใช้วันของค่าปัจจุบัน (การแก้ไขที่รอย้ายวันแล้ว = อยู่วันใหม่) · ไม่รวมที่ติดป้ายไม่อยู่ในชีตแล้ว ----
    {
      const live = async (d: string) => store.hubLiveOnDate(d);
      const on = async (d: string) => (await live(d)).sent.filter((r) => r.blKey.startsWith('ZZHUB')).map((r) => r.blKey).sort();
      assert.deepEqual((await live('2026-12-12')).marks.ZZHUBB, { status: 'confirmed', pending: true, missing: false });
      assert.deepEqual(await on('2026-12-12'), ['ZZHUBB']);
      await store.applyIntake(planIntake([row('ZZHUBF')], new Map(), []), BY);
      await confirm('ZZHUBF');
      assert.deepEqual(await on('2026-12-10'), ['ZZHUBDX', 'ZZHUBF'], 'ZZHUBB ย้ายไป 12/12 แล้ว (รอคอนเฟิร์ม) ไม่นับเป็นของ 10/12');
      await store.applyIntake(planIntake([], await store.hubByKeys(['ZZHUBF']), ['ZZHUBF']), BY);
      assert.equal((await get('ZZHUBF'))?.missing, true);
      assert.deepEqual(await on('2026-12-10'), ['ZZHUBDX'], 'ติดป้ายไม่อยู่ในชีตแล้ว = ไม่เสนอให้ลดซ้ำ');
    }

    // ---- ข้อมูลของหน้ากลาง: แถว + รอบล่าสุดของ BL (สถานะที่ปลายทาง) ----
    {
      const mine = (await store.hubBoard('2026-12-09')).map((d) => ({ date: d.date, items: d.items.filter((i) => i.blKey.startsWith('ZZHUB')), notes: d.notes.filter((n) => n.startsWith('ZZHUB')) }));
      const d10 = mine.find((d) => d.date === '2026-12-10')!, d12 = mine.find((d) => d.date === '2026-12-12')!;
      assert.deepEqual(d10.items.map((i) => [i.blKey, i.status, i.moveTo, i.missing]), [
        ['ZZHUBB', 'confirmed', '2026-12-12', false], ['ZZHUBDX', 'waiting', '', false], ['ZZHUBF', 'confirmed', '', true]]);
      assert.deepEqual(d12.notes, ['ZZHUBB ขอเลื่อนมาจาก 10/12 · รอคอนเฟิร์ม']);
      // ปลายทางรับรอบของ ZZHUBF แล้ว (SHIPME รอรับทราบ) → ป้ายสถานะที่ปลายทางขึ้นตามรอบล่าสุดของ BL นั้น
      const [{ batchId }] = await db.select({ batchId: shipmeTransportChanges.batchId }).from(shipmeTransportChanges).where(eq(shipmeTransportChanges.bl, 'ZZHUBF'));
      await db.update(transportRounds).set({ shipmeState: 'pending' }).where(eq(transportRounds.batchId, batchId));
      const f = (await store.hubBoard('2026-12-09')).flatMap((d) => d.items).find((i) => i.blKey === 'ZZHUBF')!;
      assert.deepEqual([f.dests, f.destination, f.pic, f.weightKg], [['SHIPME ⏳'], 'ท่า 18 แม่สอด', 'AOM', 40180]);
    }

    // ---- ปุ่มของหน้ากลาง (hub-actions): Confirm / ลบ / Request Cancellation ----
    {
      const act = await import('../src/lib/transport-request/hub-actions');
      await store.applyIntake(planIntake([row('ZZHUBG'), row('ZZHUBH', { line: 2 })], new Map(), []), BY);
      const c1 = await act.confirmHub(['ZZHUBG', 'zz-hub-nope'], BY);
      assert.deepEqual(c1, { ok: true, done: 1, skipped: [{ bl: 'ZZHUBNOPE', reason: 'ไม่พบในหน้ากลาง (อาจถูกลบไปแล้ว)' }], notes: [] });
      assert.equal((await get('ZZHUBG'))?.status, 'confirmed');
      const n = await rounds();
      const c2 = await act.confirmHub(['ZZHUBG'], BY);
      assert.deepEqual([c2.ok && c2.done, c2.ok && c2.skipped, await rounds()], [0, [{ bl: 'ZZHUBG', reason: 'Confirmed แล้ว ไม่มีการแก้ไขที่รอ' }], n], 'กดซ้ำไม่เกิดรอบใหม่');
      const d1 = await act.deleteHub(['ZZHUBH', 'ZZHUBG'], BY);
      assert.deepEqual(d1, { ok: true, done: 1, skipped: [{ bl: 'ZZHUBG', reason: 'Confirm แล้ว — ต้องกด Request Cancellation' }], notes: [] });
      assert.equal(await get('ZZHUBH'), undefined);
      const x1 = await act.cancelHub(['ZZHUBG'], '  ลูกค้า   เลื่อน  ', BY);
      assert.deepEqual([x1.ok && x1.done, await rounds()], [1, n + 1]);
      const g = await get('ZZHUBG');
      assert.deepEqual([g?.status, g?.cancelReason], ['cancel_requested', 'ลูกค้า เลื่อน']);
      const x2 = await act.cancelHub(['ZZHUBG'], '', BY);
      assert.deepEqual([x2.ok && x2.done, x2.ok && x2.skipped], [0, [{ bl: 'ZZHUBG', reason: 'ขอยกเลิกไปแล้ว' }]]);
      const c3 = await act.confirmHub(['ZZHUBG'], BY);
      assert.deepEqual([c3.ok && c3.done, c3.ok && c3.skipped[0]?.reason], [0, 'ขอยกเลิกอยู่ — รอปลายทางยืนยัน']);
      assert.deepEqual(await act.confirmHub([], BY), { ok: false, detail: 'ยังไม่ได้เลือก BL' });
    }

    // ---- syncRounds: ในช่วงเว้นระยะไม่ทำอะไร · พ้นช่วง = BL ที่ขอยกเลิกและปลายทางไม่มีรายการค้างถูกลบออก ----
    {
      const { syncRounds } = await import('../src/lib/transport-request/hub-sync');
      await store.applyIntake(planIntake([row('ZZHUBE')], new Map(), []), BY);
      await confirm('ZZHUBE');
      const cc = cancelChanges([...(await store.hubByKeys(['ZZHUBE'])).values()]);
      await recordChanges(cc.changes, [], BY, undefined, { reason: 'ทดสอบ' });
      assert.equal((await get('ZZHUBE'))?.status, 'cancel_requested');
      await db.update(planHubState).set({ syncedAt: new Date() }).where(eq(planHubState.id, 1));
      await syncRounds({ minSeconds: 600 });
      assert.equal((await get('ZZHUBE'))?.status, 'cancel_requested', 'เพิ่งตามไป = ข้าม');
      await db.update(planHubState).set({ syncedAt: new Date(0) }).where(eq(planHubState.id, 1));
      await syncRounds({ minSeconds: 600 });
      assert.equal(await get('ZZHUBE'), undefined, 'พ้นช่วงเว้นระยะ = ตามและลบ BL ที่ยกเลิกครบ');
      const [st] = await db.select().from(planHubState).where(eq(planHubState.id, 1));
      assert.ok(Date.now() - st.syncedAt.getTime() < 60_000, 'จำเวลาที่ตามล่าสุด');
    }

    console.log('plan-hub (db): PASS');
  } finally {
    await clean();
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
