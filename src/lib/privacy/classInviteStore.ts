/**
 * Persistence-facing contracts for class invites and the privacy roster.
 * Kept pure (no DB imports) so routes can be tested with an in-memory store.
 */

import type { IdentityMode, RosterMember } from './classInviteEngine.ts';

export interface ClassInviteRecord {
  id: string;
  classId: string;
  createdBy: string;
  identityMode: IdentityMode;
  codeHash: string;
  emailDomains: string[];
  blindGrading: boolean;
  resultsReleased: boolean;
  maxUses: number;
  usesCount: number;
  expiresAtMs: number;
  revokedAtMs?: number | null;
  createdAtMs: number;
}

export interface ClassPolicySnapshot {
  mode: IdentityMode;
  emailDomains: string[];
  blindGrading: boolean;
  resultsReleased: boolean;
}

export interface ClassInviteStore {
  createInvite(input: {
    classId: string;
    createdBy: string;
    identityMode: IdentityMode;
    codeHash: string;
    emailDomains: string[];
    blindGrading: boolean;
    maxUses: number;
    expiresAtMs: number;
  }): Promise<ClassInviteRecord>;
  findInviteByCodeHash(codeHash: string): Promise<ClassInviteRecord | null>;
  listInvites(classId?: string): Promise<ClassInviteRecord[]>;
  revokeInvite(id: string, classId?: string): Promise<boolean>;
  /** Atomic conditional increment; false means used up, revoked or expired. */
  consumeInvite(id: string, redeemedByUid: string, nowMs?: number): Promise<boolean>;
  getClassPolicy(classId: string): Promise<ClassPolicySnapshot | null>;
  listRoster(classId: string): Promise<RosterMember[]>;
  getRosterMember(classId: string, uid: string): Promise<RosterMember | null>;
  upsertRosterMember(input: RosterMember & { classId: string }): Promise<RosterMember>;
  updateRosterClaim(input: {
    classId: string;
    uid: string;
    claimTokenHash?: string;
    claimVerifiedAtMs?: number | null;
    emailCanonical?: string;
    emailVerifiedAtMs?: number | null;
  }): Promise<RosterMember | null>;
  releaseResults(input: { classId: string; withheldUids: string[]; releasedAtMs: number }): Promise<number>;
}
