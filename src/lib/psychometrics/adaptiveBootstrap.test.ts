import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateTermCriterionGrades,
  answerOptionIndex,
  bootstrapCalibrationParamsForAssessment,
  buildSmartNotificationsForUser,
  dedupeSmartNotifications,
  difficultyForMarks,
  optionTexts,
  type PublishableAssessmentItem,
} from './adaptiveBootstrap';

const baseItem: PublishableAssessmentItem = {
  itemId: 'q1',
  paperId: 'paper-1',
  subjectId: 'subject-1',
  termId: 'term-1',
  topicId: 'topic-1',
  topicTitle: 'Osmosis',
};

test('bootstrap maps difficulty to the MIRT intercept and derives MCQ guessing', () => {
  const rows = bootstrapCalibrationParamsForAssessment([
    { ...baseItem, itemId: 'easy', difficulty: 'easy', optionCount: 4, cognitiveSkill: 'conceptual' },
    { ...baseItem, itemId: 'hard', difficulty: 'hard', optionCount: 5, cognitiveSkill: 'analytical' },
    { ...baseItem, itemId: 'written', difficulty: 'medium', optionCount: 0, cognitiveSkill: 'balanced' },
  ]);

  assert.equal(rows[0].d, 0.85);
  assert.equal(rows[0].c, 0.25);
  assert.deepEqual([rows[0].a1, rows[0].a2], [1.35, 0.45]);
  assert.equal(rows[1].d, -0.95);
  assert.equal(rows[1].c, 0.2);
  assert.deepEqual([rows[1].a1, rows[1].a2], [0.55, 1.35]);
  assert.equal(rows[2].c, 0);
  assert.deepEqual([rows[2].a1, rows[2].a2], [1.05, 1.05]);
  for (const row of rows) {
    assert.equal(row.calibrationSource, 'bootstrap');
    assert.equal(row.quarantined, false);
    assert.equal(row.driftFlag, 'stable');
  }
});

test('bootstrap is deterministic and alternates the skill when none is supplied', () => {
  const items = [{ ...baseItem, itemId: 'a' }, { ...baseItem, itemId: 'b' }];
  const first = bootstrapCalibrationParamsForAssessment(items);
  const second = bootstrapCalibrationParamsForAssessment(items);
  assert.deepEqual(first, second);
  assert.equal(first[0].a1, 1.35);
  assert.equal(first[1].a2, 1.35);
  assert.equal(first[0].topic, 'Osmosis');
});

test('bootstrap falls back to a core curriculum topic and null scope', () => {
  const [row] = bootstrapCalibrationParamsForAssessment([
    { ...baseItem, topicTitle: '   ', subjectId: undefined, termId: undefined },
  ]);
  assert.equal(row.topic, 'Core Curriculum');
  assert.equal(row.subjectId, null);
  assert.equal(row.termId, null);
});

test('term criterion aggregation normalizes max levels and follows recency', () => {
  const summaries = aggregateTermCriterionGrades([
    { criterionCode: 'A', levelAchieved: 4, maxLevel: 8, gradedAtMs: 1 },
    { criterionCode: 'A', levelAchieved: 10, maxLevel: 20, gradedAtMs: 2 },
    { criterionCode: 'A', levelAchieved: 7, maxLevel: 8, gradedAtMs: 3 },
    { criterionCode: 'B', levelAchieved: 2, maxLevel: 8, gradedAtMs: 1 },
  ]);

  const a = summaries.find((entry) => entry.criterionCode === 'A')!;
  assert.equal(a.sampleCount, 3);
  assert.equal(a.latestLevel, 7);
  assert.ok(a.bestFitLevel >= 5);
  assert.equal(a.trend, 'improving');

  const b = summaries.find((entry) => entry.criterionCode === 'B')!;
  assert.equal(b.trend, 'needs_attention');
});

test('term criterion aggregation ignores invalid samples and keeps criterion order', () => {
  const summaries = aggregateTermCriterionGrades([
    { criterionCode: 'D', levelAchieved: 6, maxLevel: 8, gradedAtMs: 1 },
    { criterionCode: 'A', levelAchieved: 5, maxLevel: 0, gradedAtMs: 1 },
    { criterionCode: 'A', levelAchieved: Number.NaN, maxLevel: 8, gradedAtMs: 1 },
    { criterionCode: 'OVERALL', levelAchieved: 5, maxLevel: 8, gradedAtMs: 2 },
  ]);
  assert.deepEqual(summaries.map((entry) => entry.criterionCode), ['D', 'OVERALL']);
});

test('smart notifications target the weakest term topic and dedupe by key', () => {
  const drafts = buildSmartNotificationsForUser({
    userId: 'user-1',
    activeTermId: 'term-1',
    activeTermTitle: 'Term 2 Physics',
    studentWeakTopics: [
      { topicId: 't-strong', topicTitle: 'Forces', masteryPct: 80 },
      { topicId: 't-weak', topicTitle: 'Waves', masteryPct: 31 },
      { topicId: 't-mid', topicTitle: 'Optics', masteryPct: 52 },
    ],
    unreadPortfolioFeedbackCount: 2,
    teacherUnmoderatedScriptsCount: 4,
    teacherQuarantinedItemsCount: 2,
    teacherLowCriterionStudentsCount: 6,
  });

  const adaptive = drafts.find((draft) => draft.category === 'adaptive_nudge' && draft.portalTarget === 'student')!;
  assert.match(adaptive.title, /Waves/);
  assert.match(adaptive.actionHref, /topicId=t-weak/);
  assert.match(adaptive.actionHref, /termId=term-1/);
  assert.equal(drafts.filter((draft) => draft.portalTarget === 'teacher').length, 3);
  assert.equal(new Set(drafts.map((draft) => draft.dedupeKey)).size, drafts.length);

  const deduped = dedupeSmartNotifications([...drafts, ...drafts]);
  assert.equal(deduped.length, drafts.length);
});

test('smart notifications stay quiet when there is nothing actionable', () => {
  const drafts = buildSmartNotificationsForUser({
    userId: 'user-1',
    activeTermId: 'term-1',
    activeTermTitle: 'Term 1',
    studentWeakTopics: [{ topicId: 't1', topicTitle: 'Cells', masteryPct: 90 }],
    unreadPortfolioFeedbackCount: 0,
    teacherUnmoderatedScriptsCount: 0,
    teacherQuarantinedItemsCount: 0,
    teacherLowCriterionStudentsCount: 0,
  });
  assert.deepEqual(drafts, []);
});

test('marks map to difficulty bands', () => {
  assert.equal(difficultyForMarks(1), 'easy');
  assert.equal(difficultyForMarks(3), 'medium');
  assert.equal(difficultyForMarks(6), 'hard');
  assert.equal(difficultyForMarks(12), 'stretch');
});

test('option text normalizes strings, objects and empties', () => {
  assert.deepEqual(
    optionTexts([' A ', { key: 'B', text: 'Bee' }, { label: 'See' }, null, '']),
    ['A', 'Bee', 'See'],
  );
  assert.deepEqual(optionTexts(undefined), []);
});

test('answer keys resolve letters, indices and exact text', () => {
  const options = ['Alpha', 'Beta', 'Gamma'];
  assert.equal(answerOptionIndex('B', options), 1);
  assert.equal(answerOptionIndex('2', options), 2);
  assert.equal(answerOptionIndex('gamma', options), 2);
  assert.equal(answerOptionIndex('unknown', options), 0);
  assert.equal(answerOptionIndex('', options), 0);
});
