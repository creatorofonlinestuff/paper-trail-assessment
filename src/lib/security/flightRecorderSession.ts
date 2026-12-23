/**
 * Live exam flight-recorder session (Schema v17).
 *
 * Answer changes are coalesced per question for 250 ms before they hit storage;
 * every other event drains the queue first so the hash chain keeps causality.
 * Storage writes are queued and their failures swallowed: a private-mode or
 * quota-exhausted IndexedDB must never block exam typing.
 */

import {
  appendFlightEvent,
  classifyPasteBurst,
  reconcileFlightChains,
  verifyFlightChain,
  type FlightEvent,
  type FlightEventInput,
  type FlightRecorderStorage,
} from './examFlightRecorder.ts';

export interface FlightIntegritySnapshot {
  eventCount: number;
  verified: boolean;
  pasteBurstCount: number;
  lastEventAtMs: number | null;
}

export interface FlightRecorderSessionOptions {
  sessionId: string;
  storage: FlightRecorderStorage;
  now?: () => number;
  debounceMs?: number;
  schedule?: (callback: () => void, delayMs: number) => () => void;
}

const defaultSchedule = (callback: () => void, delayMs: number): (() => void) => {
  const timer = setTimeout(callback, delayMs);
  return () => clearTimeout(timer);
};

export class FlightRecorderSession {
  private readonly sessionId: string;
  private readonly storage: FlightRecorderStorage;
  private readonly now: () => number;
  private readonly debounceMs: number;
  private readonly schedule: (callback: () => void, delayMs: number) => () => void;

  private chain: FlightEvent[] = [];
  private pending = new Map<string, FlightEventInput>();
  private cancelPending: (() => void) | null = null;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(options: FlightRecorderSessionOptions) {
    this.sessionId = options.sessionId;
    this.storage = options.storage;
    this.now = options.now ?? (() => Date.now());
    this.debounceMs = Math.max(0, options.debounceMs ?? 250);
    this.schedule = options.schedule ?? defaultSchedule;
  }

  async init(remote?: readonly FlightEvent[]): Promise<FlightIntegritySnapshot> {
    try {
      const stored = await this.storage.load(this.sessionId);
      if (remote) {
        const reconciled = reconcileFlightChains(stored, remote);
        this.chain = reconciled.chain;
        await this.storage.save(this.sessionId, this.chain);
      } else {
        this.chain = stored;
      }
    } catch {
      this.chain = remote ? [...remote] : [];
    }
    return this.snapshot();
  }

  private enqueueWrite(event: FlightEvent): void {
    this.writeQueue = this.writeQueue
      .then(() => this.storage.append(this.sessionId, event))
      .catch(() => undefined);
  }

  private appendEvent(input: FlightEventInput): FlightEvent {
    const event = appendFlightEvent(this.chain, input);
    this.chain = [...this.chain, event];
    this.enqueueWrite(event);
    return event;
  }

  private drainPending(): void {
    this.cancelPending?.();
    this.cancelPending = null;
    if (this.pending.size === 0) return;
    const queued = [...this.pending.values()];
    this.pending.clear();
    for (const input of queued) this.appendEvent(input);
  }

  record(input: FlightEventInput): FlightEvent {
    this.drainPending();
    return this.appendEvent(input);
  }

  recordAnswerChange(input: {
    questionId: string;
    previousAnswer: unknown;
    nextAnswer: unknown;
    atMs?: number;
  }): void {
    const previousLength = String(input.previousAnswer ?? '').length;
    const nextLength = String(input.nextAnswer ?? '').length;
    this.pending.set(input.questionId, {
      kind: 'answer_change',
      atMs: input.atMs ?? this.now(),
      payload: {
        questionId: input.questionId,
        previousLength,
        nextLength,
        charsDelta: nextLength - previousLength,
      },
    });
    this.cancelPending?.();
    this.cancelPending = this.schedule(() => {
      this.cancelPending = null;
      this.drainPending();
    }, this.debounceMs);
  }

  recordPaste(input: { questionId: string; chars: number; windowMs: number; atMs?: number }): {
    charsPerSecond: number;
    isBurst: boolean;
  } {
    const classified = classifyPasteBurst({ chars: input.chars, windowMs: input.windowMs });
    this.record({
      kind: classified.isBurst ? 'paste_burst' : 'answer_change',
      atMs: input.atMs ?? this.now(),
      payload: {
        questionId: input.questionId,
        chars: Math.max(0, Number(input.chars) || 0),
        windowMs: Math.max(0, Number(input.windowMs) || 0),
        charsPerSecond: classified.charsPerSecond,
        paste: true,
      },
    });
    return classified;
  }

  recordQuestionViewed(questionId: string): FlightEvent {
    return this.record({ kind: 'question_viewed', atMs: this.now(), payload: { questionId } });
  }

  recordVisibility(hidden: boolean): FlightEvent {
    return this.record({
      kind: hidden ? 'visibility_hidden' : 'visibility_visible',
      atMs: this.now(),
    });
  }

  recordFocusLoss(): FlightEvent {
    return this.record({ kind: 'focus_loss', atMs: this.now() });
  }

  recordReconnect(): FlightEvent {
    return this.record({ kind: 'reconnect', atMs: this.now() });
  }

  recordSubmit(): FlightEvent {
    return this.record({ kind: 'attempt_submitted', atMs: this.now() });
  }

  async flush(): Promise<FlightIntegritySnapshot> {
    this.drainPending();
    await this.writeQueue;
    return this.snapshot();
  }

  async reconcile(remote: readonly FlightEvent[]): Promise<FlightIntegritySnapshot> {
    this.drainPending();
    const result = reconcileFlightChains(this.chain, remote);
    this.chain = result.chain;
    try {
      await this.storage.save(this.sessionId, this.chain);
    } catch {
      // Reconciliation stays in memory when storage is unavailable.
    }
    return this.snapshot();
  }

  snapshot(): FlightIntegritySnapshot {
    const verification = verifyFlightChain(this.chain);
    return {
      eventCount: this.chain.length,
      verified: verification.valid,
      pasteBurstCount: this.chain.filter((event) => event.kind === 'paste_burst').length,
      lastEventAtMs: this.chain.at(-1)?.atMs ?? null,
    };
  }

  readChain(): FlightEvent[] {
    return [...this.chain];
  }

  dispose(): void {
    this.drainPending();
    this.cancelPending?.();
    this.cancelPending = null;
  }
}
