import test from 'node:test';
import assert from 'node:assert/strict';
import { renderDiagramSvg, type DiagramSpec } from './technicalDiagram.ts';

const supplyDemand: DiagramSpec = {
  kind: 'axes_chart',
  title: 'Supply & demand',
  xLabel: 'Quantity',
  yLabel: 'Price',
  xUnit: 'units',
  yUnit: 'USD',
  series: [
    { name: 'Demand', points: [{ x: 0, y: 80 }, { x: 40, y: 40 }, { x: 80, y: 5 }] },
    { name: 'Supply', points: [{ x: 0, y: 5 }, { x: 40, y: 40 }, { x: 80, y: 85 }], kind: 'dashed' },
  ],
  annotations: [{ x: 40, y: 40, text: 'Equilibrium' }],
};

test('an economics axes chart renders labeled, unit-aware series', () => {
  const result = renderDiagramSvg(supplyDemand);
  assert.equal(result.ok, true);
  assert.match(result.svg, /^<svg xmlns=/);
  assert.match(result.svg, /Quantity \(units\)/);
  assert.match(result.svg, /Price \(USD\)/);
  assert.match(result.svg, /stroke-dasharray="6 4"/);
  assert.match(result.svg, /Equilibrium/);
  assert.equal((result.svg.match(/<path d="M /g) || []).length, 2);
});

test('the same spec is byte-for-byte deterministic', () => {
  assert.equal(renderDiagramSvg(supplyDemand).svg, renderDiagramSvg(supplyDemand).svg);
});

test('free-body and incline vectors honour labels, angles and magnitudes', () => {
  const freeBody = renderDiagramSvg({
    kind: 'free_body',
    bodyLabel: 'm = 2 kg',
    forces: [
      { label: 'N', angleDeg: 90, magnitude: 2 },
      { label: 'mg', angleDeg: 270, magnitude: 2 },
      { label: 'Ff', angleDeg: 180, magnitude: 1 },
    ],
  });
  assert.equal(freeBody.ok, true);
  assert.match(freeBody.svg, />N</);
  assert.match(freeBody.svg, />mg</);
  assert.equal((freeBody.svg.match(/marker-end/g) || []).length, 3);

  const incline = renderDiagramSvg({ kind: 'incline', angleDeg: 30, forces: [{ label: 'mg sinθ', angleDeg: 210, magnitude: 2 }] });
  assert.equal(incline.ok, true);
  assert.match(incline.svg, /30°/);
});

test('a conical pendulum renders tension, weight and centripetal vectors', () => {
  const result = renderDiagramSvg({ kind: 'conical_pendulum', angleDeg: 35 });
  assert.equal(result.ok, true);
  for (const label of ['mg', 'T', 'Fc']) assert.match(result.svg, new RegExp(`>${label}<`));
});

test('a circuit renders each component label in order', () => {
  const result = renderDiagramSvg({
    kind: 'circuit',
    circuit: [
      { kind: 'battery', label: '12 V' },
      { kind: 'resistor', label: 'R1 = 4 Ω' },
      { kind: 'bulb', label: 'Lamp' },
    ],
  });
  assert.equal(result.ok, true);
  assert.match(result.svg, /12 V/);
  assert.match(result.svg, /R1 = 4 Ω/);
  assert.match(result.svg, /Lamp/);
});

test('hostile labels are escaped and invalid specs degrade without throwing', () => {
  const hostile = renderDiagramSvg({
    kind: 'axes_chart',
    title: '<script>alert(1)</script>',
    series: [{ name: '"><img src=x onerror=alert(1)>', points: [{ x: 0, y: 1 }, { x: 1, y: 2 }] }],
  });
  assert.equal(hostile.ok, true);
  assert.doesNotMatch(hostile.svg, /<script|<img/);
  assert.match(hostile.svg, /&lt;script&gt;/);

  const empty = renderDiagramSvg({ kind: 'axes_chart', series: [] });
  assert.equal(empty.ok, false);
  assert.ok(empty.issues.length >= 1);

  const unsupported = renderDiagramSvg({ kind: 'hologram' as any });
  assert.equal(unsupported.ok, false);
  assert.match(unsupported.issues[0], /Unsupported/);
});

test('non-finite points are dropped and the point cap is enforced', () => {
  const many = Array.from({ length: 400 }, (_, index) => ({ x: index, y: index % 7 }));
  const result = renderDiagramSvg({ kind: 'axes_chart', series: [{ name: 'S', points: [...many, { x: Number.NaN, y: 2 }] }] });
  assert.equal(result.ok, true);
  assert.ok((result.svg.match(/L /g) || []).length <= 240);
});
