import { requireUserReady } from '@/lib/auth';
import { AccountDoFiles } from '@/components/AccountDoFiles';
import { parseBlTerms } from '@/lib/queries/invoice-print';
import {
  ACCOUNT_DO_FILE_LIMIT, DO_FILE_KINDS, listAccountDoFiles, type DoFileKind,
} from '@/lib/queries/account-do-files';

export const dynamic = 'force-dynamic';

/**
 * ฝ่ายบัญชี — ดึง Slip ค่าแลก DO และเอกสารอื่น ๆ ที่ MAY อัปไว้
 *
 * ค้นได้ด้วยเลข BL (วางหลายบรรทัด) · Job · Consignee · ชื่อไฟล์ และช่วงวันที่อัป
 * ติ๊กหลายใบแล้วดึงรวมเป็นไฟล์ภาพใน ZIP เดียว (PDF แปลงเป็น PNG ให้)
 */
export default async function AccountDoFilesPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireUserReady(['ACCOUNT']);
  const sp = await searchParams;
  const str = (v: string | string[] | undefined) => (typeof v === 'string' ? v : '');
  const search = str(sp.q);
  const from = str(sp.from);
  const to = str(sp.to);
  const kind: DoFileKind = DO_FILE_KINDS.some((k) => k.key === sp.kind) ? (sp.kind as DoFileKind) : 'all';

  const rows = await listAccountDoFiles({ search, kind, from, to });
  const terms = parseBlTerms(search);
  const missing = terms.length > 1
    ? terms.filter((t) => !rows.some((r) => (r.blNo ?? '').toUpperCase().includes(t.toUpperCase())))
    : [];

  const link = (k: DoFileKind) => {
    const p = new URLSearchParams();
    if (search) p.set('q', search);
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    if (k !== 'all') p.set('kind', k);
    const qs = p.toString();
    return `/account/do-files${qs ? `?${qs}` : ''}`;
  };

  return (
    <>
      <div className="page-head">
        <h1>ดึง Slip ค่าแลก DO</h1>
        <p>Slip และเอกสารแลก DO ที่ MAY อัปไว้ · ค้นหา แล้วติ๊กเลือก (หรือเลือกทั้งหมด) กดดึงรวมเป็นไฟล์ภาพครั้งเดียว</p>
      </div>

      <nav className="tabs" aria-label="ชนิดไฟล์">
        {DO_FILE_KINDS.map((k) => (
          <a key={k.key} href={link(k.key)} aria-current={k.key === kind ? 'page' : undefined}>{k.label}</a>
        ))}
      </nav>

      <form method="get" action="/account/do-files" className="bl-search acc-do-search">
        {kind !== 'all' ? <input type="hidden" name="kind" value={kind} /> : null}
        <label className="mini">
          <span>เลข BL / Job / Consignee / ชื่อไฟล์ (วางเลข BL ได้หลายบรรทัด)</span>
          <textarea
            name="q"
            rows={3}
            defaultValue={search}
            placeholder={'เช่น ONEYTYOGG3756600\nหรือวางเลข BL ทีละบรรทัด'}
          />
        </label>
        <div className="acc-do-dates">
          <label className="mini">
            <span>อัปตั้งแต่วันที่</span>
            <input type="date" name="from" defaultValue={from} />
          </label>
          <label className="mini">
            <span>ถึงวันที่</span>
            <input type="date" name="to" defaultValue={to} />
          </label>
        </div>
        <div className="bl-search-actions">
          <button className="button primary" type="submit">ค้นหา</button>
          {search || from || to ? <a className="button" href={kind === 'all' ? '/account/do-files' : `/account/do-files?kind=${kind}`}>ล้างคำค้น</a> : null}
        </div>
      </form>

      {missing.length ? (
        <p className="drawer-note warn">หาไม่เจอ {missing.length} เลข: {missing.join(' · ')}</p>
      ) : null}

      <p className="hint">
        {search || from || to ? `เจอ ${rows.length} ไฟล์` : `แสดง ${rows.length} ไฟล์ล่าสุด`}
        {rows.length >= ACCOUNT_DO_FILE_LIMIT ? ` (จำกัด ${ACCOUNT_DO_FILE_LIMIT} ไฟล์ กรุณาค้นให้แคบลง)` : ''}
      </p>

      <AccountDoFiles
        rows={rows.map((r) => ({ ...r, uploadedAt: (r.uploadedAt as Date).toISOString() }))}
      />
    </>
  );
}
