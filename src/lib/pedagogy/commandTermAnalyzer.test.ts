import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeRubricXRay,
  detectAnalyticalMoves,
  detectCommandTerm,
} from './commandTermAnalyzer';

test('command terms map to their analytical demands', () => {
  assert.equal(detectCommandTerm('Evaluate the reliability of the data.').family, 'evaluate');
  assert.deepEqual(detectCommandTerm('Evaluate the reliability of the data.').requiredMoves, [
    'source_evidence',
    'counter_perspective',
    'judgment',
  ]);
  assert.equal(detectCommandTerm('Describe the process of osmosis.').family, 'explain');
  assert.equal(detectCommandTerm('Analyze the trend in Table 2.').family, 'analyze');
  assert.equal(detectCommandTerm('Justify your conclusion.').family, 'justify');
  assert.deepEqual(detectCommandTerm('Describe the process.').requiredMoves.includes('counter_perspective'), false);
  assert.equal(detectCommandTerm('').term, 'respond');
});

test('moves are detected deterministically from real discourse markers', () => {
  const moves = detectAnalyticalMoves(
    'However, the mean is skewed because one outlier is 42 kPa, as shown in Table 2.',
  );
  assert.ok(moves.includes('counter_perspective'));
  assert.ok(moves.includes('causal_evidence'));
  assert.ok(moves.includes('source_evidence'));
  assert.ok(moves.includes('quantification'));
});

test('an Evaluate paragraph missing a counter-perspective is flagged with a tip', () => {
  const result = analyzeRubricXRay({
    prompt: 'Evaluate whether the reserve design protects biodiversity.',
    draft:
      'The data in Table 1 shows that Reserve Alpha has more contiguous forest, therefore it supports more species. Overall it is the stronger choice.',
  });
  assert.equal(result.commandTerm.family, 'evaluate');
  const paragraph = result.paragraphs[0];
  assert.equal(paragraph.cue, 'needs_attention');
  assert.ok(paragraph.missingMoves.includes('counter_perspective'));
  assert.match(paragraph.tip, /counter-perspective/i);
});

test('a complete Evaluate paragraph is strong, and the overall gaps are empty', () => {
  const result = analyzeRubricXRay({
    prompt: 'Evaluate the reserve design.',
    draft:
      'The measured species count in Table 1 is 42 species, which is higher for Alpha. However, Beta has four isolated patches, so a single fire could remove more habitat. Weighing the evidence, Alpha is the stronger design overall.',
  });
  assert.equal(result.paragraphs[0].cue, 'strong');
  assert.deepEqual(result.overallMissingMoves, []);
});

test('short headings stay neutral instead of nagging', () => {
  const result = analyzeRubricXRay({
    prompt: 'Evaluate the reserve design.',
    draft: 'Introduction\n\nThe species data is 42 species however the sample is small, therefore confidence is limited. Overall Alpha is stronger.',
  });
  assert.equal(result.paragraphs[0].cue, 'neutral');
});

test('an empty draft has no paragraphs but reports every required move as missing', () => {
  const result = analyzeRubricXRay({ prompt: 'Justify your answer.', draft: '' });
  assert.deepEqual(result.paragraphs, []);
  assert.deepEqual(result.overallMissingMoves, ['causal_evidence', 'source_evidence', 'judgment']);
  assert.equal(result.totalWords, 0);
});

test('a one-block draft splits into sentence groups and is bounded', () => {
  const sentence = 'The value is 12 kPa because pressure rises with depth. ';
  const result = analyzeRubricXRay({ prompt: 'Explain the result.', draft: sentence.repeat(120) });
  assert.ok(result.paragraphs.length <= 40);
  assert.ok(result.paragraphs.every((paragraph) => paragraph.text.length <= 4_000));
  assert.ok(result.totalWords > 100);
});
