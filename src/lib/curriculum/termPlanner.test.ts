import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTermProgressReport,
  normalizeTermPlan,
  topicBelongsToTerm,
  validateTermPlan,
  type TermPlanInput,
} from './termPlanner';

const plan: TermPlanInput = {
  subjectId: 'subject-1',
  termNumber: 1,
  termTitle: 'Term 1 · Foundations',
  startDate: '2026-09-01',
  endDate: '2026-12-15',
  topics: [
    {
      title: '  Cell   transport ',
      sequenceOrder: 2,
      relatedConcepts: ['Movement', 'movement', '  ', 'Membranes'],
      atlSkills: ['Research'],
      learningObjectives: ['Explain osmosis'],
      statementOfInquiry: 'How do cells move material?',
    },
    { title: 'Cell structure', sequenceOrder: 1, keyConcept: 'Systems' },
  ],
};

test('normalizes a term plan and renumbers topics by sequence', () => {
  const normalized = normalizeTermPlan(plan);
  assert.equal(normalized.termTitle, 'Term 1 · Foundations');
  assert.equal(normalized.startDate, '2026-09-01');
  assert.deepEqual(normalized.topics.map((topic) => topic.title), ['Cell structure', 'Cell transport']);
  assert.deepEqual(normalized.topics.map((topic) => topic.sequenceOrder), [1, 2]);
  assert.deepEqual(normalized.topics[1].relatedConcepts, ['Movement', 'Membranes']);
});

test('validation rejects empty topics, duplicate titles, bad dates and out-of-range terms', () => {
  const invalid = validateTermPlan({
    ...plan,
    termNumber: 13,
    startDate: '2026-12-31',
    endDate: '2026-01-01',
    topics: [{ title: 'Cells' }, { title: ' cells ' }],
  });
  assert.equal(invalid.ok, false);
  assert.ok(invalid.issues.some((issue) => /termNumber/.test(issue)));
  assert.ok(invalid.issues.some((issue) => /endDate cannot be before/.test(issue)));
  assert.ok(invalid.issues.some((issue) => /duplicated/.test(issue)));

  assert.equal(validateTermPlan(plan).ok, true);
  assert.equal(validateTermPlan({ ...plan, topics: [] }).ok, false);
});

test('normalization clamps hostile input without throwing', () => {
  const normalized = normalizeTermPlan({
    ...plan,
    termNumber: -4,
    termTitle: '   ',
    startDate: 'not-a-date',
    topics: [{ title: '' }, { title: 'Valid', relatedConcepts: 'not-an-array' as any }],
  });
  assert.equal(normalized.termNumber, 1);
  assert.equal(normalized.termTitle, 'Untitled Term');
  assert.equal(normalized.startDate, null);
  assert.equal(normalized.topics.length, 2);
  assert.deepEqual(normalized.topics[1].relatedConcepts, []);
});

test('a topic is only in scope inside its owning subject and term', () => {
  const topic = { subjectId: 's1', termId: 't1' };
  assert.equal(topicBelongsToTerm(topic, { subjectId: 's1', termId: 't1' }), true);
  assert.equal(topicBelongsToTerm(topic, { subjectId: 's1', termId: 't2' }), false);
  assert.equal(topicBelongsToTerm(topic, { subjectId: 's2', termId: 't1' }), false);
});

test('term progress report aggregates criteria into an overall best fit', () => {
  const report = buildTermProgressReport({
    studentName: 'Avery Chen',
    subjectTitle: 'Physics',
    termTitle: 'Term 2',
    generatedAtMs: 42,
    entries: [
      { criterionCode: 'A', levelAchieved: 5, maxLevel: 8, gradedAtMs: 1 },
      { criterionCode: 'A', levelAchieved: 7, maxLevel: 8, gradedAtMs: 2 },
      { criterionCode: 'B', levelAchieved: 3, maxLevel: 8, gradedAtMs: 3 },
      { criterionCode: 'C', levelAchieved: 8, maxLevel: 8, gradedAtMs: 4 },
    ],
  });

  assert.equal(report.studentName, 'Avery Chen');
  assert.equal(report.generatedAtMs, 42);
  assert.equal(report.criteria.length, 3);
  assert.deepEqual(report.needsAttention, ['B']);
  assert.ok(report.overallBestFit > 0 && report.overallBestFit <= 8);
});

test('an empty term report has no criteria and a zero overall', () => {
  const report = buildTermProgressReport({
    studentName: '',
    subjectTitle: '',
    termTitle: '',
    entries: [],
  });
  assert.deepEqual(report.criteria, []);
  assert.equal(report.overallBestFit, 0);
  assert.equal(report.studentName, 'Student');
});
