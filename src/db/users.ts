import { db } from './index.ts';
import { users } from './schema.ts';
import { eq } from 'drizzle-orm';

export async function getOrCreateUser(uid: string, email: string, displayName = '') {
  try {
    const safeEmail = email || `${uid}@papertrail.user`;
    const safeName = displayName || safeEmail.split('@')[0] || 'Student';
    const existingCount = await db.select({ id: users.id, role: users.role }).from(users).limit(1);
    const defaultRole = existingCount.length === 0 ? 'teacher' : 'student';

    const result = await db
      .insert(users)
      .values({
        uid,
        email: safeEmail,
        displayName: safeName,
        role: defaultRole,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: safeEmail,
          ...(displayName ? { displayName } : {}),
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database query failed in getOrCreateUser:', error);
    throw new Error('Could not load your account profile right now.', { cause: error });
  }
}

export async function updateUserProfile(
  uid: string,
  patch: { username?: string | null; displayName?: string; role?: string; palette?: string },
) {
  try {
    const setValues: Record<string, unknown> = {};
    if (patch.username !== undefined) setValues.username = patch.username;
    if (patch.displayName !== undefined) setValues.displayName = patch.displayName;
    if (patch.role !== undefined) setValues.role = patch.role;
    if (patch.palette !== undefined) setValues.palette = patch.palette;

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
    const existing = await db.select({ uid: users.uid }).from(users).where(eq(users.role, 'teacher')).limit(1);
    if (existing.length > 0 && existing[0].uid !== uid) {
      throw new Error('A teacher account is already configured in this workspace.');
    }
    const updated = await db.update(users).set({ role: 'teacher' }).where(eq(users.uid, uid)).returning();
    return updated[0];
  } catch (error: any) {
    if (error?.message?.includes('already configured')) throw error;
    console.error('Database query failed in claimTeacherRole:', error);
    throw new Error('Could not assign teacher role.', { cause: error });
  }
}
