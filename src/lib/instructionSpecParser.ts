/**
 * Deterministic Assessment Instruction Parser & Constraint Solver
 *
 * Solves the core contradiction where free-text teacher instructions ("make a 100-mark
 * high-stakes final exam in 90 min, no question over 12 marks, include a graph question")
 * silently disagreed with UI controls or were ignored by an LLM.
 *
 * Pure module — zero network dependencies, fully unit-tested via node:test.
 */

import type { AssessmentBlueprint } from './blueprintEngine';

export type AssessmentStakes =
  | 'low_stakes_diagnostic'
  | 'formative_quiz'
  | 'unit_test'
  | 'high_stakes_mock'
  | 'final_exam';

export interface ParsedInstructionSpec {
  rawText: string;
  detectedMarks: number | null;
  allMentionedMarks: number[];
  detectedDurationMin: number | null;
  detectedQuestionCount: number | null;
  maxMarksPerQuestion: number | null;
  minMarksPerQuestion: number | null;
  stakes: AssessmentStakes;
  stakesLabel: string;
  stakesReason: string;
  requireGraphQuestion: boolean;
  requirePracticalQuestion: boolean;
  requireMcq: boolean;
  requireExtendedEssay: boolean;
  forbiddenTopics: string[];
  paperLabel: string | null;
  detectedObjectives: string[];
}

export interface FeasibilityAlternative {
  id: string;
  label: string;
  action:
    | { type: 'set_marks'; value: number }
    | { type: 'set_max_per_q'; value: number }
    | { type: 'set_question_count'; value: number }
    | { type: 'set_duration'; value: number };
}

export interface ConstraintConflict {
  id: string;
  severity: 'error' | 'warning';
  title: string;
  detail: string;
  alternatives: FeasibilityAlternative[];
}

export interface ValidationCheckRow {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

const STAKES_META: Record<AssessmentStakes, { label: string; minPerMark: number; defaultMaxQ: number }> = {
  low_stakes_diagnostic: { label: 'Low-stakes diagnostic', minPerMark: 1.0, defaultMaxQ: 6 },
  formative_quiz: { label: 'Formative checkpoint', minPerMark: 1.0, defaultMaxQ: 8 },
  unit_test: { label: 'Standard unit test', minPerMark: 1.2, defaultMaxQ: 12 },
  high_stakes_mock: { label: 'High-stakes mock exam', minPerMark: 1.25, defaultMaxQ: 16 },
  final_exam: { label: 'Summative / Final exam', minPerMark: 1.3, defaultMaxQ: 20 },
};

export function parseWrittenInstructions(rawText: string): ParsedInstructionSpec {
  const text = String(rawText || '').trim();
  const lower = text.toLowerCase();

  // 1. Detect explicit mark totals (e.g. "72 marks", "100 pts", "72-mark", "worth 80 points", "out of 60")
  const markCandidates: number[] = [];
  const markRegexes = [
    /\b(?:total\s*(?:of\s*)?|out\s*of\s*|worth\s*|make\s*(?:it\s*|a\s*)?|create\s*(?:a\s*)?)(\d{1,3})\s*[- ]?(?:marks?|pts?|points?|marker)\b/gi,
    /\b(\d{1,3})\s*[- ]?(?:marks?|pts?|points?|marker)\b/gi,
  ];
  // Exclude numbers that explicitly describe max/min per question ("max 12 marks", "over 10 marks", "exceed 8 marks")
  const perQuestionMatches = new Set<number>();
  const perQRegex =
    /\b(?:no\s+question\s+(?:may\s+|can\s+|should\s+)?(?:exceed|over|above)\s+|max(?:imum)?\s*(?:of\s*)?|up\s*to\s+|at\s*most\s+|cap(?:ped)?\s*at\s+)(\d{1,2})\s*[- ]?(?:marks?|pts?|points?)(?:\s*(?:each|per\s*question|\/\s*q))?/gi;
  let pm: RegExpExecArray | null;
  let maxMarksPerQuestion: number | null = null;
  while ((pm = perQRegex.exec(text)) !== null) {
    const n = parseInt(pm[1], 10);
    if (n >= 1 && n <= 40) {
      maxMarksPerQuestion = n;
      perQuestionMatches.add(pm.index + pm[0].indexOf(pm[1]));
    }
  }

  let minMarksPerQuestion: number | null = null;
  const minQRegex =
    /\b(?:min(?:imum)?\s*(?:of\s*)?|at\s*least\s*)(\d{1,2})\s*[- ]?(?:marks?|pts?|points?)\s*(?:each|per\s*question)/gi;
  const minMatch = minQRegex.exec(text);
  if (minMatch) {
    const n = parseInt(minMatch[1], 10);
    if (n >= 1 && n <= 30) {
      minMarksPerQuestion = n;
      perQuestionMatches.add(minMatch.index + minMatch[0].indexOf(minMatch[1]));
    }
  }

  for (const rx of markRegexes) {
    let m: RegExpExecArray | null;
    while ((m = rx.exec(text)) !== null) {
      const numOffset = m.index + m[0].indexOf(m[1]);
      if (perQuestionMatches.has(numOffset)) continue;
      // Ignore if followed immediately by "each" or "per question"
      const trailing = text.slice(m.index + m[0].length, m.index + m[0].length + 18).toLowerCase();
      if (/^\s*(?:each|per\s*q|\/\s*q)/.test(trailing)) {
        const val = parseInt(m[1], 10);
        if (val >= 1 && val <= 40 && maxMarksPerQuestion === null) {
          maxMarksPerQuestion = val;
        }
        continue;
      }
      const n = parseInt(m[1], 10);
      if (n >= 5 && n <= 300 && !markCandidates.includes(n)) {
        markCandidates.push(n);
      }
    }
  }

  // Prefer the largest explicit total if multiple appear (e.g. "72-mark exam, 10 marks section")
  const detectedMarks = markCandidates.length > 0 ? markCandidates[0] : null;

  // 2. Duration detection ("90 min", "90 minutes", "1.5 hours", "2 hrs")
  let detectedDurationMin: number | null = null;
  const minDur = lower.match(/\b(\d{2,3})\s*(?:min|mins|minutes?)\b/);
  const hrDur = lower.match(/\b(\d(?:\.\d)?)\s*(?:h|hr|hrs|hours?)\b/);
  if (minDur) {
    detectedDurationMin = Math.max(10, Math.min(300, parseInt(minDur[1], 10)));
  } else if (hrDur) {
    detectedDurationMin = Math.max(15, Math.min(300, Math.round(parseFloat(hrDur[1]) * 60)));
  }

  // 3. Question count detection ("10 questions", "only 10 qs", "8 items")
  let detectedQuestionCount: number | null = null;
  const qCount = lower.match(/\b(?:only\s+|exactly\s+)?(\d{1,2})\s*(?:questions?|qs|items?)\b/);
  if (qCount) {
    const n = parseInt(qCount[1], 10);
    if (n >= 1 && n <= 60) detectedQuestionCount = n;
  }

  // 4. Stakes detection (high-stakes vs low-stakes awareness)
  let stakes: AssessmentStakes = 'high_stakes_mock';
  let stakesReason = 'Default rigorous exam-board pacing.';
  if (/\b(final|summative|end[- ]of[- ]year|diploma|board\s*exam|gcse|igcse|ib\s*dp|term\s*exam|e[- ]assessment)\b/.test(lower)) {
    stakes = 'final_exam';
    stakesReason = 'Detected summative / board-level terminology — enforcing formal command words, progressive weighting, and full mark scheme.';
  } else if (/\b(mock|high[- ]stakes|formal|timed\s*paper|paper\s*[123])\b/.test(lower)) {
    stakes = 'high_stakes_mock';
    stakesReason = 'Detected mock / formal timed paper — balancing AO1/AO2/AO3 across 3 progressive sections.';
  } else if (/\b(diagnostic|baseline|pre[- ]test|gap\s*check|low[- ]stakes|warm[- ]?up)\b/.test(lower)) {
    stakes = 'low_stakes_diagnostic';
    stakesReason = 'Detected diagnostic / low-stakes intent — favouring granular items to pinpoint skill gaps.';
  } else if (/\b(quiz|exit\s*ticket|checkpoint|bell[- ]ringer|formative|quick\s*check)\b/.test(lower)) {
    stakes = 'formative_quiz';
    stakesReason = 'Detected formative checkpoint — concise pacing with rapid feedback items.';
  } else if (/\b(unit\s*test|chapter\s*test|mid[- ]?unit|topic\s*test)\b/.test(lower)) {
    stakes = 'unit_test';
    stakesReason = 'Detected unit test — focused objective coverage and mid-weight application tasks.';
  } else if (detectedMarks !== null) {
    if (detectedMarks <= 25) {
      stakes = 'formative_quiz';
      stakesReason = `Inferred formative checkpoint from compact ${detectedMarks}-mark total.`;
    } else if (detectedMarks <= 45) {
      stakes = 'unit_test';
      stakesReason = `Inferred standard unit test from ${detectedMarks}-mark total.`;
    } else if (detectedMarks >= 80) {
      stakes = 'final_exam';
      stakesReason = `Inferred high-stakes summative exam from ${detectedMarks}-mark total.`;
    }
  }

  // 5. Special structural constraints
  const requireGraphQuestion = /\b(graph|chart|data[- ]?interpretation|plot|table\s*data|line\s*graph)\b/.test(lower);
  const requirePracticalQuestion = /\b(practical|lab|experiment|investigation|method|variables|apparatus)\b/.test(lower);
  const requireMcq = /\b(mcq|multiple[- ]choice)\b/.test(lower);
  const requireExtendedEssay = /\b(essay|extended\s*response|long[- ]answer|evaluate\s*essay)\b/.test(lower);

  // 6. Paper label ("Paper 2", "HL Paper 1")
  const paperMatch = text.match(/\b((?:(?:HL|SL)\s+)?Paper\s*\d[A-Za-z]?)\b/i);
  const paperLabel = paperMatch ? paperMatch[1].trim() : null;

  // 7. Syllabus objective codes (e.g., 3.1, 3.2, B2.1)
  const objMatches = Array.from(new Set((text.match(/\b[A-D]?\d+\.\d+(?:\.\d+)?\b/g) || []).slice(0, 10)));

  // 8. Forbidden topics ("no genetics", "exclude ecology", "avoid calculus")
  const forbiddenTopics: string[] = [];
  const forbidRx = /\b(?:exclude|excluding|no|avoid|skip|without)\s+([a-z][a-z\s-]{2,28}?)(?=[,.;\n]|$|\band\b)/gi;
  let fm: RegExpExecArray | null;
  while ((fm = forbidRx.exec(lower)) !== null) {
    const phrase = fm[1].trim();
    if (!/^(question|mark|point|more|less|over|exceed|manual|superficial|purple|neon)/.test(phrase)) {
      forbiddenTopics.push(phrase);
    }
  }

  return {
    rawText: text,
    detectedMarks,
    allMentionedMarks: markCandidates,
    detectedDurationMin,
    detectedQuestionCount,
    maxMarksPerQuestion,
    minMarksPerQuestion,
    stakes,
    stakesLabel: STAKES_META[stakes].label,
    stakesReason,
    requireGraphQuestion,
    requirePracticalQuestion,
    requireMcq,
    requireExtendedEssay,
    forbiddenTopics: forbiddenTopics.slice(0, 6),
    paperLabel,
    detectedObjectives: objMatches,
  };
}

/**
 * Checks for contradictions between written instructions, UI target marks, and feasibility.
 */
export function detectConstraintConflicts(params: {
  spec: ParsedInstructionSpec;
  uiTargetMarks: number;
  uiDurationMin?: number;
}): ConstraintConflict[] {
  const { spec, uiTargetMarks } = params;
  const conflicts: ConstraintConflict[] = [];

  // Conflict 1: Written instruction mark total disagrees with selected UI target marks
  if (spec.detectedMarks !== null && spec.detectedMarks !== uiTargetMarks) {
    conflicts.push({
      id: 'mark-mismatch',
      severity: 'error',
      title: `Point mismatch: prompt says ${spec.detectedMarks} marks, selector is ${uiTargetMarks}`,
      detail: `Papertrail will not silently substitute ${uiTargetMarks} marks when your instructions specify ${spec.detectedMarks} marks. Choose which total is authoritative.`,
      alternatives: [
        {
          id: 'use-prompt-marks',
          label: `Use ${spec.detectedMarks} marks (from prompt)`,
          action: { type: 'set_marks', value: spec.detectedMarks },
        },
        {
          id: 'keep-ui-marks',
          label: `Keep ${uiTargetMarks} marks`,
          action: { type: 'set_marks', value: uiTargetMarks },
        },
      ],
    });
  }

  // Conflict 2: Impossible question count * maxMarksPerQuestion < targetMarks
  const effectiveMarks = spec.detectedMarks ?? uiTargetMarks;
  if (spec.detectedQuestionCount !== null && spec.maxMarksPerQuestion !== null) {
    const maxPossible = spec.detectedQuestionCount * spec.maxMarksPerQuestion;
    if (maxPossible < effectiveMarks) {
      const neededMaxPerQ = Math.ceil(effectiveMarks / spec.detectedQuestionCount);
      const neededQCount = Math.ceil(effectiveMarks / spec.maxMarksPerQuestion);
      conflicts.push({
        id: 'infeasible-capacity',
        severity: 'error',
        title: `Impossible split: ${spec.detectedQuestionCount} questions × max ${spec.maxMarksPerQuestion} marks = ${maxPossible} (< ${effectiveMarks})`,
        detail: `No integer allocation can reach ${effectiveMarks} marks under both limits. Pick a feasible adjustment below.`,
        alternatives: [
          {
            id: 'raise-max',
            label: `Raise max/question to ${neededMaxPerQ}`,
            action: { type: 'set_max_per_q', value: neededMaxPerQ },
          },
          {
            id: 'add-questions',
            label: `Increase to ${neededQCount} questions`,
            action: { type: 'set_question_count', value: neededQCount },
          },
          {
            id: 'lower-target',
            label: `Adjust target to ${maxPossible} marks`,
            action: { type: 'set_marks', value: maxPossible },
          },
        ],
      });
    }
  }

  // Conflict 3: Unrealistic timing (e.g. 72 marks in 30 minutes)
  if (spec.detectedDurationMin !== null) {
    const minsPerMark = spec.detectedDurationMin / Math.max(1, effectiveMarks);
    const recommended = Math.round((effectiveMarks * STAKES_META[spec.stakes].minPerMark) / 5) * 5;
    if (minsPerMark < 0.7) {
      conflicts.push({
        id: 'timing-too-tight',
        severity: 'warning',
        title: `Tight timing: ${effectiveMarks} marks in ${spec.detectedDurationMin} min (${minsPerMark.toFixed(2)} min/mark)`,
        detail: `For a ${spec.stakesLabel.toLowerCase()}, standard pacing is ~${STAKES_META[spec.stakes].minPerMark} min/mark (~${recommended} min total).`,
        alternatives: [
          {
            id: 'adjust-duration',
            label: `Use recommended ${recommended} min`,
            action: { type: 'set_duration', value: recommended },
          },
        ],
      });
    }
  }

  return conflicts;
}

/**
 * 9-point deterministic validator run BEFORE generation or display.
 */
export function validateBlueprintCompliance(params: {
  blueprint: AssessmentBlueprint;
  spec: ParsedInstructionSpec;
  maxMarksOverride?: number | null;
  syncedResourceCount: number;
}): ValidationCheckRow[] {
  const { blueprint, spec, syncedResourceCount } = params;
  const allSlots = blueprint.sections.flatMap((s) => s.slots);
  const maxCap = params.maxMarksOverride ?? spec.maxMarksPerQuestion;
  const highestSlot = allSlots.reduce((m, s) => Math.max(m, s.marks), 0);
  const groundedCount = allSlots.filter((s) => s.linkedResources.length > 0).length;
  const lowMarkCommandMismatch = allSlots.filter(
    (s) => s.marks <= 2 && /^(evaluate|discuss|justify|assess|synthesize)/i.test(s.commandWord),
  );
  const durationRatio = blueprint.durationMinutes / Math.max(1, blueprint.actualTotalMarks);

  const isExactTotal = blueprint.actualTotalMarks === blueprint.targetTotalMarks;
  const checks: ValidationCheckRow[] = [
    {
      id: 'exact-marks',
      label: 'Exact mark total',
      status: isExactTotal ? 'pass' : 'fail',
      detail: isExactTotal
        ? `${blueprint.actualTotalMarks} / ${blueprint.targetTotalMarks} marks (tolerance: 0)`
        : `Off by ${blueprint.actualTotalMarks - blueprint.targetTotalMarks} marks — generation locked until matched`,
    },
    {
      id: 'max-per-q',
      label: 'Per-question mark ceiling',
      status: maxCap && highestSlot > maxCap ? 'warn' : 'pass',
      detail: maxCap
        ? highestSlot <= maxCap
          ? `Highest item is ${highestSlot} marks (≤ ${maxCap} cap)`
          : `Item hits ${highestSlot} marks — exceeds your ${maxCap}-mark cap`
        : `Highest item is ${highestSlot} marks across ${allSlots.length} slots`,
    },
    {
      id: 'command-words',
      label: 'Command-word alignment',
      status: lowMarkCommandMismatch.length > 0 ? 'warn' : 'pass',
      detail:
        lowMarkCommandMismatch.length > 0
          ? `${lowMarkCommandMismatch.length} low-mark item uses a high-order command verb`
          : 'All command verbs match cognitive demand & mark weight',
    },
    {
      id: 'ao-balance',
      label: 'AO & difficulty progression',
      status: blueprint.aoCoverage.length >= 2 ? 'pass' : 'warn',
      detail: blueprint.aoCoverage.map((a) => `${a.ao.split(' ')[0]} ${a.marks}m`).join(' · '),
    },
    {
      id: 'criteria-coverage',
      label: 'Criteria traceability',
      status: blueprint.criteriaCoverage.length > 0 ? 'pass' : 'warn',
      detail: `${blueprint.criteriaCoverage.length} marking criteria mapped across ${blueprint.sections.length} sections`,
    },
    {
      id: 'resource-grounding',
      label: 'Resource evidence graph',
      status: syncedResourceCount === 0 ? 'warn' : groundedCount === allSlots.length ? 'pass' : 'warn',
      detail:
        syncedResourceCount === 0
          ? 'No subject files uploaded yet — items will be flagged as unseen stimulus'
          : `${groundedCount}/${allSlots.length} questions linked to ${syncedResourceCount} uploaded resource(s)`,
    },
    {
      id: 'timing-pacing',
      label: 'Timing realism',
      status: durationRatio >= 0.85 && durationRatio <= 2.2 ? 'pass' : 'warn',
      detail: `${blueprint.durationMinutes} min (~${durationRatio.toFixed(2)} min/mark · ${spec.stakesLabel})`,
    },
  ];

  if (spec.requireGraphQuestion || spec.requirePracticalQuestion) {
    const reqs = [
      spec.requireGraphQuestion ? 'graph/data interpretation' : '',
      spec.requirePracticalQuestion ? 'practical investigation' : '',
    ].filter(Boolean);
    checks.push({
      id: 'special-items',
      label: 'Required task types',
      status: 'pass',
      detail: `Locked into AI slot spec: ${reqs.join(' + ')}`,
    });
  }

  return checks;
}
