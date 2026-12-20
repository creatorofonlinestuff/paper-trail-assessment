import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APPEAL_DECISION_PREFIX,
  applyModerationDecision,
  bandForMarks,
  bandThresholdSummary,
  composeAppealLetter,
  createAppealRequest,
  detectToneFlags,
  encodeAppealDecisionMessage,
  encodeAppealMessage,
  normalizeBands,
  parseAppealMessages,
  polishStudentStatement,
  sealAppealDecision,
  sortAppealQueue,
  summarizeAppealQueue,
  summarizeCriterionGap,
  validateAppealDraft,
  type RubricAppealDraft,
  type RubricCriterionSnapshot,
} from './rubricAppeal.ts';

const criterion: RubricCriterionSnapshot = {
  criterionId: 'crit_analysis',
  name: 'Analysis & Evidence',
  awarded: 3,
  maxMarks: 8,
  bands: [
    { label: 'Band 1', minMarks: 0, maxMarks: 2, descriptor: 'Limited analysis; assertions only.' },
    { label: 'Band 2', minMarks: 2, maxMarks: 4, descriptor: 'Some analysis with partial evidence.' },
    { label: 'Band 3', minMarks: 4, maxMarks: 6, descriptor: 'Clear analysis, relevant evidence.' },
    { label: 'Band 4', minMarks: 6, maxMarks: 8, descriptor: 'Sustained, precise analysis with warranted judgment.' },
  ],
};

const draft: RubricAppealDraft = {
  attemptId: 'attempt_1',
  assessmentId: 'assessment_1',
  assessmentTitle: 'Biology Paper 2',
  questionId: 'q4',
  questionLabel: '4(b)',
  questionPrompt: 'Evaluate the effect of osmosis on the cell.',
  criterionId: 'crit_analysis',
  criterionName: 'Analysis & Evidence',
  awarded: 3,
  maxMarks: 8,
  claimedBandLabel: 'Band 3',
  claimedBandMinMarks: 4,
  evidence: [{ kind: 'quote', quote: 'The water potential gradient drives net movement into the cell.' }],
  studentStatement: 'I explained the gradient and linked it to net movement, which I believe matches the Band 3 descriptor for relevant evidence.',
  studentId: 'student_1',
  studentName: 'Avery Chen',
};

test('bands stay a gapless partition and boundary marks belong to the lower band', () => {
  const bands = normalizeBands(
    [
      { label: 'Top', minMarks: 6, maxMarks: 8 },
      { label: 'Low', minMarks: 0, maxMarks: 3 },
      { label: 'Mid', minMarks: 3, maxMarks: 6 },
    ],
    8,
  );
  assert.deepEqual(bands.map((band) => band.label), ['Low', 'Mid', 'Top']);
  assert.equal(bands[0].minMarks, 0);
  assert.equal(bands[2].maxMarks, 8);
  assert.equal(bandForMarks(3, bands)?.label, 'Low');
  assert.equal(bandForMarks(3.5, bands)?.label, 'Mid');
  assert.equal(bandForMarks(8, bands)?.label, 'Top');
  assert.equal(bandThresholdSummary(bands, 8)[2], 'Top: 6–8/8 marks (75–100%)');
});

test('criterion gap summary points to the next band without inflating marks', () => {
  const gap = summarizeCriterionGap(criterion);
  assert.equal(gap.percent, 38);
  assert.equal(gap.awardedBand?.label, 'Band 2');
  assert.equal(gap.nextBand?.label, 'Band 3');
  assert.equal(gap.marksToNextBand, 1);
  assert.match(gap.gapNote, /1 more mark/);
});

test('draft validation requires evidence, a real band and a calm statement', () => {
  const noEvidence = validateAppealDraft({ ...draft, evidence: [] }, criterion);
  assert.equal(noEvidence.ok, false);
  assert.ok(noEvidence.errors.some((error) => /evidence/i.test(error)));

  const short = validateAppealDraft({ ...draft, studentStatement: 'Give me marks' }, criterion);
  assert.equal(short.ok, false);
  assert.ok(short.errors.some((error) => /40 characters/.test(error)));

  const invalidBand = validateAppealDraft({ ...draft, claimedBandLabel: 'Band 9' }, criterion);
  assert.equal(invalidBand.ok, false);
  assert.ok(invalidBand.errors.some((error) => /band that exists/.test(error)));

  const inside = validateAppealDraft({ ...draft, claimedBandLabel: 'Band 2' }, criterion);
  assert.equal(inside.ok, true);
  assert.ok(inside.warnings.some((warning) => /already inside/.test(warning)));
});

test('tone flags are detected and the polisher keeps evidence while removing blame', () => {
  const harsh = 'YOU GAVE ME an unfair mark!! I demand this fixed immediately.';
  const flags = detectToneFlags(harsh).map((flag) => flag.id);
  assert.ok(flags.includes('demand'));
  assert.ok(flags.includes('blame'));
  assert.ok(flags.includes('caps'));
  const polished = polishStudentStatement(harsh);
  assert.doesNotMatch(polished, /unfair|demand|!!/i);
  assert.match(polished, /I was awarded/);
});

test('the composed letter is polite, structured and quotes the evidence', () => {
  const letter = composeAppealLetter(draft, criterion, { teacherName: 'Ms. Rao' });
  assert.match(letter, /Rubric Re-Evaluation Request/);
  assert.match(letter, /Current marks: 3\/8 \(Band 2\)/);
  assert.match(letter, /Requested band: Band 3/);
  assert.match(letter, /The water potential gradient drives net movement/);
  assert.match(letter, /Could this criterion be re-read against Band 3/);
  assert.match(letter, /asking for a re-read, not a guaranteed change/);
  assert.doesNotMatch(letter, /unfair/i);
});

test('teacher decisions update the appeal; admin denial is final for teachers', () => {
  const created = createAppealRequest(draft, { criterion, nowMs: 1_000 });
  assert.equal(created.ok, true);
  const request = created.request!;

  const teacherAccept = applyModerationDecision(
    request,
    { outcome: 'accepted', explanation: 'The evidence supports Band 3.', decidedBy: 'Ms. Rao', decidedByRole: 'teacher' },
    { name: 'Ms. Rao', role: 'teacher' },
    2_000,
  );
  assert.equal(teacherAccept.ok, true);
  assert.equal(teacherAccept.request?.status, 'accepted');
  assert.equal(teacherAccept.request?.decision?.adjustedMarks, 4);
  assert.equal(teacherAccept.request?.decision?.adminFinal, false);

  const adminDecline = applyModerationDecision(
    request,
    { outcome: 'declined', explanation: 'Re-read: the evidence was already credited.', decidedBy: 'Admin One', decidedByRole: 'admin' },
    { name: 'Admin One', role: 'admin' },
    3_000,
  );
  assert.equal(adminDecline.ok, true);
  assert.equal(adminDecline.request?.decision?.adminFinal, true);

  const teacherOverride = applyModerationDecision(
    adminDecline.request!,
    { outcome: 'accepted', explanation: 'I disagree.', decidedBy: 'Ms. Rao', decidedByRole: 'teacher' },
    { name: 'Ms. Rao', role: 'teacher' },
    4_000,
  );
  assert.equal(teacherOverride.ok, false);
  assert.match(String(teacherOverride.error), /cannot supersede/i);

  const adminOverride = applyModerationDecision(
    adminDecline.request!,
    { outcome: 'explained', explanation: 'Clarified the descriptor for the student.', decidedBy: 'Admin Two', decidedByRole: 'admin' },
    { name: 'Admin Two', role: 'admin' },
    5_000,
  );
  assert.equal(adminOverride.ok, true);
});

test('moderation rejects mark changes on non-mark-changing outcomes', () => {
  const request = createAppealRequest(draft, { criterion, nowMs: 1_000 }).request!;
  const invalid = applyModerationDecision(
    request,
    { outcome: 'explained', explanation: 'Descriptor clarified.', adjustedMarks: 6, decidedBy: 'T', decidedByRole: 'teacher' },
    { name: 'T', role: 'teacher' },
  );
  assert.equal(invalid.ok, false);
  const noExplanation = applyModerationDecision(
    request,
    { outcome: 'uphold', explanation: '  ', decidedBy: 'T', decidedByRole: 'teacher' },
    { name: 'T', role: 'teacher' },
  );
  assert.equal(noExplanation.ok, false);
});

test('appeals round-trip through exam messages with decisions merged in', () => {
  const request = createAppealRequest(draft, { criterion, nowMs: 1_000 }).request!;
  const decided = applyModerationDecision(
    request,
    { outcome: 'adjusted', adjustedMarks: 5, explanation: 'Band 3 evidence accepted.', decidedBy: 'Ms. Rao', decidedByRole: 'teacher' },
    { name: 'Ms. Rao', role: 'teacher' },
    9_000,
  ).request!;

  const messages = [
    { content: encodeAppealMessage(request) },
    { content: 'ordinary chat message' },
    { content: encodeAppealDecisionMessage(decided) },
    { content: `${APPEAL_DECISION_PREFIX}{not json` },
  ];
  const parsed = parseAppealMessages(messages);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, request.id);
  assert.equal(parsed[0].status, 'adjusted');
  assert.equal(parsed[0].decision?.adjustedMarks, 5);
  assert.equal(parsed[0].history.length >= 2, true);
});

test('a sealed decision is a SHA-256 chain hash usable by the Merkle ledger', async () => {
  const request = createAppealRequest(draft, { criterion, nowMs: 1_000 }).request!;
  const decided = applyModerationDecision(
    request,
    { outcome: 'accepted', explanation: 'Band 3 is supported.', decidedBy: 'Ms. Rao', decidedByRole: 'teacher' },
    { name: 'Ms. Rao', role: 'teacher' },
    2_000,
  ).request!;
  const sealed = await sealAppealDecision(decided);
  assert.ok(sealed);
  assert.match(String(sealed?.request.ledgerHash), /^[0-9a-f]{64}$/);
  assert.equal(sealed?.request.decision?.merkleHash, sealed?.request.ledgerHash);
  assert.equal(sealed?.ledgerEntry.action, 'rubric_appeal_accepted');
  assert.match(String(sealed?.merkleRoot), /^[0-9a-f]{64}$/);
});

test('queue summary and sorting prioritise old, well-evidenced appeals', () => {
  const now = 100_000_000;
  const old = createAppealRequest({ ...draft, claimedBandLabel: 'Band 4', claimedBandMinMarks: 6 }, { criterion, nowMs: now - 72 * 3_600_000, id: 'old' }).request!;
  const fresh = createAppealRequest(draft, { criterion, nowMs: now - 1_000, id: 'fresh' }).request!;
  const decided = { ...fresh, id: 'decided', status: 'accepted' as const };
  const summary = summarizeAppealQueue([old, fresh, decided]);
  assert.equal(summary.total, 3);
  assert.equal(summary.pending, 2);
  assert.equal(summary.decided, 1);
  assert.equal(summary.acceptedRate, 100);
  assert.equal(sortAppealQueue([fresh, old], now)[0].id, 'old');
});
