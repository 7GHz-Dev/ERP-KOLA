import { redirect } from 'next/navigation';

/** เมนูชั่วคราวย้ายไปอยู่ Head Officer แล้ว — ลิงก์เดิมของ MAY (bookmark) พาไปหน้าใหม่ */
export default function MovedPage() {
  redirect('/nam/transport-request');
}
