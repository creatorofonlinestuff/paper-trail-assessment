/**
 * Multi-teacher co-authoring CRDT (Yjs-style map + sequence).
 *
 * Two teachers edit the same paper from different devices. The document is:
 *
 *   fields   last-writer-wins registers keyed by path ("q1.prompt", "q1.svg")
 *   sequence a Replicated Growable Array (RGA) of question ids with tombstones
 *
 * Every operation carries a dot (clock, actor), so merges are commutative,
 * associative and idempotent: any delivery order converges to the same state.
 * Deletes are tombstones that survive a later insert, and a delete that
 * arrives before its insert is remembered until the insert shows up.
 *
 * Snapshots are Merkle-DAG nodes: root = SHA-256(parentRoot | canonical ops),
 * with per-actor attribution counts. Restoring never mutates a past snapshot.
 */

import { canonicalize, sha256Hex } from '../versions/testVersionHistory.ts';

export interface CoAuthorOp {
  kind: 'set' | 'insert' | 'delete';
  /** "clock@actor" - globally unique and totally ordered. */
  dot: string;
  actorId: string;
  clock: number;
  atMs: number;
  key?: string;
  value?: unknown;
  elementId?: string;
  origin?: string | null;
}

export interface CrdtRegister {
  value: unknown;
  dot: string;
  atMs: number;
}

export interface CrdtElement {
  id: string;
  origin: string | null;
  value: string;
  deleted: boolean;
  atMs: number;
}

export interface CoAuthorState {
  fields: Record<string, unknown>;
  questionOrder: string[];
  deleted: string[];
}

export interface CoAuthorSnapshot {
  id: string;
  root: string;
  parentRoot: string | null;
  actorId: string;
  atMs: number;
  opCount: number;
  attribution: Record<string, number>;
  ops: CoAuthorOp[];
}

export interface CoAuthorOptions {
  nowMs?: () => number;
}

/** Total order on dots: clock first, actor id as the deterministic tiebreak. */
export function compareDots(left: string, right: string): number {
  const parse = (dot: string): [number, string] => {
    const [clock, actor = ''] = String(dot || '').split('@');
    return [Math.trunc(Number(clock)) || 0, actor];
  };
  const [leftClock, leftActor] = parse(left);
  const [rightClock, rightActor] = parse(right);
  return leftClock - rightClock || leftActor.localeCompare(rightActor);
}

function makeDot(clock: number, actorId: string): string {
  return `${clock}@${actorId}`;
}

function clampIndex(index: number, length: number): number {
  const value = Math.trunc(Number(index));
  if (!Number.isFinite(value)) return length;
  return Math.max(0, Math.min(length, value));
}

export class CoAuthorDoc {
  readonly actorId: string;
  private readonly nowMs: () => number;
  private clock = 0;
  private readonly fields = new Map<string, CrdtRegister>();
  private readonly elements = new Map<string, CrdtElement>();
  private readonly children = new Map<string | null, string[]>();
  private readonly seen = new Set<string>();
  private readonly pendingDeletes = new Set<string>();
  private readonly log: CoAuthorOp[] = [];
  private readonly snapshotLog: CoAuthorSnapshot[] = [];

  constructor(actorId: string, options: CoAuthorOptions = {}) {
    this.actorId = String(actorId || 'teacher').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64) || 'teacher';
    this.nowMs = options.nowMs || (() => Date.now());
  }

  get lastDot(): string {
    return makeDot(this.clock, this.actorId);
  }

  get snapshotChain(): CoAuthorSnapshot[] {
    return [...this.snapshotLog];
  }

  ops(): CoAuthorOp[] {
    return this.log.map((op) => ({ ...op }));
  }

  /* ------------------------------- local ops ------------------------------- */

  setField(key: string, value: unknown): CoAuthorOp {
    const cleanKey = String(key || '').trim().slice(0, 200);
    if (!cleanKey) throw new Error('A CRDT field needs a key.');
    const op: CoAuthorOp = {
      kind: 'set',
      dot: makeDot(++this.clock, this.actorId),
      actorId: this.actorId,
      clock: this.clock,
      atMs: this.nowMs(),
      key: cleanKey,
      value: JSON.parse(JSON.stringify(value ?? null)),
    };
    this.apply(op);
    return op;
  }

  insertQuestion(index: number, questionId: string): CoAuthorOp {
    const value = String(questionId || '').trim().slice(0, 200);
    if (!value) throw new Error('A question id is required.');
    const visible = this.visibleElements();
    const position = clampIndex(index, visible.length);
    const origin = position === 0 ? null : visible[position - 1].id;
    const op: CoAuthorOp = {
      kind: 'insert',
      dot: makeDot(++this.clock, this.actorId),
      actorId: this.actorId,
      clock: this.clock,
      atMs: this.nowMs(),
      elementId: makeDot(this.clock, this.actorId),
      origin,
      value,
    };
    this.apply(op);
    return op;
  }

  deleteQuestion(questionId: string): CoAuthorOp | null {
    const target = this.visibleElements().find((element) => element.value === String(questionId));
    if (!target) return null;
    const op: CoAuthorOp = {
      kind: 'delete',
      dot: makeDot(++this.clock, this.actorId),
      actorId: this.actorId,
      clock: this.clock,
      atMs: this.nowMs(),
      elementId: target.id,
    };
    this.apply(op);
    return op;
  }

  moveQuestion(questionId: string, index: number): CoAuthorOp | null {
    const deleteOp = this.deleteQuestion(questionId);
    if (!deleteOp) return null;
    return this.insertQuestion(index, questionId);
  }

  /* -------------------------------- merge -------------------------------- */

  /** Applies one remote op. Idempotent; malformed ops throw before mutating. */
  apply(op: CoAuthorOp): boolean {
    if (!op || typeof op !== 'object') throw new Error('Malformed CRDT op.');
    const actorId = String(op.actorId || '');
    const clock = Math.trunc(Number(op.clock));
    const dot = String(op.dot || '');
    if (!actorId || !Number.isFinite(clock) || clock < 1) throw new Error('Malformed CRDT op: actor and clock are required.');
    if (dot !== makeDot(clock, actorId)) throw new Error('The CRDT dot does not match its actor and clock.');
    if (!['set', 'insert', 'delete'].includes(op.kind)) throw new Error(`Unknown CRDT op kind ${String(op.kind)}.`);
    if (op.kind === 'set' && !String(op.key || '')) throw new Error('A set op needs a key.');
    if (op.kind === 'delete' && !String(op.elementId || '')) throw new Error('A delete op needs an element id.');
    this.clock = Math.max(this.clock, clock);
    if (this.seen.has(dot)) return false;
    this.seen.add(dot);

    if (op.kind === 'set') {
      const key = String(op.key || '');
      const existing = this.fields.get(key);
      if (existing && compareDots(existing.dot, dot) >= 0) {
        this.log.push({ ...op });
        return false;
      }
      this.fields.set(key, { value: op.value, dot, atMs: Number(op.atMs) || 0 });
      this.log.push({ ...op });
      return true;
    }

    if (op.kind === 'insert') {
      const id = String(op.elementId || dot);
      if (this.elements.has(id)) return false;
      const element: CrdtElement = {
        id,
        origin: op.origin == null ? null : String(op.origin),
        value: String(op.value ?? ''),
        deleted: this.pendingDeletes.has(id),
        atMs: Number(op.atMs) || 0,
      };
      this.elements.set(id, element);
      const siblings = this.children.get(element.origin) ?? [];
      siblings.push(id);
      siblings.sort((left, right) => compareDots(right, left));
      this.children.set(element.origin, siblings);
      this.log.push({ ...op });
      return true;
    }

    const id = String(op.elementId || '');
    this.pendingDeletes.add(id);
    const element = this.elements.get(id);
    if (element && !element.deleted) {
      element.deleted = true;
      this.log.push({ ...op });
      return true;
    }
    this.log.push({ ...op });
    return false;
  }

  applyOps(ops: readonly CoAuthorOp[]): number {
    let applied = 0;
    for (const op of ops || []) if (this.apply(op)) applied += 1;
    return applied;
  }

  /** Feeds another replica's causal op log into this one. */
  merge(other: CoAuthorDoc): number {
    if (!other || other === this) return 0;
    return this.applyOps(other.ops());
  }

  static fromOps(actorId: string, ops: readonly CoAuthorOp[], options: CoAuthorOptions = {}): CoAuthorDoc {
    const doc = new CoAuthorDoc(actorId, options);
    doc.applyOps(ops);
    return doc;
  }

  /* -------------------------------- state -------------------------------- */

  private traverse(visitor: (element: CrdtElement) => void): void {
    const stack: Array<{ origin: string | null; index: number }> = [{ origin: null, index: 0 }];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const siblings = this.children.get(frame.origin) ?? [];
      if (frame.index >= siblings.length) {
        stack.pop();
        continue;
      }
      const element = this.elements.get(siblings[frame.index]);
      frame.index += 1;
      if (!element) continue;
      visitor(element);
      stack.push({ origin: element.id, index: 0 });
    }
  }

  private visibleElements(): CrdtElement[] {
    const visible: CrdtElement[] = [];
    this.traverse((element) => {
      if (!element.deleted) visible.push(element);
    });
    return visible;
  }

  state(): CoAuthorState {
    return {
      fields: Object.fromEntries(
        [...this.fields.entries()]
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([key, register]) => [key, register.value]),
      ),
      questionOrder: this.visibleElements().map((element) => element.value),
      deleted: [...this.elements.values()]
        .filter((element) => element.deleted)
        .map((element) => element.id)
        .sort(),
    };
  }

  field(key: string): CrdtRegister | null {
    return this.fields.get(String(key)) ?? null;
  }

  /* ------------------------------- snapshots ------------------------------- */

  /**
   * Merkle-DAG snapshot: the root commits to the parent root and every op,
   * so two teachers' snapshots form an auditable DAG instead of a mutable log.
   */
  async snapshot(atMs?: number): Promise<CoAuthorSnapshot> {
    const parent = this.snapshotLog[this.snapshotLog.length - 1] ?? null;
    const ops = this.ops();
    const root = await sha256Hex(`${parent?.root ?? 'genesis'}|${canonicalize(ops)}`);
    const attribution: Record<string, number> = {};
    for (const op of ops) attribution[op.actorId] = (attribution[op.actorId] ?? 0) + 1;
    const snapshot: CoAuthorSnapshot = {
      id: `snap_${root.slice(0, 12)}`,
      root,
      parentRoot: parent?.root ?? null,
      actorId: this.actorId,
      atMs: Number(atMs ?? this.nowMs()),
      opCount: ops.length,
      attribution,
      ops,
    };
    this.snapshotLog.push(snapshot);
    return snapshot;
  }
}
