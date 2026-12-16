export type BlueprintStyle = 'mock_exam' | 'topic_test' | 'past_paper_sim' | 'homework_sprint';

export type BlueprintQuestionType =
  | 'short_answer'
  | 'data_response'
  | 'structured'
  | 'extended'
  | 'multiple_choice'
  | 'proof';

export interface BlueprintCriterionInput {
  id?: string;
  name: string;
  max_level?: number;
  descriptor?: string;
}

export interface BlueprintResourceInput {
  id?: string;
  title: string;
  category?: string;
  academic_year?: string;
  extracted_text?: string;
}

export interface BlueprintSectionRequest {
  code?: string;
  title?: string;
  marks?: number | null;
  questionCount?: number | null;
  marksPerQuestion?: number | null;
  questionType?: BlueprintQuestionType | null;
  taskKind?: string | null;
}

export interface SectionStructurePlan {
  code: string;
  title: string;
  description: string;
  requestedType: BlueprintQuestionType | null;
  taskKind: string | null;
  marksList: number[];
}

export interface StatedStructureSlot {
  slotId: string;
  sectionCode: string;
  sectionTitle: string;
  marks: number;
  questionType: BlueprintQuestionType;
  requestedType: BlueprintQuestionType | null;
  indexInSection: number;
}

export interface BlueprintQuestionSlot {
  slotId: string;
  sectionCode: string;
  questionType: BlueprintQuestionType;
  commandWord: string;
  cognitiveDemand: 'recall' | 'application' | 'analysis' | 'evaluation';
  marks: number;
  estimatedMinutes: number;
  criterionName: string;
  aoTag: 'AO1 Knowledge' | 'AO2 Application' | 'AO3 Analysis & Evaluation';
  focusTopic: string;
  linkedResources: string[];
  traceabilityNote: string;
}

export interface BlueprintSection {
  code: string;
  title: string;
  description: string;
  targetMarks: number;
  estimatedMinutes: number;
  slots: BlueprintQuestionSlot[];
}

export interface AssessmentBlueprint {
  id: string;
  title: string;
  subjectName: string;
  programme: string;
  globalContext: string;
  style: BlueprintStyle;
  targetTotalMarks: number;
  actualTotalMarks: number;
  durationMinutes: number;
  sections: BlueprintSection[];
  criteriaCoverage: Array<{ name: string; marks: number; sharePct: number }>;
  aoCoverage: Array<{ ao: string; marks: number; sharePct: number }>;
  resourceEvidence: string[];
  rationaleNote: string;
  validationIssues: string[];
}

function clampMarks(raw: number): number {
  const n = Math.round(Number(raw) || 0);
  if (!Number.isFinite(n) || n < 10) return 10;
  if (n > 200) return 200;
  return n;
}

/**
 * Splits a section's mark budget into realistic exam-grade sub-question mark values
 * that sum EXACTLY to `budget` — avoiding both 1-mark spam and bogus 18x4 = 72 papers.
 */
function partitionSectionMarks(
  budget: number,
  preferredSizes: number[],
  minMarks: number,
  maxMarks: number,
): number[] {
  if (budget <= 0) return [];
  if (budget <= maxMarks && preferredSizes.includes(budget)) return [budget];

  const out: number[] = [];
  let remaining = budget;
  let cursor = 0;

  while (remaining > 0) {
    if (remaining <= maxMarks && (remaining >= minMarks || out.length === 0)) {
      out.push(remaining);
      remaining = 0;
      break;
    }
    const candidate = preferredSizes[cursor % preferredSizes.length];
    cursor++;
    if (remaining - candidate >= minMarks) {
      out.push(candidate);
      remaining -= candidate;
    } else {
      // Split remaining cleanly into two balanced realistic items
      const first = Math.max(minMarks, Math.floor(remaining / 2));
      const second = remaining - first;
      if (first <= maxMarks && second <= maxMarks && second >= minMarks) {
        out.push(first, second);
        remaining = 0;
      } else {
        // Distribute small remainder across existing slots without exceeding maxMarks
        if (out.length === 0) {
          out.push(remaining);
          remaining = 0;
        } else {
          let i = out.length - 1;
          while (remaining > 0 && i >= 0) {
            const room = maxMarks - out[i];
            if (room > 0) {
              const add = Math.min(room, remaining);
              out[i] += add;
              remaining -= add;
            }
            i--;
          }
          if (remaining > 0) {
            out.push(remaining);
            remaining = 0;
          }
        }
      }
    }
  }

  return out;
}

export function normalizeBlueprintQuestionType(raw: unknown): BlueprintQuestionType | null {
  const value = String(raw ?? '').trim().toLowerCase();
  if (!value) return null;
  if (value === 'multiple_choice' || value === 'multiple-choice' || value === 'mcq') return 'multiple_choice';
  if (value === 'short_answer' || value === 'short-answer' || value === 'short' || value === 'short_response') {
    return 'short_answer';
  }
  if (value === 'data_response' || value === 'data-response') return 'data_response';
  if (value === 'structured' || value === 'structured_response' || value === 'multi_part') return 'structured';
  if (value === 'extended' || value === 'extended_response' || value === 'essay' || value === 'long') return 'extended';
  if (value === 'proof' || value === 'prove' || value === 'derivation') return 'proof';
  return null;
}

export function normalizeBlueprintSectionRequests(rawSections: unknown): BlueprintSectionRequest[] {
  if (!Array.isArray(rawSections)) return [];
  const usedCodes = new Set<string>();
  return rawSections
    .slice(0, 12)
    .map((raw: any, idx: number) => {
      const fallbackCode = String.fromCharCode(65 + (idx % 26));
      const rawCode = String(raw?.code || fallbackCode)
        .replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 4)
        .toUpperCase();
      let code = rawCode || fallbackCode;
      let suffix = 2;
      while (usedCodes.has(code)) {
        code = `${rawCode || fallbackCode}${suffix}`;
        suffix += 1;
      }
      usedCodes.add(code);
      const marksRaw = Number(raw?.marks);
      const countRaw = Number(raw?.questionCount ?? raw?.question_count);
      const perQRaw = Number(raw?.marksPerQuestion ?? raw?.marks_per_question);
      const title = String(raw?.title || '').trim().slice(0, 120);
      return {
        code,
        title: title || `Section ${code}`,
        marks: Number.isFinite(marksRaw) && marksRaw > 0 ? Math.min(300, Math.round(marksRaw)) : null,
        questionCount: Number.isFinite(countRaw) && countRaw > 0 ? Math.min(60, Math.round(countRaw)) : null,
        marksPerQuestion: Number.isFinite(perQRaw) && perQRaw > 0 ? Math.min(40, Math.round(perQRaw)) : null,
        questionType: normalizeBlueprintQuestionType(raw?.questionType ?? raw?.question_type),
        taskKind:
          raw?.taskKind || raw?.task_kind
            ? String(raw.taskKind || raw.task_kind).trim().slice(0, 40)
            : null,
      } satisfies BlueprintSectionRequest;
    })
    .filter((section) => Boolean(section.title));
}

function distributeMarksExact(
  total: number,
  count: number,
  minMarks = 1,
  maxMarks = 40,
): number[] {
  const n = Math.max(1, Math.round(count));
  const min = Math.max(1, Math.round(minMarks));
  const max = Math.max(min, Math.round(maxMarks));
  const totalInt = Math.max(1, Math.round(total));
  if (totalInt < n) {
    return Array.from({ length: n }, () => 1);
  }
  const marks = Array.from({ length: n }, () => min);
  let remaining = totalInt - n * min;
  if (remaining < 0) {
    const base = Math.floor(totalInt / n);
    const extra = totalInt - base * n;
    return Array.from({ length: n }, (_, i) => Math.max(1, base + (i < extra ? 1 : 0)));
  }
  let cursor = 0;
  while (remaining > 0) {
    let progressed = false;
    for (let step = 0; step < n && remaining > 0; step += 1) {
      const idx = (cursor + step) % n;
      if (marks[idx] < max) {
        marks[idx] += 1;
        remaining -= 1;
        progressed = true;
      }
    }
    if (!progressed) break;
    cursor = (cursor + 1) % n;
  }
  if (remaining > 0) {
    const add = Math.floor(remaining / n);
    let extra = remaining - add * n;
    for (let i = 0; i < n; i += 1) {
      marks[i] += add + (extra > 0 ? 1 : 0);
      if (extra > 0) extra -= 1;
    }
  }
  return marks;
}

function distributeCounts(total: number, weights: number[], minEach = 1): number[] {
  const n = Math.max(1, weights.length);
  if (weights.length === 0) return [];
  const totalInt = Math.max(0, Math.round(total));
  const safeWeights = weights.map((w) => Math.max(0, Number(w) || 0));
  const weightSum = safeWeights.reduce((a, b) => a + b, 0) || n;
  const raw = safeWeights.map((w) =>
    Math.max(minEach, Math.floor((totalInt * w) / weightSum)),
  );
  let diff = totalInt - raw.reduce((a, b) => a + b, 0);
  if (diff < 0) {
    let guard = 0;
    while (diff < 0 && guard < 500) {
      guard += 1;
      let largestIdx = 0;
      for (let i = 1; i < raw.length; i += 1) {
        if (raw[i] > raw[largestIdx]) largestIdx = i;
      }
      if (raw[largestIdx] <= minEach) break;
      raw[largestIdx] -= 1;
      diff += 1;
    }
  }
  let cursor = 0;
  while (diff > 0) {
    raw[cursor % raw.length] += 1;
    diff -= 1;
    cursor += 1;
  }
  return raw;
}

function preferredSizesForType(
  type: BlueprintQuestionType | null,
  budget: number,
  maxMarks: number,
): number[] {
  if (type === 'multiple_choice') return [1, 1, 2, 1];
  if (type === 'short_answer') return [2, 4, 3, 6];
  if (type === 'data_response') return [4, 6, 8, 6];
  if (type === 'proof') return [6, 8, 10];
  if (type === 'structured') return [6, 8, 10];
  if (type === 'extended') {
    if (budget <= maxMarks) return [budget];
    const cap = Math.max(2, maxMarks);
    return [
      cap,
      Math.max(2, cap - 2),
      Math.max(2, Math.round(cap * 0.75)),
      Math.max(2, Math.round(cap * 0.6)),
    ];
  }
  return [4, 6, 8, 6];
}

function partitionRequestMarks(
  request: BlueprintSectionRequest,
  budget: number,
  minMarksPerQuestion: number | null,
  maxMarksPerQuestion: number | null,
): number[] {
  const count = request.questionCount ?? null;
  const perQuestion = request.marksPerQuestion ?? null;
  const type = request.questionType ?? null;
  const minMarks = Math.max(1, Math.round(minMarksPerQuestion ?? 1));
  const maxMarks = Math.max(
    minMarks,
    Math.round(maxMarksPerQuestion ?? (type === 'multiple_choice' ? 4 : 40)),
  );
  if (count != null && perQuestion != null) {
    return Array.from(
      { length: Math.max(1, Math.min(60, Math.round(count))) },
      () => Math.max(1, Math.round(perQuestion)),
    );
  }
  const safeBudget = Math.max(1, Math.round(budget));
  if (count != null) {
    return distributeMarksExact(safeBudget, count, minMarks, maxMarks);
  }
  if (perQuestion != null) {
    const safePerQuestion = Math.max(1, Math.round(perQuestion));
    if (safeBudget % safePerQuestion === 0) {
      return Array.from(
        { length: Math.max(1, safeBudget / safePerQuestion) },
        () => safePerQuestion,
      );
    }
    const derivedCount = Math.max(1, Math.round(safeBudget / safePerQuestion));
    return distributeMarksExact(
      safeBudget,
      derivedCount,
      1,
      Math.max(safePerQuestion, Math.ceil(safeBudget / derivedCount)),
    );
  }
  return partitionSectionMarks(
    safeBudget,
    preferredSizesForType(type, safeBudget, maxMarks),
    minMarks,
    maxMarks,
  );
}

function allocateSectionBudgets(
  requests: BlueprintSectionRequest[],
  targetTotalMarks: number,
): number[] {
  const fixed = requests.map((request) => {
    if (request.marks != null) return Math.max(1, Math.round(request.marks));
    if (request.questionCount != null && request.marksPerQuestion != null) {
      return Math.max(1, Math.round(request.questionCount * request.marksPerQuestion));
    }
    return null;
  });
  const fixedSum = fixed.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const missingIdx = fixed
    .map((value, idx) => (value == null ? idx : -1))
    .filter((idx) => idx >= 0);
  const budgets = fixed.map((value) => value ?? 0);
  if (missingIdx.length === 0) return budgets;

  const remaining = Math.max(0, targetTotalMarks - fixedSum);
  if (remaining > 0) {
    const weights = missingIdx.map((idx) => {
      const count = requests[idx].questionCount;
      return count != null && count > 0 ? count : 1;
    });
    const weightSum = weights.reduce((a, b) => a + b, 0) || weights.length;
    const raw = missingIdx.map((idx, weightIdx) => {
      const exact = (remaining * weights[weightIdx]) / weightSum;
      return {
        idx,
        base: Math.max(1, Math.floor(exact)),
        fraction: exact - Math.floor(exact),
      };
    });
    raw.forEach((item) => {
      budgets[item.idx] = item.base;
    });
    let leftover = remaining - raw.reduce((sum, item) => sum + item.base, 0);
    const order = raw.slice().sort((a, b) => b.fraction - a.fraction);
    let cursor = 0;
    while (leftover > 0) {
      budgets[order[cursor % order.length].idx] += 1;
      leftover -= 1;
      cursor += 1;
    }
  } else {
    const fallback = Math.max(1, Math.round(targetTotalMarks / Math.max(1, requests.length)));
    missingIdx.forEach((idx) => {
      budgets[idx] = fallback;
    });
  }
  return budgets;
}

export function buildExplicitSectionPlans(input: {
  targetTotalMarks: number;
  sectionRequests: BlueprintSectionRequest[];
  requestedQuestionCount?: number | null;
  marksPerQuestion?: number | null;
  minMarksPerQuestion?: number | null;
  maxMarksPerQuestion?: number | null;
}): SectionStructurePlan[] {
  const requests = normalizeBlueprintSectionRequests(input.sectionRequests);
  if (requests.length === 0) return [];
  const targetTotalMarks = Math.max(1, Math.round(input.targetTotalMarks || 1));
  const budgets = allocateSectionBudgets(requests, targetTotalMarks);
  const resolvedCounts = requests.map((request) => request.questionCount ?? null);
  const missingCountIdx = requests
    .map((request, idx) => (request.questionCount == null ? idx : -1))
    .filter((idx) => idx >= 0);
  const globalRequestedCount =
    input.requestedQuestionCount != null && input.requestedQuestionCount > 0
      ? Math.max(1, Math.min(60, Math.round(input.requestedQuestionCount)))
      : null;
  if (globalRequestedCount != null && missingCountIdx.length > 0) {
    const explicitCountSum = resolvedCounts.reduce<number>((sum, count) => sum + (count ?? 0), 0);
    const remainingCount = Math.max(0, globalRequestedCount - explicitCountSum);
    const weights = missingCountIdx.map((idx) => Math.max(1, budgets[idx]));
    const distributed = distributeCounts(
      remainingCount > 0 ? remainingCount : 0,
      weights,
      1,
    );
    missingCountIdx.forEach((idx, position) => {
      resolvedCounts[idx] = Math.max(1, distributed[position] || 1);
    });
  }

  return requests.map((request, idx) => {
    const effectivePerQuestion = request.marksPerQuestion ?? input.marksPerQuestion ?? null;
    let effectiveBudget = Math.max(1, Math.round(budgets[idx] || request.marks || 1));
    if (
      request.marks == null &&
      effectivePerQuestion != null &&
      resolvedCounts[idx] != null
    ) {
      effectiveBudget = Math.max(
        1,
        Math.round((resolvedCounts[idx] as number) * Math.max(1, effectivePerQuestion)),
      );
    }
    const marksList = partitionRequestMarks(
      {
        ...request,
        questionCount: resolvedCounts[idx],
        marksPerQuestion: effectivePerQuestion,
      },
      effectiveBudget,
      input.minMarksPerQuestion ?? null,
      input.maxMarksPerQuestion ?? null,
    );
    const title = String(request.title || request.taskKind || `Section ${request.code}`).trim();
    const description =
      request.questionType === 'multiple_choice'
        ? 'Teacher-stated multiple-choice items with exact option-mark allocation.'
        : request.taskKind
          ? `Teacher-stated ${request.taskKind} task with exact points and question counts.`
          : `Teacher-stated section honoured exactly: ${title}.`;
    return {
      code: request.code || String.fromCharCode(65 + (idx % 26)),
      title,
      description,
      requestedType: request.questionType ?? null,
      taskKind: request.taskKind ?? null,
      marksList: marksList.length > 0 ? marksList : [1],
    } satisfies SectionStructurePlan;
  });
}

export function buildGlobalRequestedPlans(input: {
  targetTotalMarks: number;
  style?: BlueprintStyle;
  requestedQuestionCount?: number | null;
  marksPerQuestion?: number | null;
  minMarksPerQuestion?: number | null;
  maxMarksPerQuestion?: number | null;
}): SectionStructurePlan[] {
  const target = Math.max(1, Math.round(input.targetTotalMarks || 1));
  const count =
    input.requestedQuestionCount != null && input.requestedQuestionCount > 0
      ? Math.max(1, Math.min(60, Math.round(input.requestedQuestionCount)))
      : null;
  const perQuestion =
    input.marksPerQuestion != null && input.marksPerQuestion > 0
      ? Math.max(1, Math.min(40, Math.round(input.marksPerQuestion)))
      : null;
  if (count == null && perQuestion == null) return [];
  const minMarks = Math.max(1, Math.round(input.minMarksPerQuestion ?? 1));
  const maxMarks = Math.max(minMarks, Math.round(input.maxMarksPerQuestion ?? 40));
  let totalSlots: number;
  let globalMarks: number[];
  if (count != null && perQuestion != null) {
    totalSlots = count;
    globalMarks = Array.from({ length: totalSlots }, () => perQuestion);
  } else if (count != null) {
    totalSlots = count;
    globalMarks = distributeMarksExact(target, totalSlots, minMarks, maxMarks);
  } else {
    const safePerQuestion = perQuestion as number;
    if (target % safePerQuestion === 0) {
      totalSlots = Math.max(1, target / safePerQuestion);
      globalMarks = Array.from({ length: totalSlots }, () => safePerQuestion);
    } else {
      totalSlots = Math.max(1, Math.round(target / safePerQuestion));
      globalMarks = distributeMarksExact(
        target,
        totalSlots,
        1,
        Math.max(safePerQuestion, Math.ceil(target / totalSlots)),
      );
    }
  }
  const useThreeSections = target >= 32 && input.style !== 'homework_sprint';
  const requestedSections = Math.min(totalSlots, useThreeSections ? 3 : 2);
  const threeMeta = [
    {
      title: 'Section A — Data response & short application',
      description: 'Foundational recall, stimulus interpretation, and short applied items.',
    },
    {
      title: 'Section B — Structured analysis & explanation',
      description: 'Multi-step reasoning, comparisons, and practical/experimental design.',
    },
    {
      title: 'Section C — Extended response & synthesis',
      description: 'Unseen evaluative synthesis integrating syllabus evidence and Global Context.',
    },
  ];
  const twoMeta = [
    {
      title: 'Section A — Core concepts & quick application',
      description: 'Focused recall and stimulus-based short questions.',
    },
    {
      title: 'Section B — Structured reasoning & evaluation',
      description: 'Applied multi-mark problem solving linked to assessment criteria.',
    },
  ];
  const meta = useThreeSections ? threeMeta : twoMeta;
  const sectionCounts =
    requestedSections === 1
      ? [totalSlots]
      : distributeCounts(
          totalSlots,
          requestedSections === 3 ? [0.333, 0.389, 0.278] : [0.45, 0.55],
          1,
        );
  let cursor = 0;
  return sectionCounts.map((sectionCount, idx) => {
    const marksList = globalMarks.slice(cursor, cursor + sectionCount);
    cursor += sectionCount;
    return {
      code: String.fromCharCode(65 + idx),
      title: meta[idx % meta.length].title,
      description: meta[idx % meta.length].description,
      requestedType: null,
      taskKind: null,
      marksList: marksList.length > 0 ? marksList : [1],
    } satisfies SectionStructurePlan;
  });
}

export function buildRequestedStructureSlots(input: {
  targetTotalMarks: number;
  sectionRequests?: BlueprintSectionRequest[] | null;
  requestedQuestionCount?: number | null;
  marksPerQuestion?: number | null;
  minMarksPerQuestion?: number | null;
  maxMarksPerQuestion?: number | null;
  style?: BlueprintStyle;
}): StatedStructureSlot[] {
  const requests = normalizeBlueprintSectionRequests(input.sectionRequests ?? []);
  let plans: SectionStructurePlan[] = [];
  if (requests.length > 0) {
    plans = buildExplicitSectionPlans({
      targetTotalMarks: input.targetTotalMarks,
      sectionRequests: requests,
      requestedQuestionCount: input.requestedQuestionCount ?? null,
      marksPerQuestion: input.marksPerQuestion ?? null,
      minMarksPerQuestion: input.minMarksPerQuestion ?? null,
      maxMarksPerQuestion: input.maxMarksPerQuestion ?? null,
    });
  } else if (input.requestedQuestionCount != null || input.marksPerQuestion != null) {
    plans = buildGlobalRequestedPlans({
      targetTotalMarks: input.targetTotalMarks,
      style: input.style,
      requestedQuestionCount: input.requestedQuestionCount ?? null,
      marksPerQuestion: input.marksPerQuestion ?? null,
      minMarksPerQuestion: input.minMarksPerQuestion ?? null,
      maxMarksPerQuestion: input.maxMarksPerQuestion ?? null,
    });
  }
  const slots: StatedStructureSlot[] = [];
  for (const plan of plans) {
    plan.marksList.forEach((marks, idx) => {
      const meta = resolveSlotMeta(marks, plan.code, idx, plan.requestedType);
      slots.push({
        slotId: `${plan.code}${idx + 1}`,
        sectionCode: plan.code,
        sectionTitle: plan.title,
        marks,
        questionType: meta.questionType,
        requestedType: plan.requestedType,
        indexInSection: idx,
      });
    });
  }
  return slots;
}

export function resolveSlotMeta(
  marks: number,
  sectionCode: string,
  idx: number,
  preferredType?: BlueprintQuestionType | null,
): {
  commandWord: string;
  cognitiveDemand: BlueprintQuestionSlot['cognitiveDemand'];
  aoTag: BlueprintQuestionSlot['aoTag'];
  questionType: BlueprintQuestionType;
} {
  if (preferredType === 'multiple_choice') {
    const words = ['Identify', 'Select', 'State', 'Recognise'];
    return {
      commandWord: words[idx % words.length],
      cognitiveDemand: 'recall',
      aoTag: 'AO1 Knowledge',
      questionType: 'multiple_choice',
    };
  }
  if (preferredType === 'short_answer') {
    if (marks <= 4) {
      return {
        commandWord: idx % 2 === 0 ? 'State and outline' : 'Calculate / Identify',
        cognitiveDemand: 'recall',
        aoTag: 'AO1 Knowledge',
        questionType: 'short_answer',
      };
    }
    return {
      commandWord: idx % 2 === 0 ? 'Describe' : 'Explain',
      cognitiveDemand: 'application',
      aoTag: 'AO2 Application',
      questionType: 'short_answer',
    };
  }
  if (preferredType === 'data_response') {
    return {
      commandWord: idx % 2 === 0 ? 'Interpret' : 'Explain using data',
      cognitiveDemand: 'application',
      aoTag: 'AO2 Application',
      questionType: 'data_response',
    };
  }
  if (preferredType === 'structured') {
    const words = ['Analyse', 'Compare and contrast', 'Explain mechanisms', 'Design and justify'];
    return {
      commandWord: words[idx % words.length],
      cognitiveDemand: marks >= 10 ? 'analysis' : 'application',
      aoTag: marks >= 10 ? 'AO3 Analysis & Evaluation' : 'AO2 Application',
      questionType: 'structured',
    };
  }
  if (preferredType === 'extended') {
    const extWords = ['Evaluate', 'Discuss and synthesise', 'To what extent'];
    return {
      commandWord: extWords[idx % extWords.length],
      cognitiveDemand: 'evaluation',
      aoTag: 'AO3 Analysis & Evaluation',
      questionType: 'extended',
    };
  }
  if (preferredType === 'proof') {
    return {
      commandWord: idx % 2 === 0 ? 'Derive and justify' : 'Prove',
      cognitiveDemand: marks >= 10 ? 'analysis' : 'application',
      aoTag: marks >= 10 ? 'AO3 Analysis & Evaluation' : 'AO2 Application',
      questionType: 'proof',
    };
  }
  if (sectionCode === 'A') {
    if (marks <= 4) {
      return {
        commandWord: idx % 2 === 0 ? 'State and outline' : 'Calculate / Identify',
        cognitiveDemand: 'recall',
        aoTag: 'AO1 Knowledge',
        questionType: 'short_answer',
      };
    }
    return {
      commandWord: idx % 2 === 0 ? 'Interpret' : 'Explain using data',
      cognitiveDemand: 'application',
      aoTag: 'AO2 Application',
      questionType: 'data_response',
    };
  }
  if (sectionCode === 'B') {
    const words = ['Analyse', 'Compare and contrast', 'Explain mechanisms', 'Design and justify'];
    return {
      commandWord: words[idx % words.length],
      cognitiveDemand: marks >= 10 ? 'analysis' : 'application',
      aoTag: marks >= 10 ? 'AO3 Analysis & Evaluation' : 'AO2 Application',
      questionType: 'structured',
    };
  }
  if (/^[A-Z]$/i.test(sectionCode) && sectionCode.toUpperCase() === 'C') {
    const extWords = ['Evaluate', 'Discuss and synthesise', 'To what extent'];
    return {
      commandWord: extWords[idx % extWords.length],
      cognitiveDemand: 'evaluation',
      aoTag: 'AO3 Analysis & Evaluation',
      questionType: 'extended',
    };
  }
  if (marks <= 3) {
    return {
      commandWord: idx % 2 === 0 ? 'State and outline' : 'Identify',
      cognitiveDemand: 'recall',
      aoTag: 'AO1 Knowledge',
      questionType: 'short_answer',
    };
  }
  if (marks <= 8) {
    return {
      commandWord: idx % 2 === 0 ? 'Explain' : 'Apply',
      cognitiveDemand: 'application',
      aoTag: 'AO2 Application',
      questionType: 'structured',
    };
  }
  return {
    commandWord: ['Analyse', 'Evaluate', 'Discuss and synthesise'][idx % 3],
    cognitiveDemand: marks >= 12 ? 'evaluation' : 'analysis',
    aoTag: 'AO3 Analysis & Evaluation',
    questionType: 'extended',
  };
}

export function buildAssessmentBlueprint(input: {
  subjectName: string;
  programme?: string;
  globalContext?: string;
  unitFocus?: string;
  targetTotalMarks: number;
  durationMinutes?: number;
  style?: BlueprintStyle;
  criteria?: BlueprintCriterionInput[];
  resources?: BlueprintResourceInput[];
  sectionRequests?: BlueprintSectionRequest[] | null;
  requestedQuestionCount?: number | null;
  marksPerQuestion?: number | null;
  minMarksPerQuestion?: number | null;
  maxMarksPerQuestion?: number | null;
}): AssessmentBlueprint {
  const subjectName = input.subjectName.trim() || 'General Studies';
  const programme = (input.programme || 'IB MYP / DP').trim();
  const globalContext = (input.globalContext || 'Scientific and technical innovation').trim();
  const unitFocus = (input.unitFocus || '').trim();
  const style: BlueprintStyle = input.style || 'mock_exam';
  const targetTotalMarks = clampMarks(input.targetTotalMarks);

  const minPerMark = style === 'homework_sprint' ? 1.15 : style === 'topic_test' ? 1.2 : 1.25;
  const durationMinutes =
    input.durationMinutes && input.durationMinutes > 0
      ? Math.round(input.durationMinutes)
      : Math.max(15, Math.round((targetTotalMarks * minPerMark) / 5) * 5);

  const criteriaList =
    input.criteria && input.criteria.length > 0
      ? input.criteria
      : [
          { name: 'Criterion A · Knowledge & Understanding', max_level: 8 },
          { name: 'Criterion B · Investigating / Application', max_level: 8 },
          { name: 'Criterion C · Communicating / Analysis', max_level: 8 },
          { name: 'Criterion D · Thinking Critically / Evaluation', max_level: 8 },
        ];

  const resources = input.resources || [];
  const pastPapers = resources.filter((r) => r.category === 'question_paper' || r.category === 'mark_scheme');
  const syllabi = resources.filter((r) => r.category === 'syllabus' || r.category === 'rubric');
  const notesAndVideos = resources.filter(
    (r) => !['question_paper', 'mark_scheme', 'syllabus', 'rubric'].includes(String(r.category || '')),
  );

  const pickResourcesForSlot = (idx: number, sectionCode: string): string[] => {
    const out: string[] = [];
    if (syllabi.length > 0) out.push(syllabi[idx % syllabi.length].title);
    if (sectionCode === 'A' && notesAndVideos.length > 0) {
      out.push(notesAndVideos[idx % notesAndVideos.length].title);
    } else if (pastPapers.length > 0) {
      out.push(pastPapers[idx % pastPapers.length].title);
    } else if (resources.length > 0) {
      out.push(resources[idx % resources.length].title);
    }
    return Array.from(new Set(out));
  };

  const explicitSectionRequests = normalizeBlueprintSectionRequests(input.sectionRequests ?? []);
  const globalQuestionCount =
    input.requestedQuestionCount != null && input.requestedQuestionCount > 0
      ? Math.max(1, Math.min(60, Math.round(input.requestedQuestionCount)))
      : null;
  const globalMarksPerQuestion =
    input.marksPerQuestion != null && input.marksPerQuestion > 0
      ? Math.max(1, Math.min(40, Math.round(input.marksPerQuestion)))
      : null;
  const minMarksPerQuestion =
    input.minMarksPerQuestion != null && input.minMarksPerQuestion > 0
      ? Math.max(1, Math.min(40, Math.round(input.minMarksPerQuestion)))
      : null;
  const maxMarksPerQuestion =
    input.maxMarksPerQuestion != null && input.maxMarksPerQuestion > 0
      ? Math.max(1, Math.min(60, Math.round(input.maxMarksPerQuestion)))
      : null;
  const explicitStructureUsed = explicitSectionRequests.length > 0;
  const globalStructureUsed =
    !explicitStructureUsed && (globalQuestionCount != null || globalMarksPerQuestion != null);

  let sectionPlans: SectionStructurePlan[] = [];
  if (explicitStructureUsed) {
    sectionPlans = buildExplicitSectionPlans({
      targetTotalMarks,
      sectionRequests: explicitSectionRequests,
      requestedQuestionCount: globalQuestionCount,
      marksPerQuestion: globalMarksPerQuestion,
      minMarksPerQuestion,
      maxMarksPerQuestion,
    });
  } else if (globalStructureUsed) {
    sectionPlans = buildGlobalRequestedPlans({
      targetTotalMarks,
      style,
      requestedQuestionCount: globalQuestionCount,
      marksPerQuestion: globalMarksPerQuestion,
      minMarksPerQuestion,
      maxMarksPerQuestion,
    });
  } else {
    // Decide realistic section weightings based on target total marks & style
    const useThreeSections = targetTotalMarks >= 32 && style !== 'homework_sprint';
    if (useThreeSections) {
      // Classic 33% / 39% / 28% exam split (for 72 marks: 24 / 28 / 20!)
      const secA = Math.round(targetTotalMarks * 0.333);
      const secB = Math.round(targetTotalMarks * 0.389);
      const secC = targetTotalMarks - secA - secB;
      sectionPlans.push(
        {
          code: 'A',
          title: 'Section A — Data response & short application',
          description: 'Foundational recall, stimulus interpretation, and short applied items.',
          requestedType: null,
          taskKind: null,
          marksList: partitionSectionMarks(secA, [4, 6, 8, 6], 2, 8),
        },
        {
          code: 'B',
          title: 'Section B — Structured analysis & explanation',
          description: 'Multi-step reasoning, comparisons, and practical/experimental design.',
          requestedType: null,
          taskKind: null,
          marksList: partitionSectionMarks(secB, [8, 10, 10], 5, 12),
        },
        {
          code: 'C',
          title: 'Section C — Extended response & synthesis',
          description: 'Unseen evaluative synthesis integrating syllabus evidence and Global Context.',
          requestedType: null,
          taskKind: null,
          marksList: partitionSectionMarks(
            secC,
            secC <= 22 ? [secC] : [16, 14, 12],
            8,
            Math.min(24, Math.max(12, Math.round(targetTotalMarks * 0.34))),
          ),
        },
      );
    } else {
      const secA = Math.round(targetTotalMarks * 0.45);
      const secB = targetTotalMarks - secA;
      sectionPlans.push(
        {
          code: 'A',
          title: 'Section A — Core concepts & quick application',
          description: 'Focused recall and stimulus-based short questions.',
          requestedType: null,
          taskKind: null,
          marksList: partitionSectionMarks(secA, [3, 4, 5], 2, 6),
        },
        {
          code: 'B',
          title: 'Section B — Structured reasoning & evaluation',
          description: 'Applied multi-mark problem solving linked to assessment criteria.',
          requestedType: null,
          taskKind: null,
          marksList: partitionSectionMarks(secB, [6, 8], 4, 12),
        },
      );
    }
  }

  let globalSlotIdx = 0;
  const sections: BlueprintSection[] = sectionPlans.map((plan) => {
    const slots: BlueprintQuestionSlot[] = plan.marksList.map((m, idx) => {
      const slotId = `${plan.code}${idx + 1}`;
      const meta = resolveSlotMeta(m, plan.code, idx, plan.requestedType);
      const crit = criteriaList[globalSlotIdx % criteriaList.length];
      const linked = pickResourcesForSlot(globalSlotIdx, plan.code);
      const estMin = Math.max(2, Math.round((m / targetTotalMarks) * durationMinutes));
      const focusTopic = unitFocus
        ? `${unitFocus} · Focus ${idx + 1}`
        : `${subjectName} · ${plan.title.replace(/^Section\s+[A-Z0-9]+\s*[—·-]\s*/i, '')} ${plan.code}.${idx + 1}`;
      const sourceText =
        linked.length > 0
          ? `Grounded in ${linked.join(' & ')}`
          : `Aligned to ${programme} ${subjectName} standards`;
      globalSlotIdx++;
      return {
        slotId,
        sectionCode: plan.code,
        questionType: meta.questionType,
        commandWord: meta.commandWord,
        cognitiveDemand: meta.cognitiveDemand,
        marks: m,
        estimatedMinutes: estMin,
        criterionName: crit.name,
        aoTag: meta.aoTag,
        focusTopic,
        linkedResources: linked,
        traceabilityNote: `${slotId} assesses ${crit.name} (${m} pts, ${meta.aoTag}). ${sourceText}.`,
      };
    });

    const secMarks = slots.reduce((sum, q) => sum + q.marks, 0);
    const secMinutes = Math.max(5, Math.round((secMarks / targetTotalMarks) * durationMinutes));
    return {
      code: plan.code,
      title: plan.title,
      description: plan.description,
      targetMarks: secMarks,
      estimatedMinutes: secMinutes,
      slots,
    };
  });

  return finalizeBlueprintTotals({
    id: `bp-${Date.now()}`,
    title: `${subjectName}${unitFocus ? ` · ${unitFocus}` : ''} (${targetTotalMarks}-Mark ${
      style === 'past_paper_sim'
        ? 'Past-Paper Simulation'
        : style === 'topic_test'
          ? 'Topic Test'
          : style === 'homework_sprint'
            ? 'Focused Sprint'
            : 'Mock Exam'
    })`,
    subjectName,
    programme,
    globalContext,
    style,
    targetTotalMarks,
    actualTotalMarks: targetTotalMarks,
    durationMinutes,
    sections,
    criteriaCoverage: [],
    aoCoverage: [],
    resourceEvidence: resources.map((r) => r.title),
    rationaleNote: explicitStructureUsed
      ? `Teacher-stated structure applied exactly: ${sections.length} section${sections.length === 1 ? '' : 's'}, ${sections.reduce((sum, section) => sum + section.slots.length, 0)} questions, and the requested per-section points. Uploaded resources & criteria are still linked to every slot.`
      : globalStructureUsed
        ? `Teacher-stated total question count / per-question points honoured while still syncing criteria, resources, and Global Context.`
        : resources.length > 0
          ? `Blueprint synced automatically with ${resources.length} uploaded resource${resources.length === 1 ? '' : 's'}, ${criteriaList.length} marking criteria, and Global Context "${globalContext}". No manual mark entry required.`
          : `Blueprint calibrated to ${programme} ${criteriaList.length} criteria & Global Context "${globalContext}". Upload syllabi or past papers in Subject Manager to deepen evidence linking.`,
    validationIssues: [],
  });
}

export function finalizeBlueprintTotals(bp: AssessmentBlueprint): AssessmentBlueprint {
  const allSlots = bp.sections.flatMap((s) => s.slots);
  const actualTotal = allSlots.reduce((acc, q) => acc + q.marks, 0);

  const critMap = new Map<string, number>();
  const aoMap = new Map<string, number>();
  for (const q of allSlots) {
    critMap.set(q.criterionName, (critMap.get(q.criterionName) || 0) + q.marks);
    aoMap.set(q.aoTag, (aoMap.get(q.aoTag) || 0) + q.marks);
  }

  const criteriaCoverage = Array.from(critMap.entries()).map(([name, marks]) => ({
    name,
    marks,
    sharePct: actualTotal > 0 ? Math.round((marks / actualTotal) * 100) : 0,
  }));
  const aoCoverage = Array.from(aoMap.entries()).map(([ao, marks]) => ({
    ao,
    marks,
    sharePct: actualTotal > 0 ? Math.round((marks / actualTotal) * 100) : 0,
  }));

  const sections = bp.sections.map((s) => {
    const t = s.slots.reduce((a, q) => a + q.marks, 0);
    return {
      ...s,
      targetMarks: t,
      estimatedMinutes: actualTotal > 0 ? Math.max(5, Math.round((t / actualTotal) * bp.durationMinutes)) : 0,
    };
  });

  const issues: string[] = [];
  if (actualTotal !== bp.targetTotalMarks) {
    issues.push(`Slot sum (${actualTotal} pts) does not equal target total (${bp.targetTotalMarks} pts).`);
  }
  if (allSlots.length === 0) {
    issues.push('Blueprint must contain at least one question slot.');
  }
  const maxSlot = allSlots.reduce((m, q) => Math.max(m, q.marks), 0);
  if (bp.targetTotalMarks >= 50 && allSlots.length >= 3 && maxSlot > bp.targetTotalMarks * 0.42) {
    issues.push(`Single question (${maxSlot} pts) is unusually heavy relative to ${bp.targetTotalMarks} total marks.`);
  }
  if (allSlots.every((q) => q.marks === allSlots[0]?.marks) && bp.targetTotalMarks >= 48 && allSlots.length <= 4) {
    issues.push('Uniform oversized question weights detected — consider splitting into progressive sections.');
  }

  return {
    ...bp,
    sections,
    actualTotalMarks: actualTotal,
    criteriaCoverage,
    aoCoverage,
    validationIssues: issues,
  };
}

export function updateBlueprintSlotMarks(
  bp: AssessmentBlueprint,
  slotId: string,
  newMarks: number,
): AssessmentBlueprint {
  const safe = Math.max(1, Math.min(40, Math.round(Number(newMarks) || 1)));
  const updated: AssessmentBlueprint = {
    ...bp,
    sections: bp.sections.map((s) => ({
      ...s,
      slots: s.slots.map((q) => (q.slotId === slotId ? { ...q, marks: safe } : q)),
    })),
  };
  return finalizeBlueprintTotals(updated);
}
