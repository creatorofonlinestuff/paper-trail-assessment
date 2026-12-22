import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStudentAssessmentReportHtml, type StudentReportData } from './studentReportPdfEngine.ts';

const DATA: StudentReportData = {
  studentName: 'Avery Chen',
  assessmentTitle: 'Grade 9 Biology · Cells',
  subject: 'Biology',
  schoolName: 'Papertrail Academy',
  submittedAt: '2026-12-20 14:05',
  totalScore: 14,
  maxScore: 20,
  percentage: 70,
  criterionSummary: [
    { criterion: 'A', awarded: 6, max: 8 },
    { criterion: 'B', awarded: 8, max: 12 },
  ],
  items: [
    {
      label: '1.1',
      prompt: 'Explain why a plant cell becomes plasmolysed in a concentrated salt solution.',
      studentAnswer: 'Water leaves the cell by osmosis because the outside has lower water potential.',
      marksAwarded: 3,
      maxMarks: 4,
      teacherFeedback: 'Accurate mechanism; add the direction of water movement across the membrane.',
    },
    {
      label: '1.2',
      prompt: 'Calculate the change in mass.',
      studentAnswer: '',
      marksAwarded: 0,
      maxMarks: 2,
    },
  ],
};

test('the report is a print-ready A4 document with running page counters', () => {
  const html = buildStudentAssessmentReportHtml(DATA);
  assert.match(html, /@page \{/);
  assert.match(html, /size: A4/);
  assert.match(html, /counter\(page\)/);
  assert.match(html, /counter\(pages\)/);
  assert.match(html, /print-color-adjust: exact/);
  assert.match(html, /break-inside: avoid/);
  assert.match(html, /class="item-card"/);
  assert.match(html, /Page /);
});

test('every criterion and item is rendered with its marks and feedback', () => {
  const html = buildStudentAssessmentReportHtml(DATA);
  assert.match(html, /Criterion A/);
  assert.match(html, /6 \/ 8/);
  assert.match(html, /Question 1\.1/);
  assert.match(html, /3 \/ 4 marks/);
  assert.match(html, /Teacher feedback/);
  assert.match(html, /14 \/ 20/);
  assert.match(html, /70%/);
});

test('hostile student content is escaped and can never become markup', () => {
  const html = buildStudentAssessmentReportHtml({
    ...DATA,
    items: [
      {
        label: '<img src=x onerror=alert(1)>',
        prompt: '<script>alert("prompt")</script>',
        studentAnswer: '</div><script>alert(2)</script>',
        marksAwarded: 1,
        maxMarks: 2,
        teacherFeedback: '<b onmouseover="alert(3)">note</b>',
      },
    ],
  });
  assert.equal(/<script/i.test(html), false);
  assert.equal(/<img/i.test(html), false);
  assert.equal(/<b\s/i.test(html), false);
  assert.match(html, /&lt;script&gt;/);
});

test('an empty attempt still produces a calm, complete document', () => {
  const html = buildStudentAssessmentReportHtml({
    ...DATA,
    criterionSummary: [],
    items: [],
  });
  assert.match(html, /No item responses were recorded/);
  assert.doesNotMatch(html, /Criterion summary/);
  assert.match(html, /<\/html>/);
});
