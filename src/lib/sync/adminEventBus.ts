/**
 * Admin event bus and version vectors.
 *
 * The database sequence is authoritative across serverless instances; this
 * in-memory bus only fans out events that already arrived in the current
 * process (immediate delivery) while the HTTP poll replays persisted events.
 * IDs are monotonic, so a client cursor is all the state a subscriber needs.
 *
 * Pure data structure: no clocks of its own, no network, no persistence.
 */

export interface AdminEvent {
  id: number;
  channel: string;
  action: string;
  payload: Record<string, unknown>;
  actorUid: string;
  atMs: number;
}

export type VersionVector = Record<string, number>;

export interface AdminEventInput {
  channel?: string;
  action: string;
  payload?: Record<string, unknown>;
  actorUid?: string;
  atMs?: number;
}

export interface AdminEventIngest extends AdminEventInput {
  id: number;
}

function cleanChannel(channel: unknown): string {
  return String(channel || 'admin')
    .toLowerCase()
    .replace(/[^a-z0-9:._-]+/g, '-')
    .slice(0, 80) || 'admin';
}

function cleanAction(action: unknown): string {
  return String(action || 'update')
    .replace(/[^A-Za-z0-9:._-]+/g, ':')
    .slice(0, 120) || 'update';
}

export class AdminEventBus {
  private events: AdminEvent[] = [];
  private nextId = 1;
  private readonly listeners = new Set<(event: AdminEvent) => void>();

  constructor(private readonly capacity = 200) {}

  private push(event: AdminEvent): AdminEvent {
    this.events.push(event);
    if (this.events.length > this.capacity) this.events.splice(0, this.events.length - this.capacity);
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // One failing subscriber must never block the others.
      }
    }
    return event;
  }

  publish(input: AdminEventInput): AdminEvent {
    return this.push({
      id: this.nextId++,
      channel: cleanChannel(input.channel),
      action: cleanAction(input.action),
      payload: input.payload && typeof input.payload === 'object' ? input.payload : {},
      actorUid: String(input.actorUid || '').slice(0, 120),
      atMs: Number(input.atMs) || 0,
    });
  }

  /** Adds an event whose id was assigned by the database sequence. */
  ingest(input: AdminEventIngest): AdminEvent {
    const id = Math.max(1, Math.trunc(Number(input.id) || 0));
    this.nextId = Math.max(this.nextId, id + 1);
    if (this.events.some((event) => event.id === id)) {
      return this.events.find((event) => event.id === id)!;
    }
    return this.push({
      id,
      channel: cleanChannel(input.channel),
      action: cleanAction(input.action),
      payload: input.payload && typeof input.payload === 'object' ? input.payload : {},
      actorUid: String(input.actorUid || '').slice(0, 120),
      atMs: Number(input.atMs) || 0,
    });
  }

  since(cursor: number, channel?: string): AdminEvent[] {
    const from = Math.max(0, Math.trunc(Number(cursor) || 0));
    const filter = channel ? cleanChannel(channel) : '';
    return this.events.filter((event) => event.id > from && (!filter || event.channel === filter));
  }

  cursor(): number {
    return this.nextId - 1;
  }

  versionVector(): VersionVector {
    const vector: VersionVector = {};
    for (const event of this.events) {
      vector[event.channel] = Math.max(vector[event.channel] || 0, event.id);
    }
    return vector;
  }

  subscribe(listener: (event: AdminEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  size(): number {
    return this.events.length;
  }
}

export function versionVectorFor(events: readonly Pick<AdminEvent, 'id' | 'channel'>[]): VersionVector {
  const vector: VersionVector = {};
  for (const event of events) {
    vector[event.channel] = Math.max(vector[event.channel] || 0, Number(event.id) || 0);
  }
  return vector;
}

export function mergeVersionVectors(left: VersionVector, right: VersionVector): VersionVector {
  const merged: VersionVector = { ...left };
  for (const [channel, value] of Object.entries(right)) {
    merged[channel] = Math.max(merged[channel] || 0, Number(value) || 0);
  }
  return merged;
}

/** Causal comparison of two vectors: equal, ahead, behind or concurrent. */
export function compareVersionVectors(left: VersionVector, right: VersionVector): 'equal' | 'ahead' | 'behind' | 'concurrent' {
  let ahead = false;
  let behind = false;
  for (const channel of new Set([...Object.keys(left), ...Object.keys(right)])) {
    const a = Number(left[channel] || 0);
    const b = Number(right[channel] || 0);
    if (a > b) ahead = true;
    if (a < b) behind = true;
  }
  if (ahead && behind) return 'concurrent';
  if (ahead) return 'ahead';
  if (behind) return 'behind';
  return 'equal';
}
