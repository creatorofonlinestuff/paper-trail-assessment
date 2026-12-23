import test from 'node:test';
import assert from 'node:assert/strict';
import { runCalibratedBulkGrading, type BulkGradeRequest } from './bulkGradingService.ts';
import { GradingTelemetry } from '../lib/grading/gradingTelemetry.ts';
import type { BulkSubmission } from '../lib/grading/bulkCalibration.ts';

function corpus(size: number, prefix = 's'): BulkSubmission[] {
  return Array.from({ length: size }, (_, index) => ({
    submissionId: `${prefix}-${String(index).padStart(3, '0')}`,
    text: index % 4 === 0 ? '' : index % 4 === 1 ? 'short' : index % 4 === 2 ? 'partial working '.repeat(8) : 'full reasoning because x = 4 '.repeat(20),
    maxMarks: 10,
  }));
}

function fakeGrader(calls: BulkGradeRequest[] = [], options: { delayMs?: number; active?: { current: number; max: number } } = {}) {
  return async (request: BulkGradeRequest) => {
    calls.push(request);
    if (options.active) {
      options.active.current += 1;
      options.active.max = Math.max(options.active.max, options.active.current);
    }
    if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
    if (options.active) options.active.current -= 1;
    const score = request.submission.text.startsWith('drift') ? 10 : 2 + (request.submission.text.length % 5);
    return { score, maxMarks: 10, justification: `Length ${request.submission.text.length} with ${request.anchors.length} anchor(s).` };
  };
}

test('pass 1 locks anchors and pass 2 grades the rest with anchors injected', async () => {
  const calls: BulkGradeRequest[] = [];
  const submissions = corpus(24);
  const result = await runCalibratedBulkGrading({ submissions, gradeOne: fakeGrader(calls) });
  assert.ok(result.anchors.length >= 5 && result.anchors.length <= 8);
  assert.equal(result.grades.length, submissions.length - result.anchors.length);
  assert.equal(result.batches, Math.ceil(result.grades.length / 8));
  assert.equal(result.drift.length, result.batches);
  assert.ok(result.drift.every((entry) => !entry.drifted), JSON.stringify(result.drift));
  assert.deepEqual(result.flaggedForReaudit, []);
  assert.deepEqual(result.reauditedBatches, []);

  const pass1 = calls.filter((call) => call.pass === 1);
  const pass2 = calls.filter((call) => call.pass === 2);
  assert.equal(pass1.length, result.anchors.length);
  assert.equal(pass2.length, result.grades.length);
  assert.ok(pass2.every((call) => call.anchors.length === result.anchors.length));
  assert.ok(pass2.every((call) => call.anchorBlock.includes('ANCHOR EXEMPLARS')));
  assert.ok(pass1.every((call) => call.anchorBlock === '' && call.anchors.length === 0));
  const ids = result.grades.map((entry) => entry.submissionId).sort();
  assert.deepEqual(ids, [...new Set(ids)], 'each submission graded once');
});

test('a drifting batch is re-audited and flagged when it stays off baseline', async () => {
  const submissions: BulkSubmission[] = [
    ...Array.from({ length: 8 }, (_, index) => ({ submissionId: `a-${index}`, text: index % 2 ? 'short' : 'full reasoning because x ', maxMarks: 10 })),
    ...Array.from({ length: 6 }, (_, index) => ({ submissionId: `d-${index}`, text: `drift ${index}`, maxMarks: 10 })),
  ];
  const telemetry = new GradingTelemetry();
  const calls: BulkGradeRequest[] = [];
  const result = await runCalibratedBulkGrading({
    submissions,
    gradeOne: fakeGrader(calls),
    batchSize: 6,
    minAnchors: 5,
    maxAnchors: 5,
    telemetry,
  });
  assert.ok(result.drift.some((entry) => entry.drifted), JSON.stringify(result.drift));
  assert.ok(result.reauditedBatches.length >= 1);
  assert.ok(result.flaggedForReaudit.length >= 1);
  assert.ok(calls.some((call) => call.pass === 3));
  assert.ok(telemetry.get('bulk_drift_flagged') >= 1);
  assert.ok(telemetry.get('bulk_anchor_batches') >= 1);
});

test('a drifted batch can be flagged without re-auditing', async () => {
  const submissions: BulkSubmission[] = [
    ...Array.from({ length: 8 }, (_, index) => ({ submissionId: `a-${index}`, text: index % 2 ? 'short' : 'full reasoning because x ', maxMarks: 10 })),
    ...Array.from({ length: 6 }, (_, index) => ({ submissionId: `d-${index}`, text: `drift ${index}`, maxMarks: 10 })),
  ];
  const calls: BulkGradeRequest[] = [];
  const result = await runCalibratedBulkGrading({
    submissions,
    gradeOne: fakeGrader(calls),
    batchSize: 6,
    minAnchors: 5,
    maxAnchors: 5,
    reauditDrifted: false,
  });
  assert.deepEqual(result.reauditedBatches, []);
  assert.equal(calls.some((call) => call.pass === 3), false);
  assert.ok(result.flaggedForReaudit.length >= 1);
});

test('grading concurrency is bounded', async () => {
  const active = { current: 0, max: 0 };
  const result = await runCalibratedBulkGrading({
    submissions: corpus(30),
    gradeOne: fakeGrader([], { delayMs: 5, active }),
    concurrency: 2,
  });
  assert.ok(result.grades.length > 0);
  assert.ok(active.max <= 2, `expected at most 2 concurrent calls, saw ${active.max}`);
});

test('a failure in one anchor does not cancel the rest of the run', async () => {
  const submissions = corpus(16);
  const result = await runCalibratedBulkGrading({
    submissions,
    gradeOne: async (request) => {
      if (request.pass === 1 && request.submission.submissionId.endsWith('000')) throw new Error('anchor failed');
      return { score: 3, maxMarks: 10, justification: 'fallback mark' };
    },
  });
  assert.ok(result.anchors.length >= 1);
  assert.equal(result.grades.length, submissions.length - result.anchors.length);
});
