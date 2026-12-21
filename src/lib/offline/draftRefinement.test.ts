import test from 'node:test';
import assert from 'node:assert/strict';
import type { DraftQuestion } from '../questionBank/backgroundSynthesis.ts';
import {
  DRAFT_REFINEMENT_BASE_DELAY_MS,
  DRAFT_REFINEMENT_MAX_DELAY_MS,
  beginRefinement,
  canStartRefinement,
  completeRefinement,
  conservesMarkBudget,
  draftRefinementKey,
  failRefinement,
  fnv1a64Hex,
  initialRefinementMeta,
  isRefinementTimedOut,
  leaseIsActive,
  leaseKeyFor,
  parseLease,
  retryDelayMs,
  rubricMarks,
  timeoutRefinement,
} from './draftRefinement.ts';

function refined(overrides: Partial<DraftQuestion> = {}): DraftQuestion {
  return {
    id: 'draft-1',
    stem: 'Explain how the resistor network changes the current.',
    marks: 6,
    commandTerm: 'explain',
    rubric: [
      { code: 'M1', text: 'Selects the equivalent-resistance method.', marks: 2 },
      { code: 'A1', text: 'Computes the total current correctly.', marks: 2 },
      { code: 'R1', text: 'Justifies the direction of change.', marks: 2 },
    ],
    topic: 'circuits',
    difficulty: 5,
    createdAtMs: 1_700_000_000_000,
    source: 'ai-upgrade',
    ...overrides,
  };
}

test('idempotency keys are deterministic and revision-sensitive', () => {
  assert.equal(draftRefinementKey('draft-1', 3), draftRefinementKey('draft-1', 3));
  assert.notEqual(draftRefinementKey('draft-1', 3), draftRefinementKey('draft-1', 4));
  assert.notEqual(draftRefinementKey('draft-1', 3), draftRefinementKey('draft-2', 3));
  assert.match(draftRefinementKey('draft-1', 3), /^[0-9a-f]{16}$/);
  assert.equal(fnv1a64Hex('papertrail'), fnv1a64Hex('papertrail'));
  assert.notEqual(fnv1a64Hex('papertrail'), fnv1a64Hex('papertrai1'));
});

test('the state machine starts local, claims once and respects the retry window', () => {
  const start = initialRefinementMeta('draft-1', 1, 1000);
  assert.equal(start.state, 'LOCAL_SYNTH');
  assert.equal(start.attempts, 0);
  assert.equal(canStartRefinement(start, 1000, true), true);
  assert.equal(canStartRefinement(start, 1000, false), false);

  const running = beginRefinement(start, 1200);
  assert.equal(running.state, 'REFINING');
  assert.equal(running.attempts, 1);
  assert.equal(running.startedAtMs, 1200);
  assert.equal(canStartRefinement(running, 1300, true), false);

  const waiting = failRefinement(running, '503 from the AI service', 1400, 0);
  assert.equal(waiting.state, 'RETRY_WAIT');
  assert.equal(waiting.nextRetryAtMs, 1400 + DRAFT_REFINEMENT_BASE_DELAY_MS);
  assert.equal(canStartRefinement(waiting, 1500, true), false);
  assert.equal(canStartRefinement(waiting, waiting.nextRetryAtMs, true), true);
});

test('exponential backoff is bounded, monotonic and jitter-bounded', () => {
  assert.equal(retryDelayMs(1, 0), DRAFT_REFINEMENT_BASE_DELAY_MS);
  assert.equal(retryDelayMs(2, 0), DRAFT_REFINEMENT_BASE_DELAY_MS * 2);
  assert.equal(retryDelayMs(3, 0), DRAFT_REFINEMENT_BASE_DELAY_MS * 4);
  assert.equal(retryDelayMs(40, 0), DRAFT_REFINEMENT_MAX_DELAY_MS);
  assert.equal(retryDelayMs(2, 1), DRAFT_REFINEMENT_BASE_DELAY_MS * 2 + Math.round(DRAFT_REFINEMENT_BASE_DELAY_MS * 0.25));
  assert.ok(retryDelayMs(2, 0.5) <= retryDelayMs(2, 1));
});

test('a refinement older than the studio timeout is reported as timed out', () => {
  const running = beginRefinement(initialRefinementMeta('draft-1', 1, 0), 10_000);
  assert.equal(isRefinementTimedOut(running, 34_999), false);
  assert.equal(isRefinementTimedOut(running, 35_000), true);
  const timedOut = timeoutRefinement(running, 35_000, 0);
  assert.equal(timedOut.state, 'RETRY_WAIT');
  assert.match(String(timedOut.lastError), /timed out/);
});

test('mark conservation rejects dropped, inflated or malformed rubrics', () => {
  assert.equal(rubricMarks(refined()), 6);
  assert.equal(conservesMarkBudget(refined(), 6), true);
  assert.equal(conservesMarkBudget(refined(), 8), false);
  assert.equal(conservesMarkBudget(refined({ marks: 8 }), 6), false);
  assert.equal(
    conservesMarkBudget(
      refined({ rubric: [{ code: 'M1', text: 'Only two.', marks: 2 }] }),
      6,
    ),
    false,
  );
  assert.equal(
    conservesMarkBudget(
      refined({ rubric: [{ code: 'X1', text: 'Bad code.', marks: 6 } as unknown as DraftQuestion['rubric'][number]] }),
      6,
    ),
    false,
  );
  assert.equal(conservesMarkBudget(null, 6), false);
});

test('a valid cloud payload is accepted; an invalid one keeps the local draft and retries', () => {
  const running = beginRefinement(initialRefinementMeta('draft-1', 1, 0), 100);
  const accepted = completeRefinement(running, refined(), 6, 200, 0);
  assert.equal(accepted.accepted, true);
  assert.equal(accepted.meta.state, 'REFINED');
  assert.equal(canStartRefinement(accepted.meta, 10_000, true), false);

  const rejected = completeRefinement(running, refined({ marks: 9 }), 6, 200, 0);
  assert.equal(rejected.accepted, false);
  assert.equal(rejected.meta.state, 'RETRY_WAIT');
  assert.match(String(rejected.meta.lastError), /mark budget/);
  assert.ok(rejected.meta.nextRetryAtMs > 200);
});

test('leases parse defensively and expire deterministically', () => {
  const key = draftRefinementKey('draft-1', 2);
  assert.match(leaseKeyFor(key), /^papertrail:draft-refine-lease:/);
  assert.equal(parseLease(null), null);
  assert.equal(parseLease({ key: '', expiresAtMs: 'soon' }), null);
  const lease = parseLease({ key, expiresAtMs: 5000 });
  assert.deepEqual(lease, { key, expiresAtMs: 5000 });
  assert.equal(leaseIsActive(lease, 4999), true);
  assert.equal(leaseIsActive(lease, 5000), false);
  assert.equal(leaseIsActive(null, 0), false);
});
