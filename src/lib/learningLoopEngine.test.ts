import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCriterionBreakdownBands,
  buildQuestionTagMap,
  computeLowestMasteryAlerts,
  hydrateQuestionTagMeta,
  removeMistakeBankEntry,
  toggleMistakePracticed,
  upsertMistakeBankEntry,
} from './learningLoopEngine';

test('buildCriterionBreakdownBands classifies exemplary, developing, emerging, and pending marks accurately', () => {
  const bands = buildCriterionBreakdownBands([
    { name: 'Evidence Analysis', max_marks: 4, marks_awarded: 4 },
    { name: 'Structure & Cohesion', max_marks: 4, marks_awarded: 2 },
    { name: 'Terminology', max_marks: 4, marks_awarded: 1 },
    { name: 'Synthesis', max_marks: 4, marks_awarded: null },
  ]);

  assert.equal(bands.length, 4);
  assert.equal(bands[0].bandLabel, 'Exemplary');
  assert.equal(bands[0].percent, 100);
  assert.equal(bands[1].bandLabel, 'Developing');
  assert.equal(bands[1].percent, 50);
  assert.equal(bands[2].bandLabel, 'Emerging');
  assert.equal(bands[2].bandTone, 'revisit');
  assert.equal(bands[3].bandLabel, 'Pending');
  assert.equal(bands[3].percent, null);
});

test('buildQuestionTagMap & hydrateQuestionTagMeta round-trip standard codes and estimated minutes', () => {
  const questions = [
    { id: 'q-1', label: '1.1', standard_code: 'TEKS §110.36(b)(5)(C)', estimated_minutes: 6 },
    { id: 'q-2', label: '1.2' },
  ];
  const map = buildQuestionTagMap(questions);
  assert.deepEqual(map['q-1'], {
    standard_code: 'TEKS §110.36(b)(5)(C)',
    estimated_minutes: 6,
  });
  assert.equal(map['q-2'], undefined);

  const hydrated = hydrateQuestionTagMeta({ id: 'q-1', label: '1.1' }, 0, map);
  assert.equal(hydrated.standard_code, 'TEKS §110.36(b)(5)(C)');
  assert.equal(hydrated.estimated_minutes, '6');
});

test('computeLowestMasteryAlerts flags graded questions strictly under threshold sorted ascending', () => {
  const alerts = computeLowestMasteryAlerts([
    { question_id: 'a', assessment_title: 'Paper 1', label: '1', prompt: 'P1', average_percent: 82, graded_count: 10, max_marks: 4 },
    { question_id: 'b', assessment_title: 'Paper 1', label: '2', prompt: 'P2', average_percent: 28, graded_count: 8, max_marks: 6 },
    { question_id: 'c', assessment_title: 'Paper 1', label: '3', prompt: 'P3', average_percent: 44, graded_count: 8, max_marks: 5 },
    { question_id: 'd', assessment_title: 'Paper 1', label: '4', prompt: 'P4', average_percent: 0, graded_count: 0, max_marks: 4 },
  ]);

  assert.equal(alerts.length, 2);
  assert.equal(alerts[0].question_id, 'b');
  assert.equal(alerts[1].question_id, 'c');
});

test('mistake bank upsert, practice toggle, and removal work deterministically', () => {
  const list1 = upsertMistakeBankEntry([], {
    id: 'm1',
    subject: 'Biology',
    assessmentTitle: 'Cell Transport',
    label: '2.1',
    topicOrStandard: 'TEKS B.4(B)',
    promptPreview: 'Explain active transport against concentration gradient.',
    lostMarksNote: '2/4 marks',
  });
  assert.equal(list1.length, 1);
  assert.equal(list1[0].practiced, false);

  const list2 = toggleMistakePracticed(list1, 'm1');
  assert.equal(list2[0].practiced, true);

  const list3 = removeMistakeBankEntry(list2, 'm1');
  assert.equal(list3.length, 0);
});
