export type BlueprintStyle = 'mock_exam' | 'topic_test' | 'past_paper_sim' | 'homework_sprint';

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

export interface BlueprintQuestionSlot {
  slotId: string;
  sectionCode: string;
  questionType: 'short_answer' | 'data_response' | 'structured' | 'extended';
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

function commandWordForMarks(
  marks: number,
  sectionCode: string,
  idx: number,
): {
  commandWord: string;
  cognitiveDemand: BlueprintQuestionSlot['cognitiveDemand'];
  aoTag: BlueprintQuestionSlot['aoTag'];
  questionType: BlueprintQuestionSlot['questionType'];
} {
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
  const extWords = ['Evaluate', 'Discuss and synthesise', 'To what extent'];
  return {
    commandWord: extWords[idx % extWords.length],
    cognitiveDemand: 'evaluation',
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

  // Decide realistic section weightings based on target total marks & style
  const useThreeSections = targetTotalMarks >= 32 && style !== 'homework_sprint';
  const sectionSpecs: Array<{
    code: string;
    title: string;
    description: string;
    budget: number;
    preferred: number[];
    minQ: number;
    maxQ: number;
  }> = [];

  if (useThreeSections) {
    // Classic 33% / 39% / 28% exam split (for 72 marks: 24 / 28 / 20!)
    const secA = Math.round(targetTotalMarks * 0.333);
    const secB = Math.round(targetTotalMarks * 0.389);
    const secC = targetTotalMarks - secA - secB;
    sectionSpecs.push(
      {
        code: 'A',
        title: 'Section A — Data response & short application',
        description: 'Foundational recall, stimulus interpretation, and short applied items.',
        budget: secA,
        preferred: [4, 6, 8, 6],
        minQ: 2,
        maxQ: 8,
      },
      {
        code: 'B',
        title: 'Section B — Structured analysis & explanation',
        description: 'Multi-step reasoning, comparisons, and practical/experimental design.',
        budget: secB,
        preferred: [8, 10, 10],
        minQ: 5,
        maxQ: 12,
      },
      {
        code: 'C',
        title: 'Section C — Extended response & synthesis',
        description: 'Unseen evaluative synthesis integrating syllabus evidence and Global Context.',
        budget: secC,
        preferred: secC <= 22 ? [secC] : [16, 14, 12],
        minQ: 8,
        maxQ: Math.min(24, Math.max(12, Math.round(targetTotalMarks * 0.34))),
      },
    );
  } else {
    const secA = Math.round(targetTotalMarks * 0.45);
    const secB = targetTotalMarks - secA;
    sectionSpecs.push(
      {
        code: 'A',
        title: 'Section A — Core concepts & quick application',
        description: 'Focused recall and stimulus-based short questions.',
        budget: secA,
        preferred: [3, 4, 5],
        minQ: 2,
        maxQ: 6,
      },
      {
        code: 'B',
        title: 'Section B — Structured reasoning & evaluation',
        description: 'Applied multi-mark problem solving linked to assessment criteria.',
        budget: secB,
        preferred: [6, 8],
        minQ: 4,
        maxQ: 12,
      },
    );
  }

  let globalSlotIdx = 0;
  const sections: BlueprintSection[] = sectionSpecs.map((spec) => {
    const markList = partitionSectionMarks(spec.budget, spec.preferred, spec.minQ, spec.maxQ);
    const slots: BlueprintQuestionSlot[] = markList.map((m, idx) => {
      const slotId = `${spec.code}${idx + 1}`;
      const meta = commandWordForMarks(m, spec.code, idx);
      const crit = criteriaList[globalSlotIdx % criteriaList.length];
      const linked = pickResourcesForSlot(globalSlotIdx, spec.code);
      const estMin = Math.max(2, Math.round((m / targetTotalMarks) * durationMinutes));
      const focusTopic = unitFocus
        ? `${unitFocus} · Focus ${idx + 1}`
        : `${subjectName} · Core objective ${spec.code}.${idx + 1}`;
      const sourceText =
        linked.length > 0
          ? `Grounded in ${linked.join(' & ')}`
          : `Aligned to ${programme} ${subjectName} standards`;
      globalSlotIdx++;
      return {
        slotId,
        sectionCode: spec.code,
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

    const secMarks = slots.reduce((s, q) => s + q.marks, 0);
    const secMinutes = Math.max(5, Math.round((secMarks / targetTotalMarks) * durationMinutes));
    return {
      code: spec.code,
      title: spec.title,
      description: spec.description,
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
    rationaleNote:
      resources.length > 0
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
