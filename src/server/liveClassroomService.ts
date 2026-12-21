/**
 * Live classroom service: one durable hub per assessment.
 *
 * Frames are encoded once by the hub (delta compression, 200-byte budget),
 * fanned out to SSE subscribers and then committed to the store (PGlite first,
 * Firestore mirror second). A cold start hydrates the persisted frames back
 * into a fresh hub, resumes the frame counter and restarts every attempt as a
 * keyframe, so a restarted server neither loses history nor emits duplicate ids.
 */

import {
  LiveClassroomHub,
  LiveFrameLog,
  LiveStreamEncoder,
  type EncodedLiveEvent,
  type LiveEvent,
  type TeacherActionInput,
  type TeacherActionResult,
} from '../lib/sync/liveClassroomStream.ts';
import type { LiveFrameAppend, LiveSessionSummary, StoredLiveFrame } from '../lib/sync/liveClassroomStore.ts';

export interface LiveFrameStorePort {
  append(entry: LiveFrameAppend): Promise<{ persisted: boolean; mirrored: boolean }>;
  framesSince(assessmentId: string, lastEventId: number, limit?: number): Promise<StoredLiveFrame[]>;
  latestEventId(assessmentId: string): Promise<number>;
  summary(assessmentId: string): Promise<LiveSessionSummary>;
}

export interface LiveClassroomActor {
  uid: string;
  role: 'teacher' | 'student' | 'system';
  displayName?: string;
}

export interface LiveClassroomServiceOptions {
  store: LiveFrameStorePort;
  nowMs?: () => number;
  maxCachedAssessments?: number;
}

export interface LiveProgressInput {
  attemptId: string;
  answered: number;
  total: number;
  atMs?: number;
}

export interface LiveActionInput extends Omit<TeacherActionInput, 'actorRole' | 'issuedBy'> {
  atMs?: number;
}

export type LiveFrameListener = (frame: EncodedLiveEvent) => void;

export class LiveClassroomService {
  private readonly store: LiveFrameStorePort;
  private readonly nowMs: () => number;
  private readonly maxCachedAssessments: number;
  private readonly hubs = new Map<string, Promise<LiveClassroomHub>>();

  constructor(options: LiveClassroomServiceOptions) {
    if (!options?.store) throw new Error('The live classroom service needs a store.');
    this.store = options.store;
    this.nowMs = options.nowMs || (() => Date.now());
    this.maxCachedAssessments = Math.max(1, Math.trunc(Number(options.maxCachedAssessments) || 24));
  }

  /** Hydrates once per assessment, then reuses the hub. */
  hubFor(assessmentId: string): Promise<LiveClassroomHub> {
    const key = String(assessmentId || '').trim();
    if (!key) return Promise.reject(new Error('An assessment id is required.'));
    const existing = this.hubs.get(key);
    if (existing) return existing;
    const created = (async () => {
      const [lastEventId, frames] = await Promise.all([
        this.store.latestEventId(key),
        this.store.framesSince(key, 0, 5000),
      ]);
      const encoder = new LiveStreamEncoder();
      encoder.resume(lastEventId);
      return new LiveClassroomHub({
        assessmentId: key,
        encoder,
        log: new LiveFrameLog({
          initial: frames.map((frame) => ({ id: frame.id, kind: frame.kind, payload: frame.payload, atMs: frame.atMs })),
          maxFrames: 5000,
        }),
        nowMs: this.nowMs,
      });
    })();
    this.hubs.set(key, created);
    created.catch(() => this.hubs.delete(key));
    while (this.hubs.size > this.maxCachedAssessments) {
      const oldest = this.hubs.keys().next().value as string | undefined;
      if (!oldest || oldest === key) break;
      this.hubs.get(oldest)?.then((hub) => hub.close()).catch(() => undefined);
      this.hubs.delete(oldest);
    }
    return created;
  }

  private async commit(assessmentId: string, actor: LiveClassroomActor, encoded: EncodedLiveEvent, atMs: number): Promise<void> {
    await this.store.append({
      assessmentId,
      frame: { id: encoded.id, kind: encoded.kind, payload: encoded.payload, atMs },
      actorUid: actor.uid,
      actorRole: actor.role,
    });
  }

  async publish(assessmentId: string, actor: LiveClassroomActor, event: LiveEvent): Promise<EncodedLiveEvent> {
    const hub = await this.hubFor(assessmentId);
    const atMs = Number(event.atMs) || this.nowMs();
    const encoded = hub.publish({ ...event, atMs } as LiveEvent);
    await this.commit(assessmentId, actor, encoded, atMs);
    return encoded;
  }

  publishProgress(assessmentId: string, actor: LiveClassroomActor, input: LiveProgressInput): Promise<EncodedLiveEvent> {
    return this.publish(assessmentId, actor, {
      kind: 'progress',
      attemptId: String(input.attemptId),
      answered: Math.max(0, Math.trunc(Number(input.answered) || 0)),
      total: Math.max(0, Math.trunc(Number(input.total) || 0)),
      atMs: Number(input.atMs) || this.nowMs(),
    });
  }

  publishFocus(assessmentId: string, actor: LiveClassroomActor, input: { attemptId: string; losses: number; atMs?: number }): Promise<EncodedLiveEvent> {
    return this.publish(assessmentId, actor, {
      kind: 'focus',
      attemptId: String(input.attemptId),
      losses: Math.max(0, Math.trunc(Number(input.losses) || 0)),
      atMs: Number(input.atMs) || this.nowMs(),
    });
  }

  async teacherAction(assessmentId: string, actor: LiveClassroomActor, input: LiveActionInput): Promise<TeacherActionResult> {
    if (actor.role !== 'teacher') return { ok: false, error: 'Only a teacher can act on a live exam.' };
    const hub = await this.hubFor(assessmentId);
    const result = hub.teacherAction({
      ...input,
      actorRole: 'teacher',
      issuedBy: actor.displayName || actor.uid,
    });
    if (result.ok && result.frame) {
      const atMs = Number(input.atMs) || this.nowMs();
      await this.commit(assessmentId, actor, result.frame, atMs);
    }
    return result;
  }

  framesSince(assessmentId: string, lastEventId: number, limit = 500): Promise<StoredLiveFrame[]> {
    return this.store.framesSince(assessmentId, lastEventId, limit);
  }

  summary(assessmentId: string): Promise<LiveSessionSummary> {
    return this.store.summary(assessmentId);
  }

  /** Attaches a listener and replays the durable history after `lastEventId`. */
  async subscribe(assessmentId: string, listener: LiveFrameListener, lastEventId = 0): Promise<() => void> {
    const hub = await this.hubFor(assessmentId);
    return hub.subscribe(listener, { lastEventId });
  }
}
