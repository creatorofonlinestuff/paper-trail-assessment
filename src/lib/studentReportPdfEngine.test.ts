import test from 'node:test';
import assert from 'node:assert';
import { buildStudentAssessmentReportHtml } from './studentReportPdfEngine.ts';

test('buildStudentAssessmentReportHtml builds valid HTML with letterhead and summary', () => {
  const html = buildStudentAssessmentReportHtml({
    studentName: 'Alice Smith',
    assessmentTitle: 'Biology Unit 3 Exam',
    subject: 'Biology',
    schoolName: 'Westfield High',
    submittedAt: 'Dec 14, 2026',
    totalScore: 24,
    maxScore: 30,
    percentage: 80,
    criterionSummary: [{ criterion: 'A', awarded: 7, max: 8 }],
    items: [{ label: '1a', prompt: 'Define osmosis', studentAnswer: 'Movement of water', marksAwarded: 4, maxMarks: 5, teacherFeedback: 'Clear explanation.' }]
  });

  assert.ok(html.includes('Westfield High'));
  assert.ok(html.includes('Alice Smith'));
  assert.ok(html.includes('80%'));
  assert.ok(html.includes('Define osmosis'));
});
