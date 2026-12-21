import test from 'node:test';
import assert from 'node:assert/strict';
import { createPcg64 } from '../math/pcg64.ts';
import {
  bankPriorFromExemplars,
  buildSemanticIndex,
  cosineSimilarity,
  embedExemplar,
  emptyBankPrior,
  l2Normalize,
  parseBankPrior,
  parseSemanticIndex,
  posteriorLogProbability,
  rankBankExemplars,
  sampleBankTarget,
  selectMmrAnchors,
  serializeBankPrior,
  serializeSemanticIndex,
  tuplePosteriorMass,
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

test('embeddings are deterministic unit vectors with clamped dimensions', () => {
  const first = embedExemplar(APPROVED);
  assert.deepEqual(first, embedExemplar(APPROVED));
  assert.equal(first.length, 32);
  const norm = Math.sqrt(first.reduce((sum, value) => sum + value * value, 0));
  assert.ok(Math.abs(norm - 1) < 1e-9);
  assert.equal(embedExemplar(APPROVED, 1).length, 8);
  assert.equal(embedExemplar(APPROVED, 1000).length, 128);
  assert.equal(embedExemplar(APPROVED, 12.4).length, 12);

  assert.deepEqual(l2Normalize([0, 0, 0]), [1, 0, 0]);
  assert.deepEqual(l2Normalize([Number.NaN, Number.POSITIVE_INFINITY, 2]), [1, 0, 0]);
  assert.deepEqual(l2Normalize([]), []);
  assert.deepEqual(l2Normalize([3, 4]), [0.6, 0.8]);
});

test('different topics are less similar than identical ones', () => {
  const osmosis = embedExemplar(APPROVED);
  const diffusion = embedExemplar({ ...APPROVED, id: 'ex-2', topic: 'Diffusion' });
  assert.equal(cosineSimilarity(osmosis, osmosis), 1);
  assert.ok(cosineSimilarity(osmosis, diffusion) < 1);
  assert.equal(cosineSimilarity([1, 2], [1, 2, 3]), 0);
  assert.equal(cosineSimilarity([], []), 0);
  assert.equal(cosineSimilarity([0, 0], [1, 1]), 0);
});

test('posterior mass and log-probability increase after observing the exemplar', () => {
  const target = approved('q', { topic: 'Osmosis', commandTerm: 'Explain', marks: 4, difficulty: 3 });
  const prior = bankPriorFromExemplars([
    approved('a', { topic: 'Diffusion', commandTerm: 'Analyse', marks: 8, difficulty: 5 }),
    approved('b', { topic: 'Geometry', commandTerm: 'Calculate', marks: 2, difficulty: 1 }),
  ]);
  const updated = updateBankPrior(prior, target);
  assert.ok(posteriorLogProbability(updated, target) > posteriorLogProbability(prior, target));
  assert.ok(tuplePosteriorMass(updated, target) > tuplePosteriorMass(prior, target));
  const mass = tuplePosteriorMass(prior, target);
  assert.ok(Number.isFinite(mass));
  assert.ok(mass >= 0 && mass <= 1);
});

test('the semantic centroid shifts toward a newly observed exemplar', () => {
  const before = [
    approved('a', { topic: 'Algebra', commandTerm: 'Solve', marks: 2, difficulty: 2 }),
    approved('b', { topic: 'Geometry', commandTerm: 'Prove', marks: 8, difficulty: 4 }),
  ];
  const target = approved('q', { topic: 'Photosynthesis', commandTerm: 'Explain', marks: 6, difficulty: 3 });
  const indexBefore = buildSemanticIndex(before, 32);
  const indexAfter = buildSemanticIndex([...before, target], 32);
  const vector = embedExemplar(target, 32);
  assert.ok(
    cosineSimilarity(indexAfter.centroid, vector) > cosineSimilarity(indexBefore.centroid, vector),
  );
});

test('MMR anchors require consent and stay deterministic and approved', () => {
  const target = { topic: 'Osmosis', difficulty: 3, commandTerm: 'Explain', marks: 4 };
  const prior = bankPriorFromExemplars([approved('anchor-a', target)]);
  const exemplars = [
    approved('anchor-a', target),
    approved('anchor-b', { topic: 'Diffusion', commandTerm: 'Analyse', marks: 6, difficulty: 4 }),
    { ...approved('pending', { topic: 'Osmosis' }), approved: false },
  ];
  assert.deepEqual(selectMmrAnchors({ prior, exemplars, target, consent: false }), []);

  const first = selectMmrAnchors({ prior, exemplars, target, consent: true, k: 2 });
  const second = selectMmrAnchors({ prior, exemplars, target, consent: true, k: 2 });
  assert.deepEqual(first, second);
  assert.equal(first.length, 2);
  assert.equal(new Set(first.map((exemplar) => exemplar.id)).size, 2);
  assert.ok(first.every((exemplar) => exemplar.approved));
  assert.ok(!first.some((exemplar) => exemplar.id === 'pending'));
  assert.deepEqual(selectMmrAnchors({ prior, exemplars, target, consent: true, k: 0 }), []);
  assert.equal(selectMmrAnchors({ prior, exemplars, target, consent: true, k: 99 }).length, 2);

  const index = buildSemanticIndex(exemplars, 32);
  assert.deepEqual(selectMmrAnchors({ prior, exemplars, target, consent: true, k: 2, index }), first);
});

test('lambda = 1 prefers the on-target exemplar', () => {
  const target = { topic: 'Osmosis', difficulty: 3, commandTerm: 'Explain', marks: 4 };
  const onTarget = approved('on', target);
  const offTarget = approved('off', {
    topic: 'Macroeconomics',
    commandTerm: 'Evaluate',
    marks: 12,
    difficulty: 9,
  });
  const selected = selectMmrAnchors({
    prior: emptyBankPrior(),
    exemplars: [offTarget, onTarget],
    target,
    consent: true,
    k: 1,
    lambda: 1,
  });
  assert.deepEqual(selected.map((exemplar) => exemplar.id), ['on']);
});

test('semantic index serialization round-trips and parses defensively', () => {
  const index = buildSemanticIndex([approved('a'), approved('b', { topic: 'Diffusion' })], 16);
  assert.deepEqual(parseSemanticIndex(serializeSemanticIndex(index)), index);
  assert.deepEqual(
    parseSemanticIndex(serializeSemanticIndex(buildSemanticIndex([], 16))),
    buildSemanticIndex([], 16),
  );
  assert.deepEqual(parseSemanticIndex('{not json'), { dimensions: 32, vectors: {}, centroid: [] });
  assert.doesNotThrow(() => parseSemanticIndex('x'.repeat(1_000_000)));

  const hostile = {
    dimensions: 9999,
    vectors: Object.fromEntries(
      Array.from({ length: 1000 }, (_, entry) => [
        `id-${entry}-${'y'.repeat(500)}`,
        [Number.NaN, Number.POSITIVE_INFINITY, 1, 2],
      ]),
    ),
    centroid: [Number.NaN, 1e300],
  };
  const parsed = parseSemanticIndex(hostile);
  assert.equal(parsed.dimensions, 128);
  assert.ok(Object.keys(parsed.vectors).length <= 400);
  assert.ok(Object.keys(parsed.vectors).every((key) => key.length <= 120));
  assert.ok(
    Object.values(parsed.vectors).every(
      (vector) => vector.length <= 128 && vector.every(Number.isFinite),
    ),
  );
  assert.ok(parsed.centroid.length <= 128 && parsed.centroid.every(Number.isFinite));
});
