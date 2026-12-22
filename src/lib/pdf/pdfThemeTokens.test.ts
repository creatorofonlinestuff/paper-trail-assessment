import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PDF_THEME_TOKENS,
  auditPdfThemeTokens,
  hexToPdfRgb,
  isPdfHexColor,
  pdfContentPolicy,
  pdfTokenColor,
  resolvePdfAccent,
} from './pdfThemeTokens.ts';
import { generateFormattedAssessmentPdf } from '../assessmentPdfExport.ts';

test('the PDF token set is complete and internally consistent', () => {
  assert.deepEqual(auditPdfThemeTokens(), []);
  assert.equal(PDF_THEME_TOKENS.ink.primary, '#0F172A');
  assert.equal(PDF_THEME_TOKENS.accent.strong, '#1E3A8A');
  assert.equal(PDF_THEME_TOKENS.page.margin, 40);
  assert.ok(PDF_THEME_TOKENS.page.contentBottomInset > PDF_THEME_TOKENS.page.footerSafeZone);
  for (const tier of ['VERIFIED_INSTITUTIONAL', 'CLAIM_BOUND_HYBRID', 'UNVERIFIED_ALIAS', 'COLLISION_OR_REPLAY_FLAGGED'] as const) {
    assert.ok(isPdfHexColor(PDF_THEME_TOKENS.certainty[tier].fill));
    assert.ok(isPdfHexColor(PDF_THEME_TOKENS.certainty[tier].ink));
  }
});

test('token resolution converts hex to RGB and rejects unknown paths', () => {
  assert.deepEqual(hexToPdfRgb('#0F172A'), [15, 23, 42]);
  assert.deepEqual(pdfTokenColor('accent.strong'), [30, 58, 138]);
  assert.deepEqual(pdfTokenColor('certainty.UNVERIFIED_ALIAS.ink'), [146, 64, 14]);
  assert.throws(() => hexToPdfRgb('not-a-color'), /Invalid PDF colour token/);
  assert.throws(() => pdfTokenColor('ink.missing'), /Unknown PDF token/);
  assert.throws(() => pdfTokenColor('typography.size.body'), /not a colour/);
});

test('an explicit accent is honoured only when it is a valid hex colour', () => {
  assert.deepEqual(resolvePdfAccent('#123456'), [18, 52, 86]);
  assert.deepEqual(resolvePdfAccent('red'), hexToPdfRgb(PDF_THEME_TOKENS.accent.strong));
  assert.deepEqual(resolvePdfAccent(undefined), hexToPdfRgb(PDF_THEME_TOKENS.accent.strong));
});

test('student copies can never carry markscheme, rubric, criteria or results', () => {
  const student = pdfContentPolicy('student_copy');
  assert.equal(student.studentAnswerSpaces, true);
  assert.equal(student.markscheme, false);
  assert.equal(student.rubricRationales, false);
  assert.equal(student.criteriaTable, false);
  assert.equal(student.achievementMapping, false);
  assert.equal(student.attemptResults, false);

  const teacher = pdfContentPolicy('teacher_copy');
  assert.equal(teacher.markscheme, true);
  assert.equal(teacher.rubricRationales, true);
  assert.equal(teacher.criteriaTable, true);
  assert.equal(teacher.attemptResults, false);
  assert.equal(pdfContentPolicy('results_report').attemptResults, true);
  assert.equal(pdfContentPolicy('branded_export').markscheme, true);
});

test('the jsPDF renderer consumes tokens only: no hex or raw RGB literals', () => {
  const source = readFileSync(new URL('../assessmentPdfExport.ts', import.meta.url), 'utf8');
  assert.equal(/#[0-9A-Fa-f]{6}/.test(source), false, 'hex colours must live in pdfThemeTokens');
  assert.equal(/set(?:Text|Fill|Draw)Color\(\d/.test(source), false, 'raw RGB triplets are forbidden');
  assert.match(source, /PDF_THEME_TOKENS/);
  assert.match(source, /pdfContentPolicy/);
});

test('student and teacher PDFs are byte-isolated: no answer leak into the student copy', async () => {
  const assessment = {
    title: 'Isolation Check',
    subject: 'Biology',
    duration_minutes: 45,
    total_marks: 4,
  };
  const questions = [
    {
      prompt: 'Describe osmosis across a membrane.',
      marks: 4,
      answer_key: 'SECRET-ANSWER-KEY',
      rubric: 'SECRET-RUBRIC-CRITERION',
    },
  ];
  const teacher = await generateFormattedAssessmentPdf(assessment, questions, { preset: 'teacher_copy' });
  const student = await generateFormattedAssessmentPdf(assessment, questions, { preset: 'student_copy' });
  const decode = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');

  const teacherText = decode(teacher.bytes);
  const studentText = decode(student.bytes);

  assert.ok(teacher.bytes.length > 100);
  assert.ok(student.bytes.length > 100);
  assert.match(teacherText, /^%PDF-/);
  assert.match(studentText, /^%PDF-/);
  assert.ok(teacherText.includes('SECRET-ANSWER-KEY'), 'teacher copy embeds the markscheme');
  assert.ok(teacherText.includes('SECRET-RUBRIC-CRITERION'), 'teacher copy embeds the rubric');
  assert.equal(studentText.includes('SECRET-ANSWER-KEY'), false, 'student copy must never embed the markscheme');
  assert.equal(studentText.includes('SECRET-RUBRIC-CRITERION'), false, 'student copy must never embed the rubric');
  assert.match(teacher.filename, /teacher-copy\.pdf$/);
  assert.match(student.filename, /student-copy\.pdf$/);
});
