import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STIMULUS_DOCUMENT_VERSION,
  STIMULUS_LIMITS,
  countStimulusWords,
  extractJsonObject,
  isSafeFigureUrl,
  normalizeStimulusDocument,
  parseMarkdownBlocks,
  parseStimulusResponse,
  stimulusDocumentToMarkdown,
} from './stimulusDocument';
import { STIMULUS_DOCUMENT_CONTRACT, buildStimulusDocumentPrompt } from './stimulusPrompt';

const validDiagram = {
  type: 'diagram',
  spec: {
    kind: 'axes_chart',
    title: 'Rate against temperature',
    series: [{ name: 'Rate', points: [{ x: 10, y: 8 }, { x: 40, y: 39 }] }],
  },
};

test('a valid JSON document keeps its typed blocks, table and diagram', () => {
  const result = normalizeStimulusDocument({
    version: STIMULUS_DOCUMENT_VERSION,
    title: 'Enzyme data',
    subject: 'Biology',
    blocks: [
      { type: 'heading', level: 3, text: 'Introduction' },
      { type: 'paragraph', text: 'Catalase breaks down hydrogen peroxide.' },
      {
        type: 'table',
        caption: 'Rates',
        columns: ['Temperature (°C)', 'Rate'],
        rows: [['10', '8.0'], ['40', '38.7']],
        align: ['left', 'right'],
      },
      validDiagram,
      { type: 'callout', tone: 'warning', title: 'Safety', text: 'Wear goggles.' },
    ],
    questions: [{ label: '1(a)', marks: 2, commandTerm: 'State', prompt: 'State the optimum.' }],
  });
  assert.deepEqual(result.errors, []);
  assert.equal(result.document.version, STIMULUS_DOCUMENT_VERSION);
  assert.equal(result.document.blocks.length, 5);
  assert.deepEqual(result.document.blocks[2], {
    type: 'table',
    caption: 'Rates',
    columns: ['Temperature (°C)', 'Rate'],
    rows: [
      ['10', '8.0'],
      ['40', '38.7'],
    ],
    align: ['left', 'right'],
  });
  assert.equal(result.document.blocks[3].type, 'diagram');
  assert.equal(result.document.questions[0].marks, 2);
});

test('legacy markdown content is reorganized into headings, lists and real tables', () => {
  const markdown = [
    '## Background',
    '',
    'The rate rises with temperature.',
    '',
    '- first factor',
    '- second factor',
    '',
    '| Trial | Rate |',
    '| --- | --- |',
    '| 1 | 8.0 |',
    '| 2 | 27.0 |',
    '',
    '> Keep the lid closed.',
  ].join('\n');
  const result = normalizeStimulusDocument({ title: 'Legacy', content: markdown });
  assert.deepEqual(result.errors, []);
  const types = result.document.blocks.map((block) => block.type);
  assert.deepEqual(types, ['heading', 'paragraph', 'list', 'table', 'quote']);
  const table = result.document.blocks[3];
  assert.equal(table.type, 'table');
  if (table.type === 'table') {
    assert.deepEqual(table.columns, ['Trial', 'Rate']);
    assert.deepEqual(table.rows, [['1', '8.0'], ['2', '27.0']]);
  }
});

test('markdown parsing separates fenced code from prose', () => {
  const blocks = parseMarkdownBlocks('Before\n\n```ts\nconst x = 1;\n```\n\nAfter');
  assert.deepEqual(blocks.map((block) => block.type), ['paragraph', 'code', 'paragraph']);
  const code = blocks[1];
  if (code.type === 'code') {
    assert.equal(code.language, 'ts');
    assert.equal(code.code, 'const x = 1;');
  }
});

test('tables are made rectangular and capped to the column limit', () => {
  const wide = Array.from({ length: 20 }, (_, index) => `c${index}`);
  const result = normalizeStimulusDocument({
    blocks: [{ type: 'table', columns: wide, rows: [['a'], ['b', 'c']] }],
  });
  const table = result.document.blocks[0];
  assert.equal(table.type, 'table');
  if (table.type === 'table') {
    assert.equal(table.columns.length, STIMULUS_LIMITS.tableColumns);
    assert.ok(table.rows.every((row) => row.length === STIMULUS_LIMITS.tableColumns));
    assert.equal(table.rows[0][1], '');
  }
});

test('figure URLs must be real HTTPS addresses and are otherwise dropped', () => {
  assert.equal(isSafeFigureUrl('https://example.org/figure.png'), true);
  assert.equal(isSafeFigureUrl('http://example.org/figure.png'), false);
  assert.equal(isSafeFigureUrl('javascript:alert(1)'), false);
  assert.equal(isSafeFigureUrl('data:image/png;base64,AAAA'), false);
  assert.equal(isSafeFigureUrl('https://user:pass@example.org/f.png'), false);
  const result = normalizeStimulusDocument({
    blocks: [
      { type: 'figure', src: 'https://example.org/figure.png', alt: 'A real figure' },
      { type: 'figure', src: 'javascript:alert(1)', alt: 'Hostile' },
    ],
  });
  assert.equal(result.document.blocks.length, 1);
  assert.equal(result.document.blocks[0].type, 'figure');
  assert.ok(result.warnings.some((warning) => /non-HTTPS/.test(warning)));
});

test('invalid diagrams are skipped with a warning instead of rendering broken', () => {
  const result = normalizeStimulusDocument({
    blocks: [
      { type: 'diagram', spec: { kind: 'not_a_kind' } },
      { type: 'diagram', spec: { kind: 'geometry', geometry: [{ kind: 'circle', r: 30 }] } },
    ],
  });
  assert.equal(result.document.blocks.length, 1);
  assert.equal(result.document.blocks[0].type, 'diagram');
  assert.ok(result.warnings.some((warning) => /skipped/.test(warning)));
});

test('unknown block types degrade to a paragraph or are dropped', () => {
  const result = normalizeStimulusDocument({
    blocks: [{ type: 'mystery', text: 'Still useful' }, { type: 'mystery' }],
  });
  assert.equal(result.document.blocks.length, 1);
  assert.equal(result.document.blocks[0].type, 'paragraph');
  assert.ok(result.warnings.some((warning) => /rendered as a paragraph/.test(warning)));
});

test('hostile input never throws and is bounded', () => {
  const huge = 'x'.repeat(200_000);
  const result = normalizeStimulusDocument({
    title: `\u0000${huge}`,
    blocks: Array.from({ length: 200 }, () => ({ type: 'paragraph', text: huge })),
    questions: Array.from({ length: 100 }, () => ({ label: huge, marks: 1_000, prompt: huge })),
  });
  assert.ok(result.document.title.length <= STIMULUS_LIMITS.title);
  assert.ok(result.document.blocks.length <= STIMULUS_LIMITS.blocks);
  assert.ok(result.document.questions.length <= STIMULUS_LIMITS.questions);
  assert.ok(result.document.questions.every((question) => question.marks <= 100));
  assert.ok(result.errors.some((error) => /limit/.test(error)));
});

test('empty or non-object input returns a structured error', () => {
  assert.ok(normalizeStimulusDocument('').errors.length > 0);
  assert.ok(normalizeStimulusDocument(null).errors.length > 0);
  assert.ok(normalizeStimulusDocument(42).errors.length > 0);
});

test('a fenced multi-stimulus AI response parses into documents and questions', () => {
  const response = [
    '```json',
    JSON.stringify({
      stimuli: [
        { title: 'Passage A', content: 'First passage.' },
        { title: 'Passage B', blocks: [{ type: 'paragraph', text: 'Second passage.' }] },
      ],
      questions: [{ label: '1(a)', marks: 2, prompt: 'Explain.' }],
      markAudit: { total: 2 },
    }),
    '```',
  ].join('\n');
  const parsed = parseStimulusResponse(response);
  assert.equal(parsed.documents.length, 2);
  assert.equal(parsed.documents[0].title, 'Passage A');
  assert.equal(parsed.documents[1].blocks[0].type, 'paragraph');
  assert.equal(parsed.questions.length, 1);
  assert.deepEqual(parsed.markAudit, { total: 2 });
  assert.deepEqual(parsed.errors, []);
});

test('malformed responses report an error instead of throwing', () => {
  const parsed = parseStimulusResponse('no json here');
  assert.equal(parsed.documents.length, 0);
  assert.ok(parsed.errors.length > 0);
  assert.equal(extractJsonObject('{bad'), null);
});

test('markdown export keeps tables, math and questions', () => {
  const result = normalizeStimulusDocument({
    title: 'Exportable',
    blocks: [
      { type: 'table', columns: ['x', 'y'], rows: [['1', '2']] },
      { type: 'math', latex: 'y = mx + c', display: true },
    ],
    questions: [{ label: '1(a)', marks: 3, prompt: 'Find the gradient.' }],
  });
  const markdown = stimulusDocumentToMarkdown(result.document);
  assert.match(markdown, /# Exportable/);
  assert.match(markdown, /\| x \| y \|/);
  assert.match(markdown, /\$\$y = mx \+ c\$\$/);
  assert.match(markdown, /1\(a\)\. Find the gradient\. \[3\]/);
  assert.ok(countStimulusWords(result.document) > 0);
});

test('the prompt teaches the exact JSON contract, marks and diagram-first rule', () => {
  const { system, user } = buildStimulusDocumentPrompt({
    subject: 'Mathematics',
    curriculum: 'JEE Advanced',
    topic: 'coordinate geometry',
    kind: 'data_table',
    marks: 17,
    questionCount: 4,
  });
  assert.equal(system, STIMULUS_DOCUMENT_CONTRACT);
  assert.match(system, /"version": "stimulus-document\.v1"/);
  assert.match(system, /axes_chart/);
  assert.match(system, /NEVER invent image URLs/);
  assert.match(system, /Tables MUST be "table" blocks/);
  assert.match(system, /total exactly the requested marks/);
  assert.match(system, /Criterion B investigation/);
  assert.match(user, /17 marks/);
  assert.match(user, /exactly 4 questions/);
  assert.match(user, /JEE Advanced/);
});

test('the MYP 4 scope guard is injected only for MYP 4', () => {
  const myp = buildStimulusDocumentPrompt({
    subject: 'Mathematics',
    curriculum: 'IB MYP 4',
    topic: 'quadratic patterns',
    kind: 'primary_source',
    marks: 8,
    questionCount: 2,
  });
  assert.match(myp.user, /IB MYP 4 Mathematics scope/);
  assert.match(myp.user, /point-to-line distance/);
  assert.match(myp.user, /boundary where it reaches zero/);

  const dp = buildStimulusDocumentPrompt({
    subject: 'Mathematics',
    curriculum: 'IB DP',
    topic: 'calculus',
    kind: 'primary_source',
    marks: 8,
    questionCount: 2,
  });
  assert.doesNotMatch(dp.user, /IB MYP 4 Mathematics scope/);
});
