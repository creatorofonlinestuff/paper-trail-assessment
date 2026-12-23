/**
 * Whole-paper difficulty balance and multiple-choice distractor plausibility.
 *
 * The goal is fairness, not statistics for its own sake: an accessible warm-up,
 * a rising core, and a stretch finish, with wrong choices that represent real
 * misconceptions instead of throwaway text. Everything is deterministic and
 * every finding carries a plain-English explanation a teacher can act on.
 *
 * A continuous measurement profile (see psychometrics/irtEngine.ts) is attached
 * alongside the heuristic checks, so the report can say where the paper still
 * separates students cleanly and where it stops.
 */

import {
  calibrateItemsFromQuestions,
  measurementCoaching,
  type MeasurementCoaching,
} from '../psychometrics/irtEngine.ts';

export interface AuditableQuestion {
  prompt?: string;
  marks?: number;
  questionType?: string;
  bloomLevel?: string;
  commandTerm?: string;
  options?: string[];
  correctOption?: number | string;
  source?: string;
  stimulus?: string;
  label?: string;
}

export interface DifficultyPoint {
  index: number;
  label: string;
  demand: number;
  band: 'warm-up' | 'core' | 'stretch';
}

export interface DifficultyCliff {
  from: number;
  to: number;
  delta: number;
  message: string;
}

export interface DistractorFinding {
  questionIndex: number;
  label: string;
  severity: 'info' | 'warning';
  message: string;
}

export interface PsychometricReport {
  ok: boolean;
  difficultyCurve: DifficultyPoint[];
  cliffs: DifficultyCliff[];
  repeatedVerbs: Array<{ term: string; indexes: number[]; message: string }>;
  memorizationRuns: Array<{ from: number; to: number; message: string }>;
  distractorFindings: DistractorFinding[];
  balanceScore: number;
  issues: string[];
  summary: string;
  measurement: MeasurementCoaching;
}

const BLOOM_WEIGHTS: Record<string, number> = {
  remember: 1,
  understand: 2,
  apply: 3,
  analyze: 4,
  analyse: 4,
  evaluate: 5,
  create: 6,
};

const COMMAND_WEIGHTS: Record<string, number> = {
  state: 0,
  define: 0,
  list: 0,
  identify: 0.5,
  describe: 1,
  explain: 1.5,
  calculate: 1.5,
  sketch: 1.5,
  apply: 2,
  compare: 2,
  discuss: 2.5,
  analyse: 2.5,
  analyze: 2.5,
  justify: 3,
  evaluate: 3,
  critique: 3.5,
  design: 3.5,
  prove: 3.5,
  derive: 3,
};

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'you', 'are', 'was', 'were',
  'will', 'would', 'can', 'could', 'should', 'must', 'have', 'has', 'had', 'not', 'but', 'its', 'it',
  'they', 'them', 'their', 'there', 'then', 'than', 'when', 'where', 'which', 'while', 'who', 'what',
  'why', 'how', 'all', 'any', 'each', 'every', 'both', 'few', 'more', 'most', 'other', 'some', 'such',
  'only', 'own', 'same', 'too', 'very', 'just', 'also', 'about', 'above', 'after', 'again', 'against',
  'below', 'between', 'during', 'before', 'under', 'over', 'out', 'off', 'up', 'down', 'is', 'a', 'an',
  'of', 'in', 'on', 'at', 'by', 'to', 'as', 'or', 'if', 'be', 'do', 'does', 'student', 'answer',
]);

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function tokens(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 2 && !STOPWORDS.has(token));
}

export function bloomWeight(value: unknown): number | null {
  const key = String(value || '').trim().toLowerCase();
  if (!key) return null;
  for (const [name, weight] of Object.entries(BLOOM_WEIGHTS)) {
    if (key.includes(name)) return weight;
  }
  return null;
}

export function extractCommandTerm(prompt: string): string {
  const first = String(prompt || '')
    .trim()
    .toLowerCase()
    .match(/^[a-z]+/)?.[0];
  return first && first in COMMAND_WEIGHTS ? first : '';
}

export function commandWeight(question: AuditableQuestion): number {
  const term = String(question.commandTerm || extractCommandTerm(question.prompt || '')).toLowerCase();
  return COMMAND_WEIGHTS[term] ?? 1;
}

/** 0-10 demand estimate from marks, cognitive level, command word and stimulus. */
export function itemDemandScore(question: AuditableQuestion): number {
  const marks = clamp(Number(question.marks) || 1, 1, 30);
  const bloom = bloomWeight(question.bloomLevel) ?? 2;
  const command = commandWeight(question);
  const stimulus = question.source || question.stimulus ? 0.5 : 0;
  const objective = question.questionType === 'multiple_choice' || question.questionType === 'mcq' ? -0.5 : 0;
  return round(clamp(1 + marks * 0.45 + bloom * 0.9 + command * 0.6 + stimulus + objective, 0, 10));
}

function questionLabel(question: AuditableQuestion, index: number): string {
  return String(question.label || `Question ${index + 1}`);
}

export function auditDifficultyCurve(questions: AuditableQuestion[]): {
  curve: DifficultyPoint[];
  cliffs: DifficultyCliff[];
  memorizationRuns: Array<{ from: number; to: number; message: string }>;
  repeatedVerbs: Array<{ term: string; indexes: number[]; message: string }>;
} {
  const curve: DifficultyPoint[] = questions.map((question, index) => {
    const demand = itemDemandScore(question);
    const position = questions.length <= 1 ? 1 : index / (questions.length - 1);
    const band: DifficultyPoint['band'] =
      index === 0 || (position <= 0.25 && demand <= 4.5)
        ? 'warm-up'
        : position >= 0.75 || demand >= 7
          ? 'stretch'
          : 'core';
    return { index, label: questionLabel(question, index), demand, band };
  });

  const cliffs: DifficultyCliff[] = [];
  for (let index = 1; index < curve.length; index += 1) {
    const delta = round(curve[index].demand - curve[index - 1].demand);
    if (delta >= 3.5) {
      cliffs.push({
        from: index - 1,
        to: index,
        delta,
        message: `${curve[index - 1].label} to ${curve[index].label} jumps from ${curve[index - 1].demand} to ${curve[index].demand} in demand. Add a bridging step or lower the later question's marks.`,
      });
    }
  }

  const memorizationRuns: Array<{ from: number; to: number; message: string }> = [];
  let runStart = -1;
  questions.forEach((question, index) => {
    const low = (bloomWeight(question.bloomLevel) ?? 2) <= 2;
    if (low && runStart < 0) runStart = index;
    if ((!low || index === questions.length - 1) && runStart >= 0) {
      const runEnd = low && index === questions.length - 1 ? index : index - 1;
      if (runEnd - runStart + 1 >= 3) {
        memorizationRuns.push({
          from: runStart,
          to: runEnd,
          message: `Questions ${runStart + 1}-${runEnd + 1} all stay at recall level. Turn one into a real-world application so the paper tests more than memory.`,
        });
      }
      runStart = -1;
    }
  });

  const byTerm = new Map<string, number[]>();
  questions.forEach((question, index) => {
    const term = String(question.commandTerm || extractCommandTerm(question.prompt || '')).toLowerCase();
    if (!term) return;
    byTerm.set(term, [...(byTerm.get(term) || []), index]);
  });
  const repeatedVerbs = [...byTerm.entries()]
    .filter(([, indexes]) => indexes.length >= 3)
    .map(([term, indexes]) => ({
      term,
      indexes,
      message: `"${term}" appears ${indexes.length} times (questions ${indexes.map((index) => index + 1).join(', ')}). Vary the command so students practise more than one skill.`,
    }));

  return { curve, cliffs, memorizationRuns, repeatedVerbs };
}

const ABSURD_CHOICE = /\b(obviously|impossible|nonsense|random|nothing|always wrong|never true|does not matter)\b/i;
const GIVEAWAY_CHOICE = /^(all|none) of the above$/i;

function correctIndex(question: AuditableQuestion): number {
  const options = question.options || [];
  if (typeof question.correctOption === 'number') {
    return question.correctOption >= 0 && question.correctOption < options.length ? question.correctOption : -1;
  }
  const text = String(question.correctOption || '').trim().toLowerCase();
  if (!text) return -1;
  return options.findIndex((option) => String(option).trim().toLowerCase() === text);
}

export function auditDistractors(question: AuditableQuestion, questionIndex: number): DistractorFinding[] {
  const findings: DistractorFinding[] = [];
  const options = (question.options || []).map((option) => String(option).trim());
  if (options.length === 0) return findings;
  const label = questionLabel(question, questionIndex);
  const push = (severity: DistractorFinding['severity'], message: string) =>
    findings.push({ questionIndex, label, severity, message });

  if (options.length < 3) {
    push('warning', `${label} has only ${options.length} choice(s). Three or more gives one right answer and at least two real wrong answers.`);
  }
  const seen = new Map<string, number>();
  options.forEach((option, index) => {
    const key = option.toLowerCase().replace(/\s+/g, ' ').trim();
    if (seen.has(key)) push('warning', `${label}: choices ${seen.get(key)! + 1} and ${index + 1} say the same thing.`);
    else seen.set(key, index);
    if (GIVEAWAY_CHOICE.test(option)) push('warning', `${label}: "${option}" is a giveaway rather than a misconception.`);
    if (ABSURD_CHOICE.test(option)) push('warning', `${label}: "${option.slice(0, 60)}" is easy to dismiss. Make it a plausible wrong idea.`);
  });

  const correct = correctIndex(question);
  if (correct >= 0) {
    const others = options.filter((_option, index) => index !== correct);
    const correctLength = options[correct].length;
    const meanOther = others.reduce((sum, option) => sum + option.length, 0) / Math.max(1, others.length);
    if (others.length && correctLength > meanOther * 1.75 && correctLength - meanOther > 16) {
      push('warning', `${label}: the right answer is much longer than the others, so length gives it away. Balance the choice lengths.`);
    }
    const stemTokens = new Set(tokens(question.prompt || ''));
    others.forEach((option) => {
      const index = options.indexOf(option);
      const overlap = tokens(option).filter((token) => stemTokens.has(token)).length;
      if (stemTokens.size >= 3 && overlap === 0) {
        push('warning', `${label}: choice ${index + 1} ("${option.slice(0, 40)}") shares no idea with the question, so it is easy to eliminate. Base it on a real misconception.`);
      }
    });
  }

  return findings;
}

export function auditPsychometrics(questions: AuditableQuestion[]): PsychometricReport {
  const list = Array.isArray(questions) ? questions : [];
  const { curve, cliffs, memorizationRuns, repeatedVerbs } = auditDifficultyCurve(list);
  const distractorFindings = list.flatMap((question, index) => auditDistractors(question, index));

  const mcqPositions = list
    .map((question) => correctIndex(question))
    .filter((index) => index >= 0);
  if (mcqPositions.length >= 3 && new Set(mcqPositions).size === 1) {
    distractorFindings.push({
      questionIndex: -1,
      label: 'Whole paper',
      severity: 'warning',
      message: `Every multiple-choice answer sits in position ${mcqPositions[0] + 1}. Shuffle the correct position so students cannot guess by pattern.`,
    });
  }

  const issues = [
    ...cliffs.map((entry) => entry.message),
    ...memorizationRuns.map((entry) => entry.message),
    ...repeatedVerbs.map((entry) => entry.message),
    ...distractorFindings.filter((entry) => entry.severity === 'warning').map((entry) => entry.message),
  ];
  const penalties =
    cliffs.length * 1.2 +
    memorizationRuns.length * 1 +
    repeatedVerbs.length * 0.5 +
    distractorFindings.filter((entry) => entry.severity === 'warning').length * 0.4;
  const balanceScore = round(clamp(10 - penalties, 0, 10), 1);
  const ok = issues.length === 0;
  const summary = ok
    ? `Balanced: ${list.length} question${list.length === 1 ? '' : 's'} rise from an accessible start to a stretch finish, and the choices read like real misconceptions.`
    : `${issues.length} thing${issues.length === 1 ? '' : 's'} to review. Balance score ${balanceScore}/10.`;

  const measurement = measurementCoaching(
    calibrateItemsFromQuestions(
      list.map((question, index) => ({
        id: question.label || `q${index + 1}`,
        label: question.label || `Question ${index + 1}`,
        prompt: question.prompt,
        marks: question.marks,
        questionType: question.questionType,
        bloomLevel: question.bloomLevel,
        commandTerm: question.commandTerm,
        hasStimulus: Boolean(question.source || question.stimulus),
      })),
    ),
  );

  return { ok, difficultyCurve: curve, cliffs, repeatedVerbs, memorizationRuns, distractorFindings, balanceScore, issues, summary, measurement };
}

/** Prompt fragment for paper generation (internal, never student-facing). */
export function psychometricAuthoringDirective(): string {
  return [
    'COGNITIVE BALANCE CONTRACT:',
    '- Order questions as accessible warm-up, then core application, then one or two synthesis items. Never jump from a 2-mark recall item to a 12-mark evaluation without a bridging step.',
    '- Vary command terms. Do not start three questions with the same verb.',
    '- Never place three recall-only questions in a row; convert one into an unfamiliar real-world application.',
    '- For every multiple-choice item, write wrong options as real student misconceptions (sign error, unit confusion, partial reasoning). Never use "all of the above", "none of the above" or an absurd throwaway.',
    '- Keep option lengths balanced so the correct answer is not the obvious longest.',
    '- Spread the correct option across different positions.',
  ].join('\n');
}
