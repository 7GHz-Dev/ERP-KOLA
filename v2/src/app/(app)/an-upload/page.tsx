import { redirect } from 'next/navigation';

/**
 * Arrival notice upload เป็น popup บนหน้า Pending jobs (ดู @drawer/(.)an-upload)
 * เปิด URL ตรง ๆ หรือกดรีเฟรชไม่มีหน้าข้างหลังให้ทับ จึงกลับไปหน้าที่มีปุ่มเปิด
 */
export default function AnUploadPage() {
  redirect('/pending');
}
