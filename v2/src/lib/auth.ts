import { createHash, randomBytes } from 'node:crypto';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { and, eq, gt } from 'drizzle-orm';
import { db } from '@/db';
import { activityLog, sessions, users } from '@/db/schema';
import { scryptHash, verifyPassword } from './password';
import { decodeSession, encodeSession } from './session-token';

const COOKIE = 'kola_session';
const SESSION_HOURS = 8;

/*
 * ไม่มีการล็อกบัญชีเมื่อกรอกรหัสผิด — เจ้าของระบบเลือกให้ปลดออก
 *
 * เดิมผิดครบ 5 ครั้งแล้วล็อก 15 นาที ซึ่งในทางปฏิบัติคนที่โดนคือพนักงานที่
 * จำรหัสไม่ได้ ไม่ใช่คนที่พยายามบุกรุก แล้วต้องรอเฉย ๆ ทั้งที่งานรออยู่
 *
 * ยังนับ failed_attempts ไว้เหมือนเดิมและบันทึกทุกครั้งที่ล็อกอินไม่ผ่านลง
 * activity_log เพื่อให้ย้อนดูได้ว่ามีใครพยายามเดารหัสหรือไม่ แค่ไม่ปิดกั้นการเข้า
 * คอลัมน์ locked_until ยังอยู่ในตารางแต่ไม่มีอะไรเขียนค่าลงไปอีก
 */

const hashToken = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');
const newId = (prefix: string) =>
  `${prefix}-${randomBytes(10).toString('hex').toUpperCase()}`;

export class AppError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

/**
 * EMPLOYEE — พนักงานที่ยืนแทนได้สามฝ่าย คือ PAINT, FAH และ NAMKANG
 *
 * ไม่รวม ANN เพราะงานแลก D/O แยกความรับผิดชอบไว้ต่างหาก
 * และไม่รวม ADMIN จึงแตะ Master Data ไม่ได้ — ด่านพวกนั้นระบุ roles เป็น ['ADMIN']
 * ซึ่งไม่มีอยู่ในชุดนี้ จึงถูกปฏิเสธตามที่ตั้งใจ
 */
const EMPLOYEE_ROLES = ['PAINT', 'FAH', 'NAMKANG'];

/**
 * role รวม → role ที่ยืนแทนได้
 * SHIPME_STAFF — พนักงาน SHIPME ที่ทำได้ทั้งงานของ ANN (แลก DO) และ MAY (ยอดชำระ / Slip)
 * EMPLOYEE_SHIPME — พนักงานขาเข้า (EMPLOYEE) ที่ช่วยงาน SHIPME ด้วย = EMPLOYEE + ANN + MAY
 */
const COMPOSITE_ROLES: Record<string, string[]> = {
  EMPLOYEE: EMPLOYEE_ROLES,
  SHIPME_STAFF: ['ANN', 'MAY'],
  EMPLOYEE_SHIPME: [...EMPLOYEE_ROLES, 'ANN', 'MAY'],
};

/** ผู้ใช้ role นี้ผ่านด่านที่ต้องการ roles ชุดนี้หรือไม่ */
export function roleAllows(role: string, roles: string[]) {
  if (role === 'ADMIN') return true;
  if (roles.includes(role)) return true;
  return roles.some((r) => COMPOSITE_ROLES[role]?.includes(r) ?? false);
}

export type SessionUser = {
  id: string;
  username: string;
  displayName: string;
  role: string;
  mustChangePassword: boolean;
};

export async function login(username: string, password: string): Promise<SessionUser> {
  const generic = 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง';
  const key = String(username ?? '').trim().toLowerCase();

  const [user] = await db.select().from(users).where(eq(users.username, key)).limit(1);
  // ตอบข้อความเดียวกันทุกกรณี ไม่บอกว่ามีผู้ใช้นี้จริงหรือไม่
  if (!user) throw new AppError('INVALID_LOGIN', generic);
  if (!user.isActive) throw new AppError('ACCOUNT_DISABLED', 'บัญชีนี้ถูกระงับการใช้งาน');

  const result = await verifyPassword(password, {
    passwordHash: user.passwordHash,
    salt: user.salt,
    passwordAlgo: user.passwordAlgo,
  });

  if (!result.ok) {
    const failed = user.failedAttempts + 1;
    await db.update(users).set({
      failedAttempts: failed,
      updatedAt: new Date(),
    }).where(eq(users.id, user.id));
    /*
     * บันทึกไว้ว่าล็อกอินไม่ผ่าน — เป็นร่องรอยเดียวที่เหลือหลังปลดการล็อกออก
     *
     * ไม่ throw ถ้าบันทึกไม่สำเร็จ เพราะการเขียน log ล้มเหลวไม่ควรเปลี่ยน
     * ข้อความที่ผู้ใช้เห็น ซึ่งต้องเหมือนกันทุกกรณีเพื่อไม่ให้เดาได้ว่ามีบัญชีนี้จริงไหม
     */
    try {
      await db.insert(activityLog).values({
        id: newId('LOG'), userId: user.id, action: 'LOGIN_FAILED',
        entityType: 'USER', entityId: user.id,
        detail: JSON.stringify({ failedAttempts: failed }),
      });
    } catch { /* บันทึกไม่ได้ก็ปล่อยผ่าน */ }
    throw new AppError('INVALID_LOGIN', generic);
  }

  // ผ่านด้วยสูตรเดิม -> อัปเกรดเป็น scrypt ทันที ผู้ใช้ไม่ต้องทำอะไร
  const upgrade = result.needsUpgrade ? await scryptHash(password) : null;

  await db.update(users).set({
    failedAttempts: 0,
    lockedUntil: null,
    lastLoginAt: new Date(),
    updatedAt: new Date(),
    ...(upgrade ? { passwordHash: upgrade.hash, salt: upgrade.salt, passwordAlgo: 'scrypt' } : {}),
  }).where(eq(users.id, user.id));

  // ยังบันทึกแถวใน sessions ไว้เพื่อให้เพิกถอนได้ แต่การอ่านหน้าปกติจะไม่แตะตารางนี้
  const sessionId = newId('SES');
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 3_600_000);
  const token = randomBytes(32).toString('hex');
  await db.insert(sessions).values({
    id: sessionId,
    tokenHash: hashToken(token),
    userId: user.id,
    expiresAt,
    lastSeenAt: new Date(),
  });

  const cookieValue = encodeSession({
    sid: sessionId,
    uid: user.id,
    username: user.username,
    name: user.displayName,
    role: user.role,
    mcp: user.mustChangePassword,
    exp: expiresAt.getTime(),
  });

  (await cookies()).set(COOKIE, cookieValue, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_HOURS * 3600,
  });

  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    mustChangePassword: user.mustChangePassword,
  };
}

/**
 * ออกคุกกี้ใบใหม่ให้ session เดิม หลังข้อมูลที่ฝังอยู่ในคุกกี้เปลี่ยน
 *
 * คุกกี้เก็บ role กับ mustChangePassword ไว้ในตัวเพื่อให้อ่านหน้าเว็บได้โดยไม่แตะฐานข้อมูล
 * พอค่าพวกนี้เปลี่ยน คุกกี้ใบเดิมจึงถือค่าเก่าอยู่จนกว่าจะล็อกอินใหม่
 * ตรงนี้เขียนทับให้เลย โดยใช้ session row เดิม อายุเดิม ไม่ได้ต่ออายุให้ใหม่
 */
export async function refreshSessionCookie(): Promise<void> {
  const store = await cookies();
  const payload = decodeSession(store.get(COOKIE)?.value);
  if (!payload) return;

  const [row] = await db
    .select({
      username: users.username,
      displayName: users.displayName,
      role: users.role,
      mustChangePassword: users.mustChangePassword,
    })
    .from(users).where(eq(users.id, payload.uid)).limit(1);
  if (!row) return;

  store.set(COOKIE, encodeSession({
    sid: payload.sid,
    uid: payload.uid,
    username: row.username,
    name: row.displayName,
    role: row.role,
    mcp: row.mustChangePassword,
    exp: payload.exp,
  }), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    // อายุคุกกี้เดินตาม session เดิม ไม่ใช่เริ่มนับใหม่
    expires: new Date(payload.exp),
  });
}

export async function logout(): Promise<void> {
  const store = await cookies();
  const payload = decodeSession(store.get(COOKIE)?.value);
  if (payload) await db.delete(sessions).where(eq(sessions.id, payload.sid));
  store.delete(COOKIE);
}

/**
 * ตัวตนของผู้ใช้ปัจจุบัน อ่านจากคุกกี้ที่เซ็นชื่อไว้ — ไม่มีการ query ฐานข้อมูลเลย
 *
 * ใช้กับการแสดงผลหน้าเว็บ ซึ่งเป็นงานส่วนใหญ่และต้องการความเร็ว
 * ถ้าต้องการความมั่นใจว่า session ยังไม่ถูกเพิกถอน ให้ใช้ requireActiveSession แทน
 */
export const currentUser = cache(async function currentUser(): Promise<SessionUser | null> {
  const payload = decodeSession((await cookies()).get(COOKIE)?.value);
  if (!payload) return null;
  return {
    id: payload.uid,
    username: payload.username,
    displayName: payload.name,
    role: payload.role,
    mustChangePassword: payload.mcp,
  };
});

/**
 * ตรวจกับฐานข้อมูลจริงว่า session ยังใช้ได้และบัญชียังไม่ถูกระงับ
 *
 * ใช้ก่อนการเขียนข้อมูลทุกครั้ง เพราะคุกกี้ที่เซ็นชื่อยังใช้ได้จนหมดอายุแม้จะกดออกจากระบบไปแล้ว
 * แลกความเร็วของการอ่าน กับความถูกต้องของการเขียน
 */
export async function requireActiveSession(roles?: string[]): Promise<SessionUser> {
  const payload = decodeSession((await cookies()).get(COOKIE)?.value);
  if (!payload) throw new AppError('UNAUTHENTICATED', 'กรุณาเข้าสู่ระบบ');

  const [row] = await db
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      role: users.role,
      mustChangePassword: users.mustChangePassword,
      isActive: users.isActive,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, payload.sid), gt(sessions.expiresAt, new Date())))
    .limit(1);

  if (!row) throw new AppError('SESSION_EXPIRED', 'Session หมดอายุ กรุณาเข้าสู่ระบบใหม่');
  if (!row.isActive) throw new AppError('ACCOUNT_DISABLED', 'บัญชีนี้ถูกระงับการใช้งาน');
  if (roles && !roleAllows(row.role, roles)) {
    throw new AppError('FORBIDDEN', 'คุณไม่มีสิทธิ์ดำเนินการนี้');
  }
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    role: row.role,
    mustChangePassword: row.mustChangePassword,
  };
}

export async function requireUser(roles?: string[]): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) throw new AppError('UNAUTHENTICATED', 'กรุณาเข้าสู่ระบบ');
  if (roles && !roleAllows(user.role, roles)) {
    throw new AppError('FORBIDDEN', 'คุณไม่มีสิทธิ์ดำเนินการนี้');
  }
  return user;
}

/**
 * เหมือน requireUser แต่ไล่ไปตั้งรหัสผ่านก่อน ถ้ายังใช้รหัสที่ผู้ดูแลตั้งให้อยู่
 *
 * ใช้กับทุกหน้าที่เป็นงานจริง ยกเว้นหน้าตั้งรหัสผ่านเอง มิฉะนั้นจะวนกลับมาที่เดิมไม่จบ
 * ไม่ดักที่ layout เพราะ layout ไม่รู้ว่ากำลังเปิดหน้าไหนอยู่ จึงกันหน้าตั้งรหัสไม่ได้
 */
export async function requireUserReady(roles?: string[]): Promise<SessionUser> {
  const user = await requireUser(roles);
  if (user.mustChangePassword) redirect('/account/password');
  return user;
}
