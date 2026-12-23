import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTeacherOverview,
  selectAdaptiveItem,
  toStudentSession,
  updateAbilityPosterior,
  type AdaptiveItemRecord,
  type AdaptiveSessionRecord,
} from './adaptivePractice.ts';

const item = (overrides: Partial<AdaptiveItemRecord> = {}): AdaptiveItemRecord => ({
  itemId: 'item_1',
  assessmentId: 'paper_1',
  topic: 'Thermodynamics',
  promptText: 'Which law balances energy?',
  options: ['First', 'Second', 'Third', 'Zeroth'],
  correctOptionIndex: 0,
  a1: 1.4,
  a2: 0.6,
  d: -0.2,
  c: 0.2,
  exposureRate: 0.5,
  exposureCount: 10,
  maxExposureCount: 40,
  driftFlag: 'stable',
  etsDifGrade: 'A',
  quarantined: false,
  ...overrides,
});

const session = (overrides: Partial<AdaptiveSessionRecord> = {}): AdaptiveSessionRecord => ({
  id: 'session_1',
  ownerUid: 'student_1',
  assessmentId: 'paper_1',
  status: 'in_progress',
  maxItems: 8,
  theta1: 0,
  theta2: 0,
  covariance: [
    [1, 0],
    [0, 1],
  ],
  answeredItemIds: [],
  currentItemId: 'item_1',
  ...overrides,
});

test('a correct response raises ability along the item direction and shrinks uncertainty', () => {
  const posterior = updateAbilityPosterior({
    theta: [0, 0],
    covariance: [
      [1, 0],
      [0, 1],
    ],
    item: item(),
    score: 1,
  });
  assert.ok(posterior.theta[0] > 0);
  assert.ok(posterior.theta[1] > 0);
  assert.ok(posterior.covariance[0][0] + posterior.covariance[1][1] < 2);
  const mass = posterior.posterior.reduce((sum, node) => sum + node.weight, 0);
  assert.ok(Math.abs(mass - 1) < 1e-9);
});

test('a wrong response lowers ability while still shrinking uncertainty', () => {
  const posterior = updateAbilityPosterior({
    theta: [0, 0],
    covariance: [
      [1, 0],
      [0, 1],
    ],
    item: item(),
    score: 0,
  });
  assert.ok(posterior.theta[0] < 0);
  assert.ok(posterior.covariance[0][0] < 1);
});

test('student session projection leaks no psychometric or governance fields', () => {
  const dto = toStudentSession(session({ theta1: 0.9, theta2: -0.4 }), item());
  const serialized = JSON.stringify(dto);
  for (const forbidden of ['a1', 'a2', '"d"', '"c"', 'exposure', 'drift', 'etsDif', 'quarantine', 'covariance', 'theta', '1.4', '0.6']) {
    assert.ok(!serialized.includes(forbidden), `student DTO leaked ${forbidden}`);
  }
  assert.equal(dto.currentItem?.itemId, 'item_1');
  assert.ok(dto.masteryBands.conceptualMasteryPct > dto.masteryBands.analyticalMasteryPct);
  assert.ok(dto.masteryBands.confidencePct >= 15 && dto.masteryBands.confidencePct <= 98);
});

test('item selection skips administered items and honours topic caps and exposure', () => {
  const pool = [
    item({ itemId: 'a1', topic: 'A', a1: 2.4 }),
    item({ itemId: 'a2', topic: 'A', a1: 2.2 }),
    item({ itemId: 'b1', topic: 'B', a1: 0.9 }),
  ];
  const selection = selectAdaptiveItem({
    pool,
    theta: [0, 0],
    covariance: [
      [1, 0],
      [0, 1],
    ],
    answeredItemIds: ['a1'],
    topicQuotas: [{ topic: 'A', max: 1 }],
  });
  assert.equal(selection.item?.id, 'b1');

  const exposureGated = selectAdaptiveItem({
    pool,
    theta: [0, 0],
    covariance: [
      [1, 0],
      [0, 1],
    ],
    answeredItemIds: [],
    exposure: { a1: { selected: 9, administered: 9 }, a2: { selected: 9, administered: 9 } },
    maxExposure: 0.3,
    random: () => 0.99,
  });
  assert.equal(exposureGated.item?.id, 'b1');
});

test('teacher overview aggregates ability and exposure without student identifiers beyond session ids', () => {
  const overview = buildTeacherOverview(
    'paper_1',
    [session({ id: 's1', theta1: 1, theta2: 0, answeredItemIds: ['a'] }), session({ id: 's2', theta1: -1, theta2: 0.5 })],
    [item(), item({ itemId: 'item_2', quarantined: true, etsDifGrade: 'C' })],
  );
  assert.equal(overview.sessions, 2);
  assert.deepEqual(overview.meanAbility, [0, 0.25]);
  assert.equal(overview.itemExposure.length, 2);
  assert.equal(overview.itemExposure[1].quarantined, true);
});
