import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MODERATION_POLICY,
  FAST_FORMATIVE_AUDIT_POLICY,
  MODERATION_POLICY_PRESETS,
  STANDARD_TERM_EXAM_POLICY,
  SUMMATIVE_HIGH_STAKES_POLICY,
  applyPolicyPreset,
  detectActivePolicyPreset,
  deterministicUnitInterval,
  evaluateModerationTrigger,
  moderationBlocksRelease,
  moderationWithheldUids,
  normalizeModerationPolicy,
  projectForBlindModerator,
  reconcileModeratedMarks,
  simulateModerationLoad,
  validateModerationPolicy,
  type ModerationPolicyConfig,
  type ModerationSubmission,
} from './blindModerationEngine.ts';

function submission(overrides: Partial<ModerationSubmission> = {}): ModerationSubmission {
  return {
    submissionId: 'sub-0001',
    assessmentId: 'assess-1',
    aiConfidence: 0.93,
    certaintyTier: 'HIGH',
    certaintyFlags: [],
    criterionScores: [],
    totalScore: 18,
    maxScore: 30,
    gradeBoundaries: [90],
    ...overrides,
  };
}

test('the three presets carry the documented matrix and DEFAULT aliases Standard', () => {
  assert.equal(SUMMATIVE_HIGH_STAKES_POLICY.minOverallConfidence, 0.88);
  assert.equal(SUMMATIVE_HIGH_STAKES_POLICY.boundaryWindowPct, 3);
  assert.equal(SUMMATIVE_HIGH_STAKES_POLICY.auditSampleRate, 0.25);
  assert.equal(SUMMATIVE_HIGH_STAKES_POLICY.discrepancyTolerancePoints, 1);
  assert.deepEqual(SUMMATIVE_HIGH_STAKES_POLICY.triggerOnFlags, [
    'LOW_OCR_CONFIDENCE',
    'RUBRIC_AMBIGUITY',
    'ALTERNATIVE_METHOD',
    'OUTLIER_LENGTH',
    'HIGH_VARIANCE',
  ]);
  assert.equal(STANDARD_TERM_EXAM_POLICY.minOverallConfidence, 0.78);
  assert.equal(FAST_FORMATIVE_AUDIT_POLICY.minOverallConfidence, 0.65);
  assert.equal(FAST_FORMATIVE_AUDIT_POLICY.boundaryWindowPct, 0);
  assert.equal(DEFAULT_MODERATION_POLICY, STANDARD_TERM_EXAM_POLICY);
  assert.equal(MODERATION_POLICY_PRESETS.SUMMATIVE_HIGH_STAKES.config, SUMMATIVE_HIGH_STAKES_POLICY);
});

test('normalization clamps out-of-range values and drops unknown flags', () => {
  const policy = normalizeModerationPolicy({
    minOverallConfidence: 5,
    boundaryWindowPct: -2,
    auditSampleRate: 9,
    discrepancyTolerancePoints: 1.5,
    triggerOnFlags: ['HIGH_VARIANCE', 'NOT_A_FLAG' as any, 'HIGH_VARIANCE'],
    criterionOverrides: { C1: { alwaysModerate: true, minConfidence: 4 }, '': { alwaysModerate: true, minConfidence: 0.4 } },
  });
  assert.equal(policy.minOverallConfidence, 0.99);
  assert.equal(policy.boundaryWindowPct, 0);
  assert.equal(policy.auditSampleRate, 0.5);
  assert.equal(policy.discrepancyTolerancePoints, 1.5);
  assert.deepEqual(policy.triggerOnFlags, ['HIGH_VARIANCE']);
  assert.deepEqual(policy.criterionOverrides, { C1: { alwaysModerate: true, minConfidence: 1 } });
});

test('policy validation rejects out-of-range API input', () => {
  assert.deepEqual(validateModerationPolicy(SUMMATIVE_HIGH_STAKES_POLICY), []);
  const problems = validateModerationPolicy({
    ...SUMMATIVE_HIGH_STAKES_POLICY,
    minOverallConfidence: 0.1,
    auditSampleRate: 0.9,
    triggerOnFlags: ['BOGUS'],
  });
  assert.equal(problems.length, 3, problems.join('; '));
});

test('preset detection is order-independent and flips to CUSTOM on any deviation', () => {
  const shuffled: ModerationPolicyConfig = {
    ...SUMMATIVE_HIGH_STAKES_POLICY,
    triggerOnFlags: [...SUMMATIVE_HIGH_STAKES_POLICY.triggerOnFlags].reverse(),
  };
  assert.equal(detectActivePolicyPreset(shuffled), 'SUMMATIVE_HIGH_STAKES');
  assert.equal(detectActivePolicyPreset(STANDARD_TERM_EXAM_POLICY), 'STANDARD_TERM_EXAM');
  assert.equal(detectActivePolicyPreset(FAST_FORMATIVE_AUDIT_POLICY), 'FAST_FORMATIVE_AUDIT');
  assert.equal(detectActivePolicyPreset({ ...STANDARD_TERM_EXAM_POLICY, minOverallConfidence: 0.8 }), 'CUSTOM');
  assert.equal(
    detectActivePolicyPreset({
      ...STANDARD_TERM_EXAM_POLICY,
      criterionOverrides: { D: { alwaysModerate: true, minConfidence: 0.8 } },
    }),
    'CUSTOM',
  );
});

test('applying a preset replaces thresholds and can preserve criterion overrides', () => {
  const current = {
    ...STANDARD_TERM_EXAM_POLICY,
    criterionOverrides: { D: { alwaysModerate: true, minConfidence: 0.8 } },
  };
  const replaced = applyPolicyPreset('SUMMATIVE_HIGH_STAKES', current);
  assert.equal(replaced.minOverallConfidence, 0.88);
  assert.deepEqual(replaced.criterionOverrides, {});
  const preserved = applyPolicyPreset('SUMMATIVE_HIGH_STAKES', current, { preserveCriterionOverrides: true });
  assert.deepEqual(preserved.criterionOverrides, { D: { alwaysModerate: true, minConfidence: 0.8 } });
});

test('a mandatory criterion queues a paper even at 0.99 overall confidence', () => {
  const policy = normalizeModerationPolicy({
    ...FAST_FORMATIVE_AUDIT_POLICY,
    auditSampleRate: 0,
    criterionOverrides: { D: { alwaysModerate: true, minConfidence: 0.5 } },
  });
  const result = evaluateModerationTrigger(submission({ aiConfidence: 0.99 }), policy);
  assert.equal(result.shouldQueue, true);
  assert.deepEqual(result.reasons, ['MANDATORY_CRITERION']);
  assert.deepEqual(result.matchedCriteriaIds, ['D']);
});

test('a single low-confidence criterion triggers through its override', () => {
  const policy = normalizeModerationPolicy({
    ...FAST_FORMATIVE_AUDIT_POLICY,
    auditSampleRate: 0,
    criterionOverrides: { C2: { alwaysModerate: false, minConfidence: 0.9 } },
  });
  const result = evaluateModerationTrigger(
    submission({
      aiConfidence: 0.99,
      criterionScores: [
        { criterionId: 'C2', confidence: 0.4, awardedMarks: 3, maxMarks: 8 },
        { criterionId: 'C1', confidence: 0.95 },
      ],
    }),
    policy,
  );
  assert.equal(result.shouldQueue, true);
  assert.deepEqual(result.reasons, ['LOW_CRITERION_CONFIDENCE']);
  assert.deepEqual(result.matchedCriteriaIds, ['C2']);
});

test('overall confidence, certainty flags, boundary proximity and audit sampling each trigger', () => {
  const policy = normalizeModerationPolicy({
    ...FAST_FORMATIVE_AUDIT_POLICY,
    auditSampleRate: 0,
    triggerOnFlags: ['ALTERNATIVE_METHOD'],
    boundaryWindowPct: 2,
  });
  assert.deepEqual(
    evaluateModerationTrigger(submission({ aiConfidence: 0.5, gradeBoundaries: [90] }), policy).reasons,
    ['LOW_OVERALL_CONFIDENCE'],
  );
  assert.deepEqual(
    evaluateModerationTrigger(submission({ certaintyFlags: ['ALTERNATIVE_METHOD', 'HIGH_VARIANCE'] }), policy).reasons,
    ['FLAG_MATCH'],
  );
  assert.deepEqual(
    evaluateModerationTrigger(submission({ totalScore: 18, maxScore: 30, gradeBoundaries: [60] }), policy).reasons,
    ['BOUNDARY'],
  );
  assert.deepEqual(
    evaluateModerationTrigger(submission({ totalScore: 10, maxScore: 30, gradeBoundaries: [60] }), policy).reasons,
    [],
  );

  const sampled = evaluateModerationTrigger(submission({ submissionId: 'sub-0002' }), { ...policy, auditSampleRate: 0.5 });
  assert.deepEqual(sampled.reasons, ['RANDOM_SAMPLE']);
  const never = evaluateModerationTrigger(submission({ submissionId: 'sub-0002' }), { ...policy, auditSampleRate: 0 });
  assert.deepEqual(never.reasons, []);
});

test('deterministic sampling is stable and uniformly bucketed', () => {
  assert.equal(deterministicUnitInterval('sub-0001'), deterministicUnitInterval('sub-0001'));
  assert.notEqual(deterministicUnitInterval('sub-0001'), deterministicUnitInterval('sub-0002'));
  const values = Array.from({ length: 500 }, (_, index) => deterministicUnitInterval(`sub-${index}`));
  assert.ok(values.every((value) => value >= 0 && value < 1));
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  assert.ok(mean > 0.4 && mean < 0.6, `expected a uniform mean, got ${mean}`);
});

test('simulated moderation load is monotonic from fast to summative presets', () => {
  const cohort = Array.from({ length: 80 }, (_, index) =>
    submission({
      submissionId: `sub-${index}`,
      aiConfidence: 0.6 + (index % 38) / 100,
      certaintyFlags: index % 3 === 0 ? ['HIGH_VARIANCE'] : index % 5 === 0 ? ['ALTERNATIVE_METHOD'] : [],
      totalScore: 10 + (index % 20),
      maxScore: 30,
    }),
  );
  const fast = simulateModerationLoad(cohort, FAST_FORMATIVE_AUDIT_POLICY);
  const standard = simulateModerationLoad(cohort, STANDARD_TERM_EXAM_POLICY);
  const summative = simulateModerationLoad(cohort, SUMMATIVE_HIGH_STAKES_POLICY);
  assert.ok(fast.queuedCount <= standard.queuedCount, `${fast.queuedCount} <= ${standard.queuedCount}`);
  assert.ok(standard.queuedCount <= summative.queuedCount, `${standard.queuedCount} <= ${summative.queuedCount}`);
  assert.equal(fast.totalPapers, 80);
  assert.ok(fast.queuedPct >= 0 && fast.queuedPct <= 100);
  const breakdownTotal = Object.values(summative.breakdownByTrigger).reduce((sum, count) => sum + count, 0);
  assert.ok(breakdownTotal >= summative.queuedCount);
});

test('a second marker never receives first-mark data or student identity before locking', () => {
  const dto = projectForBlindModerator({
    submission: {
      submissionId: 'sub-1',
      assessmentId: 'assess-1',
      responses: [{ questionId: 'q1', answer: 'osmosis' }],
    },
    rosterMember: { uid: 'student-9', displayName: 'Student Nine', email: 'student@example.com' },
    candidatePseudonym: 'Candidate #0042',
    certaintyTier: 'MEDIUM',
    certaintyFlags: ['RUBRIC_AMBIGUITY'],
    triggerReasons: ['FLAG_MATCH'],
    rubric: [{ id: 'A', maxMarks: 2 }],
    firstMark: { score: 7, markerId: 'teacher-1', notes: 'generous', rubric: { A: 2 }, lockedAt: 1000 },
    secondMark: null,
    viewerRole: 'SECOND_MARKER',
    viewerUserId: 'teacher-2',
  });
  assert.deepEqual(Object.keys(dto).sort(), [
    'assessmentId',
    'candidatePseudonym',
    'certaintyFlags',
    'certaintyTier',
    'responses',
    'rubric',
    'submissionId',
    'triggerReasons',
  ]);
  const serialized = JSON.stringify(dto);
  for (const forbidden of ['firstScore', 'firstMark', 'firstMarker', 'studentName', 'studentEmail', 'Student Nine', 'student@example.com', '"score"']) {
    assert.equal(serialized.includes(forbidden), false, `leaked ${forbidden}: ${serialized}`);
  }
});

test('projection unlocks both marks only after the second marker locks', () => {
  const base = {
    submission: { submissionId: 'sub-1', assessmentId: 'assess-1', responses: [] },
    rosterMember: { uid: 'student-9', displayName: 'Student Nine', email: 'student@example.com' },
    candidatePseudonym: 'Candidate #0042',
    rubric: [{ id: 'A', maxMarks: 2 }],
    firstMark: { score: 7, markerId: 'teacher-1', notes: 'generous', rubric: { A: 2 }, lockedAt: 1000 },
    secondMark: { score: 8, markerId: 'teacher-2', rubric: { A: 2 }, lockedAt: 2000 },
    viewerRole: 'SECOND_MARKER' as const,
  };
  const locked = projectForBlindModerator(base);
  assert.equal((locked.firstMark as any).score, 7);
  assert.equal((locked.secondMark as any).score, 8);
  assert.equal(locked.comparisonUnlocked, true);
  assert.equal(locked.discrepancy, 1);
  assert.equal('studentName' in locked, false);

  const firstMarker = projectForBlindModerator({
    ...base,
    secondMark: { ...base.secondMark, lockedAt: null },
    viewerRole: 'FIRST_MARKER',
  });
  assert.equal('secondMark' in firstMarker, false);
  assert.equal('secondMarkerId' in firstMarker, false);

  const owner = projectForBlindModerator({ ...base, viewerRole: 'CLASS_OWNER' });
  assert.equal(owner.studentName, 'Student Nine');
  assert.equal(owner.studentEmail, 'student@example.com');
});

test('reconciliation queues, matches, escalates and resolves', () => {
  const queued = reconcileModeratedMarks({
    firstMark: { score: 7, markerId: 't1', lockedAt: 1000 },
    secondMark: { score: 0, markerId: '', lockedAt: null },
  });
  assert.equal(queued.state, 'IN_PROGRESS');
  assert.equal(queued.discrepancy, null);

  const matched = reconcileModeratedMarks({
    firstMark: { score: 7, markerId: 't1', lockedAt: 1000 },
    secondMark: { score: 8, markerId: 't2', lockedAt: 2000 },
    policy: { ...STANDARD_TERM_EXAM_POLICY, discrepancyTolerancePoints: 2 },
  });
  assert.equal(matched.state, 'MATCHED');
  assert.equal(matched.agreedScore, 7.5);
  assert.equal(matched.finalScore, 7.5);
  assert.equal(matched.requiresEscalation, false);

  const escalated = reconcileModeratedMarks({
    firstMark: { score: 4, markerId: 't1', lockedAt: 1000 },
    secondMark: { score: 9, markerId: 't2', lockedAt: 2000 },
    policy: { ...STANDARD_TERM_EXAM_POLICY, discrepancyTolerancePoints: 2 },
  });
  assert.equal(escalated.state, 'ESCALATED');
  assert.equal(escalated.requiresEscalation, true);
  assert.equal(escalated.finalScore, null);

  const resolved = reconcileModeratedMarks({
    firstMark: { score: 4, markerId: 't1', lockedAt: 1000 },
    secondMark: { score: 9, markerId: 't2', lockedAt: 2000 },
    policy: { ...STANDARD_TERM_EXAM_POLICY, discrepancyTolerancePoints: 2 },
    adjudication: { resolvedById: 'lead-1', finalScore: 6.5, note: 'Second marker counted a valid alternative method.', resolvedAt: 3000 },
  });
  assert.equal(resolved.state, 'RESOLVED');
  assert.equal(resolved.finalScore, 6.5);
  assert.equal(resolved.requiresEscalation, false);

  const self = reconcileModeratedMarks({
    firstMark: { score: 4, markerId: 't1', lockedAt: 1000 },
    secondMark: { score: 4, markerId: 't1', lockedAt: 2000 },
  });
  assert.equal(self.selfModeration, true);
  assert.equal(self.state, 'ESCALATED');
});

test('unresolved moderation states block release and map to withheld uids', () => {
  assert.equal(moderationBlocksRelease('QUEUED'), true);
  assert.equal(moderationBlocksRelease('IN_PROGRESS'), true);
  assert.equal(moderationBlocksRelease('ESCALATED'), true);
  assert.equal(moderationBlocksRelease('MATCHED'), false);
  assert.equal(moderationBlocksRelease('RESOLVED'), false);
  assert.equal(moderationBlocksRelease('NONE'), false);
  assert.deepEqual(
    moderationWithheldUids([
      { submissionId: 'a', studentUid: 's1', state: 'ESCALATED' },
      { submissionId: 'b', studentUid: 's2', state: 'MATCHED' },
      { submissionId: 's3', state: 'QUEUED' },
    ]),
    ['s1', 's3'],
  );
});
