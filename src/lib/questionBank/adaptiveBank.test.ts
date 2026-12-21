import test from 'node:test';
import assert from 'node:assert/strict';
import { createPcg64 } from '../math/pcg64.ts';
import {
  bankPriorFromExemplars,
  emptyBankPrior,
  parseBankPrior,
  rankBankExemplars,
  sampleBankTarget,
  serializeBankPrior,
  updateBankPrior,
  type BankExemplar,
} from './adaptiveBank.ts';

const APPROVED: BankExemplar = {
  id: 'ex-1',
  topic: 'Osmosis',
  difficulty: 3,
  commandTerm: 'Explain',
  marks: 4,
  approved: true,
};

function approved(id: string, overrides: Partial<BankExemplar> = {}): BankExemplar {
  return { ...APPROVED, id, ...overrides };
}

function rngFrom(seed: string): () => number {
  const generator = createPcg64(seed, 7);
  return () => generator.next();
}

test('an empty prior has no mass', () => {
  assert.deepEqual(emptyBankPrior(), {
    topics: {},
    difficulties: {},
    commandTerms: {},
    marks: {},
    total: 0,
  });
});

test('posterior updates are immutable, weighted and gated on approval', () => {
  const base = emptyBankPrior();
  const pending = updateBankPrior(base, { ...APPROVED, approved: false }, 5);
  assert.deepEqual(pending, base);
  assert.notEqual(pending, base);

  const once = updateBankPrior(base, APPROVED);
  assert.deepEqual(base, emptyBankPrior());
  assert.equal(once.total, 1);
  assert.equal(once.topics.osmosis, 1);
  assert.equal(once.difficulties['3.0'], 1);
  assert.equal(once.commandTerms.explain, 1);
  assert.equal(once.marks['4'], 1);

  const weighted = updateBankPrior(once, APPROVED, 2.5);
  assert.equal(weighted.total, 3.5);
  assert.equal(weighted.topics.osmosis, 3.5);
  assert.equal(once.topics.osmosis, 1);
});

test('every dimension stays normalized against the prior total', () => {
  let prior = emptyBankPrior();
  const exemplars = [
    approved('a'),
    approved('b', { topic: 'Diffusion', marks: 6 }),
    approved('c', { commandTerm: 'Analyse', difficulty: 7 }),
  ];
  for (const exemplar of exemplars) prior = updateBankPrior(prior, exemplar, 2);
  for (const bucket of [prior.topics, prior.difficulties, prior.commandTerms, prior.marks]) {
    const sum = Object.values(bucket).reduce((total, value) => total + value, 0);
    assert.equal(sum, prior.total);
  }
});

test('building from exemplars equals sequential updates and skips unapproved ones', () => {
  const exemplars = [
    approved('a'),
    { ...APPROVED, id: 'pending', approved: false, topic: 'Ignored' },
    approved('b', { marks: 8 }),
  ];
  const sequential = exemplars.reduce((prior, exemplar) => updateBankPrior(prior, exemplar), emptyBankPrior());
  assert.deepEqual(bankPriorFromExemplars(exemplars), sequential);
  assert.equal(bankPriorFromExemplars(exemplars).topics.ignored, undefined);
});

test('sampling is deterministic for one rng stream and stays inside the posterior', () => {
  const prior = bankPriorFromExemplars([
    approved('a'),
    approved('b', { topic: 'Diffusion' }),
    approved('c', { topic: 'Diffusion' }),
  ]);
  const run = () => {
    const rng = rngFrom('sample-seed');
    return [sampleBankTarget(prior, rng), sampleBankTarget(prior, rng)];
  };
  assert.deepEqual(run(), run());

  const target = run()[0];
  assert.ok(Object.prototype.hasOwnProperty.call(prior.topics, target.topic));
  assert.ok(Object.prototype.hasOwnProperty.call(prior.difficulties, target.difficulty.toFixed(1)));
  assert.ok(Object.prototype.hasOwnProperty.call(prior.commandTerms, target.commandTerm));
  assert.ok(Object.prototype.hasOwnProperty.call(prior.marks, String(target.marks)));

  const emptyRng = createPcg64('empty');
  assert.deepEqual(sampleBankTarget(emptyBankPrior(), () => emptyRng.next()), {
    topic: 'general',
    difficulty: 3,
    commandTerm: 'explain',
    marks: 4,
  });
});

test('ranking keeps approved exemplars and orders by posterior closeness with id tie-breaks', () => {
  const prior = bankPriorFromExemplars([
    approved('a', { topic: 'Algebra', commandTerm: 'Solve', marks: 2 }),
    approved('b', { topic: 'Algebra', commandTerm: 'Solve', marks: 2 }),
    approved('c', { topic: 'Geometry', commandTerm: 'Prove', marks: 8 }),
  ]);
  const pending: BankExemplar = { ...APPROVED, id: 'z', approved: false };
  const ranked = rankBankExemplars(prior, [
    approved('c2', { topic: 'Geometry', commandTerm: 'Prove', marks: 8 }),
    approved('b2', { topic: 'Algebra', commandTerm: 'Solve', marks: 2 }),
    approved('a2', { topic: 'Algebra', commandTerm: 'Solve', marks: 2 }),
    pending,
  ]);
  assert.deepEqual(ranked.map((exemplar) => exemplar.id), ['a2', 'b2', 'c2']);
  assert.equal(rankBankExemplars(prior, ranked, 0).length, 0);
  assert.equal(rankBankExemplars(prior, ranked, 2).length, 2);
});

test('serialization round-trips and parsing is defensive and bounded', () => {
  const prior = bankPriorFromExemplars([approved('a'), approved('b', { topic: 'Diffusion' })]);
  assert.deepEqual(parseBankPrior(serializeBankPrior(prior)), prior);

  assert.deepEqual(parseBankPrior('{not json'), emptyBankPrior());
  assert.deepEqual(parseBankPrior(null), emptyBankPrior());
  assert.deepEqual(parseBankPrior(42), emptyBankPrior());
  assert.doesNotThrow(() => parseBankPrior('x'.repeat(1_000_000)));

  const hostile: Record<string, unknown> = { topics: {}, total: -1 };
  const hostileTopics = hostile.topics as Record<string, number>;
  for (let index = 0; index < 5000; index += 1) hostileTopics[`topic-${index}-${'x'.repeat(500)}`] = index + 1;
  const parsed = parseBankPrior(hostile);
  assert.ok(Object.keys(parsed.topics).length <= 400);
  assert.ok(Object.keys(parsed.topics).every((key) => key.length <= 80));
  assert.ok(Object.values(parsed.topics).every((value) => value >= 0));
  assert.equal(
    parsed.total,
    Object.values(parsed.topics).reduce((sum, value) => sum + value, 0),
  );
});
