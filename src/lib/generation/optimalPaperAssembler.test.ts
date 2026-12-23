import test from 'node:test';
import assert from 'node:assert/strict';
import { toHundredths } from '../grading/exactMarks.ts';
import {
  assembleOptimalPaper,
  itemSimilarity,
  selectionInformation,
  textSimilarity,
  type AssemblerConstraints,
  type CandidateItem,
} from './optimalPaperAssembler.ts';

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TOPICS = ['algebra', 'geometry', 'data', 'proof'];
const OBJECTIVES = ['AO1', 'AO2', 'AO3'];
const PHRASES = [
  'solve the linear equation step by step',
  'sketch the triangle and label every side',
  'interpret the frequency table carefully',
  'prove the statement by induction',
  'calculate the gradient of the curve',
  'explain why the median changes',
  'construct a circle through three points',
  'compare the two distributions',
  'find the probability of the event',
  'derive the quadratic formula',
  'estimate the area under the graph',
  'justify each transformation',
  'simplify the algebraic fraction',
  'draw a bar chart from the tally',
  'use the sine rule in the triangle',
  'test the hypothesis with the data',
];

function makePool(size: number, seed: number): CandidateItem[] {
  const random = mulberry32(seed);
  return Array.from({ length: size }, (_value, index) => ({
    id: `item-${String(index).padStart(2, '0')}`,
    marks: [0.5, 1, 2, 3, 4, 6][Math.floor(random() * 6)],
    information: Math.round((0.2 + random() * 3) * 1000) / 1000,
    topic: TOPICS[Math.floor(random() * TOPICS.length)],
    objective: OBJECTIVES[Math.floor(random() * OBJECTIVES.length)],
    text: PHRASES[index % PHRASES.length],
  }));
}

function combinations(total: number, choose: number): number[][] {
  const result: number[][] = [];
  const walk = (start: number, picked: number[]) => {
    if (picked.length === choose) {
      result.push(picked.slice());
      return;
    }
    for (let index = start; index < total; index += 1) {
      picked.push(index);
      walk(index + 1, picked);
      picked.pop();
    }
  };
  walk(0, []);
  return result;
}

/** Independent exhaustive reference: every constraint checked from scratch. */
function bruteForce(pool: CandidateItem[], constraints: AssemblerConstraints): { feasible: boolean; bestInfo: number; best: CandidateItem[] } {
  const targetMarks = toHundredths(constraints.targetMarks);
  const targetCount = Math.floor(constraints.targetCount);
  const threshold = constraints.similarityThreshold ?? 0.82;
  const required = new Set(constraints.mustInclude ?? []);
  const excluded = new Set(constraints.exclude ?? []);
  const usable = pool.filter((item) => !excluded.has(item.id));
  const objectives = constraints.objectiveQuotas ?? [];
  const topics = constraints.topicBounds ?? [];
  const maxPerTopic = constraints.maxPerTopic ?? Number.POSITIVE_INFINITY;
  let bestInfo = -1;
  let best: CandidateItem[] = [];
  for (const indexes of combinations(usable.length, targetCount)) {
    const picked = indexes.map((index) => usable[index]);
    if (picked.reduce((sum, item) => sum + toHundredths(item.marks), 0) !== targetMarks) continue;
    if (![...required].every((id) => picked.some((item) => item.id === id))) continue;
    let duplicate = false;
    for (let i = 0; i < picked.length && !duplicate; i += 1) {
      for (let j = i + 1; j < picked.length; j += 1) {
        if (itemSimilarity(picked[i], picked[j]) >= threshold) {
          duplicate = true;
          break;
        }
      }
    }
    if (duplicate) continue;
    let quotaOk = true;
    for (const quota of objectives) {
      const count = picked.filter((item) => item.objective === quota.key).length;
      if (quota.min != null && count < quota.min) quotaOk = false;
      if (quota.max != null && count > quota.max) quotaOk = false;
    }
    for (const bound of topics) {
      const count = picked.filter((item) => item.topic === bound.key).length;
      if (bound.min != null && count < bound.min) quotaOk = false;
      if (bound.max != null && count > bound.max) quotaOk = false;
    }
    for (const topic of TOPICS) {
      if (picked.filter((item) => item.topic === topic).length > maxPerTopic) quotaOk = false;
    }
    if (!quotaOk) continue;
    const info = picked.reduce((sum, item) => sum + item.information, 0);
    if (info > bestInfo) {
      bestInfo = info;
      best = picked;
    }
  }
  return { feasible: bestInfo >= 0, bestInfo, best };
}

test('similarity is bounded, symmetric and high for paraphrases', () => {
  assert.equal(textSimilarity('prove the statement by induction', 'prove the statement by induction'), 1);
  assert.equal(textSimilarity('', 'anything'), 0);
  const near = textSimilarity('solve the linear equation', 'solve a linear equation');
  const far = textSimilarity('solve the linear equation', 'sketch the triangle');
  assert.ok(near > far);
  assert.ok(near > 0.6 && far < 0.2);
  assert.equal(
    itemSimilarity({ id: 'a', marks: 1, information: 1, text: 'compare the two distributions' },
      { id: 'b', marks: 1, information: 1, text: 'compare the two distributions' }),
    1,
  );
  assert.ok(selectionInformation([{ id: 'a', marks: 1, information: 2 }, { id: 'b', marks: 1, information: 3 }]) === 5);
});

test('the assembler is exactly optimal against exhaustive search on random pools', () => {
  for (const seed of [7, 21, 99, 1234, 8765]) {
    const pool = makePool(12, seed);
    const targetCount = 4;
    const targetMarks = pool.slice(0, 4).reduce((sum, item) => sum + item.marks, 0);
    const constraints: AssemblerConstraints = {
      targetCount,
      targetMarks,
      objectiveQuotas: [{ key: 'AO1', min: 1 }, { key: 'AO3', max: 2 }],
      topicBounds: [{ key: 'algebra', min: 1 }],
      similarityThreshold: 0.9,
    };
    const expected = bruteForce(pool, constraints);
    const result = assembleOptimalPaper(pool, constraints);
    assert.equal(result.feasible, expected.feasible, `seed ${seed}`);
    if (expected.feasible) {
      assert.equal(result.optimal, true);
      assert.equal(result.count, targetCount);
      assert.equal(toHundredths(result.totalMarks), toHundredths(targetMarks));
      assert.ok(Math.abs(result.totalInformation - expected.bestInfo) < 1e-9, `seed ${seed}: ${result.totalInformation} vs ${expected.bestInfo}`);
    }
  }
});

test('half marks are summed as exact hundredths', () => {
  const pool: CandidateItem[] = [
    { id: 'a', marks: 0.5, information: 1 },
    { id: 'b', marks: 1.5, information: 2 },
    { id: 'c', marks: 2, information: 3 },
    { id: 'd', marks: 0.5, information: 0.5 },
  ];
  const result = assembleOptimalPaper(pool, { targetCount: 2, targetMarks: 2 });
  assert.equal(result.feasible, true);
  assert.equal(toHundredths(result.totalMarks), 200);
  assert.deepEqual(result.selected.map((item) => item.id).sort(), ['a', 'b']);
});

test('objective quotas, topic bounds and per-topic caps are enforced', () => {
  const pool: CandidateItem[] = [
    { id: 'a1', marks: 2, information: 5, objective: 'AO1', topic: 'algebra' },
    { id: 'a2', marks: 2, information: 4.5, objective: 'AO1', topic: 'algebra' },
    { id: 'a3', marks: 2, information: 4, objective: 'AO1', topic: 'algebra' },
    { id: 'b1', marks: 2, information: 1, objective: 'AO2', topic: 'geometry' },
    { id: 'c1', marks: 2, information: 0.5, objective: 'AO3', topic: 'data' },
  ];
  const result = assembleOptimalPaper(pool, {
    targetCount: 3,
    targetMarks: 6,
    objectiveQuotas: [{ key: 'AO1', max: 1 }, { key: 'AO2', min: 1 }],
    topicBounds: [{ key: 'geometry', min: 1 }],
    maxPerTopic: 1,
  });
  assert.equal(result.feasible, true);
  assert.deepEqual(result.selected.map((item) => item.id).sort(), ['a1', 'b1', 'c1']);
  assert.ok(result.status.objectives.every((entry) => entry.ok));
  assert.ok(result.status.topics.every((entry) => entry.ok));
});

test('near-duplicate stems are never selected together', () => {
  const pool: CandidateItem[] = [
    { id: 'twin-a', marks: 2, information: 9, text: 'calculate the gradient of the curve at the point' },
    { id: 'twin-b', marks: 2, information: 8.8, text: 'calculate the gradient of the curve at a point' },
    { id: 'other', marks: 2, information: 1, text: 'sketch the triangle and label every side' },
  ];
  const result = assembleOptimalPaper(pool, { targetCount: 2, targetMarks: 4, similarityThreshold: 0.7 });
  assert.equal(result.feasible, true);
  const ids = result.selected.map((item) => item.id);
  assert.equal(ids.includes('twin-a') && ids.includes('twin-b'), false);
  assert.equal(ids.includes('other'), true);
});

test('required and excluded questions are respected', () => {
  const pool: CandidateItem[] = [
    { id: 'must', marks: 3, information: 0.1 },
    { id: 'skip', marks: 3, information: 99 },
    { id: 'free', marks: 3, information: 5 },
    { id: 'fill', marks: 2, information: 1 },
  ];
  const result = assembleOptimalPaper(pool, {
    targetCount: 2,
    targetMarks: 5,
    mustInclude: ['must'],
    exclude: ['skip'],
  });
  assert.equal(result.feasible, true);
  assert.deepEqual(result.selected.map((item) => item.id).sort(), ['fill', 'must']);
});

test('infeasible requests say so instead of returning a wrong paper', () => {
  const pool: CandidateItem[] = [
    { id: 'a', marks: 2, information: 1 },
    { id: 'b', marks: 2, information: 1 },
  ];
  const oddMarks = assembleOptimalPaper(pool, { targetCount: 1, targetMarks: 3 });
  assert.equal(oddMarks.feasible, false);
  assert.match(oddMarks.reason ?? '', /No combination/);

  const tooMany = assembleOptimalPaper(pool, { targetCount: 3, targetMarks: 6 });
  assert.equal(tooMany.feasible, false);

  const missing = assembleOptimalPaper(pool, { targetCount: 1, targetMarks: 2, mustInclude: ['ghost'] });
  assert.equal(missing.feasible, false);

  const impossibleQuota = assembleOptimalPaper(pool, {
    targetCount: 2,
    targetMarks: 4,
    objectiveQuotas: [{ key: 'AO3', min: 2 }],
  });
  assert.equal(impossibleQuota.feasible, false);

  const empty = assembleOptimalPaper([], { targetCount: 0, targetMarks: 0 });
  assert.equal(empty.feasible, true);
  assert.deepEqual(empty.selected, []);
});

test('results are deterministic and never mutate the pool', () => {
  const pool = makePool(10, 42);
  const copy = JSON.parse(JSON.stringify(pool));
  const constraints: AssemblerConstraints = { targetCount: 3, targetMarks: pool.slice(0, 3).reduce((sum, item) => sum + item.marks, 0) };
  const first = assembleOptimalPaper(pool, constraints);
  const second = assembleOptimalPaper(pool, constraints);
  assert.deepEqual(first.selected.map((item) => item.id), second.selected.map((item) => item.id));
  assert.equal(first.totalInformation, second.totalInformation);
  assert.deepEqual(pool, copy);
});

test('board blueprints assemble exactly: IB DP, CBSE, IGCSE and AP', () => {
  const pool: CandidateItem[] = [
    ...Array.from({ length: 8 }, (_value, index) => ({
      id: `short-${index}`,
      marks: 1 + (index % 2),
      information: 0.6 + index * 0.1,
      objective: index % 2 === 0 ? 'AO1' : 'AO2',
      topic: index % 2 === 0 ? 'number' : 'algebra',
      text: `${PHRASES[index]} version ${index}`,
    })),
    ...Array.from({ length: 8 }, (_value, index) => ({
      id: `long-${index}`,
      marks: 4 + (index % 3) * 2,
      information: 1.2 + index * 0.15,
      objective: index % 3 === 0 ? 'AO3' : 'AO2',
      topic: index % 2 === 0 ? 'proof' : 'data',
      text: `${PHRASES[index + 8]} variant ${index}`,
    })),
  ];

  const blueprints: Array<{ name: string; constraints: AssemblerConstraints }> = [
    {
      name: 'IB DP',
      constraints: {
        targetCount: 6,
        targetMarks: 24,
        objectiveQuotas: [{ key: 'AO1', min: 2 }, { key: 'AO3', min: 1 }],
        topicBounds: [{ key: 'proof', min: 1 }],
        similarityThreshold: 0.95,
      },
    },
    {
      name: 'CBSE',
      constraints: { targetCount: 5, targetMarks: 16, objectiveQuotas: [{ key: 'AO1', max: 3 }], similarityThreshold: 0.95 },
    },
    {
      name: 'IGCSE',
      constraints: { targetCount: 5, targetMarks: 14, topicBounds: [{ key: 'algebra', min: 1 }], similarityThreshold: 0.95 },
    },
    {
      name: 'AP',
      constraints: {
        targetCount: 4,
        targetMarks: 18,
        objectiveQuotas: [{ key: 'AO3', min: 1 }],
        maxPerTopic: 2,
        similarityThreshold: 0.95,
      },
    },
  ];

  for (const blueprint of blueprints) {
    const expected = bruteForce(pool, blueprint.constraints);
    const result = assembleOptimalPaper(pool, blueprint.constraints);
    assert.equal(result.feasible, expected.feasible, blueprint.name);
    assert.equal(result.optimal, true, blueprint.name);
    assert.equal(result.count, blueprint.constraints.targetCount, blueprint.name);
    assert.equal(toHundredths(result.totalMarks), toHundredths(blueprint.constraints.targetMarks), blueprint.name);
    assert.ok(Math.abs(result.totalInformation - expected.bestInfo) < 1e-9, `${blueprint.name} reaches the exact optimum`);
    assert.ok(result.status.marks && result.status.count && result.status.required, blueprint.name);
    assert.ok(result.status.objectives.every((entry) => entry.ok), blueprint.name);
    assert.ok(result.status.topics.every((entry) => entry.ok), blueprint.name);
  }
});

test('a tight node budget reports that optimality was not proven', () => {
  const pool = makePool(16, 5);
  const result = assembleOptimalPaper(
    pool,
    { targetCount: 6, targetMarks: pool.slice(0, 6).reduce((sum, item) => sum + item.marks, 0) },
    { maxNodes: 25 },
  );
  assert.equal(result.optimal, false);
  assert.ok(result.exploredNodes <= 26);
});
