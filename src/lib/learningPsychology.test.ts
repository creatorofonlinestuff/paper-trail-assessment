import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSkillEvidenceProfile,
  discoverConceptConnection,
  evaluateConfidenceCalibration,
  synthesizeClassPatterns,
} from './learningPsychology.ts';

test('evaluateConfidenceCalibration flags overconfidence without shaming and rewards honest uncertainty', () => {
  const over = evaluateConfidenceCalibration('very_confident', 0.3);
  assert.equal(over.zone, 'overconfidence_risk');
  assert.match(over.message, /not a failure/i);

  const honestGap = evaluateConfidenceCalibration('guessing', 0.2);
  assert.equal(honestGap.zone, 'useful_gap');
  assert.match(honestGap.message, /metacognitive/i);

  const under = evaluateConfidenceCalibration('unsure', 0.9);
  assert.equal(under.zone, 'underconfident_or_luck');
});

test('computeSkillEvidenceProfile detects wildcard context-split evidence as uncertain instead of reductive label', () => {
  const profile = computeSkillEvidenceProfile('Data interpretation', [
    { context: 'table interpretation', ratio: 0.9 },
    { context: 'graph interpretation', ratio: 0.35 },
  ]);
  assert.equal(profile.status, 'uncertain');
  assert.equal(profile.isWildcardPattern, true);
  assert.match(profile.reason, /table interpretation/i);
  assert.match(profile.reason, /graph interpretation/i);
});

test('computeSkillEvidenceProfile recognizes temporary dip without erasing prior mastery', () => {
  const profile = computeSkillEvidenceProfile('Osmosis explanations', [
    { context: 'short answer', ratio: 0.85 },
    { context: 'extended explanation', ratio: 0.8 },
    { context: 'timed mock', ratio: 0.35 },
  ]);
  assert.equal(profile.status, 'temporary_dip');
  assert.match(profile.reason, /off day/i);
});

test('synthesizeClassPatterns distinguishes question ambiguity from shared misconception and thin evidence', () => {
  const thin = synthesizeClassPatterns({ assessmentCount: 1, submissionRatios: [0.8] });
  assert.equal(thin.kind, 'insufficient_evidence');

  const ambig = synthesizeClassPatterns({
    assessmentCount: 2,
    submissionRatios: [0.5, 0.4, 0.45],
    questionPassRates: [{ label: 'Q7', topic: 'Water potential graph', avgRatio: 0.18, sampleSize: 12 }],
  });
  assert.equal(ambig.kind, 'assessment_design');
  assert.match(ambig.headline, /Q7/);

  const conn = discoverConceptConnection(['Water potential', 'Cell transport']);
  assert.ok(conn);
  assert.equal(conn?.topicA, 'Water potential');
});
