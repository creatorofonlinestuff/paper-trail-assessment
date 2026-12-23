import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canReviewerCountForQuorum,
  computePeerConsensus,
  peerQuorumDecision,
  planPeerAssignments,
  projectRubricForPeers,
  updateCalibrationScore,
} from './peerReviewEngine.ts';

const submissions = Array.from({ length: 10 }, (_, index) => ({
  submissionId: `sub-${index}`,
  authorUid: `student-${index}`,
}));
const reviewers = Array.from({ length: 10 }, (_, index) => ({
  uid: `student-${index}`,
  calibrationScore: 1,
}));

test('reviewer assignment is balanced, blind, non-reciprocal and deterministic', () => {
  const first = planPeerAssignments({ submissions, reviewers, reviewersPerSubmission: 2, seed: 'cohort-a' });
  const second = planPeerAssignments({ submissions, reviewers, reviewersPerSubmission: 2, seed: 'cohort-a' });
  assert.deepEqual(first, second);
  assert.equal(first.assignments.length, 20);
  assert.equal(first.issues.length, 0, first.issues.join('; '));

  for (const submission of submissions) {
    const assigned = first.assignments.filter((entry) => entry.submissionId === submission.submissionId);
    assert.equal(assigned.length, 2);
    assert.equal(assigned.some((entry) => entry.reviewerUid === submission.authorUid), false, 'never self-review');
    assert.equal(new Set(assigned.map((entry) => entry.reviewerUid)).size, 2);
  }
  const pairs = new Set(first.assignments.map((entry) => `${entry.authorUid}->${entry.reviewerUid}`));
  for (const pair of pairs) {
    const [author, reviewer] = pair.split('->');
    assert.equal(pairs.has(`${reviewer}->${author}`), false, `reciprocal pair ${pair}`);
  }
  const loads = Object.values(first.reviewerLoad);
  assert.ok(Math.max(...loads) - Math.min(...loads) <= 1, `unbalanced load: ${loads.join(',')}`);
  assert.equal(Object.values(first.coverage).every((count) => count === 2), true);
});

test('a tiny cohort degrades safely instead of self-reviewing', () => {
  const plan = planPeerAssignments({
    submissions: [{ submissionId: 'a', authorUid: 'u1' }, { submissionId: 'b', authorUid: 'u2' }],
    reviewers: [{ uid: 'u1' }, { uid: 'u2' }],
    reviewersPerSubmission: 2,
  });
  assert.equal(plan.reviewersPerSubmission, 1);
  assert.equal(plan.assignments.length, 2);
  assert.equal(plan.assignments.some((entry) => entry.reviewerUid === entry.authorUid), false);
  assert.ok(plan.issues.some((issue) => /reciprocal/.test(issue)));

  const noReviewers = planPeerAssignments({ submissions, reviewers: [{ uid: 'student-0' }] });
  assert.equal(noReviewers.assignments.length, 0);
  assert.ok(noReviewers.issues.some((issue) => /two reviewers/.test(issue)));
  assert.ok(planPeerAssignments({ submissions: [], reviewers }).issues.length >= 1);
});

test('the peer rubric projection is an allowlist, not a redaction', () => {
  const projected = projectRubricForPeers([
    {
      id: 'M1',
      code: 'M1',
      maxMarks: 2,
      criterion: 'C',
      howToEarn: 'Substitute correctly.',
      justification: 'SECRET TEACHER JUSTIFICATION',
      notes: 'SECRET NOTES',
      answerKey: 'SECRET ANSWER',
      modelAnswer: 'SECRET MODEL',
    },
  ]);
  assert.equal(projected.length, 1);
  const serialized = JSON.stringify(projected);
  for (const secret of ['SECRET', 'justification', 'notes', 'answerKey', 'modelAnswer']) {
    assert.equal(serialized.includes(secret), false, `leaked ${secret}`);
  }
  assert.equal(projected[0].howToEarn, 'Substitute correctly.');
});

test('consensus is calibration-weighted and spread-flagged in hundredths', () => {
  const flat = computePeerConsensus({
    reviews: [
      { reviewerUid: 'r1', total: 6, maxMarks: 10, calibrationScore: 1 },
      { reviewerUid: 'r2', total: 8, maxMarks: 10, calibrationScore: 1 },
    ],
    divergenceThresholdPoints: 1,
  });
  assert.equal(flat.consensusScore, 7);
  assert.equal(flat.spread, 2);
  assert.equal(flat.flagged, true);
  assert.equal(flat.needsModeration, true);
  assert.equal(flat.agreementPct, 80);

  const tolerant = computePeerConsensus({
    reviews: [
      { reviewerUid: 'r1', total: 6, maxMarks: 10 },
      { reviewerUid: 'r2', total: 8, maxMarks: 10 },
    ],
    divergenceThresholdPoints: 2.5,
  });
  assert.equal(tolerant.flagged, false);

  const weighted = computePeerConsensus({
    reviews: [
      { reviewerUid: 'trusted', total: 10, maxMarks: 10, calibrationScore: 1.5 },
      { reviewerUid: 'shaky', total: 0, maxMarks: 10, calibrationScore: 0.5 },
    ],
  });
  assert.equal(weighted.consensusScore, 7.5);
  assert.equal(weighted.reviewerQuality.find((entry) => entry.reviewerUid === 'trusted')!.qualityPct, 75);

  const single = computePeerConsensus({ reviews: [{ reviewerUid: 'r1', total: 4, maxMarks: 8 }] });
  assert.equal(single.needsModeration, true);

  const none = computePeerConsensus({ reviews: [] });
  assert.equal(none.reviewCount, 0);
  assert.equal(none.needsModeration, true);
});

test('calibration follows an EMA inside the 0.50-1.50 band', () => {
  assert.equal(updateCalibrationScore({ current: 1, agreement: 1 }), 1.13);
  assert.equal(updateCalibrationScore({ current: 1, agreement: 0 }), 0.88);
  let score = 1;
  for (let index = 0; index < 50; index++) score = updateCalibrationScore({ current: score, agreement: 1 });
  assert.ok(score > 1.45 && score <= 1.5, `expected near the 1.5 ceiling, got ${score}`);
  for (let index = 0; index < 50; index++) score = updateCalibrationScore({ current: score, agreement: 0 });
  assert.ok(score < 0.55 && score >= 0.5, `expected near the 0.5 floor, got ${score}`);
  assert.equal(canReviewerCountForQuorum(0.7), false);
  assert.equal(canReviewerCountForQuorum(0.7, true), true);
  assert.equal(canReviewerCountForQuorum(0.9), true);
});

test('quorum publishes only on calibrated, defensible, flag-free consensus', () => {
  const good = {
    reviewerUid: 'r1',
    calibrationScore: 1,
    scores: { rubricDefensibility: 4, boardFidelity: 4, stimulusUtility: 3, fairness: 4 },
  };
  const goodTwo = { ...good, reviewerUid: 'r2', scores: { ...good.scores, boardFidelity: 3 } };
  const published = peerQuorumDecision({ reviews: [good, goodTwo] });
  assert.equal(published.publish, true, published.reasons.join('; '));
  assert.ok(published.weightedMean >= 3.25);

  const weakRubric = peerQuorumDecision({
    reviews: [{ ...good, scores: { ...good.scores, rubricDefensibility: 2 } }, goodTwo],
  });
  assert.equal(weakRubric.publish, false);
  assert.ok(weakRubric.reasons.some((reason) => /defensibility/.test(reason)));

  const critical = peerQuorumDecision({ reviews: [{ ...good, criticalFlags: 2 }, goodTwo] });
  assert.equal(critical.publish, false);
  assert.ok(critical.reasons.some((reason) => /critical/.test(reason)));

  const uncalibrated = peerQuorumDecision({
    reviews: [{ ...good, calibrationScore: 0.6 }, { ...goodTwo, calibrationScore: 0.6 }],
  });
  assert.equal(uncalibrated.countedReviewers, 0);
  assert.equal(uncalibrated.needsThirdReviewer, true);
  assert.equal(uncalibrated.publish, false);

  const split = peerQuorumDecision({
    reviews: [
      { ...good, scores: { rubricDefensibility: 4, boardFidelity: 4, stimulusUtility: 4, fairness: 4 } },
      { ...goodTwo, scores: { rubricDefensibility: 3, boardFidelity: 3, stimulusUtility: 3, fairness: 3 } },
    ],
  });
  assert.equal(split.needsThirdReviewer, true);
});
