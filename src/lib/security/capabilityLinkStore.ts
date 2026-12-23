/** Persistence contract for revocable capability links (Schema v16). */

import type { CapabilityTarget } from './polymorphicLink.ts';

export interface CapabilityLinkRecord {
  id: string;
  ownerUid: string;
  nonce: string;
  tokenHash: string;
  targetKind: string;
  target: CapabilityTarget;
  boundUserId: string | null;
  seatHash: string | null;
  notBeforeMs: number;
  expiresAtMs: number;
  revokedAtMs: number | null;
  createdAtMs: number;
}

export interface CreateCapabilityLinkInput {
  ownerUid: string;
  nonce: string;
  tokenHash: string;
  targetKind: string;
  target: CapabilityTarget;
  boundUserId?: string | null;
  seatHash?: string | null;
  notBeforeMs: number;
  expiresAtMs: number;
}

export interface CapabilityLinkStore {
  create(input: CreateCapabilityLinkInput): Promise<CapabilityLinkRecord>;
  findByNonce(nonce: string): Promise<CapabilityLinkRecord | null>;
  listByOwner(ownerUid: string): Promise<CapabilityLinkRecord[]>;
  revoke(ownerUid: string, linkId: string): Promise<boolean>;
}

export interface PublicCapabilityLink {
  id: string;
  nonce: string;
  targetKind: string;
  target: CapabilityTarget;
  boundUserId: string | null;
  seatLocked: boolean;
  status: 'active' | 'revoked' | 'expired';
  notBeforeIso: string;
  expiresAtIso: string;
  revokedAtIso: string | null;
  createdAtIso: string;
}

/** Metadata-only projection; the sealed token and its hash are never returned. */
export function toPublicCapabilityLink(
  record: CapabilityLinkRecord,
  nowMs = Date.now(),
): PublicCapabilityLink {
  const status: PublicCapabilityLink['status'] =
    record.revokedAtMs !== null ? 'revoked' : record.expiresAtMs <= nowMs ? 'expired' : 'active';
  return {
    id: record.id,
    nonce: record.nonce,
    targetKind: record.targetKind,
    target: record.target,
    boundUserId: record.boundUserId,
    seatLocked: Boolean(record.seatHash),
    status,
    notBeforeIso: new Date(record.notBeforeMs).toISOString(),
    expiresAtIso: new Date(record.expiresAtMs).toISOString(),
    revokedAtIso: record.revokedAtMs === null ? null : new Date(record.revokedAtMs).toISOString(),
    createdAtIso: new Date(record.createdAtMs).toISOString(),
  };
}
