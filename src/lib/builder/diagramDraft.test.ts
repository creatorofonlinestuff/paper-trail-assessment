import test from 'node:test';
import assert from 'node:assert/strict';
import { detectDiagramKind, draftDiagramFromDescription, parseChartPoints } from './diagramDraft.ts';
import type { DiagramSpec } from '../diagrams/technicalDiagram.ts';

const base: DiagramSpec = { kind: 'free_body', title: 'Base', bodyLabel: 'Block' };

test('kind detection reads the teacher words', () => {
  assert.equal(detectDiagramKind('a block on a 30° incline with friction'), 'incline');
  assert.equal(detectDiagramKind('simple circuit with a 12 V battery and 6 Ω resistor'), 'circuit');
  assert.equal(detectDiagramKind('conical pendulum at 25 degrees'), 'conical_pendulum');
  assert.equal(detectDiagramKind('plot the data points'), 'axes_chart');
  assert.equal(detectDiagramKind('a triangle with an inscribed circle'), 'geometry');
  assert.equal(detectDiagramKind('free body diagram of a trolley'), 'free_body');
  assert.equal(detectDiagramKind('something completely unrelated'), null);
});

test('incline draft extracts the angle and builds labelled forces', () => {
  const draft = draftDiagramFromDescription('A 5 kg block on a 30° incline with 20 N friction', base, 'seed');
  assert.equal(draft.kind, 'incline');
  assert.equal(draft.angleDeg, 30);
  assert.equal(draft.bodyLabel, 'Block');
  assert.ok(draft.forces?.some((force) => /weight 49 n/i.test(force.label)));
  assert.ok(draft.forces?.some((force) => /friction/i.test(force.label)));
  assert.match(draft.ariaDescription || '', /incline/);
});

test('circuit draft wires the requested voltage and resistance', () => {
  const draft = draftDiagramFromDescription('a 24 V battery with an 8 Ω resistor and a lamp', base, 'seed');
  assert.equal(draft.kind, 'circuit');
  assert.deepEqual(draft.circuit?.map((part) => part.label), ['24 V', '8 Ω', 'Lamp']);
});

test('chart draft uses real pairs and is honest when there are none', () => {
  assert.deepEqual(parseChartPoints('points (1, 4), (2, 8) and (3, 9)'), [
    { x: 1, y: 4 },
    { x: 2, y: 8 },
    { x: 3, y: 9 },
  ]);
  const withData = draftDiagramFromDescription('plot (1, 4) and (2, 8)', base, 'seed');
  assert.equal(withData.kind, 'axes_chart');
  assert.equal(withData.series?.[0].points.length, 2);

  const withoutData = draftDiagramFromDescription('make a chart', base, 'seed');
  assert.match(withoutData.caption || '', /Placeholder data/);
});

test('an unrelated description keeps the current figure and only retitles it', () => {
  const draft = draftDiagramFromDescription('a calm explanation of energy transfer', base, 'seed');
  assert.equal(draft.kind, 'free_body');
  assert.equal(draft.title, 'a calm explanation of energy transfer');
  assert.equal(draft.bodyLabel, 'Block');
});
