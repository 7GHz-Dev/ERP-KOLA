import assert from 'node:assert/strict';
import { COPY_HEADERS, copyRows, toTsv } from '../src/lib/transport-request/copy-table';
import type { SentRow } from '../src/lib/transport-request/sent';

/**
 * ตารางคัดลอกลงชีต (หน้า /tr/<ชุดที่ส่ง>) — ตู้ละแถว คอลัมน์ตามชีตของ SHIPME
 * น้ำหนักตามเอกสาร = น้ำหนักรวมของ BL ใส่ซ้ำทุกตู้ · น้ำหนักจริงเว้นว่างให้กรอกเอง
 */
const sent = (over: Partial<SentRow> = {}): SentRow => ({
  blKey: 'AMP0567290', bl: 'AMP0567290', source: 'MAESOT FREEZONE', transportDate: '2026-12-03', eta: '', customer: 'FAISAL',
  containers: ['ECMU5666379', 'GAOU7932297'], quantity: 2, vessel: '', vesselName: '', port: 'SIAM COMMERCIAL', jobId: 'J1',
  sentAt: '', sentBy: 'MAY', ...over,
});

assert.deepEqual(COPY_HEADERS, ['Customer Name', 'BL no. / Booking No.', 'เลขตู้', 'น้ำหนักตามเอกสาร (Kg.)', 'น้ำหนักจริง (Kg.)', 'เลขท่าเรือ']);

const rows = copyRows([sent(), sent({ blKey: 'YHLCK2081', bl: 'YHLCK2081', customer: 'SALIM', containers: [], quantity: 0, port: '', jobId: null })],
  new Map([['J1', 55896]]));
assert.deepEqual(rows, [
  { customer: 'FAISAL', bl: 'AMP0567290', container: 'ECMU5666379', docWeight: 55896, port: 'SIAM COMMERCIAL' },
  { customer: 'FAISAL', bl: 'AMP0567290', container: 'GAOU7932297', docWeight: 55896, port: 'SIAM COMMERCIAL' },
  { customer: 'SALIM', bl: 'YHLCK2081', container: '', docWeight: null, port: '' },
], 'น้ำหนักรวมทุกตู้ · ไม่มีเลขตู้ = 1 แถว · ไม่พบงาน KOLA = น้ำหนักว่าง');

assert.equal(toTsv(rows.slice(0, 1)), 'FAISAL\tAMP0567290\tECMU5666379\t55896\t\tSIAM COMMERCIAL', 'คัดลอกต่อท้ายชีต — ไม่มีหัวตาราง ตัวเลขไม่มีจุลภาค');
assert.ok(toTsv(rows.slice(0, 1), true).startsWith('Customer Name\tBL no. / Booking No.\t'), 'เลือกใส่หัวตารางได้');
assert.equal(toTsv([{ customer: '=HYPERLINK("x")\tA', bl: 'B\nC', container: '', docWeight: null, port: '' }]), "'=HYPERLINK(\"x\") A\tB C\t\t\t\t",
  'กันสูตรในชีต · tab / ขึ้นบรรทัดในค่าไม่ทำให้คอลัมน์เลื่อน');

console.log('transport-copy: PASS');
