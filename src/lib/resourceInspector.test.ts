import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBatchInspectionPrompt,
  detectStimuliFromText,
  extractKeyConcepts,
  guessLevel,
  guessSubject,
  inspectResourceLocally,
  parseResourceInspection,
  summarizeInspections,
  dataUrlToMediaPart,
} from './resourceInspector';

const RICH_TEXT = [
  'Osmosis is the movement of water across a semi-permeable membrane.',
  '',
  'Table 1: potato mass change',
  '| Concentration | Mass change |',
  '|---|---|',
  '| 0.0 mol | +8% |',
  '| 0.3 mol | -12% |',
  '',
  'Figure 2: a labelled diagram of a potato cell in a concentrated solution.',
  'The cell membrane pulls away from the wall because water leaves the vacuole and the pressure drops.',
  '',
  'The rate of osmosis depends on the concentration gradient and the temperature of the solution.',
].join('\n');

test('subject and level guesses read the document, not a tag', () => {
  assert.equal(guessSubject(RICH_TEXT).subject, 'Biology');
  assert.equal(guessLevel('IGCSE Biology paper 2').level, 'IGCSE / Class 9-10');
  assert.equal(guessLevel('nothing useful here').level, 'Unspecified level');
});

test('local inspection extracts concepts and real stimuli from text', () => {
  const inspection = inspectResourceLocally({ id: 'r1', title: 'Osmosis notes', extractedText: RICH_TEXT });
  assert.equal(inspection.readability, 'readable');
  assert.ok(inspection.keyConcepts.includes('Osmosis'));
  assert.ok(inspection.stimuli.some((s) => s.kind === 'table'));
  assert.ok(inspection.stimuli.some((s) => s.kind === 'diagram' || s.kind === 'graph'));
  assert.equal(inspection.source, 'local');
  assert.ok(inspection.stimuli.every((s) => s.sourceResourceId === 'r1'));
});

test('a binary file is kept and marked unreadable, never silently dropped', () => {
  const inspection = inspectResourceLocally({ id: 'img1', title: 'Board photo', mimeType: 'image/jpeg' });
  assert.equal(inspection.readability, 'unreadable');
  assert.equal(inspection.stimuli.length, 0);
  assert.match(inspection.warnings.join(' '), /never invent/i);
});

test('markdown tables and numeric data sets are detected deterministically', () => {
  const stimuli = detectStimuliFromText(
    ['| Year | Rainfall |', '|---|---|', '| 2021 | 420 |', '| 2022 | 465 |', '', '12 34 56', '13 35 57', '14 36 58', '15 37 59'].join('\n'),
    'r2',
  );
  assert.ok(stimuli.some((s) => s.kind === 'table'));
  assert.ok(stimuli.some((s) => s.kind === 'data_set'));
});

test('key concepts prefer definitions and headings, and dedupe', () => {
  const concepts = extractKeyConcepts('# Kinematics\nSpeed is distance divided by time.\nSpeed is distance divided by time.');
  assert.equal(concepts[0], 'Kinematics');
  assert.equal(concepts.filter((c) => /^Speed$/i.test(c)).length, 1);
});

test('AI inspection output is validated, clamped, and stripped of invalid stimuli', () => {
  const fallback = inspectResourceLocally({ id: 'r3', title: 'Chemistry notes', extractedText: 'Acid is a proton donor.' });
  const parsed = parseResourceInspection(
    {
      subject: 'Chemistry',
      subjectConfidence: 7,
      level: 'A-Level / DP',
      levelConfidence: -2,
      keyConcepts: ['Acid', '', 'Proton donor'],
      stimuli: [
        { kind: 'table', title: 'Titration data', content: 'A sufficiently long table stimulus for the question.' },
        { kind: 'hologram', title: 'bad kind', content: 'This should be dropped because the kind is invalid.' },
        { kind: 'passage', title: 'too short', content: 'short' },
      ],
      readability: 'readable',
      warnings: ['Check page 3'],
    },
    fallback,
  );
  assert.equal(parsed.source, 'ai');
  assert.equal(parsed.subjectConfidence, 1);
  assert.equal(parsed.levelConfidence, 0);
  assert.deepEqual(parsed.keyConcepts, ['Acid', 'Proton donor']);
  assert.equal(parsed.stimuli.length, 1);
  assert.equal(parsed.stimuli[0].sourceResourceId, 'r3');
});

test('malformed AI output falls back safely instead of trusting junk', () => {
  const fallback = inspectResourceLocally({ id: 'r4', title: 'History source', extractedText: 'A treaty was signed.' });
  const parsed = parseResourceInspection(null, fallback);
  assert.equal(parsed.source, 'local');
  assert.match(parsed.warnings.join(' '), /used local inspection/i);
});

test('summary drives honest progress text and a mark recommendation', () => {
  const a = inspectResourceLocally({ id: 'r1', title: 'Osmosis', extractedText: RICH_TEXT });
  const b = inspectResourceLocally({ id: 'r2', title: 'Photo', mimeType: 'image/jpeg' });
  const summary = summarizeInspections([a, b]);
  assert.equal(summary.resourceCount, 2);
  assert.equal(summary.readableCount, 1);
  assert.ok(summary.concepts.length >= 1);
  assert.ok(summary.stimuli.length >= 2);
  assert.ok(summary.recommendedMarks >= 10 && summary.recommendedMarks <= 100);
  assert.match(summary.headline, /Detected .* key concept/);
  assert.match(summary.headline, /-mark paper/);
});

test('the inspection prompt includes every resource, including unrelated subjects', () => {
  const prompt = buildBatchInspectionPrompt([
    { id: 'bio', title: 'Biology notes', extractedText: 'cells' },
    { id: 'hist', title: 'History source', extractedText: 'a treaty' },
    { id: 'img', title: 'Board photo', mimeType: 'image/jpeg' },
  ]);
  assert.match(prompt, /bio/);
  assert.match(prompt, /hist/);
  assert.match(prompt, /img/);
  assert.match(prompt, /Do not skip a resource/);
  assert.match(prompt, /never filter by subject/);
});

test('binary payloads are parsed into multimodal parts, and unreadable ones stay visible', () => {
  const png = 'data:image/png;base64,' + Buffer.from('fake-png-bytes').toString('base64');
  const pdf = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.7 fake').toString('base64');
  assert.deepEqual(dataUrlToMediaPart(png), {
    mimeType: 'image/png',
    base64: Buffer.from('fake-png-bytes').toString('base64'),
  });
  assert.equal(dataUrlToMediaPart(pdf)?.mimeType, 'application/pdf');
  assert.equal(dataUrlToMediaPart('data:text/html;base64,PHNjcmlwdD4='), null);
  assert.equal(dataUrlToMediaPart(''), null);

  const withImage = inspectResourceLocally({ id: 'img', title: 'Board photo', dataUrl: png });
  assert.equal(withImage.readability, 'partial');
  assert.match(withImage.warnings.join(' '), /multimodal/i);

  const withoutPayload = inspectResourceLocally({ id: 'img2', title: 'Board photo' });
  assert.equal(withoutPayload.readability, 'unreadable');
  assert.match(withoutPayload.warnings.join(' '), /never invent/i);
});

