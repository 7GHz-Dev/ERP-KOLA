import assert from 'node:assert/strict';
import { PgDialect } from 'drizzle-orm/pg-core';
import { fahDoVesselQuery, vesselOptions } from '../src/lib/queries/jobs';

/**
 * ตรวจรายการเรือ/เที่ยวที่ใช้เป็นตัวเลือกในช่องกรองหน้า Upload InvDO
 *
 * อ่าน SQL ที่ประกอบออกมาตรง ๆ ไม่ต้องต่อฐานข้อมูลจริง
 *
 * จุดที่พลาดง่ายคือเงื่อนไขไม่ตรงกับที่ตารางใช้ แล้วรายการมีเที่ยวที่เลือกแล้ว
 * ตารางว่าง หรือขาดเที่ยวที่ยังมีงานค้างอยู่ ซึ่งดูจากหน้าจอไม่ออกว่าผิด
 * เพราะทั้งสองกรณีหน้าตาเหมือนใช้งานได้ปกติ
 */

const dialect = new PgDialect();

function sqlTest() {
  const surrender = /"surrender_status" (=|<>) \$(\d+)/;
  for (const view of ['cleared', 'uncleared', 'wait'] as const) {
    const { sql, params } = fahDoVesselQuery(view).toSQL();

    // เงื่อนไขต้องตรงกับ QUEUE.fahDo — AN ล่าสุดอนุมัติแล้ว ยังไม่ส่ง Partner และไม่ใช่งาน Other cargo
    assert.match(sql, /distinct on \("approvals"\."job_id"\)[\s\S]*"requested_at" desc/, 'ต้องยึดการอนุมัติล่าสุด');
    assert.match(sql, /"latest_an"\."status" = /, 'ต้องเป็นงานที่ AN อนุมัติแล้ว');
    assert.ok(params.includes('APPROVED'));
    assert.match(sql, /not exists[\s\S]*do_handoffs/i, 'ต้องเอาเฉพาะที่ยังไม่ส่ง Partner');
    assert.match(sql, /upper\(ot\.code\) in/, 'งาน MO / TO ไม่อยู่ในคิวนี้');
    assert.match(sql, /"is_archived" = /, 'งานที่เก็บเข้ากรุแล้วต้องไม่นับ');
    // <> '' ตัดทั้งชื่อว่างและ null
    assert.match(sql, /"vessel" <> /, 'ต้องตัดงานที่ไม่มีชื่อเรือ');
    assert.match(sql, /group by "jobs"\."vessel", "jobs"\."voyage"/, 'นับแยกตามเรือและเที่ยว');

    // แท็บ "Surrender แล้ว" = เคลียร์แล้วเท่านั้น · "รอ Surrender" = ที่เหลือทั้งหมด · wait = ไม่แยก
    const m = surrender.exec(sql);
    assert.equal(m?.[1], { cleared: '=', uncleared: '<>', wait: undefined }[view], `เงื่อนไข Surrender ของ ${view}`);
    if (m) assert.equal(params[Number(m[2]) - 1], 'CLEARED');
  }
  console.log('PASS: เงื่อนไขรายการเรือตรงกับคิวของตาราง แยกตามสถานะ Surrender');
}

function shapeTest() {
  const result = vesselOptions([
    { vessel: 'BANGKOK BRIDGE', voyage: '0518W', count: 8 },
    { vessel: 'SHUN LONG', voyage: null, count: 2 },
  ]);

  assert.equal(result.length, 2);

  /*
   * ป้ายที่แสดงใช้ " / " ให้ตรงกับคอลัมน์ในตาราง คนจะได้เทียบได้ว่าเลือกตรงกับแถวไหน
   * ส่วนค่าที่ส่งเข้าช่องค้นหาใช้เว้นวรรคเฉย ๆ ตัวคั่นไม่สำคัญเพราะฝั่ง SQL
   * ตัดอักขระที่ไม่ใช่ตัวอักษรหรือตัวเลขทิ้งก่อนเทียบอยู่แล้ว
   */
  assert.equal(result[0].label, 'BANGKOK BRIDGE / 0518W');
  assert.equal(result[0].value, 'BANGKOK BRIDGE 0518W');
  assert.equal(result[0].count, 8);

  // งานที่ไม่มีเที่ยวเรือต้องยังเป็นตัวเลือกได้ ไม่ใช่ได้ป้ายที่มีตัวคั่นห้อยอยู่
  assert.equal(result[1].label, 'SHUN LONG', 'ไม่มีเที่ยว ต้องไม่มีตัวคั่นห้อยท้าย');
  assert.equal(result[1].value, 'SHUN LONG');

  console.log('PASS: ป้ายกับค่าที่ส่งเข้าช่องค้นหาถูกต้อง รวมงานที่ไม่มีเที่ยวเรือ');
}

async function roundTripTest() {
  /*
   * ค่าที่ dropdown ส่งออกไป ต้องกรองเจองานของเที่ยวนั้นจริง
   *
   * สองฝั่งนี้เขียนคนละที่ (รายการตัวเลือกกับเงื่อนไขค้นหา) ถ้าใครแก้ฝั่งเดียว
   * จะได้ตัวเลือกที่กดแล้วตารางว่าง ซึ่งเป็นอาการที่หาต้นเหตุยาก
   */
  const result = vesselOptions([
    { vessel: 'BANGKOK BRIDGE', voyage: '0518W', count: 8 },
  ]);
  const { searchCondition } = await import('../src/lib/queries/jobs');
  const condition = searchCondition('vessel', result[0].value);
  assert.ok(condition, 'ค่าจาก dropdown ต้องสร้างเงื่อนไขค้นหาได้');

  const q = dialect.sqlToQuery(condition!);
  // ค่าที่ไปถึง SQL ต้องเป็นชื่อเรือต่อเที่ยวที่ตัดตัวคั่นแล้ว
  assert.deepEqual(q.params, ['%BANGKOKBRIDGE0518W%'],
    'ค่าจาก dropdown ต้องกรองเจองานของเที่ยวนั้น');

  console.log('PASS: ค่าจาก dropdown ใช้กับเงื่อนไขค้นหาได้ตรงกัน');
}

async function main() {
  sqlTest();
  shapeTest();
  await roundTripTest();
  console.log('\nทั้งหมดผ่าน');
}

main().catch((e) => { console.error('ล้มเหลว:', e); process.exit(1); });
