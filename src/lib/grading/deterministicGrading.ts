/**
 * Deterministic grading policy.
 *
 * This is the reconciliation layer around a model-proposed grade: it never
 * trusts a total, only audited mark points with quoted evidence. It encodes the
 * fairness rules that make Papertrail better than a rushed human grade - ECF
 * instead of double penalties, mathematical equivalence instead of string
 * matching, no sympathy marks for fluff, and lower-band gating for MYP.
 */

import { answersEquivalent } from './answerEquivalence';
import {
  auditMarkPoints,
  type MarkPointAuditResult,
  type MarkPointAuditRow,
  type MarkPointCode,
  type MarkPointInput,
} from './markPointAudit';
import { gateAchievementBands, type BandDescriptor, type BandGateResult } from './rubricGating';

export type RubricPointKind = 'method' | 'accuracy' | 'reasoning' | 'band' | 'ecf';

export interface RubricPointSpec {
  id: string;
  criterion?: string;
  code: MarkPointCode;
  maxMarks: number;
  kind?: RubricPointKind;
  expectedAnswer?: string;
  keywords?: string[];
  requiresWorking?: boolean;
  requiresReasoning?: boolean;
  requiresUnit?: boolean;
  dependsOn?: string[];
  howToEarn?: string;
  justification?: string;
}

export interface CarryForwardContext {
  fromQuestionId: string;
  methodCorrect: boolean;
  value?: string;
}

export interface DeterministicQuestionInput {
  id: string;
  maxMarks: number;
  prompt: string;
  commandTerm?: string;
  studentAnswer: string;
  rubricPoints: RubricPointSpec[];
  bandDescriptors?: BandDescriptor[];
  carryForward?: CarryForwardContext;
  modelDeclaredTotal?: number;
  criterion?: 'A' | 'B' | 'C' | 'D';
}

export interface DeterministicQuestionResult {
  questionId: string;
  awarded: number;
  maxMarks: number;
  percentage: number;
  rows: MarkPointAuditRow[];
  audit: MarkPointAuditResult;
  band: BandGateResult | null;
  flags: string[];
  needsReview: boolean;
  promptInjectionDetected: boolean;
  finalAnswer: string;
}

const PROMPT_INJECTION =
  /(ignore|disregard|forget|override).{0,30}(rubric|marks?|instructions?|markscheme)|give\s*(me\s*)?(full|max(?:imum)?|\d+)\s*(marks?|\/\s*\d+)|award\s*(me\s*)?\d+|i\s*(deserve|should\s*get)\s*\d+/i;

const REASONING_LINK =
  /\b(because|therefore|so|hence|since|as a result|leads? to|causes?|whereas|however|which means|thus|consequently)\b/i;

const WORKING = /(\d[\d.,]*\s*[+\-*/^=]|=\s*[^=]|\n|\\frac|\\sqrt|\\times|\\div|\\(?:Rightarrow|implies)\b)/i;

function normalize(text: string): string {
  return String(text ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function stripPromptInjection(answer: string): { cleaned: string; detected: boolean } {
  const sentences = String(answer ?? '').split(/(?<=[.!?])\s+|\n+/);
  const kept = sentences.filter((sentence) => !PROMPT_INJECTION.test(sentence));
  return { cleaned: kept.join(' ').trim(), detected: kept.length !== sentences.length };
}

export function extractFinalAnswer(answer: string): string {
  const clean = String(answer ?? '')
    .replace(/\bUSD\s*[\d,]+(?:\.\d+)?/g, '')
    .trim();
  const mathSegments = [...clean.matchAll(/\$([^$]+)\$/g)].map((match) => match[1].trim());
  if (mathSegments.length) {
    const last = mathSegments[mathSegments.length - 1];
    const afterEquals = last.split('=').pop()?.trim();
    return afterEquals || last;
  }
  const tail = clean.split(/[;\n]|\.(?=\s|$)/).map((part) => part.trim()).filter(Boolean).pop() ?? clean;
  const afterLead = tail.replace(/^.*?\b(?:is|equals|=|gives?|answer:?)\b/i, '').trim();
  const afterEquals = (afterLead || tail).split('=').pop()?.trim();
  return (afterEquals || afterLead || tail).replace(/[.。;:,]$/, '').trim();
}

function quoteEvidence(answer: string, term?: string): string {
  const text = String(answer ?? '').trim();
  if (!text) return '';
  if (term) {
    const lower = text.toLowerCase();
    const index = lower.indexOf(String(term).toLowerCase());
    if (index >= 0) {
      const start = Math.max(0, text.lastIndexOf('.', index) + 1);
      const end = text.indexOf('.', index + term.length);
      return text.slice(start, end === -1 ? Math.min(text.length, index + 160) : end + 1).trim().slice(0, 240);
    }
  }
  return text.slice(0, 200);
}

export function isBaldAnswer(answer: string): boolean {
  const text = String(answer ?? '').trim();
  const words = text.split(/\s+/).filter(Boolean);
  return words.length <= 4 && !WORKING.test(text);
}

export function isKeywordSoup(answer: string, keywords: string[]): boolean {
  const text = normalize(answer);
  const words = text.split(/\s+/).filter(Boolean);
  const hits = new Set(keywords.map(normalize).filter((keyword) => keyword && text.includes(keyword)));
  return words.length >= 12 && hits.size >= 3 && !REASONING_LINK.test(answer) && !WORKING.test(answer);
}

export function isGibberish(answer: string): boolean {
  const text = String(answer ?? '').trim();
  if (!text) return true;
  if (/\d/.test(text)) return false;
  if (/\s/.test(text)) return false;
  return /[bcdfghjklmnpqrstvwxz]{6,}/i.test(text);
}

function kindOf(point: RubricPointSpec): RubricPointKind {
  if (point.kind) return point.kind;
  if (point.code === 'M') return 'method';
  if (point.code === 'A') return 'accuracy';
  if (point.code === 'R') return 'reasoning';
  if (point.code === 'ECF') return 'ecf';
  return 'band';
}

export function gradeDeterministicQuestion(input: DeterministicQuestionInput): DeterministicQuestionResult {
  const maxMarks = Math.max(0, Math.round(Number(input.maxMarks) || 0));
  const originalAnswer = String(input.studentAnswer ?? '');
  const { cleaned, detected: promptInjectionDetected } = stripPromptInjection(originalAnswer);
  const finalAnswer = extractFinalAnswer(cleaned);
  const hasWorking = WORKING.test(cleaned);
  const hasReasoning = REASONING_LINK.test(cleaned);
  const allKeywords = (input.rubricPoints ?? []).flatMap((point) => point.keywords ?? []);
  const fluff = isKeywordSoup(cleaned, allKeywords);
  const gibberish = !cleaned.trim() || isGibberish(cleaned);
  const flags: string[] = [];
  if (promptInjectionDetected) flags.push('prompt-injection');
  if (fluff) flags.push('keyword-soup');
  if (gibberish) flags.push('blank-or-gibberish');

  const markPointInputs: MarkPointInput[] = (input.rubricPoints ?? []).map((point) => {
    const kind = kindOf(point);
    const keywords = point.keywords ?? [];
    const hit = keywords.find((keyword) => normalize(cleaned).includes(normalize(keyword)));
    let awarded = 0;
    let reason = '';
    let evidence = '';
    const base = { id: point.id, criterion: point.criterion, code: point.code, maxMarks: point.maxMarks, howToEarn: point.howToEarn };

    if (gibberish) {
      return { ...base, awarded: 0, evidence: '', reason: 'Blank or unreadable response.' };
    }

    if (kind === 'accuracy') {
      if (point.expectedAnswer) {
        const equivalence = answersEquivalent(finalAnswer, point.expectedAnswer, {
          tolerance: 5e-4,
          requireUnits: point.requiresUnit,
        });
        if (equivalence.valueEquivalent && (!point.requiresUnit || equivalence.unitMatch)) {
          awarded = point.maxMarks;
          evidence = quoteEvidence(cleaned, finalAnswer) || finalAnswer;
          reason = equivalence.reason === 'equivalent' ? 'Final answer is equivalent to the markscheme.' : 'Equivalent value; unit variant accepted.';
        } else if (equivalence.valueEquivalent && point.requiresUnit && !equivalence.unitMatch) {
          reason = 'Value is correct but the required unit is missing or different.';
          evidence = quoteEvidence(cleaned, finalAnswer);
        } else {
          reason = 'Final answer is not equivalent to the markscheme value.';
        }
      } else if (hit) {
        awarded = point.maxMarks;
        evidence = quoteEvidence(cleaned, hit);
        reason = `Accepted answer evidence: "${hit}".`;
      } else {
        reason = 'No accepted answer evidence found.';
      }
    } else if (kind === 'method') {
      if (point.requiresWorking !== false && !hasWorking) {
        reason = 'No working shown; a method mark cannot be awarded for a bald answer.';
      } else if (keywords.length && !hit) {
        reason = 'The expected method step is not visible in the response.';
      } else {
        awarded = point.maxMarks;
        evidence = quoteEvidence(cleaned, hit);
        reason = 'Valid method step shown.';
      }
    } else if (kind === 'reasoning' || kind === 'band') {
      if (fluff) {
        reason = 'Keywords without a genuine explanation; no reasoning credit.';
      } else if (!hasReasoning) {
        reason = 'No causal or justifying link (because/therefore/hence).';
      } else if (keywords.length && !hit) {
        reason = 'The reasoning does not address this rubric point.';
      } else {
        awarded = point.maxMarks;
        evidence = quoteEvidence(cleaned, hit);
        reason = 'Reasoning is linked to evidence.';
      }
    } else if (kind === 'ecf') {
      const carried = input.carryForward?.methodCorrect === true;
      awarded = carried ? point.maxMarks : 0;
      evidence = carried ? quoteEvidence(cleaned, input.carryForward?.value) || cleaned.slice(0, 160) : '';
      reason = carried
        ? 'Method is correct for the carried value; the earlier slip is not penalised twice.'
        : 'No valid carried-forward method found.';
    }

    return { ...base, awarded, evidence, reason, justification: reason, dependsOn: point.dependsOn };
  });

  const audit = auditMarkPoints(markPointInputs, {
    questionMax: fluff ? Math.min(1, maxMarks) : maxMarks,
    declaredTotal: input.modelDeclaredTotal,
    requireJustification: true,
    minimumJustificationChars: 8,
  });

  let awarded = audit.totalAwarded;
  let band: BandGateResult | null = null;
  if (Array.isArray(input.bandDescriptors) && input.bandDescriptors.length) {
    band = gateAchievementBands(input.bandDescriptors, awarded);
    awarded = Math.min(awarded, band.awardedMarks);
    if (band.gated) flags.push('band-gated');
  }

  if (fluff) flags.push('leniency-blocked');
  if (audit.rows.some((row) => row.status === 'ecf-applied')) flags.push('ecf-applied');
  if (audit.issues.some((issue) => issue.code === 'declared_total_mismatch')) flags.push('declared-total-ignored');

  const needsReview =
    promptInjectionDetected ||
    fluff ||
    gibberish ||
    Boolean(band?.gated) ||
    flags.includes('ecf-applied') ||
    (input.rubricPoints ?? []).length === 0 ||
    audit.rows.some((row) => row.status === 'clamped' || row.status === 'unsubstantiated');

  return {
    questionId: input.id,
    awarded,
    maxMarks,
    percentage: maxMarks > 0 ? Math.round((awarded / maxMarks) * 1000) / 10 : 0,
    rows: audit.rows,
    audit,
    band,
    flags: [...new Set(flags)],
    needsReview,
    promptInjectionDetected,
    finalAnswer,
  };
}
