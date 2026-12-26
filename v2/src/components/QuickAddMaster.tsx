'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { choiceLabel, SearchSelect, type Choice } from '@/components/SearchSelect';
import { quickAddMaster, type AddedMaster } from '@/lib/actions/intake';

/** หัวข้อ Master Data ที่เพิ่มได้จากกลางฟอร์ม */
export type QuickAddType = 'shippers' | 'consignees' | 'notify' | 'people';
export type { AddedMaster };

/** สิ่งที่ส่งไปให้ผู้อนุมัติดูประกอบ — ใบที่ยังไม่บันทึกส่งไฟล์ · งานที่บันทึกแล้วส่ง jobId */
export type RequestContext = { file?: File | null; jobId?: string; details?: Array<[string, string]> };

const LABELS: Record<QuickAddType, { label: string; codeHint: string }> = {
  shippers: { label: 'Shipper', codeHint: 'SHP0086' },
  consignees: { label: 'Consignee', codeHint: 'CNE0012' },
  notify: { label: 'Notify Party', codeHint: 'NTP0002' },
  people: { label: 'Client in charge', codeHint: 'PSN0001' },
};

/**
 * เพิ่มชื่อใหม่จากหน้ารับงาน โดยไม่ต้องออกไป Master Data
 *
 * PAINT เจอรายชื่อที่ยังไม่มีในระบบบ่อย ตอนคีย์ใบแรกของลูกค้าใหม่
 * เดิมต้องเปิด Master Data อีกแท็บ เพิ่มชื่อ แล้วกลับมารีเฟรชหน้ารับงาน
 * ซึ่งทำให้ข้อมูลที่กรอกค้างไว้หายหมด
 *
 * ชื่อซ้ำเพิ่มไม่ได้ ชื่อใกล้เคียงถามก่อน — เลือกชื่อเดิมได้จากตรงนี้เลย
 * ชื่อที่ Import Officer เพิ่ม ต้องรอ Senior หรือ Head Officer อนุมัติ (ดู quickAddMaster)
 */
export function QuickAddMaster({
  type, onAdded, request = false, compact = false, context, client,
}: {
  type: QuickAddType;
  /** ได้ชื่อที่จะใช้แล้ว — ที่เพิ่งเพิ่ม หรือชื่อเดิมที่เลือกแทน */
  onAdded: (added: AddedMaster) => void;
  /** หน้าของ Import Officer — เปิดเป็นคำขออนุมัติเสมอ ไม่ว่าใครเป็นคนกด */
  request?: boolean;
  /** ปุ่ม + อย่างเดียว วางต่อท้ายช่องเลือก */
  compact?: boolean;
  /** อ่านตอนกดส่ง ไม่ใช่ตอนเปิดกล่อง — ระหว่างนั้นฟอร์มอาจถูกแก้ */
  context?: () => RequestContext;
  /** Client in charge ของใบงาน — ส่งไปประกอบการพิจารณา เลือกตรงนี้ = เลือกในฟอร์มด้วย */
  client?: { choices: Choice[]; value: string; onChange: (id: string) => void };
}) {
  const router = useRouter();
  const { label, codeHint } = LABELS[type];
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [found, setFound] = useState<{ exact: boolean; rows: AddedMaster[] } | null>(null);
  const [pending, start] = useTransition();
  const askClient = request && type !== 'people' ? client : undefined;

  const use = (row: AddedMaster) => {
    onAdded(row);
    setName('');
    setCode('');
    setFound(null);
    setOpen(false);
    // ดึงรายการใหม่มาให้ช่องอื่นในหน้าเห็นด้วย
    router.refresh();
  };

  const submit = (confirmed = false) => {
    const value = name.trim();
    if (!value) { setError(`กรุณากรอกชื่อ ${label}`); return; }
    if (askClient && !askClient.value) { setError('เลือก Client in charge ก่อน — ส่งไปให้ผู้อนุมัติประกอบการพิจารณา'); return; }
    setError('');
    start(async () => {
      const fd = new FormData();
      fd.set('type', type);
      fd.set('name', value);
      if (code.trim()) fd.set('code', code.trim());
      if (request) fd.set('request', '1');
      if (confirmed) fd.set('confirm', '1');
      if (client && type !== 'people') fd.set('personId', client.value);
      const { file, jobId, details } = context?.() ?? {};
      if (jobId) fd.set('jobId', jobId);
      if (details) fd.set('details', JSON.stringify(details));
      if (file && request) fd.set('file', file);
      const result = await quickAddMaster(fd);
      // เพิ่มไม่ได้ บอกตรงนี้เลย ค่าที่กรอกค้างในฟอร์มข้างนอกต้องไม่หาย
      if ('error' in result) setError(result.error);
      else if ('same' in result) setFound({ exact: true, rows: [result.same] });
      else if ('similar' in result) setFound({ exact: false, rows: result.similar });
      else use(result.added);
    });
  };

  // ฟอร์มนี้อยู่ในฟอร์มรับงาน Enter ต้องไม่ส่งฟอร์มใหญ่ไปแทน
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); if (!found && !pending) submit(); }
    if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); }
  };

  if (!open) {
    return (
      <button type="button" className={`button tiny${compact ? ' quick-add-plus' : ''}`} onClick={() => setOpen(true)}
        title={`เพิ่ม ${label}`} aria-label={`เพิ่ม ${label}`}>
        {compact ? '+' : `+ เพิ่ม ${label}`}
      </button>
    );
  }

  return (
    <div className="quick-add">
      <label className="mini">
        <span>ชื่อ {label} ใหม่</span>
        <input
          value={name}
          autoFocus
          placeholder={type === 'people' ? 'พิมพ์ชื่อ Client in charge' : 'พิมพ์ชื่อบริษัทตามที่อยู่ในเอกสาร'}
          // แก้ชื่อแล้วผลเทียบชื่อเดิมใช้ไม่ได้ ต้องตรวจใหม่
          onChange={(e) => { setName(e.target.value); setFound(null); setError(''); }}
          onKeyDown={onKeyDown}
        />
      </label>
      {request ? null : (
        <label className="mini">
          <span>รหัส (เว้นว่างให้ระบบตั้งให้)</span>
          <input value={code} placeholder={codeHint} onChange={(e) => setCode(e.target.value)} onKeyDown={onKeyDown} />
        </label>
      )}
      {askClient ? (
        <div className="mini">
          <span>Client in charge (ส่งไปให้ผู้อนุมัติดูประกอบ)</span>
          <SearchSelect {...askClient} placeholder="พิมพ์ค้นหาผู้รับผิดชอบ" />
        </div>
      ) : null}
      {found ? (
        <div className="name-match" role="alert">
          <p>{found.exact ? `มี ${label} ชื่อนี้อยู่แล้ว เพิ่มซ้ำไม่ได้` : `⚠ มีชื่อใกล้เคียงอยู่แล้ว — เป็นรายเดียวกันหรือไม่?`}</p>
          <ul>
            {found.rows.map((r) => (
              <li key={r.id}>
                <span>{choiceLabel(r)}</span>
                <button type="button" className="button tiny" onClick={() => use(r)}>ใช้ชื่อนี้</button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {request && !found ? <small>ส่งพร้อมเอกสารให้ Senior หรือ Head Officer อนุมัติ · อนุมัติแล้วจึงบันทึกงานได้</small> : null}
      {error ? <p className="popover-error">{error}</p> : null}
      <div className="quick-add-actions">
        <button type="button" className="button tiny" onClick={() => setOpen(false)} disabled={pending}>
          ยกเลิก
        </button>
        {found?.exact ? null : (
          <button type="button" className="button tiny primary" onClick={() => submit(Boolean(found))} disabled={pending}>
            {pending ? 'กำลังส่ง…'
              : `${found ? 'คนละราย — ' : ''}${request ? 'ส่งขออนุมัติ' : found ? 'เพิ่มเป็นชื่อใหม่' : 'เพิ่มแล้วเลือกเลย'}`}
          </button>
        )}
      </div>
    </div>
  );
}
