/**
 * Deterministic, mark-aware draft synthesis.
 *
 * A draft is built from one PCG64 stream so the same request always yields the
 * same question. Depth is driven by `tierForMarks`: 1-2 marks stay atomic,
 * 3-5 marks add method + accuracy, 6-8 marks require reasoning lines and 10+
 * marks produce an extended, multi-part response. Rubric marks always sum to
 * the declared marks, and every draft is validated against `validateMarkBudget`
 * before it is emitted.
 */

import {
  MARK_TIERS,
  detectCommandTerm,
  normalizeCommandTerm,
  tierForMarks,
  validateMarkBudget,
  type MarkTier,
  type MarkTierId,
} from '../markBudgetValidator.ts';
import { createPcg64, seedFromString, seedToHex, type Pcg64 } from '../math/pcg64.ts';

export interface SynthesisRequest {
  subject: string;
  curriculum: string;
  marks: number;
  commandTerm?: string;
  topic: string;
  difficulty: number;
  seed: string;
}

export interface DraftQuestion {
  id: string;
  stem: string;
  marks: number;
  commandTerm: string;
  rubric: Array<{ code: 'M1' | 'A1' | 'R1'; text: string; marks: number }>;
  topic: string;
  difficulty: number;
  createdAtMs: number;
  source: 'local' | 'ai-upgrade';
}

type RubricCode = DraftQuestion['rubric'][number]['code'];

const MAX_STEM_CHARS = 4000;
const MAX_RUBRIC_LINES = 24;

const DRAFT_EPOCH_MS = 1_700_000_000_000;
const DRAFT_WINDOW_MS = 315_360_000_000;

const SUBJECT_SCENARIOS: Record<string, readonly string[]> = {
  physics: [
    'a trolley accelerating down an inclined track through a light gate',
    'a resistor network powered by a variable cell',
    'a satellite adjusting its orbit around a planet',
    'a wave passing from air into a glass block',
  ],
  chemistry: [
    'a titration of an unknown acid against sodium hydroxide',
    'an exothermic reaction measured in a calorimeter',
    'an equilibrium mixture of hydrogen and iodine',
    'a galvanic cell built from copper and zinc half-cells',
  ],
  biology: [
    'a plant cell exposed to a concentrated salt solution',
    'an enzyme-catalysed reaction at changing temperature',
    'a population of moths in a polluted woodland',
    'a respirometer measuring germinating seeds',
  ],
  mathematics: [
    'a curve defined by a polynomial and its tangent',
    'a probability experiment with dependent events',
    'a right-angled triangle measured in a field survey',
    'a sequence that converges to a limiting value',
  ],
  economics: [
    'a government subsidy paid to domestic producers',
    'a central bank raising interest rates during inflation',
    'a market where a single firm sets the price',
    'a trade agreement between two small open economies',
  ],
  history: [
    'a primary source describing a wartime rationing policy',
    'two rival accounts of a revolutionary assembly',
    'a treaty that redrew a colonial border',
    'a census table from an industrialising city',
  ],
  english: [
    'an unseen poem that moves from observation to elegy',
    'a narrator whose reliability shifts across a chapter',
    'a speech delivered to a divided assembly',
    'two reviews of the same novel that disagree',
  ],
  geography: [
    'a river catchment after a week of heavy rain',
    'a coastal town facing rapid erosion',
    'a census map of rural-to-urban migration',
    'a glacier retreating over three decades',
  ],
  computer_science: [
    'a hash table under a burst of colliding keys',
    'a recursive sorting routine on a large array',
    'a client retrying requests during a network partition',
    'a scheduler deciding which process runs next',
  ],
  general: [
    'a short case study supplied in class',
    'a data set collected during a field investigation',
    'a policy decision reported in the school magazine',
    'a worked example from the current unit',
  ],
};

const RUBRIC_CODES: Record<MarkTierId, RubricCode[]> = {
  recall: ['M1', 'A1'],
  explain: ['M1', 'A1', 'A1', 'R1'],
  analyse: ['M1', 'A1', 'A1', 'R1', 'R1'],
  extended: ['M1', 'A1', 'A1', 'R1', 'R1', 'R1', 'A1', 'A1', 'R1', 'R1'],
};

const RUBRIC_TEXT: Record<RubricCode, readonly string[]> = {
  M1: [
    'Selects a valid method for {topic} and shows the working step.',
    'Sets up the correct relationship or procedure for {topic}.',
    'Applies an appropriate {command} method to the evidence.',
  ],
  A1: [
    'States a correct result for {topic} with the required unit or evidence.',
    'Gives an accurate claim about {topic} supported by the stimulus.',
    'Records the correct value or feature without contradicting the stem.',
  ],
  R1: [
    'Justifies the reasoning against the {command} demand, not just the result.',
    'Weighs the evidence about {topic} and explains why one interpretation wins.',
    'Links the conclusion to the {curriculum} context and acknowledges one limit.',
  ],
};

const PART_TEMPLATES: Record<'analyse' | 'extended', readonly (readonly string[])[]> = {
  analyse: [
    [
      '(a) Outline the mechanism behind {topic}.',
      '(b) Analyse its effect and justify which interpretation carries more weight.',
    ],
    [
      '(a) Identify the evidence that matters most.',
      '(b) Compare two explanations of {topic} and justify your ranking.',
    ],
  ],
  extended: [
    [
      '(a) Define the scope of {topic}.',
      '(b) Analyse the evidence for two positions.',
      '(c) Justify a reasoned conclusion.',
    ],
    [
      '(a) Establish a thesis about {topic}.',
      '(b) Evaluate the strongest counter-argument.',
      '(c) Synthesise a final judgement.',
    ],
  ],
};

function boundedText(value: unknown, max: number, fallback = ''): string {
  const text = typeof value === 'string' ? value : value == null ? '' : String(value);
  const clean = text.replace(/\s+/g, ' ').trim();
  return (clean || fallback).slice(0, max);
}

function clampMarks(value: unknown): number {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.max(1, Math.min(20, number)) : 1;
}

function clampDifficulty(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return 3;
  return Math.round(Math.max(0, Math.min(10, number)) * 10) / 10;
}

function tierOrder(tierId: MarkTierId): number {
  return MARK_TIERS.findIndex((tier) => tier.id === tierId);
}

function sanitizeCommandTerm(term: string, marks: number): string {
  const tier = tierForMarks(marks);
  const normalized = normalizeCommandTerm(term);
  if (!normalized) return tier.commandTerms[0];
  const owner = MARK_TIERS.find((item) => item.commandTerms.includes(normalized));
  if (owner && tierOrder(owner.id) > tierOrder(tier.id)) return tier.commandTerms[0];
  return normalized;
}

function commandLabel(commandTerm: string): string {
  const text = commandTerm.replace(/_/g, ' ').trim();
  return text ? `${text[0].toUpperCase()}${text.slice(1)}` : 'Explain';
}

function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

function pickOne<T>(rng: Pcg64, items: readonly T[], fallback: T): T {
  if (!items.length) return fallback;
  return items[rng.nextInt(items.length)] ?? fallback;
}

function subjectFamily(subject: string): string {
  const text = boundedText(subject, 60).toLowerCase();
  if (!text) return 'general';
  if (Object.prototype.hasOwnProperty.call(SUBJECT_SCENARIOS, text)) return text;
  if (/computer|computing|informatics|software|programming/.test(text)) return 'computer_science';
  if (/physic|mechanic|electric|optic|astronom|engineering/.test(text)) return 'physics';
  if (/chem/.test(text)) return 'chemistry';
  if (/biolog|botan|zoolog|life science/.test(text)) return 'biology';
  if (/math|algebra|geometry|calculus|statistic/.test(text)) return 'mathematics';
  if (/econom|business|commerce|account/.test(text)) return 'economics';
  if (/histor|classics|politics|government/.test(text)) return 'history';
  if (/english|literature|language|poetry|drama/.test(text)) return 'english';
  if (/geograph|earth|environment/.test(text)) return 'geography';
  return 'general';
}

function curriculumFrame(curriculum: string): string {
  const text = boundedText(curriculum, 60).toLowerCase();
  if (/\bib\b|myp|diploma|\bdp\b/.test(text)) return 'an IB examination';
  if (/\bap\b|advanced placement/.test(text)) return 'an AP free-response section';
  if (/igcse|gcse/.test(text)) return 'an IGCSE/GCSE structured paper';
  if (/a[- ]?level/.test(text)) return 'an A-level paper';
  if (/cbse/.test(text)) return 'a CBSE board paper';
  return `${boundedText(curriculum, 60, 'school')} assessment`;
}

function slotCount(marks: number, tierId: MarkTierId): number {
  if (tierId === 'recall') return marks <= 1 ? 1 : 2;
  if (tierId === 'explain') return Math.min(4, Math.max(2, marks));
  if (tierId === 'analyse') return marks >= 8 ? 5 : 4;
  return Math.min(10, Math.max(6, Math.ceil(marks / 2)));
}

function rubricCodes(tier: MarkTier, marks: number): RubricCode[] {
  if (tier.id === 'recall') return marks <= 1 ? ['A1'] : ['M1', 'A1'];
  return RUBRIC_CODES[tier.id].slice(0, slotCount(marks, tier.id));
}

function allocateMarks(total: number, slots: number): number[] {
  const count = Math.max(1, Math.min(slots, total));
  const allocations = Array.from({ length: count }, () => 1);
  let remainder = total - count;
  let index = count - 1;
  while (remainder > 0) {
    allocations[index] += 1;
    remainder -= 1;
    index = index === 0 ? count - 1 : index - 1;
  }
  return allocations;
}

function buildRubric(
  marks: number,
  tier: MarkTier,
  commandTerm: string,
  topic: string,
  curriculum: string,
): DraftQuestion['rubric'] {
  const codes = rubricCodes(tier, marks);
  const allocations = allocateMarks(marks, codes.length);
  const command = commandLabel(commandTerm);
  return codes.map((code, index) => {
    const pool = RUBRIC_TEXT[code];
    const template = pool[index % pool.length];
    const text = fillTemplate(template, { topic, command, curriculum });
    const lineMarks = allocations[index];
    return {
      code,
      text: `${text} (${lineMarks} mark${lineMarks === 1 ? '' : 's'})`,
      marks: lineMarks,
    };
  });
}

function partLines(tierId: MarkTierId, topic: string, rng: Pcg64): string[] {
  if (tierId !== 'analyse' && tierId !== 'extended') return [];
  const pool = PART_TEMPLATES[tierId];
  const plan = pickOne(rng, pool, pool[0]);
  return plan.map((line) => fillTemplate(line, { topic }));
}

function buildStem(
  tier: MarkTier,
  commandTerm: string,
  topic: string,
  scenario: string,
  subject: string,
  curriculum: string,
  marks: number,
  rng: Pcg64,
): string {
  const command = commandLabel(commandTerm);
  const frame = curriculumFrame(curriculum);
  const subjectText = boundedText(subject, 60, 'the subject');
  const markLabel = `${marks} mark${marks === 1 ? '' : 's'}`;
  let base: string;
  if (tier.id === 'recall') {
    base = `${command} ${topic} in ${scenario}.`;
  } else if (tier.id === 'explain') {
    base = `${command} how ${topic} operates in ${scenario}, showing each step of your reasoning.`;
  } else if (tier.id === 'analyse') {
    base = `${command} ${topic} using ${scenario}. Support each claim with evidence and weigh at least two competing interpretations.`;
  } else {
    base = `${command} ${topic} with reference to ${scenario}. Build a sustained argument: establish a thesis, evaluate counter-arguments and justify a conclusion.`;
  }
  const parts = partLines(tier.id, topic, rng);
  return `${base}${parts.length ? ` ${parts.join(' ')}` : ''} (${frame}; ${subjectText}, ${markLabel})`.slice(
    0,
    MAX_STEM_CHARS,
  );
}

function deterministicCreatedAt(seed: string): number {
  // A pure synthesis function cannot read the clock; a seed-derived stamp keeps drafts deterministic and ordered.
  return DRAFT_EPOCH_MS + Number(seedFromString(`created:${seed}`) % BigInt(DRAFT_WINDOW_MS));
}

function draftId(seed: string, marks: number, commandTerm: string, topic: string, difficulty: unknown): string {
  const material = [seed, marks, commandTerm, topic.toLowerCase(), clampDifficulty(difficulty)].join('|');
  return `draft-${seedToHex(seedFromString(material)).slice(0, 16)}`;
}

function draftIsWithinBudget(draft: DraftQuestion): boolean {
  const report = validateMarkBudget([
    {
      id: draft.id,
      marks: draft.marks,
      commandTerm: draft.commandTerm,
      rubricSteps: draft.rubric.length,
      hasJustification: draft.commandTerm === 'true_false',
    },
  ]);
  return report.errors === 0;
}

export function synthesizeDraftQuestion(request: SynthesisRequest): DraftQuestion {
  const seed = boundedText(request?.seed, 200) || 'seed';
  const marks = clampMarks(request?.marks);
  const tier = tierForMarks(marks);
  const topic = boundedText(request?.topic, 120) || 'the topic';
  const subject = boundedText(request?.subject, 60) || 'the subject';
  const curriculum = boundedText(request?.curriculum, 60) || 'the curriculum';
  const requested = boundedText(request?.commandTerm, 40);
  const commandTerm = sanitizeCommandTerm(detectCommandTerm(requested, marks), marks);
  const rng = createPcg64(seed, 1);
  const scenario = pickOne(rng, SUBJECT_SCENARIOS[subjectFamily(subject)], SUBJECT_SCENARIOS.general[0]);
  const stem = buildStem(tier, commandTerm, topic, scenario, subject, curriculum, marks, rng);
  const withJustification = (value: string, term: string) =>
    term === 'true_false' ? `${value} Justify your choice.`.slice(0, MAX_STEM_CHARS) : value;
  const draft: DraftQuestion = {
    id: draftId(seed, marks, commandTerm, topic, request?.difficulty),
    stem: withJustification(stem, commandTerm),
    marks,
    commandTerm,
    rubric: buildRubric(marks, tier, commandTerm, topic, curriculum),
    topic,
    difficulty: clampDifficulty(request?.difficulty),
    createdAtMs: deterministicCreatedAt(seed),
    source: 'local',
  };
  if (draftIsWithinBudget(draft)) return draft;
  const repairedCommand = tier.commandTerms[0];
  return {
    ...draft,
    stem: withJustification(stem, repairedCommand),
    commandTerm: repairedCommand,
    rubric: buildRubric(marks, tier, repairedCommand, topic, curriculum),
  };
}

export function synthesizeDraftBatch(
  request: Omit<SynthesisRequest, 'seed'> & { count: number; seed: string },
): DraftQuestion[] {
  const { count, seed, ...base } = request;
  const clamped = Math.max(1, Math.min(8, Math.round(Number(count) || 1)));
  const baseSeed = boundedText(seed, 200) || 'seed';
  return Array.from({ length: clamped }, (_, index) =>
    synthesizeDraftQuestion({ ...base, seed: `${baseSeed}:${index}` }),
  );
}

export function isDraftStructurallyValid(draft: DraftQuestion): boolean {
  if (!draft || typeof draft !== 'object') return false;
  if (!boundedText(draft.id, 120) || draft.id.length > 120) return false;
  if (!boundedText(draft.stem, MAX_STEM_CHARS) || draft.stem.length > MAX_STEM_CHARS) return false;
  const marks = Number(draft.marks);
  if (!Number.isInteger(marks) || marks < 1 || marks > 20) return false;
  if (!boundedText(draft.commandTerm, 40)) return false;
  if (!Array.isArray(draft.rubric) || draft.rubric.length === 0 || draft.rubric.length > MAX_RUBRIC_LINES) return false;
  let sum = 0;
  for (const line of draft.rubric) {
    if (!line || !['M1', 'A1', 'R1'].includes(line.code)) return false;
    const lineMarks = Number(line.marks);
    if (!Number.isInteger(lineMarks) || lineMarks < 1 || lineMarks > 20) return false;
    if (!boundedText(line.text, 600)) return false;
    sum += lineMarks;
  }
  if (sum !== marks) return false;
  if (!boundedText(draft.topic, 200)) return false;
  if (!Number.isFinite(Number(draft.difficulty))) return false;
  if (!Number.isFinite(Number(draft.createdAtMs)) || Number(draft.createdAtMs) < 0) return false;
  if (draft.source !== 'local' && draft.source !== 'ai-upgrade') return false;
  return draftIsWithinBudget(draft);
}
