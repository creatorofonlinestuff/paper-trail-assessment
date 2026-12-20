import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIT_GENESIS_HASH,
  auditMerkleRoot,
  buildAuditLedger,
  canonicalAuditPayload,
  verifyAuditLedger,
  type AuditLedgerEntry,
} from './auditLedger.ts';

const entries: AuditLedgerEntry[] = [
  { actorUid: 'uid_admin', actorRole: 'admin', targetUid: 'uid_a', action: 'role_granted', detail: { role: 'teacher' }, createdAtMs: 1700000000000 },
  { actorUid: 'uid_admin', actorRole: 'admin', targetUid: 'uid_b', action: 'invite_created', detail: { role: 'member' }, createdAtMs: 1700000001000 },
  { actorUid: 'uid_owner', actorRole: 'owner', targetUid: 'uid_a', action: 'role_revoked', detail: { role: 'member' }, createdAtMs: 1700000002000 },
];

test('the ledger chains each entry to its predecessor from genesis', async () => {
  const ledger = await buildAuditLedger(entries);
  assert.equal(ledger[0].prevHash, AUDIT_GENESIS_HASH);
  for (let index = 1; index < ledger.length; index++) {
    assert.equal(ledger[index].prevHash, ledger[index - 1].entryHash);
  }
  assert.equal(ledger[0].entryHash, (await buildAuditLedger(entries))[0].entryHash);
});

test('canonical payload is key-order independent for detail', () => {
  const base: AuditLedgerEntry = { ...entries[0], detail: { a: 1, b: 2 } };
  const reordered: AuditLedgerEntry = { ...entries[0], detail: { b: 2, a: 1 } };
  assert.equal(canonicalAuditPayload(base), canonicalAuditPayload(reordered));
});

test('verification passes for an untouched ledger and exposes a Merkle root', async () => {
  const ledger = await buildAuditLedger(entries);
  const verification = await verifyAuditLedger(ledger);
  assert.equal(verification.valid, true);
  assert.equal(verification.brokenAtIndex, null);
  assert.equal(verification.merkleRoot, await auditMerkleRoot(verification.entryHashes));
  assert.equal(verification.merkleRoot.length, 64);
});

test('any edited, reordered or injected entry breaks the chain at that index', async () => {
  const ledger = await buildAuditLedger(entries);
  const edited = ledger.map((entry, index) => (index === 1 ? { ...entry, action: 'role_revoked' } : entry));
  assert.deepEqual(await verifyAuditLedger(edited), { ...(await verifyAuditLedger(edited)), valid: false, brokenAtIndex: 1 });

  const reordered = [ledger[1], ledger[0], ledger[2]];
  assert.equal((await verifyAuditLedger(reordered)).brokenAtIndex, 0);

  const injected = [...ledger];
  injected.splice(1, 0, { ...ledger[1], action: 'forged_entry' });
  assert.equal((await verifyAuditLedger(injected)).brokenAtIndex, 1);
});

test('the Merkle root is empty-tree stable, order-sensitive and leaf-sensitive', async () => {
  const hashes = ['a', 'b', 'c'];
  assert.equal(await auditMerkleRoot([]), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(await auditMerkleRoot(hashes), await auditMerkleRoot(hashes));
  assert.notEqual(await auditMerkleRoot(hashes), await auditMerkleRoot(['b', 'a', 'c']));
  assert.notEqual(await auditMerkleRoot(hashes), await auditMerkleRoot(['a', 'b', 'c2']));
  assert.notEqual(await auditMerkleRoot(['a']), await auditMerkleRoot(['']));
});
