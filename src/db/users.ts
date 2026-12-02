import crypto from 'crypto';
import { eq, or } from 'drizzle-orm';
import { db } from './index.ts';
import { users } from './schema.ts';

const STUDENT_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateStudentCode(): string {
  const bytes = crypto.randomBytes(5);
  let suffix = '';
  for (let i = 0; i < 5; i++) {
    suffix += STUDENT_CODE_ALPHABET[bytes[i] % STUDENT_CODE_ALPHABET.length];
  }
  return `S${suffix}`;
}

async function allocateUniqueStudentCode(): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = generateStudentCode();
    const existing = await db.select({ id: users.id }).from(users).where(eq(users.studentCode, candidate)).limit(1);
    if (existing.length === 0) return candidate;
  }
  return `S${crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 7)}`;
}

async function ensureStudentCodeOnUser(user: any) {
  if (!user || user.studentCode) return user;
  const code = await allocateUniqueStudentCode();
  const [updated] = await db
    .update(users)
    .set({ studentCode: code })
    .where(eq(users.uid, user.uid))
    .returning();
  return updated || { ...user, studentCode: code };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export async function getOrCreateUser(uid: string, email: string, displayName = '') {
  try {
    const safeEmail = email || `${uid}@papertrail.user`;
    const safeName = displayName || safeEmail.split('@')[0] || 'Student';
    const [existingSelf] = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (existingSelf) {
      let current = await ensureStudentCodeOnUser(existingSelf);
      const shouldPromoteToDual = !uid.startsWith('guest_') && current.role !== 'teacher';
      const shouldSyncName = Boolean(displayName && displayName !== current.displayName && current.authType === 'firebase');
      if (shouldPromoteToDual || shouldSyncName) {
        const [updated] = await db
          .update(users)
          .set({
            ...(shouldPromoteToDual ? { role: 'teacher' } : {}),
            ...(shouldSyncName ? { displayName, email: safeEmail } : {}),
          })
          .where(eq(users.uid, uid))
          .returning();
        current = updated || current;
      }
      return current;
    }

    const isGuestUid = uid.startsWith('guest_');
    const defaultRole = isGuestUid ? 'student' : 'teacher';
    const studentCode = await allocateUniqueStudentCode();

    const result = await db
      .insert(users)
      .values({
        uid,
        email: safeEmail,
        displayName: safeName,
        authType: isGuestUid ? 'guest' : uid.startsWith('local_') ? 'credentials' : 'firebase',
        role: defaultRole,
        activeView: defaultRole,
        studentCode,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: safeEmail,
          ...(!isGuestUid ? { role: 'teacher' } : {}),
          ...(displayName ? { displayName } : {}),
        },
      })
      .returning();

    return await ensureStudentCodeOnUser(result[0]);
  } catch (error) {
    console.error('Database query failed in getOrCreateUser:', error);
    throw new Error('Could not load your account profile right now.', { cause: error });
  }
}

export async function registerLocalUser(input: {
  displayName: string;
  username: string;
  email: string;
  password: string;
  requestedRole?: 'teacher' | 'student';
}) {
  const cleanName = input.displayName.trim();
  const cleanUsername = input.username.trim().toLowerCase();
  const cleanEmail = input.email.trim().toLowerCase();
  if (!cleanName) throw new Error('Enter your display name.');
  if (!/^[a-z0-9_]{3,24}$/.test(cleanUsername)) {
    throw new Error('Username must be 3–24 lowercase letters, numbers, or underscores.');
  }
  if (!cleanEmail.includes('@')) throw new Error('Enter a valid email address.');
  if (input.password.length < 8) throw new Error('Password must be at least 8 characters.');

  try {
    const existing = await db
      .select({ id: users.id, username: users.username, email: users.email })
      .from(users)
      .where(or(eq(users.username, cleanUsername), eq(users.email, cleanEmail)))
      .limit(1);
    if (existing.length > 0) {
      if (existing[0].username === cleanUsername) throw new Error('That username is already taken.');
      throw new Error('An account with that email already exists. Try signing in instead.');
    }

    const role = 'teacher';
    const uid = `local_${crypto.randomUUID()}`;
    const studentCode = await allocateUniqueStudentCode();
    const [created] = await db
      .insert(users)
      .values({
        uid,
        email: cleanEmail,
        displayName: cleanName,
        username: cleanUsername,
        passwordHash: hashPassword(input.password),
        authType: 'credentials',
        role,
        activeView: 'teacher',
        palette: 'roseberry-mint',
        studentCode,
      })
      .returning();
    return created;
  } catch (error: any) {
    if (error?.message?.includes('already') || error?.message?.includes('must be')) throw error;
    console.error('Database query failed in registerLocalUser:', error);
    throw new Error('Could not create your account right now.', { cause: error });
  }
}

export async function authenticateLocalUser(identifier: string, password: string) {
  const clean = identifier.trim().toLowerCase();
  if (!clean || !password) throw new Error('Enter your username or email and password.');
  try {
    const [found] = await db
      .select()
      .from(users)
      .where(or(eq(users.username, clean), eq(users.email, clean)))
      .limit(1);
    if (!found || !found.passwordHash || !verifyPassword(password, found.passwordHash)) {
      throw new Error('Username/email or password is incorrect.');
    }
    let current = await ensureStudentCodeOnUser(found);
    if (current && !String(current.uid || '').startsWith('guest_') && current.role !== 'teacher') {
      const [promoted] = await db
        .update(users)
        .set({ role: 'teacher' })
        .where(eq(users.uid, current.uid))
        .returning();
      if (promoted) current = promoted;
    }
    return current;
  } catch (error: any) {
    if (error?.message?.includes('incorrect') || error?.message?.includes('Enter your')) throw error;
    console.error('Database query failed in authenticateLocalUser:', error);
    throw new Error('Could not sign in right now.', { cause: error });
  }
}

export async function createGuestUser(displayName: string, preferredStudentCode?: string) {
  const cleanName = displayName.trim();
  if (!cleanName) throw new Error('Enter your name before joining.');
  try {
    const uid = `guest_${crypto.randomUUID()}`;
    const cleanPreferred = String(preferredStudentCode || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    let studentCode = '';
    if (cleanPreferred.length >= 3 && cleanPreferred.length <= 12) {
      const taken = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.studentCode, cleanPreferred))
        .limit(1);
      if (taken.length === 0) studentCode = cleanPreferred;
    }
    if (!studentCode) studentCode = await allocateUniqueStudentCode();

    const [created] = await db
      .insert(users)
      .values({
        uid,
        email: `${uid}@guest.papertrail`,
        displayName: cleanName.slice(0, 60),
        authType: 'guest',
        role: 'student',
        activeView: 'student',
        palette: 'roseberry-mint',
        studentCode,
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Database query failed in createGuestUser:', error);
    throw new Error('Could not create a guest session right now.', { cause: error });
  }
}

export async function findOrCreateStudentByCode(studentCode: string, displayNameHint = '') {
  const cleanCode = String(studentCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (!cleanCode) {
    throw new Error('Enter a valid student code.');
  }
  try {
    const [existing] = await db.select().from(users).where(eq(users.studentCode, cleanCode)).limit(1);
    if (existing) {
      return existing;
    }
    const fallbackName = displayNameHint.trim() || `Student ${cleanCode}`;
    return await createGuestUser(fallbackName, cleanCode);
  } catch (error) {
    console.error('Database query failed in findOrCreateStudentByCode:', error);
    throw new Error('Could not verify your student code right now.', { cause: error });
  }
}

export async function updateUserProfile(
  uid: string,
  patch: {
    username?: string | null;
    displayName?: string;
    role?: string;
    activeView?: 'teacher' | 'student';
    palette?: string;
  },
) {
  try {
    const setValues: Record<string, unknown> = {};
    if (patch.username !== undefined) setValues.username = patch.username;
    if (patch.displayName !== undefined) setValues.displayName = patch.displayName;
    if (patch.role !== undefined) setValues.role = patch.role;
    if (patch.activeView !== undefined && !uid.startsWith('guest_')) {
      setValues.activeView = patch.activeView === 'student' ? 'student' : 'teacher';
    }
    if (patch.palette !== undefined) setValues.palette = patch.palette;

    if (Object.keys(setValues).length === 0) {
      const [existing] = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
      return existing || null;
    }

    const result = await db.update(users).set(setValues).where(eq(users.uid, uid)).returning();
    return result[0] || null;
  } catch (error: any) {
    console.error('Database query failed in updateUserProfile:', error);
    if (error?.code === '23505') {
      const conflictError: any = new Error('That username is already taken.');
      conflictError.code = '23505';
      throw conflictError;
    }
    throw new Error('Could not update profile settings.', { cause: error });
  }
}

export async function hasTeacherAccount() {
  try {
    const rows = await db.select({ id: users.id }).from(users).where(eq(users.role, 'teacher')).limit(1);
    return rows.length > 0;
  } catch (error) {
    console.error('Database query failed in hasTeacherAccount:', error);
    throw new Error('Could not verify workspace roles.', { cause: error });
  }
}

export async function claimTeacherRole(uid: string) {
  try {
    if (uid.startsWith('guest_')) {
      throw new Error('Guest code sessions cannot claim a teacher workspace. Sign in or register an account.');
    }
    const updated = await db.update(users).set({ role: 'teacher' }).where(eq(users.uid, uid)).returning();
    return updated[0];
  } catch (error: any) {
    if (error?.message?.includes('Guest code')) throw error;
    console.error('Database query failed in claimTeacherRole:', error);
    throw new Error('Could not assign teacher role.', { cause: error });
  }
}
