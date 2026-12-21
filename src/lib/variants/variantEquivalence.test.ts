import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calibrateVariantItem,
  ngramSimilarity,
  tccExpectedScore,
  validateVariantEquivalence,
  variantAuditSummary,
  type VariantQuestionLike,
} from './variantEquivalence';

const original: VariantQuestionLike[] = [
  { label: '1.1', prompt: 'Calculate the area of a circle with radius 4 cm.', marks: 3, bloomLevel: 'apply', questionType: 'long' },
  { label: '1.2', prompt: 'Explain why the area doubles when the radius increases by a factor of √2.', marks: 4, bloomLevel: 'understand', questionType: 'long' },
  { label: '1.3', prompt: 'Evaluate the claim that every increasing sequence is bounded.', marks: 5, bloomLevel: 'evaluate', questionType: 'proof' },
];

const parallel: VariantQuestionLike[] = [
  { label: '1.1', prompt: 'A circular garden has radius 6 m. Work out its area, showing each step.', marks: 3, bloomLevel: 'apply', questionType: 'long' },
  { label: '1.2', prompt: 'A student says making the radius √2 times larger doubles the area. Explain whether this reasoning is sound.', marks: 4, bloomLevel: 'understand', questionType: 'long' },
  { label: '1.3', prompt: 'Assess the assertion that all increasing sequences must be bounded, and support your verdict.', marks: 5, bloomLevel: 'evaluate', questionType: 'proof' },
];

test('a genuine parallel variant matches rigor and stays dissimilar', () => {
  const report = validateVariantEquivalence(original, parallel);
  assert.equal(report.ok, true, report.issues.join(' | '));
  assert.equal(report.totalMarksMatch, true);
  assert.equal(report.cloneCount, 0);
  assert.ok(report.meanSimilarity < 0.85);
  assert.ok(report.maxTccDelta <= 0.24, `tcc drift ${report.maxTccDelta}`);
  assert.ok(report.tcc.every((point) => point.withinTolerance));
  assert.match(variantAuditSummary(report), /Rigor matched/);
});

test('a copied paper is rejected as a clone even when the TCC matches', () => {
  const report = validateVariantEquivalence(original, original);
  assert.equal(report.ok, false);
  assert.equal(report.cloneCount, 3);
  assert.ok(report.issues.some((entry) => entry.includes('Too similar')));
});

test('mark drift, Bloom drift and guessing-baseline drift are blocking', () => {
  const marksDrift = validateVariantEquivalence(original, parallel.map((question, index) => (index === 0 ? { ...question, marks: 6 } : question)));
  assert.equal(marksDrift.ok, false);
  assert.ok(marksDrift.issues.some((entry) => entry.includes('Marks changed')));

  const bloomDrift = validateVariantEquivalence(original, parallel.map((question, index) => (index === 1 ? { ...question, bloomLevel: 'remember' } : question)));
  assert.equal(bloomDrift.ok, false);
  assert.ok(bloomDrift.issues.some((entry) => entry.includes('Bloom depth')));

  const optionDrift = validateVariantEquivalence(original, parallel.map((question, index) => (index === 0 ? { ...question, options: ['a', 'b'] } : question)));
  assert.equal(optionDrift.ok, false);
  assert.ok(optionDrift.issues.some((entry) => entry.includes('Guessing baseline')));
});

test('a harder paper fails the TCC tolerance even with equal marks', () => {
  const harder = parallel.map((question) => ({ ...question, bloomLevel: 'create', prompt: `Design a new problem: ${question.prompt}` }));
  const report = validateVariantEquivalence(original, harder);
  assert.equal(report.ok, false);
  assert.ok(report.maxTccDelta > 0.24, `expected a visible drift, got ${report.maxTccDelta}`);
  assert.ok(report.tcc.some((point) => !point.withinTolerance));
});

test('a changed question count is an issue unless explicitly allowed', () => {
  const shorter = parallel.slice(0, 2);
  assert.equal(validateVariantEquivalence(original, shorter).ok, false);
  assert.equal(validateVariantEquivalence(original, shorter, { allowCountChange: true, maxTccDeltaRatio: 1 }).issues.some((entry) => entry.includes('Question count')), false);
});

test('diagrams must repeat the values stated in their question', () => {
  const withDiagram = parallel.map((question, index) =>
    index === 0 ? { ...question, needsDiagram: true, diagramTopic: 'circle', imagePrompt: 'A circle labelled radius 6 m on grid paper.' } : question,
  );
  assert.equal(validateVariantEquivalence(original, withDiagram).ok, true);

  const mismatched = parallel.map((question, index) =>
    index === 0 ? { ...question, needsDiagram: true, diagramTopic: 'circle', imagePrompt: 'A circle labelled radius 2 m on grid paper.' } : question,
  );
  const report = validateVariantEquivalence(original, mismatched);
  assert.equal(report.ok, false);
  assert.ok(report.issues.some((entry) => entry.includes('diagram does not repeat')));
});

test('item calibration is deterministic and honours response format and Bloom depth', () => {
  const mcq = calibrateVariantItem({ prompt: 'Which option is correct?', marks: 1, bloomLevel: 'remember', questionType: 'multiple_choice', options: ['a', 'b', 'c', 'd'] });
  assert.equal(mcq.c, 0.25);
  assert.equal(calibrateVariantItem({ prompt: 'Prove the claim.', marks: 5, bloomLevel: 'evaluate', questionType: 'proof' }).c, 0);
  const easy = calibrateVariantItem({ prompt: 'State the definition.', marks: 2, bloomLevel: 'remember' });
  const hard = calibrateVariantItem({ prompt: 'Evaluate the model.', marks: 8, bloomLevel: 'evaluate' });
  assert.ok(hard.b > easy.b);
  assert.ok(hard.a > easy.a);
  assert.deepEqual(calibrateVariantItem({ prompt: 'Calculate 2 + 2.', marks: 2 }), calibrateVariantItem({ prompt: 'Calculate 2 + 2.', marks: 2 }));
});

test('n-gram similarity is 1 for identical text and near 0 for unrelated text', () => {
  assert.equal(ngramSimilarity('the quick brown fox jumps', 'the quick brown fox jumps').cosine, 1);
  assert.equal(ngramSimilarity('the quick brown fox jumps', 'the quick brown fox jumps').jaccard, 1);
  const unrelated = ngramSimilarity('photosynthesis converts light energy', 'the French revolution began in 1789');
  assert.ok(unrelated.cosine < 0.1);
  assert.equal(ngramSimilarity('', 'anything').cosine, 0);
});

test('the expected-score curve rises with ability and is bounded by item count', () => {
  const items = original.map(calibrateVariantItem);
  assert.ok(tccExpectedScore(items, 3) > tccExpectedScore(items, 0));
  assert.ok(tccExpectedScore(items, 0) > tccExpectedScore(items, -3));
  for (const theta of [-3, 0, 3]) {
    const score = tccExpectedScore(items, theta);
    assert.ok(score >= 0 && score <= items.length + 1e-9);
  }
});
