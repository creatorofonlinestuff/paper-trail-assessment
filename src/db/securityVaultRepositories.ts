/** Persistence for password-locked assessment vaults (ciphertext only). */

import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { securityVaults } from './schema.ts';
import type { VaultEnvelope } from '../lib/security/passwordVault.ts';

export interface SecurityVaultRecord {
  id: string;
  ownerUid: string;
  assessmentId: string | null;
  label: string;
  envelope: VaultEnvelope;
  passwordHash: string;
  notBeforeMs: number | null;
  notAfterMs: number | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SecurityVaultSummary {
  id: string;
  assessmentId: string | null;
  label: string;
  kdf: string;
  alg: string;
  notBeforeMs: number | null;
  notAfterMs: number | null;
  createdAtMs: number;
}

function toRecord(row: typeof securityVaults.$inferSelect): SecurityVaultRecord {
  return {
    id: row.id,
    ownerUid: row.ownerUid,
    assessmentId: row.assessmentId,
    label: row.label,
    envelope: row.envelopeJson as unknown as VaultEnvelope,
    passwordHash: row.passwordHash,
    notBeforeMs: row.notBefore ? row.notBefore.getTime() : null,
    notAfterMs: row.notAfter ? row.notAfter.getTime() : null,
    createdAtMs: row.createdAt.getTime(),
    updatedAtMs: row.updatedAt.getTime(),
  };
}

export function toSummary(record: SecurityVaultRecord): SecurityVaultSummary {
  return {
    id: record.id,
    assessmentId: record.assessmentId,
    label: record.label,
    kdf: record.envelope.kdf,
    alg: record.envelope.alg,
    notBeforeMs: record.notBeforeMs,
    notAfterMs: record.notAfterMs,
    createdAtMs: record.createdAtMs,
  };
}

export async function createSecurityVault(input: {
  ownerUid: string;
  assessmentId?: string | null;
  label?: string;
  envelope: VaultEnvelope;
  passwordHash: string;
  notBeforeMs?: number | null;
  notAfterMs?: number | null;
}): Promise<SecurityVaultRecord> {
  const [row] = await db
    .insert(securityVaults)
    .values({
      ownerUid: input.ownerUid,
      assessmentId: input.assessmentId ? String(input.assessmentId).slice(0, 200) : null,
      label: String(input.label || '').slice(0, 200),
      envelopeJson: input.envelope as unknown as Record<string, any>,
      passwordHash: input.passwordHash,
      notBefore: input.notBeforeMs ? new Date(input.notBeforeMs) : null,
      notAfter: input.notAfterMs ? new Date(input.notAfterMs) : null,
    })
    .returning();
  return toRecord(row);
}

export async function getSecurityVault(ownerUid: string, vaultId: string): Promise<SecurityVaultRecord | null> {
  const [row] = await db
    .select()
    .from(securityVaults)
    .where(and(eq(securityVaults.id, vaultId), eq(securityVaults.ownerUid, ownerUid)))
    .limit(1);
  return row ? toRecord(row) : null;
}

export async function listSecurityVaults(ownerUid: string, limit = 30): Promise<SecurityVaultRecord[]> {
  const rows = await db
    .select()
    .from(securityVaults)
    .where(eq(securityVaults.ownerUid, ownerUid))
    .orderBy(desc(securityVaults.createdAt))
    .limit(Math.max(1, Math.min(100, limit)));
  return rows.map(toRecord);
}

export async function deleteSecurityVault(ownerUid: string, vaultId: string): Promise<boolean> {
  const rows = await db
    .delete(securityVaults)
    .where(and(eq(securityVaults.id, vaultId), eq(securityVaults.ownerUid, ownerUid)))
    .returning({ id: securityVaults.id });
  return rows.length > 0;
}
