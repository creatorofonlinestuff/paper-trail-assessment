import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPrerequisiteGraph,
  findRootCause,
  observeCoupledResponse,
  updateBktMastery,
  type PrerequisiteTopicNode,
} from './bktPrerequisiteGraph';

function nodes(overrides: Partial<Record<string, Partial<PrerequisiteTopicNode>>> = {}): PrerequisiteTopicNode[] {
  const base: PrerequisiteTopicNode[] = [
    { topicId: 'A', title: 'Foundations', prerequisiteTopicIds: [], mastery: 0.4 },
    { topicId: 'B', title: 'Forces', prerequisiteTopicIds: ['A'], mastery: 0.9 },
    { topicId: 'C', title: 'Waves', prerequisiteTopicIds: ['B'], mastery: 0.8 },
  ];
  return base.map((node) => ({ ...node, ...(overrides[node.topicId] ?? {}) }));
}

test('the graph orders a DAG and ignores missing prerequisites', () => {
  const graph = buildPrerequisiteGraph([
    ...nodes(),
    { topicId: 'D', title: 'Optics', prerequisiteTopicIds: ['missing', 'C'], mastery: 0.5 },
  ]);
  assert.deepEqual(graph.order, ['A', 'B', 'C', 'D']);
  assert.deepEqual(graph.parents.get('D'), ['C']);
  assert.deepEqual(graph.missingPrerequisiteIds, ['missing']);
  assert.deepEqual(graph.cycles, []);
});

test('a cycle is reported and never loops the propagation', () => {
  const cyclic = [
    { topicId: 'X', title: 'X', prerequisiteTopicIds: ['Y'], mastery: 0.5 },
    { topicId: 'Y', title: 'Y', prerequisiteTopicIds: ['X'], mastery: 0.5 },
  ];
  const graph = buildPrerequisiteGraph(cyclic);
  assert.ok(graph.cycles.length >= 1);
  assert.deepEqual(graph.order.sort(), ['X', 'Y']);
  const posteriors = observeCoupledResponse({ nodes: cyclic, topicId: 'X', correct: false });
  assert.equal(posteriors.length, 2);
});

test('a response updates BKT in the expected direction', () => {
  const raised = updateBktMastery(0.5, true);
  const lowered = updateBktMastery(0.5, false);
  assert.ok(raised > 0.5);
  assert.ok(lowered < 0.5);
  assert.ok(raised <= 0.999);
  assert.ok(lowered >= 0.001);
});

test('a miss pulls low ancestors down but a correct answer never inflates them', () => {
  const missNodes = nodes({ A: { mastery: 0.6 }, B: { mastery: 0.5 }, C: { mastery: 0.4 } });
  const missed = observeCoupledResponse({ nodes: missNodes, topicId: 'C', correct: false, coupling: 0.6 });
  const aAfterMiss = missed.find((entry) => entry.topicId === 'A')!;
  assert.ok(aAfterMiss.posteriorMastery < aAfterMiss.priorMastery);
  assert.equal(aAfterMiss.evidenceFrom, 'B');

  const hitNodes = nodes({ A: { mastery: 0.6 }, B: { mastery: 0.5 }, C: { mastery: 0.4 } });
  const hit = observeCoupledResponse({ nodes: hitNodes, topicId: 'C', correct: true, coupling: 0.6 });
  assert.equal(hit.find((entry) => entry.topicId === 'A')!.posteriorMastery, 0.6);
  assert.equal(hit.find((entry) => entry.topicId === 'B')!.posteriorMastery, 0.5);
});

test('an unknown topic produces no posterior', () => {
  assert.deepEqual(observeCoupledResponse({ nodes: nodes(), topicId: 'nope', correct: false }), []);
});

test('the root cause is the weakest ancestor with a path back to the topic', () => {
  const finding = findRootCause({ nodes: nodes(), topicId: 'C' });
  assert.equal(finding?.topicId, 'A');
  assert.deepEqual(finding?.path, ['A', 'B', 'C']);
  assert.equal(finding?.mastery, 0.4);
});

test('no root cause is reported when every ancestor is above the threshold', () => {
  const finding = findRootCause({
    nodes: nodes({ A: { mastery: 0.9 }, B: { mastery: 0.85 } }),
    topicId: 'C',
    threshold: 0.65,
  });
  assert.equal(finding, null);
});

test('ties prefer the deeper ancestor and then the id', () => {
  const finding = findRootCause({
    nodes: nodes({ A: { mastery: 0.5 }, B: { mastery: 0.5 } }),
    topicId: 'C',
  });
  assert.equal(finding?.topicId, 'A');
});
