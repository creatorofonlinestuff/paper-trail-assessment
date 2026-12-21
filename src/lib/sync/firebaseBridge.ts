/**
 * Durable Firebase Firestore sync bridge.
 *
 * PGlite stays the fast relational engine; Firestore is the durable mirror so
 * a serverless cold start can hydrate the embedded database from the cloud
 * instead of an ephemeral disk. Every committed artifact is written to the
 * local IndexedDB transport first and mirrored second, so an offline classroom
 * never loses a write it already acknowledged locally.
 *
 * Mirrored collections (namespaced):
 *   session_snapshots  last-known-good head per assessment
 *   merkle_blocks      content-addressed chunks, deduplicated by hash
 *   delta_outbox       delta-CRDT packets, merged by id and acknowledged once
 *
 * The Firestore adapter is injected: the real SDK wiring stays a thin edge,
 * while merge/ack/hydration semantics are fully unit-tested in memory.
 */

import {
  IdbTransport,
  acknowledgeOutboxDeltas,
  loadOutboxDeltas,
  persistMerkleBlocks,
  persistOutboxDeltas,
  type SessionSnapshot,
} from './idbTransport.ts';
import type { SyncDelta } from '../versions/testVersionHistory.ts';

export interface FirestoreDoc {
  id: string;
  data: Record<string, unknown>;
}

export interface FirestoreLike {
  get(collection: string, id: string): Promise<Record<string, unknown> | null>;
  set(collection: string, id: string, data: Record<string, unknown>, options?: { merge?: boolean }): Promise<void>;
  query(collection: string, field: string, value: unknown, limit?: number): Promise<FirestoreDoc[]>;
}

export interface FirebaseBridgeOptions {
  firestore: FirestoreLike;
  transport: IdbTransport;
  namespace?: string;
  deviceId?: string;
  nowMs?: () => number;
  maxDocs?: number;
}

export interface HydrationReport {
  assessmentId: string;
  merkleBlocks: number;
  deltas: number;
  snapshots: number;
  hydratedAtMs: number;
  ok: boolean;
  issues: string[];
}

export interface BridgeHealth {
  namespace: string;
  deviceId: string;
  pendingDeltas: number;
  lastHydratedAtMs: number | null;
  lastError: string | null;
}

const DEFAULT_NAMESPACE = 'papertrail';
const DEFAULT_LIMIT = 500;

export class FirebaseBridge {
  private readonly firestore: FirestoreLike;
  private readonly transport: IdbTransport;
  private readonly namespace: string;
  private readonly deviceId: string;
  private readonly nowMs: () => number;
  private readonly maxDocs: number;
  private lastHydratedAtMs: number | null = null;
  private lastError: string | null = null;

  constructor(options: FirebaseBridgeOptions) {
    if (!options?.firestore) throw new Error('The Firebase bridge needs a Firestore adapter.');
    if (!options?.transport) throw new Error('The Firebase bridge needs an IndexedDB transport.');
    this.firestore = options.firestore;
    this.transport = options.transport;
    this.namespace = String(options.namespace || DEFAULT_NAMESPACE).replace(/[^a-zA-Z0-9_-]/g, '-');
    this.deviceId = String(options.deviceId || 'device');
    this.nowMs = options.nowMs || (() => Date.now());
    this.maxDocs = Math.max(1, Math.trunc(Number(options.maxDocs) || DEFAULT_LIMIT));
  }

  /** Firestore collection name, namespaced per deployment. */
  collection(name: 'session_snapshots' | 'merkle_blocks' | 'delta_outbox' | 'bridge_meta'): string {
    return `${this.namespace}:${name}`;
  }

  /** Local-first: the transport commits, then the mirror runs. */
  async mirrorMerkleBlocks(blocks: Array<{ hash: string; content: string; assessmentId?: string; createdAtMs?: number }>): Promise<{ mirrored: number; result: Awaited<ReturnType<typeof persistMerkleBlocks>> }> {
    const result = await persistMerkleBlocks(this.transport, blocks);
    let mirrored = 0;
    for (const block of blocks) {
      const existing = await this.firestore.get(this.collection('merkle_blocks'), block.hash);
      if (existing) continue;
      await this.firestore.set(this.collection('merkle_blocks'), block.hash, {
        hash: block.hash,
        content: block.content,
        bytes: String(block.content ?? '').length,
        assessmentId: String(block.assessmentId || ''),
        createdAtMs: Number(block.createdAtMs) || this.nowMs(),
        deviceId: this.deviceId,
      });
      mirrored += 1;
    }
    return { mirrored, result };
  }

  async mirrorDeltas(assessmentId: string, incoming: SyncDelta[]): Promise<{ deltas: SyncDelta[]; mirrored: number }> {
    const { deltas } = await persistOutboxDeltas(this.transport, assessmentId, incoming);
    let mirrored = 0;
    for (const delta of deltas) {
      await this.firestore.set(this.collection('delta_outbox'), `${assessmentId}:${delta.id}`, {
        assessmentId,
        deltaId: delta.id,
        baseHash: delta.baseHash,
        targetHash: delta.targetHash,
        deviceId: delta.deviceId,
        createdAtMs: delta.createdAtMs,
        ackedAtMs: delta.ackedAtMs ?? null,
        ops: delta.ops,
        payload: delta,
      });
      mirrored += 1;
    }
    return { deltas, mirrored };
  }

  async mirrorSnapshot(snapshot: SessionSnapshot): Promise<void> {
    await this.transport.put('session_snapshots', snapshot.id, snapshot);
    await this.firestore.set(this.collection('session_snapshots'), snapshot.id, {
      ...snapshot,
      deviceId: this.deviceId,
      mirroredAtMs: this.nowMs(),
    });
  }

  /**
   * Cold-start hydration: pulls every mirrored artifact for an assessment back
   * into the local transport. Each collection is independent, so one missing
   * or denied collection reports an issue instead of aborting the rest.
   */
  async hydrate(assessmentId: string): Promise<HydrationReport> {
    const report: HydrationReport = {
      assessmentId,
      merkleBlocks: 0,
      deltas: 0,
      snapshots: 0,
      hydratedAtMs: this.nowMs(),
      ok: true,
      issues: [],
    };
    const attempt = async (label: string, work: () => Promise<number>) => {
      try {
        return await work();
      } catch (error) {
        report.ok = false;
        report.issues.push(`${label}: ${(error as Error)?.message || 'unavailable'}`);
        return 0;
      }
    };

    report.merkleBlocks = await attempt('merkle_blocks', async () => {
      const docs = await this.firestore.query(this.collection('merkle_blocks'), 'assessmentId', assessmentId, this.maxDocs);
      if (!docs.length) return 0;
      const result = await persistMerkleBlocks(
        this.transport,
        docs.map((doc) => ({
          hash: String(doc.data.hash || doc.id),
          content: String(doc.data.content ?? ''),
          createdAtMs: Number(doc.data.createdAtMs) || this.nowMs(),
        })),
      );
      return result.written;
    });

    report.deltas = await attempt('delta_outbox', async () => {
      const docs = await this.firestore.query(this.collection('delta_outbox'), 'assessmentId', assessmentId, this.maxDocs);
      const deltas = docs
        .map((doc) => doc.data.payload as SyncDelta)
        .filter((delta): delta is SyncDelta => Boolean(delta?.id));
      if (!deltas.length) return 0;
      const { deltas: merged } = await persistOutboxDeltas(this.transport, assessmentId, deltas);
      return merged.length;
    });

    report.snapshots = await attempt('session_snapshots', async () => {
      const docs = await this.firestore.query(this.collection('session_snapshots'), 'assessmentId', assessmentId, this.maxDocs);
      let written = 0;
      for (const doc of docs) {
        const snapshot = doc.data as unknown as SessionSnapshot;
        if (!snapshot?.id) continue;
        const result = await this.transport.put('session_snapshots', snapshot.id, snapshot);
        if (result.ok) written += 1;
      }
      return written;
    });

    this.lastHydratedAtMs = report.hydratedAtMs;
    this.lastError = report.issues[0] || null;
    await this.firestore
      .set(this.collection('bridge_meta'), assessmentId, {
        assessmentId,
        hydratedAtMs: report.hydratedAtMs,
        deviceId: this.deviceId,
        merkleBlocks: report.merkleBlocks,
        deltas: report.deltas,
        snapshots: report.snapshots,
      })
      .catch(() => undefined);
    return report;
  }

  /** Acknowledges locally and mirrors the ack so other devices stop resending. */
  async acknowledge(assessmentId: string, ids: string[]): Promise<SyncDelta[]> {
    const { deltas } = await acknowledgeOutboxDeltas(this.transport, assessmentId, ids, this.nowMs());
    for (const id of ids) {
      const delta = deltas.find((entry) => entry.id === id);
      if (!delta) continue;
      await this.firestore
        .set(this.collection('delta_outbox'), `${assessmentId}:${id}`, { ackedAtMs: delta.ackedAtMs ?? this.nowMs(), payload: delta }, { merge: true })
        .catch(() => undefined);
    }
    return deltas;
  }

  async health(assessmentId: string): Promise<BridgeHealth> {
    const pending = (await loadOutboxDeltas(this.transport, assessmentId)).filter((delta) => !delta.ackedAtMs).length;
    return {
      namespace: this.namespace,
      deviceId: this.deviceId,
      pendingDeltas: pending,
      lastHydratedAtMs: this.lastHydratedAtMs,
      lastError: this.lastError,
    };
  }
}
