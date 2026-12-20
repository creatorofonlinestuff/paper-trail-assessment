/**
 * Single-use role invite codes.
 *
 * A code is shown once to the creator and stored only as a SHA-256 hash.
 * Redemption is atomic in the data layer (conditional UPDATE on used_at) and
 * every redemption is written to the Merkle audit ledger.
 */

import { ROLE_RANK, normalizePermissions, normalizeRole, type AppRole, type SubAdminPermission } from './rbac.ts';

export const INVITE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const INVITE_PREFIX = 'PT';
export const INVITE_GROUPS = 3;
export const INVITE_GROUP_SIZE = 4;
export const INVITE_MIN_HOURS = 1;
export const INVITE_MAX_HOURS = 720;
export const INVITE_DEFAULT_HOURS = 72;

export type InviteStatus = 'pending' | 'redeemed' | 'expired' | 'revoked';

export interface InviteRecord {
  id: string;
  role: AppRole;
  permissions: SubAdminPermission[];
  createdBy: string;
  createdAtMs: number;
  expiresAtMs: number;
  usedBy?: string | null;
  usedAtMs?: number | null;
  revokedAtMs?: number | null;
  note?: string;
}

export interface InviteRedemptionDecision {
  ok: boolean;
  status: InviteStatus;
  reason: string;
}

function randomIndex(bytes: Uint8Array, cursor: { index: number }): number {
  while (cursor.index < bytes.length) {
    const value = bytes[cursor.index++];
    if (value < 224) return value % INVITE_ALPHABET.length;
  }
  return 0;
}

/** Unbiased Crockford-Base32 code, e.g. PT-7K3M-9QXZ-2WHD. */
export function generateInviteCode(randomBytes: (length: number) => Uint8Array): string {
  const needed = INVITE_GROUPS * INVITE_GROUP_SIZE;
  const bytes = randomBytes(needed * 2);
  const cursor = { index: 0 };
  const groups: string[] = [];
  for (let group = 0; group < INVITE_GROUPS; group++) {
    let chunk = '';
    for (let slot = 0; slot < INVITE_GROUP_SIZE; slot++) {
      chunk += INVITE_ALPHABET[randomIndex(bytes, cursor)];
    }
    groups.push(chunk);
  }
  return `${INVITE_PREFIX}-${groups.join('-')}`;
}

/** Uppercases, strips separators and maps ambiguous characters (I/L->1, O->0). */
export function normalizeInviteCode(value: unknown): string {
  const cleaned = String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
  const body = cleaned.startsWith(INVITE_PREFIX) ? cleaned.slice(INVITE_PREFIX.length) : cleaned;
  return body ? `${INVITE_PREFIX}-${body}` : '';
}

export function isWellFormedInviteCode(value: unknown): boolean {
  const normalized = normalizeInviteCode(value);
  const body = normalized.slice(INVITE_PREFIX.length + 1);
  if (body.length !== INVITE_GROUPS * INVITE_GROUP_SIZE) return false;
  return [...body].every((char) => INVITE_ALPHABET.includes(char));
}

export async function hashInviteCode(code: unknown): Promise<string> {
  const normalized = normalizeInviteCode(code);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`papertrail-invite:${normalized}`));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function inviteStatus(invite: InviteRecord, nowMs = Date.now()): InviteStatus {
  if (invite.revokedAtMs) return 'revoked';
  if (invite.usedAtMs || invite.usedBy) return 'redeemed';
  if (invite.expiresAtMs > 0 && invite.expiresAtMs <= nowMs) return 'expired';
  return 'pending';
}

export function canRedeemInvite(
  invite: InviteRecord | null | undefined,
  input: { nowMs?: number; redeemerUid?: string },
): InviteRedemptionDecision {
  if (!invite) return { ok: false, status: 'expired', reason: 'This invite code is not valid.' };
  const status = inviteStatus(invite, input.nowMs ?? Date.now());
  if (status === 'redeemed') {
    return { ok: false, status, reason: 'This invite code has already been used.' };
  }
  if (status === 'revoked') {
    return { ok: false, status, reason: 'This invite code was revoked.' };
  }
  if (status === 'expired') {
    return { ok: false, status, reason: 'This invite code has expired.' };
  }
  if (!input.redeemerUid) {
    return { ok: false, status, reason: 'Sign in before redeeming an invite.' };
  }
  return { ok: true, status, reason: 'Invite code is valid.' };
}

/** Applies the redemption locally; the server repeats it atomically in SQL. */
export function applyInviteRedemption(
  invite: InviteRecord,
  redeemerUid: string,
  nowMs = Date.now(),
): InviteRecord {
  return { ...invite, usedBy: redeemerUid, usedAtMs: nowMs };
}

/** An invite never demotes: the existing assignment wins when it ranks higher. */
export function effectiveInvitedRole(
  existingRole: AppRole | null | undefined,
  invitedRole: AppRole,
): AppRole {
  if (!existingRole) return invitedRole;
  return ROLE_RANK[existingRole] >= ROLE_RANK[invitedRole] ? existingRole : invitedRole;
}

export interface InviteDraftInput {
  role?: unknown;
  permissions?: unknown;
  expiresInHours?: unknown;
  note?: unknown;
}

export interface InviteDraft {
  role: AppRole;
  permissions: SubAdminPermission[];
  expiresInHours: number;
  note: string;
}

export function buildInviteDraft(input: InviteDraftInput = {}): InviteDraft {
  const role = normalizeRole(input.role);
  const hours = Math.round(Number(input.expiresInHours));
  const expiresInHours = Number.isFinite(hours)
    ? Math.min(INVITE_MAX_HOURS, Math.max(INVITE_MIN_HOURS, hours))
    : INVITE_DEFAULT_HOURS;
  return {
    role: role === 'owner' ? 'admin' : role,
    permissions: role === 'sub_admin' ? normalizePermissions(input.permissions) : [],
    expiresInHours,
    note: String(input.note ?? '').trim().slice(0, 200),
  };
}
