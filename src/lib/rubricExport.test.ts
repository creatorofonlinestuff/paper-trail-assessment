import test from 'node:test';
import assert from 'node:assert/strict';
import { RUBRIC_TEMPLATES, RubricTemplate } from './rubricTemplates.ts';
import {
  buildRubricCsv,
  buildRubricExportFilename,
  sanitizePdfText,
} from './rubricExport.ts';

test('buildRubricExportFilename generates clean single and batch filenames', () => {
  const single = buildRubricExportFilename([RUBRIC_TEMPLATES[0]], 'pdf');
  assert.equal(single, 'tea-staar-rla-scr.pdf');

  const multi = buildRubricExportFilename(RUBRIC_TEMPLATES.slice(0, 3), 'csv');
  assert.equal(multi, 'tea-rubric-templates-3.csv');
});

test('buildRubricCsv exports header + exact band row count with RFC 4180 formula safety', () => {
  const subset = RUBRIC_TEMPLATES.slice(0, 2);
  const expectedBandRows = subset.reduce(
    (sum, tpl) => sum + tpl.traits.reduce((s, tr) => s + tr.bands.length, 0),
    0,
  );
  const csv = buildRubricCsv(subset);
  const lines = csv.split('\r\n');
  assert.equal(lines.length, expectedBandRows + 1);
  assert.match(lines[0], /^Template ID,Framework,Standard Code,Rubric Title/);
  assert.match(csv, /TEA Zero Rule/);

  // Formula-injection safety check
  const hostile: RubricTemplate = {
    ...RUBRIC_TEMPLATES[0],
    id: 'hostile-test',
    title: '=CMD("calc")',
  };
  const safeCsv = buildRubricCsv([hostile]);
  assert.ok(!safeCsv.includes(',=CMD('), 'Formula prefix must be neutralized');
});

test('sanitizePdfText normalizes WinAnsi-unsupported Unicode punctuation cleanly', () => {
  const cleaned = sanitizePdfText('TEKS §111.x · 0–8 — A → B × 2 “quoted”');
  assert.equal(cleaned, 'TEKS Sec. 111.x | 0 - 8 - A -> B x 2 "quoted"');
});
