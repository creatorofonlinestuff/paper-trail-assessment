/**
 * Context-locked stimulus and diagram validation.
 *
 * A visual or passage is only accurate when it is bound to the question it
 * accompanies. This module extracts the quantities, units and references the
 * question actually states, then rejects or flags a stimulus/diagram that
 * contradicts them:
 *
 * - a diagram angle must equal the angle in the question,
 * - diagram axis units and labels must be the ones the question uses,
 * - a body label such as "m = 2 kg" cannot disagree with the stem,
 * - a data table must contain every column a question cites,
 * - every quantity a question cites must exist somewhere in its stimulus,
 * - a quoted span in a question must occur in the passage.
 *
 * The same canonical fingerprint is stored with each version of an asset, so
 * editing the question invalidates the lock instead of silently keeping a
 * stale diagram. Pure and deterministic: no clocks, no randomness, no I/O.
 */

import { fnv1a64 } from '../math/pcg64.ts';
import type { DiagramSpec } from '../diagrams/technicalDiagram.ts';

/* ------------------------------- primitives ------------------------------- */

export interface ContextQuantity {
  raw: string;
  value: number;
  unit: string;
}

export type ContextLockSeverity = 'error' | 'warning';

export interface ContextLockIssue {
  severity: ContextLockSeverity;
  code: string;
  message: string;
  field?: string;
}

export interface ContextLockResult {
  ok: boolean;
  issues: ContextLockIssue[];
  fingerprint: string;
  quantities: ContextQuantity[];
}

/** Structural subset of StimulusDraft; avoids a runtime import cycle. */
export interface StimulusLike {
  kind: string;
  title?: string;
  content?: string;
  author?: string;
  year?: string;
  provenance?: string;
  table?: { columns: string[]; rows: string[][] };
  scenario?: { apparatus?: string[]; variables?: string[]; safety?: string };
  caseStudy?: { context?: string; sources?: string[]; stakeholders?: string[] };
  videoUrl?: string;
  videoThumbnailUrl?: string;
  videoAttribution?: string;
  questions?: Array<{ label: string; marks: number; commandTerm?: string }>;
}

export interface AssetContextInput {
  questionText: string;
  stimulus?: StimulusLike;
  diagram?: DiagramSpec;
}

export function canonicalContextJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalContextJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalContextJson(item)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** Stable 64-bit FNV-1a fingerprint rendered as 16 hex characters. */
export function contextFingerprint(value: unknown): string {
  return fnv1a64(canonicalContextJson(value)).toString(16).padStart(16, '0');
}

/* ------------------------------ unit parsing ------------------------------ */

const UNIT_ALIASES: Record<string, string> = {
  meters: 'm',
  metres: 'm',
  meter: 'm',
  metre: 'm',
  centimeters: 'cm',
  centimetres: 'cm',
  centimeter: 'cm',
  centimetre: 'cm',
  millimeters: 'mm',
  millimetres: 'mm',
  kilometers: 'km',
  kilometres: 'km',
  kilograms: 'kg',
  grams: 'g',
  milligrams: 'mg',
  seconds: 's',
  sec: 's',
  minutes: 'min',
  hours: 'h',
  newtons: 'n',
  joules: 'j',
  watts: 'w',
  volts: 'v',
  amps: 'a',
  amperes: 'a',
  ohms: 'ω',
  degrees: '°',
  degree: '°',
  celsius: '°c',
  percent: '%',
  litres: 'l',
  liters: 'l',
  millilitres: 'ml',
  milliliters: 'ml',
};

const SQUARED_UNITS: Record<string, string> = { 'm/s2': 'm/s²', 'cm2': 'cm²', 'm2': 'm²', s2: 's²' };

export function normalizeUnit(raw: string): string {
  const key = String(raw || '')
    .toLowerCase()
    .replace(/\s+/g, '');
  const aliased = UNIT_ALIASES[key] ?? key;
  return SQUARED_UNITS[aliased] ?? aliased;
}

const KNOWN_UNITS = [
  'milliliters',
  'millilitres',
  'centimeters',
  'centimetres',
  'millimeters',
  'millimetres',
  'kilograms',
  'kilometers',
  'kilometres',
  'milligrams',
  'kilometres',
  'kilometers',
  'kilograms',
  'centimeter',
  'centimetre',
  'millimeter',
  'millimetre',
  'kilogram',
  'kilometer',
  'kilometre',
  'milligram',
  'seconds',
  'minutes',
  'degrees',
  'celsius',
  'meters',
  'metres',
  'newtons',
  'joules',
  'litres',
  'liters',
  'hours',
  'grams',
  'watts',
  'volts',
  'amps',
  'ohms',
  'm/s²',
  'm/s2',
  'km/h',
  'm/s',
  'kPa',
  'MPa',
  'cm²',
  'cm2',
  'meter',
  'metre',
  'minute',
  'degree',
  'second',
  'newton',
  'joule',
  'litre',
  'liter',
  'hour',
  'gram',
  'watt',
  'volt',
  'amp',
  'ohm',
  '%',
  '°C',
  '°',
  'kg',
  'mg',
  'km',
  'mm',
  'cm',
  'ms',
  'mol',
  'mL',
  'Pa',
  'Hz',
  'pH',
  'min',
  'N',
  'J',
  'W',
  'V',
  'A',
  'Ω',
  's',
  'm',
  'g',
  'L',
  'h',
].sort((left, right) => right.length - left.length);

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const QUANTITY_PATTERN = new RegExp(`(-?\\d+(?:\\.\\d+)?)\\s*(${KNOWN_UNITS.map(escapeRegExp).join('|')})(?![a-z0-9])`, 'gi');
const BARE_NUMBER_PATTERN = /-?\d+(?:\.\d+)?/g;

/** Every number-with-unit pair the text states, deduplicated by raw form. */
export function extractQuantities(text: string): ContextQuantity[] {
  const source = String(text || '');
  const seen = new Set<string>();
  const found: ContextQuantity[] = [];
  for (const match of source.matchAll(QUANTITY_PATTERN)) {
    const raw = match[0];
    const key = raw.toLowerCase().replace(/\s+/g, '');
    if (seen.has(key)) continue;
    seen.add(key);
    const value = Number(match[1]);
    if (!Number.isFinite(value)) continue;
    found.push({ raw, value, unit: normalizeUnit(match[2]) });
  }
  return found;
}

function bareNumbers(text: string): number[] {
  const source = String(text || '');
  return [...source.matchAll(BARE_NUMBER_PATTERN)].map((match) => Number(match[0])).filter((value) => Number.isFinite(value));
}

function mentions(text: string, needle: string): boolean {
  const haystack = String(text || '').toLowerCase();
  const target = String(needle || '')
    .toLowerCase()
    .replace(/[.;:]+$/, '')
    .trim();
  return target.length > 0 && haystack.includes(target);
}

function normalizeQuestionText(text: string): string {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function issue(
  severity: ContextLockSeverity,
  code: string,
  message: string,
  field?: string,
): ContextLockIssue {
  return { severity, code, message, ...(field ? { field } : {}) };
}

function result(issues: ContextLockIssue[], fingerprintSource: unknown, quantities: ContextQuantity[]): ContextLockResult {
  return {
    ok: !issues.some((entry) => entry.severity === 'error'),
    issues,
    fingerprint: contextFingerprint(fingerprintSource),
    quantities,
  };
}

/* ----------------------------- diagram locking ----------------------------- */

function finitePoints(series: NonNullable<DiagramSpec['series']>): number {
  return (series || []).reduce(
    (count, entry) => count + (entry.points || []).filter((point) => Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.y))).length,
    0,
  );
}

/**
 * Binds a diagram spec to the question stem. Structural faults are errors;
 * labels that are merely unreferenced are warnings so a terse stem still
 * passes, while a contradictory angle, unit or value is always an error.
 */
export function lockDiagramContext(questionText: string, spec: DiagramSpec | undefined | null): ContextLockResult {
  const issues: ContextLockIssue[] = [];
  const question = normalizeQuestionText(questionText);
  const quantities = extractQuantities(question);

  if (!spec || !spec.kind) {
    issues.push(issue('error', 'diagram.missing', 'No diagram specification was supplied.', 'diagram'));
    return result(issues, { question, diagram: null }, quantities);
  }

  const series = spec.series || [];
  const duplicateNames = series
    .map((entry) => String(entry.name || '').trim().toLowerCase())
    .filter((name, index, all) => name && all.indexOf(name) !== index);
  if (duplicateNames.length) {
    issues.push(issue('error', 'diagram.duplicate_series', `Duplicate series name: ${duplicateNames[0]}.`, 'series'));
  }
  series.forEach((entry, index) => {
    if (!String(entry.name || '').trim()) issues.push(issue('error', 'diagram.series_name', `Series ${index + 1} has no name.`, 'series'));
    if (!(entry.points || []).length) issues.push(issue('warning', 'diagram.empty_series', `Series "${entry.name || index + 1}" has no points.`, 'series'));
    if ((entry.points || []).some((point) => !Number.isFinite(Number(point.x)) || !Number.isFinite(Number(point.y)))) {
      issues.push(issue('error', 'diagram.non_finite_point', `Series "${entry.name || index + 1}" contains a non-finite point.`, 'series'));
    }
  });

  if (spec.kind === 'axes_chart') {
    if (!series.length || finitePoints(series) === 0) issues.push(issue('error', 'diagram.axes_data', 'An axes chart needs at least one finite data point.', 'series'));
    if (!String(spec.xLabel || '').trim() || !String(spec.yLabel || '').trim()) {
      issues.push(issue('warning', 'diagram.axis_labels', 'Label both axes so the chart is self-explanatory.', 'axes'));
    }
  }
  if (spec.kind === 'incline') {
    const angle = Number(spec.angleDeg);
    if (!Number.isFinite(angle) || angle <= 0 || angle >= 90) issues.push(issue('error', 'diagram.incline_angle', 'An incline needs an angle strictly between 0 and 90 degrees.', 'angleDeg'));
  }
  if (spec.kind === 'conical_pendulum') {
    const angle = Number(spec.angleDeg);
    if (!Number.isFinite(angle) || angle < 0 || angle >= 90) issues.push(issue('error', 'diagram.conical_angle', 'A conical pendulum needs an angle in [0, 90) degrees.', 'angleDeg'));
  }
  if (spec.kind === 'free_body' && !(spec.forces || []).length) {
    issues.push(issue('error', 'diagram.free_body_forces', 'A free-body diagram needs at least one force.', 'forces'));
  }
  if (spec.kind === 'circuit' && !(spec.circuit || []).length) {
    issues.push(issue('error', 'diagram.circuit_elements', 'A circuit diagram needs at least one element.', 'circuit'));
  }
  if (spec.kind === 'geometry') {
    if (!(spec.geometry || []).length) issues.push(issue('error', 'diagram.geometry_shapes', 'A geometry diagram needs at least one shape.', 'geometry'));
    (spec.geometry || []).forEach((shape, index) => {
      const dims = shape.kind === 'circle' ? [shape.r] : shape.kind === 'rectangle' ? [shape.w, shape.h] : [shape.w, shape.h];
      if (dims.some((value) => value !== undefined && (!Number.isFinite(Number(value)) || Number(value) <= 0))) {
        issues.push(issue('error', 'diagram.geometry_size', `Geometry shape ${index + 1} needs positive dimensions.`, 'geometry'));
      }
    });
  }

  if (!question) return result(issues, { question, diagram: spec }, quantities);

  const questionUnits = new Set(quantities.map((entry) => entry.unit));
  const declaredUnits = [spec.xUnit, spec.yUnit].filter((unit): unit is string => Boolean(String(unit || '').trim())).map(normalizeUnit);
  const unreferencedUnits = declaredUnits.filter((unit) => !questionUnits.has(unit));
  if (declaredUnits.length && questionUnits.size && unreferencedUnits.length) {
    issues.push(
      issue(
        'warning',
        'diagram.unit_unreferenced',
        `The diagram uses ${unreferencedUnits.join(', ')} but the question states ${[...questionUnits].join(', ')}. Check the axis units match the stem.`,
        'units',
      ),
    );
  }

  const questionAngles = quantities.filter((entry) => entry.unit === '°').map((entry) => entry.value);
  if (Number.isFinite(Number(spec.angleDeg)) && questionAngles.length) {
    const target = Number(spec.angleDeg);
    if (!questionAngles.some((value) => Math.abs(value - target) < 0.01)) {
      issues.push(
        issue(
          'error',
          'diagram.angle_mismatch',
          `The question states ${questionAngles.join('°, ')}° but the diagram is drawn at ${target}°.`,
          'angleDeg',
        ),
      );
    }
  }

  const bodyQuantities = extractQuantities(spec.bodyLabel || '');
  for (const body of bodyQuantities) {
    const sameUnit = quantities.filter((entry) => entry.unit === body.unit);
    if (sameUnit.length && !sameUnit.some((entry) => Math.abs(entry.value - body.value) < 1e-9)) {
      issues.push(
        issue(
          'error',
          'diagram.body_value_mismatch',
          `The diagram labels "${spec.bodyLabel}" but the question states ${sameUnit.map((entry) => entry.raw).join(', ')}.`,
          'bodyLabel',
        ),
      );
    }
  }

  const labels = [
    ...series.map((entry) => entry.name),
    ...(spec.forces || []).map((force) => force.label),
    ...(spec.circuit || []).map((element) => element.label),
    ...(spec.geometry || []).map((shape) => shape.label),
    ...(spec.annotations || []).map((annotation) => annotation.text),
  ].filter((label): label is string => Boolean(String(label || '').trim()));
  const missingLabels = [...new Set(labels)].filter((label) => !mentions(question, label));
  if (missingLabels.length) {
    issues.push(
      issue(
        'warning',
        'diagram.label_unreferenced',
        `These diagram labels are never mentioned in the question: ${missingLabels.slice(0, 6).join(', ')}.`,
        'labels',
      ),
    );
  }

  return result(issues, { question, diagram: spec }, quantities);
}

/* ----------------------------- stimulus locking ----------------------------- */

const REFERENCE_PATTERN = /\[([^\]\n]{1,60})\]|`([^`\n]{1,60})`|"([^"\n]{1,60})"/g;

interface ExtractedReference {
  value: string;
  /** Bracketed and backticked references are citations; quotes may be prose. */
  strict: boolean;
}

function extractReferences(text: string): ExtractedReference[] {
  const references = new Map<string, ExtractedReference>();
  for (const match of String(text || '').matchAll(REFERENCE_PATTERN)) {
    const value = (match[1] || match[2] || match[3] || '').trim();
    if (!value) continue;
    const key = value.toLowerCase();
    const strict = Boolean(match[1] || match[2]);
    references.set(key, { value, strict: strict || references.get(key)?.strict || false });
  }
  return [...references.values()];
}

function quotedSpans(text: string): string[] {
  return [...String(text || '').matchAll(/"([^"\n]{12,240})"/g)].map((match) => match[1].trim());
}

function tableCorpus(table: StimulusLike['table']): string {
  if (!table) return '';
  return [table.columns.join(' '), ...table.rows.map((row) => row.join(' '))].join(' ');
}

function stimulusCorpus(stimulus: StimulusLike): string {
  return [
    stimulus.title || '',
    stimulus.content || '',
    tableCorpus(stimulus.table),
    stimulus.scenario?.safety || '',
    (stimulus.scenario?.apparatus || []).join(' '),
    (stimulus.scenario?.variables || []).join(' '),
    stimulus.caseStudy?.context || '',
    (stimulus.caseStudy?.stakeholders || []).join(' '),
  ].join('\n');
}

/**
 * Binds a stimulus draft to the question stem and to its own sub-questions.
 * A cited [Column] that does not exist is an error; an uncited quantity or a
 * quoted span missing from the passage is a warning.
 */
export function lockStimulusContext(questionText: string, stimulus: StimulusLike | undefined | null): ContextLockResult {
  const issues: ContextLockIssue[] = [];
  if (!stimulus) {
    issues.push(issue('error', 'stimulus.missing', 'No stimulus was supplied.', 'stimulus'));
    return result(issues, { question: questionText, stimulus: null }, extractQuantities(questionText));
  }

  const question = normalizeQuestionText(questionText);
  const subQuestionText = (stimulus.questions || []).map((entry) => String(entry.label || '')).join('\n');
  const citedText = [question, subQuestionText].join('\n');
  const quantities = extractQuantities(citedText);
  const corpus = stimulusCorpus(stimulus);

  if (stimulus.kind === 'data_table' && !(stimulus.table?.columns.length)) {
    issues.push(issue('error', 'stimulus.table_missing', 'A data-table stimulus needs at least one column.', 'table'));
  }
  if (stimulus.table) {
    const columns = stimulus.table.columns.map((column) => String(column || '').trim());
    const duplicates = columns.filter((column, index) => column && columns.indexOf(column) !== index);
    if (duplicates.length) issues.push(issue('error', 'stimulus.duplicate_column', `Duplicate column: ${duplicates[0]}.`, 'table'));
    if (columns.some((column) => !column)) issues.push(issue('error', 'stimulus.empty_column', 'Every table column needs a header.', 'table'));
    const ragged = stimulus.table.rows.filter((row) => row.length !== columns.length).length;
    if (ragged) issues.push(issue('warning', 'stimulus.ragged_rows', `${ragged} row(s) do not match the ${columns.length} column header.`, 'table'));
  }

  if (stimulus.videoUrl && !stimulus.videoThumbnailUrl) {
    issues.push(issue('warning', 'stimulus.video_thumbnail', 'Attach the video thumbnail so the printed paper still works.', 'videoUrl'));
  }
  if (stimulus.videoUrl && !stimulus.videoAttribution) {
    issues.push(issue('warning', 'stimulus.video_attribution', 'Credit the video creator.', 'videoUrl'));
  }

  if (!citedText.trim()) return result(issues, { question, stimulus }, quantities);

  const references = extractReferences(citedText);
  if (stimulus.table?.columns.length) {
    const columns = stimulus.table.columns.map((column) => column.trim().toLowerCase());
    for (const reference of references) {
      const key = reference.value.toLowerCase();
      if (columns.includes(key)) continue;
      if (!reference.strict) continue;
      if (columns.some((column) => column.includes(key) || key.includes(column))) continue;
      issues.push(issue('error', 'stimulus.unknown_reference', `The question cites "${reference.value}" but the table has no such column.`, 'table'));
    }
  }

  const wantsData = /\b(table|dataset|data set|graph|chart|figure)\b/i.test(citedText);
  if (wantsData && !stimulus.table?.columns.length && !(stimulus.content || '').trim()) {
    issues.push(issue('warning', 'stimulus.referenced_missing', 'The question points at data that the stimulus does not contain.', 'table'));
  }

  const corpusNumbers = bareNumbers(corpus);
  const uncited = quantities
    .filter((entry) => !corpusNumbers.some((value) => Math.abs(value - entry.value) < 1e-9))
    .slice(0, 6);
  if (uncited.length) {
    issues.push(
      issue(
        'warning',
        'stimulus.uncited_quantity',
        `These question quantities never appear in the stimulus: ${uncited.map((entry) => entry.raw).join(', ')}.`,
        'content',
      ),
    );
  }

  for (const span of quotedSpans(question).slice(0, 5)) {
    if (!corpus.toLowerCase().includes(span.toLowerCase())) {
      issues.push(issue('warning', 'stimulus.quoted_span_missing', `Quoted span not found in the stimulus: "${span.slice(0, 60)}".`, 'content'));
    }
  }

  for (const variable of (stimulus.scenario?.variables || []).slice(0, 8)) {
    if (variable && !mentions(question, variable)) {
      issues.push(issue('warning', 'stimulus.variable_unreferenced', `Scenario variable "${variable}" is never mentioned in the question.`, 'scenario'));
    }
  }

  return result(issues, { question, stimulus }, quantities);
}

/** Runs both locks and returns one merged, fingerprintable verdict. */
export function validateAssetContext(input: AssetContextInput): ContextLockResult {
  const issues: ContextLockIssue[] = [];
  const quantities: ContextQuantity[] = [];
  if (input.diagram !== undefined) {
    const diagram = lockDiagramContext(input.questionText, input.diagram);
    issues.push(...diagram.issues);
    quantities.push(...diagram.quantities);
  }
  if (input.stimulus !== undefined) {
    const stimulus = lockStimulusContext(input.questionText, input.stimulus);
    issues.push(...stimulus.issues);
    quantities.push(...stimulus.quantities);
  }
  if (input.diagram === undefined && input.stimulus === undefined) {
    issues.push(issue('error', 'asset.missing', 'Supply a stimulus or a diagram to lock.', 'asset'));
  }
  const uniqueQuantities = [...new Map(quantities.map((entry) => [entry.raw.toLowerCase(), entry])).values()];
  return result(issues, { question: normalizeQuestionText(input.questionText), stimulus: input.stimulus ?? null, diagram: input.diagram ?? null }, uniqueQuantities);
}
