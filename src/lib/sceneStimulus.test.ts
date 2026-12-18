import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeSvgText, renderSceneToSvg, validateSceneStimulus } from './sceneStimulus';

const valid = {
  version: 1,
  title: 'Titration setup',
  width: 640,
  height: 400,
  elements: [
    { type: 'axis', x: 40, y: 360, length: 560, orientation: 'horizontal', label: 'Volume (cm³)', ticks: [{ at: 0, label: '0' }, { at: 0.5, label: '25' }] },
    { type: 'arrow', from: [120, 300], to: [180, 220], label: 'titrant' },
    { type: 'shape', shape: 'rect', x: 100, y: 250, width: 80, height: 60, fill: '#e5e7eb' },
    { type: 'label', x: 140, y: 240, text: 'burette' },
    { type: 'formula', x: 400, y: 100, latex: 'pH = -log[H+]' },
  ],
};

test('accepts a structured scene and renders deterministic SVG', () => {
  const first = validateSceneStimulus(valid);
  assert.equal(first.ok, true);
  assert.ok(first.scene);
  const svg = renderSceneToSvg(first.scene!);
  assert.match(svg, /^<svg /);
  assert.match(svg, /marker-end="url\(#pt-arrow\)"/);
  assert.match(svg, /Volume \(cm³\)/);
  assert.equal(svg, renderSceneToSvg(validateSceneStimulus(valid).scene!));
});

test('rejects malformed scenes and unsupported elements', () => {
  for (const bad of [
    null,
    'pixels',
    {},
    { elements: [] },
    { elements: [{ type: 'hologram' }] },
    { elements: [{ type: 'label' }] },
    { elements: [{ type: 'arrow', from: [1, 2] }] },
    { elements: [{ type: 'shape', shape: 'trapezoid' }] },
  ]) {
    assert.equal(validateSceneStimulus(bad).ok, false, `expected rejection: ${JSON.stringify(bad)}`);
  }
});

test('escapes hostile labels so scene JSON cannot inject markup', () => {
  const hostile = {
    width: 400,
    height: 300,
    elements: [
      { type: 'label', x: 10, y: 20, text: '<script>alert(1)</script>' },
      { type: 'label', x: 10, y: 40, text: '"><img src=x onerror=alert(1)>' },
    ],
  };
  const validated = validateSceneStimulus(hostile);
  assert.equal(validated.ok, true);
  const svg = renderSceneToSvg(validated.scene!);
  assert.equal(svg.includes('<script>'), false);
  assert.equal(svg.includes('<img'), false);
  assert.match(svg, /&lt;script&gt;/);
  assert.equal(escapeSvgText('<&>"\''), '&lt;&amp;&gt;&quot;&#39;');
});

test('clamps coordinates and dimensions into the view box', () => {
  const scene = validateSceneStimulus({
    width: 999999,
    height: -20,
    elements: [{ type: 'label', x: -500, y: 999999, text: 'clamped' }],
  });
  assert.equal(scene.ok, true);
  assert.ok(scene.scene!.width <= 2000);
  assert.ok(scene.scene!.height >= 120);
  const label = scene.scene!.elements[0];
  assert.equal(label.type, 'label');
  if (label.type === 'label') {
    assert.equal(label.x, 0);
    assert.equal(label.y, scene.scene!.height);
  }
});

test('enforces the element limit', () => {
  const elements = Array.from({ length: 120 }, (_, index) => ({ type: 'label', x: 1, y: 1, text: `t${index}` }));
  const result = validateSceneStimulus({ elements });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => /element limit/i.test(error)));
});
