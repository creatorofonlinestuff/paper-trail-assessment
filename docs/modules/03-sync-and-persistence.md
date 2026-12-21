# 03 · Sync & Persistence

> Code-complete blueprint for the local-first pipeline: Merkle-DAG version
> snapshots, Rabin content-defined chunking, the Delta-CRDT outbox, the
> IndexedDB write-ahead transport, embedded PGlite and Firestore hydration.

## 1. Purpose & real-world problem solved

A classroom loses Wi-Fi mid-essay. The app must keep accepting edits, keep
every acknowledged write, and reconcile later without duplicating or dropping a
single delta. At the same time a serverless cold start has no disk, so the
durable copy has to live somewhere else.

The answer is three layers with one rule - **local commit first, mirror
second**:

1. **Version history** is an immutable, content-addressed Merkle DAG.
2. **Delta sync** is a join-semilattice: merges are commutative, associative
   and idempotent, and acknowledgements are monotonic.
3. **Transport** is IndexedDB when available, a journaled localStorage
   fallback otherwise, with Firestore as the durable mirror and PGlite as the
   fast relational engine.

## 2. Architecture & data flow

```
 Teacher edit
      │
      ▼
 recordTestVersion ──► TestVersionSnapshot (SHA-256 content hash, Merkle root)
      │                        │
      │                        ├─ rabinChunks → VersionChunkRef[]
      │                        └─ parentHash → immutable DAG
      ▼
 createSyncDelta ──► SyncDelta { id, baseHash, targetHash, ops }
      │
      ▼
 IdbTransport.putMany('delta_outbox')          ◄── local commit (acknowledged)
      │
      ├─ FirebaseBridge.mirrorDeltas ──► Firestore  <namespace>:delta_outbox
      │
      ▼
 drainOutbox (online + fresh heartbeat + causal head)
      │
      ▼
 acknowledgeOutboxDeltas ──► ackedAtMs (monotonic) ──► mirrored ack
      │
      ▼
 cold start: FirebaseBridge.hydrate(assessmentId)
      │
      ▼
 IdbTransport ──► PGlite (relational) / UI (last-known-good snapshot)
```

## 3. Public TypeScript contracts & equations

```ts
export interface VersionChunkRef { hash: string; bytes: number; }

export interface TestVersionSnapshot {
  id: string; assessmentId: string; version: number; createdAtMs: number;
  author: string; label: string; content: string;
  contentHash: string;      // SHA-256(content)
  parentHash: string;       // previous merkleRoot
  merkleRoot: string;       // SHA-256(version|contentHash|parent|chunk hashes)
  chunks: VersionChunkRef[];
  bytes: number;
}

export interface SyncDelta {
  id: string; assessmentId: string; baseHash: string; targetHash: string;
  deviceId: string; createdAtMs: number; ackedAtMs?: number;
  ops: Array<{ op: 'put' | 'remove'; path: string; value?: unknown }>;
}

export type TransportBackend = 'indexeddb' | 'localstorage' | 'unavailable';
export interface TransportWriteResult { ok: boolean; backend: TransportBackend; written: number; reason?: string; }
export interface MerkleBlock { hash: string; content: string; bytes: number; createdAtMs: number; }
export interface SessionSnapshot { id: string; assessmentId: string; headHash: string; contentHash: string; savedAtMs: number; bytes: number; meta?: Record<string, unknown>; }

export interface FirestoreLike {
  get(collection: string, id: string): Promise<Record<string, unknown> | null>;
  set(collection: string, id: string, data: Record<string, unknown>, options?: { merge?: boolean }): Promise<void>;
  query(collection: string, field: string, value: unknown, limit?: number): Promise<FirestoreDoc[]>;
}

export interface BridgeHealth {
  namespace: string; deviceId: string; pendingDeltas: number;
  lastHydratedAtMs: number | null; lastError: string | null;
}

export interface KeysetCursor { updatedAtMs: number; id: string; }
export interface KeysetPage<T> { items: T[]; nextCursor: string | null; hasMore: boolean; }
```

**Governing equations**

- Merkle leaf/node: `leaf = SHA-256("papertrail:leaf:" + value)`,
  `node = SHA-256("papertrail:node:" + left + right)` (odd node duplicates).
- Snapshot root: `root = SHA-256("v" + version + "|" + contentHash + "|" + parentHash + "|" + chunks.join("|"))`.
- Rabin rolling hash (window 32, base 257):
  `H_i = (H_{i−1}·257 + c_i) mod 2³²`, subtract `c_{i−32}·257³¹`; cut when
  `(H_i & (2^b − 1)) = 0`.
- Delta merge (join-semilattice):
  `merge(d, d) = d` (idempotent), `merge(d₁, d₂) = merge(d₂, d₁)`
  (commutative), `ackedAtMs = a₁ ?? a₂` (monotonic).
- Outbox key: `delta:<assessmentId>:<deltaId>`.
- Causal drain: a delta is eligible only when `baseHash ∈ heads`;
  after ack, `heads ← heads ∪ { targetHash }`.
- Keyset page predicate (newest first):
  `(updated_at, id) < (t_cursor, id_cursor)` implemented as
  `updated_at < t OR (updated_at = t AND id < id_cursor)`.
- Cursor wire: `"v1." + base64url(JSON.stringify({ t, i }))`.
- Firestore mirror key: `${namespace}:${collection}` and
  `${assessmentId}:${deltaId}` for outbox documents.

## 4. Core reference implementation

### 4.1 Rabin chunking and the Merkle-DAG snapshot

```ts
export function rabinChunks(text: string, options: { minSize?: number; maxSize?: number; maskBits?: number } = {}): string[] {
  const value = String(text || '');
  if (!value) return [];
  const minSize = Math.max(16, options.minSize ?? 256);
  const maxSize = Math.max(minSize * 2, options.maxSize ?? 4096);
  const mask = (1 << (options.maskBits ?? 10)) - 1;
  const base = 257;
  const window = 32;
  let basePow = 1;
  for (let index = 0; index < window - 1; index++) basePow = Math.imul(basePow, base) >>> 0;
  const chunks: string[] = [];
  let start = 0;
  while (start < value.length) {
    let hash = 0;
    const end = Math.min(value.length, start + maxSize);
    let cut = end;
    for (let index = start; index < end; index++) {
      if (index - start >= window) hash = (hash - Math.imul(value.charCodeAt(index - window), basePow)) >>> 0;
      hash = (Math.imul(hash, base) + value.charCodeAt(index)) >>> 0;
      if (index - start + 1 >= Math.max(minSize, window) && (hash & mask) === 0) { cut = index + 1; break; }
    }
    chunks.push(value.slice(start, cut));
    start = cut;
  }
  return chunks;
}

export async function createTestVersion(input: {
  assessmentId: string; version: number; content: string; author: string;
  label?: string; parentHash?: string; nowMs?: number;
}): Promise<TestVersionSnapshot> {
  const content = String(input.content || '');
  const contentHash = await sha256Hex(content);
  const chunks = chunkRefs(content);
  const parentHash = String(input.parentHash || '');
  const nowMs = Number(input.nowMs) || Date.now();
  const merkleRoot = await sha256Hex(
    [`v${input.version}`, contentHash, parentHash, ...chunks.map((chunk) => chunk.hash)].join('|'),
  );
  return {
    id: `ver_${merkleRoot.slice(0, 12)}_${nowMs.toString(36)}`,
    assessmentId: String(input.assessmentId || 'draft'),
    version: Math.max(1, Math.round(Number(input.version) || 1)),
    createdAtMs: nowMs,
    author: String(input.author || 'Teacher').slice(0, 80),
    label: String(input.label || `Version ${input.version}`).slice(0, 120),
    content, contentHash, parentHash, merkleRoot, chunks, bytes: content.length,
  };
}
```

`recordTestVersion` appends the snapshot, dedupes identical content by
`contentHash`, chains `parentHash = head.merkleRoot`, and caps history at 80.
`restoreTestVersion` returns the old content without deleting the newer
version, so a mistaken restore is itself restorable.

### 4.2 Delta-CRDT merge and monotonic acknowledgement

```ts
export function mergeSyncDeltas(existing: SyncDelta[], incoming: SyncDelta[]): SyncDelta[] {
  const byId = new Map<string, SyncDelta>();
  for (const delta of [...existing, ...incoming]) {
    if (!delta?.id) continue;
    const previous = byId.get(delta.id);
    if (!previous) { byId.set(delta.id, { ...delta, ops: [...(delta.ops || [])] }); continue; }
    byId.set(delta.id, {
      ...previous,
      ackedAtMs: previous.ackedAtMs ?? delta.ackedAtMs,
      ops: previous.ops.length >= delta.ops.length ? previous.ops : delta.ops,
    });
  }
  return [...byId.values()].sort((a, b) => a.createdAtMs - b.createdAtMs || a.id.localeCompare(b.id));
}

export function acknowledgeDeltas(deltas: SyncDelta[], ids: string[], nowMs = Date.now()): SyncDelta[] {
  const ack = new Set(ids);
  return (deltas || []).map((delta) => (ack.has(delta.id) ? { ...delta, ackedAtMs: delta.ackedAtMs ?? nowMs } : delta));
}
```

### 4.3 IndexedDB transport wiring and causal drain

```ts
export async function persistOutboxDeltas(
  transport: IdbTransport, assessmentId: string, incoming: SyncDelta[],
): Promise<{ deltas: SyncDelta[]; result: TransportWriteResult }> {
  const existing = await loadOutboxDeltas(transport, assessmentId);
  const merged = mergeSyncDeltas(existing, incoming);
  const result = await transport.putMany(
    'delta_outbox',
    merged.map((delta) => ({ key: outboxKey(assessmentId, delta.id), value: delta })),
  );
  return { deltas: merged, result };
}

// Core loop of drainOutbox:
while (cursor < pending.length) {
  const prospective = new Set(heads);
  const batch: SyncDelta[] = [];
  let lookahead = cursor;
  while (lookahead < pending.length && batch.length < batchSize) {
    const item = pending[lookahead];
    const base = String(item.baseHash || '');
    if (base && !prospective.has(base)) break;   // never overtake an earlier delta
    batch.push(item);
    if (item.targetHash) prospective.add(item.targetHash);
    lookahead += 1;
  }
  if (!batch.length) return { ...baseline, blockedBy: pending[cursor].id };
  try {
    const response = await options.send(batch);
    const acknowledged = Array.isArray(response?.ackedIds) ? response.ackedIds.map(String) : batch.map((item) => item.id);
    await acknowledgeOutboxDeltas(transport, assessmentId, acknowledged, nowMs);
    for (const item of batch) if (acknowledged.includes(item.id)) { heads.add(item.targetHash); acked.push(item.id); }
    cursor += batch.length;
  } catch (error) {
    errors.push((error as Error)?.message || 'Delta send failed.');
    break;                                      // stop at the first failure
  }
}
```

The transport is a write-ahead log: `putMany` journals entries, applies them,
then commits; an interrupted write is replayed on the next `open()`. With no
IndexedDB and no localStorage it returns `{ ok: false, backend: 'unavailable' }`
instead of throwing.

### 4.4 Firestore mirror and cold-start hydration

```ts
async mirrorDeltas(assessmentId: string, incoming: SyncDelta[]): Promise<{ deltas: SyncDelta[]; mirrored: number }> {
  const { deltas } = await persistOutboxDeltas(this.transport, assessmentId, incoming);
  let mirrored = 0;
  for (const delta of deltas) {
    await this.firestore.set(this.collection('delta_outbox'), `${assessmentId}:${delta.id}`, {
      assessmentId, deltaId: delta.id, baseHash: delta.baseHash, targetHash: delta.targetHash,
      deviceId: delta.deviceId, createdAtMs: delta.createdAtMs,
      ackedAtMs: delta.ackedAtMs ?? null, ops: delta.ops, payload: delta,
    });
    mirrored += 1;
  }
  return { deltas, mirrored };
}

async hydrate(assessmentId: string): Promise<HydrationReport> {
  const report: HydrationReport = { assessmentId, merkleBlocks: 0, deltas: 0, snapshots: 0, hydratedAtMs: this.nowMs(), ok: true, issues: [] };
  const attempt = async (label: string, work: () => Promise<number>) => {
    try { return await work(); }
    catch (error) { report.ok = false; report.issues.push(`${label}: ${(error as Error)?.message || 'unavailable'}`); return 0; }
  };
  report.deltas = await attempt('delta_outbox', async () => {
    const docs = await this.firestore.query(this.collection('delta_outbox'), 'assessmentId', assessmentId, this.maxDocs);
    const deltas = docs.map((doc) => doc.data.payload as SyncDelta).filter((delta): delta is SyncDelta => Boolean(delta?.id));
    if (!deltas.length) return 0;
    const { deltas: merged } = await persistOutboxDeltas(this.transport, assessmentId, deltas);
    return merged.length;
  });
  // merkle_blocks and session_snapshots hydrate independently, then bridge_meta records the report.
  return report;
}
```

Each collection is independent: one denied collection reports an issue
instead of aborting the others, and `health()` exposes `pendingDeltas`,
`lastHydratedAtMs` and `lastError`.

### 4.5 Embedded PGlite and keyset cursors

```ts
export class PglitePool {
  readonly engine = 'embedded-postgres';
  async query(input: string | { text: string; values?: unknown[] }, params: unknown[] = []): Promise<EmbeddedQueryResult> {
    const { instance, ready } = this.client();
    await ready;
    const text = typeof input === 'string' ? input : String(input?.text || '');
    const values = typeof input === 'string' ? params : input?.values ?? params;
    if (!text.trim()) return { rows: [], rowCount: 0, fields: [] };
    const result = await instance.query(text, (values || []) as any[]);
    const affected = Number((result as any).affectedRows);
    return {
      rows: result.rows as any[],
      rowCount: result.rows.length > 0 ? result.rows.length : Number.isFinite(affected) ? affected : 0,
      fields: (result.fields as unknown[]) || [],
    };
  }
}

export function encodeKeysetCursor(cursor: KeysetCursor): string {
  const payload = JSON.stringify({ t: Math.max(0, Math.trunc(Number(cursor.updatedAtMs) || 0)), i: String(cursor.id || '') });
  return `v1.${toBase64Url(payload)}`;
}

export function toKeysetPage<T>(rows: readonly T[], limit: number, cursorOf: (row: T) => KeysetCursor): KeysetPage<T> {
  const size = Math.max(1, Math.trunc(Number(limit) || 50));
  const hasMore = rows.length > size;
  const items = (hasMore ? rows.slice(0, size) : [...rows]) as T[];
  const last = items[items.length - 1];
  return { items, hasMore, nextCursor: hasMore && last ? encodeKeysetCursor(cursorOf(last)) : null };
}
```

The DDL is centralized in `src/db/ddl.ts` and applied twice by the harness to
prove idempotence. Representative tables from the grading store:

```sql
CREATE TABLE IF NOT EXISTS grading_nonces (nonce TEXT PRIMARY KEY, attempt_id TEXT NOT NULL, used_at TIMESTAMP NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS grading_results (attempt_id TEXT PRIMARY KEY, student_uid TEXT NOT NULL, percent DOUBLE PRECISION NOT NULL, merkle_root TEXT NOT NULL, payload_json JSONB NOT NULL);
CREATE TABLE IF NOT EXISTS grading_audit (id BIGSERIAL PRIMARY KEY, attempt_id TEXT NOT NULL, event TEXT NOT NULL, hash TEXT NOT NULL, at_ms BIGINT NOT NULL);
```

## 5. Failure modes, fallbacks & test invariants

| Failure | Fallback | Guard |
|---|---|---|
| Corrupt primary history slot | safeLocalStore restores the `::backup` mirror | `assert.equal(loadVersionHistory('a1', storage).versions[0].content, 'saved content')` |
| IndexedDB unavailable | Journaled localStorage transport | entries replay on next open |
| Neither backend | Every call returns `{ ok: false }` | never throws |
| Firestore collection denied | Independent per-collection issue report | `assert.equal(report.ok, false)` |
| Duplicate merkle block | Deduplicated by hash locally and remotely | `assert.equal(second.mirrored, 0)` |
| Offline drain | `skipped: 'offline'` | no send attempted |
| Stale heartbeat | `skipped: 'stale-heartbeat'` | no send attempted |
| Missing base head | `blockedBy` the first blocked delta | causal order preserved |
| Send failure | Stop; later deltas never overtake | `errors.length >= 1` |
| Re-acknowledge | First `ackedAtMs` wins | `assert.equal(ackedAgain.find(...)?.ackedAtMs, 99)` |
| Malformed cursor | Returns `null` → first page | no throw |

Exact assertions from the suites:

```ts
// testVersionHistory.test.ts
assert.match(first.contentHash, /^[0-9a-f]{64}$/);
assert.notEqual(first.merkleRoot, second.merkleRoot);
assert.ok(kept >= before.length - 2, `expected most chunks to survive, kept ${kept}/${before.length}`);
assert.equal(second.snapshot.parentHash, first.snapshot.merkleRoot);
assert.deepEqual(left, right);                    // commutative merge
assert.equal(mergeSyncDeltas(left, left).length, 2); // idempotent
assert.equal(ackedAgain.find((d) => d.id === first.id)?.ackedAtMs, 99);
// firebaseBridge.test.ts
assert.equal(report.deltas, 2);
assert.equal(second.mirrored, 0);
assert.equal(report.issues.length, 3);
assert.match(report.issues[0], /permission denied/);
```

Run:

```bash
npx tsx --test src/lib/versions/testVersionHistory.test.ts src/lib/sync/*.test.ts src/db/*.test.ts
```
