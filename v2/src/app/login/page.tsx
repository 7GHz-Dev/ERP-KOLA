import { redirect } from 'next/navigation';
import { AppError, currentUser, login } from '@/lib/auth';
import { homePageFor } from '@/lib/home-page';
import { planNextPath } from '@/lib/transport-request/board';

export const dynamic = 'force-dynamic';

async function signIn(formData: FormData) {
  'use server';
  const username = String(formData.get('username') ?? '');
  const password = String(formData.get('password') ?? '');
  // กลับไปหน้ากลางแพลนลากตู้หลังล็อกอิน (ลิงก์ "เข้าสู่ระบบ KOLA เพื่อ Confirm") — รับเฉพาะทางของหน้ากลาง
  const next = planNextPath(formData.get('next'));
  let user;
  try {
    user = await login(username, password);
  } catch (error) {
    // error ที่ไม่ใช่รหัสผิด/บัญชีถูกระงับ (เช่นต่อฐานข้อมูลไม่ได้) — บันทึกลง log ของ Vercel ไว้ตามหาสาเหตุ
    if (!(error instanceof AppError)) console.error('LOGIN_ERROR', error);
    const message = error instanceof AppError ? error.message : 'เข้าสู่ระบบไม่สำเร็จ';
    redirect(`/login?error=${encodeURIComponent(message)}${next ? `&next=${encodeURIComponent(next)}` : ''}`);
  }
  redirect(next || homePageFor(user.role));
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const { error, next: rawNext } = await searchParams;
  const next = planNextPath(rawNext);
  const signedIn = await currentUser();
  if (signedIn) redirect(next || homePageFor(signedIn.role));

  return (
    <main className="login-wrap">
      <form className="login-card" action={signIn}>
        {/*
          โลโก้เต็ม (มีชื่อแบรนด์ในตัว) จึงไม่ต้องมี <h1> ซ้ำอีก
          เหลือไว้เป็น sr-only ให้โปรแกรมอ่านหน้าจอและ SEO ยังเห็นชื่อระบบ
        */}
        <img className="login-logo" src="/logo.png" alt="" width={160} height={160} />
        <h1 className="visually-hidden">KOLA Import ERP</h1>
        <p className="sub">เข้าสู่ระบบเพื่อใช้งาน</p>

        {error ? <div className="error">{error}</div> : null}
        {next ? <input type="hidden" name="next" value={next} /> : null}

        <label className="field">
          <span>ชื่อผู้ใช้</span>
          <input name="username" autoComplete="username" required autoFocus />
        </label>
        <label className="field">
          <span>รหัสผ่าน</span>
          <input name="password" type="password" autoComplete="current-password" required />
        </label>

        <button className="button primary" type="submit" style={{ width: '100%', minHeight: 38 }}>
          เข้าสู่ระบบ
        </button>
      </form>
    </main>
  );
}
