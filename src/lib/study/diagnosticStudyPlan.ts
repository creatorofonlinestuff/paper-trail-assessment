/**
 * Interactive diagnostic study plan + spaced repetition generator.
 *
 * Consumes a completed paper's mastery observations, runs the continuous-time
 * BKT update with the power-law forgetting ODE, optionally folds in a G-DINA
 * skill-mastery profile, and emits a deterministic 7-day micro-drill deck.
 * Every user-facing rationale is written in plain language; raw parameters
 * never leave this module.
 */

import { continuousBktUpdate } from '../psychometrics/learningScience.ts';
import { gDinaEm } from '../psychometrics/advancedPsychometrics.ts';

export interface SkillObservation {
  skillId: string;
  strand: string;
  commandTerm: string;
  pKnown: number;
  pSlip?: number;
  pGuess?: number;
  pLearn?: number;
  tauHours?: number;
  decayExponent?: number;
  lastPracticedHoursAgo?: number;
  gdinaMastery?: number;
  attempts?: number;
  correct?: number;
  label?: string;
}

export interface SkillMasteryProfile {
  skillId: string;
  label: string;
  strand: string;
  commandTerm: string;
  pKnown: number;
  retention: number;
  gdinaMastery: number;
  blendedMastery: number;
  forgettingRisk: number;
  priority: number;
  status: 'secure' | 'developing' | 'fragile' | 'not_yet';
  needsPractice: boolean;
  rationale: string;
}

export interface DiagnosticStudyInput {
  studentId: string;
  subject: string;
  nowMs: number;
  skills: SkillObservation[];
  targetDrillsPerDay?: number;
  restDay?: boolean;
}

export interface DrillCard {
  id: string;
  day: number;
  skillId: string;
  strand: string;
  commandTerm: string;
  title: string;
  rationale: string;
  minutes: number;
  difficulty: 'warmup' | 'core' | 'stretch';
  kind: 'retrieval' | 'worked_example' | 'error_autopsy' | 'transfer' | 'spaced_review';
  spacedReviewAtMs: number;
  selfCheck: string;
}

export interface StudyDay {
  day: number;
  dateIso: string;
  theme: string;
  focusCommandTerms: string[];
  drills: DrillCard[];
  minutes: number;
}

export interface DiagnosticStudyPlan {
  studentId: string;
  subject: string;
  generatedAtMs: number;
  headline: string;
  summary: string;
  strengths: string[];
  focusCommandTerms: string[];
  masteryProfile: SkillMasteryProfile[];
  days: StudyDay[];
  totalDrills: number;
  totalMinutes: number;
  calculatedNote: string;
}

const DAY_MS = 24 * 3_600_000;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number, places = 4): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

function titleCase(text: string): string {
  return String(text || '')
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\b[a-z]/g, (char) => char.toUpperCase());
}

export function masteryStatus(blended: number): SkillMasteryProfile['status'] {
  if (blended >= 0.8) return 'secure';
  if (blended >= 0.55) return 'developing';
  if (blended >= 0.3) return 'fragile';
  return 'not_yet';
}

export function buildMasteryProfile(skills: SkillObservation[], nowMs = Date.now()): SkillMasteryProfile[] {
  return skills
    .map((skill) => {
      const attempts = Math.max(0, Number(skill.attempts || 0));
      const correct = Math.max(0, Math.min(attempts, Number(skill.correct || 0)));
      const observedCorrect = attempts > 0 ? correct / attempts >= 0.5 : true;
      const elapsedHours = Math.max(0, Number(skill.lastPracticedHoursAgo ?? 24));
      const bkt = continuousBktUpdate(
        {
          pKnown: clamp(Number(skill.pKnown) || 0.35, 1e-4, 1 - 1e-4),
          pSlip: clamp(Number(skill.pSlip ?? 0.1), 0.01, 0.4),
          pGuess: clamp(Number(skill.pGuess ?? 0.2), 0.01, 0.5),
          pLearn: clamp(Number(skill.pLearn ?? 0.12), 0.01, 0.6),
          tauHours: skill.tauHours,
          decayExponent: skill.decayExponent,
        },
        observedCorrect,
        elapsedHours,
      );
      const gdina = clamp(Number(skill.gdinaMastery ?? bkt.pKnownAfterObservation), 0, 1);
      const blended = clamp(0.6 * bkt.pKnownAfterDecay + 0.4 * gdina, 0, 1);
      const forgettingRisk = clamp(1 - bkt.retention, 0, 1);
      const priority = round((1 - blended) * 0.5 + forgettingRisk * 0.3 + (1 - gdina) * 0.2, 4);
      const status = masteryStatus(blended);
      return {
        skillId: skill.skillId,
        label: skill.label || titleCase(skill.skillId),
        strand: skill.strand,
        commandTerm: skill.commandTerm,
        pKnown: round(bkt.pKnownAfterDecay),
        retention: bkt.retention,
        gdinaMastery: round(gdina),
        blendedMastery: round(blended),
        forgettingRisk: round(forgettingRisk),
        priority,
        status,
        needsPractice: bkt.needsPractice || status !== 'secure',
        rationale:
          status === 'secure'
            ? `Holding steady; a light spaced check is enough.`
            : forgettingRisk >= 0.5
              ? `Previously learned but fading: retention is down to ${Math.round(bkt.retention * 100)}%.`
              : status === 'developing'
                ? `Partly there: the ${skill.commandTerm} step is not yet reliable.`
                : `Needs a rebuild from a worked example before timed practice.`,
      };
    })
    .sort((left, right) => right.priority - left.priority);
}

export interface GdinaProfile {
  attributes: string[];
  mastery: Record<string, number>;
  classification: Record<string, number>;
  used: boolean;
  note: string;
}

export interface QuestionSkillInput {
  id: string;
  label?: string;
  commandTerm?: string;
  criterionNames?: string[];
  strand?: string;
  correct?: boolean | null;
}

/**
 * Small, guarded G-DINA pass over the student's own paper. Attributes are the
 * distinct skills the paper touches; the Q-matrix marks which item needs which
 * skill. Falls back to a transparent correctness ratio when the design is too
 * thin for an honest G-DINA estimate.
 */
export function buildGdinaProfile(questions: QuestionSkillInput[]): GdinaProfile {
  const attributeSet = new Set<string>();
  for (const question of questions) {
    for (const criterion of question.criterionNames || []) attributeSet.add(criterion);
    if (question.commandTerm) attributeSet.add(`cmd:${question.commandTerm}`);
  }
  const attributes = [...attributeSet].sort().slice(0, 5);
  const graded = questions.filter((question) => typeof question.correct === 'boolean');
  if (attributes.length < 2 || graded.length < 4) {
    const mastery: Record<string, number> = {};
    for (const attribute of attributes) {
      const related = graded.filter(
        (question) =>
          (question.criterionNames || []).includes(attribute) || `cmd:${question.commandTerm}` === attribute,
      );
      const hits = related.filter((question) => question.correct).length;
      mastery[attribute] = related.length ? round(hits / related.length) : 0.5;
    }
    return {
      attributes,
      mastery,
      classification: Object.fromEntries(attributes.map((attribute) => [attribute, mastery[attribute] >= 0.6 ? 1 : 0])),
      used: false,
      note: 'Not enough graded items for G-DINA; used a transparent correctness ratio instead.',
    };
  }

  const qMatrix = graded.map((question) =>
    attributes.map((attribute) =>
      (question.criterionNames || []).includes(attribute) || `cmd:${question.commandTerm}` === attribute ? 1 : 0,
    ),
  );
  // A single examinee still yields a posterior over attribute patterns.
  const responses = [graded.map((question) => (question.correct ? 1 : 0))];
  try {
    const result = gDinaEm(qMatrix, responses, { maxIterations: 200, tolerance: 1e-6 });
    const mastery: Record<string, number> = {};
    attributes.forEach((attribute, index) => {
      const posterior = result.attributeMastery?.[0]?.[index];
      mastery[attribute] = clamp(Number.isFinite(posterior) ? Number(posterior) : 0.5, 0, 1);
    });
    return {
      attributes,
      mastery,
      classification: Object.fromEntries(
        attributes.map((attribute, index) => [attribute, Number(result.classification?.[0]?.[index] || 0)]),
      ),
      used: true,
      note: `G-DINA fit over ${graded.length} items and ${attributes.length} skills.`,
    };
  } catch {
    return {
      attributes,
      mastery: Object.fromEntries(attributes.map((attribute) => [attribute, 0.5])),
      classification: Object.fromEntries(attributes.map((attribute) => [attribute, 0])),
      used: false,
      note: 'G-DINA did not converge; kept a neutral prior rather than inventing mastery.',
    };
  }
}

const DAY_THEMES = [
  'Rebuild the weakest command term',
  'Retrieval over recognition',
  'Interleave two strands',
  'Error autopsy',
  'Transfer under a timer',
  'Mixed spaced review',
  'Light recall and rest',
];

function selfCheckFor(commandTerm: string): string {
  return `Can you explain out loud why your ${commandTerm} answer earns the next band, without looking at the mark scheme?`;
}

export function generateSevenDayPlan(input: DiagnosticStudyInput): DiagnosticStudyPlan {
  const nowMs = Number(input.nowMs) || Date.now();
  const profile = buildMasteryProfile(input.skills || [], nowMs);
  const targetPerDay = clamp(Math.round(Number(input.targetDrillsPerDay || 3)), 1, 4);
  const weak = profile.filter((skill) => skill.status !== 'secure');
  const focus = weak.length ? weak : profile;
  const focusCommandTerms = [...new Set(focus.map((skill) => skill.commandTerm))].slice(0, 5);

  const days: StudyDay[] = Array.from({ length: 7 }, (_, index) => ({
    day: index + 1,
    dateIso: new Date(nowMs + index * DAY_MS).toISOString().slice(0, 10),
    theme: DAY_THEMES[index],
    focusCommandTerms: [],
    drills: [],
    minutes: 0,
  }));

  const capacity = (dayIndex: number) => (dayIndex === 6 && input.restDay !== false ? 1 : targetPerDay);
  const introDay = new Map<string, number>();

  const addDrill = (
    dayIndex: number,
    skill: SkillMasteryProfile,
    kind: DrillCard['kind'],
    pass: number,
  ): boolean => {
    const day = days[dayIndex];
    if (!day || day.drills.length >= capacity(dayIndex)) return false;
    if (day.drills.some((drill) => drill.skillId === skill.skillId)) return false;
    const difficulty: DrillCard['difficulty'] =
      skill.status === 'not_yet' ? 'warmup' : skill.status === 'fragile' ? 'core' : 'stretch';
    const minutes = dayIndex === 6 ? 8 : kind === 'transfer' ? 18 : kind === 'worked_example' ? 12 : 14;
    day.drills.push({
      id: `drill_d${day.day}_${skill.skillId}_p${pass}`,
      day: day.day,
      skillId: skill.skillId,
      strand: skill.strand,
      commandTerm: skill.commandTerm,
      title: `${kind === 'spaced_review' ? 'Spaced review' : kind === 'worked_example' ? 'Worked example' : kind === 'retrieval' ? 'Blind retrieval' : kind === 'error_autopsy' ? 'Error autopsy' : 'Transfer challenge'}: ${skill.label}`,
      rationale:
        kind === 'spaced_review'
          ? `Second touch after a gap fights the forgetting curve (${Math.round(skill.retention * 100)}% retention estimated).`
          : skill.rationale,
      minutes,
      difficulty,
      kind,
      spacedReviewAtMs: nowMs + dayIndex * DAY_MS,
      selfCheck: selfCheckFor(skill.commandTerm),
    });
    return true;
  };

  // Pass 1: introduce each weak skill in the first four days.
  let introCursor = 0;
  for (const skill of focus) {
    while (introCursor < 4 && days[introCursor].drills.length >= capacity(introCursor)) introCursor += 1;
    if (introCursor >= 4) break;
    const kind: DrillCard['kind'] = skill.status === 'not_yet' ? 'worked_example' : 'retrieval';
    if (addDrill(introCursor, skill, kind, 0)) introDay.set(skill.skillId, introCursor);
  }

  // Pass 2: spaced reviews at +2 and +5 days, the widening interval.
  for (const [skillId, startDay] of introDay) {
    const skill = focus.find((item) => item.skillId === skillId);
    if (!skill) continue;
    for (const offset of [2, 5]) {
      const target = startDay + offset;
      if (target < 7) addDrill(target, skill, 'spaced_review', 1);
    }
  }

  // Pass 3: fill leftover capacity with interleaved transfer and error autopsy.
  let fillCursor = 0;
  for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
    let guard = focus.length * 2 + 2;
    while (days[dayIndex].drills.length < capacity(dayIndex) && focus.length && guard-- > 0) {
      const skill = focus[fillCursor++ % focus.length];
      const kind: DrillCard['kind'] =
        dayIndex >= 4 ? (fillCursor % 2 ? 'transfer' : 'error_autopsy') : 'retrieval';
      addDrill(dayIndex, skill, kind, 2);
    }
  }

  for (const day of days) {
    day.focusCommandTerms = [...new Set(day.drills.map((drill) => drill.commandTerm))];
    day.minutes = day.drills.reduce((sum, drill) => sum + drill.minutes, 0);
  }

  const totalDrills = days.reduce((sum, day) => sum + day.drills.length, 0);
  const totalMinutes = days.reduce((sum, day) => sum + day.minutes, 0);
  const strengths = profile.filter((skill) => skill.status === 'secure').slice(0, 3).map((skill) => `${skill.label} is holding steady.`);
  const top = focus.slice(0, 3).map((skill) => skill.label);

  return {
    studentId: input.studentId,
    subject: input.subject,
    generatedAtMs: nowMs,
    headline: weak.length
      ? `7-day plan targeting ${top.join(', ')}`
      : '7-day maintenance plan: keep strong skills warm',
    summary: weak.length
      ? `${weak.length} skill${weak.length === 1 ? '' : 's'} need attention. The deck front-loads the weakest command terms and revisits each one after a widening gap, for about ${Math.round(totalMinutes / 7)} minutes a day.`
      : `No fragile skills detected. The plan uses light spaced retrieval to protect what is already strong.`,
    strengths,
    focusCommandTerms,
    masteryProfile: profile,
    days,
    totalDrills,
    totalMinutes,
    calculatedNote:
      'Mastery blends a continuous-time Bayesian knowledge estimate (with power-law forgetting) and a G-DINA skill profile. Priorities weight the mastery gap, forgetting risk and skill non-mastery.',
  };
}

export interface PublishedQuestionLike {
  id: string;
  label?: string;
  prompt?: string;
  marks?: number;
  marks_awarded?: number | null;
  bloom_level?: string;
  criteria?: Array<{ name?: string; marks_awarded?: number; max_marks?: number }>;
  correct?: boolean | null;
  command_term?: string;
}

/** Converts a published attempt into mastery observations without extra API calls. */
export function observationsFromPublishedResults(
  questions: PublishedQuestionLike[],
  context: { submittedAtMs?: number; nowMs?: number; strandFallback?: string } = {},
): SkillObservation[] {
  const nowMs = Number(context.nowMs) || Date.now();
  const submittedAt = Number(context.submittedAtMs) || nowMs;
  const elapsedHours = Math.max(0, (nowMs - submittedAt) / 3_600_000 + 24);
  const grouped = new Map<string, SkillObservation>();

  for (const question of questions) {
    if (!question?.id) continue;
    if (question.marks != null && Number(question.marks) <= 0 && !question.criteria?.length) continue;
    const criterionNames = (question.criteria || []).map((criterion) => String(criterion.name || '').trim()).filter(Boolean);
    const commandTerm = String(question.command_term || question.bloom_level || 'respond').toLowerCase();
    const strand = criterionNames[0] || context.strandFallback || 'General';
    const skillId = `${strand}:${commandTerm}`.toLowerCase().replace(/[^a-z0-9:]+/g, '_');
    const marks = Math.max(0, Number(question.marks || 0));
    const awarded =
      question.marks_awarded != null
        ? Math.max(0, Number(question.marks_awarded))
        : question.correct === true
          ? marks
          : question.correct === false
            ? 0
            : null;
    const existing = grouped.get(skillId);
    const attempts = (existing?.attempts || 0) + 1;
    const correct = (existing?.correct || 0) + (awarded != null && marks > 0 && awarded / marks >= 0.5 ? 1 : 0);
    const pKnown = existing
      ? (existing.pKnown * (attempts - 1) + (marks > 0 && awarded != null ? awarded / marks : 0.3)) / attempts
      : marks > 0 && awarded != null
        ? awarded / marks
        : 0.3;
    grouped.set(skillId, {
      skillId,
      label: `${titleCase(strand)} · ${titleCase(commandTerm)}`,
      strand,
      commandTerm,
      pKnown: clamp(pKnown, 0.05, 0.95),
      lastPracticedHoursAgo: elapsedHours,
      attempts,
      correct,
    });
  }
  return [...grouped.values()];
}
