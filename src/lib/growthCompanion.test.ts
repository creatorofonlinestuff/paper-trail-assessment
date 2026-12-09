import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PHILOSOPHY_PRESETS,
  buildQuietStudentSupport,
  buildReturnFlowModel,
  checkFeedbackSpecificity,
  comparePredictionWithRatio,
  deriveStudentTrailSnapshot,
  ratioToHumaneSkillLevel,
} from './growthCompanion';

test('PHILOSOPHY_PRESETS defaults to feedback-first with class comparison off', () => {
  const bal = PHILOSOPHY_PRESETS.balanced.config;
  assert.equal(bal.gradeRevealMode, 'after_feedback');
  assert.equal(bal.showClassComparison, false);
  assert.equal(bal.silentHelpOffers, true);
  assert.equal(PHILOSOPHY_PRESETS.traditional.config.gradeRevealMode, 'immediate');
  assert.equal(PHILOSOPHY_PRESETS.growth_focused.config.maxRevisions, 3);
});

test('deriveStudentTrailSnapshot produces self-referenced skills & humane levels without labels or rankings', () => {
  const snapshot = deriveStudentTrailSnapshot({
    attempts: [
      {
        id: 'att-1',
        status: 'submitted',
        submitted_at: '2026-12-08T10:00:00Z',
        total_score: 16,
        total_marks: 20,
        assessment: { title: 'Unit 3 Essay', subject: 'History', results_published: true },
      },
      {
        id: 'att-2',
        status: 'submitted',
        submitted_at: '2026-12-07T10:00:00Z',
        total_score: 12,
        total_marks: 20,
        assessment: { title: 'Source Check', subject: 'History', results_published: true },
      },
    ],
    noticedNotes: [{ title: 'Unit 3 Essay', note: 'Clear thesis on paragraph 2.', createdAt: '2026-12-08T12:00:00Z' }],
  });

  assert.equal(snapshot.skills[0].name, 'History');
  assert.equal(snapshot.skills[0].level, 'Confident');
  assert.equal(snapshot.skills[0].trend, 'up');
  assert.equal(snapshot.freshFeedback?.noticedNote, 'Clear thesis on paragraph 2.');
  assert.ok(snapshot.stretchChoices.length >= 2);
  assert.equal(ratioToHumaneSkillLevel(0.3, 1), 'Getting started');
  assert.equal(ratioToHumaneSkillLevel(0.92, 2), 'Can teach it');
});

test('buildReturnFlowModel separates observations, single next step, standard-met signal, and non-judgmental calibration', () => {
  const model = buildReturnFlowModel({
    total: 15,
    max: 20,
    items: [
      { label: '1', marks: 10, marks_awarded: 9, feedback: 'Evidence cites primary source accurately.' },
      { label: '2', marks: 10, marks_awarded: 6, feedback: 'Link cause back to trade policy.' },
    ],
    criterionTotals: {
      'Criterion A: Evidence': { awarded: 9, max: 10 },
      'Criterion B: Structure': { awarded: 6, max: 10 },
    },
  });

  assert.equal(model.metStandardOverall, true);
  assert.ok(model.stopHereNote?.includes('met the standard'));
  assert.equal(model.highestLeverageCriterion?.name, 'Criterion B: Structure');
  assert.equal(model.highestLeverageCriterion?.statusText, 'Close to standard');
  assert.ok(model.whatThisGradeMeans.includes('does not measure effort'));

  const cal = comparePredictionWithRatio('still_building', 0.8);
  assert.ok(cal.includes('Stronger than your estimate'));
});

test('checkFeedbackSpecificity flags generic praise/criticism and buildQuietStudentSupport creates 3 steps', () => {
  assert.equal(checkFeedbackSpecificity('Good job!').isVague, true);
  assert.equal(checkFeedbackSpecificity('Your second example proved the slope shift cleanly.').isVague, false);

  const support = buildQuietStudentSupport('Explain why osmosis slows down at equilibrium.');
  assert.equal(support.threeTinySteps.length, 3);
  assert.ok(support.workedStarter.length > 10);
});
