export type ExamGeneratorMode = 'preset' | 'exact_template' | 'syllabus_synthesis';

export interface ExactTemplateRow {
  id: string;
  label: string;
  questionType: 'short' | 'long' | 'multiple_choice' | 'data_analysis';
  commandTerm: string;
  marks: number;
  criteriaMarks: {
    A: number;
    B: number;
    C: number;
    D: number;
  };
  focusNote: string;
}

export const IB_FAST_PAPER_GLOBAL_CONTEXTS = [
  'Fairness and development',
  'Scientific and technical innovation',
  'Globalization and sustainability',
  'Identities and relationships',
  'Orientation in space and time',
  'Personal and cultural expression',
] as const;

export const DEFAULT_EXACT_TEMPLATE_ROWS: ExactTemplateRow[] = [
  {
    id: 'row-1',
    label: '1a',
    questionType: 'short',
    commandTerm: 'Define / Outline',
    marks: 3,
    criteriaMarks: { A: 3, B: 0, C: 0, D: 0 },
    focusNote: 'Foundational concept recall in a fresh real-world context',
  },
  {
    id: 'row-2',
    label: '1b',
    questionType: 'data_analysis',
    commandTerm: 'Analyse',
    marks: 6,
    criteriaMarks: { A: 2, B: 0, C: 4, D: 0 },
    focusNote: 'Quantitative/source data comparison with trend interpretation',
  },
  {
    id: 'row-3',
    label: '2',
    questionType: 'long',
    commandTerm: 'Design / Investigate',
    marks: 8,
    criteriaMarks: { A: 0, B: 6, C: 2, D: 0 },
    focusNote: 'Structured methodology, variable control, or pattern proof',
  },
  {
    id: 'row-4',
    label: '3',
    questionType: 'long',
    commandTerm: 'Evaluate / To what extent',
    marks: 8,
    criteriaMarks: { A: 2, B: 0, C: 0, D: 6 },
    focusNote: 'Extended critical synthesis weighing multiple stakeholders and limitations',
  },
];

export function computeExactTemplateTotals(rows: ExactTemplateRow[]) {
  const criteria = { A: 0, B: 0, C: 0, D: 0 };
  let totalMarks = 0;
  for (const row of rows) {
    const critSum =
      Number(row.criteriaMarks.A || 0) +
      Number(row.criteriaMarks.B || 0) +
      Number(row.criteriaMarks.C || 0) +
      Number(row.criteriaMarks.D || 0);
    const effectiveMarks = critSum > 0 ? critSum : Math.max(1, Number(row.marks || 1));
    criteria.A += Number(row.criteriaMarks.A || 0);
    criteria.B += Number(row.criteriaMarks.B || 0);
    criteria.C += Number(row.criteriaMarks.C || 0);
    criteria.D += Number(row.criteriaMarks.D || 0);
    totalMarks += effectiveMarks;
  }
  return { totalMarks, criteria, questionCount: rows.length };
}

export function buildNuancedExamDirective(params: {
  mode: ExamGeneratorMode;
  globalContext?: string;
  syllabusNotes?: string;
  exactRows?: ExactTemplateRow[];
}): string {
  const parts: string[] = [];

  parts.push(
    'ORIGINALITY & NUANCE MANDATE: Avoid generic textbook or pre-decided cliché scenarios. Craft authentic, nuanced, unfamiliar real-world stimuli (fresh case studies, plausible quantitative tables, contrasting stakeholder excerpts, or counter-intuitive edge cases) that require genuine transfer of knowledge rather than rote recall.',
  );

  if (params.globalContext?.trim()) {
    parts.push(
      `IB GLOBAL CONTEXT THREAD: Integrate "${params.globalContext.trim()}" authentically across the paper's stimulus material, ethical/real-world trade-offs, and extended evaluation items.`,
    );
  }

  const syllabus = String(params.syllabusNotes || '').trim().slice(0, 15000);
  if (syllabus) {
    parts.push(
      `TEACHER SYLLABUS & TOPIC SPECIFICATION (follow strictly; sample proportionally across listed subtopics):\n${syllabus}`,
    );
  }

  if (params.mode === 'exact_template' && Array.isArray(params.exactRows) && params.exactRows.length > 0) {
    const totals = computeExactTemplateTotals(params.exactRows);
    const lines = params.exactRows.map((row, idx) => {
      const critParts = (['A', 'B', 'C', 'D'] as const)
        .filter((k) => Number(row.criteriaMarks[k] || 0) > 0)
        .map((k) => `Crit ${k}=${row.criteriaMarks[k]}`);
      const critSum =
        Number(row.criteriaMarks.A || 0) +
        Number(row.criteriaMarks.B || 0) +
        Number(row.criteriaMarks.C || 0) +
        Number(row.criteriaMarks.D || 0);
      const qMarks = critSum > 0 ? critSum : Math.max(1, Number(row.marks || 1));
      return `  ${idx + 1}. Q${row.label || idx + 1} | type=${row.questionType} | command="${row.commandTerm || 'Explain'}" | EXACT marks=${qMarks}${
        critParts.length ? ` (${critParts.join(', ')})` : ''
      }${row.focusNote ? ` | focus: ${row.focusNote}` : ''}`;
    });
    parts.push(
      `EXACT CUSTOM TEMPLATE MODE — DO NOT DEVIATE FROM QUESTION COUNT (${totals.questionCount}), LABELS, MARKS (TOTAL=${totals.totalMarks}), OR CRITERION ALLOCATIONS (A=${totals.criteria.A}, B=${totals.criteria.B}, C=${totals.criteria.C}, D=${totals.criteria.D}):\n${lines.join('\n')}`,
    );
  } else if (params.mode === 'syllabus_synthesis') {
    parts.push(
      'SYLLABUS DEEP SYNTHESIS MODE: Construct progressive multi-part structured questions linking distinct strands from the pasted syllabus above. Pair unfamiliar data/sources with explicit criterion-by-criterion examiner markschemes and justify every mark value-point.',
    );
  }

  return parts.join('\n\n');
}
