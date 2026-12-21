import test from 'node:test';
import assert from 'node:assert/strict';
import {
  contextFingerprint,
  extractQuantities,
  lockDiagramContext,
  lockStimulusContext,
  normalizeUnit,
  validateAssetContext,
  type StimulusLike,
} from './contextLock';
import {
  applyAssetVersion,
  assetContentHash,
  assetIsStale,
  createAssetVersion,
  latestAsset,
  type StudioAssetRecord,
} from './assetRegistry';

test('quantities are extracted with units and irrelevant numbers are ignored', () => {
  const quantities = extractQuantities('A 2 kg block on a 30° incline reaches 5 m/s² after 10 min; Q3 is worth 4 marks in 2024.');
  const units = quantities.map((entry) => entry.unit);
  assert.ok(units.includes('kg'));
  assert.ok(units.includes('°'));
  assert.ok(units.includes('m/s²'));
  assert.ok(units.includes('min'));
  assert.ok(!quantities.some((entry) => entry.raw.includes('marks')));
  assert.ok(!quantities.some((entry) => entry.value === 2024));
  assert.equal(quantities.filter((entry) => entry.raw === '2 kg').length, 1);
  assert.equal(normalizeUnit('Kilograms'), 'kg');
  assert.equal(normalizeUnit('m/s2'), 'm/s²');
  assert.equal(normalizeUnit('degrees'), '°');
});

test('diagram locks accept consistent context and reject contradictory angles and values', () => {
  const incline = { kind: 'incline' as const, angleDeg: 30, bodyLabel: 'm = 2 kg', forces: [{ label: 'Weight', angleDeg: 270, magnitude: 19.6 }] };
  const consistent = lockDiagramContext('A 2 kg block slides down a 30° incline. Draw the Weight force.', incline);
  assert.equal(consistent.ok, true, JSON.stringify(consistent.issues));
  assert.ok(consistent.fingerprint.match(/^[0-9a-f]{16}$/));

  const wrongAngle = lockDiagramContext('A block slides down a 45° incline.', incline);
  assert.equal(wrongAngle.ok, false);
  assert.ok(wrongAngle.issues.some((entry) => entry.code === 'diagram.angle_mismatch'));

  const wrongMass = lockDiagramContext('A block of m = 3 kg slides down a 30° incline.', incline);
  assert.equal(wrongMass.ok, false);
  assert.ok(wrongMass.issues.some((entry) => entry.code === 'diagram.body_value_mismatch'));

  const unitWarning = lockDiagramContext('The temperature is 20 °C.', {
    kind: 'axes_chart',
    xUnit: 's',
    yUnit: 'm',
    series: [{ name: 'Distance', points: [{ x: 0, y: 0 }, { x: 1, y: 2 }] }],
  });
  assert.equal(unitWarning.ok, true);
  assert.ok(unitWarning.issues.some((entry) => entry.code === 'diagram.unit_unreferenced'));
});

test('diagram locks catch structural faults', () => {
  assert.equal(lockDiagramContext('', undefined).ok, false);
  const badSeries = lockDiagramContext('', {
    kind: 'axes_chart',
    series: [
      { name: 'A', points: [{ x: 0, y: Number.NaN }] },
      { name: 'A', points: [] },
    ],
  });
  assert.equal(badSeries.ok, false);
  const codes = badSeries.issues.map((entry) => entry.code);
  assert.ok(codes.includes('diagram.duplicate_series'));
  assert.ok(codes.includes('diagram.non_finite_point'));
  assert.equal(lockDiagramContext('', { kind: 'circuit' }).ok, false);
  assert.equal(lockDiagramContext('', { kind: 'geometry' }).ok, false);
});

test('stimulus locks bind cited columns, quantities and quoted spans', () => {
  const stimulus: StimulusLike = {
    kind: 'data_table',
    title: 'Reaction rates',
    content: 'The rate doubles as temperature rises from 20 °C to 40 °C.',
    table: {
      columns: ['Temperature (°C)', 'Rate (mol/s)'],
      rows: [
        ['20', '0.4'],
        ['40', '0.8'],
        ['60'],
      ],
    },
    scenario: { variables: ['temperature', 'rate'] },
    questions: [{ label: 'Using [Rate (mol/s)], describe the trend at 20 °C.', marks: 4 }],
  };
  const locked = lockStimulusContext('At 20 °C the rate is 0.4 mol/s. The rate "doubles as temperature rises" from 20 °C to 40 °C.', stimulus);
  assert.equal(locked.ok, true, JSON.stringify(locked.issues));
  assert.ok(locked.issues.some((entry) => entry.code === 'stimulus.ragged_rows'));

  const missingColumn = lockStimulusContext('Use [Pressure (kPa)] from the table.', stimulus);
  assert.equal(missingColumn.ok, false);
  assert.ok(missingColumn.issues.some((entry) => entry.code === 'stimulus.unknown_reference'));

  const uncited = lockStimulusContext('At 99 °C the rate is 12 mol/s.', stimulus);
  assert.ok(uncited.issues.some((entry) => entry.code === 'stimulus.uncited_quantity'));

  const missingQuote = lockStimulusContext('The passage says "triples as pressure falls" exactly.', stimulus);
  assert.ok(missingQuote.issues.some((entry) => entry.code === 'stimulus.quoted_span_missing'));

  const noTable = lockStimulusContext('Study the table below.', { kind: 'case_study', content: '' });
  assert.ok(noTable.issues.some((entry) => entry.code === 'stimulus.referenced_missing'));
});

test('the merged asset context is order-independent and deterministic', () => {
  const left = validateAssetContext({
    questionText: 'A 30° incline with a 2 kg block.',
    diagram: { kind: 'incline', angleDeg: 30, bodyLabel: 'm = 2 kg' },
  });
  const right = validateAssetContext({
    questionText: 'A 30° incline with a 2 kg block.',
    diagram: { kind: 'incline', angleDeg: 30, bodyLabel: 'm = 2 kg' },
  });
  assert.deepEqual(left, right);
  assert.equal(contextFingerprint({ a: 1, b: [2, 3] }), contextFingerprint({ b: [2, 3], a: 1 }));
  assert.notEqual(contextFingerprint({ a: 1 }), contextFingerprint({ a: 2 }));
  assert.equal(validateAssetContext({ questionText: 'x' }).ok, false);
});

test('asset versions append, supersede and detect stale locks', () => {
  const draft = {
    assessmentId: 'paper-1',
    questionId: 'question-9',
    kind: 'diagram' as const,
    spec: { kind: 'incline' as const, angleDeg: 30, bodyLabel: 'm = 2 kg' },
    diagram: { kind: 'incline' as const, angleDeg: 30, bodyLabel: 'm = 2 kg' },
    questionText: 'A 2 kg block slides down a 30° incline.',
    nowMs: 1000,
  };
  const first = createAssetVersion(draft);
  assert.equal(first.record.version, 1);
  assert.equal(first.record.validation.ok, true);
  assert.deepEqual(first.supersededIds, []);

  const records = applyAssetVersion([], first);
  const second = createAssetVersion(
    { ...draft, spec: { ...draft.spec, title: 'Second revision' }, nowMs: 2000 },
    records,
  );
  assert.equal(second.record.version, 2);
  assert.deepEqual(second.supersededIds, [first.record.id]);
  assert.notEqual(second.record.contentHash, first.record.contentHash);
  assert.equal(second.record.validation.ok, true);

  const updated = applyAssetVersion(records, second);
  assert.equal(latestAsset(updated, 'question-9', 'diagram')?.version, 2);
  assert.equal(updated.filter((record) => !record.superseded).length, 1);

  assert.equal(assetIsStale(second.record, { questionText: draft.questionText, diagram: draft.diagram }), false);
  assert.equal(
    assetIsStale(second.record, {
      questionText: 'A 2 kg block slides down a 50° incline.',
      diagram: { kind: 'incline', angleDeg: 50, bodyLabel: 'm = 2 kg' },
    }),
    true,
  );

  const invalid = createAssetVersion({ ...draft, questionText: 'A 3 kg block slides down a 30° incline.' });
  assert.equal(invalid.record.validation.ok, false);
  assert.equal(assetContentHash({ a: 1 }), contextFingerprint({ a: 1 }));
  assert.throws(() => createAssetVersion({ ...draft, questionId: '' }), /question id/);
});
