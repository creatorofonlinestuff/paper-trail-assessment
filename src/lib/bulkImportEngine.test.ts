import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSafeCsvTemplate,
  buildSafeJsonTemplate,
  classifyUploadedFile,
  parseBulkAssessmentsCsv,
  parseBulkAssessmentsJson,
  sanitizeCsvCell,
  sanitizeUploadedFilename,
} from './bulkImportEngine';

test('sanitizeCsvCell neutralizes spreadsheet formula injection prefixes', () => {
  assert.equal(sanitizeCsvCell('=CMD()'), "'=CMD()");
  assert.equal(sanitizeCsvCell('+1+2'), "'+1+2");
  assert.equal(sanitizeCsvCell('-2+3'), "'-2+3");
  assert.equal(sanitizeCsvCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");
  assert.equal(sanitizeCsvCell('Normal, text'), '"Normal, text"');
});

test('sanitizeUploadedFilename strips traversal, null bytes, and control chars', () => {
  assert.equal(sanitizeUploadedFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeUploadedFilename('..hidden\x00file?.pdf'), 'hiddenfile_.pdf');
  assert.equal(sanitizeUploadedFilename('C:\\Users\\evil\\paper 1.pdf'), 'paper 1.pdf');
});

test('parseBulkAssessmentsCsv groups multi-question assessments and flags duplicates & mismatches', () => {
  const template = buildSafeCsvTemplate();
  const { drafts, fatalError } = parseBulkAssessmentsCsv(template, ['Differential Calculus Checkpoint']);
  assert.equal(fatalError, null);
  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].questions.length, 2);
  assert.equal(drafts[0].isDuplicate, false);
  assert.equal(drafts[0].include, true);
  assert.equal(drafts[1].isDuplicate, true);
  assert.equal(drafts[1].include, false);
});

test('parseBulkAssessmentsJson parses template cleanly and rejects malformed payloads', () => {
  const { drafts, fatalError } = parseBulkAssessmentsJson(buildSafeJsonTemplate());
  assert.equal(fatalError, null);
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].questions.length, 2);
  assert.equal(drafts[0].total_points, 10);

  const bad = parseBulkAssessmentsJson('{ not valid json');
  assert.ok(bad.fatalError && /Invalid JSON/i.test(bad.fatalError));
});

test('classifyUploadedFile detects past papers, mark schemes, syllabi, and videos with year & variant', () => {
  const ms = classifyUploadedFile('IB_Math_AA_HL_Paper_2_May_2024_TZ2_Markscheme.pdf', 102400);
  assert.equal(ms.category, 'mark_scheme');
  assert.equal(ms.detectedYear, '2024');
  assert.equal(ms.detectedPaperLabel, 'Paper 2');
  assert.equal(ms.detectedVariant, 'HL');
  assert.equal(ms.detectedSubjectHint, 'Mathematics');

  const vid = classifyUploadedFile('spanish_accent_interview.mp4', 5242880);
  assert.equal(vid.category, 'video');
  assert.equal(vid.detectedSubjectHint, 'Spanish');

  const syl = classifyUploadedFile('Biology_2025_Syllabus_Guide.pdf', 90000);
  assert.equal(syl.category, 'syllabus');
  assert.equal(syl.detectedSubjectHint, 'Biology');
});
