/**
 * Per-question Builder studio state.
 *
 * Each card keeps three synchronized layers:
 * - `prompt`: stem, rubric/answer key, marks and a deterministic difficulty seed.
 * - `stimulus`: Rabin-chunked content blocks plus an optional product-quantized
 *   semantic fingerprint (locality-sensitive bag-of-words embedding -> PQ codes).
 * - `diagram`: a compact deterministic spec, a PCG64 seed and accessible
 *   ARIA title/description.
 *
 * Everything here is pure and JSON-safe: the Builder can persist it through
 * safeLocalStore, diff it in the Merkle-DAG history and restore it atomically.
 */

import { createPcg64, fnv1a64, seedFromString, seedToHex } from '../math/pcg64.ts';
import { rabinChunks } from '../versions/testVersionHistory.ts';
import type { DiagramForce, DiagramSpec } from '../diagrams/technicalDiagram.ts';

export const STUDIO_SCHEMA_VERSION = 1;

export type StudioStimulusKind = 'primary_source' | 'data_table' | 'lab_setup' | 'case_study';

export interface StudioPromptSpec {
  stem: string;
  rubric: string;
  marks: number;
  difficultySeed: string;
}

export interface StudioStimulusBlock {
  hash: string;
  bytes: number;
  preview: string;
}

export interface StudioStimulusSpec {
  kind: StudioStimulusKind;
  title: string;
  content: string;
  blocks: StudioStimulusBlock[];
  pqFingerprint: string;
  videoUrl: string;
  table?: { columns: string[]; rows: string[][] };
}

export interface StudioDiagramState {
  spec: DiagramSpec;
  pcg64Seed: string;
  ariaTitle: string;
  ariaDescription: string;
}

export interface QuestionStudioState {
  schemaVersion: number;
  questionKey: string;
  prompt: StudioPromptSpec;
  stimulus: StudioStimulusSpec;
  diagram: StudioDiagramState;
  updatedAtMs: number;
}

export type StudioStateMap = Record<string, QuestionStudioState>;

const PQ_DIMENSIONS = 64;
const PQ_SUBSPACES = 8;
const PQ_CENTROIDS = 256;
const PQ_SUBDIM = PQ_DIMENSIONS / PQ_SUBSPACES;

let pqCodebooks: Float64Array[] | null = null;

/**
 * Deterministic PQ codebooks. Random hyperplanes still preserve locality for
 * nearby bag-of-words vectors, and fixed codebooks make fingerprints comparable
 * across devices and sessions.
 */
function getPqCodebooks(): Float64Array[] {
  if (!pqCodebooks) {
    const generator = createPcg64('papertrail-pq-codebooks-v1', 1);
    pqCodebooks = Array.from({ length: PQ_SUBSPACES }, () => {
      const book = new Float64Array(PQ_CENTROIDS * PQ_SUBDIM);
      for (let index = 0; index < book.length; index += 1) {
        book[index] = generator.next() + generator.next() + generator.next() + generator.next() - 2;
      }
      return book;
    });
  }
  return pqCodebooks;
}

function embedText(text: string): Float64Array {
  const vector = new Float64Array(PQ_DIMENSIONS);
  const counts = new Map<string, number>();
  for (const token of String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9\u00c0-\u024f]+/u)
    .filter((word) => word.length > 1)) {
    counts.set(token, (counts.get(token) || 0) + 1);
  }
  for (const [token, count] of counts) {
    const hash = fnv1a64(token);
    const index = Number(hash % BigInt(PQ_DIMENSIONS));
    const sign = (hash >> 63n) & 1n ? -1 : 1;
    vector[index] += sign * (1 + Math.log(count));
  }
  let norm = 0;
  for (const value of vector) norm += value * value;
  const length = Math.sqrt(norm) || 1;
  for (let index = 0; index < vector.length; index += 1) vector[index] /= length;
  return vector;
}

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * Product-quantized semantic fingerprint: 8 subspaces x 8 bits = 8 bytes,
 * rendered as 11 base64url characters. Similar text yields similar codes.
 */
export function pqFingerprint(text: string): string {
  if (!String(text || '').trim()) return '';
  const vector = embedText(text);
  const codebooks = getPqCodebooks();
  const codes = new Uint8Array(PQ_SUBSPACES);
  for (let subspace = 0; subspace < PQ_SUBSPACES; subspace += 1) {
    const offset = subspace * PQ_SUBDIM;
    let best = 0;
    let bestDistance = Infinity;
    for (let centroid = 0; centroid < PQ_CENTROIDS; centroid += 1) {
      let distance = 0;
      const base = centroid * PQ_SUBDIM;
      for (let dim = 0; dim < PQ_SUBDIM; dim += 1) {
        const difference = vector[offset + dim] - codebooks[subspace][base + dim];
        distance += difference * difference;
      }
      if (distance < bestDistance) {
        bestDistance = distance;
        best = centroid;
      }
    }
    codes[subspace] = best;
  }
  let out = '';
  for (let index = 0; index < codes.length; index += 3) {
    const a = codes[index];
    const b = index + 1 < codes.length ? codes[index + 1] : 0;
    const c = index + 2 < codes.length ? codes[index + 2] : 0;
    out += B64URL[a >> 2];
    out += B64URL[((a & 3) << 4) | (b >> 4)];
    if (index + 1 < codes.length) out += B64URL[((b & 15) << 2) | (c >> 6)];
    if (index + 2 < codes.length) out += B64URL[c & 63];
  }
  return out;
}

export function stimulusBlocks(content: string): StudioStimulusBlock[] {
  return rabinChunks(String(content || '')).map((chunk) => ({
    hash: fnv1a64(chunk).toString(16).padStart(16, '0'),
    bytes: new TextEncoder().encode(chunk).length,
    preview: chunk.slice(0, 80),
  }));
}

export function questionStudioKey(question: any, index: number): string {
  return String(question?.id || question?.client_id || `pos-${index}`);
}

function classifyStimulus(question: any): StudioStimulusKind {
  const type = String(question?.question_type || '');
  if (type === 'data_analysis') return 'data_table';
  if (type === 'compare_contrast') return 'case_study';
  if (type === 'multimedia_response' || String(question?.video_data_url || '').trim()) return 'lab_setup';
  return 'primary_source';
}

export function promptSpecFromQuestion(question: any): StudioPromptSpec {
  const criteria = Array.isArray(question?.criteria)
    ? question.criteria
        .map((criterion: any) => String(criterion?.descriptor || criterion?.name || criterion?.criterion_id || '').trim())
        .filter(Boolean)
    : [];
  const rubric = [criteria.join('\n'), String(question?.answer_key || ''), String(question?.explanation || '')]
    .filter(Boolean)
    .join('\n')
    .trim();
  const marks = Math.max(0, Number(question?.marks) || 0);
  const difficultySeed = seedToHex(
    seedFromString(
      [
        String(question?.question_type || 'long'),
        marks,
        String(question?.bloom_level || ''),
        String(question?.label || ''),
      ].join('|'),
    ),
  );
  return { stem: String(question?.prompt || ''), rubric, marks, difficultySeed };
}

export function stimulusSpecFromQuestion(question: any): StudioStimulusSpec {
  const content = String(question?.source || '');
  return {
    kind: classifyStimulus(question),
    title: String(question?.media_caption || ''),
    content,
    blocks: stimulusBlocks(content),
    pqFingerprint: pqFingerprint(`${content} ${question?.prompt || ''}`),
    videoUrl: String(question?.youtube_url || ''),
  };
}

export function defaultDiagramSpec(question: any): DiagramSpec {
  const title = String(question?.media_caption || question?.label || 'Technical diagram');
  const type = String(question?.question_type || '');
  if (type === 'data_analysis') {
    return {
      kind: 'axes_chart',
      title,
      xLabel: 'x',
      yLabel: 'y',
      series: [{ name: 'Series 1', points: [{ x: 0, y: 2 }, { x: 2, y: 5 }, { x: 4, y: 9 }] }],
    };
  }
  const forces: DiagramForce[] = [
    { label: 'N', angleDeg: 90, magnitude: 2 },
    { label: 'mg', angleDeg: 270, magnitude: 2 },
    { label: 'F', angleDeg: 0, magnitude: 1.5 },
  ];
  return { kind: 'free_body', title, bodyLabel: 'm', forces, caption: String(question?.prompt || '').slice(0, 120) };
}

export function diagramStateFromQuestion(question: any): StudioDiagramState {
  const spec = defaultDiagramSpec(question);
  const seed = seedToHex(seedFromString(`${questionStudioKey(question, 0)}:${spec.kind}`));
  return {
    spec,
    pcg64Seed: seed,
    ariaTitle: String(spec.title || 'Technical diagram').slice(0, 160),
    ariaDescription: String(spec.caption || question?.prompt || 'Diagram illustrating the question.').slice(0, 400),
  };
}

export function createQuestionStudioState(question: any, index: number): QuestionStudioState {
  return {
    schemaVersion: STUDIO_SCHEMA_VERSION,
    questionKey: questionStudioKey(question, index),
    prompt: promptSpecFromQuestion(question),
    stimulus: stimulusSpecFromQuestion(question),
    diagram: diagramStateFromQuestion(question),
    updatedAtMs: 0,
  };
}

function asRecord(value: unknown): Record<string, any> {
  return value && typeof value === 'object' ? (value as Record<string, any>) : {};
}

function boundedString(value: unknown, max: number, fallback = ''): string {
  const text = typeof value === 'string' ? value : value == null ? fallback : String(value);
  return text.slice(0, max);
}

function boundedNumber(value: unknown, min: number, max: number, fallback: number): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

/** Never throws: a drifted or corrupt record degrades to derived defaults. */
export function normalizeQuestionStudioState(raw: unknown, question: any, index: number): QuestionStudioState {
  const base = createQuestionStudioState(question, index);
  const record = asRecord(raw);
  const prompt = asRecord(record.prompt);
  const stimulus = asRecord(record.stimulus);
  const diagram = asRecord(record.diagram);
  const stimulusContent = boundedString(stimulus.content, 200_000, base.stimulus.content);
  const spec = asRecord(diagram.spec);
  const normalizedDiagram: DiagramSpec = {
    ...base.diagram.spec,
    ...(Object.keys(spec).length ? (spec as unknown as DiagramSpec) : {}),
    kind: ['axes_chart', 'free_body', 'incline', 'conical_pendulum', 'circuit', 'geometry'].includes(String(spec.kind))
      ? (spec.kind as DiagramSpec['kind'])
      : base.diagram.spec.kind,
    forces: Array.isArray(spec.forces)
      ? spec.forces.slice(0, 8).map((force: any) => ({
          label: boundedString(force?.label, 16, 'F'),
          angleDeg: boundedNumber(force?.angleDeg, -360, 360, 0),
          magnitude: boundedNumber(force?.magnitude, 0, 10, 1),
        }))
      : base.diagram.spec.forces,
  };
  return {
    schemaVersion: STUDIO_SCHEMA_VERSION,
    questionKey: boundedString(record.questionKey, 120, base.questionKey),
    prompt: {
      stem: boundedString(prompt.stem, 20_000, base.prompt.stem),
      rubric: boundedString(prompt.rubric, 20_000, base.prompt.rubric),
      marks: boundedNumber(prompt.marks, 0, 500, base.prompt.marks),
      difficultySeed: /^[0-9a-f]{1,32}$/i.test(String(prompt.difficultySeed || ''))
        ? String(prompt.difficultySeed)
        : base.prompt.difficultySeed,
    },
    stimulus: {
      kind: ['primary_source', 'data_table', 'lab_setup', 'case_study'].includes(String(stimulus.kind))
        ? (stimulus.kind as StudioStimulusKind)
        : base.stimulus.kind,
      title: boundedString(stimulus.title, 140, base.stimulus.title),
      content: stimulusContent,
      blocks: stimulusBlocks(stimulusContent),
      pqFingerprint: pqFingerprint(`${stimulusContent} ${question?.prompt || ''}`),
      videoUrl: boundedString(stimulus.videoUrl, 500, base.stimulus.videoUrl),
      ...(stimulus.table && Array.isArray(stimulus.table.columns)
        ? {
            table: {
              columns: stimulus.table.columns.slice(0, 30).map((column: unknown) => boundedString(column, 80)),
              rows: Array.isArray(stimulus.table.rows)
                ? stimulus.table.rows.slice(0, 500).map((row: unknown) =>
                    Array.isArray(row) ? row.slice(0, 30).map((cell: unknown) => boundedString(cell, 200)) : [],
                  )
                : [],
            },
          }
        : {}),
    },
    diagram: {
      spec: normalizedDiagram,
      pcg64Seed: /^[0-9a-f]{1,32}$/i.test(String(diagram.pcg64Seed || '')) ? String(diagram.pcg64Seed) : base.diagram.pcg64Seed,
      ariaTitle: boundedString(diagram.ariaTitle, 160, base.diagram.ariaTitle),
      ariaDescription: boundedString(diagram.ariaDescription, 400, base.diagram.ariaDescription),
    },
    updatedAtMs: boundedNumber(record.updatedAtMs, 0, Number.MAX_SAFE_INTEGER, 0),
  };
}

export function normalizeStudioStateMap(raw: unknown): StudioStateMap {
  const record = asRecord(raw);
  const out: StudioStateMap = {};
  for (const [key, value] of Object.entries(record)) {
    const entry = asRecord(value);
    out[key] = normalizeQuestionStudioState(entry, { prompt: '', source: '' }, 0);
  }
  return out;
}

/** Deterministically perturb diagram parameters from a PCG64 seed. */
export function applyDiagramSeed(spec: DiagramSpec, seed: string): DiagramSpec {
  const generator = createPcg64(seed || '0', seedFromString(spec.kind));
  const nextAngle = (base: number, spread: number) => Math.round(Math.max(0, Math.min(80, base + (generator.next() - 0.5) * spread)));
  const forces = (spec.forces || []).map((force) => ({
    ...force,
    angleDeg: Math.round((((force.angleDeg + (generator.next() - 0.5) * 20) % 360) + 360) % 360),
    magnitude: Math.round(Math.max(0.5, Math.min(4, force.magnitude * (0.85 + generator.next() * 0.3))) * 10) / 10,
  }));
  return {
    ...spec,
    angleDeg: spec.angleDeg == null ? spec.angleDeg : nextAngle(Number(spec.angleDeg), 12),
    forces: forces.length ? forces : spec.forces,
  };
}

export function studioStateContent(state: QuestionStudioState): string {
  return [
    `seed:${state.diagram.pcg64Seed}`,
    `pq:${state.stimulus.pqFingerprint}`,
    `blocks:${state.stimulus.blocks.map((block) => block.hash).join(',')}`,
    `diagram:${JSON.stringify(state.diagram.spec)}`,
    `stimulus:${state.stimulus.content}`,
  ].join('\n');
}
