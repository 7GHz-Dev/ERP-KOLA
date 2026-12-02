import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

/**
 * แถบ ส่งแลก DO แล้ว → DO Complete (สายเรืออนุมัติแล้ว) — เลือกได้หลายรายการ · ย้อนกลับได้
 * เฉพาะ ANN · ต้องส่งแลกแล้วก่อน · ทุกงานมีประวัติ + บันทึกการทำงานของตัวเอง
 */
async function main() {
  let allowed = true;
  let writes: any[] = [];
  let transactions = 0;
  const jobsTable = { id: 'id' };
  let records: any[] = [];
  const mocks: Record<string, unknown> = {
    'next/cache': { revalidatePath: () => {} },
    'drizzle-orm': { eq: (...args: unknown[]) => args, inArray: (...args: unknown[]) => args },
    '@/db/schema': { jobs: jobsTable, activityLog: 'log', statusHistory: 'history' },
    '@/lib/auth': { requireActiveSession: async (roles: string[]) => {
      assert.deepEqual(roles, ['ANN']); if (!allowed) throw new Error('FORBIDDEN'); return { id: 'ANN-1' };
    } },
    './common': { newId: () => 'TEST-ID' },
    '@/db': { db: { transaction: async (work: any) => {
      transactions++;
      const pending: any[] = [];
      await work({
        select: () => ({ from: () => ({ where: () => ({ orderBy: () => ({ for: async () => records }) }) }) }),
        update: () => ({ set: (value: any) => ({ where: async (condition: any) => pending.push({ type: 'update', id: condition[1], value }) }) }),
        insert: (type: string) => ({ values: async (value: any) => pending.push({ type, value }) }),
      });
      writes.push(...pending);
    } } },
  };
  const code = ts.transpileModule(readFileSync('src/lib/actions/do-complete-batch.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports: any = {};
  new Function('require', 'exports', code)((name: string) => {
    if (!(name in mocks)) throw new Error(`Unexpected dependency ${name}`);
    return mocks[name];
  }, exports);
  const approve = exports.markDoCompleteBatch;
  const undo = exports.undoDoCompleteBatch;
  const initial = { error: '', message: '' };
  const data = new FormData(); data.append('jobId', 'A'); data.append('jobId', 'B');
  const sentAt = new Date('2026-12-01T03:00:00Z');
  const fresh = () => [
    { id: 'A', jobNo: 'JOB-A', status: 'READY', doExchangedAt: sentAt },
    { id: 'B', jobNo: 'JOB-B', status: 'READY', doExchangedAt: sentAt },
  ];

  // ---- อนุมัติ ----
  records = fresh();
  allowed = false;
  assert.equal((await approve(initial, data)).error, 'FORBIDDEN');
  assert.equal(transactions, 0);
  allowed = true;
  assert.ok((await approve(initial, new FormData())).error, 'ไม่ได้เลือก = ไม่ทำ');
  const twice = new FormData(); twice.append('jobId', 'A'); twice.append('jobId', 'A');
  assert.ok((await approve(initial, twice)).error, 'เลือกซ้ำ = ไม่ทำ');

  records = [fresh()[0]];
  assert.match((await approve(initial, data)).error, /ไม่พบ JOB/);
  records = fresh(); records[1].doExchangedAt = null;
  assert.match((await approve(initial, data)).error, /JOB-B.*ยังไม่ได้ส่งแลก DO/);
  records = fresh(); records[1].doCompletedAt = new Date();
  assert.match((await approve(initial, data)).error, /JOB-B.*DO Complete ไปแล้ว/);
  records = fresh(); records[1].isArchived = true;
  assert.match((await approve(initial, data)).error, /ปิดการใช้งาน/);
  assert.equal(writes.length, 0, 'ผิดรายการเดียว ไม่บันทึกสักรายการ');

  records = fresh();
  const ok = await approve(initial, data);
  assert.equal(ok.error, '');
  assert.match(ok.message, /2 รายการ/);
  const updates = writes.filter((w) => w.type === 'update');
  assert.deepEqual(updates.map((w) => [w.id, w.value.doCompletedBy]), [['A', 'ANN-1'], ['B', 'ANN-1']]);
  assert.ok(updates.every((w) => w.value.doCompletedAt instanceof Date));
  assert.deepEqual(writes.filter((w) => w.type === 'history').map((w) => w.value.toStatus), ['DO_COMPLETE', 'DO_COMPLETE']);
  assert.deepEqual(writes.filter((w) => w.type === 'log').map((w) => w.value.action), ['MARK_DO_COMPLETE', 'MARK_DO_COMPLETE']);

  // ---- ย้อนกลับไป ส่งแลก DO แล้ว ----
  writes = [];
  records = fresh();
  assert.match((await undo(initial, data)).error, /JOB-A.*ยังไม่ได้ DO Complete/);
  assert.equal(writes.length, 0);
  records = fresh().map((r) => ({ ...r, doCompletedAt: new Date(), doCompletedBy: 'ANN-1' }));
  const back = await undo(initial, data);
  assert.equal(back.error, '');
  assert.deepEqual(writes.filter((w) => w.type === 'update').map((w) => [w.id, w.value.doCompletedAt, w.value.doCompletedBy]),
    [['A', null, null], ['B', null, null]]);
  assert.deepEqual(writes.filter((w) => w.type === 'log').map((w) => w.value.action), ['UNDO_DO_COMPLETE', 'UNDO_DO_COMPLETE']);

  console.log('do-complete-batch: PASS');
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
