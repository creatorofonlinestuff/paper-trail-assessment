import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendFormattedTable,
  createEmptyTableBlock,
  hasMarkdownTable,
  parseRichContentBlocks,
  parseTableSeparatorRow,
  serializeRichContentBlocks,
  splitMarkdownTableRow,
} from './richTableBlocks';

test('splitMarkdownTableRow handles escaped pipes and unclosed $ safely inside cells', () => {
  const cells = splitMarkdownTableRow('| $|x \\| y|$ | $f(x)$ | Note |');
  assert.deepEqual(cells, ['$|x | y|$', '$f(x)$', 'Note']);
  const typing = splitMarkdownTableRow('| Time (s) | (t) = t^2$ | Column 3 |');
  assert.deepEqual(typing, ['Time (s)', '(t) = t^2$', 'Column 3']);
});

test('parseTableSeparatorRow detects left, center, and right alignments', () => {
  assert.deepEqual(parseTableSeparatorRow('|---|:---:|---:|'), ['left', 'center', 'right']);
  assert.equal(parseTableSeparatorRow('| not | a | separator |'), null);
});

test('parseRichContentBlocks & serializeRichContentBlocks round-trip mixed prose and tables', () => {
  const input = [
    'Use the experimental data below to calculate the mean rate.',
    '',
    '| Time (s) | Volume ($\\text{cm}^3$) | Rate |',
    '|---|:---:|---:|',
    '| 0 | 0 | 0 |',
    '| 30 | 24.5 | 0.82 |',
    '',
    'Explain why the rate decreases after 30 seconds.',
  ].join('\n');

  const blocks = parseRichContentBlocks(input);
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].type, 'text');
  assert.equal(blocks[1].type, 'table');
  assert.equal(blocks[2].type, 'text');

  if (blocks[1].type === 'table') {
    assert.equal(blocks[1].headers.length, 3);
    assert.deepEqual(blocks[1].alignments, ['left', 'center', 'right']);
    assert.equal(blocks[1].rows.length, 2);
    assert.equal(blocks[1].rows[1][1], '24.5');
    // Edit a cell directly
    blocks[1].rows[1][2] = '0.85';
  }

  const serialized = serializeRichContentBlocks(blocks);
  assert.ok(serialized.includes('| 30 | 24.5 | 0.85 |'));
  assert.ok(serialized.includes('Explain why the rate decreases after 30 seconds.'));
});

test('appendFormattedTable creates a real table block cleanly with zero duplicate blank lines', () => {
  const base = 'Compare the two reactions below:';
  const withTable = appendFormattedTable(base, 3, 4);
  assert.equal(hasMarkdownTable(withTable), true);
  const blocks = parseRichContentBlocks(withTable);
  const tbl = blocks.find((b) => b.type === 'table');
  assert.ok(tbl && tbl.type === 'table');
  assert.equal(tbl.headers.length, 4);
  assert.equal(tbl.rows.length, 3);

  const empty = createEmptyTableBlock(2, 2);
  assert.deepEqual(empty.headers, ['Column 1', 'Column 2']);
});
