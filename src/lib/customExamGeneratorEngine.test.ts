import test from 'node:test';
import assert from 'node:assert';
import { synthesizeCustomExamPaper } from './customExamGeneratorEngine.ts';

test('synthesizeCustomExamPaper generates variant retake papers from existing test', () => {
  const paper = synthesizeCustomExamPaper({
    mode: 'variant',
    baseAssessment: {
      title: 'Physics Test 1',
      subject: 'Physics',
      questions: [{ display_label: 'Q1', prompt: 'Calculate velocity', marks: 5 }]
    },
    board: 'IB DP',
    subjectAndTopics: 'Physics Kinematics',
    totalMarks: 25,
    durationMinutes: 45,
    difficulty: 'Standard',
    questionMix: { mcq: false, structured: true, proofs: false },
    matchPastApproved: true,
  });

  assert.strictEqual(paper.total_marks, 25);
  assert.ok(paper.sections.length >= 1);
  assert.ok(paper.sections[0].questions[0].prompt.includes('Variant Retake'));
});
