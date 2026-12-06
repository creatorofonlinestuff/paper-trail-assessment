import test from 'node:test';
import assert from 'node:assert/strict';
import {
  StructuredDiagramAnalysis,
  buildStructuredDiagramMarkdown,
  normalizeDiagramLabels,
  normalizeDiagramPreferences,
  stripLatexToPlainText,
  summarizeDiagramPreferences,
} from './diagramBlocks.ts';
import { parseRichContentBlocks } from './richTableBlocks.ts';

const sampleAnalysis: StructuredDiagramAnalysis = {
  diagram_type: 'Circuit Schematic',
  overview: 'A series-parallel DC circuit powered by a 12 V battery with two resistor branches.',
  extracted_text: ['V = 12 V', 'R1 = 4 Ω', 'R2 = 6 Ω', 'Switch S1'],
  labels: [
    { label: 'B1', role: '12 V DC voltage source' },
    { label: 'R1', role: '4 Ω series resistor | main branch' },
    { label: 'R2', role: '6 Ω load resistor' },
  ],
  schematic_structure: 'Single loop from B1 through S1 and R1, continuing to R2 and ground.',
  connections: [
    { from: 'B1 (+)', to: 'S1', relation: 'supplies 12 V potential' },
    { from: 'S1', to: 'R1', relation: 'closes current path' },
  ],
  key_elements: ['B1: 12 V battery', 'R1: 4 Ω resistor'],
  relationships: ['Total resistance increases when resistors are placed in series.'],
  study_tips: ['Check whether S1 is open or closed before computing current.'],
};

test('buildStructuredDiagramMarkdown emits valid inline WYSIWYG table with escaped pipes', () => {
  const md = buildStructuredDiagramMarkdown(sampleAnalysis, {
    includeOverview: true,
    includeExtractedText: true,
    includeLabelsTable: true,
    includeSchematic: true,
    includeStudyTips: true,
  });

  assert.match(md, /Circuit Schematic — Structured Breakdown/);
  assert.match(md, /Extracted Text & Values/);
  assert.match(md, /- V = 12 V/);
  assert.match(md, /B1 \(\+\) → S1: supplies 12 V potential/);
  assert.match(md, /Study & Interpretation Checks/);

  const blocks = parseRichContentBlocks(md);
  const tables = blocks.filter((b) => b.type === 'table');
  assert.equal(tables.length, 1);
  assert.equal(tables[0].headers.length, 2);
  assert.equal(tables[0].rows.length, 3);
  assert.match(tables[0].rows[1][1], /4 Ω series resistor/);
});

test('normalizeDiagramLabels falls back cleanly to key_elements when labels array is omitted', () => {
  const fallback = normalizeDiagramLabels({
    overview: 'Simple food web.',
    key_elements: ['Producer: Grass converting sunlight', 'Primary consumer: Rabbit'],
    relationships: [],
    study_tips: [],
  });
  assert.equal(fallback.length, 2);
  assert.deepEqual(fallback[0], { label: 'Producer', role: 'Grass converting sunlight' });
  assert.deepEqual(fallback[1], { label: 'Primary consumer', role: 'Rabbit' });
});

test('stripLatexToPlainText converts inline LaTeX commands and math symbols to clean Unicode', () => {
  assert.equal(stripLatexToPlainText('$R_1 = 4\\Omega$'), 'R_1 = 4Ω');
  assert.equal(stripLatexToPlainText('$\\frac{dv}{dt} \\rightarrow 0$'), '(dv)/(dt) → 0');
  assert.equal(stripLatexToPlainText('$\\theta = 30^\\circ$'), 'θ = 30°');
});

test('buildStructuredDiagramMarkdown honors labelFormat plain vs latex', () => {
  const latexSample: StructuredDiagramAnalysis = {
    diagram_type: 'Physics Graph',
    overview: 'Plot of $v(t)$ with slope $\\frac{dv}{dt}$.',
    extracted_text: ['$\\Delta v = 10\\text{ m/s}$'],
    labels: [{ label: '$R_{eq}$', role: 'Equivalent resistance in $\\Omega$' }],
    schematic_structure: 'Linear ramp $\\alpha \\rightarrow \\beta$.',
    connections: [],
    key_elements: [],
    relationships: [],
    study_tips: [],
  };
  const plainMd = buildStructuredDiagramMarkdown(latexSample, { labelFormat: 'plain' });
  assert.ok(!plainMd.includes('$'), 'Plain text mode should strip $ delimiters');
  assert.match(plainMd, /\(dv\)\/\(dt\)/);
  assert.match(plainMd, /Ω/);

  const latexMd = buildStructuredDiagramMarkdown(latexSample, { labelFormat: 'latex' });
  assert.match(latexMd, /\$R_\{eq\}\$/);
});

test('normalizeDiagramPreferences and summarizeDiagramPreferences handle defaults safely', () => {
  const prefs = normalizeDiagramPreferences({ labelFormat: 'plain', detailLevel: 'concise', autoAnalyzeOnUpload: false });
  assert.equal(prefs.labelFormat, 'plain');
  assert.equal(prefs.detailLevel, 'concise');
  assert.equal(prefs.autoAnalyzeOnUpload, false);
  assert.equal(prefs.extractOcrText, true);
  assert.equal(summarizeDiagramPreferences(prefs), 'Plain text · Concise · Manual run');
});
