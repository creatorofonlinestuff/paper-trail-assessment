/**
 * Deterministic quality gate for generated papers.
 *
 * Prompts drift, so the output is checked in code: no bare recall filler, real
 * scenario/transfer coverage, stimulus-anchored items, and diagnostic MCQ
 * distractors. The report feeds one repair retry in the server route.
 */

import type { BloomLevel, ProposedBlueprint } from './assessmentBlueprintProposer.ts';
import { isStimulusDependentPrompt } from './stimulusIntegrity.ts';

export interface QualityQuestion {
  prompt?: string;
  marks?: number;
  question_type?: string;
  bloom_level?: string;
  command_term?: string;
  source?: string;
  stimulus_text?: string;
  stimulus_id?: string;
  options?: string[];
  distractor_rationales?: string[];
  answer_key?: string;
}

export interface PaperQualityIssue {
  code: string;
  severity: 'critical' | 'warning';
  message: string;
  questionIndex?: number;
}

export interface PaperQualityReport {
  ok: boolean;
  score: number;
  issues: PaperQualityIssue[];
  stats: {
    gradableCount: number;
    totalMarks: number;
    scenarioAnchored: number;
    stimulusAnchored: number;
    higherOrderCount: number;
    mcqCount: number;
    mcqWithRationale: number;
    recallOnlyCount: number;
    duplicateStems: number;
    bloomMix: Record<string, number>;
  };
}

const NON_GRADABLE = /^(section|heading|content|instructions?|divider|page[-_]?break)$/i;
const RECALL_START = /^(define|list|state|name|give|identify|write down|recall)\b/i;
const SCENARIO_MARKERS =
  /\b(a student|a school|a company|a hospital|a town|a study|researchers|suppose|imagine|in the table|according to|shown below|in this case|real-world|scenario|dataset|data set|source [a-d])\b/i;
const TEMPLATE_OPTION = /^(option\s*\d+|[a-d][).]?\s*(correct|incorrect)|distractor|plausible|hypothesis)$/i;
const HIGHER_ORDER = new Set<BloomLevel>(['Apply', 'Analyze', 'Evaluate', 'Create']);

function questionText(question: QualityQuestion): string {
  return String(question?.prompt || '').trim();
}

function hasStimulus(question: QualityQuestion): boolean {
  return Boolean(
    String(question?.source || '').trim() ||
      String(question?.stimulus_text || '').trim() ||
      String(question?.stimulus_id || '').trim(),
  );
}

function normalizedStem(prompt: string): string {
  return prompt
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
}

function inferBloom(question: QualityQuestion): BloomLevel | '' {
  const value = String(question?.bloom_level || '').toLowerCase();
  if (/remember|recall/.test(value)) return 'Remember';
  if (/understand/.test(value)) return 'Understand';
  if (/apply/.test(value)) return 'Apply';
  if (/analy/.test(value)) return 'Analyze';
  if (/evaluat/.test(value)) return 'Evaluate';
  if (/create|design/.test(value)) return 'Create';
  const prompt = questionText(question).toLowerCase();
  if (/\b(evaluate|justify|to what extent|critique|recommend)\b/.test(prompt)) return 'Evaluate';
  if (/\b(analyse|analyze|compare|infer|deduce)\b/.test(prompt)) return 'Analyze';
  if (/\b(calculate|apply|use|solve|determine)\b/.test(prompt)) return 'Apply';
  if (/\b(explain|describe|summarise|summarize)\b/.test(prompt)) return 'Understand';
  if (/\b(define|list|state|name|identify)\b/.test(prompt)) return 'Remember';
  return '';
}

export function validatePaperQuality(
  questions: QualityQuestion[],
  opts: { expectedTotalMarks?: number; blueprint?: ProposedBlueprint; allowRecall?: boolean } = {},
): PaperQualityReport {
  const list = Array.isArray(questions) ? questions.filter(Boolean) : [];
  const gradable = list.filter((question) => {
    const type = String(question.question_type || '').toLowerCase();
    return !NON_GRADABLE.test(type) && Number(question.marks || 0) > 0;
  });
  const issues: PaperQualityIssue[] = [];
  const stems = new Map<string, number>();
  const bloomMix: Record<string, number> = {};
  let totalMarks = 0;
  let scenarioAnchored = 0;
  let stimulusAnchored = 0;
  let higherOrderCount = 0;
  let mcqCount = 0;
  let mcqWithRationale = 0;
  let recallOnlyCount = 0;

  gradable.forEach((question, index) => {
    const prompt = questionText(question);
    const marks = Number(question.marks || 0);
    totalMarks += marks;
    const bloom = inferBloom(question);
    if (bloom) bloomMix[bloom] = (bloomMix[bloom] || 0) + 1;
    if (bloom && HIGHER_ORDER.has(bloom)) higherOrderCount += 1;
    if (hasStimulus(question)) stimulusAnchored += 1;
    if (SCENARIO_MARKERS.test(prompt) || hasStimulus(question)) scenarioAnchored += 1;

    const stem = normalizedStem(prompt);
    if (stem) stems.set(stem, (stems.get(stem) || 0) + 1);

    if (
      !opts.allowRecall &&
      RECALL_START.test(prompt) &&
      !hasStimulus(question) &&
      !SCENARIO_MARKERS.test(prompt) &&
      prompt.length < 140
    ) {
      recallOnlyCount += 1;
      issues.push({
        code: 'bare_recall_item',
        severity: marks >= 3 ? 'critical' : 'warning',
        message: `Q${index + 1} is bare recall ("${prompt.slice(0, 60)}…"). Put it in a scenario or attach a stimulus.`,
        questionIndex: index,
      });
    }

    if (isStimulusDependentPrompt(prompt) && !hasStimulus(question)) {
      issues.push({
        code: 'dangling_stimulus_reference',
        severity: 'critical',
        message: `Q${index + 1} points at a source/table/figure that is not printed with it.`,
        questionIndex: index,
      });
    }

    const type = String(question.question_type || '').toLowerCase();
    const options = Array.isArray(question.options) ? question.options.map((option) => String(option || '').trim()) : [];
    if (type === 'multiple_choice' || options.length) {
      mcqCount += 1;
      const nonEmpty = options.filter(Boolean);
      if (nonEmpty.length < 3) {
        issues.push({
          code: 'mcq_too_few_options',
          severity: 'critical',
          message: `Q${index + 1} is a multiple-choice item with fewer than 3 options.`,
          questionIndex: index,
        });
      }
      if (new Set(nonEmpty.map((option) => option.toLowerCase())).size !== nonEmpty.length) {
        issues.push({
          code: 'mcq_duplicate_options',
          severity: 'critical',
          message: `Q${index + 1} has duplicate MCQ options.`,
          questionIndex: index,
        });
      }
      if (nonEmpty.some((option) => TEMPLATE_OPTION.test(option))) {
        issues.push({
          code: 'mcq_template_options',
          severity: 'critical',
          message: `Q${index + 1} uses placeholder options instead of real distractors.`,
          questionIndex: index,
        });
      }
      const rationales = Array.isArray(question.distractor_rationales)
        ? question.distractor_rationales.map((item) => String(item || '').trim())
        : [];
      if (rationales.filter(Boolean).length >= Math.max(1, nonEmpty.length - 1)) {
        mcqWithRationale += 1;
      } else {
        issues.push({
          code: 'mcq_missing_distractor_rationale',
          severity: 'warning',
          message: `Q${index + 1} does not explain the misconception behind each distractor.`,
          questionIndex: index,
        });
      }
    }
  });

  if (opts.expectedTotalMarks != null && Number(opts.expectedTotalMarks) !== totalMarks) {
    issues.push({
      code: 'marks_mismatch',
      severity: 'critical',
      message: `Paper totals ${totalMarks} marks but ${opts.expectedTotalMarks} were requested.`,
    });
  }

  if (gradable.length >= 4 && scenarioAnchored / gradable.length < 0.5) {
    issues.push({
      code: 'low_transfer_share',
      severity: 'warning',
      message: `Only ${scenarioAnchored} of ${gradable.length} items are scenario- or stimulus-anchored. Add transfer contexts.`,
    });
  }

  if (opts.blueprint && gradable.length) {
    const blueprint = opts.blueprint;
    const targetHigherOrder = (['Apply', 'Analyze', 'Evaluate', 'Create'] as BloomLevel[]).reduce(
      (sum, level) => sum + Number(blueprint.bloomMix[level] || 0),
      0,
    );
    const actualHigherOrder = Math.round((higherOrderCount / gradable.length) * 100);
    if (actualHigherOrder + 15 < targetHigherOrder) {
      issues.push({
        code: 'bloom_mix_low',
        severity: 'warning',
        message: `Higher-order share is ${actualHigherOrder}% but the blueprint targets ${targetHigherOrder}%.`,
      });
    }
  }

  const duplicateStems = Array.from(stems.values()).filter((count) => count > 1).length;
  if (duplicateStems > 0) {
    issues.push({
      code: 'duplicate_stems',
      severity: 'warning',
      message: `${duplicateStems} near-duplicate stem(s) detected.`,
    });
  }

  const critical = issues.filter((issue) => issue.severity === 'critical').length;
  const warning = issues.length - critical;
  return {
    ok: critical === 0,
    score: Math.max(0, Math.min(100, 100 - critical * 20 - warning * 5)),
    issues,
    stats: {
      gradableCount: gradable.length,
      totalMarks,
      scenarioAnchored,
      stimulusAnchored,
      higherOrderCount,
      mcqCount,
      mcqWithRationale,
      recallOnlyCount,
      duplicateStems,
      bloomMix,
    },
  };
}

export function buildQualityRepairInstruction(report: PaperQualityReport): string {
  if (!report || report.ok || !report.issues.length) return '';
  return [
    'Repair this draft without changing the exact total marks.',
    ...report.issues.slice(0, 8).map((issue) => `- ${issue.message}`),
  ].join('\n');
}
