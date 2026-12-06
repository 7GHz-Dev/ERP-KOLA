import { sql } from 'drizzle-orm';
import { jobs } from '@/db/schema';
import { requireUserReady } from '@/lib/auth';
import { readParams } from '@/lib/columns';
import { JobTable } from '@/components/JobTable';
import { BulkBar } from '@/components/BulkBar';
import { haulColumns } from '@/components/HaulTable';
import { sendTtnTest } from '@/lib/actions/ttn-test';
import { haulRiskOf } from '@/lib/haul-risk';
import { ttnConfigured } from '@/lib/ttn';
import { etaInPeriod, etaPeriodCounts, listJobs, notPartnerRelease } from '@/lib/queries/jobs';
import { haulSummaries } from '@/lib/queries/haul';
import { sheetRowClass } from '@/lib/register-sheet';
import { PeriodFilter } from '@/components/PeriodFilter';
import { periodParams, readPeriod } from '@/lib/eta-period';

export const dynamic = 'force-dynamic';

const BASE = '/nam/ttn-test';
const SEARCH_KEYS = [
  'person', 'jobType', 'shipper', 'blNo', 'container', 'vessel', 'voyage', 'refNo', 'entryNo', 'consignee', 'notify',
];
// งานที่มีรายการตู้ทุกงาน (ไม่ต้องรอส่ง Partner เหมือนหน้าสั่งลากจริง) · งาน MUO Partner ลากเอง ไม่ส่ง TTN
const TESTABLE = () => [
  notPartnerRelease(jobs.jobTypeId),
  sql`exists (select 1 from containers c where c.job_id = ${jobs.id})`,
];

/**
 * Head Officer — ทดสอบส่งแพลนลากตู้เข้า ERP TTN (ชั่วคราว) · สเปก: docs/TTN-TEST-PLAN.md
 *
 * หน้าตาเดียวกับ Transport Request (/nam/haul) แต่ปุ่มส่งเป็น "งานทดสอบ" เข้า TTN อย่างเดียว
 * ไม่บันทึกแพลนฝั่ง KOLA — คอลัมน์สถานะจึงยังเป็นของการสั่งลากจริง ไม่เปลี่ยนตามการทดสอบ
 */
export default async function TtnTestPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireUserReady(['NAMKANG']);
  const { one, search, sortBy, sortDir, carry } = readParams(await searchParams, SEARCH_KEYS);
  const sort = sortBy ?? 'eta';
  const dir = sortBy ? sortDir : 'desc';

  const period = readPeriod(one('year'), one('month'));
  const baseCarry = { ...carry };
  Object.assign(carry, periodParams(period));

  const [{ rows, total }, periods] = await Promise.all([
    listJobs({ where: () => [...TESTABLE(), etaInPeriod(period)], search, sortBy: sort, sortDir: dir }),
    etaPeriodCounts(TESTABLE),
  ]);
  const summaries = await haulSummaries(rows.map((r) => r.id));
  const risks = Object.fromEntries(rows.map((r) => [r.id, haulRiskOf(r)]));

  return (
    <>
      <div className="page-head">
        <h1>ทดสอบส่งแพลน → ERP TTN <span className="badge neutral">ชั่วคราว</span></h1>
        <p>
          ติ๊กงาน → เลือกวันลาก → <b>ส่งทดสอบ</b> = ส่งทุกตู้ของงานเข้า ERP TTN เป็น<b>งานทดสอบ</b> (ไปที่หน้า Sale KOLA ของ TTN ติดป้าย &quot;ทดสอบ&quot;)
          · <b>ไม่บันทึกแพลนใน KOLA</b> ไม่แจ้ง MAY / LINE / SHIPME · สั่งลากจริงยังทำที่เมนู Transport Request ตามเดิม
        </p>
      </div>
      {!ttnConfigured() ? (
        <div className="notice">ยังไม่ได้ตั้งค่าการเชื่อม ERP TTN (TTN_SUPABASE_URL / TTN_SUPABASE_ANON_KEY / TTN_INBOUND_KEY) — ยังส่งทดสอบไม่ได้</div>
      ) : null}
      <PeriodFilter basePath={BASE} carry={baseCarry} period={period} counts={periods} />

      <BulkBar
        action={sendTtnTest}
        idName="jobIds"
        dateField={{ name: 'haulDate', label: 'วันลากตู้ (ทดสอบ)' }}
        dateRisks={risks}
        label="🧪 ส่งทดสอบ {n} งาน → ERP TTN"
        confirmText={'ส่ง {n} งาน (ทุกตู้ของงาน) วันลาก {date} เข้า ERP TTN เป็นงานทดสอบใช่ไหม\n\nไม่บันทึกแพลนใน KOLA และไม่แจ้งใคร'}
      >
        <JobTable
          basePath={BASE}
          columns={haulColumns('wait', summaries, true)}
          rows={rows}
          total={total}
          carry={carry}
          sortBy={sort}
          sortDir={dir}
          empty="ไม่มีงานที่มีรายการตู้ในช่วงนี้"
          hint="สถานะในตาราง = การสั่งลากจริง (ไม่เปลี่ยนเมื่อส่งทดสอบ) · ส่งงานเดิมซ้ำ = อัปเดตงานทดสอบเดิมที่ TTN"
          rowClass={sheetRowClass}
          tableClassName="sheet-table"
        />
      </BulkBar>
    </>
  );
}
