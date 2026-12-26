'use client';

import { useRef, useState } from 'react';
import { checkRequestName, decideNameRequest } from '@/lib/actions/name-request';
import { PopoverHead } from '@/components/Interactions';

/**
 * อนุมัติ / ไม่อนุมัติ คำขอเพิ่มชื่อ — สะกดไม่ตรงเอกสาร แก้ในช่องแล้วอนุมัติได้เลย ไม่ต้องตีกลับ
 *
 * similar = ชื่อเดิมที่ใกล้เคียงกับชื่อที่ขอมา · แก้ชื่อแล้วต้องตรวจใหม่กับชื่อที่แก้ก่อนเปิดกล่องยืนยัน
 */
export function DecideName({ id, asked, label, similar }: { id: string; asked: string; label: string; similar: string[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(asked);
  const [near, setNear] = useState(similar);
  const [same, setSame] = useState('');
  const [busy, setBusy] = useState(false);
  const wanted = name.trim();
  const edited = wanted !== asked;

  const ask = async () => {
    setSame('');
    let found = { same: null as string | null, similar };
    if (edited) {
      setBusy(true);
      try {
        found = await checkRequestName(id, wanted);
      } catch {
        setSame('ตรวจชื่อซ้ำไม่สำเร็จ — ลองกดอนุมัติอีกครั้ง');
        return;
      } finally {
        setBusy(false);
      }
    }
    if (found.same) {
      setSame(`มี ${found.same} อยู่แล้ว — กดไม่อนุมัติ แล้วให้เลือกชื่อเดิม`);
      return;
    }
    setNear(found.similar);
    dialog.current?.showModal();
  };

  return (
    <div className="name-decide">
      <label className="mini">
        <span>ชื่อที่จะบันทึก — ไม่ตรงเอกสาร แก้ได้เลย</span>
        <input value={name} maxLength={180} onChange={(e) => { setName(e.target.value); setSame(''); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && wanted) { e.preventDefault(); void ask(); } }} />
      </label>
      {edited && wanted ? (
        <small className="meta">แก้จาก {asked} · <button type="button" className="button tiny" onClick={() => { setName(asked); setSame(''); }}>คืนชื่อเดิม</button></small>
      ) : null}
      {same ? <div className="dup-note bad" role="alert">{same}</div> : null}
      <div className="row-actions">
        <button type="button" className="button tiny ok" disabled={!wanted || busy} onClick={() => void ask()}>
          {busy ? 'กำลังตรวจชื่อ…' : edited && wanted ? 'แก้ชื่อและอนุมัติ' : 'อนุมัติ'}
        </button>
        <dialog ref={dialog} className="confirm-dialog">
          <form action={decideNameRequest}>
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="decision" value="APPROVED" />
            <input type="hidden" name="name" value={wanted} />
            <input type="hidden" name="confirm" value="1" />
            <div className="popover-head"><b>ยืนยัน</b></div>
            <p className="confirm-text">อนุมัติ {label} {wanted} ใช่ไหม{edited ? ` (แก้จาก ${asked})` : ''}</p>
            <p className="confirm-detail">{near.length
              ? `⚠ อาจซ้ำกับ ${near.join(', ')} — อนุมัติเมื่อแน่ใจว่าเป็นคนละราย`
              : 'ชื่อนี้จะเข้า Master Data และเลือกใช้ได้ทุกงาน'}</p>
            <div className="dialog-actions">
              <button type="button" className="button" onClick={() => dialog.current?.close()}>ยกเลิก</button>
              <button type="submit" className="button ok">อนุมัติ</button>
            </div>
          </form>
        </dialog>
        <details className="disclosure">
          <summary className="button tiny danger">ไม่อนุมัติ</summary>
          <form action={decideNameRequest} className="popover">
            <PopoverHead title={`ไม่อนุมัติ ${asked}`} />
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="decision" value="REJECTED" />
            <textarea name="reason" rows={3} placeholder="เหตุผล เช่น มีอยู่แล้วในชื่อ …" required />
            <button type="submit" className="button tiny danger">ยืนยันไม่อนุมัติ</button>
          </form>
        </details>
      </div>
    </div>
  );
}
