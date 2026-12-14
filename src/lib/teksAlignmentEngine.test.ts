import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUNDLED_TEKS_CASE_STANDARDS,
  buildAlignmentMatrix,
  buildRewriteSuggestion,
  evaluateQuestionAlignmentLocal,
  parseTeksCaseCsv,
  retrieveCandidateTeksStandards,
  runDeterministicAlignmentChecks,
} from './teksAlignmentEngine';

test('parseTeksCaseCsv imports IMS Global CASE CSV rows cleanly', () => {
  const csv = [
    'CFItemUri,humanCodingScheme,fullStatement,educationLevel,subject,abbreviatedStatement',
    '"urn:case:teks:6.3B","6.3(B)","Determine whether a quantity is increased or decreased when multiplied by a fraction.","Grade 6","Mathematics","Fraction Scaling"',
    '"urn:case:teks:6.5G","6.5(G)","Evaluate details read to determine key ideas and justify claims with evidence.","Grade 6","ELAR","Evaluate Details"',
  ].join('\n');

  const parsed = parseTeksCaseCsv(csv, 'TEKS-CASE-TEST');
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].canonicalCode, '6.3B');
  assert.equal(parsed[0].subject, 'Mathematics');
  assert.equal(parsed[1].cognitiveDemand, 'evaluate');
  assert.equal(parsed[1].requiresConstructedResponse, true);
});

test('retrieveCandidateTeksStandards returns top 3-5 closest TEKS candidates filtered cleanly', () => {
  const candidates = retrieveCandidateTeksStandards(
    {
      prompt: 'Graph a proportional relationship and explain how unit rate matches the slope of the line.',
      question_type: 'short',
    },
    BUNDLED_TEKS_CASE_STANDARDS,
    { subject: 'Mathematics', grade: 'Grade 8', topK: 4 },
  );
  assert.ok(candidates.length >= 3 && candidates.length <= 4);
  assert.equal(candidates[0].standard.canonicalCode, '8.4B');
});

test('deterministic check blocks recall MCQ from passing a constructed-argument TEKS standard', () => {
  const elarStd = BUNDLED_TEKS_CASE_STANDARDS.find((s) => s.canonicalCode === 'E1.5C')!;
  const det = runDeterministicAlignmentChecks(
    {
      prompt: 'Which term means evidence in an essay?',
      question_type: 'multiple_choice',
      marks: 1,
    },
    elarStd,
    { subject: 'ELAR', grade: 'English I' },
  );
  assert.equal(det.formatSuitable, false);
  assert.ok(det.flags.some((f) => /Format mismatch/i.test(f)));

  const suggestion = evaluateQuestionAlignmentLocal({
    question: {
      id: 'q-mc-1',
      label: 'Q1',
      prompt: 'Which term means evidence in an essay?',
      question_type: 'multiple_choice',
    },
    standard: elarStd,
    assessmentMeta: { subject: 'ELAR', grade: 'English I' },
  });
  assert.notEqual(suggestion.verdict, 'aligned');
  assert.equal(suggestion.statusBadge, 'Suggested alignment');
  assert.ok(suggestion.rewriteSuggestion);
});

test('buildAlignmentMatrix counts ONLY teacher-confirmed mappings in confirmedCoveredCount and finds gaps', () => {
  const math63B = BUNDLED_TEKS_CASE_STANDARDS.find((s) => s.canonicalCode === '6.3B')!;
  const math84B = BUNDLED_TEKS_CASE_STANDARDS.find((s) => s.canonicalCode === '8.4B')!;

  const matrixBefore = buildAlignmentMatrix({
    questions: [
      {
        id: 'q1',
        label: '1',
        prompt: 'Determine whether multiplying 18 by 3/4 increases or decreases the quantity without computing.',
        question_type: 'short',
      },
    ],
    selectedStandards: [math63B, math84B],
    assessmentMeta: { subject: 'Mathematics', grade: 'Grade 6' },
  });

  // Auto suggestion sees 6.3B well-aligned, 8.4B missing — but 0 are confirmed by teacher yet
  assert.equal(matrixBefore.coverage.suggestedCoveredCount, 1);
  assert.equal(matrixBefore.coverage.confirmedCoveredCount, 0);
  assert.equal(matrixBefore.coverage.gaps.length, 1);
  assert.equal(matrixBefore.coverage.gaps[0].canonicalCode, '8.4B');
  assert.equal(matrixBefore.rows[0].bestSuggestion?.plainLabel, 'Matches well');
  assert.equal(matrixBefore.rows[0].bestSuggestion?.statusBadge, 'Suggested alignment');

  const matrixAfterConfirm = buildAlignmentMatrix({
    questions: [
      {
        id: 'q1',
        label: '1',
        prompt: 'Determine whether multiplying 18 by 3/4 increases or decreases the quantity without computing.',
        question_type: 'short',
      },
    ],
    selectedStandards: [math63B, math84B],
    assessmentMeta: { subject: 'Mathematics', grade: 'Grade 6' },
    confirmedRecords: [
      {
        questionId: 'q1',
        standardId: math63B.id,
        standardCode: math63B.code,
        confirmedBy: 'teacher-1',
        confirmedAt: '2026-12-10T10:00:00Z',
        standardsVersion: math63B.version,
        modelUsed: 'papertrail-teks-deterministic-v1',
      },
    ],
  });
  assert.equal(matrixAfterConfirm.coverage.confirmedCoveredCount, 1);
  assert.equal(matrixAfterConfirm.rows[0].cellsByStandardId[math63B.id].statusBadge, 'Confirmed by teacher');
});

test('buildRewriteSuggestion incorporates standard code and action verb cleanly', () => {
  const std = BUNDLED_TEKS_CASE_STANDARDS.find((s) => s.canonicalCode === '6.5G')!;
  const rewritten = buildRewriteSuggestion({ prompt: 'Summarize the article.' }, std);
  assert.match(rewritten.prompt, /6\.5\(G\)/);
  assert.match(rewritten.prompt, /Evaluate/i);
});
