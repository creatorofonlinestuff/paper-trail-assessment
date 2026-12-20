/**
 * Merkle audit ledger for administrative actions.
 *
 * Every entry commits to its predecessor (prevHash) so the trail is
 * append-only and tamper-evident, and the Merkle root gives a single
 * O(1)-size fingerprint of the whole history.
 */

export const AUDIT_GENESIS_HASH = '0'.repeat(64);

export interface AuditLedgerEntry {
  id?: string;
  actorUid: string;
  actorRole: string;
  targetUid: string;
  action: string;
  detail: Record<string, unknown>;
  createdAtMs: number;
  prevHash?: string;
  entryHash?: string;
}

export interface AuditLedgerVerification {
  valid: boolean;
  brokenAtIndex: number | null;
  merkleRoot: string;
  entryHashes: string[];
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Stable key order so the same entry always hashes identically. */
export function canonicalAuditPayload(entry: AuditLedgerEntry): string {
  const detailKeys = Object.keys(entry.detail || {}).sort();
  const detail = detailKeys.map((key) => [key, entry.detail[key]]);
  return JSON.stringify([
    String(entry.actorUid || ''),
    String(entry.actorRole || ''),
    String(entry.targetUid || ''),
    String(entry.action || ''),
    detail,
    Number(entry.createdAtMs || 0),
  ]);
}

/** entryHash = SHA-256(prevHash || ':' || canonical payload). */
export async function auditEntryHash(entry: AuditLedgerEntry, prevHash = AUDIT_GENESIS_HASH): Promise<string> {
  return sha256Hex(`${prevHash}:${canonicalAuditPayload(entry)}`);
}

/** Assigns prevHash/entryHash links to an ordered list of entries. */
export async function buildAuditLedger(entries: AuditLedgerEntry[]): Promise<AuditLedgerEntry[]> {
  const ledger: AuditLedgerEntry[] = [];
  let previous = AUDIT_GENESIS_HASH;
  for (const entry of entries) {
    const entryHash = await auditEntryHash(entry, previous);
    ledger.push({ ...entry, prevHash: previous, entryHash });
    previous = entryHash;
  }
  return ledger;
}

/** Merkle root over the entry hashes (odd node is paired with itself). */
export async function auditMerkleRoot(entryHashes: string[]): Promise<string> {
  if (!entryHashes.length) return sha256Hex('');
  let level = [...entryHashes];
  while (level.length > 1) {
    const next: string[] = [];
    for (let index = 0; index < level.length; index += 2) {
      const left = level[index];
      const right = level[index + 1] ?? left;
      next.push(await sha256Hex(`node:${left}:${right}`));
    }
    level = next;
  }
  return level[0];
}

/** Recomputes the chain and reports the first entry that fails to verify. */
export async function verifyAuditLedger(entries: AuditLedgerEntry[]): Promise<AuditLedgerVerification> {
  const entryHashes: string[] = [];
  let previous = AUDIT_GENESIS_HASH;
  let brokenAtIndex: number | null = null;
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (entry.prevHash != null && entry.prevHash !== previous) {
      brokenAtIndex = index;
      break;
    }
    const expected = await auditEntryHash(entry, previous);
    if (entry.entryHash != null && entry.entryHash !== expected) {
      brokenAtIndex = index;
      break;
    }
    entryHashes.push(expected);
    previous = expected;
  }
  return {
    valid: brokenAtIndex === null,
    brokenAtIndex,
    merkleRoot: await auditMerkleRoot(entryHashes),
    entryHashes,
  };
}
