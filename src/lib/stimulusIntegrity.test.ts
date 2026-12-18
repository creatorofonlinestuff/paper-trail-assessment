import test from 'node:test';
import assert from 'node:assert/strict';
import { bindStimulusIds, isStimulusDependentPrompt, stitchStimulusContext } from './stimulusIntegrity';

test('detects prompts that point at printed material', () => {
  assert.equal(isStimulusDependentPrompt('Using Table 1, describe the trend.'), true);
  assert.equal(isStimulusDependentPrompt('According to Source B, who benefited?'), true);
  assert.equal(isStimulusDependentPrompt('As shown below, calculate the gradient.'), true);
  assert.equal(isStimulusDependentPrompt('Define osmosis.'), false);
  assert.equal(isStimulusDependentPrompt(''), false);
});

test('inherits the nearest preceding stimulus within a section', () => {
  const result = stitchStimulusContext([
    { question_type: 'content', source: 'Table 1: rainfall by year\n| Year | mm |\n|---|---|\n| 2021 | 420 |' },
    { question_type: 'short', prompt: 'Using Table 1, describe the trend.', marks: 4 },
    { question_type: 'short', prompt: 'Calculate the mean rainfall from the table.', marks: 2 },
  ]);
  assert.deepEqual(result.stitchedIndexes, [1, 2]);
  assert.deepEqual(result.unresolvedIndexes, []);
  assert.match((result.questions[1] as any).stimulus_text || '', /Table 1/);
  assert.match((result.questions[2] as any).source || '', /Table 1/);
  assert.equal((result.questions[1] as any).stimulus_inherited, true);
});

test('a section header resets inherited stimulus', () => {
  const result = stitchStimulusContext([
    { question_type: 'content', source: 'Source A: a long enough stimulus passage for section one.' },
    { question_type: 'section', prompt: 'Section B', marks: 0 },
    { question_type: 'short', prompt: 'According to Source A, what changed?', marks: 4 },
  ]);
  assert.deepEqual(result.stitchedIndexes, []);
  assert.deepEqual(result.unresolvedIndexes, [2]);
});

test('questions with their own stimulus are left intact and become the new context', () => {
  const own = 'Figure 2: a labelled circuit diagram with a 6 V cell and two resistors.';
  const result = stitchStimulusContext([
    { question_type: 'short', prompt: 'Analyse the circuit.', source: own, marks: 6 },
    { question_type: 'short', prompt: 'Using the figure, find the current.', marks: 3 },
  ]);
  assert.equal(result.questions[0].source, own);
  assert.deepEqual(result.stitchedIndexes, [1]);
  assert.equal(result.questions[1].source, own);
});

test('questions with attached media count as satisfied', () => {
  const result = stitchStimulusContext([
    { question_type: 'short', prompt: 'As shown below, name the structure.', needs_diagram: true, marks: 2 },
  ]);
  assert.deepEqual(result.stitchedIndexes, []);
  assert.deepEqual(result.unresolvedIndexes, []);
});

test('unresolved references are reported instead of silently passing', () => {
  const result = stitchStimulusContext([
    { question_type: 'short', prompt: 'Using Table 3, compare the groups.', marks: 4 },
    { question_type: 'short', prompt: 'Define the control variable.', marks: 2 },
  ]);
  assert.deepEqual(result.unresolvedIndexes, [0]);
});

test('the input array is never mutated', () => {
  const input = [
    { question_type: 'content', source: 'A long enough shared stimulus for the questions below.' },
    { question_type: 'short', prompt: 'Using the source, explain the cause.' },
  ];
  const snapshot = JSON.stringify(input);
  stitchStimulusContext(input);
  assert.equal(JSON.stringify(input), snapshot);
});

test('stimulus ids are bound to inspected blocks and unknown ids are reported', () => {
  const result = bindStimulusIds(
    [
      { question_type: 'short', prompt: 'Using Table 1, describe the trend.', stimulus_id: 'stim-r1-1' },
      { question_type: 'short', prompt: 'Analyse the figure.', stimulus_id: 'missing-id' },
      { question_type: 'short', prompt: 'Explain the cause.', source: 'Own teacher stimulus text.', stimulus_id: 'stim-r1-1' },
    ],
    [{ id: 'stim-r1-1', kind: 'table', title: 'Rainfall', content: '| Year | mm |\n|---|---|\n| 2021 | 420 |' }],
  );
  assert.deepEqual(result.boundIndexes, [0, 2]);
  assert.deepEqual(result.unknownIds, ['missing-id']);
  assert.match((result.questions[0] as any).stimulus_text, /\[TABLE: Rainfall\]/);
  assert.equal((result.questions[2] as any).source, 'Own teacher stimulus text.');
});
