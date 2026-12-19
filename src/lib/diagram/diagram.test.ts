import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileDiagramCache, MemoryLruCache } from './diagramCache.ts';
import { diagramSpecSchema } from './diagramSpec.ts';
import { renderDiagram } from './renderDiagram.ts';

const SIZE = { width: 480, height: 320 };

test('renders every diagram kind deterministically', () => {
  const rawSpecs = [
    { kind: 'bar_chart', labels: ['A', 'B'], values: [3, 7] },
    { kind: 'line_chart', labels: ['a', 'b', 'c', 'd'], values: [1, 4, 2, 6] },
    {
      kind: 'flowchart',
      nodes: [
        { id: 'a', label: 'Start' },
        { id: 'b', label: 'End' },
      ],
      edges: [{ from: 'a', to: 'b' }],
    },
    { kind: 'geometry', labels: ['P', 'Q', 'R'], values: [40] },
    { kind: 'venn', labels: ['A', 'B'], values: [4, 2, 5] },
    {
      kind: 'concept_map',
      nodes: [
        { id: 'x', label: 'Energy' },
        { id: 'y', label: 'Work' },
      ],
      edges: [{ from: 'x', to: 'y', label: 'enables' }],
    },
  ];
  for (const raw of rawSpecs) {
    const spec = diagramSpecSchema.parse({ ...SIZE, ...raw });
    const first = renderDiagram(spec);
    const second = renderDiagram(spec);
    assert.equal(first.svg, second.svg, raw.kind);
    assert.ok(first.svg.startsWith('<svg'), raw.kind);
    assert.ok(first.svg.includes('</svg>'), raw.kind);
    assert.ok(first.bytes > 200, raw.kind);
  }
});

test('escapes hostile text instead of emitting markup', () => {
  const spec = diagramSpecSchema.parse({
    ...SIZE,
    kind: 'bar_chart',
    title: '<script>alert(1)</script>',
    labels: ['<img src=x onerror=alert(1)>'],
    values: [5],
  });
  const { svg } = renderDiagram(spec);
  assert.equal(svg.includes('<script>'), false);
  assert.equal(svg.includes('<img'), false);
  assert.ok(svg.includes('&lt;script&gt;'));
});

test('missing data renders an explanatory note instead of throwing', () => {
  for (const raw of [{ kind: 'bar_chart' }, { kind: 'line_chart' }, { kind: 'flowchart' }, { kind: 'concept_map' }]) {
    const spec = diagramSpecSchema.parse(raw);
    const { svg } = renderDiagram(spec);
    assert.ok(svg.includes('Add '), raw.kind);
  }
});

test('memory LRU evicts the least recently used entry', () => {
  const cache = new MemoryLruCache(2);
  cache.set('a', '1');
  cache.set('b', '2');
  assert.equal(cache.get('a'), '1');
  cache.set('c', '3');
  assert.equal(cache.has('b'), false);
  assert.equal(cache.has('a'), true);
  assert.equal(cache.size(), 2);
  cache.delete('a');
  assert.equal(cache.has('a'), false);
  cache.clear();
  assert.equal(cache.size(), 0);
});

test('file cache persists across instances, prunes, and rejects unsafe keys', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-diagram-cache-'));
  try {
    const first = new FileDiagramCache(directory, 2);
    first.set('a'.repeat(64), '<svg>1</svg>');
    first.set('b'.repeat(64), '<svg>2</svg>');

    const second = new FileDiagramCache(directory, 2);
    assert.equal(second.get('a'.repeat(64)), '<svg>1</svg>');
    second.set('c'.repeat(64), '<svg>3</svg>');
    assert.equal(second.size(), 2);
    second.delete('a'.repeat(64));
    assert.equal(second.has('a'.repeat(64)), false);

    assert.throws(() => second.get('../escape'));
    assert.throws(() => second.set('not-a-hash', '<svg/>'));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
