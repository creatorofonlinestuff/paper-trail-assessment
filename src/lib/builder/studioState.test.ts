import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDiagramSeed,
  createQuestionStudioState,
  normalizeQuestionStudioState,
  pqFingerprint,
  promptSpecFromQuestion,
  questionStudioKey,
  stimulusBlocks,
  studioStateContent,
} from './studioState';
import type { DiagramSpec } from '../diagrams/technicalDiagram';

const QUESTION = {
  id: 'q-1',
  label: '1.1',
  prompt: 'Explain why the current doubles when resistance halves.',
  source: 'A resistor is connected to a 6 V supply. '.repeat(20),
  marks: 4,
  question_type: 'structured',
  criteria: [{ descriptor: 'Correct relationship stated' }],
  answer_key: 'I = V/R',
  bloom_level: 'Apply',
};

test('PQ fingerprint is deterministic, compact and non-empty', () => {
  const first = pqFingerprint('osmosis moves water across a semi-permeable membrane');
  const second = pqFingerprint('osmosis moves water across a semi-permeable membrane');
  assert.equal(first, second);
  assert.equal(first.length, 11);
  assert.match(first, /^[A-Za-z0-9_-]+$/);
  assert.notEqual(first, pqFingerprint('inflation reduces the purchasing power of money'));
  assert.equal(pqFingerprint(''), '');
});

test('Rabin stimulus blocks are stable and insertion-friendly', () => {
  const content = 'Paragraph one about circuits. '.repeat(400);
  const first = stimulusBlocks(content);
  const second = stimulusBlocks(content);
  assert.deepEqual(first, second);
  assert.ok(first.length > 1);
  const extended = stimulusBlocks(`${content} A new closing paragraph.`);
  assert.deepEqual(extended.slice(0, first.length - 1).map((block) => block.hash), first.slice(0, first.length - 1).map((block) => block.hash));
});

test('studio state normalizes corrupt input without throwing', () => {
  assert.doesNotThrow(() => normalizeQuestionStudioState(null, QUESTION, 0));
  const normalized = normalizeQuestionStudioState(
    { prompt: { marks: 9999, stem: 42 }, diagram: { spec: { kind: 'nope', forces: [{ label: 'X', angleDeg: 1e9, magnitude: -5 }] } } },
    QUESTION,
    0,
  );
  assert.equal(normalized.prompt.marks, 500);
  assert.equal(normalized.diagram.spec.kind, 'free_body');
  assert.equal(normalized.diagram.spec.forces?.[0].magnitude, 0);
  assert.equal(normalized.stimulus.blocks.length, stimulusBlocks(normalized.stimulus.content).length);
  assert.match(normalized.diagram.pcg64Seed, /^[0-9a-f]{32}$/);
});

test('prompt spec derives a stable difficulty seed and full studio content', () => {
  const question = createQuestionStudioState(QUESTION, 0);
  assert.equal(question.prompt.marks, 4);
  assert.match(question.prompt.difficultySeed, /^[0-9a-f]{32}$/);
  assert.equal(questionStudioKey(QUESTION, 9), 'q-1');
  assert.equal(promptSpecFromQuestion(QUESTION).difficultySeed, question.prompt.difficultySeed);
  assert.match(studioStateContent(question), /seed:[0-9a-f]{32}/);
  assert.match(studioStateContent(question), /pq:[A-Za-z0-9_-]{11}/);
});

test('diagram seeds reconstruct byte-identical geometry', () => {
  const spec: DiagramSpec = {
    kind: 'incline',
    angleDeg: 30,
    forces: [
      { label: 'N', angleDeg: 90, magnitude: 2 },
      { label: 'mg', angleDeg: 270, magnitude: 2 },
    ],
  };
  const a = applyDiagramSeed(spec, '0f'.repeat(16));
  const b = applyDiagramSeed(spec, '0f'.repeat(16));
  const c = applyDiagramSeed(spec, 'a1'.repeat(16));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.ok((a.angleDeg ?? 0) >= 0 && (a.angleDeg ?? 0) <= 80);
});
