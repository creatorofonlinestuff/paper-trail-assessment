/**
 * Low-bandwidth SSE live classroom stream.
 *
 * Teacher console and student devices exchange compact, versioned events over
 * Server-Sent Events. The wire format is a pipe-delimited payload with delta
 * encoding per attempt (`=7` absolute, `+1` delta) and base36 timestamps, so a
 * progress tick costs a few dozen bytes - the hard budget is 200 bytes per
 * frame, enforced by UTF-8-safe truncation of free text.
 *
 * Reconnection is deterministic: exponential backoff with PCG64 jitter, and a
 * persisted frame log replays every missed event after `lastEventId`. Nothing
 * depends on wall-clock randomness, so two clients compute the same plan.
 */

import { createPcg64 } from '../math/pcg64.ts';
import { readSafeJson, writeSafeJson, type SafeStorage } from '../storage/safeLocalStore.ts';

export const LIVE_MAX_EVENT_BYTES = 200;
export const LIVE_MAX_FRAMES = 500;
export const LIVE_LOG_KEY = 'papertrail:live-classroom-log:v1';

export type LiveEventKind = 'progress' | 'focus' | 'action' | 'heartbeat';
export type TeacherActionKind = 'grant_time' | 'pause' | 'clarify';

export interface LiveEventBase {
  atMs: number;
}

export interface ProgressLiveEvent extends LiveEventBase {
  kind: 'progress';
  attemptId: string;
  answered: number;
  total: number;
}

export interface FocusLiveEvent extends LiveEventBase {
  kind: 'focus';
  attemptId: string;
  /** Cumulative focus losses for the attempt. */
  losses: number;
}

export interface ActionLiveEvent extends LiveEventBase {
  kind: 'action';
  action: TeacherActionKind;
  attemptId?: string;
  minutes?: number;
  message?: string;
  issuedBy: string;
}

export interface HeartbeatLiveEvent extends LiveEventBase {
  kind: 'heartbeat';
}

export type LiveEvent = ProgressLiveEvent | FocusLiveEvent | ActionLiveEvent | HeartbeatLiveEvent;

export interface EncodedLiveEvent {
  id: number;
  kind: LiveEventKind;
  payload: string;
  frame: string;
  bytes: number;
  keyframe: boolean;
  truncated: boolean;
}

export interface EncoderOptions {
  /** Absolute keyframe every N events per attempt (default 20). */
  keyframeEvery?: number;
  /** Hard frame budget (default 200 bytes). */
  maxEventBytes?: number;
}

const MAX_ID_CHARS = 32;
const MAX_ACTOR_CHARS = 20;
const MAX_MESSAGE_BYTES = 80;

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(String(text ?? ''));
}

export function utf8Length(text: string): number {
  return utf8(text).length;
}

/** Truncates on a character boundary so a multi-byte glyph is never split. */
export function truncateUtf8(text: string, maxBytes: number): { text: string; truncated: boolean } {
  const value = String(text ?? '');
  const budget = Math.max(0, Math.trunc(maxBytes));
  if (utf8Length(value) <= budget) return { text: value, truncated: false };
  let out = '';
  let used = 0;
  for (const char of value) {
    const bytes = utf8Length(char);
    if (used + bytes > budget) break;
    out += char;
    used += bytes;
  }
  return { text: out, truncated: true };
}

function cleanField(value: unknown, maxChars: number): string {
  return String(value ?? '')
    .replace(/[|\r\n\t]/g, ' ')
    .replace(/[^\w .:@/-]/g, '-')
    .slice(0, maxChars)
    .trim();
}

function encodeCount(value: number, previous: number | undefined, forceAbsolute: boolean): { text: string; absolute: boolean } {
  const count = Math.max(0, Math.trunc(Number(value) || 0));
  if (forceAbsolute || previous === undefined || count < previous) return { text: `=${count}`, absolute: true };
  const delta = count - previous;
  return { text: delta >= 0 ? `+${delta}` : `${delta}`, absolute: false };
}

function decodeCount(text: string, previous: number | undefined): number {
  const raw = String(text || '');
  if (raw.startsWith('=')) return Math.max(0, Math.trunc(Number(raw.slice(1)) || 0));
  return Math.max(0, (previous ?? 0) + Math.trunc(Number(raw) || 0));
}

/**
 * Stateful delta encoder. One instance per stream; `reset()` starts a new
 * keyframe for every attempt (used when a client resumes from scratch).
 */
export class LiveStreamEncoder {
  private readonly keyframeEvery: number;
  private readonly maxEventBytes: number;
  private answered = new Map<string, number>();
  private losses = new Map<string, number>();
  private counter = 0;
  private sinceKeyframe = new Map<string, number>();

  constructor(options: EncoderOptions = {}) {
    this.keyframeEvery = Math.max(1, Math.trunc(Number(options.keyframeEvery) || 20));
    this.maxEventBytes = Math.max(80, Math.trunc(Number(options.maxEventBytes) || LIVE_MAX_EVENT_BYTES));
  }

  reset(): void {
    this.answered.clear();
    this.losses.clear();
    this.sinceKeyframe.clear();
  }

  /**
   * Continues a persisted stream: the next frame id follows the stored one and
   * every attempt restarts as a keyframe (delta baselines cannot be rebuilt
   * from encoded frames alone).
   */
  resume(lastEventId: number): void {
    this.counter = Math.max(this.counter, Math.trunc(Number(lastEventId) || 0));
    this.reset();
  }

  get lastEventId(): number {
    return this.counter;
  }

  encode(event: LiveEvent): EncodedLiveEvent {
    if (!event || !event.kind) throw new Error('A live event needs a kind.');
    const atMs = Math.max(0, Math.trunc(Number(event.atMs) || 0)).toString(36);
    let payload = '';
    let keyframe = false;
    let truncated = false;

    if (event.kind === 'progress') {
      const attemptId = cleanField(event.attemptId, MAX_ID_CHARS) || 'attempt';
      const total = Math.max(0, Math.trunc(Number(event.total) || 0));
      const answered = Math.max(0, Math.trunc(Number(event.answered) || 0));
      const seen = this.sinceKeyframe.get(attemptId) ?? 0;
      const encoded = encodeCount(answered, this.answered.get(attemptId), seen >= this.keyframeEvery);
      keyframe = encoded.absolute;
      payload = `p|${attemptId}|${encoded.text}|${total}|${atMs}`;
      this.answered.set(attemptId, answered);
    } else if (event.kind === 'focus') {
      const attemptId = cleanField(event.attemptId, MAX_ID_CHARS) || 'attempt';
      const losses = Math.max(0, Math.trunc(Number(event.losses) || 0));
      const seen = this.sinceKeyframe.get(attemptId) ?? 0;
      const encoded = encodeCount(losses, this.losses.get(attemptId), seen >= this.keyframeEvery);
      keyframe = encoded.absolute;
      payload = `f|${attemptId}|${encoded.text}|${atMs}`;
      this.losses.set(attemptId, losses);
    } else if (event.kind === 'action') {
      const message = truncateUtf8(cleanField(event.message, 400), MAX_MESSAGE_BYTES);
      truncated = message.truncated;
      payload = [
        'a',
        event.action,
        cleanField(event.attemptId, MAX_ID_CHARS),
        event.minutes == null ? '' : String(Math.max(0, Math.trunc(Number(event.minutes) || 0))),
        message.text,
        cleanField(event.issuedBy, MAX_ACTOR_CHARS) || 'teacher',
        atMs,
      ].join('|');
    } else {
      payload = `h|${atMs}`;
    }

    this.sinceKeyframe.set(
      event.kind === 'progress' || event.kind === 'focus' ? cleanField(event.attemptId, MAX_ID_CHARS) : '~',
      keyframe ? 0 : (this.sinceKeyframe.get(event.kind === 'progress' || event.kind === 'focus' ? cleanField(event.attemptId, MAX_ID_CHARS) : '~') ?? 0) + 1,
    );

    const id = ++this.counter;
    const frame = `id: ${id}\ndata: ${payload}\n\n`;
    let bytes = utf8Length(frame);
    if (bytes > this.maxEventBytes) {
      const overflow = bytes - this.maxEventBytes;
      const shrunk = truncateUtf8(payload, Math.max(16, utf8Length(payload) - overflow));
      payload = shrunk.text;
      truncated = true;
      const rebuilt = `id: ${id}\ndata: ${payload}\n\n`;
      return { id, kind: event.kind, payload, frame: rebuilt, bytes: utf8Length(rebuilt), keyframe, truncated };
    }
    return { id, kind: event.kind, payload, frame, bytes, keyframe, truncated };
  }
}

export interface LiveStreamDecoderState {
  answered: Map<string, number>;
  losses: Map<string, number>;
}

function decodeTime(text: string): number {
  const parsed = parseInt(String(text || '0'), 36);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Rebuilds events from payloads, mirroring the encoder's delta baselines. */
export class LiveStreamDecoder {
  private readonly state: LiveStreamDecoderState = { answered: new Map(), losses: new Map() };

  decode(payload: string): LiveEvent | null {
    const parts = String(payload || '').split('|');
    const atMs = decodeTime(parts[parts.length - 1]);
    switch (parts[0]) {
      case 'p': {
        const attemptId = String(parts[1] || 'attempt');
        const answered = decodeCount(parts[2], this.state.answered.get(attemptId));
        const total = Math.max(0, Math.trunc(Number(parts[3]) || 0));
        this.state.answered.set(attemptId, answered);
        return { kind: 'progress', attemptId, answered, total, atMs };
      }
      case 'f': {
        const attemptId = String(parts[1] || 'attempt');
        const losses = decodeCount(parts[2], this.state.losses.get(attemptId));
        this.state.losses.set(attemptId, losses);
        return { kind: 'focus', attemptId, losses, atMs };
      }
      case 'a':
        return {
          kind: 'action',
          action: (parts[1] as TeacherActionKind) || 'clarify',
          attemptId: parts[2] || undefined,
          minutes: parts[3] ? Number(parts[3]) : undefined,
          message: parts[4] || undefined,
          issuedBy: parts[5] || 'teacher',
          atMs,
        };
      case 'h':
        return { kind: 'heartbeat', atMs };
      default:
        return null;
    }
  }

  reset(): void {
    this.state.answered.clear();
    this.state.losses.clear();
  }
}

/* --------------------------------- SSE framing --------------------------------- */

export interface SseFrame {
  id?: string;
  event?: string;
  data: string;
  retry?: number;
}

export function formatSseFrame(frame: { id?: string | number; event?: string; data: string; retry?: number }): string {
  const lines: string[] = [];
  if (frame.id !== undefined) lines.push(`id: ${frame.id}`);
  if (frame.event) lines.push(`event: ${frame.event}`);
  if (frame.retry !== undefined) lines.push(`retry: ${Math.max(0, Math.trunc(frame.retry))}`);
  for (const line of String(frame.data ?? '').split(/\r?\n/)) lines.push(`data: ${line}`);
  return `${lines.join('\n')}\n\n`;
}

/** Parses complete SSE frames out of a chunked buffer, keeping the tail. */
export function parseSseFrames(buffer: string): { frames: SseFrame[]; rest: string } {
  const normalized = String(buffer ?? '');
  const blocks = normalized.split(/\r?\n\r?\n/);
  const rest = blocks.pop() ?? '';
  const frames: SseFrame[] = [];
  for (const block of blocks) {
    if (!block.trim()) continue;
    const frame: SseFrame = { data: '' };
    const dataLines: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (!line || line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon < 0 ? line : line.slice(0, colon);
      const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'data') dataLines.push(value);
      else if (field === 'id') frame.id = value;
      else if (field === 'event') frame.event = value;
      else if (field === 'retry') frame.retry = Number(value) || 0;
    }
    frame.data = dataLines.join('\n');
    if (dataLines.length || frame.id !== undefined || frame.event !== undefined || frame.retry !== undefined) frames.push(frame);
  }
  return { frames, rest };
}

/* ------------------------------- reconnection ------------------------------- */

export interface ReconnectOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  seed?: string | number;
}

/** Deterministic exponential backoff with seed-derived jitter (no Math.random). */
export function reconnectDelayMs(attempt: number, options: ReconnectOptions = {}): number {
  const base = Math.max(50, Number(options.baseDelayMs) || 1000);
  const max = Math.max(base, Number(options.maxDelayMs) || 30_000);
  const jitterRatio = Math.max(0, Math.min(1, Number(options.jitterRatio ?? 0.3)));
  const step = Math.max(0, Math.trunc(Number(attempt) || 0));
  const exponential = Math.min(max, base * 2 ** step);
  const jitter = createPcg64(`${String(options.seed ?? 'live-stream')}:${step}`).next() * jitterRatio;
  return Math.round(Math.min(max, exponential * (1 + jitter)));
}

/* ------------------------------- frame log ------------------------------- */

export interface PersistedLiveFrame {
  id: number;
  kind: LiveEventKind;
  payload: string;
  atMs: number;
}

export interface LiveFrameLogOptions {
  storage?: SafeStorage | null;
  key?: string;
  maxFrames?: number;
  /** Seeds the log (server cold start) instead of reading storage. */
  initial?: PersistedLiveFrame[];
}

const LOG_SCHEMA = 1;

/** Append-only, capped frame log persisted through safeLocalStore. */
export class LiveFrameLog {
  private readonly storage: SafeStorage | null;
  private readonly key: string;
  private readonly maxFrames: number;
  private frames: PersistedLiveFrame[];

  constructor(options: LiveFrameLogOptions = {}) {
    this.storage = options.storage ?? null;
    this.key = options.key || LIVE_LOG_KEY;
    this.maxFrames = Math.max(1, Math.trunc(Number(options.maxFrames) || LIVE_MAX_FRAMES));
    const stored = readSafeJson<PersistedLiveFrame[]>(this.storage, this.key, { schemaVersion: LOG_SCHEMA, fallback: [] });
    const seed = Array.isArray(options.initial) ? options.initial : stored.data;
    this.frames = Array.isArray(seed) ? seed.filter((frame) => frame && Number.isFinite(Number(frame.id))) : [];
  }

  append(frame: PersistedLiveFrame): void {
    this.frames.push({ ...frame, id: Number(frame.id) });
    if (this.frames.length > this.maxFrames) this.frames = this.frames.slice(-this.maxFrames);
    writeSafeJson(this.storage, this.key, this.frames, LOG_SCHEMA);
  }

  since(lastEventId: number): PersistedLiveFrame[] {
    const cursor = Math.max(0, Math.trunc(Number(lastEventId) || 0));
    return this.frames.filter((frame) => frame.id > cursor);
  }

  all(): PersistedLiveFrame[] {
    return [...this.frames];
  }

  get size(): number {
    return this.frames.length;
  }

  clear(): void {
    this.frames = [];
    writeSafeJson(this.storage, this.key, [], LOG_SCHEMA);
  }
}

/* --------------------------------- hub --------------------------------- */

export interface LiveClassroomHubOptions {
  assessmentId: string;
  encoder?: LiveStreamEncoder;
  log?: LiveFrameLog;
  nowMs?: () => number;
}

export interface TeacherActionInput {
  action: TeacherActionKind;
  actorRole: string;
  issuedBy: string;
  attemptId?: string;
  minutes?: number;
  message?: string;
  atMs?: number;
}

export interface TeacherActionResult {
  ok: boolean;
  error?: string;
  frame?: EncodedLiveEvent;
}

export interface LiveHubStats {
  assessmentId: string;
  lastEventId: number;
  frames: number;
  subscribers: number;
  bytes: { min: number; max: number; average: number };
}

export type LiveFrameListener = (frame: EncodedLiveEvent) => void;

export class LiveClassroomHub {
  readonly assessmentId: string;
  private readonly encoder: LiveStreamEncoder;
  private readonly log: LiveFrameLog;
  private readonly nowMs: () => number;
  private readonly listeners = new Map<number, LiveFrameListener>();
  private readonly recent: EncodedLiveEvent[] = [];
  private nextListenerId = 1;

  constructor(options: LiveClassroomHubOptions) {
    this.assessmentId = String(options.assessmentId || 'assessment');
    this.encoder = options.encoder ?? new LiveStreamEncoder();
    this.log = options.log ?? new LiveFrameLog();
    this.nowMs = options.nowMs || (() => Date.now());
  }

  publish(event: LiveEvent): EncodedLiveEvent {
    const withTime = { ...event, atMs: Number(event.atMs) || this.nowMs() } as LiveEvent;
    const encoded = this.encoder.encode(withTime);
    this.log.append({ id: encoded.id, kind: encoded.kind, payload: encoded.payload, atMs: Number(withTime.atMs) });
    this.recent.push(encoded);
    if (this.recent.length > 200) this.recent.shift();
    for (const listener of this.listeners.values()) listener(encoded);
    return encoded;
  }

  publishProgress(attemptId: string, answered: number, total: number, atMs?: number): EncodedLiveEvent {
    return this.publish({ kind: 'progress', attemptId, answered, total, atMs: atMs ?? this.nowMs() });
  }

  publishFocus(attemptId: string, losses: number, atMs?: number): EncodedLiveEvent {
    return this.publish({ kind: 'focus', attemptId, losses, atMs: atMs ?? this.nowMs() });
  }

  heartbeat(atMs?: number): EncodedLiveEvent {
    return this.publish({ kind: 'heartbeat', atMs: atMs ?? this.nowMs() });
  }

  /** Teacher-only remote actions; validated before anything reaches the stream. */
  teacherAction(input: TeacherActionInput): TeacherActionResult {
    const role = String(input?.actorRole || '').toLowerCase();
    if (!['teacher', 'admin', 'owner'].includes(role)) return { ok: false, error: 'Only a teacher can act on a live exam.' };
    if (!String(input.issuedBy || '').trim()) return { ok: false, error: 'An actor name is required for the audit trail.' };
    if (input.action === 'grant_time') {
      if (!String(input.attemptId || '').trim()) return { ok: false, error: 'Granting time needs an attempt id.' };
      const minutes = Math.trunc(Number(input.minutes) || 0);
      if (![5, 10].includes(minutes)) return { ok: false, error: 'Extensions are limited to +5m or +10m.' };
    }
    if (input.action === 'pause' && !String(input.attemptId || '').trim()) {
      return { ok: false, error: 'Pausing needs an attempt id.' };
    }
    if (input.action === 'clarify' && String(input.message || '').trim().length < 3) {
      return { ok: false, error: 'Add a short clarification message.' };
    }
    const frame = this.publish({
      kind: 'action',
      action: input.action,
      attemptId: input.attemptId ? String(input.attemptId) : undefined,
      minutes: input.minutes,
      message: input.message,
      issuedBy: String(input.issuedBy),
      atMs: input.atMs ?? this.nowMs(),
    });
    return { ok: true, frame };
  }

  subscribe(listener: LiveFrameListener, options: { lastEventId?: number } = {}): () => void {
    const cursor = Math.max(0, Math.trunc(Number(options.lastEventId) || 0));
    // An explicit cursor (even 0) means "replay from here"; omitting it means live only.
    if (options.lastEventId !== undefined) {
      for (const frame of this.log.since(cursor)) listener(this.decodeFrame(frame));
    }
    const id = this.nextListenerId++;
    this.listeners.set(id, listener);
    return () => {
      this.listeners.delete(id);
    };
  }

  /** Missed frames + deterministic delay for a reconnect attempt. */
  reconnect(lastEventId: number, attempt = 0, options: ReconnectOptions = {}): { delayMs: number; frames: PersistedLiveFrame[] } {
    return { delayMs: reconnectDelayMs(attempt, options), frames: this.log.since(lastEventId) };
  }

  missed(lastEventId: number): PersistedLiveFrame[] {
    return this.log.since(lastEventId);
  }

  recentFrames(limit = 20): EncodedLiveEvent[] {
    return this.recent.slice(-Math.max(1, limit));
  }

  stats(): LiveHubStats {
    const bytes = this.recent.map((frame) => frame.bytes);
    return {
      assessmentId: this.assessmentId,
      lastEventId: this.encoder.lastEventId,
      frames: this.log.size,
      subscribers: this.listeners.size,
      bytes: {
        min: bytes.length ? Math.min(...bytes) : 0,
        max: bytes.length ? Math.max(...bytes) : 0,
        average: bytes.length ? Math.round(bytes.reduce((sum, value) => sum + value, 0) / bytes.length) : 0,
      },
    };
  }

  close(): void {
    this.listeners.clear();
  }

  private decodeFrame(frame: PersistedLiveFrame): EncodedLiveEvent {
    const wire = `id: ${frame.id}\ndata: ${frame.payload}\n\n`;
    return {
      id: frame.id,
      kind: frame.kind,
      payload: frame.payload,
      frame: wire,
      bytes: utf8Length(wire),
      keyframe: frame.payload.includes('|='),
      truncated: false,
    };
  }
}
