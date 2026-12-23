/**
 * Structured grading telemetry.
 *
 * Counters are process-local and bounded: no student text, ids or marks ever
 * enter a counter name. The snapshot is safe to log or return in an admin
 * diagnostics payload.
 */

export type GradingTelemetryCounter =
  | 'rubric_audit_withheld'
  | 'marks_withheld'
  | 'unknown_mark_code'
  | 'tariff_clamped'
  | 'missing_justification'
  | 'questions_audited'
  | 'paper_totals_reconciled'
  | 'bulk_anchor_batches'
  | 'bulk_drift_flagged';

export interface GradingTelemetrySnapshot {
  counters: Partial<Record<GradingTelemetryCounter, number>>;
  updatedAtMs: number | null;
}

export class GradingTelemetry {
  private readonly counts = new Map<GradingTelemetryCounter, number>();
  private updatedAtMs: number | null = null;
  private readonly now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  increment(counter: GradingTelemetryCounter, by = 1): number {
    const amount = Number(by);
    if (!Number.isFinite(amount) || amount === 0) return this.counts.get(counter) ?? 0;
    const next = (this.counts.get(counter) ?? 0) + amount;
    this.counts.set(counter, next);
    this.updatedAtMs = this.now();
    return next;
  }

  get(counter: GradingTelemetryCounter): number {
    return this.counts.get(counter) ?? 0;
  }

  snapshot(): GradingTelemetrySnapshot {
    return {
      counters: Object.fromEntries([...this.counts.entries()].sort(([left], [right]) => left.localeCompare(right))),
      updatedAtMs: this.updatedAtMs,
    };
  }

  reset(): void {
    this.counts.clear();
    this.updatedAtMs = null;
  }
}

/** Shared process telemetry for grading routes. */
export const gradingTelemetry = new GradingTelemetry();
