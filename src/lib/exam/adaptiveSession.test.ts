import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createAdaptiveSession,
  createCheckpoint,
  recordHint,
  recordResponse,
  restoreCheckpoint,
  serveNextItem,
  servedItemForStudent,
  suggestScaffold,
  tickSession,
  type AdaptiveBankItem,
  type AdaptiveSessionConfig,
} from './adaptiveSession';
import type { PomdpModel } from '../math/pomdpKnapsack';

const NOW = Date.UTC(2026, 11, 21, 9, 0, 0);

const bank: AdaptiveBankItem[] = Array.from({ length: 24 }, (_, index) => ({
  id: `q${index}`,
  a: 0.8 + (index % 5) * 0.2,
  b: -1.2 + (index % 7) * 0.4,
  c: index % 4 === 0 ? 0.15 : 0.05,
  marks: 2,
  prompt: `Question ${index}`,
  options: ['alpha', 'beta', 'gamma', 'delta'],
  correctOptionIndex: index % 4,
  answerKey: `SECRET-ANSWER-${index}`,
  skills: [index % 3],
  stimulus: index === 0 ? { title: 'Source A', blocks: [{ hash: 'h1', text: 'A short passage.' }] } : undefined,
  diagram: index === 0 ? { kind: 'incline', angleDeg: 30, title: 'Incline' } : undefined,
}));

const scaffoldModel: PomdpModel = {
  states: ['struggling', 'developing', 'secure'],
  actions: ['probe', 'hint', 'verify'],
  transition: {
    probe: [
      [0.8, 0.2, 0],
      [0.1, 0.8, 0.1],
      [0, 0.2, 0.8],
    ],
    hint: [
      [0.6, 0.4, 0],
      [0.05, 0.75, 0.2],
      [0, 0.1, 0.9],
    ],
    verify: [
      [0.5, 0.5, 0],
      [0.1, 0.6, 0.3],
      [0, 0.1, 0.9],
    ],
  },
  observation: {
    probe: [
      [0.85, 0.15, 0],
      [0.1, 0.8, 0.1],
      [0, 0.2, 0.8],
    ],
    hint: [
      [0.6, 0.4, 0],
      [0.2, 0.6, 0.2],
      [0, 0.4, 0.6],
    ],
    verify: [
      [0.7, 0.3, 0],
      [0.1, 0.7, 0.2],
      [0, 0.2, 0.8],
    ],
  },
};

const config: AdaptiveSessionConfig = {
  assessmentId: 'paper-1',
  studentId: 'student-42',
  seed: 'exam-2026',
  items: bank,
  maxItems: 6,
  timeLimitSeconds: 600,
  nowMs: NOW,
};

test('a session is deterministic and starts with a full clock', () => {
  const left = createAdaptiveSession(config);
  const right = createAdaptiveSession(config);
  assert.deepEqual(left, right);
  assert.equal(left.remainingSeconds, 600);
  assert.equal(left.status, 'active');
  assert.deepEqual(left.served, []);
  assert.throws(() => createAdaptiveSession({ ...config, items: [] }), /item bank/);
});

test('served items are student-safe: no answer keys or correct indices anywhere', () => {
  let state = createAdaptiveSession(config);
  const servedIds: string[] = [];
  for (let index = 0; index < 5; index += 1) {
    const result = serveNextItem(state, bank, NOW + index * 1000);
    state = result.state;
    assert.ok(result.item);
    servedIds.push(result.item!.id);
    const safe = JSON.stringify(servedItemForStudent(result.item!, bank));
    assert.ok(!safe.includes('SECRET-ANSWER'), 'answer key leaked');
    assert.ok(!safe.includes('correctOptionIndex'), 'correct option leaked');
    const wire = JSON.stringify(result.item);
    assert.ok(!wire.includes('SECRET-ANSWER'));
    assert.ok(!wire.includes('correctOptionIndex'));
  }
  assert.equal(new Set(servedIds).size, servedIds.length, 'items must not repeat');
});

test('PCG64 fixes option order, diagram geometry and seeds deterministically', () => {
  const first = serveNextItem(createAdaptiveSession(config), bank, NOW);
  const second = serveNextItem(createAdaptiveSession(config), bank, NOW);
  assert.deepEqual(first.item, second.item);
  const item = first.item!;
  assert.deepEqual([...item.optionOrder].sort(), [0, 1, 2, 3]);
  assert.match(item.seedHex, /^[0-9a-f]{1,16}$/);
  assert.match(item.diagramSeed, /^[0-9a-f]{16}$/);

  const withDiagram = serveNextItem(createAdaptiveSession({ ...config, maxItems: 1 }), bank, NOW);
  // q0 carries the stimulus + diagram and is the most informative at theta 0.
  if (withDiagram.item?.id === 'q0') {
    assert.ok(withDiagram.item.diagramSvg.startsWith('<svg'));
    assert.equal(withDiagram.item.stimulus?.title, 'Source A');
  }
  const safe = servedItemForStudent(item, bank) as { options: Array<{ text: string; originalIndex: number }> };
  assert.deepEqual(safe.options.map((option) => option.originalIndex), item.optionOrder);
});

test('responses refit theta, update Glicko and reject duplicates', () => {
  const session = createAdaptiveSession(config);
  const served = serveNextItem(session, bank, NOW).state;
  const itemId = served.served[0].id;
  const before = served.glicko.rd;
  const answered = recordResponse(served, bank, itemId, { correct: true, score: 1, nowMs: NOW + 5000 });
  assert.equal(answered.accepted, true);
  assert.equal(answered.state.responses.length, 1);
  assert.ok(answered.state.theta > 0, `theta ${answered.state.theta}`);
  assert.ok(answered.state.glicko.rd < before);
  assert.ok(answered.state.glicko.rating > 1500);

  const duplicate = recordResponse(answered.state, bank, itemId, { correct: false });
  assert.equal(duplicate.accepted, false);
  assert.match(duplicate.reason || '', /already answered/);
  const unseen = recordResponse(answered.state, bank, 'never-served', { correct: true });
  assert.equal(unseen.accepted, false);
});

test('checkpoints restore the timer, PCG64 stream, rendered SVG and theta byte-for-byte', async () => {
  let state = createAdaptiveSession(config);
  for (let index = 0; index < 3; index += 1) {
    state = serveNextItem(state, bank, NOW + index * 1000).state;
    state = recordResponse(state, bank, state.served[index].id, { correct: index !== 1, nowMs: NOW + index * 1000 + 500 }).state;
  }
  const checkpoint = await createCheckpoint(state);
  const restored = await restoreCheckpoint(checkpoint);
  assert.equal(restored.ok, true);
  assert.deepEqual(restored.state, state);

  // The PCG64 stream must continue identically after a restore.
  const nextOriginal = serveNextItem(state, bank, NOW + 4000);
  const nextRestored = serveNextItem(restored.state!, bank, NOW + 4000);
  assert.deepEqual(nextRestored.item, nextOriginal.item);
  assert.deepEqual(nextRestored.state.served, nextOriginal.state.served);

  const tampered = JSON.parse(checkpoint);
  tampered.state.theta = 5;
  const rejected = await restoreCheckpoint(JSON.stringify(tampered));
  assert.equal(rejected.ok, false);
  assert.match(rejected.reason || '', /hash/);
  assert.equal((await restoreCheckpoint('{oops')).ok, false);
});

test('the timer advances, auto-submits and blocks further serving', () => {
  const state = createAdaptiveSession(config);
  const ticked = tickSession(state, NOW + 120_000);
  assert.equal(ticked.remainingSeconds, 480);
  assert.equal(ticked.status, 'active');
  const expired = tickSession(ticked, NOW + 900_000);
  assert.equal(expired.remainingSeconds, 0);
  assert.equal(expired.status, 'submitted');
  const blocked = serveNextItem(expired, bank, NOW + 900_001);
  assert.equal(blocked.item, null);
  assert.match(blocked.reason || '', /submitted/);
});

test('the session respects its item cap', () => {
  let state = createAdaptiveSession({ ...config, maxItems: 2 });
  state = serveNextItem(state, bank, NOW).state;
  state = serveNextItem(state, bank, NOW + 1000).state;
  const capped = serveNextItem(state, bank, NOW + 2000);
  assert.equal(capped.item, null);
  assert.match(capped.reason || '', /planned item/);
});

test('POMDP scaffolding recommends an action and records hints', () => {
  const state = createAdaptiveSession(config);
  const suggestion = suggestScaffold(state, scaffoldModel);
  assert.ok(['probe', 'hint', 'verify'].includes(suggestion.action));
  assert.ok(Math.abs(suggestion.belief.reduce((sum, value) => sum + value, 0) - 1) < 1e-3);
  assert.ok(suggestion.scores.length === 3);
  const hinted = recordHint(state, 'q0', suggestion.action, NOW + 10);
  assert.equal(hinted.hints[0].action, suggestion.action);
  assert.equal(hinted.hints[0].itemId, 'q0');
});

test('subject-aware sessions start at the subject prior and checkpoint it', async () => {
  let state = createAdaptiveSession({ ...config, subject: 'Mathematics' });
  assert.equal(state.subject, 'Mathematics');
  assert.ok(Math.abs(state.theta - 0.1) < 1e-9, `theta ${state.theta}`);

  const served = serveNextItem(state, bank, NOW);
  state = served.state;
  assert.ok(served.item);
  assert.equal(new Set(state.served.map((entry) => entry.id)).size, state.served.length);

  const answered = recordResponse(state, bank, state.served[0].id, { correct: true, nowMs: NOW + 1000 });
  assert.equal(answered.accepted, true);
  assert.ok(answered.state.theta > state.theta, `${answered.state.theta} should exceed ${state.theta}`);

  const checkpoint = await createCheckpoint(answered.state);
  const restored = await restoreCheckpoint(checkpoint);
  assert.equal(restored.ok, true);
  assert.equal(restored.state!.subject, 'Mathematics');
  assert.deepEqual(restored.state, answered.state);

  const language = createAdaptiveSession({ ...config, subject: 'English Language' });
  assert.equal(language.subject, 'English Language');
  const languageNext = serveNextItem(language, bank, NOW);
  assert.ok(languageNext.item);
});
