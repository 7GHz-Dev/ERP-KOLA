'use client';

import { createContext, useActionState, useContext, useState } from 'react';
import { ConfirmSubmit } from './Interactions';
import { markDoCompleteBatch, undoDoCompleteBatch } from '@/lib/actions/do-complete-batch';

/**
 * แถบ ส่งแลก DO แล้ว → กด "ได้รับอนุมัติแล้ว" ย้ายไปแถบ DO Complete (เลือกได้หลายรายการ)
 * แถบ DO Complete → ย้อนกลับไป ส่งแลก DO แล้ว เมื่อกดผิด
 */
const Selection = createContext<{ ids: string[]; toggle: (id: string) => void }>({ ids: [], toggle: () => {} });

const MODE = {
  approve: {
    action: markDoCompleteBatch, tone: 'primary' as const,
    label: (n: number) => `ได้รับอนุมัติแล้ว (${n} รายการ)`, idle: 'ได้รับอนุมัติแล้ว',
    confirm: (n: number) => `สายเรืออนุมัติ DO แล้วทั้ง ${n} รายการที่เลือกใช่ไหม`,
    detail: 'รายการจะย้ายไปแถบ DO Complete · Transport Request → SHIPME และ SHIPME จะเห็นเป็น ✓ DO',
    pending: 'กำลังบันทึก DO Complete…',
  },
  undo: {
    action: undoDoCompleteBatch, tone: 'danger' as const,
    label: (n: number) => `ย้อนกลับไป ส่งแลก DO แล้ว (${n} รายการ)`, idle: 'ย้อนกลับไป ส่งแลก DO แล้ว',
    confirm: (n: number) => `ย้อนกลับ ${n} รายการไปแถบ ส่งแลก DO แล้ว ใช่ไหม`,
    detail: 'ใช้เมื่อกดอนุมัติผิด · SHIPME จะกลับเป็น ✗ DO จนกว่าจะกดอนุมัติใหม่',
    pending: 'กำลังย้อนกลับ…',
  },
};

export function DoCompleteSelection({ ids, mode, children }: { ids: string[]; mode: 'approve' | 'undo'; children: React.ReactNode }) {
  const m = MODE[mode];
  const [selected, setSelected] = useState<string[]>([]);
  const [state, sendAction, pending] = useActionState(m.action, { error: '', message: '' });
  const chosen = ids.filter((id) => selected.includes(id));
  return <Selection.Provider value={{ ids: chosen, toggle: (id) => setSelected((prev) => prev.includes(id) ? prev.filter((v) => v !== id) : [...prev, id]) }}>
    <fieldset className="do-pay-fieldset" disabled={pending}>
      <div className="toolbar do-pay-selection">
        <label><input type="checkbox" checked={ids.length > 0 && chosen.length === ids.length} disabled={!ids.length}
          onChange={(e) => setSelected(e.target.checked ? ids : [])} /> เลือกทั้งหมด</label>
        <b>เลือก {chosen.length} รายการ</b>
        <form action={sendAction}>
          {chosen.map((id) => <input key={id} type="hidden" name="jobId" value={id} />)}
          {chosen.length ? <ConfirmSubmit label={m.label(chosen.length)} tone={m.tone}
            confirm={m.confirm(chosen.length)} detail={m.detail} />
            : <button className={`button tiny ${m.tone}`} type="button" disabled>{m.idle}</button>}
        </form>
        {chosen.length ? <button className="button tiny" type="button" onClick={() => setSelected([])}>ล้างที่เลือก</button> : null}
      </div>
      {pending ? <p role="status">{m.pending}</p> : null}
      {state.error ? <p className="drawer-note warn" role="alert">{state.error}</p> : null}
      {state.message ? <p className="do-pay-done" role="status">{state.message}</p> : null}
      {children}
    </fieldset>
  </Selection.Provider>;
}

export function DoCompleteCheckbox({ id, label }: { id: string; label: string }) {
  const selection = useContext(Selection);
  return <input type="checkbox" checked={selection.ids.includes(id)} onChange={() => selection.toggle(id)} aria-label={`เลือก ${label}`} />;
}
