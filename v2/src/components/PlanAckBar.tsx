'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { hubAck } from '@/lib/actions/plan-hub';
import { askAckName, savedAckName } from '@/lib/push/plan-name';

/**
 * แถบ "รอปลายทางรับทราบ" ที่หน้ากลางแพลนลากตู้ — ปุ่มเดียวปรับแพลนทั้ง SHIPME และ TTN (ผู้ใช้กำหนด 13 ธ.ค. 69)
 * ปุ่มเดียวกับบนการแจ้งเตือน (iPhone ไม่มีปุ่มบนการแจ้งเตือน: กดแจ้งเตือนแล้วกดที่แถบนี้) · ไม่ต้องล็อกอิน · ชื่อถามครั้งเดียวต่อเครื่อง
 * open = จำนวนรอบที่แต่ละปลายทางยังไม่รับทราบ (รวมที่ยังส่งไม่ถึง) · 0 ทั้งคู่ = ไม่แสดง
 */
export function PlanAckBar({ boardKey, open }: { boardKey: string; open: { shipme: number; ttn: number } }) {
  const router = useRouter();
  const [, startRefresh] = useTransition();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  /** ชื่อที่จำไว้ในเครื่อง — อ่านหลังโหลด (เซิร์ฟเวอร์ไม่รู้) */
  const [name, setName] = useState('');
  useEffect(() => { setName(savedAckName()); }, []);
  if (!open.shipme && !open.ttn && !result) return null;

  async function ack() {
    const by = await askAckName();
    if (by === null || busy) return;
    setName(savedAckName());
    if (!window.confirm('รับทราบแพลนที่รออยู่ แล้วปรับแพลนที่ ERP SHIPME และ ERP TTN ตามนี้เลยใช่ไหม\n\n'
      + '(แถวที่ SHIPME กรอกค่าใช้จ่ายแล้วจะคงไว้ · งานที่ TTN ส่งบัญชีแล้วไม่ยกเลิก)')) return;
    setBusy(true); setResult(null);
    const res = await hubAck(boardKey, by).catch(() => ({ ok: false, text: 'เชื่อมต่อไม่ได้ — ลองใหม่อีกครั้ง' }));
    setBusy(false); setResult(res);
    startRefresh(() => router.refresh());
  }

  const parts = [open.shipme ? `SHIPME ${open.shipme} รอบ` : '', open.ttn ? `TTN ${open.ttn} รอบ` : ''].filter(Boolean);
  return (
    <div className="hub-ack" role="region" aria-label="รอปลายทางรับทราบ">
      {parts.length ? <>
        <b>📨 รอรับทราบ: {parts.join(' · ')}</b>
        <button type="button" className="trc-btn primary" disabled={busy} onClick={() => void ack()}>
          {busy ? 'กำลังปรับแพลน…' : '✅ รับทราบและปรับแพลน'}
        </button>
        <span className="hub-ack-note">ปรับทั้ง SHIPME และ TTN ทันที ไม่ต้องไปกดซ้ำที่ระบบปลายทาง
          {name ? <> · กดในชื่อ <b>{name}</b> <button type="button" className="hub-link" onClick={() => void askAckName(true).then(() => setName(savedAckName()))}>เปลี่ยนชื่อ</button></> : null}</span>
      </> : null}
      {result ? <p className={`hub-result${result.ok ? '' : ' warn'}`} role="status">{result.text}</p> : null}
    </div>
  );
}
