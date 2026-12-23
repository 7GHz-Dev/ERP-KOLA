'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * คัดลอกข้อความลงคลิปบอร์ด พร้อมข้อความตอบกลับชั่วครู่บนปุ่ม
 *
 * เบราว์เซอร์ที่ไม่ให้เขียนคลิปบอร์ด (เช่นเปิดในแอป LINE) เลือกข้อความใน target ไว้ให้ กดคัดลอกเองได้
 */
export function useCopy<T extends HTMLElement>(text: string) {
  const target = useRef<T>(null);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!note) return undefined;
    const timer = setTimeout(() => setNote(''), 2000);
    return () => clearTimeout(timer);
  }, [note]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setNote('คัดลอกแล้ว');
    } catch {
      const range = document.createRange();
      if (target.current) range.selectNodeContents(target.current);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      setNote('เลือกไว้แล้ว');
    }
  };
  return { target, note, copy };
}

/** กล่องข้อความสำเร็จรูปไว้คัดลอกส่งต่อ — เห็นข้อความเต็มก่อนกด */
export function CopyText({ text }: { text: string }) {
  const { target, note, copy } = useCopy<HTMLPreElement>(text);
  return (
    <div className="copy-text">
      <pre ref={target}>{text}</pre>
      <button type="button" className="button tiny primary" onClick={() => void copy()}>
        {note || 'คัดลอกข้อความ'}
      </button>
    </div>
  );
}
