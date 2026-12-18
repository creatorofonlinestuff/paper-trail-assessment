import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOfflineAutonomousPaper,
  buildOfflineChatReply,
  buildOfflineLearningTaskResult,
} from './offlineAiEngine.ts';

test('buildOfflineAutonomousPaper honors exact 72-mark Listening/Reading/Compare-Contrast/Writing structure', () => {
  const res = buildOfflineAutonomousPaper({
    brief:
      '72 marker exam, listening 24 marks reading 24 marks writing 24 marks. format is Task 1 listening task 2 listening task 3 reading task 4 reading task 5 listening reading compare contrast(8 marks 4 marks listen 4 marks read), then 24 marker writing . format is same as mock exam but myp 4 rigoor',
    subjectName: 'French Language Acquisition',
    programme: 'IB MYP 4',
    targetTotalMarks: 72,
    durationMinutes: 90,
  });

  const sum = res.questions.reduce((acc, q) => acc + q.marks, 0);
  assert.equal(sum, 72);
  assert.equal(res.exactTotalMarks, 72);
  assert.equal(res.offlineFallback, true);
  assert.equal(res.provider, 'local');
  assert.equal(res.layoutSummary.length, 6);
});

test('buildOfflineAutonomousPaper works for compact 10-mark general quiz with exact marks', () => {
  const res = buildOfflineAutonomousPaper({
    brief: '10 mark Biology quiz on osmosis and water potential',
    subjectName: 'Biology',
    targetTotalMarks: 10,
  });
  assert.equal(res.questions.reduce((a, q) => a + q.marks, 0), 10);
  assert.ok(res.questions.length >= 2);
});

test('buildOfflineChatReply returns insertable questions in paper_maker mode', () => {
  const res = buildOfflineChatReply({
    message: 'Draft a 16 mark chemistry quiz on acids and bases',
    mode: 'paper_maker',
    role: 'teacher',
  });
  assert.equal(res.offlineFallback, true);
  assert.ok(Array.isArray(res.draftedQuestions) && res.draftedQuestions.length > 0);
  assert.equal(
    res.draftedQuestions.reduce((a, q) => a + q.marks, 0),
    16,
  );
  assert.ok(res.reply.includes('```json'));
});

test('buildOfflineLearningTaskResult handles answer_guides and grading_assist deterministically', () => {
  const guides = buildOfflineLearningTaskResult({
    task: 'answer_guides',
    questions: [
      { prompt: 'Explain osmosis.', marks: 4, command_term: 'Explain' },
      { prompt: 'Evaluate desalination.', marks: 8, command_term: 'Evaluate' },
    ],
  });
  assert.equal(guides.guides.length, 2);
  assert.equal(guides._meta.offlineFallback, true);

  const graded = buildOfflineLearningTaskResult({
    task: 'grading_assist',
    max_marks: 6,
    student_answer: 'Water moves across a partially permeable membrane from higher to lower water potential by osmosis.',
  });
  assert.ok(graded.suggested_score >= 1 && graded.suggested_score <= 6);
  assert.equal(graded.requires_human_review, true);
});

test('buildOfflineLearningTaskResult returns the same paper envelope as the online route', () => {
  const result = buildOfflineLearningTaskResult(
    {
      task: 'paper',
      subject: 'Biology',
      ib_programme: 'IB MYP 4',
      topic: 'Osmosis',
      total_marks: 20,
    },
    'Smart help is temporarily busy.',
  );

  assert.ok(result.paper, 'paper envelope is present');
  assert.equal(result.paper.topic, 'Osmosis');
  assert.ok(Array.isArray(result.paper.questions) && result.paper.questions.length > 0);
  assert.equal(
    result.paper.questions.reduce((sum: number, question: any) => sum + Number(question.marks || 0), 0),
    20,
  );
  assert.equal(result._meta.offlineFallback, true);
  assert.equal(result._meta.provider, 'local');
});

