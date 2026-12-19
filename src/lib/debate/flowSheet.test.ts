import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addFlowNode,
  buildClashGroups,
  childrenOf,
  createFlowSheet,
  detectDroppedArguments,
  impactWeight,
  isAnswered,
  linkRebuttal,
  removeFlowNode,
} from './flowSheet.ts';

function claim(sheet: any, overrides: Record<string, unknown> = {}) {
  return addFlowNode(sheet, {
    speechId: 'bp-pm',
    speechOrder: 1,
    teamId: 'og',
    side: 'proposition',
    kind: 'claim',
    text: 'AI regulation should be international.',
    ...overrides,
  } as any);
}

test('claims without an opposing rebuttal are dropped', () => {
  let sheet = createFlowSheet('round-1');
  const { sheet: withClaim, node } = claim(sheet);
  assert.equal(detectDroppedArguments(withClaim).length, 1);
  assert.equal(detectDroppedArguments(withClaim)[0].node.id, node.id);

  const rebuttal = addFlowNode(withClaim, {
    speechId: 'bp-lo',
    speechOrder: 2,
    teamId: 'oo',
    side: 'opposition',
    kind: 'rebuttal',
    text: 'National regulators move faster.',
    targetId: node.id,
  });
  assert.equal(detectDroppedArguments(rebuttal.sheet).length, 0);
  assert.equal(isAnswered(rebuttal.sheet, node.id), true);
});

test('the dropped radar respects the upToSpeechOrder cutoff', () => {
  let sheet = createFlowSheet('round-1');
  const { sheet: withClaim, node } = claim(sheet, { speechOrder: 5 });
  const rebuttal = addFlowNode(withClaim, {
    speechId: 'bp-ow',
    speechOrder: 8,
    teamId: 'co',
    side: 'opposition',
    kind: 'rebuttal',
    text: 'Late answer.',
    targetId: node.id,
  });
  assert.equal(detectDroppedArguments(rebuttal.sheet, { upToSpeechOrder: 7 }).length, 1);
  assert.equal(detectDroppedArguments(rebuttal.sheet, { upToSpeechOrder: 8 }).length, 0);
});

test('same-side responses do not count as answers', () => {
  let sheet = createFlowSheet('round-1');
  const { sheet: withClaim, node } = claim(sheet);
  const ownSide = addFlowNode(withClaim, {
    speechId: 'bp-dpm',
    speechOrder: 3,
    teamId: 'og',
    side: 'proposition',
    kind: 'response',
    text: 'Extend the argument.',
    targetId: node.id,
  });
  assert.equal(isAnswered(ownSide.sheet, node.id), false);
});

test('linking a rebuttal sets its target and clash groups reflect the status', () => {
  let sheet = createFlowSheet('round-1');
  const { sheet: withClaim, node } = claim(sheet);
  const rebuttal = addFlowNode(withClaim, {
    speechId: 'bp-lo',
    speechOrder: 2,
    teamId: 'oo',
    side: 'opposition',
    kind: 'rebuttal',
    text: 'Regulators are slow.',
  });
  sheet = linkRebuttal(rebuttal.sheet, rebuttal.node.id, node.id);
  assert.equal(sheet.nodes.find((item) => item.id === rebuttal.node.id)?.targetId, node.id);

  const groups = buildClashGroups(sheet);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].status, 'answered');
  assert.equal(groups[0].rebuttals.length, 1);
});

test('children, impact weight and cascading removal', () => {
  let sheet = createFlowSheet('round-1');
  const { sheet: withClaim, node } = claim(sheet);
  const impact = addFlowNode(withClaim, {
    speechId: 'bp-pm',
    speechOrder: 1,
    teamId: 'og',
    side: 'proposition',
    kind: 'impact',
    text: 'Millions of students gain access.',
    parentId: node.id,
  });
  const weigh = addFlowNode(impact.sheet, {
    speechId: 'bp-pm',
    speechOrder: 1,
    teamId: 'og',
    side: 'proposition',
    kind: 'weigh',
    text: 'Magnitude outweighs probability.',
    parentId: node.id,
  });
  assert.equal(childrenOf(weigh.sheet, node.id).length, 2);
  assert.equal(impactWeight(weigh.sheet, node.id), 3);

  const removed = removeFlowNode(weigh.sheet, node.id);
  assert.equal(removed.nodes.length, 0);
});
