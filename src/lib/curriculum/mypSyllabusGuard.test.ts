import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MYP4_ALLOWED_TOPICS,
  MYP4_EXCLUDED_TOPICS,
  generateWithSyllabusGuard,
  mypScopeContract,
  validateCriterionBScaffold,
  validateMypQuestion,
  validatePhysicalRealism,
  validateSyllabusScope,
} from './mypSyllabusGuard';

const codes = (result: { violations: Array<{ code: string }> }) => result.violations.map((violation) => violation.code);

test('MYP 4 blocks DP/CBSE-only topics', () => {
  assert.ok(codes(validateSyllabusScope('Find the point-to-line distance from (2,3) to 4x + 3y = 1.', 'IB_MYP4')).includes('myp4:point_line_distance'));
  assert.ok(codes(validateSyllabusScope('Use logarithms to linearize the data.', 'IB_MYP4')).includes('myp4:logarithms'));
  assert.ok(codes(validateSyllabusScope('Find the derivative of x^2 and evaluate the limit.', 'IB_MYP4')).includes('myp4:calculus'));
  assert.ok(codes(validateSyllabusScope('Plot the number on an Argand diagram.', 'IB_MYP4')).includes('myp4:complex_numbers'));
});

test('MYP 4 allows its real syllabus', () => {
  const inScope = [
    'Simplify the surd and give the upper bound.',
    'Sketch the quadratic and state its vertex.',
    'Find the next three terms of the sequence.',
    'Use the sine rule in this non-right triangle.',
    'Find the midpoint and gradient of the segment.',
    'Draw a scatter plot and describe the correlation.',
    'Use a tree diagram to find the probability.',
  ].join(' ');
  assert.deepEqual(validateSyllabusScope(inScope, 'IB_MYP4').violations, []);
});

test('other boards are not filtered by MYP 4 rules', () => {
  assert.deepEqual(validateSyllabusScope('Use logarithms and the derivative.', 'IB_DP').violations, []);
  assert.deepEqual(validateSyllabusScope('Use logarithms and the derivative.', 'CBSE').violations, []);
});

test('a decay model queried past zero is a realism error unless the boundary is asked for', () => {
  const bad = validatePhysicalRealism('A population is modelled by P(t) = 1000 - 40t. Find the population at t = 30.');
  assert.equal(bad.valid, false);
  assert.ok(codes(bad).includes('realism:negative_quantity'));

  const boundary = validatePhysicalRealism(
    'A population is modelled by P(t) = 1000 - 40t. Find the domain boundary where P(t) = 0.',
  );
  assert.equal(boundary.valid, true, JSON.stringify(boundary.violations));

  const withinDomain = validatePhysicalRealism('A population is modelled by P(t) = 1000 - 40t. Find P at t = 10.');
  assert.equal(withinDomain.valid, true);
});

test('a non-physical linear model is not policed', () => {
  assert.equal(validatePhysicalRealism('A balance B(t) = 100 - 5t. Find B at t = 30.').valid, true);
});

test('negative physical values and non-positive starting quantities are rejected', () => {
  assert.ok(codes(validatePhysicalRealism('The concentration is -5 mg at t = 4.')).includes('realism:negative_physical_value'));
  assert.ok(codes(validatePhysicalRealism('Concentration C(t) = 0 - 2t. Find C at t = 3.')).includes('realism:non_positive_initial'));
});

const COMPLETE_INVESTIGATION = [
  'Stage 1: 3 tiles. Stage 2: 5 tiles. Stage 3: 7 tiles.',
  'Complete the table for stages 1 to 5 and write down the next term.',
  'Describe the pattern in words.',
  'Find the general rule in terms of n.',
  'Verify your rule for n = 10.',
  'Justify why the rule always works.',
].join(' ');

test('a complete Criterion B scaffold with a diagram passes', () => {
  const check = validateCriterionBScaffold(COMPLETE_INVESTIGATION, true);
  assert.equal(check.ok, true, JSON.stringify(check.violations));
  assert.deepEqual(check.missing, []);
  assert.deepEqual(check.outOfOrder, []);
});

test('Criterion B reports missing stages and a missing stage diagram', () => {
  const check = validateCriterionBScaffold('Stage 1: 3 tiles. Find the rule.', false);
  assert.equal(check.ok, false);
  assert.ok(check.missing.length >= 4);
  assert.ok(codes(check).includes('criterion_b:missing_stages'));
  assert.ok(codes(check).includes('criterion_b:missing_diagram'));
});

test('Criterion B flags a justification placed before the inquiry', () => {
  const check = validateCriterionBScaffold(`${COMPLETE_INVESTIGATION} Justify your answer first.`, true);
  assert.equal(check.ok, true);
  const reordered = validateCriterionBScaffold(
    'Justify your answer. Stage 1: 3. Stage 2: 5. Stage 3: 7. Complete the table. Describe the pattern in words. Find the general rule. Verify your rule.',
    true,
  );
  assert.equal(reordered.ok, false);
  assert.ok(reordered.outOfOrder.includes('a justification/proof'));
});

test('validateMypQuestion combines scope, realism and Criterion B checks', () => {
  const clean = validateMypQuestion({
    text: 'Stage 1: 3 tiles. Stage 2: 5. Stage 3: 7. Complete the table. Describe the pattern in words. Find the general rule in terms of n. Verify your rule. Justify it.',
    criterion: 'B',
    hasDiagram: true,
  });
  assert.equal(clean.valid, true, JSON.stringify(clean.violations));

  const dirty = validateMypQuestion({
    text: 'Use the derivative to find the point-to-line distance. Stage 1 only.',
    criterion: 'B',
    hasDiagram: false,
  });
  assert.equal(dirty.valid, false);
  assert.ok(dirty.violations.some((violation) => violation.code === 'myp4:calculus'));
  assert.ok(dirty.violations.some((violation) => violation.code.startsWith('criterion_b:')));
});

test('the scope contract names what to include and exclude', () => {
  const contract = mypScopeContract('IB_MYP4');
  for (const topic of MYP4_ALLOWED_TOPICS) assert.match(contract, new RegExp(topic.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  for (const topic of MYP4_EXCLUDED_TOPICS) assert.match(contract, new RegExp(topic.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(contract, /boundary where it reaches zero/);
  assert.equal(mypScopeContract('IB_DP'), 'Board scope: IB_DP.');
});

test('a blocked topic triggers regeneration with the violation fed back', async () => {
  const feedbackSeen: string[][] = [];
  const result = await generateWithSyllabusGuard({
    generate: (attempt, feedback) => {
      feedbackSeen.push(feedback);
      return attempt === 1
        ? 'Find the derivative of x^2 and evaluate the limit.'
        : 'Solve the quadratic x^2 - 5x + 6 = 0 and sketch its graph.';
    },
    textOf: (value) => value,
  });
  assert.equal(result.accepted, true);
  assert.equal(result.attempts, 2);
  assert.deepEqual(feedbackSeen[0], []);
  assert.ok(feedbackSeen[1].some((message) => /calculus|derivative|limit/i.test(message)));
  assert.equal(result.history.length, 2);
  assert.deepEqual(result.violations, []);
});

test('a generator that never complies is rejected after the attempt cap', async () => {
  let calls = 0;
  const result = await generateWithSyllabusGuard({
    generate: () => {
      calls += 1;
      return 'Use logarithms to linearize the data.';
    },
    textOf: (value) => value,
    maxAttempts: 3,
  });
  assert.equal(result.accepted, false);
  assert.equal(calls, 3);
  assert.equal(result.attempts, 3);
  assert.ok(result.violations.some((violation) => violation.code === 'myp4:logarithms'));
});

test('Criterion B regeneration includes the missing stage diagram', async () => {
  const result = await generateWithSyllabusGuard({
    generate: (attempt) =>
      attempt === 1
        ? { text: 'Stage 1: 3 tiles. Find the rule.', diagram: false }
        : {
            text: 'Stage 1: 3 tiles. Stage 2: 5 tiles. Stage 3: 7 tiles. Complete the table. Describe the pattern in words. Find the general rule in terms of n. Verify your rule. Justify it.',
            diagram: true,
          },
    textOf: (value) => value.text,
    criterion: 'B',
    hasDiagram: (value) => value.diagram,
  });
  assert.equal(result.accepted, true);
  assert.equal(result.attempts, 2);
  assert.ok(result.history[0].violations.some((violation) => violation.code === 'criterion_b:missing_diagram'));
});
