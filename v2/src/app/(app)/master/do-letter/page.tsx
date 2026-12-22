import Link from 'next/link';
import { requireUserReady } from '@/lib/auth';
import { masterCounts } from '@/lib/queries/master';
import {
  DO_LETTER_GROUPS, EVERGREEN, LETTER_COMPANIES, SHIPPING_LINES, YANG_MING,
  blockCode, blockParts, blocksFor, fieldsFor, lineKey, loadDoLetterForm,
  signKey, signNameKey, stampKey, stampNameKey,
} from '@/lib/do-letter';
import { FormPreviewPane } from '@/components/FormPreviewPane';
import { DO_LETTER_MENU_KEY, MasterMenu } from '@/components/MasterMenu';
import {
  removeDoLetterAsset, saveDoLetterForm, uploadDoLetterAsset,
} from '@/lib/actions/do-letter';

export const dynamic = 'force-dynamic';

/**
 * หน้าตั้งค่าจดหมายขอแลก D/O
 *
 * มีสองระดับ — ค่ากลางที่ใช้กับทุกสายเรือ และค่าเฉพาะของแต่ละสายเรือที่ทับค่ากลาง
 * ช่องของสายเรือที่เว้นว่างจะขึ้นค่ากลางเป็น placeholder ให้เห็นว่าจะได้อะไร
 * ผู้ดูแลจึงกรอกเฉพาะช่องที่ต่างจริง ไม่ต้องพิมพ์ซ้ำ 25 รอบ
 */
export default async function DoLetterFormPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireUserReady(['ADMIN']);
  const params = await searchParams;
  const asked = typeof params.line === 'string' ? params.line.toUpperCase() : '';
  const line = SHIPPING_LINES.includes(asked as (typeof SHIPPING_LINES)[number]) ? asked : '';

  const [form, counts] = await Promise.all([loadDoLetterForm(), masterCounts()]);
  // เปลี่ยนทุกครั้งที่หน้าถูกเรนเดอร์ใหม่ (คือหลังกดบันทึก) ให้แผงตัวอย่างโหลดเอง
  const reloadKey = Date.now();
  const evergreen = line === EVERGREEN;
  const yangMing = line === YANG_MING;
  const fields = fieldsFor(line);
  const blocks = blocksFor(line);
  const groups = DO_LETTER_GROUPS.filter((g) => fields.some((f) => f.group === g));

  return (
    <>
      <div className="page-head">
        <h1>ฟอร์มจดหมายแลก DO</h1>
        <p>
          ตั้งค่ากลางไว้ชุดเดียว แล้วแก้เฉพาะสายเรือที่ถ้อยคำหรือหัวบริษัทต่างออกไป ·
          ช่องที่เว้นว่างจะใช้ค่ากลาง
        </p>
      </div>

      <div className="master-layout">
        <MasterMenu current={DO_LETTER_MENU_KEY} counts={counts} />

        <div className="doc-form">
          {/* เลือกว่ากำลังแก้ค่ากลาง หรือของสายเรือไหน */}
          <div className="tabs">
            <Link href="/master/do-letter" aria-current={line ? undefined : 'page'}>
              ค่ากลาง (ทุกสายเรือ)
            </Link>
            {SHIPPING_LINES.map((s) => (
              <Link
                key={s}
                href={`/master/do-letter?line=${encodeURIComponent(s)}`}
                aria-current={s === line ? 'page' : undefined}
              >
                {s}
              </Link>
            ))}
          </div>

          {/*
            * ตราและลายเซ็นใช้ร่วมกันทุกสายเรือ จึงตั้งได้เฉพาะที่แท็บค่ากลาง
            * ไม่งั้นผู้ดูแลจะเข้าใจว่าอัปแยกรายสายเรือได้ แล้วสงสัยว่าทำไมค่าไม่แยก
            */}
          {line ? null : (
            <div className="doc-form-section">
              <h2>ตราประทับและลายเซ็น</h2>
              <p className="meta">
                อัปโหลดไว้แล้วจะกดปุ่ม “+ ประทับตรา” ที่หน้าจัดการแลก DO เพื่อออกฉบับที่ประทับให้เลยได้
                · แนะนำ PNG พื้นหลังโปร่ง จะได้ไม่มีกรอบขาวทับข้อความ
                · ตำแหน่งปรับได้ที่หัวข้อ “ป้ายกำกับ/ตำแหน่ง” ด้านล่าง
              </p>
              <div className="stamp-grid">
                {LETTER_COMPANIES.map((co) => (
                  <div className="stamp-card" key={co}>
                    <h3>ใบที่ {co} · {form.coValue(co, 'companyName') || `บริษัทที่ ${co}`}</h3>
                    {(['stamp', 'sign'] as const).map((kind) => {
                      const saved = form.raw(kind === 'stamp' ? stampKey(co) : signKey(co));
                      const name = form.raw(kind === 'stamp' ? stampNameKey(co) : signNameKey(co));
                      return (
                        <div className="stamp-row" key={kind}>
                          <span className="stamp-label">
                            {kind === 'stamp' ? 'ตราประทับ' : 'ลายเซ็น'}
                          </span>
                          {saved ? (
                            <>
                              <span className="badge approved">{name || 'อัปโหลดแล้ว'}</span>
                              <form action={removeDoLetterAsset} className="inline-form">
                                <input type="hidden" name="company" value={co} />
                                <input type="hidden" name="kind" value={kind} />
                                <button className="button tiny ghost" type="submit">เอาออก</button>
                              </form>
                            </>
                          ) : (
                            <span className="badge pending">ยังไม่มี</span>
                          )}
                          <form action={uploadDoLetterAsset} className="inline-form">
                            <input type="hidden" name="company" value={co} />
                            <input type="hidden" name="kind" value={kind} />
                            <input type="file" name="file" accept="image/png,image/jpeg" required />
                            <button className="button tiny" type="submit">
                              {saved ? 'เปลี่ยนรูป' : 'อัปโหลด'}
                            </button>
                          </form>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          )}

          <form action={saveDoLetterForm} className="doc-form">
            <input type="hidden" name="line" value={line} />

            <div className="doc-form-bar">
              <span>
                {evergreen
                  ? 'ชุดเอกสารของ EVERGREEN · จดหมายขอรับ D/O 2 ใบ · ยืนยันค่ามัดจำตู้ · ใบลากตู้ 4 แผ่น'
                  : yangMing
                    ? 'ชุดเอกสารของ YANG MING · LETTER OF UNDERTAKING + Letter of Indemnity 2 ใบ · BL TYPE = SWB ใช้แบบ Sea Waybill นอกนั้นแบบ OBL (Telex Release)'
                    : 'ฟอนต์ Angsana New · กระดาษ A4 แนวตั้ง · ออกครั้งละ 2 ใบ (KOLA · MAESOT FREEZONE)'}
              </span>
              <FormPreviewPane
                src={`/api/do-letter/preview?grid=1${line ? `&line=${encodeURIComponent(line)}` : ''}`}
                title={`ตัวอย่างพร้อมเส้นพิกัด${line ? ` · ${line}` : ''}`}
                label="ดูตัวอย่างพร้อมเส้นพิกัด"
                reloadKey={reloadKey}
              />
              <FormPreviewPane
                src={`/api/do-letter/preview${line ? `?line=${encodeURIComponent(line)}` : ''}`}
                title={`ตัวอย่างจดหมาย${line ? ` · ${line}` : ' (ค่ากลาง)'}`}
                label={yangMing ? 'ดูตัวอย่างแบบ Seawaybill' : 'ดูตัวอย่าง PDF'}
                reloadKey={reloadKey}
              />
              {yangMing ? (
                <FormPreviewPane
                  src={`/api/do-letter/preview?line=${encodeURIComponent(line)}&bl=OBL`}
                  title={`ตัวอย่างจดหมาย · ${line} แบบ OBL`}
                  label="ดูตัวอย่างแบบ OBL"
                  reloadKey={reloadKey}
                />
              ) : null}
              <button className="button primary" type="submit">บันทึก</button>
            </div>
            {groups.map((group) => (
              <fieldset key={group} className="doc-form-group">
                <legend>{group}{line ? ` · ${line}` : ''}</legend>
                <div className="doc-grid">
                  {fields.filter((f) => f.group === group).map((f) => {
                    const own = line ? form.raw(lineKey(line, f.key)) : form.raw(f.key);
                    // ช่องของสายเรือที่ว่างอยู่ ให้เห็นค่าที่จะถูกใช้จริงเป็น placeholder
                    // ชื่อบริษัทตัวแทนมีค่าตั้งต้นตามสายเรือ จึงต้องถามผ่านตัวช่วยของฟอร์ม
                    const inherited = f.key === 'attentionCompany'
                      ? (line ? form.attentionCompany(line) : '')
                      : evergreen && (f.evergreenOnly || f.evergreenFallback)
                        // ชุด EVERGREEN มีค่าตั้งต้นของตัวเอง ไม่ได้สืบจากค่ากลางของจดหมายสายอื่น
                        ? (f.evergreenFallback ?? f.fallback)
                        : (line ? form.value(f.key) : f.fallback);
                    const long = ['notice', 'options', 'request'].includes(f.key) || f.key.startsWith('note');
                    return (
                      <label key={f.key} className={f.wide ? 'doc-field wide' : 'doc-field'}>
                        <span>{f.label}</span>
                        {long ? (
                          <textarea name={f.key} rows={5} defaultValue={own} placeholder={inherited} />
                        ) : (
                          <input name={f.key} defaultValue={own} placeholder={inherited} />
                        )}
                        {f.hint ? <small>{f.hint}</small> : null}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ))}
            {/* ---------- ตำแหน่งบนกระดาษ ---------- */}
            <fieldset className="doc-form-group">
              <legend>ตำแหน่งบนกระดาษ (พอยต์ นับจากมุมบนซ้าย)</legend>
              <p className="meta slot-hint">
                กด <b>ดูตัวอย่างพร้อมเส้นพิกัด</b> แล้วเทียบระยะเอา · 1 ซม. เท่ากับ 28.35 พอยต์ ·
                นับจากมุมบนซ้ายของกระดาษ · ระยะบรรทัดใช้กับบล็อกที่มีหลายบรรทัดเท่านั้น ·
                บล็อก <b>ข้อความเพิ่มเติม</b> จะวาดก็ต่อเมื่อกรอกข้อความไว้
              </p>
              <div className="table-wrap slot-wrap">
                <table className="data slot-table">
                  <thead>
                    <tr><th>บล็อก</th><th>x</th><th>y</th><th>ระยะบรรทัด</th></tr>
                  </thead>
                  <tbody>
                    {blocks.map((bk) => {
                      const at = form.block(bk.key, line || undefined);
                      const parts = blockParts(bk);
                      return (
                        <tr key={bk.key}>
                          <th scope="row">{bk.label}</th>
                          {(['x', 'y', 'gap'] as const).map((part) => (
                            <td key={part}>
                              <input
                                type="number"
                                // รับทศนิยมได้ — step=1 ทำให้เบราว์เซอร์ไม่ยอมส่งฟอร์มเมื่อมีค่าอย่าง 82.5
                                step="any"
                                min="0"
                                name={blockCode(bk.key, part)}
                                defaultValue={at[part]}
                                // บล็อกบรรทัดเดียวไม่ต้องตั้งระยะบรรทัด · ตราและลายเซ็นของ EVERGREEN ตั้งได้แค่ความกว้าง
                                disabled={!parts.includes(part)}
                              />
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </fieldset>

            <div className="doc-form-bar">
              <span>
                {line
                  ? `ช่องที่เว้นว่างจะใช้ค่ากลาง ซึ่งแสดงเป็นตัวจาง`
                  : 'ช่องที่เว้นว่างจะใช้ค่าเริ่มต้นที่แสดงเป็นตัวจาง'}
              </span>
              <button className="button primary" type="submit">บันทึก</button>
            </div>
          </form>

        </div>
      </div>
    </>
  );
}
