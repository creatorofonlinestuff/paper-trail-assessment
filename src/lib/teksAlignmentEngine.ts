/**
 * TEA / TEKS Rubric Alignment Engine
 *
 * Implements machine-readable TEKS / IMS Global CASE standards storage,
 * candidate retrieval (top 3-5 closest per question), deterministic safety checks
 * (grade, subject, cognitive action verb, question format suitability, coverage gaps),
 * teacher confirmation gates, and plain-language alignment verdicts:
 *   - aligned        -> "Matches well"
 *   - partly_aligned -> "Check this one"
 *   - unsure         -> "Check this one"
 *   - not_aligned    -> "Doesn't match"
 *
 * Always labeled "Suggested alignment" (never "Verified") until confirmed by a teacher.
 */

import { DEFAULT_TEA_STANDARDS } from './teaQuestionBank.ts';

export type AlignmentVerdict = 'aligned' | 'partly_aligned' | 'not_aligned' | 'unsure';
export type AlignmentPlainLabel = 'Matches well' | 'Check this one' | "Doesn't match";
export type CognitiveDemandBand = 'recall' | 'apply' | 'analyze' | 'evaluate';

export interface TeksCaseStandard {
  id: string;
  code: string; // e.g. "6.3(B)" or "TEKS 8.4B"
  canonicalCode: string; // normalized e.g. "6.3B"
  grade: string;
  subject: string;
  strand: string;
  readinessType: 'Readiness' | 'Supporting' | 'Process';
  expectationText: string;
  verbs: string[];
  cognitiveDemand: CognitiveDemandBand;
  requiresConstructedResponse?: boolean;
  version: string;
  source: 'case_bundled' | 'case_csv_import' | 'texas_gateway_case';
}

export interface DeterministicAlignmentCheck {
  gradeMatch: boolean;
  subjectMatch: boolean;
  verbMatch: boolean;
  formatSuitable: boolean;
  score: number; // 0..100
  flags: string[];
}

export interface QuestionAlignmentSuggestion {
  questionId: string;
  questionLabel: string;
  standardId: string;
  standardCode: string;
  verdict: AlignmentVerdict;
  plainLabel: AlignmentPlainLabel;
  statusBadge: 'Suggested alignment' | 'Confirmed by teacher';
  quotedQuestionPhrase: string;
  quotedStandardPhrase: string;
  reason: string;
  rewriteSuggestion?: string;
  deterministic: DeterministicAlignmentCheck;
  candidateStandards: Array<{
    id: string;
    code: string;
    expectationText: string;
    similarity: number;
  }>;
  standardsVersion: string;
  modelUsed: string;
  confirmed: boolean;
  confirmedBy?: string;
  confirmedAt?: string;
}

export interface ConfirmedAlignmentRecord {
  questionId: string;
  standardId: string;
  standardCode: string;
  confirmedBy: string;
  confirmedAt: string;
  standardsVersion: string;
  modelUsed: string;
}

export interface AlignmentMatrixReport {
  standardsVersion: string;
  selectedStandards: TeksCaseStandard[];
  rows: Array<{
    questionId: string;
    questionLabel: string;
    promptPreview: string;
    questionType: string;
    bestSuggestion: QuestionAlignmentSuggestion | null;
    cellsByStandardId: Record<string, QuestionAlignmentSuggestion>;
    isOrphanQuestion: boolean;
  }>;
  coverage: {
    selectedCount: number;
    suggestedCoveredCount: number;
    confirmedCoveredCount: number;
    gaps: TeksCaseStandard[];
    confirmedGaps: TeksCaseStandard[];
    orphanQuestionIds: string[];
  };
}

export const TEKS_CATALOG_VERSION = 'TEKS-CASE-2026.1';

export function canonicalizeTeksCode(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/^TEKS\s+/i, '')
    .replace(/^(MATH|ELAR|SCI|SCIENCE|SS)\s+/i, '')
    .replace(/[()\s-]/g, '')
    .trim();
}

export function verdictToPlainLabel(verdict: AlignmentVerdict): AlignmentPlainLabel {
  if (verdict === 'aligned') return 'Matches well';
  if (verdict === 'not_aligned') return "Doesn't match";
  return 'Check this one';
}

const EVALUATE_VERBS = new Set([
  'evaluate',
  'justify',
  'critique',
  'defend',
  'construct',
  'design',
  'synthesize',
  'argue',
  'formulate',
  'prove',
]);
const ANALYZE_VERBS = new Set([
  'analyze',
  'compare',
  'contrast',
  'infer',
  'explain',
  'interpret',
  'investigate',
  'predict',
  'derive',
  'connect',
]);
const APPLY_VERBS = new Set([
  'solve',
  'graph',
  'represent',
  'calculate',
  'model',
  'determine',
  'convert',
  'measure',
  'apply',
  'use',
]);

export function inferCognitiveDemand(text: string): {
  verbs: string[];
  cognitiveDemand: CognitiveDemandBand;
  requiresConstructedResponse: boolean;
} {
  const lower = String(text || '').toLowerCase();
  const tokens = lower.match(/\b[a-z]{3,16}\b/g) || [];
  const verbs = Array.from(
    new Set(
      tokens.filter(
        (t) =>
          EVALUATE_VERBS.has(t) ||
          ANALYZE_VERBS.has(t) ||
          APPLY_VERBS.has(t) ||
          t === 'identify' ||
          t === 'describe' ||
          t === 'define' ||
          t === 'list' ||
          t === 'write',
      ),
    ),
  );

  const hasEvaluate = verbs.some((v) => EVALUATE_VERBS.has(v));
  const hasAnalyze = verbs.some((v) => ANALYZE_VERBS.has(v));
  const hasApply = verbs.some((v) => APPLY_VERBS.has(v));

  const cognitiveDemand: CognitiveDemandBand = hasEvaluate
    ? 'evaluate'
    : hasAnalyze
      ? 'analyze'
      : hasApply
        ? 'apply'
        : 'recall';

  const requiresConstructedResponse =
    hasEvaluate ||
    /\b(construct an argument|justify|critique|write (?:an )?(?:essay|argument|explanation)|design an investigation|prove that)\b/i.test(
      lower,
    );

  return { verbs, cognitiveDemand, requiresConstructedResponse };
}

const SUPPLEMENTAL_CASE_STANDARDS: TeksCaseStandard[] = [
  {
    id: 'case-math-6-3b',
    code: 'TEKS 6.3(B)',
    canonicalCode: '6.3B',
    grade: 'Grade 6',
    subject: 'Mathematics',
    strand: 'Number & Operations',
    readinessType: 'Supporting',
    expectationText:
      'Determine, with and without computation, whether a quantity is increased or decreased when multiplied by a fraction, including values greater than or less than one.',
    verbs: ['determine', 'compute'],
    cognitiveDemand: 'apply',
    version: TEKS_CATALOG_VERSION,
    source: 'case_bundled',
  },
  {
    id: 'case-math-6-4b',
    code: 'TEKS 6.4(B)',
    canonicalCode: '6.4B',
    grade: 'Grade 6',
    subject: 'Mathematics',
    strand: 'Proportionality',
    readinessType: 'Readiness',
    expectationText:
      'Apply qualitative and quantitative reasoning to solve prediction and comparison of real-world problems involving ratios and rates.',
    verbs: ['apply', 'solve', 'compare'],
    cognitiveDemand: 'analyze',
    version: TEKS_CATALOG_VERSION,
    source: 'case_bundled',
  },
  {
    id: 'case-sci-7-10b',
    code: 'TEKS 7.10(B)',
    canonicalCode: '7.10B',
    grade: 'Grade 7',
    subject: 'Science',
    strand: 'Organisms & Environments',
    readinessType: 'Supporting',
    expectationText:
      'Describe how biodiversity contributes to the sustainability of an ecosystem and evaluate human impacts on watershed health.',
    verbs: ['describe', 'evaluate'],
    cognitiveDemand: 'evaluate',
    requiresConstructedResponse: true,
    version: TEKS_CATALOG_VERSION,
    source: 'case_bundled',
  },
  {
    id: 'case-elar-e1-5c',
    code: 'TEKS E1.5(C)',
    canonicalCode: 'E1.5C',
    grade: 'English I',
    subject: 'ELAR',
    strand: 'Response Skills',
    readinessType: 'Readiness',
    expectationText:
      'Use text evidence and original commentary to support an evaluative response and defend claims with multiple cited passages.',
    verbs: ['evaluate', 'defend', 'construct'],
    cognitiveDemand: 'evaluate',
    requiresConstructedResponse: true,
    version: TEKS_CATALOG_VERSION,
    source: 'case_bundled',
  },
  {
    id: 'case-elar-6-5g',
    code: 'TEKS 6.5(G)',
    canonicalCode: '6.5G',
    grade: 'Grade 6',
    subject: 'ELAR',
    strand: 'Comprehension',
    readinessType: 'Readiness',
    expectationText:
      'Evaluate details read to determine key ideas and justify how specific supporting examples clarify the central argument.',
    verbs: ['evaluate', 'determine', 'justify'],
    cognitiveDemand: 'evaluate',
    requiresConstructedResponse: true,
    version: TEKS_CATALOG_VERSION,
    source: 'case_bundled',
  },
  {
    id: 'case-ss-us-7d',
    code: 'TEKS US.7(D)',
    canonicalCode: 'US.7D',
    grade: 'US History',
    subject: 'Social Studies',
    strand: 'World War II & Civic Change',
    readinessType: 'Readiness',
    expectationText:
      'Analyze major issues of World War II and construct an evidence-based argument explaining how home-front mobilization reshaped the U.S. economy.',
    verbs: ['analyze', 'construct', 'explain'],
    cognitiveDemand: 'evaluate',
    requiresConstructedResponse: true,
    version: TEKS_CATALOG_VERSION,
    source: 'case_bundled',
  },
  {
    id: 'case-sci-phys-4b',
    code: 'TEKS P.4(B)',
    canonicalCode: 'P.4B',
    grade: 'Physics',
    subject: 'Science',
    strand: 'Force & Motion',
    readinessType: 'Readiness',
    expectationText:
      'Describe and analyze motion in one dimension using equations with the concepts of distance, displacement, speed, average velocity, instantaneous velocity, frames of reference, and acceleration.',
    verbs: ['describe', 'analyze'],
    cognitiveDemand: 'analyze',
    version: TEKS_CATALOG_VERSION,
    source: 'case_bundled',
  },
];

export const BUNDLED_TEKS_CASE_STANDARDS: TeksCaseStandard[] = [
  ...DEFAULT_TEA_STANDARDS.map((std) => {
    const inferred = inferCognitiveDemand(`${std.name} ${std.description}`);
    return {
      id: std.id,
      code: std.code,
      canonicalCode: canonicalizeTeksCode(std.code),
      grade: std.gradeBand,
      subject: std.domain,
      strand: std.reportingCategory,
      readinessType: std.readinessType,
      expectationText: std.description,
      verbs: inferred.verbs.length ? inferred.verbs : ['analyze'],
      cognitiveDemand: inferred.cognitiveDemand,
      requiresConstructedResponse: inferred.requiresConstructedResponse,
      version: TEKS_CATALOG_VERSION,
      source: 'case_bundled' as const,
    };
  }),
  ...SUPPLEMENTAL_CASE_STANDARDS,
];

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const text = String(csvText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

/**
 * Parses official IMS Global CASE CSV exports (e.g. from Texas Gateway / TEA TEKS CASE)
 * or clean tabular standard CSVs into TeksCaseStandard records.
 */
export function parseTeksCaseCsv(
  csvText: string,
  versionOrOptions:
    | string
    | {
        defaultSubject?: string;
        defaultGrade?: string;
        version?: string;
        source?: TeksCaseStandard['source'];
      } = 'TEKS-CASE-IMPORT',
  sourceArg: TeksCaseStandard['source'] = 'case_csv_import',
): TeksCaseStandard[] {
  const opts =
    typeof versionOrOptions === 'string'
      ? { version: versionOrOptions, source: sourceArg }
      : versionOrOptions || {};
  const versionLabel = opts.version || 'TEKS-CASE-IMPORT';
  const source = opts.source || sourceArg;
  const fallbackGrade = opts.defaultGrade || 'All Grades';
  const fallbackSubject = opts.defaultSubject || 'General';

  const rows = parseCsvRows(csvText);
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const colIdx = (...candidates: string[]) =>
    header.findIndex((h) => candidates.some((c) => h === c || h.includes(c)));

  const codeCol = colIdx('humancodingscheme', 'code', 'teks', 'standardcode');
  const textCol = colIdx('fullstatement', 'expectation', 'statement', 'description', 'text');
  const idCol = colIdx('cfitemuri', 'identifier', 'guid', 'id');
  const gradeCol = colIdx('educationlevel', 'grade', 'gradelevel', 'gradeband');
  const subjCol = colIdx('subject', 'domain', 'discipline');
  const strandCol = colIdx('strand', 'abbreviatedstatement', 'category', 'concept');

  if (codeCol === -1 && textCol === -1) return [];

  const out: TeksCaseStandard[] = [];
  for (let r = 1; r < rows.length; r += 1) {
    const cols = rows[r];
    const rawCode = String((codeCol >= 0 ? cols[codeCol] : '') || '').trim();
    const rawText = String((textCol >= 0 ? cols[textCol] : '') || '').trim();
    if (!rawCode && !rawText) continue;
    const code = rawCode || `TEKS-${r}`;
    const canonicalCode = canonicalizeTeksCode(code);
    const inferred = inferCognitiveDemand(rawText);
    out.push({
      id: String((idCol >= 0 ? cols[idCol] : '') || `case-${canonicalCode.toLowerCase()}-${r}`),
      code: /^TEKS/i.test(code) ? code : `TEKS ${code}`,
      canonicalCode,
      grade: String((gradeCol >= 0 ? cols[gradeCol] : '') || fallbackGrade),
      subject: String((subjCol >= 0 ? cols[subjCol] : '') || fallbackSubject),
      strand: String((strandCol >= 0 ? cols[strandCol] : '') || 'Student Expectation'),
      readinessType: 'Readiness',
      expectationText: rawText || code,
      verbs: inferred.verbs.length ? inferred.verbs : ['apply'],
      cognitiveDemand: inferred.cognitiveDemand,
      requiresConstructedResponse: inferred.requiresConstructedResponse,
      version: versionLabel,
      source,
    });
  }
  return out;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'about', 'using', 'based',
  'your', 'their', 'what', 'which', 'when', 'where', 'how', 'student', 'students', 'problem',
  'problems', 'real', 'world', 'question', 'given', 'include', 'including', 'across',
]);

function tokenizeConcepts(text: string): string[] {
  return Array.from(
    new Set(
      String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !STOP_WORDS.has(w)),
    ),
  );
}

function normalizeSubjectFamily(raw: string): string {
  const s = String(raw || '').toLowerCase();
  if (/math|algebra|calc|geom|trig|stat/.test(s)) return 'mathematics';
  if (/sci|bio|chem|phys|env/.test(s)) return 'science';
  if (/ela|eng|lit|read|writ/.test(s)) return 'elar';
  if (/hist|econ|geo|civ|gov|social|pol|i&s/.test(s)) return 'social_studies';
  return s.trim();
}

function extractGradeNumber(raw: string): string | null {
  const m = String(raw || '').match(/\b(1[0-2]|[1-9])\b/);
  return m ? m[1] : null;
}

/**
 * Retrieves top 3-5 closest candidate TEKS standards for a question before optional AI rerank.
 */
export function retrieveCandidateTeksStandards(
  question: {
    prompt?: string;
    answer_key?: string;
    source?: string;
    question_type?: string;
  },
  catalog: TeksCaseStandard[],
  opts?: {
    subject?: string;
    grade?: string;
    selectedCodes?: string[];
    topK?: number;
  },
): Array<{ standard: TeksCaseStandard; similarity: number }> {
  const qText = `${question.prompt || ''} ${question.answer_key || ''} ${question.source || ''}`;
  const qTokens = new Set(tokenizeConcepts(qText));
  const subjFamily = opts?.subject ? normalizeSubjectFamily(opts.subject) : '';
  const targetGradeNum = opts?.grade ? extractGradeNumber(opts.grade) : null;
  const preferredCodes = new Set((opts?.selectedCodes || []).map(canonicalizeTeksCode));
  const topK = Math.max(3, Math.min(5, opts?.topK ?? 5));

  const scored = catalog.map((std) => {
    const stdTokens = tokenizeConcepts(`${std.code} ${std.strand} ${std.expectationText}`);
    let overlap = 0;
    for (const tok of stdTokens) {
      if (qTokens.has(tok)) overlap += 1;
    }
    const baseOverlap = stdTokens.length ? overlap / Math.sqrt(stdTokens.length * Math.max(1, qTokens.size)) : 0;
    const stdSubj = normalizeSubjectFamily(std.subject);
    const subjBoost = subjFamily && stdSubj === subjFamily ? 0.22 : subjFamily && stdSubj !== subjFamily ? -0.15 : 0;
    const stdGrade = extractGradeNumber(std.grade);
    const gradeBoost = targetGradeNum && stdGrade === targetGradeNum ? 0.14 : 0;
    const selectedBoost = preferredCodes.has(std.canonicalCode) ? 0.18 : 0;
    const codeMentionBoost =
      qText.toUpperCase().includes(std.canonicalCode) || qText.toUpperCase().includes(std.code.toUpperCase())
        ? 0.45
        : 0;
    const similarity = Math.max(
      0,
      Math.min(1, Number((baseOverlap + subjBoost + gradeBoost + selectedBoost + codeMentionBoost).toFixed(3))),
    );
    return { standard: std, similarity };
  });

  scored.sort((a, b) => b.similarity - a.similarity);
  return scored.slice(0, topK);
}

/**
 * Pure deterministic checks (no AI): grade match, subject match, cognitive verb match,
 * and question format suitability (e.g., recall MC cannot fulfill a "construct an argument" TEKS).
 */
export function runDeterministicAlignmentChecks(
  question: {
    prompt?: string;
    answer_key?: string;
    bloom_level?: string;
    question_type?: string;
    marks?: number;
  },
  standard: TeksCaseStandard,
  assessmentMeta?: { subject?: string; grade?: string },
): DeterministicAlignmentCheck {
  const flags: string[] = [];
  const assessSubj = assessmentMeta?.subject ? normalizeSubjectFamily(assessmentMeta.subject) : '';
  const stdSubj = normalizeSubjectFamily(standard.subject);
  const subjectMatch = !assessSubj || !stdSubj || assessSubj === stdSubj;
  if (!subjectMatch) {
    flags.push(`Subject mismatch: assessment is ${assessmentMeta?.subject}, standard is ${standard.subject}.`);
  }

  const assessGrade = assessmentMeta?.grade ? extractGradeNumber(assessmentMeta.grade) : null;
  const stdGrade = extractGradeNumber(standard.grade);
  const gradeMatch = !assessGrade || !stdGrade || assessGrade === stdGrade;
  if (!gradeMatch) {
    flags.push(`Grade level difference: assessment is ${assessmentMeta?.grade}, standard is ${standard.grade}.`);
  }

  const qType = String(question.question_type || 'short').toLowerCase();
  const isSelectedResponse =
    qType === 'multiple_choice' || qType === 'multiple_select' || qType === 'true_false' || qType === 'fill_blank';
  const qText = `${question.prompt || ''} ${question.answer_key || ''}`;
  const qDemand = inferCognitiveDemand(qText);
  const bloomLower = String(question.bloom_level || '').toLowerCase();
  const qEffectiveDemand: CognitiveDemandBand =
    /eval|create|synth|judg/.test(bloomLower)
      ? 'evaluate'
      : /analy|compar|infer/.test(bloomLower)
        ? 'analyze'
        : /appl|solv|calc/.test(bloomLower)
          ? 'apply'
          : qDemand.cognitiveDemand;

  const rank: Record<CognitiveDemandBand, number> = { recall: 1, apply: 2, analyze: 3, evaluate: 4 };
  const verbMatch = rank[qEffectiveDemand] >= rank[standard.cognitiveDemand] - 1;
  if (!verbMatch) {
    flags.push(
      `Cognitive depth gap: ${standard.code} expects "${standard.verbs[0] || standard.cognitiveDemand}" (${standard.cognitiveDemand}), while the question reads as recall.`,
    );
  }

  const formatSuitable = !(
    isSelectedResponse &&
    (standard.requiresConstructedResponse || standard.cognitiveDemand === 'evaluate')
  );
  if (!formatSuitable) {
    flags.push(
      `Format mismatch: ${standard.code} expects constructed justification/argument, which a recall ${qType.replace('_', ' ')} item cannot verify alone.`,
    );
  }

  const qTokens = tokenizeConcepts(qText);
  const stdTokens = tokenizeConcepts(standard.expectationText);
  const sharedCount = stdTokens.filter((t) => qTokens.includes(t)).length;
  const conceptRatio = stdTokens.length ? Math.min(1, sharedCount / Math.max(2, Math.min(4, stdTokens.length))) : 0;

  let score = Math.round(
    conceptRatio * 55 +
      (subjectMatch ? 15 : 0) +
      (gradeMatch ? 10 : 0) +
      (verbMatch ? 10 : 0) +
      (formatSuitable ? 10 : 0),
  );
  if (!subjectMatch || !formatSuitable) score = Math.min(score, 58);

  return {
    gradeMatch,
    subjectMatch,
    verbMatch,
    formatSuitable,
    score: Math.max(0, Math.min(100, score)),
    flags,
  };
}

function quotePhrase(text: string, fallback = ''): string {
  const clean = String(text || '')
    .replace(/\*\*|__/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return fallback;
  return clean.length > 110 ? `${clean.slice(0, 107).trim()}…` : clean;
}

export function buildRewriteSuggestion(
  question: { prompt?: string; question_type?: string },
  standard: TeksCaseStandard,
): { prompt: string; rationale: string } {
  const verb = standard.verbs[0]
    ? `${standard.verbs[0].charAt(0).toUpperCase()}${standard.verbs[0].slice(1)}`
    : 'Analyze';
  const baseTopic = quotePhrase(question.prompt || '', 'the given scenario');
  const stdCore = quotePhrase(standard.expectationText, standard.code);
  const prompt = standard.requiresConstructedResponse
    ? `**${verb}** how the scenario below demonstrates **${standard.code}**: "${stdCore}". Reference concrete evidence and justify your reasoning.\n\nContext: ${baseTopic}`
    : `Using **${standard.code}** (${stdCore}), **${verb.toLowerCase()}** the solution for: ${baseTopic}`;
  return {
    prompt,
    rationale: `Aligned prompt verb (${verb}) and evidence expectation to ${standard.code}.`,
  };
}

export function evaluateQuestionAlignmentLocal(params: {
  question: {
    id: string;
    label?: string;
    prompt?: string;
    answer_key?: string;
    source?: string;
    question_type?: string;
    bloom_level?: string;
    marks?: number;
  };
  standard: TeksCaseStandard;
  catalog?: TeksCaseStandard[];
  assessmentMeta?: { subject?: string; grade?: string };
  confirmedRecord?: ConfirmedAlignmentRecord;
}): QuestionAlignmentSuggestion {
  const catalog = params.catalog?.length ? params.catalog : BUNDLED_TEKS_CASE_STANDARDS;
  const candidates = retrieveCandidateTeksStandards(params.question, catalog, {
    subject: params.assessmentMeta?.subject || params.standard.subject,
    grade: params.assessmentMeta?.grade || params.standard.grade,
    selectedCodes: [params.standard.code],
    topK: 4,
  });
  const det = runDeterministicAlignmentChecks(params.question, params.standard, params.assessmentMeta);

  let verdict: AlignmentVerdict = 'unsure';
  const qConceptTokens = new Set(tokenizeConcepts(`${params.question.prompt || ''} ${params.question.answer_key || ''}`));
  const stdConceptTokens = tokenizeConcepts(params.standard.expectationText);
  const conceptMatches = stdConceptTokens.filter((t) => qConceptTokens.has(t)).length;

  if (det.subjectMatch && det.formatSuitable && det.verbMatch && conceptMatches >= 1 && det.score >= 52) {
    verdict = 'aligned';
  } else if (det.subjectMatch && conceptMatches >= 1 && det.score >= 28) {
    verdict = 'partly_aligned';
  } else {
    verdict = 'not_aligned';
  }

  const qPhrase = quotePhrase(params.question.prompt || '', 'Question stem is empty.');
  const stdPhrase = quotePhrase(params.standard.expectationText, params.standard.code);
  const rewrite = buildRewriteSuggestion(params.question, params.standard);
  const reasonParts: string[] = [];
  if (verdict === 'aligned') {
    reasonParts.push(
      `Question ("${qPhrase}") aligns with ${params.standard.code} ("${stdPhrase}").`,
    );
  } else {
    reasonParts.push(
      `Compared question ("${qPhrase}") against ${params.standard.code} ("${stdPhrase}").`,
    );
  }
  if (det.flags.length > 0) {
    reasonParts.push(det.flags.join(' '));
  }

  const confirmed = Boolean(
    params.confirmedRecord && params.confirmedRecord.standardId === params.standard.id,
  );

  return {
    questionId: params.question.id,
    questionLabel: String(params.question.label || params.question.id),
    standardId: params.standard.id,
    standardCode: params.standard.code,
    verdict,
    plainLabel: verdictToPlainLabel(verdict),
    statusBadge: confirmed ? 'Confirmed by teacher' : 'Suggested alignment',
    quotedQuestionPhrase: qPhrase,
    quotedStandardPhrase: stdPhrase,
    reason: reasonParts.join(' '),
    rewriteSuggestion: verdict === 'aligned' ? undefined : rewrite.prompt,
    deterministic: det,
    candidateStandards: candidates.map((c) => ({
      id: c.standard.id,
      code: c.standard.code,
      expectationText: c.standard.expectationText,
      similarity: c.similarity,
    })),
    standardsVersion: params.standard.version || TEKS_CATALOG_VERSION,
    modelUsed: 'papertrail-teks-deterministic-v1',
    confirmed,
    confirmedBy: confirmed ? params.confirmedRecord?.confirmedBy : undefined,
    confirmedAt: confirmed ? params.confirmedRecord?.confirmedAt : undefined,
  };
}

/**
 * Builds the full Questions x Standards matrix and enforces the teacher-confirmation gate:
 * unconfirmed suggestions show under "Suggested alignment", while ONLY teacher-confirmed
 * mappings count in `confirmedCoveredCount` / official reports.
 */
export function buildAlignmentMatrix(params: {
  questions: Array<{
    id: string;
    label?: string;
    prompt?: string;
    answer_key?: string;
    source?: string;
    question_type?: string;
    bloom_level?: string;
    marks?: number;
  }>;
  selectedStandards: TeksCaseStandard[];
  suggestionsByPairKey?: Record<string, QuestionAlignmentSuggestion>;
  confirmedRecords?: ConfirmedAlignmentRecord[];
  assessmentMeta?: { subject?: string; grade?: string };
  catalog?: TeksCaseStandard[];
}): AlignmentMatrixReport {
  const gradableQuestions = params.questions.filter(
    (q) => q.question_type !== 'section' && q.question_type !== 'content',
  );
  const confirmedList = params.confirmedRecords || [];
  const confirmedByQ = new Map<string, ConfirmedAlignmentRecord>();
  for (const rec of confirmedList) {
    confirmedByQ.set(`${rec.questionId}::${rec.standardId}`, rec);
  }

  const suggestedCoveredStdIds = new Set<string>();
  const confirmedCoveredStdIds = new Set<string>();
  const orphanQuestionIds: string[] = [];

  const rows = gradableQuestions.map((q) => {
    const cellsByStandardId: Record<string, QuestionAlignmentSuggestion> = {};
    let bestSuggestion: QuestionAlignmentSuggestion | null = null;
    let bestRank = -1;

    for (const std of params.selectedStandards) {
      const pairKey = `${q.id}::${std.id}`;
      const existing = params.suggestionsByPairKey?.[pairKey];
      const confirmedRec = confirmedByQ.get(pairKey);
      const cell = existing
        ? {
            ...existing,
            confirmed: Boolean(confirmedRec),
            statusBadge: confirmedRec ? ('Confirmed by teacher' as const) : ('Suggested alignment' as const),
            confirmedBy: confirmedRec?.confirmedBy,
            confirmedAt: confirmedRec?.confirmedAt,
          }
        : evaluateQuestionAlignmentLocal({
            question: q,
            standard: std,
            catalog: params.catalog,
            assessmentMeta: params.assessmentMeta,
            confirmedRecord: confirmedRec,
          });
      cellsByStandardId[std.id] = cell;

      if (cell.verdict === 'aligned' || cell.verdict === 'partly_aligned') {
        suggestedCoveredStdIds.add(std.id);
      }
      if (cell.confirmed) {
        confirmedCoveredStdIds.add(std.id);
      }

      const rankScore =
        (cell.confirmed ? 1000 : 0) +
        (cell.verdict === 'aligned' ? 300 : cell.verdict === 'partly_aligned' ? 180 : 0) +
        cell.deterministic.score;
      if (rankScore > bestRank) {
        bestRank = rankScore;
        bestSuggestion = cell;
      }
    }

    const hasAnyMatch = Object.values(cellsByStandardId).some(
      (c) => c.confirmed || c.verdict === 'aligned' || c.verdict === 'partly_aligned',
    );
    const isOrphanQuestion = params.selectedStandards.length > 0 && !hasAnyMatch;
    if (isOrphanQuestion) orphanQuestionIds.push(q.id);

    return {
      questionId: q.id,
      questionLabel: String(q.label || 'Q'),
      promptPreview: quotePhrase(q.prompt || '', '(Empty prompt)'),
      questionType: String(q.question_type || 'short'),
      bestSuggestion,
      cellsByStandardId,
      isOrphanQuestion,
    };
  });

  return {
    standardsVersion: params.selectedStandards[0]?.version || TEKS_CATALOG_VERSION,
    selectedStandards: params.selectedStandards,
    rows,
    coverage: {
      selectedCount: params.selectedStandards.length,
      suggestedCoveredCount: suggestedCoveredStdIds.size,
      confirmedCoveredCount: confirmedCoveredStdIds.size,
      gaps: params.selectedStandards.filter((s) => !suggestedCoveredStdIds.has(s.id)),
      confirmedGaps: params.selectedStandards.filter((s) => !confirmedCoveredStdIds.has(s.id)),
      orphanQuestionIds,
    },
  };
}
