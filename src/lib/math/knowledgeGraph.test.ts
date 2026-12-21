import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BKT_DEFAULTS,
  assertAcyclic,
  bktPosterior,
  bktSequence,
  bktUpdate,
  buildKnowledgeGraph,
  dependentClosure,
  prerequisiteClosure,
  prescribeRemediation,
  shapleyValues,
  tarjanScc,
  type KnowledgeNode,
} from './knowledgeGraph';

const NODES: KnowledgeNode[] = [
  { id: 'fractions', name: 'Fractions' },
  { id: 'algebra', name: 'Algebra', prerequisites: ['fractions'] },
  { id: 'quadratics', name: 'Quadratics', prerequisites: ['algebra'] },
  { id: 'calculus', name: 'Calculus', prerequisites: ['quadratics', 'algebra'] },
];

test('the prerequisite DAG is topological and keeps roots', () => {
  const { graph, issues, cycles } = buildKnowledgeGraph(NODES);
  assert.deepEqual(issues, []);
  assert.deepEqual(cycles, []);
  assert.deepEqual(graph.roots, ['fractions']);
  const index = (id: string) => graph.order.indexOf(id);
  assert.ok(index('fractions') < index('algebra'));
  assert.ok(index('algebra') < index('quadratics'));
  assert.ok(index('quadratics') < index('calculus'));
});

test('unknown prerequisites are reported and ignored', () => {
  const { graph, issues } = buildKnowledgeGraph([{ id: 'a', name: 'A', prerequisites: ['ghost', 'a'] }]);
  assert.match(issues[0], /unknown prerequisite ghost/);
  assert.deepEqual(graph.nodes.get('a')?.prerequisites, ['a']);
});

test('duplicate node ids are reported and the first definition wins', () => {
  const { graph, issues } = buildKnowledgeGraph([
    { id: 'a', name: 'First' },
    { id: 'a', name: 'Second' },
  ]);
  assert.match(issues[0], /Duplicate knowledge node a/);
  assert.equal(graph.nodes.get('a')?.name, 'First');
  assert.equal(graph.nodes.size, 1);
});

test('Tarjan finds two-node cycles and self-loops', () => {
  const { graph, cycles } = buildKnowledgeGraph([
    { id: 'a', name: 'A', prerequisites: ['b'] },
    { id: 'b', name: 'B', prerequisites: ['a'] },
    { id: 'c', name: 'C', prerequisites: ['c'] },
    { id: 'd', name: 'D' },
  ]);
  assert.equal(cycles.length, 2);
  assert.ok(cycles.some((component) => component.join(',') === 'a,b'));
  assert.ok(cycles.some((component) => component.join(',') === 'c'));
  assert.throws(() => assertAcyclic({ graph, issues: [], cycles }), /cycle/);
});

test('Tarjan returns singleton components for an acyclic graph', () => {
  const { graph } = buildKnowledgeGraph(NODES);
  const components = tarjanScc({ nodes: graph.nodes, order: graph.order });
  assert.equal(components.length, 4);
  assert.ok(components.every((component) => component.length === 1));
});

test('closures walk ancestors and descendants', () => {
  const { graph } = buildKnowledgeGraph(NODES);
  assert.deepEqual(prerequisiteClosure(graph, 'calculus').sort(), ['algebra', 'fractions', 'quadratics']);
  assert.deepEqual(dependentClosure(graph, 'fractions').sort(), ['algebra', 'calculus', 'quadratics']);
  assert.deepEqual(prerequisiteClosure(graph, 'missing'), []);
});

test('BKT raises mastery on a correct response and lowers it on a wrong one', () => {
  const prior = 0.5;
  assert.ok(bktPosterior(prior, true) > prior);
  assert.ok(bktPosterior(prior, false) < prior);
  assert.ok(bktUpdate(prior, true) > prior);
  assert.ok(bktUpdate(prior, false) < prior);
  assert.ok(bktUpdate(0, true) >= 0);
  assert.ok(bktUpdate(1, false) <= 1);
});

test('a BKT sequence stays bounded and tracks the trajectory', () => {
  const mixed = bktSequence([true, false, true, false], {}, BKT_DEFAULTS.pInit);
  const strong = bktSequence([true, true, true, true], {}, BKT_DEFAULTS.pInit);
  assert.equal(mixed.trajectory.length, 5);
  assert.ok(mixed.trajectory.every((value) => value >= 0 && value <= 1));
  assert.ok(strong.mastery > mixed.mastery);
  assert.equal(mixed.lastCorrectAt, 2);
  assert.equal(bktSequence([]).lastCorrectAt, null);
});

test('exact Shapley values sum to v(N) - v(empty) and treat dummies fairly', () => {
  const additive = shapleyValues(['a', 'b', 'c'], (subset) => subset.length);
  assert.deepEqual(additive, { a: 1, b: 1, c: 1 });
  const dummy = shapleyValues(['a', 'b'], (subset) => (subset.includes('a') ? 2 : 0));
  assert.equal(dummy.a, 2);
  assert.equal(dummy.b, 0);
  const quadratic = shapleyValues(['a', 'b', 'c'], (subset) => subset.length ** 2);
  assert.equal(quadratic.a, 3);
  assert.equal(quadratic.b, 3);
  assert.equal(quadratic.c, 3);
});

test('Monte Carlo Shapley is deterministic and close to the exact value', () => {
  const players = Array.from({ length: 12 }, (_, index) => `p${index}`);
  const value = (subset: readonly string[]) => subset.length ** 2;
  const first = shapleyValues(players, value, { maxExact: 8, permutations: 3000, seed: 'cohort' });
  const second = shapleyValues(players, value, { maxExact: 8, permutations: 3000, seed: 'cohort' });
  assert.deepEqual(first, second);
  for (const player of players) assert.ok(Math.abs(first[player] - 12) < 0.5, `${player} = ${first[player]}`);
  assert.deepEqual(shapleyValues([], value), {});
});

test('remediation prescribes the closure prerequisite-first with micro-quizzes', () => {
  const { graph } = buildKnowledgeGraph(NODES);
  const plan = prescribeRemediation({
    graph,
    mastery: { fractions: 0.3, algebra: 0.2, quadratics: 0.4, calculus: 0.1 },
    targetId: 'calculus',
    nowMs: 123,
  });
  assert.equal(plan.targetId, 'calculus');
  assert.equal(plan.generatedAtMs, 123);
  assert.deepEqual(plan.assigned.map((item) => item.topicId), ['fractions', 'algebra', 'quadratics']);
  assert.ok(plan.assigned.every((item) => item.microQuiz.length >= 1));
  assert.ok(plan.assigned.every((item) => item.microQuiz.every((question) => question.marks > 0 && question.topicId === item.topicId)));
  assert.ok(plan.estimatedMinutes > 0);
  assert.equal(plan.readiness, 0.2);
});

test('the weakest prerequisite wins the Shapley credit and the topic cap', () => {
  const { graph } = buildKnowledgeGraph([
    { id: 'p1', name: 'P1' },
    { id: 'p2', name: 'P2' },
    { id: 'target', name: 'Target', prerequisites: ['p1', 'p2'] },
  ]);
  const plan = prescribeRemediation({
    graph,
    mastery: { p1: 0.2, p2: 0.5, target: 0.1 },
    targetId: 'target',
    maxTopics: 1,
  });
  assert.deepEqual(plan.assigned.map((item) => item.topicId), ['p1']);
  assert.ok(plan.assigned[0].shapley > 0);
  assert.equal(plan.skipped.find((entry) => entry.topicId === 'p2')?.reason.includes('cap'), true);
});

test('topics above the mastery threshold are skipped with a reason', () => {
  const { graph } = buildKnowledgeGraph(NODES);
  const plan = prescribeRemediation({
    graph,
    mastery: { fractions: 0.95, algebra: 0.2, quadratics: 0.9, calculus: 0.1 },
    targetId: 'calculus',
    masteryThreshold: 0.7,
  });
  assert.deepEqual(plan.assigned.map((item) => item.topicId), ['algebra']);
  assert.match(plan.skipped.find((entry) => entry.topicId === 'fractions')?.reason || '', /threshold/);
});

test('remediation is deterministic and uses a teacher item bank when present', () => {
  const { graph } = buildKnowledgeGraph(NODES);
  const input = {
    graph,
    mastery: { fractions: 0.3, algebra: 0.2, quadratics: 0.4 },
    targetId: 'calculus',
    questionsPerTopic: 4,
    itemBank: {
      algebra: [
        { commandTerm: 'recall' as const, prompt: 'Bank A', marks: 1 },
        { commandTerm: 'explain' as const, prompt: 'Bank B', marks: 2 },
        { commandTerm: 'apply' as const, prompt: 'Bank C', marks: 3 },
        { commandTerm: 'connect' as const, prompt: 'Bank D', marks: 2 },
        { commandTerm: 'apply' as const, prompt: 'Bank E', marks: 4 },
      ],
    },
  };
  const first = prescribeRemediation(input);
  const second = prescribeRemediation(input);
  assert.deepEqual(first, second);
  const algebra = first.assigned.find((item) => item.topicId === 'algebra')!;
  assert.equal(algebra.microQuiz.length, 4);
  assert.ok(algebra.microQuiz.every((question) => question.id.startsWith('algebra-bank-')));
});

test('an unknown target is rejected', () => {
  const { graph } = buildKnowledgeGraph(NODES);
  assert.throws(() => prescribeRemediation({ graph, mastery: {}, targetId: 'nope' }), /Unknown target/);
});
