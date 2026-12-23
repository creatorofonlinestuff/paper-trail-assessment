import test from 'node:test';
import assert from 'node:assert/strict';
import {
  anchorBaseline,
  buildAnchorExemplarBlock,
  classifySubmission,
  evaluateBatchDrift,
  planBulkCalibration,
  selectAnchorSubmissions,
  type BulkSubmission,
} from './bulkCalibration.ts';

function corpus(size = 24): BulkSubmission[] {
  return Array.from({ length: size }, (_, index) => {
    const id = `s-${String(index).padStart(3, '0')}`;
    if (index % 6 === 0) return { submissionId: id, text: '' };
    if (index % 6 === 1) return { submissionId: id, text: 'four words only' };
    if (index % 6 === 2) {
      return {
        submissionId: id,
        text: 'An alternative method instead: use conservation of energy because the system is closed. '.repeat(2),
      };
    }
    if (index % 6 === 3) {
      return {
        submissionId: id,
        text: `A full answer with reasoning because the gradient is constant. ${'working = value '.repeat(30)}`,
      };
    }
    return { submissionId: id, text: 'A partial response with some working but no final conclusion. '.repeat(3) };
  });
}

test('submissions are stratified from empty to alternative', () => {
  assert.equal(classifySubmission(''), 'empty');
  assert.equal(classifySubmission('  '), 'empty');
  assert.equal(classifySubmission('short one'), 'minimal');
  assert.equal(classifySubmission('A partial response with some working but no conclusion. '.repeat(3)), 'partial');
  assert.equal(classifySubmission('because '.repeat(130)), 'near_full');
  assert.equal(classifySubmission('Another method instead: use conservation because it is closed.'), 'alternative');
});

test('anchors are deterministic, bounded 5-8 and span strata', () => {
  const submissions = corpus();
  const first = selectAnchorSubmissions(submissions);
  const second = selectAnchorSubmissions([...submissions].reverse());
  assert.deepEqual(
    first.map((entry) => entry.submissionId),
    second.map((entry) => entry.submissionId),
  );
  assert.ok(first.length >= 5 && first.length <= 8, `got ${first.length}`);
  const strata = new Set(first.map((entry) => classifySubmission(entry.text)));
  assert.ok(strata.size >= 4, `expected a spread of strata, got ${[...strata].join(', ')}`);
  const capped = selectAnchorSubmissions(submissions, { maxAnchors: 5 });
  assert.equal(capped.length, 5);
  assert.deepEqual(selectAnchorSubmissions([]), []);
  assert.equal(selectAnchorSubmissions([{ submissionId: 'only', text: 'x' }]).length, 1);
});

test('batches exclude anchors and are deterministic', () => {
  const submissions = corpus(26);
  const plan = planBulkCalibration(submissions, { batchSize: 5 });
  const anchorIds = new Set(plan.anchors.map((anchor) => anchor.submissionId));
  assert.equal(plan.remainingCount, submissions.length - plan.anchors.length);
  assert.ok(plan.batches.every((batch) => batch.submissions.every((entry) => !anchorIds.has(entry.submissionId))));
  assert.ok(plan.batches.every((batch) => batch.submissions.length <= 5));
  assert.equal(plan.batches.reduce((sum, batch) => sum + batch.submissions.length, 0), plan.remainingCount);
  assert.deepEqual(plan.batches.map((batch) => batch.batchIndex), plan.batches.map((_, index) => index));
  assert.deepEqual(planBulkCalibration(submissions, { batchSize: 5 }), plan);
});

test('the anchor block is blind and locked', () => {
  const block = buildAnchorExemplarBlock([
    { submissionId: 's-1', stratum: 'minimal', text: 'student words', score: 1, maxMarks: 6, justification: 'Names one point only.' },
    { submissionId: 's-2', stratum: 'near_full', text: 'more words', score: 5.5, maxMarks: 6, justification: 'Full reasoning, one unit slip.' },
  ]);
  assert.match(block, /ANCHOR EXEMPLARS/);
  assert.match(block, /\[minimal\] 1\/6/);
  assert.match(block, /\[near_full\] 5\.5\/6/);
  assert.match(block, /never re-grade these/);
  assert.equal(block.includes('s-1'), false, 'anchor ids are not needed by the model');
  assert.equal(buildAnchorExemplarBlock([]), '');
});

test('the drift guard flags > 1.5 SD and tolerates a tight anchor set', () => {
  const baseline = anchorBaseline([3, 4, 5, 6, 7]);
  assert.equal(baseline.mean, 5);
  assert.ok(baseline.sd >= 0.5);
  const drift = evaluateBatchDrift(
    [
      { batchIndex: 0, mean: 5 },
      { batchIndex: 1, mean: 9 },
      { batchIndex: 2, mean: 2 },
    ],
    baseline,
  );
  assert.equal(drift[0].drifted, false);
  assert.equal(drift[1].drifted, true);
  assert.equal(drift[2].drifted, true);
  assert.match(drift[1].reason, /above/);
  assert.match(drift[2].reason, /below/);

  const flat = anchorBaseline([4, 4, 4]);
  assert.equal(flat.sd, 0.5);
  assert.equal(evaluateBatchDrift([{ batchIndex: 0, mean: 4.2 }], flat)[0].drifted, false);
  assert.equal(evaluateBatchDrift([{ batchIndex: 0, mean: 6 }], flat)[0].drifted, true);
});
