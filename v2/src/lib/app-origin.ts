/** URL หลักของระบบ (ใช้ในลิงก์ที่ส่งออกไป LINE) — ระบบทดสอบได้ URL ของตัวเอง */
export function appOrigin(): string {
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  return host ? `https://${host}` : 'https://erp-kola.vercel.app';
}
