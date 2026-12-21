/**
 * Free-response rubric auto-grader.
 *
 * Responses are embedded deterministically (hashing trick over word unigrams,
 * bigrams and character 4-grams), rubric band descriptors become PQ centroids,
 * and a response is matched to a band with asymmetric distance computation:
 *
 *   code   = PQ.encode(band centroid)        one byte per subspace
 *   sim(q) = cosine(q, PQ.decode(code))        approximate, cheap to compare
 *   CI     = Wilson score interval            deterministic, no sampling
 *
 * Product Quantization keeps a whole rubric in a few hundred bytes, so a
 * paper's grading payload stays small enough to seal in the exam envelope.
 * A 64-bit SimHash of the same embedding powers plagiarism and collusion
 * detection: near-duplicates differ in only a few bits, so similarity is one
 * XOR plus a popcount.
 *
 * The grader is advisory. Every result carries its confidence interval and
 * `needsReview` flag, and `applyTeacherOverride` records the teacher's final
 * mark - the teacher always keeps sovereignty.
 */

import {
  ProductQuantizer,
  hammingDistance64,
  simHash64,
  simHashHex,
} from '../math/semanticHash.ts';

export type BoardFamily = 'ib-myp' | 'ap' | 'custom';

export interface RubricBand {
  id?: string;
  label: string;
  marks: number;
  descriptor: string;
  exemplars?: string[];
}

export interface RubricCriterion {
  id: string;
  name: string;
  maxMarks: number;
  bands: RubricBand[];
  weight?: number;
}

export interface CriterionRubric {
  id: string;
  title: string;
  board: BoardFamily;
  boardLabel?: string;
  criteria: RubricCriterion[];
}

/* ------------------------------- text embedding ------------------------------- */

export interface EmbedOptions {
  dimensions?: number;
  seed?: string | number;
  charNgrams?: boolean;
}

export const DEFAULT_EMBEDDING_DIMENSIONS = 96;

/** Lowercased word unigrams, bigrams and (optionally) character 4-grams. */
export function tokenizeForEmbedding(text: string, options: Pick<EmbedOptions, 'charNgrams'> = {}): string[] {
  const normalized = String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return [];
  const words = normalized.split(' ').filter((word) => word.length > 1);
  const tokens = [...words];
  for (let index = 0; index + 1 < words.length; index += 1) tokens.push(`${words[index]}_${words[index + 1]}`);
  if (options.charNgrams !== false) {
    for (let index = 0; index + 4 <= normalized.length; index += 1) {
      const gram = normalized.slice(index, index + 4);
      if (!gram.includes(' ')) tokens.push(`#${gram}`);
    }
  }
  return tokens;
}

function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function l2Normalize(vector: readonly number[]): number[] {
  let norm = 0;
  for (const value of vector) norm += value * value;
  norm = Math.sqrt(norm);
  if (!norm) return vector.map(() => 0);
  return vector.map((value) => Number((value / norm).toFixed(8)));
}

export function cosineSimilarity(left: readonly number[], right: readonly number[]): number {
  const length = Math.min(left.length, right.length);
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < length; index += 1) {
    const a = Number(left[index] || 0);
    const b = Number(right[index] || 0);
    dot += a * b;
    leftNorm += a * a;
    rightNorm += b * b;
  }
  if (!leftNorm || !rightNorm) return 0;
  return dot / Math.sqrt(leftNorm * rightNorm);
}

/** Signed hashing trick: stable for a given (seed, dimensions). */
export function embedText(text: string, options: EmbedOptions = {}): number[] {
  const dimensions = Math.max(8, Math.min(512, Math.trunc(Number(options.dimensions) || DEFAULT_EMBEDDING_DIMENSIONS)));
  const seed = String(options.seed ?? 'free-response');
  const vector = new Array<number>(dimensions).fill(0);
  for (const token of tokenizeForEmbedding(text, options)) {
    const hash = fnv1a(`${seed}:${token}`);
    const sign = fnv1a(`${token}:sign:${seed}`) & 1 ? 1 : -1;
    vector[hash % dimensions] += sign;
  }
  return l2Normalize(vector);
}

/* ---------------------------------- rubrics ---------------------------------- */

const MYP_BANDS: Record<string, string[]> = {
  A: [
    'No knowledge of the topic is shown.',
    'Limited knowledge; few correct ideas are communicated.',
    'Basic knowledge is shown with some correct terminology.',
    'Sound knowledge with accurate terminology and mostly correct explanation.',
    'Excellent, precise knowledge applied consistently and independently.',
  ],
  B: [
    'No research question or method is stated.',
    'An incomplete method with little relevant data is attempted.',
    'A basic method is followed and some data is collected.',
    'A clear method is justified and data is recorded accurately.',
    'A rigorous, well-justified method with perceptive data treatment.',
  ],
  C: [
    'Communication is unclear and conventions are missing.',
    'Limited organization; few conventions are used correctly.',
    'Adequate organization with basic conventions and some supporting detail.',
    'Clear, organized communication with correct conventions and relevant evidence.',
    'Precise, coherent communication with a command of conventions and well-chosen evidence.',
  ],
  D: [
    'No ideas are evaluated or connected.',
    'Limited analysis; ideas are mostly simple or unsupported.',
    'Some analysis of ideas, with basic connections or evidence.',
    'Sound analysis that evaluates ideas against evidence.',
    'Perceptive critical thinking that synthesizes ideas and evaluates evidence insightfully.',
  ],
};

const MYP_NAMES: Record<string, string> = {
  A: 'Knowing and understanding',
  B: 'Investigating',
  C: 'Communicating',
  D: 'Critical thinking',
};

const MYP_BAND_MARKS = [0, 2, 4, 6, 8];

export function mypRubric(options: { title?: string; descriptors?: Partial<Record<'A' | 'B' | 'C' | 'D', string[]>> } = {}): CriterionRubric {
  const criteria: RubricCriterion[] = (['A', 'B', 'C', 'D'] as const).map((letter) => {
    const descriptors = options.descriptors?.[letter] ?? MYP_BANDS[letter];
    return {
      id: `myp-${letter.toLowerCase()}`,
      name: `Criterion ${letter} · ${MYP_NAMES[letter]}`,
      maxMarks: 8,
      bands: MYP_BAND_MARKS.map((marks, index) => ({
        id: `myp-${letter.toLowerCase()}-band-${index}`,
        label: index === 0 ? 'Band 0' : `Band ${index} · ${MYP_BAND_MARKS[index - 1] + 1}-${marks}`,
        marks,
        descriptor: descriptors[index] || MYP_BANDS[letter][index] || '',
      })),
    };
  });
  return {
    id: 'myp-standard',
    title: options.title || 'IB MYP Criterion Rubric',
    board: 'ib-myp',
    boardLabel: 'IB Middle Years Programme',
    criteria,
  };
}

function linearBands(criterionName: string, maxMarks: number): RubricBand[] {
  const max = Math.max(1, Math.trunc(maxMarks));
  const step = max <= 2 ? 1 : Math.ceil(max / 4);
  const marks = new Set<number>([0, max]);
  for (let value = step; value < max; value += step) marks.add(value);
  return [...marks]
    .sort((left, right) => left - right)
    .map((value, index, all) => ({
      id: `${criterionName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-band-${value}`,
      label: `${value} / ${max}`,
      marks: value,
      descriptor: `${criterionName} at ${value} of ${max} marks: ${
        value === 0
          ? 'no credit is earned.'
          : value === max
            ? 'the response is complete, precise and independent.'
            : index === all.length - 2
              ? 'the response is accurate with minor gaps.'
              : 'the response is partial and needs more development.'
      }`,
    }));
}

const AP_DESCRIPTORS = [
  'No defensible thesis and no evidence.',
  'A thesis is attempted but evidence is thin or restated.',
  'A defensible thesis with some relevant evidence and uneven commentary.',
  'A clear thesis supported by relevant evidence with adequate commentary.',
  'A well-reasoned argument with consistently supported commentary.',
  'A complex argument that explains the significance of the evidence.',
  'A sophisticated argument that earns every available point.',
];

export function apRubric(options: { title?: string; maxMarks?: number } = {}): CriterionRubric {
  const max = Math.max(2, Math.min(9, Math.trunc(Number(options.maxMarks) || 6)));
  return {
    id: 'ap-free-response',
    title: options.title || 'AP Free-Response Rubric',
    board: 'ap',
    boardLabel: 'Advanced Placement',
    criteria: [
      {
        id: 'ap-argument',
        name: 'Argument & Evidence',
        maxMarks: max,
        bands: Array.from({ length: max + 1 }, (_, marks) => ({
          id: `ap-argument-${marks}`,
          label: `${marks} / ${max}`,
          marks,
          descriptor: AP_DESCRIPTORS[Math.min(AP_DESCRIPTORS.length - 1, marks)] || `Argument at ${marks} of ${max}.`,
        })),
      },
    ],
  };
}

export interface CustomCriterionInput {
  id: string;
  name: string;
  maxMarks: number;
  bands?: Array<{ label?: string; marks: number; descriptor: string; exemplars?: string[] }>;
}

export function customRubric(input: {
  id: string;
  title: string;
  boardLabel?: string;
  criteria: CustomCriterionInput[];
}): CriterionRubric {
  const criteria: RubricCriterion[] = (input.criteria || []).map((criterion) => ({
    id: String(criterion.id),
    name: String(criterion.name),
    maxMarks: Math.max(1, Math.trunc(Number(criterion.maxMarks) || 1)),
    bands: criterion.bands?.length
      ? criterion.bands.map((band, index) => ({
          id: `${criterion.id}-band-${index}`,
          label: band.label || `${band.marks}`,
          marks: Number(band.marks),
          descriptor: band.descriptor,
          exemplars: band.exemplars,
        }))
      : linearBands(criterion.name, criterion.maxMarks),
  }));
  return {
    id: input.id,
    title: input.title,
    board: 'custom',
    boardLabel: input.boardLabel || 'Custom board',
    criteria,
  };
}

export function validateRubric(rubric: CriterionRubric): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  if (!rubric?.id) issues.push('The rubric needs an id.');
  if (!Array.isArray(rubric?.criteria) || rubric.criteria.length === 0) issues.push('The rubric needs at least one criterion.');
  const seen = new Set<string>();
  for (const criterion of rubric?.criteria ?? []) {
    if (!criterion.id) issues.push('A criterion is missing its id.');
    if (seen.has(criterion.id)) issues.push(`Duplicate criterion id ${criterion.id}.`);
    seen.add(criterion.id);
    if (!(criterion.maxMarks > 0)) issues.push(`Criterion ${criterion.id} needs maxMarks > 0.`);
    if (!criterion.bands?.length) issues.push(`Criterion ${criterion.id} needs at least one band.`);
    for (const band of criterion.bands ?? []) {
      if (!Number.isFinite(band.marks) || band.marks < 0 || band.marks > criterion.maxMarks) {
        issues.push(`Criterion ${criterion.id} has a band outside 0..${criterion.maxMarks}.`);
      }
      if (!String(band.descriptor || '').trim()) issues.push(`Criterion ${criterion.id} has a band without a descriptor.`);
    }
  }
  return { ok: issues.length === 0, issues };
}

/* ------------------------------ PQ rubric centroids ------------------------------ */

export interface RubricBandCentroid {
  bandId: string;
  label: string;
  marks: number;
  descriptor: string;
  code: number[];
  vector: number[];
}

export interface RubricCriterionCentroids {
  criterionId: string;
  name: string;
  maxMarks: number;
  bands: RubricBandCentroid[];
}

export interface RubricCentroidModel {
  v: 1;
  rubricId: string;
  dimensions: number;
  pq: string;
  criteria: RubricCriterionCentroids[];
  createdAtMs: number;
}

export function buildRubricCentroids(
  rubric: CriterionRubric,
  options: { dimensions?: number; seed?: string | number; nowMs?: number } = {},
): RubricCentroidModel {
  const validation = validateRubric(rubric);
  if (!validation.ok) throw new Error(`Invalid rubric: ${validation.issues.join(' ')}`);
  const dimensions = Math.max(8, Math.min(512, Math.trunc(Number(options.dimensions) || DEFAULT_EMBEDDING_DIMENSIONS)));
  const seed = options.seed ?? `rubric:${rubric.id}`;
  const embed = (text: string) => embedText(text, { dimensions, seed, charNgrams: false });

  const training: number[][] = [];
  for (const criterion of rubric.criteria) {
    for (const band of criterion.bands) {
      training.push(embed(`${criterion.name} ${band.descriptor}`));
      for (const exemplar of band.exemplars ?? []) training.push(embed(exemplar));
    }
  }
  const pq = new ProductQuantizer({
    subspaces: Math.min(8, dimensions),
    centroids: Math.min(32, Math.max(2, training.length)),
    iterations: 6,
    seed,
  }).train(training);

  const criteria: RubricCriterionCentroids[] = rubric.criteria.map((criterion) => ({
    criterionId: criterion.id,
    name: criterion.name,
    maxMarks: criterion.maxMarks,
    bands: criterion.bands.map((band, index) => {
      const vectors = [embed(`${criterion.name} ${band.descriptor}`), ...(band.exemplars ?? []).map(embed)];
      const vector = l2Normalize(
        Array.from({ length: dimensions }, (_, dimension) =>
          vectors.reduce((sum, entry) => sum + (entry[dimension] || 0), 0) / vectors.length,
        ),
      );
      return {
        bandId: band.id || `${criterion.id}-band-${index}`,
        label: band.label,
        marks: Number(band.marks),
        descriptor: String(band.descriptor || ''),
        code: [...pq.encode(vector)],
        vector,
      };
    }),
  }));

  return { v: 1, rubricId: rubric.id, dimensions, pq: pq.serialize(), criteria, createdAtMs: Number(options.nowMs) || 0 };
}

export function deserializeRubricCentroids(payload: string | RubricCentroidModel): RubricCentroidModel {
  const parsed = typeof payload === 'string' ? (JSON.parse(payload) as RubricCentroidModel) : payload;
  if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.criteria) || !parsed.pq) {
    throw new Error('Not a Papertrail rubric-centroid payload.');
  }
  return parsed;
}

function bandSimilarity(query: readonly number[], band: RubricBandCentroid, quantizer: ProductQuantizer): number {
  const decoded = quantizer.decode(band.code);
  const cosine = cosineSimilarity(query, decoded);
  return Number(Math.max(0, Math.min(1, cosine)).toFixed(4));
}

/* ------------------------------- confidence math ------------------------------- */

/** Wilson score interval for a proportion; deterministic and sample-size aware. */
export function wilsonInterval(successes: number, trials: number, z = 1.96): { low: number; high: number } {
  const n = Math.max(1, Math.trunc(trials));
  const p = Math.max(0, Math.min(1, Number(successes) / n));
  const z2 = z * z;
  const denominator = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denominator;
  const margin = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denominator;
  return {
    low: Number(Math.max(0, center - margin).toFixed(4)),
    high: Number(Math.min(1, center + margin).toFixed(4)),
  };
}

/* ---------------------------------- grading ---------------------------------- */

export interface PeerResponse {
  responseId: string;
  text: string;
  studentId?: string;
}

export interface TeacherOverride {
  criterionId: string;
  marks: number;
  teacherId: string;
  note: string;
  atMs?: number;
}

export interface CriterionGrade {
  criterionId: string;
  criterionName: string;
  awarded: number;
  maxMarks: number;
  bandLabel: string;
  similarity: number;
  confidenceLow: number;
  confidenceHigh: number;
  confidence: number;
  needsReview: boolean;
  rationale: string;
  evidenceTerms: string[];
  topBands: Array<{ label: string; marks: number; similarity: number }>;
  override?: TeacherOverride;
}

export interface IntegrityMatch {
  kind: 'plagiarism' | 'collusion';
  referenceId: string;
  studentId?: string;
  simhash: string;
  hammingDistance: number;
  similarity: number;
  confidenceLow: number;
  confidenceHigh: number;
  severity: 'low' | 'medium' | 'high';
}

export interface FreeResponseGrade {
  responseId: string;
  studentId?: string;
  rubricId: string;
  board: BoardFamily;
  criteria: CriterionGrade[];
  totalAwarded: number;
  totalMax: number;
  percentage: number;
  simhash: string;
  integrity: IntegrityMatch[];
  needsTeacherReview: boolean;
  gradedAtMs: number;
  overrides: TeacherOverride[];
}

export interface FreeResponseInput {
  responseId: string;
  text: string;
  rubric: CriterionRubric;
  studentId?: string;
  peerResponses?: PeerResponse[];
}

export interface GradingOptions {
  centroids?: RubricCentroidModel;
  dimensions?: number;
  plagiarismThreshold?: number;
  reviewConfidence?: number;
  nowMs?: number;
  overrides?: TeacherOverride[];
}

function overlapTerms(text: string, descriptor: string): string[] {
  const stop = new Set(['the', 'and', 'with', 'that', 'this', 'from', 'for', 'are', 'was', 'were', 'has', 'have', 'not', 'but', 'its', 'into', 'than']);
  const descriptorWords = new Set(
    String(descriptor || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((word) => word.length > 3 && !stop.has(word)),
  );
  const seen = new Set<string>();
  const shared: string[] = [];
  for (const word of String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)) {
    if (descriptorWords.has(word) && !seen.has(word)) {
      seen.add(word);
      shared.push(word);
    }
  }
  return shared.slice(0, 6);
}

export function gradeFreeResponse(input: FreeResponseInput, options: GradingOptions = {}): FreeResponseGrade {
  if (!input?.responseId) throw new Error('A response id is required.');
  if (!input.rubric) throw new Error('A rubric is required.');
  const nowMs = Number(options.nowMs) || 0;
  const centroids = options.centroids ?? buildRubricCentroids(input.rubric, { dimensions: options.dimensions, nowMs });
  if (centroids.rubricId !== input.rubric.id) {
    throw new Error(`Centroids were trained for ${centroids.rubricId}, not ${input.rubric.id}.`);
  }
  const quantizer = ProductQuantizer.deserialize(centroids.pq);
  const query = embedText(input.text, { dimensions: centroids.dimensions });
  const tokenCount = Math.max(1, tokenizeForEmbedding(input.text).length);
  const reviewConfidence = Math.max(0, Math.min(1, Number(options.reviewConfidence ?? 0.55)));

  const criteria: CriterionGrade[] = input.rubric.criteria.map((criterion) => {
    const model = centroids.criteria.find((entry) => entry.criterionId === criterion.id);
    if (!model) throw new Error(`The centroid model is missing criterion ${criterion.id}.`);
    const scored = model.bands
      .map((band) => ({ band, similarity: bandSimilarity(query, band, quantizer) }))
      .sort((left, right) => right.similarity - left.similarity || right.band.marks - left.band.marks);
    const top = scored[0];
    const runnerUp = scored[1];
    const interval = wilsonInterval(top.similarity * tokenCount, tokenCount);
    const width = interval.high - interval.low;
    const margin = Number((top.similarity - (runnerUp?.similarity ?? 0)).toFixed(4));
    const needsReview =
      width > 1 - reviewConfidence || margin < 0.05 || top.similarity < 0.35 || tokenCount < 8;
    const awarded = top.similarity < 0.3 ? 0 : Math.min(criterion.maxMarks, top.band.marks);
    return {
      criterionId: criterion.id,
      criterionName: criterion.name,
      awarded,
      maxMarks: criterion.maxMarks,
      bandLabel: top.band.label,
      similarity: top.similarity,
      confidenceLow: interval.low,
      confidenceHigh: interval.high,
      confidence: Number((1 - width).toFixed(4)),
      needsReview,
      rationale: `Best match ${top.band.label} (${top.band.marks}/${criterion.maxMarks}) at ${top.similarity.toFixed(
        2,
      )} similarity${runnerUp ? `; next band ${runnerUp.similarity.toFixed(2)}` : ''}. 95% interval ${interval.low.toFixed(
        2,
      )}-${interval.high.toFixed(2)} over ${tokenCount} tokens.`,
      evidenceTerms: overlapTerms(input.text, top.band.descriptor),
      topBands: scored.slice(0, 3).map((entry) => ({
        label: entry.band.label,
        marks: entry.band.marks,
        similarity: entry.similarity,
      })),
    };
  });

  const simhash = simHash64(query, 'free-response');
  const threshold = Math.max(0.5, Math.min(1, Number(options.plagiarismThreshold ?? 0.86)));
  const integrity: IntegrityMatch[] = [];
  for (const peer of input.peerResponses ?? []) {
    if (!peer || peer.responseId === input.responseId) continue;
    const peerHash = simHash64(embedText(peer.text, { dimensions: centroids.dimensions }), 'free-response');
    const hammingDistance = hammingDistance64(simhash, peerHash);
    const similarity = Number((1 - hammingDistance / 64).toFixed(4));
    if (similarity < threshold) continue;
    const interval = wilsonInterval(similarity * 64, 64);
    const kind: IntegrityMatch['kind'] =
      input.studentId && peer.studentId && input.studentId !== peer.studentId ? 'collusion' : 'plagiarism';
    integrity.push({
      kind,
      referenceId: peer.responseId,
      studentId: peer.studentId,
      simhash: simHashHex(embedText(peer.text, { dimensions: centroids.dimensions }), 'free-response'),
      hammingDistance,
      similarity,
      confidenceLow: interval.low,
      confidenceHigh: interval.high,
      severity: similarity >= 0.95 ? 'high' : similarity >= 0.9 ? 'medium' : 'low',
    });
  }
  integrity.sort((left, right) => right.similarity - left.similarity || left.referenceId.localeCompare(right.referenceId));

  const base = recomputeGrade({
    responseId: input.responseId,
    studentId: input.studentId,
    rubricId: input.rubric.id,
    board: input.rubric.board,
    criteria,
    totalAwarded: 0,
    totalMax: 0,
    percentage: 0,
    simhash: simHashHex(query, 'free-response'),
    integrity,
    needsTeacherReview: false,
    gradedAtMs: nowMs,
    overrides: [],
  });
  return (options.overrides ?? []).reduce((grade, override) => applyTeacherOverride(grade, override), base);
}

function recomputeGrade(grade: FreeResponseGrade): FreeResponseGrade {
  const totalAwarded = grade.criteria.reduce((sum, criterion) => sum + criterion.awarded, 0);
  const totalMax = grade.criteria.reduce((sum, criterion) => sum + criterion.maxMarks, 0);
  return {
    ...grade,
    totalAwarded: Number(totalAwarded.toFixed(2)),
    totalMax,
    percentage: totalMax ? Number(((totalAwarded / totalMax) * 100).toFixed(1)) : 0,
    needsTeacherReview:
      grade.integrity.some((match) => match.severity !== 'low') ||
      grade.criteria.some((criterion) => criterion.needsReview && !criterion.override),
  };
}

/**
 * Teacher override hook: validates the mark, records who changed it and why,
 * then recomputes totals. An override is final for that criterion.
 */
export function applyTeacherOverride(grade: FreeResponseGrade, override: TeacherOverride): FreeResponseGrade {
  const criterion = grade.criteria.find((entry) => entry.criterionId === override?.criterionId);
  if (!criterion) throw new Error(`Unknown criterion ${override?.criterionId}.`);
  const marks = Number(override.marks);
  if (!Number.isFinite(marks) || marks < 0 || marks > criterion.maxMarks) {
    throw new RangeError(`Override marks must be within 0..${criterion.maxMarks}.`);
  }
  if (!String(override.teacherId || '').trim()) throw new Error('An override needs a teacher id.');
  if (!String(override.note || '').trim()) throw new Error('An override needs a short note.');
  const recorded: TeacherOverride = {
    criterionId: criterion.criterionId,
    marks,
    teacherId: String(override.teacherId),
    note: String(override.note),
    atMs: Number(override.atMs) || grade.gradedAtMs,
  };
  const criteria = grade.criteria.map((entry) =>
    entry.criterionId === recorded.criterionId ? { ...entry, awarded: marks, override: recorded } : entry,
  );
  return recomputeGrade({
    ...grade,
    criteria,
    overrides: [...grade.overrides.filter((entry) => entry.criterionId !== recorded.criterionId), recorded],
  });
}
