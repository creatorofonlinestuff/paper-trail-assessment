/** Drizzle persistence for class invites and the privacy roster. */

import { and, desc, eq, notInArray, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { classInvites, classRosterMembers } from './schema.ts';
import {
  normalizeIdentityMode,
  type CertaintyFlag,
  type RosterMember,
} from '../lib/privacy/classInviteEngine.ts';
import type {
  ClassInviteRecord,
  ClassInviteStore,
  ClassPolicySnapshot,
} from '../lib/privacy/classInviteStore.ts';

function toInvite(row: typeof classInvites.$inferSelect): ClassInviteRecord {
  return {
    id: row.id,
    classId: row.classId,
    createdBy: row.createdBy,
    identityMode: normalizeIdentityMode(row.identityMode),
    codeHash: row.codeHash,
    emailDomains: Array.isArray(row.emailDomainsJson) ? row.emailDomainsJson : [],
    blindGrading: row.blindGrading,
    resultsReleased: row.resultsReleased,
    maxUses: row.maxUses,
    usesCount: row.usesCount,
    expiresAtMs: row.expiresAt.getTime(),
    revokedAtMs: row.revokedAt ? row.revokedAt.getTime() : null,
    createdAtMs: row.createdAt.getTime(),
  };
}

function toRoster(row: typeof classRosterMembers.$inferSelect): RosterMember {
  return {
    uid: row.uid,
    displayName: row.displayName,
    email: row.emailCanonical,
    ipAddress: '',
    deviceFingerprint: row.deviceFingerprint,
    sessionFingerprint: row.sessionFingerprint,
    identityMode: normalizeIdentityMode(row.identityMode),
    joinCodeHash: row.joinCodeHash,
    claimTokenHash: row.claimTokenHash,
    claimVerifiedAtMs: row.claimVerifiedAt ? row.claimVerifiedAt.getTime() : null,
    emailVerifiedAtMs: row.emailVerifiedAt ? row.emailVerifiedAt.getTime() : null,
    submittedAtMs: row.submittedAt ? row.submittedAt.getTime() : null,
    resultsReleased: row.resultsReleased,
    published: row.published,
    certaintyFlags: Array.isArray(row.certaintyFlagsJson) ? (row.certaintyFlagsJson as CertaintyFlag[]) : [],
  };
}

export const drizzleClassInviteStore: ClassInviteStore = {
  async createInvite(input) {
    const [row] = await db.insert(classInvites).values({
      classId: input.classId,
      createdBy: input.createdBy,
      identityMode: input.identityMode,
      codeHash: input.codeHash,
      emailDomainsJson: input.emailDomains,
      blindGrading: input.blindGrading,
      maxUses: input.maxUses,
      expiresAt: new Date(input.expiresAtMs),
    }).returning();
    return toInvite(row);
  },

  async findInviteByCodeHash(codeHash) {
    if (!codeHash) return null;
    const [row] = await db.select().from(classInvites).where(eq(classInvites.codeHash, codeHash)).limit(1);
    return row ? toInvite(row) : null;
  },

  async listInvites(classId) {
    const query = db.select().from(classInvites);
    const rows = classId
      ? await query.where(eq(classInvites.classId, classId)).orderBy(desc(classInvites.createdAt)).limit(100)
      : await query.orderBy(desc(classInvites.createdAt)).limit(100);
    return rows.map(toInvite);
  },

  async revokeInvite(id, classId) {
    const rows = await db
      .update(classInvites)
      .set({ revokedAt: new Date() })
      .where(
        classId
          ? and(eq(classInvites.id, id), eq(classInvites.classId, classId))
          : eq(classInvites.id, id),
      )
      .returning({ id: classInvites.id });
    return rows.length > 0;
  },

  /** One conditional UPDATE is the single-use/uses-cap lock. */
  async consumeInvite(id, _redeemedByUid, nowMs = Date.now()) {
    const rows = await db
      .update(classInvites)
      .set({ usesCount: sql`${classInvites.usesCount} + 1` })
      .where(
        and(
          eq(classInvites.id, id),
          sql`${classInvites.revokedAt} IS NULL`,
          sql`${classInvites.expiresAt} > ${new Date(nowMs)}`,
          sql`${classInvites.usesCount} < ${classInvites.maxUses}`,
        ),
      )
      .returning({ id: classInvites.id });
    return rows.length > 0;
  },

  async getClassPolicy(classId) {
    if (!classId) return null;
    const [row] = await db
      .select()
      .from(classInvites)
      .where(eq(classInvites.classId, classId))
      .orderBy(desc(classInvites.createdAt))
      .limit(1);
    if (!row) return null;
    const snapshot: ClassPolicySnapshot = {
      mode: normalizeIdentityMode(row.identityMode),
      emailDomains: Array.isArray(row.emailDomainsJson) ? row.emailDomainsJson : [],
      blindGrading: row.blindGrading,
      resultsReleased: row.resultsReleased,
    };
    return snapshot;
  },

  async listRoster(classId) {
    if (!classId) return [];
    const rows = await db
      .select()
      .from(classRosterMembers)
      .where(eq(classRosterMembers.classId, classId))
      .orderBy(desc(classRosterMembers.createdAt));
    return rows.map(toRoster);
  },

  async getRosterMember(classId, uid) {
    if (!classId || !uid) return null;
    const [row] = await db
      .select()
      .from(classRosterMembers)
      .where(and(eq(classRosterMembers.classId, classId), eq(classRosterMembers.uid, uid)))
      .limit(1);
    return row ? toRoster(row) : null;
  },

  async upsertRosterMember(input) {
    const now = new Date();
    const [row] = await db
      .insert(classRosterMembers)
      .values({
        classId: input.classId,
        uid: input.uid,
        identityMode: input.identityMode,
        displayName: input.displayName || '',
        emailCanonical: input.email || '',
        emailVerifiedAt: input.emailVerifiedAtMs ? new Date(input.emailVerifiedAtMs) : null,
        joinCodeHash: input.joinCodeHash || '',
        claimTokenHash: input.claimTokenHash || '',
        claimVerifiedAt: input.claimVerifiedAtMs ? new Date(input.claimVerifiedAtMs) : null,
        deviceFingerprint: input.deviceFingerprint || '',
        sessionFingerprint: input.sessionFingerprint || '',
        submittedAt: input.submittedAtMs ? new Date(input.submittedAtMs) : null,
        resultsReleased: Boolean(input.resultsReleased),
        published: input.published !== false,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [classRosterMembers.classId, classRosterMembers.uid],
        set: {
          identityMode: input.identityMode,
          displayName: input.displayName || '',
          emailCanonical: input.email || '',
          emailVerifiedAt: input.emailVerifiedAtMs ? new Date(input.emailVerifiedAtMs) : null,
          joinCodeHash: input.joinCodeHash || '',
          claimTokenHash: input.claimTokenHash || '',
          claimVerifiedAt: input.claimVerifiedAtMs ? new Date(input.claimVerifiedAtMs) : null,
          deviceFingerprint: input.deviceFingerprint || '',
          sessionFingerprint: input.sessionFingerprint || '',
          submittedAt: input.submittedAtMs ? new Date(input.submittedAtMs) : null,
          updatedAt: now,
        },
      })
      .returning();
    return toRoster(row);
  },

  async updateRosterClaim(input) {
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (input.claimTokenHash !== undefined) patch.claimTokenHash = input.claimTokenHash;
    if (input.claimVerifiedAtMs !== undefined) {
      patch.claimVerifiedAt = input.claimVerifiedAtMs ? new Date(input.claimVerifiedAtMs) : null;
    }
    if (input.emailCanonical !== undefined) patch.emailCanonical = input.emailCanonical;
    if (input.emailVerifiedAtMs !== undefined) {
      patch.emailVerifiedAt = input.emailVerifiedAtMs ? new Date(input.emailVerifiedAtMs) : null;
    }
    const [row] = await db
      .update(classRosterMembers)
      .set(patch)
      .where(and(eq(classRosterMembers.classId, input.classId), eq(classRosterMembers.uid, input.uid)))
      .returning();
    return row ? toRoster(row) : null;
  },

  /** Withheld papers are excluded in SQL, so a bulk action cannot publish them. */
  async releaseResults(input) {
    const withheld = input.withheldUids.filter(Boolean);
    const rows = await db
      .update(classRosterMembers)
      .set({ resultsReleased: true, updatedAt: new Date(input.releasedAtMs) })
      .where(
        withheld.length > 0
          ? and(eq(classRosterMembers.classId, input.classId), notInArray(classRosterMembers.uid, withheld))
          : eq(classRosterMembers.classId, input.classId),
      )
      .returning({ id: classRosterMembers.id });
    return rows.length;
  },
};
