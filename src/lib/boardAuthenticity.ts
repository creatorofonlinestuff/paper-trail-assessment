/**
 * Board-authentic paper authoring + audit.
 *
 * This module turns "make it look like a real paper" into concrete, testable
 * requirements: full stimulus packages, internally consistent data tables,
 * real-world case studies, criterion-wise IB items, and examiner-grade mark
 * schemes. It also provides a deterministic audit so a generated paper can be
 * verified before it reaches a student.
 */

import { resolveBoardProfile, type BoardSynthesisProfile } from './boardSynthesisEngine.ts';

export type IbCriterionKey = 'A' | 'B' | 'C' | 'D';

export interface IbCriterion {
  key: IbCriterionKey;
  name: string;
}

export interface CriteriaInput {
  name?: string;
  max_level?: number;
  max_marks?: number;
}

export interface BoardAuthenticityInput {
  board?: string;
  programme?: string;
  subject?: string;
  questionCount?: number;
  totalMarks?: number;
  criteria?: Array<string | CriteriaInput>;
  includeStimuli?: boolean;
}

function normalize(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9+\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function criterionName(value: string | CriteriaInput): string {
  if (typeof value === 'string') return value.trim();
  return String(value?.name || '').trim();
}

/* --------------------------------------------------------------------------
   IB criteria frameworks
   -------------------------------------------------------------------------- */

const IB_MYP_CRITERIA: Record<string, IbCriterion[]> = {
  mathematics: [
    { key: 'A', name: 'Knowing and understanding' },
    { key: 'B', name: 'Investigating patterns' },
    { key: 'C', name: 'Communicating' },
    { key: 'D', name: 'Applying mathematics in real-world contexts' },
  ],
  sciences: [
    { key: 'A', name: 'Knowing and understanding' },
    { key: 'B', name: 'Inquiring and designing' },
    { key: 'C', name: 'Processing and evaluating' },
    { key: 'D', name: 'Reflecting on the impacts of science' },
  ],
  'language-literature': [
    { key: 'A', name: 'Analysing' },
    { key: 'B', name: 'Organizing' },
    { key: 'C', name: 'Producing text' },
    { key: 'D', name: 'Using language' },
  ],
  'language-acquisition': [
    { key: 'A', name: 'Comprehending spoken and visual text' },
    { key: 'B', name: 'Comprehending written and visual text' },
    { key: 'C', name: 'Communicating in response to spoken and/or written and/or visual text' },
    { key: 'D', name: 'Using language in spoken and written form' },
  ],
  'individuals-societies': [
    { key: 'A', name: 'Knowing and understanding' },
    { key: 'B', name: 'Investigating' },
    { key: 'C', name: 'Communicating' },
    { key: 'D', name: 'Thinking critically' },
  ],
  arts: [
    { key: 'A', name: 'Knowing and understanding' },
    { key: 'B', name: 'Developing skills' },
    { key: 'C', name: 'Thinking creatively' },
    { key: 'D', name: 'Responding' },
  ],
  design: [
    { key: 'A', name: 'Inquiring and analysing' },
    { key: 'B', name: 'Developing ideas' },
    { key: 'C', name: 'Creating the solution' },
    { key: 'D', name: 'Evaluating' },
  ],
  'physical-health-education': [
    { key: 'A', name: 'Knowing and understanding' },
    { key: 'B', name: 'Planning for performance' },
    { key: 'C', name: 'Applying and performing' },
    { key: 'D', name: 'Reflecting and improving performance' },
  ],
  general: [
    { key: 'A', name: 'Knowing and understanding' },
    { key: 'B', name: 'Investigating' },
    { key: 'C', name: 'Communicating' },
    { key: 'D', name: 'Applying in real-world contexts' },
  ],
};

export function resolveIbCriteria(subject = '', programme = ''): IbCriterion[] {
  const p = normalize(programme);
  const s = normalize(subject);
  const isDp = /\bdp\b|\bdiploma\b|\bhl\b|\bsl\b|\bhigher level\b|\bstandard level\b/.test(p) && !/\bmyp\b/.test(p);
  if (isDp) return [];

  if (/(math|calculus|algebra|statistic|geometr)/.test(s)) return IB_MYP_CRITERIA.mathematics;
  if (/(science|biology|chemistry|physics|integrated)/.test(s)) return IB_MYP_CRITERIA.sciences;
  if (/(language acquisition|second language|french|spanish|mandarin|german|japanese|esl|eal|english b)/.test(s)) {
    return IB_MYP_CRITERIA['language-acquisition'];
  }
  if (/(language|literature|english|humanities text|lang lit)/.test(s)) return IB_MYP_CRITERIA['language-literature'];
  if (/(individuals|societ|history|geograph|economics|business|psycholog|global politics)/.test(s)) {
    return IB_MYP_CRITERIA['individuals-societies'];
  }
  if (/(art|music|drama|visual)/.test(s)) return IB_MYP_CRITERIA.arts;
  if (/(design|computer|technology|digital)/.test(s)) return IB_MYP_CRITERIA.design;
  if (/(physical|health|sport|p e|pe\b)/.test(s)) return IB_MYP_CRITERIA['physical-health-education'];
  return IB_MYP_CRITERIA.general;
}

function ibProgrammeLabel(boardText: string): 'PYP' | 'MYP' | 'DP' | '' {
  const t = normalize(boardText);
  if (/\bpyp\b/.test(t)) return 'PYP';
  if (/\bmyp\b/.test(t)) return 'MYP';
  if (/\bdp\b|\bdiploma\b/.test(t)) return 'DP';
  return '';
}

/* --------------------------------------------------------------------------
   The authoring directive
   -------------------------------------------------------------------------- */

const BOARD_SPECIFIC_RULES = (profile: BoardSynthesisProfile, isIb: boolean, ib: 'PYP' | 'MYP' | 'DP' | '') => {
  if (isIb) {
    if (ib === 'MYP' || (!ib && profile.family === 'IB')) {
      return (
        '- IB MYP: every gradable item MUST set `criterion_name` to "Criterion X: <official criterion name>" and name the strand(s) it targets (e.g. "strand ii") inside the prompt or rubric.\n' +
        '- Distribute items criterion-wise across A, B, C and D (respect any point budget supplied) and include a criterion coverage table in the instructions.\n' +
        '- Use MYP command terms (State, Describe, Explain, Analyse, Evaluate, Justify, Create, Design) and put band descriptors (0, 1-2, 3-4, ...) next to point marks in the answer key.\n' +
        '- Criterion D items must use a genuinely real-world context with a decision, model or recommendation; Criterion B items must require pattern investigation or experimental design, not recall.'
      );
    }
    if (ib === 'DP') {
      return (
        '- IB DP: mirror the real paper architecture (Paper 1 objective/source-based, Paper 2 structured and extended response, Paper 3 option/data-based, or an IA-style exploration when appropriate).\n' +
        '- Use official DP command terms verbatim, one markable point per mark, and level markbands (not MYP A-D letters) for extended responses.\n' +
        '- Label sections exactly like the paper (Section A, Section B; "Answer all questions" / "Answer one question from each section") and state the marks and suggested time for each section.\n' +
        '- Do not invent criterion letters unless the teacher explicitly supplied them.'
      );
    }
    return (
      '- IB PYP: inquiry-driven, transdisciplinary stimulus, child-friendly but rigorous, concept-key questions (form, function, causation, change, connection, perspective, responsibility) with teacher-facing success criteria.'
    );
  }

  switch (profile.family) {
    case 'Cambridge':
      return (
        '- Cambridge: tiered parts (a), (b)(i), (b)(ii); strict M1/A1/B1/E1 mark separation; physical units and significant figures enforced; practical/experimental data where the syllabus includes it.\n' +
        '- Print data tables with column headings, units and a source line; every value in a table must be usable.'
      );
    case 'AP':
      return (
        '- AP: Section I stimulus-based multiple choice (4 or 5 options exactly as the course uses) and Section II free response with AP-style scoring guidelines and the course\'s task verbs.\n' +
        '- Align each item to a CED unit/skill and state the unit and skill in the answer key.'
      );
    case 'CBSE':
      return (
        '- CBSE: authentic sections (MCQs, Assertion-Reason, Case-Study/Source-Based, Very Short, Short, Long Answer) with internal choice where real papers use it.\n' +
        '- Use official value-point marking, mandatory formula statements, S.I. units, and labelled diagram descriptors.'
      );
    case 'A-Level':
      return (
        '- A-Level/AS: multi-part structured questions with rising demand, data-response sections, synoptic links, and level-of-response markbands for extended answers.\n' +
        '- Show M1/A1/B1 steps and indicative content in the answer key.'
      );
    case 'TEKS':
      return (
        '- TEKS/STAAR: cite the exact student expectation (e.g. TEKS B.5.A) in the answer key, use STAAR item types (multi-select, short constructed response, extended constructed response) and grade-level sources.'
      );
    case 'Australian':
      return (
        '- Australian/state certificate: map each item to a syllabus dot-point, use data-response and extended response sections, and give criteria-based marking guidelines.'
      );
    case 'Ontario':
      return (
        '- Canadian provincial: balance Knowledge/Understanding, Thinking, Communication and Application, and use achievement-chart rubric levels 1-4 with descriptors.'
      );
    case 'Common-Core':
      return (
        '- US Common Core/SAT/NGSS: cite the standard in the answer key, pair texts or datasets, and require evidence-based constructed responses (claim, evidence, reasoning).'
      );
    default:
      return (
        '- Universal: use an explicit command-term ladder, balanced sections (objective, structured application, data/source response, extended synthesis), and point-by-point mark schemes.'
      );
  }
};

export function buildBoardAuthenticityDirective(input: BoardAuthenticityInput = {}): string {
  const boardText = `${input.board || ''} ${input.programme || ''}`.trim();
  const profile = resolveBoardProfile(input.programme || '', input.board || '');
  const isIb = profile.family === 'IB' || /\bib\b|\bmyp\b|\bpyp\b|\bdp\b|international baccalaureate/.test(normalize(boardText));
  const ib = isIb ? ibProgrammeLabel(boardText) : '';
  const criteriaFromSubject = isIb ? resolveIbCriteria(input.subject || '', input.programme || '') : [];
  const suppliedCriteria = (Array.isArray(input.criteria) ? input.criteria : [])
    .map(criterionName)
    .filter(Boolean)
    .slice(0, 12);
  const criteria = suppliedCriteria.length
    ? suppliedCriteria
    : criteriaFromSubject.map((c) => `Criterion ${c.key}: ${c.name}`);
  const totalMarks = Number(input.totalMarks);
  const expectedTables = Number.isFinite(totalMarks) && totalMarks >= 50 ? 2 : 1;

  const lines: string[] = [];
  lines.push(`HYPER-REALISTIC BOARD AUTHENTICITY DIRECTIVE (emulate ${profile.label} faithfully without copying it):`);
  lines.push('');
  lines.push('1) HYPER-ORIGINALITY (NON-NEGOTIABLE)');
  lines.push('- Compose every item from scratch. Do NOT reproduce, closely paraphrase, or reconstruct any real past paper, specimen paper, textbook exercise, or published mark scheme.');
  lines.push('- Invent fresh contexts, organisations, people, places, datasets and numbers. Use only stable public facts for real-world anchors, and label invented figures as "adapted" or "hypothetical". Never attribute invented quotes or statistics to a real person or institution.');
  lines.push('- A student who has already sat the real board paper must still have to think: change the surface story, the data, and the angle of the task.');

  lines.push('');
  lines.push('2) FULL STIMULUS PACKAGE (complete, load-bearing, self-contained)');
  lines.push('- Every stimulus-driven question or section ships with its COMPLETE source material printed above it: a framing paragraph (who / what / when / where), the exact data or source it tests, a source line, and a caption for every visual.');
  lines.push('- Interleave representations: prose source, labelled data table, graph/figure specification (axes with units and scale), and a map or diagram where the subject needs one.');
  lines.push('- All numbers must be internally consistent: rows sum to stated totals, percentages add to 100, units agree, and the intended answer is computable from the printed values alone.');
  lines.push('- Never refer to an image or clip that is not described. If media generation is disabled, carry the same information in text and tables.');
  if (input.includeStimuli === false) {
    lines.push('- Stimulus media is disabled for this run: do not request diagrams or videos; express the same information as prose and tables.');
  }

  lines.push('');
  lines.push('3) DATA TABLES');
  lines.push(`- Include at least ${expectedTables} genuine data table(s) in ${expectedTables === 2 ? 'the paper' : 'the paper'} (Markdown pipe tables with a title, units in headers and a source line).`);
  lines.push('- Use realistic precision, no missing cells, and a one-line note on how the data were obtained.');
  lines.push('- At least one question must require reading a value, comparing trends, or interpolating from the table. Never print a table that no question uses.');

  lines.push('');
  lines.push('4) REAL-WORLD CASE STUDIES');
  lines.push('- Build at least one rich case study with named (but plausible) stakeholders, a tension or trade-off, and a decision to justify.');
  lines.push('- Real-world does not mean famous: prefer a credible local initiative, hospital, NGO, industry, ecosystem or community, clearly framed as a case.');
  lines.push('- The case must carry an analytical task (interpret, infer, evaluate, recommend) and include the evidence needed to argue more than one side.');

  lines.push('');
  lines.push('5) QUESTION CRAFT (exam-authentic)');
  lines.push(`- Target ${input.questionCount ? `about ${input.questionCount} ` : ''}gradable items${Number.isFinite(totalMarks) ? ` totalling EXACTLY ${totalMarks} marks` : ''}. Use the board's exact command terms and match each mark tariff to its cognitive demand.`);
  lines.push('- Use multi-part items ((a), (b)(i), (b)(ii)) whose sub-marks sum exactly to the parent total. One idea per mark point, no double jeopardy, no answer leakage, no trick wording.');
  lines.push('- Ladder the paper: accessible anchor -> core application -> analysis -> evaluation/synthesis. Include at least one unfamiliar transfer item.');
  lines.push('- Differentiate tariffs explicitly: never give every item the same mark value. A paper over 30 marks must contain both a 1–3 mark item and an 8+ mark extended item, and the command term must match the tariff (never "State" for 8 marks or "Evaluate" for 2 marks).');
  lines.push('- Each sub-question must be independently answerable from the material printed for it (never depend on an earlier answer).');

  lines.push('');
  lines.push('6) BOARD-SPECIFIC CONVENTIONS');
  lines.push(BOARD_SPECIFIC_RULES(profile, isIb, ib));
  if (criteria.length) {
    lines.push(`- Criteria-wise coverage required: ${criteria.join(' | ')}. Tag each item with the exact criterion and make sure every criterion is assessed at least once.`);
  }

  lines.push('');
  lines.push('7) MARKSCHEME (examiner-grade)');
  lines.push('- Give a point-by-point answer key: every awarded point traceable to an explicit requirement, accepted alternatives, common wrong answers, and where partial credit stops.');
  lines.push('- For IB include level/band descriptors and the command-term ceiling; for Cambridge show M1/A1/B1; for CBSE show value points; for AP show the scoring guideline bullets.');

  lines.push('');
  lines.push('8) PRE-FLIGHT SELF-CHECK (do this silently before returning the JSON)');
  lines.push('- [ ] sum(all gradable marks) equals the target total, and every sub-part sums to its parent');
  lines.push('- [ ] the question count and section structure match the brief');
  lines.push('- [ ] every table, figure and case study is referenced by at least one question');
  lines.push('- [ ] every question is answerable from its own stimulus');
  lines.push('- [ ] all required criteria are covered and every item is tagged');
  lines.push('- [ ] no duplicate contexts, near-duplicate items, or recycled real-paper wording');
  lines.push('- [ ] every answer_key is complete and matches the prompt mark points exactly');

  return lines.join('\n');
}

/* --------------------------------------------------------------------------
   One-click brief
   -------------------------------------------------------------------------- */

export interface HyperRealisticBriefInput {
  subject?: string;
  programme?: string;
  board?: string;
  targetMarks?: number;
  durationMinutes?: number;
  criteria?: Array<string | CriteriaInput>;
  unitFocus?: string;
  globalContext?: string;
  questionCount?: number;
  includeStimuli?: boolean;
}

export function buildHyperRealisticPaperBrief(input: HyperRealisticBriefInput = {}): string {
  const subject = String(input.subject || 'the selected subject').trim();
  const programme = String(input.programme || 'IB MYP / DP').trim();
  const profile = resolveBoardProfile(programme, String(input.board || ''));
  const marks = Math.max(5, Math.min(300, Math.round(Number(input.targetMarks) || 72)));
  const duration = Math.max(15, Math.min(300, Math.round(Number(input.durationMinutes) || Math.round(marks * 1.25))));
  const unit = String(input.unitFocus || '').trim();
  const globalContext = String(input.globalContext || '').trim();
  const criteria = (Array.isArray(input.criteria) ? input.criteria : [])
    .map(criterionName)
    .filter(Boolean)
    .slice(0, 12);

  const lines = [
    `Author a complete, hyper-realistic ${profile.label} examination paper for ${subject}${unit ? ` on ${unit}` : ''}, worth EXACTLY ${marks} marks and lasting ${duration} minutes.`,
    globalContext ? `Frame the paper through the global context "${globalContext}".` : '',
    criteria.length ? `Criteria to assess criterion-wise: ${criteria.join('; ')}.` : '',
    '',
    'It must read like a genuine board paper that a student would sit, not a worksheet:',
    '- Print the FULL stimulus package above every stimulus-driven task: framing paragraph, labelled data table(s), figure specification, source line and caption.',
    '- Include at least one real-world case study with stakeholders, conflicting evidence and a judgement task.',
    '- Include at least one question that can only be answered by reading a data table, and one that requires evaluating a source.',
    '- Ladder the demand with the board\'s official command terms and exact mark tariffs; sub-parts must sum to the parent marks.',
    '- If criteria are listed, tag each question with its criterion and cover every criterion at least once.',
    '- Provide examiner-grade answer keys with point-by-point mark schemes, accepted alternatives and common errors.',
    `- Total must be exactly ${marks} marks: verify sum(questions[].marks) === ${marks} before returning.`,
    '- Do not copy any real past paper: invent fresh contexts, data and questions.',
  ];

  return lines.filter((line, index) => line !== '' || lines[index - 1] !== '').join('\n');
}

/* --------------------------------------------------------------------------
   Deterministic authenticity audit
   -------------------------------------------------------------------------- */

export interface PaperAuditQuestion {
  prompt?: string;
  source?: string;
  stimulus_text?: string;
  criterion_name?: string;
  criterion_label?: string;
  marks?: number;
  answer_key?: string;
  question_type?: string;
  command_term?: string;
  options?: string[];
  image_data_url?: string;
  youtube_url?: string;
  media_caption?: string;
}

export interface PaperAuditInput {
  board?: string;
  programme?: string;
  subject?: string;
  expectedQuestionCount?: number;
  expectedTotalMarks?: number;
  expectedCriteria?: string[];
  requireStimulus?: boolean;
  requireDataTable?: boolean;
  requireCaseStudy?: boolean;
}

export interface PaperAuditStats {
  gradableCount: number;
  totalMarks: number;
  withStimulus: number;
  dataTables: number;
  caseStudies: number;
  criteriaCovered: string[];
  commandTermItems: number;
  markMin: number;
  markMax: number;
  distinctMarkValues: number;
  genericItems: number;
  stimulusDependentItems: number;
}

export interface PaperAuditIssue {
  code: string;
  severity: 'critical' | 'warning';
  message: string;
}

export interface PaperAuditResult {
  ok: boolean;
  score: number;
  stats: PaperAuditStats;
  issues: PaperAuditIssue[];
  suggestions: string[];
}

const COMMAND_TERMS = [
  'state',
  'outline',
  'describe',
  'explain',
  'analyse',
  'analyze',
  'compare',
  'contrast',
  'discuss',
  'evaluate',
  'justify',
  'to what extent',
  'calculate',
  'determine',
  'deduce',
  'show that',
  'suggest',
  'identify',
  'define',
  'examine',
  'assess',
  'derive',
  'prove',
  'sketch',
  'annotate',
  'apply',
  'construct',
  'design',
  'investigate',
  'interpret',
  'infer',
  'recommend',
  'critique',
  'synthesise',
  'synthesize',
];

const COMMAND_TERM_RE = new RegExp(`\\b(${COMMAND_TERMS.map((t) => t.replace(/\s+/g, '\\s+')).join('|')})\\b`, 'i');
const RECALL_COMMAND_RE = /\b(state|identify|define|list|name|give|label|write down)\b/i;
const EXTENDED_COMMAND_RE = /\b(evaluate|discuss|justify|to\s+what\s+extent|synthesi[sz]e|critique|recommend|assess)\b/i;
const TABLE_SEPARATOR_RE = /\|\s*:?-{3,}:?\s*\|/;
const TABLE_WORD_RE = /\b(table|data table)\b/i;
const CASE_STUDY_RE = /\b(case study|case-study|source\s+[a-d]\b|extract\s+[a-d]\b|scenario|fieldwork|field study|study conducted|dataset)\b/i;
const STIMULUS_DEPENDENT_RE = /\b(as shown|shown below|figure\s*\d|table\s*\d|source\s+[a-d]\b|extract\s+[a-d]\b|case study|according to|the (graph|chart|diagram|image|photograph|video|map|circuit)|refer to)\b/i;
const GENERIC_STEM_RE = /\b(analy[sz]e and solve the core problem|core problem|option\s*\d+|incorrect distractor hypothesis|correct answer hypothesis|lorem ipsum|placeholder text|discuss the topic|explain the concept|answer the following questions?)\b/i;
const PLACEHOLDER_RE = /(\[[a-z][^\]]{0,40}\]|\{\{?[a-z_ ]{2,40}\}?\}|<[a-z_ ]{2,40}>|\bxxx+\b|\btbd\b|\btodo\b)/i;
const TEMPLATE_OPTION_RE = /^(option\s*\d+|[a-d][).]?\s*(correct|incorrect)|distractor\b|plausible\b|hypothesis\b)/i;

function criterionKey(raw: string): string {
  const text = String(raw || '').trim();
  if (!text) return '';
  const match = text.match(/criterion\s*([a-d])\b/i) || text.match(/^([a-d])\b/i);
  return match ? match[1].toUpperCase() : text;
}

function normalizedStem(value: string): string {
  return normalize(value).slice(0, 90);
}

export function auditPaperAuthenticity(
  questions: PaperAuditQuestion[],
  input: PaperAuditInput = {},
): PaperAuditResult {
  const list = Array.isArray(questions) ? questions.filter(Boolean) : [];
  const gradable = list.filter((q) => String(q.question_type || '').toLowerCase() !== 'section' && Number(q.marks) > 0);

  const issues: PaperAuditIssue[] = [];
  const totalMarks = gradable.reduce((sum, q) => sum + Number(q.marks || 0), 0);

  const stimulusSeen = new Set<string>();
  const tableSeen = new Set<string>();
  const caseSeen = new Set<string>();
  const criteriaCovered = new Set<string>();
  let withStimulus = 0;
  let commandTermItems = 0;
  let missingAnswerKey = 0;
  let untagged = 0;
  let genericItems = 0;
  let stimulusDependentItems = 0;
  const stimulusDependentIndexes: number[] = [];
  const tariffCommandMismatches: number[] = [];

  for (const [index, q] of gradable.entries()) {
    const stimulus = `${q.source || ''}\n${q.stimulus_text || ''}`.trim();
    const prompt = String(q.prompt || '').trim();
    const marks = Number(q.marks || 0);
    const commandText = `${prompt} ${String(q.command_term || '')}`;
    const hasMedia = Boolean(String(q.image_data_url || '').trim() || String(q.youtube_url || '').trim());

    if (stimulus.length >= 20) {
      withStimulus += 1;
      stimulusSeen.add(normalize(stimulus).slice(0, 160));
    }
    if (TABLE_SEPARATOR_RE.test(stimulus) || (TABLE_WORD_RE.test(stimulus) && /\|/.test(stimulus))) {
      tableSeen.add(normalize(stimulus).slice(0, 160));
    }
    if (CASE_STUDY_RE.test(stimulus)) {
      caseSeen.add(normalize(stimulus).slice(0, 160));
    }
    if (prompt && STIMULUS_DEPENDENT_RE.test(prompt) && stimulus.length < 20 && !hasMedia) {
      stimulusDependentItems += 1;
      stimulusDependentIndexes.push(index + 1);
    }

    const options = Array.isArray(q.options) ? q.options.map((option) => String(option || '').trim()) : [];
    const genericStem =
      Boolean(prompt) &&
      (GENERIC_STEM_RE.test(prompt) || PLACEHOLDER_RE.test(prompt) || normalizedStem(prompt).length < 12);
    const genericOptions =
      options.length >= 2 && options.every((option) => !option || TEMPLATE_OPTION_RE.test(option));
    if (genericStem || genericOptions) genericItems += 1;

    if (marks >= 8 && RECALL_COMMAND_RE.test(commandText) && !EXTENDED_COMMAND_RE.test(commandText)) {
      tariffCommandMismatches.push(index + 1);
    } else if (marks > 0 && marks <= 2 && EXTENDED_COMMAND_RE.test(commandText)) {
      tariffCommandMismatches.push(index + 1);
    }

    const key = criterionKey(String(q.criterion_name || q.criterion_label || ''));
    if (key) criteriaCovered.add(key);
    else untagged += 1;

    if (COMMAND_TERM_RE.test(commandText)) commandTermItems += 1;
    if (!String(q.answer_key || '').trim()) missingAnswerKey += 1;
  }

  const markValues = gradable.map((q) => Number(q.marks || 0)).filter((marks) => marks > 0);
  const markMin = markValues.length ? Math.min(...markValues) : 0;
  const markMax = markValues.length ? Math.max(...markValues) : 0;
  const distinctMarkValues = new Set(markValues).size;

  const stats: PaperAuditStats = {
    gradableCount: gradable.length,
    totalMarks,
    withStimulus,
    dataTables: tableSeen.size,
    caseStudies: caseSeen.size,
    criteriaCovered: Array.from(criteriaCovered).sort(),
    commandTermItems,
    markMin,
    markMax,
    distinctMarkValues,
    genericItems,
    stimulusDependentItems,
  };

  if (!gradable.length) {
    issues.push({ code: 'no_questions', severity: 'critical', message: 'The paper has no gradable questions.' });
  }

  if (input.expectedTotalMarks != null && Number(input.expectedTotalMarks) !== totalMarks) {
    issues.push({
      code: 'marks_mismatch',
      severity: 'critical',
      message: `Marks total ${totalMarks} does not match the requested ${input.expectedTotalMarks}.`,
    });
  }

  if (input.expectedQuestionCount != null && Number(input.expectedQuestionCount) !== gradable.length) {
    issues.push({
      code: 'question_count_mismatch',
      severity: 'warning',
      message: `Generated ${gradable.length} gradable questions but ${input.expectedQuestionCount} were requested.`,
    });
  }

  if (input.requireStimulus) {
    if (withStimulus === 0) {
      issues.push({
        code: 'no_stimulus',
        severity: 'critical',
        message: 'No question carries a stimulus, yet this paper is meant to be stimulus-driven.',
      });
    } else if (withStimulus < gradable.length * 0.5) {
      issues.push({
        code: 'thin_stimulus',
        severity: 'warning',
        message: `Only ${withStimulus} of ${gradable.length} questions carry their own stimulus.`,
      });
    }
  }

  if ((input.requireDataTable ?? input.requireStimulus) && stats.dataTables === 0) {
    issues.push({
      code: 'no_data_table',
      severity: 'warning',
      message: 'No labelled data table was found.',
    });
  }

  if ((input.requireCaseStudy ?? input.requireStimulus) && stats.caseStudies === 0) {
    issues.push({
      code: 'no_case_study',
      severity: 'warning',
      message: 'No real-world case study was found in the stimulus material.',
    });
  }

  const expectedCriteria = (input.expectedCriteria || [])
    .map((c) => criterionKey(c))
    .filter(Boolean);
  if (expectedCriteria.length) {
    for (const expected of expectedCriteria) {
      if (!criteriaCovered.has(expected)) {
        issues.push({
          code: `criterion_not_covered_${expected}`,
          severity: 'warning',
          message: `Criterion ${expected} is not assessed anywhere in the paper.`,
        });
      }
    }
    if (untagged > 0) {
      issues.push({
        code: 'missing_criterion_tags',
        severity: 'warning',
        message: `${untagged} question(s) are not tagged with a criterion_name.`,
      });
    }
  }

  if (missingAnswerKey > 0) {
    issues.push({
      code: 'missing_answer_key',
      severity: 'warning',
      message: `${missingAnswerKey} question(s) have no answer key or mark scheme.`,
    });
  }

  if (gradable.length && commandTermItems < gradable.length) {
    issues.push({
      code: 'command_term_gap',
      severity: 'warning',
      message: `${gradable.length - commandTermItems} question(s) do not open with an official command term.`,
    });
  }

  if (gradable.length >= 4 && distinctMarkValues === 1) {
    issues.push({
      code: 'uniform_mark_tariff',
      severity: 'warning',
      message: `Every gradable question is worth ${markMax} marks, so short recall and extended response cannot be distinguished.`,
    });
  }

  const targetTotalMarks = Number(input.expectedTotalMarks ?? totalMarks);
  if (targetTotalMarks >= 30 && markMax < 8) {
    issues.push({
      code: 'no_extended_tariff',
      severity: 'warning',
      message: `The highest tariff is ${markMax} marks; a ${targetTotalMarks}-mark paper should include at least one 8+ mark extended item.`,
    });
  }

  if (gradable.length >= 5 && distinctMarkValues > 1 && markMin > 3) {
    issues.push({
      code: 'no_low_tariff',
      severity: 'warning',
      message: `The lowest tariff is ${markMin} marks; add 1–3 mark recall/application items to ladder the paper.`,
    });
  }

  if (tariffCommandMismatches.length) {
    issues.push({
      code: 'tariff_command_mismatch',
      severity: 'warning',
      message: `Question(s) ${tariffCommandMismatches.join(', ')} pair a mark tariff with the wrong cognitive demand (e.g. 8 marks with "State", or 2 marks with "Evaluate").`,
    });
  }

  if (genericItems > 0) {
    issues.push({
      code: 'generic_items',
      severity: 'warning',
      message: `${genericItems} question(s) look like template or placeholder items rather than subject-specific questions.`,
    });
  }

  if (stimulusDependentItems > 0) {
    issues.push({
      code: 'missing_item_stimulus',
      severity: 'critical',
      message: `Question(s) ${stimulusDependentIndexes.join(', ')} refer to a source, figure, table or case study that is not printed with them.`,
    });
  }

  const stems = new Map<string, number>();
  for (const q of gradable) {
    const stem = normalizedStem(String(q.prompt || ''));
    if (!stem) continue;
    stems.set(stem, (stems.get(stem) || 0) + 1);
  }
  const duplicates = Array.from(stems.values()).filter((count) => count > 1).length;
  if (duplicates > 0) {
    issues.push({
      code: 'duplicate_items',
      severity: 'warning',
      message: `${duplicates} near-duplicate question stem(s) detected.`,
    });
  }

  const criticalCount = issues.filter((i) => i.severity === 'critical').length;
  const warningCount = issues.length - criticalCount;
  const score = Math.max(0, Math.min(100, 100 - criticalCount * 25 - warningCount * 6));

  const suggestions: string[] = [];
  if (stats.dataTables === 0) suggestions.push('Add at least one labelled data table and a question that requires reading it.');
  if (stats.caseStudies === 0) suggestions.push('Anchor at least one task in a real-world case study with stakeholders and evidence.');
  if (withStimulus < gradable.length) suggestions.push('Print the full stimulus above each question it belongs to.');
  if (expectedCriteria.length && untagged > 0) suggestions.push('Tag every item with its criterion_name and cover each target criterion.');
  if (commandTermItems < gradable.length) suggestions.push('Open every stem with an official command term matched to its mark tariff.');
  if (distinctMarkValues <= 1 && gradable.length >= 4) suggestions.push('Vary mark tariffs: include quick 1–3 mark checks and at least one 8+ mark extended response.');
  if (targetTotalMarks >= 30 && markMax < 8) suggestions.push('Add an extended-response item worth 8 or more marks with a level-based mark scheme.');
  if (tariffCommandMismatches.length) suggestions.push('Re-pair command terms with tariffs: recall terms for 1–3 marks, analyse/evaluate for 8+ marks.');
  if (genericItems > 0) suggestions.push('Replace template stems and placeholder options with fresh, subject-specific contexts and data.');
  if (stimulusDependentItems > 0) suggestions.push('Print the referenced source, table, figure or case study directly above each dependent question.');
  if (input.expectedTotalMarks != null && totalMarks !== Number(input.expectedTotalMarks)) {
    suggestions.push('Rebalance marks so every question and sub-part sums exactly to the target total.');
  }
  if (missingAnswerKey > 0) suggestions.push('Complete every answer key with point-by-point awarding criteria.');

  return {
    ok: criticalCount === 0,
    score,
    stats,
    issues,
    suggestions,
  };
}
