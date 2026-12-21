/**
 * Durable backing for the live classroom stream.
 *
 * The hub is the fast in-memory fan-out; this store is what survives a server
 * restart. Every frame is written to embedded PGlite first (the relational
 * source of truth), then mirrored best-effort to Firestore through the
 * `FirestoreLike` adapter defined by `firebaseBridge.ts`. A cold start can
 * hydrate Firestore back into PGlite, so a serverless instance that lost its
 * disk still replays the whole classroom.
 *
 * Failures are independent: a Firestore outage never loses the PGlite write,
 * and a hydration issue is reported instead of aborting the session.
 */

import type { FirestoreLike } from './firebaseBridge.ts';
import type { LiveEventKind, PersistedLiveFrame } from './liveClassroomStream.ts';

export interface LiveClassroomQuery {
  (text: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

export interface StoredLiveFrame extends PersistedLiveFrame {
  assessmentId: string;
  actorUid: string;
  actorRole: 'teacher' | 'student' | 'system';
  createdAtMs: number;
}

export interface LiveFrameAppend {
  assessmentId: string;
  frame: PersistedLiveFrame;
  actorUid?: string;
  actorRole?: 'teacher' | 'student' | 'system';
  createdAtMs?: number;
}

export interface LiveSessionSummary {
  assessmentId: string;
  frames: number;
  lastEventId: number;
  lastAtMs: number | null;
  actions: number;
  focusFlags: number;
}

export interface LiveClassroomStoreOptions {
  query: LiveClassroomQuery;
  firestore?: FirestoreLike | null;
  namespace?: string;
  nowMs?: () => number;
  maxFramesPerAssessment?: number;
}

export const LIVE_CLASSROOM_TABLE = 'live_classroom_frames';
const DEFAULT_NAMESPACE = 'papertrail';
const DEFAULT_MAX_FRAMES = 5000;

export const LIVE_CLASSROOM_DDL = `
CREATE TABLE IF NOT EXISTS live_classroom_frames (
  assessment_id TEXT NOT NULL,
  frame_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  at_ms BIGINT NOT NULL,
  actor_uid TEXT NOT NULL DEFAULT '',
  actor_role TEXT NOT NULL DEFAULT 'system',
  created_at_ms BIGINT NOT NULL,
  PRIMARY KEY (assessment_id, frame_id)
);
CREATE INDEX IF NOT EXISTS live_classroom_frames_head_idx ON live_classroom_frames (assessment_id, frame_id DESC);
`;

export class LiveClassroomStore {
  private readonly query: LiveClassroomQuery;
  private readonly firestore: FirestoreLike | null;
  private readonly namespace: string;
  private readonly nowMs: () => number;
  private readonly maxFrames: number;
  private schemaReady: Promise<void> | null = null;

  constructor(options: LiveClassroomStoreOptions) {
    if (!options?.query) throw new Error('The live classroom store needs a query function.');
    this.query = options.query;
    this.firestore = options.firestore ?? null;
    this.namespace = String(options.namespace || DEFAULT_NAMESPACE).replace(/[^a-zA-Z0-9_-]/g, '-');
    this.nowMs = options.nowMs || (() => Date.now());
    this.maxFrames = Math.max(100, Math.trunc(Number(options.maxFramesPerAssessment) || DEFAULT_MAX_FRAMES));
  }

  /** Idempotent DDL, shared by every route and test that uses the store. */
  ensureSchema(): Promise<void> {
    if (!this.schemaReady) {
      this.schemaReady = (async () => {
        for (const statement of LIVE_CLASSROOM_DDL.split(';').map((part) => part.trim()).filter(Boolean)) {
          await this.query(statement);
        }
      })().catch((error) => {
        this.schemaReady = null;
        throw error;
      });
    }
    return this.schemaReady;
  }

  firestoreCollection(): string {
    return `${this.namespace}:live_classroom_frames`;
  }

  /** PGlite commit first; the Firestore mirror is allowed to fail. */
  async append(entry: LiveFrameAppend): Promise<{ persisted: boolean; mirrored: boolean }> {
    await this.ensureSchema();
    const assessmentId = String(entry?.assessmentId || '').trim();
    const frameId = Math.trunc(Number(entry?.frame?.id));
    if (!assessmentId) throw new Error('A live frame needs an assessment id.');
    if (!Number.isFinite(frameId) || frameId < 1) throw new Error('A live frame needs a positive frame id.');
    const createdAtMs = Number(entry.createdAtMs) || this.nowMs();
    const actorUid = String(entry.actorUid || '');
    const actorRole = entry.actorRole || 'system';

    await this.query(
      `INSERT INTO live_classroom_frames (assessment_id, frame_id, kind, payload, at_ms, actor_uid, actor_role, created_at_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (assessment_id, frame_id) DO NOTHING`,
      [assessmentId, frameId, String(entry.frame.kind), String(entry.frame.payload), Number(entry.frame.atMs) || createdAtMs, actorUid, actorRole, createdAtMs],
    );

    let mirrored = false;
    if (this.firestore) {
      try {
        await this.firestore.set(this.firestoreCollection(), `${assessmentId}:${frameId}`, {
          assessmentId,
          frameId,
          kind: String(entry.frame.kind),
          payload: String(entry.frame.payload),
          atMs: Number(entry.frame.atMs) || createdAtMs,
          actorUid,
          actorRole,
          createdAtMs,
        });
        mirrored = true;
      } catch {
        mirrored = false;
      }
    }
    await this.prune(assessmentId).catch(() => undefined);
    return { persisted: true, mirrored };
  }

  private async prune(assessmentId: string): Promise<void> {
    const result = await this.query('SELECT MAX(frame_id) AS head FROM live_classroom_frames WHERE assessment_id = $1', [assessmentId]);
    const head = Math.trunc(Number(result.rows[0]?.head) || 0);
    if (head <= this.maxFrames) return;
    await this.query('DELETE FROM live_classroom_frames WHERE assessment_id = $1 AND frame_id <= $2', [assessmentId, head - this.maxFrames]);
  }

  async framesSince(assessmentId: string, lastEventId: number, limit = 500): Promise<StoredLiveFrame[]> {
    await this.ensureSchema();
    const cursor = Math.max(0, Math.trunc(Number(lastEventId) || 0));
    const capped = Math.max(1, Math.min(5000, Math.trunc(Number(limit) || 500)));
    const result = await this.query(
      `SELECT assessment_id, frame_id, kind, payload, at_ms, actor_uid, actor_role, created_at_ms
       FROM live_classroom_frames
       WHERE assessment_id = $1 AND frame_id > $2
       ORDER BY frame_id ASC
       LIMIT $3`,
      [String(assessmentId), cursor, capped],
    );
    return result.rows.map((row: any) => ({
      assessmentId: String(row.assessment_id),
      id: Math.trunc(Number(row.frame_id)),
      kind: String(row.kind) as LiveEventKind,
      payload: String(row.payload),
      atMs: Math.trunc(Number(row.at_ms) || 0),
      actorUid: String(row.actor_uid || ''),
      actorRole: (row.actor_role as StoredLiveFrame['actorRole']) || 'system',
      createdAtMs: Math.trunc(Number(row.created_at_ms) || 0),
    }));
  }

  async latestEventId(assessmentId: string): Promise<number> {
    await this.ensureSchema();
    const result = await this.query('SELECT MAX(frame_id) AS head FROM live_classroom_frames WHERE assessment_id = $1', [String(assessmentId)]);
    return Math.trunc(Number(result.rows[0]?.head) || 0);
  }

  async summary(assessmentId: string): Promise<LiveSessionSummary> {
    await this.ensureSchema();
    const result = await this.query(
      `SELECT COUNT(*)::int AS frames, COALESCE(MAX(frame_id), 0)::int AS head, MAX(at_ms) AS last_at,
              COUNT(*) FILTER (WHERE kind = 'action')::int AS actions,
              COUNT(*) FILTER (WHERE kind = 'focus')::int AS focus_flags
       FROM live_classroom_frames WHERE assessment_id = $1`,
      [String(assessmentId)],
    );
    const row: any = result.rows[0] || {};
    return {
      assessmentId: String(assessmentId),
      frames: Math.trunc(Number(row.frames) || 0),
      lastEventId: Math.trunc(Number(row.head) || 0),
      lastAtMs: row.last_at == null ? null : Math.trunc(Number(row.last_at) || 0),
      actions: Math.trunc(Number(row.actions) || 0),
      focusFlags: Math.trunc(Number(row.focus_flags) || 0),
    };
  }

  /**
   * Cold-start recovery: Firestore → PGlite. Independent issues are returned
   * rather than thrown, and already-hydrated frames are ignored by the
   * primary-key conflict.
   */
  async hydrateFromFirestore(assessmentId: string, limit = 5000): Promise<{ restored: number; issues: string[] }> {
    await this.ensureSchema();
    if (!this.firestore) return { restored: 0, issues: ['Firestore is not configured.'] };
    const issues: string[] = [];
    let docs: Array<{ id: string; data: Record<string, unknown> }>;
    try {
      docs = await this.firestore.query(
        this.firestoreCollection(),
        'assessmentId',
        String(assessmentId),
        Math.max(1, Math.min(5000, Math.trunc(Number(limit) || 5000))),
      );
    } catch (error) {
      return { restored: 0, issues: [`live_classroom_frames: ${(error as Error)?.message || 'unavailable'}`] };
    }
    let restored = 0;
    for (const doc of docs) {
      const frameId = Math.trunc(Number(doc.data.frameId ?? doc.id.split(':').pop()));
      if (!Number.isFinite(frameId) || frameId < 1) {
        issues.push(`Skipped malformed frame ${doc.id}.`);
        continue;
      }
      try {
        const result = await this.query(
          `INSERT INTO live_classroom_frames (assessment_id, frame_id, kind, payload, at_ms, actor_uid, actor_role, created_at_ms)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (assessment_id, frame_id) DO NOTHING
           RETURNING frame_id`,
          [
            String(assessmentId),
            frameId,
            String(doc.data.kind || 'heartbeat'),
            String(doc.data.payload || ''),
            Math.trunc(Number(doc.data.atMs) || 0),
            String(doc.data.actorUid || ''),
            String(doc.data.actorRole || 'system'),
            Math.trunc(Number(doc.data.createdAtMs) || 0),
          ],
        );
        if (result.rows.length) restored += 1;
      } catch (error) {
        issues.push(`Frame ${frameId}: ${(error as Error)?.message || 'could not hydrate'}`);
      }
    }
    return { restored, issues };
  }

  async clear(assessmentId: string): Promise<void> {
    await this.ensureSchema();
    await this.query('DELETE FROM live_classroom_frames WHERE assessment_id = $1', [String(assessmentId)]);
  }
}
