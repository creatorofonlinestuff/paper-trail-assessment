import test from 'node:test';
import assert from 'node:assert/strict';
import { renderFallbackFigureDataUrl, renderFallbackFigureSvg } from './fallbackFigure.ts';
import type { FigureKind } from './boardFigureDirector.ts';

const KINDS: Array<Exclude<FigureKind, 'none'>> = [
  'technical_diagram',
  'annotated_infographic',
  'data_chart',
  'process_flow',
  'comparison_matrix',
  'map_scene',
];

test('every figure kind renders a deterministic standalone SVG', () => {
  const rendered = new Set<string>();
  for (const kind of KINDS) {
    const spec = { kind, title: `Figure for ${kind}`, subtitle: 'Unit test', seed: 42 };
    const first = renderFallbackFigureSvg(spec);
    const second = renderFallbackFigureSvg(spec);
    assert.equal(first, second, kind);
    assert.match(first, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, kind);
    assert.match(first, /role="img"/, kind);
    assert.match(first, /viewBox="0 0 640 400"/, kind);
    assert.ok(first.length > 500, `${kind} should draw real content`);
    rendered.add(first);
  }
  assert.equal(rendered.size, KINDS.length, 'each kind must look different');
});

test('the data URL is printable and decodes back to the same SVG', () => {
  const url = renderFallbackFigureDataUrl({ kind: 'data_chart', title: 'Trial results', labels: ['A', 'B'], values: [3, 9] });
  assert.ok(url.startsWith('data:image/svg+xml;charset=utf-8,'));
  const decoded = decodeURIComponent(url.slice('data:image/svg+xml;charset=utf-8,'.length));
  assert.match(decoded, /Trial results/);
  assert.match(decoded, />9</);
});

test('hostile labels are escaped instead of injected', () => {
  const svg = renderFallbackFigureSvg({
    kind: 'technical_diagram',
    title: '<script>alert("x")</script>',
    labels: ['"><image href=evil>'],
  });
  assert.equal(svg.includes('<script>'), false);
  assert.equal(svg.includes('<image'), false);
  assert.match(svg, /&lt;script&gt;/);
});

test('long titles are bounded rather than overflowing the page', () => {
  const svg = renderFallbackFigureSvg({ kind: 'annotated_infographic', title: 'word '.repeat(80) });
  assert.ok(svg.length < 20_000);
  assert.match(svg, /…/);
});
