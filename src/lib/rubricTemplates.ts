export type RubricFramework =
  | 'TEA STAAR'
  | 'TEA TELPAS'
  | 'IB MYP TEA'
  | 'Cross-Curricular';

export type TaskAiLevel = 'ai_off' | 'hints_only' | 'coach' | 'open';

export interface TaskAiLevelDescriptor {
  id: TaskAiLevel;
  label: string;
  shortLabel: string;
  teacherNote: string;
  studentBanner: string;
  badgeTone: 'neutral' | 'sage' | 'amber' | 'cobalt';
}

export const TASK_AI_LEVEL_META: Record<TaskAiLevel, TaskAiLevelDescriptor> = {
  ai_off: {
    id: 'ai_off',
    label: 'AI Off — Independent Check',
    shortLabel: 'AI Off',
    teacherNote: 'Independent retrieval or exam check so unassisted retention stays honest.',
    studentBanner: 'For this task, the assistant is off so you can test what you know on your own.',
    badgeTone: 'neutral',
  },
  hints_only: {
    id: 'hints_only',
    label: 'Hints Only — Guarded Practice',
    shortLabel: 'Hints Only',
    teacherNote: 'Default practice setting: step-by-step nudges without revealing final answers.',
    studentBanner: 'For this task, the assistant gives hints, not answers.',
    badgeTone: 'sage',
  },
  coach: {
    id: 'coach',
    label: 'Coach — Draft & Revision Feedback',
    shortLabel: 'Coach',
    teacherNote: 'Asks clarifying questions and reviews your draft without authoring the submission.',
    studentBanner:
      'For this task, the assistant acts as a coach — asking questions and reviewing your draft without writing it for you.',
    badgeTone: 'amber',
  },
  open: {
    id: 'open',
    label: 'Open — Exploration & Examples',
    shortLabel: 'Open',
    teacherNote: 'Open explanations, analogies, and worked examples for exploration and brainstorming.',
    studentBanner: 'For this task, the assistant can explain concepts and share worked examples openly.',
    badgeTone: 'cobalt',
  },
};

export interface RubricBand {
  level: string;
  points: number;
  title: string;
  descriptor: string;
}

export interface RubricTrait {
  name: string;
  maxPoints: number;
  weightNote?: string;
  bands: RubricBand[];
}

export interface RubricTemplate {
  id: string;
  title: string;
  framework: RubricFramework;
  standardCode: string;
  subject: string;
  gradeBand: string;
  totalPoints: number;
  reportedScaleNote?: string;
  summary: string;
  scoringRule?: string;
  sourceReference: string;
  tags: string[];
  teaCodes?: string[];
  learningObjectives?: string[];
  isCustom?: boolean;
  traits: RubricTrait[];
}

export interface RubricFilterOptions {
  query?: string;
  framework?: string;
  subject?: string;
}

export const RUBRIC_TEMPLATES: RubricTemplate[] = [
  {
    id: 'tea-staar-rla-scr',
    title: 'STAAR RLA Short Constructed Response (SCR)',
    framework: 'TEA STAAR',
    standardCode: 'TEKS RLA · STAAR SCR (0–2)',
    subject: 'English / RLA',
    gradeBand: 'Grades 3–8 & English I/II EOC',
    totalPoints: 2,
    summary:
      'Official TEA 2-point reading-domain rubric evaluating direct accuracy and supporting textual evidence for brief open-ended responses.',
    scoringRule:
      'Conventions (spelling, grammar, and punctuation) are NOT factored into the SCR score unless errors prevent understanding of the response.',
    sourceReference: 'Texas Education Agency (TEA) STAAR Redesign Constructed Response Scoring Guides',
    tags: ['staar', 'scr', 'short constructed response', 'reading', 'text evidence', 'teks', 'rla', 'eoc'],
    traits: [
      {
        name: 'Reading Comprehension & Text Evidence',
        maxPoints: 2,
        bands: [
          {
            level: '2',
            points: 2,
            title: 'Complete',
            descriptor:
              'Provides an accurate answer that directly addresses the prompt AND includes relevant, text-based evidence (direct quote or accurate paraphrase) that explicitly supports the answer.',
          },
          {
            level: '1',
            points: 1,
            title: 'Partial',
            descriptor:
              'Provides an accurate answer with missing, weak, or incomplete text evidence, OR provides valid text evidence paired with a flawed or incomplete central interpretation.',
          },
          {
            level: '0',
            points: 0,
            title: 'Insufficient',
            descriptor:
              'Response is incorrect, irrelevant, illegible, missing, or shows no understandable connection to the selection and prompt.',
          },
        ],
      },
    ],
  },
  {
    id: 'tea-staar-rla-ecr-info',
    title: 'STAAR RLA Extended Constructed Response (ECR) — Informational',
    framework: 'TEA STAAR',
    standardCode: 'TEKS RLA · STAAR ECR Informational (0–5)',
    subject: 'English / RLA',
    gradeBand: 'Grades 3–8 & English I/II EOC',
    totalPoints: 5,
    reportedScaleNote: 'Single reader 0–5 (double-scored combined reported score: 0–10).',
    summary:
      'Hybrid two-trait TEA informational essay rubric assessing thesis clarity, logical organization, text evidence development, and standard English conventions.',
    scoringRule:
      'TEA Zero Rule: If an essay scores 0 on Organization and Development of Ideas, it automatically receives 0 on Conventions regardless of grammatical accuracy.',
    sourceReference: 'TEA STAAR RLA Informational Extended Constructed Response Rubric',
    tags: ['staar', 'ecr', 'extended constructed response', 'essay', 'informational', 'zero rule', 'conventions', 'teks'],
    traits: [
      {
        name: 'Organization and Development of Ideas',
        maxPoints: 3,
        bands: [
          {
            level: '3',
            points: 3,
            title: 'Clear and Effective',
            descriptor:
              'Clear central idea/thesis; purposeful introduction, logical progression, and conclusion; specific, well-chosen text evidence thoroughly explained; skillful expression and precise word choice.',
          },
          {
            level: '2',
            points: 2,
            title: 'Basic',
            descriptor:
              'Central idea is present but may lack sharp focus; organization is evident though uneven or mechanical; text evidence is general, limited, or only partially explained.',
          },
          {
            level: '1',
            points: 1,
            title: 'Limited',
            descriptor:
              'Weak, vague, or confusing central idea; flawed structure impedes flow; minimal or largely irrelevant text evidence with little to no explanation.',
          },
          {
            level: '0',
            points: 0,
            title: 'Ineffective',
            descriptor:
              'Fails to address the prompt, lacks a central idea, contains no valid text evidence, or is incoherent/copied verbatim without original explanation.',
          },
        ],
      },
      {
        name: 'Conventions',
        maxPoints: 2,
        bands: [
          {
            level: '2',
            points: 2,
            title: 'Consistent Command',
            descriptor:
              'Consistent command of grade-level spelling, capitalization, punctuation, grammar, and varied sentence boundaries; minor errors do not distract from meaning.',
          },
          {
            level: '1',
            points: 1,
            title: 'Inconsistent Command',
            descriptor:
              'Limited or uneven command of conventions; noticeable errors in usage, punctuation, or sentence structure occasionally interfere with clarity.',
          },
          {
            level: '0',
            points: 0,
            title: 'Little to No Command',
            descriptor:
              'Severe, pervasive convention errors repeatedly impede meaning — OR automatically scored 0 under the TEA Zero Rule when Organization & Development = 0.',
          },
        ],
      },
    ],
  },
  {
    id: 'tea-staar-rla-ecr-arg',
    title: 'STAAR RLA Extended Constructed Response (ECR) — Argumentative',
    framework: 'TEA STAAR',
    standardCode: 'TEKS RLA · STAAR ECR Argumentative (0–5)',
    subject: 'English / RLA',
    gradeBand: 'Grades 6–8 & English I/II EOC',
    totalPoints: 5,
    reportedScaleNote: 'Single reader 0–5 (double-scored combined reported score: 0–10).',
    summary:
      'TEA argumentative writing rubric measuring defensible claim, synthesis of source evidence, acknowledgement of counterarguments (where applicable), and conventions.',
    scoringRule:
      'TEA Zero Rule: A score of 0 in Organization & Development of Ideas automatically sets Conventions to 0.',
    sourceReference: 'TEA STAAR RLA Argumentative Extended Constructed Response Rubric',
    tags: ['staar', 'ecr', 'argumentative', 'claim', 'counterargument', 'essay', 'zero rule', 'teks', 'eoc'],
    traits: [
      {
        name: 'Organization and Development of Ideas (Argument)',
        maxPoints: 3,
        bands: [
          {
            level: '3',
            points: 3,
            title: 'Clear and Effective',
            descriptor:
              'Clear, defensible claim with sustained focus; strategic progression linking reasons, specific source evidence, and commentary; addresses relevant opposing perspective; strong rhetorical tone.',
          },
          {
            level: '2',
            points: 2,
            title: 'Basic',
            descriptor:
              'Identifiable claim with adequate structure; evidence supports the position generally but commentary is formulaic or leaves logical gaps; partial rhetorical control.',
          },
          {
            level: '1',
            points: 1,
            title: 'Limited',
            descriptor:
              'Unclear or shifting claim; disorganized paragraphs; asserts opinions with minimal or weak textual backing.',
          },
          {
            level: '0',
            points: 0,
            title: 'Ineffective',
            descriptor:
              'No discernible claim addressing the prompt, off-topic summary only, or insufficient length to evaluate argument.',
          },
        ],
      },
      {
        name: 'Conventions',
        maxPoints: 2,
        bands: [
          {
            level: '2',
            points: 2,
            title: 'Consistent Command',
            descriptor:
              'Grade-appropriate mastery of syntax, mechanics, punctuation, and formal academic register with minimal slips.',
          },
          {
            level: '1',
            points: 1,
            title: 'Inconsistent Command',
            descriptor:
              'Frequent mechanical or sentence-boundary errors that reduce fluency or partially obscure argument nuance.',
          },
          {
            level: '0',
            points: 0,
            title: 'Little to No Command',
            descriptor:
              'Pervasive errors severely hinder comprehension, or triggered by the TEA Zero Rule.',
          },
        ],
      },
    ],
  },
  {
    id: 'tea-staar-science-scr',
    title: 'STAAR Science & Biology EOC Short Constructed Response',
    framework: 'TEA STAAR',
    standardCode: 'TEKS Science · STAAR SCR (0–2)',
    subject: 'Sciences',
    gradeBand: 'Grade 5, Grade 8 & Biology EOC',
    totalPoints: 2,
    summary:
      'Standardized TEA prompt-aligned science SCR rubric assessing accurate phenomenon explanation backed by data, model, or scientific mechanism.',
    scoringRule:
      'Grade for scientific accuracy and evidence rather than grammar; accept equivalent SI units and valid scientific phrasing.',
    sourceReference: 'TEA STAAR Science Grade 5, Grade 8 & Biology EOC Scoring Guides',
    tags: ['staar', 'science', 'biology', 'scr', 'teks', 'data', 'evidence', 'phenomenon'],
    traits: [
      {
        name: 'Scientific Explanation & Evidence',
        maxPoints: 2,
        bands: [
          {
            level: '2',
            points: 2,
            title: 'Full Understanding',
            descriptor:
              'Accurately identifies/predicts the scientific outcome AND clearly justifies it using accurate scientific principles, diagram features, or quantitative evidence from the stimulus.',
          },
          {
            level: '1',
            points: 1,
            title: 'Partial Understanding',
            descriptor:
              'Provides a correct scientific claim/identification with incomplete or imprecise reasoning, OR references accurate stimulus data without completing the scientific link.',
          },
          {
            level: '0',
            points: 0,
            title: 'No Credit',
            descriptor:
              'Scientifically inaccurate, contradicts stimulus evidence, restates the prompt without explanation, or left blank.',
          },
        ],
      },
    ],
  },
  {
    id: 'tea-staar-socstudies-scr',
    title: 'STAAR Social Studies & U.S. History EOC Short Response',
    framework: 'TEA STAAR',
    standardCode: 'TEKS Social Studies · STAAR SCR (0–2)',
    subject: 'Individuals & Societies',
    gradeBand: 'Grade 8 & U.S. History EOC',
    totalPoints: 2,
    summary:
      'TEA rubric for primary-source analysis, cause-and-effect reasoning, and historical significance on STAAR Social Studies assessments.',
    sourceReference: 'TEA STAAR Grade 8 Social Studies & U.S. History EOC Scoring Guides',
    tags: ['staar', 'social studies', 'history', 'primary source', 'causality', 'scr', 'teks'],
    traits: [
      {
        name: 'Historical Accuracy & Source Evidence',
        maxPoints: 2,
        bands: [
          {
            level: '2',
            points: 2,
            title: 'Complete',
            descriptor:
              'Accurately explains the historical cause, effect, or significance AND connects it directly to the provided primary/secondary source or accurate historical context.',
          },
          {
            level: '1',
            points: 1,
            title: 'Partial',
            descriptor:
              'Identifies one valid historical factor or source detail, but lacks the second required element or leaves causal linkage incomplete.',
          },
          {
            level: '0',
            points: 0,
            title: 'Insufficient',
            descriptor:
              'Historically inaccurate, anachronistic, off-topic, or fails to address the prompt.',
          },
        ],
      },
    ],
  },
  {
    id: 'tea-teks-math-process',
    title: 'TEKS Mathematical Process Standards & Problem Solving',
    framework: 'TEA STAAR',
    standardCode: 'TEKS §111.x (A–G) · Process Rubric (0–4)',
    subject: 'Mathematics',
    gradeBand: 'Grades 6–12 & Algebra I EOC',
    totalPoints: 4,
    summary:
      'Analytic math rubric aligned with TEKS Mathematical Process Standards (applying math, problem-solving models, tool selection, representations, and justification).',
    sourceReference: 'TEA 19 TAC Chapter 111 — TEKS Mathematical Process Standards (A–G)',
    tags: ['teks', 'math', 'mathematics', 'algebra', 'process standards', 'justification', 'modeling', 'staar'],
    traits: [
      {
        name: 'Strategy, Execution & Justification',
        maxPoints: 4,
        bands: [
          {
            level: '4',
            points: 4,
            title: 'Exemplary Mastery',
            descriptor:
              'Selects an efficient mathematical model/strategy; executes all algebraic or numerical steps accurately with proper units and notation; verifies reasonableness and clearly justifies the conclusion.',
          },
          {
            level: '3',
            points: 3,
            title: 'Proficient',
            descriptor:
              'Sound strategy and accurate representations; minor arithmetic or notation slip may occur, or justification could be slightly more complete, while core reasoning remains clear.',
          },
          {
            level: '2',
            points: 2,
            title: 'Developing',
            descriptor:
              'Partially appropriate setup or representation, but stalls mid-solution or contains a conceptual error affecting the final answer; limited explanation of steps.',
          },
          {
            level: '1',
            points: 1,
            title: 'Emerging',
            descriptor:
              'Minimal progress beyond copying given quantities or writing an unsupported final value with flawed or missing method.',
          },
          {
            level: '0',
            points: 0,
            title: 'No Evidence',
            descriptor:
              'Blank, irrelevant, or illegible response with no mathematical attempt.',
          },
        ],
      },
    ],
  },
  {
    id: 'tea-independent-retrieval-check',
    title: 'TEA Spaced Independent Retrieval & Transfer Check',
    framework: 'TEA STAAR',
    standardCode: 'TEKS · Spaced Retrieval Check (0–3)',
    subject: 'Cross-Subject',
    gradeBand: 'Grades 4–12',
    totalPoints: 3,
    summary:
      'Short unassisted retrieval & transfer rubric designed for AI-Off spacing checks so students and teachers see honest durable retention.',
    scoringRule:
      'Recommended AI Support: AI Off. Present calmly as a normal memory check after a spacing gap rather than a high-pressure trap.',
    sourceReference: 'TEKS Mastery & Spaced Unassisted Retrieval Framework',
    tags: ['retrieval', 'no-ai', 'ai off', 'spaced', 'transfer', 'teks', 'staar', 'mastery'],
    traits: [
      {
        name: 'Unassisted Recall & Transfer',
        maxPoints: 3,
        bands: [
          {
            level: '3',
            points: 3,
            title: 'Independent & Transferable',
            descriptor:
              'Recalls core principles accurately without prompts AND applies the idea cleanly to a fresh variation or unfamiliar example.',
          },
          {
            level: '2',
            points: 2,
            title: 'Accurate Unassisted Recall',
            descriptor:
              'Recalls and applies the standard method accurately on familiar items, with minor phrasing gaps on novel transfer.',
          },
          {
            level: '1',
            points: 1,
            title: 'Partial Retrieval',
            descriptor:
              'Retrieves fragments of the concept or procedure with incomplete links; benefits from a targeted spaced refresher.',
          },
          {
            level: '0',
            points: 0,
            title: 'Needs Fresh Review',
            descriptor:
              'No retrievable evidence yet; use this check as a signal to revisit foundations before moving ahead.',
          },
        ],
      },
    ],
  },
  {
    id: 'tea-telpas-writing',
    title: 'TELPAS Holistic Writing Proficiency Rubric (Grades 4–12)',
    framework: 'TEA TELPAS',
    standardCode: 'ELPS §74.4 · TELPAS Writing (3–12)',
    subject: 'English / RLA',
    gradeBand: 'Grades 4–12 (Emergent Bilingual)',
    totalPoints: 12,
    reportedScaleNote: 'Three traits scored 1–4 each (Beginning = 1, Intermediate = 2, Advanced = 3, Advanced High = 4).',
    summary:
      'Texas English Language Proficiency Assessment System rubric measuring Vocabulary, Usage, and Completeness aligned to ELPS Proficiency Level Descriptors.',
    sourceReference: 'TEA TELPAS Educator Guide & ELPS Proficiency Level Descriptors (PLDs)',
    tags: ['telpas', 'elps', 'emergent bilingual', 'esl', 'writing', 'vocabulary', 'usage', 'completeness', 'pld'],
    traits: [
      {
        name: 'Vocabulary',
        maxPoints: 4,
        bands: [
          { level: '4', points: 4, title: 'Advanced High', descriptor: 'Precise, grade-appropriate academic and content-area vocabulary used naturally with minimal second-language acquisition support.' },
          { level: '3', points: 3, title: 'Advanced', descriptor: 'Adequate grade-appropriate vocabulary to express ideas; occasional imprecise word choice on abstract or unfamiliar topics.' },
          { level: '2', points: 2, title: 'Intermediate', descriptor: 'Relies primarily on high-frequency, routine everyday vocabulary; struggles to convey nuanced academic concepts.' },
          { level: '1', points: 1, title: 'Beginning', descriptor: 'Very limited bank of isolated words, memorized phrases, or copied prompt terms.' },
        ],
      },
      {
        name: 'Usage & Language Structures',
        maxPoints: 4,
        bands: [
          { level: '4', points: 4, title: 'Advanced High', descriptor: 'Varied, complex sentence structures and accurate verb tenses/grammar comparable to grade-level peers; errors rarely impede meaning.' },
          { level: '3', points: 3, title: 'Advanced', descriptor: 'Controls basic and some complex structures; second-language errors appear during extended or nuanced expression without obscuring main ideas.' },
          { level: '2', points: 2, title: 'Intermediate', descriptor: 'Short, simple repetitive sentences mostly in present tense; frequent grammar/mechanics errors require reader interpretation.' },
          { level: '1', points: 1, title: 'Beginning', descriptor: 'Lacks control of basic English syntax; mostly fragments or heavily L1-influenced phrasing.' },
        ],
      },
      {
        name: 'Completeness & Development',
        maxPoints: 4,
        bands: [
          { level: '4', points: 4, title: 'Advanced High', descriptor: 'Fully addresses the task with coherent, elaborated details, clear transitions, and sustained focus.' },
          { level: '3', points: 3, title: 'Advanced', descriptor: 'Addresses the prompt thoroughly enough to communicate intent clearly, with moderate detail and emerging cohesion.' },
          { level: '2', points: 2, title: 'Intermediate', descriptor: 'Partially addresses familiar aspects of the prompt with brief, loosely connected ideas.' },
          { level: '1', points: 1, title: 'Beginning', descriptor: 'Minimal attempt; communicates little information beyond isolated facts or labels.' },
        ],
      },
    ],
  },
  {
    id: 'myp-tea-sciences-abcd',
    title: 'IB MYP TEA Sciences — Criteria A–D (0–8 Bands)',
    framework: 'IB MYP TEA',
    standardCode: 'IB MYP Sciences · Criteria A, B, C, D',
    subject: 'Sciences',
    gradeBand: 'MYP Years 1–5 (Grades 6–10)',
    totalPoints: 32,
    reportedScaleNote: '4 criteria × 8 achievement levels = 32 max criterion points.',
    summary:
      'Complete IB MYP Sciences Term-End Assessment (TEA) rubric across Knowing & Understanding (A), Inquiring & Designing (B), Processing & Evaluating (C), and Reflecting on Impacts (D).',
    sourceReference: 'IB MYP Sciences Subject Guide — Official Achievement Level Bands (0–8)',
    tags: ['ib', 'myp', 'sciences', 'criterion a', 'criterion b', 'criterion c', 'criterion d', 'tea', '0-8'],
    traits: [
      {
        name: 'Criterion A: Knowing and Understanding',
        maxPoints: 8,
        bands: [
          { level: '7–8', points: 8, title: 'Excellent', descriptor: 'Explains scientific knowledge thoroughly; applies concepts accurately to solve problems in unfamiliar contexts; makes scientifically supported judgments.' },
          { level: '5–6', points: 6, title: 'Substantial', descriptor: 'Describes scientific knowledge clearly; applies knowledge to solve familiar and some unfamiliar problems; analyzes information effectively.' },
          { level: '3–4', points: 4, title: 'Satisfactory', descriptor: 'Outlines scientific knowledge; applies concepts to familiar problems and interprets straightforward data.' },
          { level: '1–2', points: 2, title: 'Limited', descriptor: 'States basic scientific facts; recalls terminology with limited success in applying it to problems.' },
          { level: '0', points: 0, title: 'Not Reached', descriptor: 'Does not reach a standard described by any of the descriptors above.' },
        ],
      },
      {
        name: 'Criterion B: Inquiring and Designing',
        maxPoints: 8,
        bands: [
          { level: '7–8', points: 8, title: 'Excellent', descriptor: 'Explains a focused research question; formulates a testable hypothesis with scientific reasoning; designs a logical, complete, and safe method controlling all variables.' },
          { level: '5–6', points: 6, title: 'Substantial', descriptor: 'Describes a clear research question and testable hypothesis; outlines how to manipulate variables and collect sufficient relevant data safely.' },
          { level: '3–4', points: 4, title: 'Satisfactory', descriptor: 'Outlines a problem/question and hypothesis; designs a generally safe procedure with partial variable control.' },
          { level: '1–2', points: 2, title: 'Limited', descriptor: 'States a question or prediction; designs a method with limited detail or missing control variables.' },
          { level: '0', points: 0, title: 'Not Reached', descriptor: 'Does not reach a standard described by any of the descriptors above.' },
        ],
      },
      {
        name: 'Criterion C: Processing and Evaluating',
        maxPoints: 8,
        bands: [
          { level: '7–8', points: 8, title: 'Excellent', descriptor: 'Accurately presents and transforms data; interprets trends using scientific reasoning; rigorously evaluates hypothesis and method validity with realistic improvements.' },
          { level: '5–6', points: 6, title: 'Substantial', descriptor: 'Correctly organizes/transforms data; describes trends accurately; discusses validity of hypothesis and method and suggests relevant improvements.' },
          { level: '3–4', points: 4, title: 'Satisfactory', descriptor: 'Presents collected data in tables/graphs; interprets basic trends; outlines validity and simple improvements.' },
          { level: '1–2', points: 2, title: 'Limited', descriptor: 'Collects/presents raw data with errors; states a simple conclusion with minimal evaluation.' },
          { level: '0', points: 0, title: 'Not Reached', descriptor: 'Does not reach a standard described by any of the descriptors above.' },
        ],
      },
      {
        name: 'Criterion D: Reflecting on the Impacts of Science',
        maxPoints: 8,
        bands: [
          { level: '7–8', points: 8, title: 'Excellent', descriptor: 'Explains ways science is applied to address a problem; discusses and evaluates implications (social, economic, environmental, ethical); consistently applies precise scientific language and documentation.' },
          { level: '5–6', points: 6, title: 'Substantial', descriptor: 'Describes scientific applications and discusses advantages/limitations across real-world factors; generally accurate language and citations.' },
          { level: '3–4', points: 4, title: 'Satisfactory', descriptor: 'Summarizes how science addresses a problem and outlines implications; sometimes uses scientific terminology appropriately.' },
          { level: '1–2', points: 2, title: 'Limited', descriptor: 'States how science is used with minimal reflection on broader implications or sources.' },
          { level: '0', points: 0, title: 'Not Reached', descriptor: 'Does not reach a standard described by any of the descriptors above.' },
        ],
      },
    ],
  },
  {
    id: 'myp-tea-math-abcd',
    title: 'IB MYP TEA Mathematics — Criteria A–D (0–8 Bands)',
    framework: 'IB MYP TEA',
    standardCode: 'IB MYP Mathematics · Criteria A, B, C, D',
    subject: 'Mathematics',
    gradeBand: 'MYP Years 1–5 (Grades 6–10)',
    totalPoints: 32,
    reportedScaleNote: '4 criteria × 8 achievement levels = 32 max criterion points.',
    summary:
      'Complete IB MYP Mathematics Term-End Assessment rubric covering Knowing & Understanding (A), Investigating Patterns (B), Communicating (C), and Applying Math in Real-Life Contexts (D).',
    sourceReference: 'IB MYP Mathematics Subject Guide — Official Achievement Level Bands (0–8)',
    tags: ['ib', 'myp', 'math', 'mathematics', 'patterns', 'communicating', 'real-life', 'tea', '0-8'],
    traits: [
      {
        name: 'Criterion A: Knowing and Understanding',
        maxPoints: 8,
        bands: [
          { level: '7–8', points: 8, title: 'Excellent', descriptor: 'Selects and accurately applies appropriate mathematics to solve challenging problems in both familiar and unfamiliar situations.' },
          { level: '5–6', points: 6, title: 'Substantial', descriptor: 'Selects appropriate strategies and generally solves familiar and more complex problems correctly.' },
          { level: '3–4', points: 4, title: 'Satisfactory', descriptor: 'Solves straightforward familiar problems with occasional slips.' },
          { level: '1–2', points: 2, title: 'Limited', descriptor: 'Applies basic procedures to simple familiar problems with limited accuracy.' },
          { level: '0', points: 0, title: 'Not Reached', descriptor: 'Does not reach a standard described by any of the descriptors above.' },
        ],
      },
      {
        name: 'Criterion B: Investigating Patterns',
        maxPoints: 8,
        bands: [
          { level: '7–8', points: 8, title: 'Excellent', descriptor: 'Selects investigation techniques to discover complex patterns; formulates general rules consistent with findings; proves/verifies and justifies general rules rigorously.' },
          { level: '5–6', points: 6, title: 'Substantial', descriptor: 'Discovers patterns and describes them as general rules; verifies rules on additional cases with partial justification.' },
          { level: '3–4', points: 4, title: 'Satisfactory', descriptor: 'Applies simple investigation techniques to suggest relationships or predictions.' },
          { level: '1–2', points: 2, title: 'Limited', descriptor: 'Makes basic predictions or identifies surface-level sequences with guidance.' },
          { level: '0', points: 0, title: 'Not Reached', descriptor: 'Does not reach a standard described by any of the descriptors above.' },
        ],
      },
      {
        name: 'Criterion C: Communicating',
        maxPoints: 8,
        bands: [
          { level: '7–8', points: 8, title: 'Excellent', descriptor: 'Consistently uses precise mathematical language, symbols, notation, and coherent representations; lines of reasoning are complete, concise, and logical.' },
          { level: '5–6', points: 6, title: 'Substantial', descriptor: 'Usually uses accurate notation and clear representations; moves effectively between algebraic, graphical, and verbal forms.' },
          { level: '3–4', points: 4, title: 'Satisfactory', descriptor: 'Uses some appropriate mathematical terminology and organizes steps so reasoning is mostly traceable.' },
          { level: '1–2', points: 2, title: 'Limited', descriptor: 'Limited notation or disorganized steps make reasoning difficult to follow.' },
          { level: '0', points: 0, title: 'Not Reached', descriptor: 'Does not reach a standard described by any of the descriptors above.' },
        ],
      },
      {
        name: 'Criterion D: Applying Mathematics in Real-Life Contexts',
        maxPoints: 8,
        bands: [
          { level: '7–8', points: 8, title: 'Excellent', descriptor: 'Identifies all relevant elements of an authentic context; selects and applies valid models accurately; thoroughly justifies degree of accuracy and whether the solution makes sense in context.' },
          { level: '5–6', points: 6, title: 'Substantial', descriptor: 'Identifies relevant elements and reaches a valid solution; justifies degree of accuracy and discusses contextual reasonableness.' },
          { level: '3–4', points: 4, title: 'Satisfactory', descriptor: 'Applies a basic mathematical strategy to a real-life problem and discusses reasonableness briefly.' },
          { level: '1–2', points: 2, title: 'Limited', descriptor: 'Identifies a few elements of the context with limited progress toward a realistic solution.' },
          { level: '0', points: 0, title: 'Not Reached', descriptor: 'Does not reach a standard described by any of the descriptors above.' },
        ],
      },
    ],
  },
  {
    id: 'myp-tea-langlit-abcd',
    title: 'IB MYP TEA Language & Literature — Criteria A–D (0–8)',
    framework: 'IB MYP TEA',
    standardCode: 'IB MYP Lang & Lit · Criteria A, B, C, D',
    subject: 'English / RLA',
    gradeBand: 'MYP Years 1–5 (Grades 6–10)',
    totalPoints: 32,
    reportedScaleNote: '4 criteria × 8 achievement levels = 32 max criterion points.',
    summary:
      'IB MYP Language & Literature Term-End Assessment rubric evaluating Analyzing (A), Organizing (B), Producing Text (C), and Using Language (D).',
    sourceReference: 'IB MYP Language and Literature Guide — Achievement Level Bands (0–8)',
    tags: ['ib', 'myp', 'language', 'literature', 'analyzing', 'organizing', 'tea', 'english', '0-8'],
    traits: [
      {
        name: 'Criterion A: Analyzing',
        maxPoints: 8,
        bands: [
          { level: '7–8', points: 8, title: 'Excellent', descriptor: 'Perceptively analyzes content, context, language, structure, technique, and style; evaluates creator choices and compares texts with precise textual justification.' },
          { level: '5–6', points: 6, title: 'Substantial', descriptor: 'Competently analyzes stylistic features and relationships between texts; supports interpretations with relevant quotations.' },
          { level: '3–4', points: 4, title: 'Satisfactory', descriptor: 'Provides adequate commentary on text features and meaning with some supporting examples.' },
          { level: '1–2', points: 2, title: 'Limited', descriptor: 'Minimal analysis; relies mostly on plot summary with isolated references.' },
          { level: '0', points: 0, title: 'Not Reached', descriptor: 'Does not reach a standard described by any of the descriptors above.' },
        ],
      },
      {
        name: 'Criterion B: Organizing',
        maxPoints: 8,
        bands: [
          { level: '7–8', points: 8, title: 'Excellent', descriptor: 'Sophisticated organizational structure perfectly suited to context and intention; cohesive transitions and accurate referencing throughout.' },
          { level: '5–6', points: 6, title: 'Substantial', descriptor: 'Competent, logical organization building ideas smoothly with consistent formatting.' },
          { level: '3–4', points: 4, title: 'Satisfactory', descriptor: 'Adequate structure with generally logical progression and some referencing.' },
          { level: '1–2', points: 2, title: 'Limited', descriptor: 'Minimal organization; ideas appear disconnected or lack paragraph structure.' },
          { level: '0', points: 0, title: 'Not Reached', descriptor: 'Does not reach a standard described by any of the descriptors above.' },
        ],
      },
      {
        name: 'Criterion C: Producing Text',
        maxPoints: 8,
        bands: [
          { level: '7–8', points: 8, title: 'Excellent', descriptor: 'Demonstrates high imaginative engagement, distinctive personal voice, and nuanced stylistic choices tailored to audience impact.' },
          { level: '5–6', points: 6, title: 'Substantial', descriptor: 'Thoughtful stylistic awareness and relevant supporting detail engaging the reader effectively.' },
          { level: '3–4', points: 4, title: 'Satisfactory', descriptor: 'Demonstrates adequate engagement with ideas and straightforward stylistic choices.' },
          { level: '1–2', points: 2, title: 'Limited', descriptor: 'Limited development of ideas and minimal awareness of audience or style.' },
          { level: '0', points: 0, title: 'Not Reached', descriptor: 'Does not reach a standard described by any of the descriptors above.' },
        ],
      },
      {
        name: 'Criterion D: Using Language',
        maxPoints: 8,
        bands: [
          { level: '7–8', points: 8, title: 'Excellent', descriptor: 'Varied, effective vocabulary and sentence structures; consistently appropriate register; high accuracy in grammar, syntax, and spelling.' },
          { level: '5–6', points: 6, title: 'Substantial', descriptor: 'Appropriate vocabulary and register; competent grammar and spelling with minor errors that do not impede communication.' },
          { level: '3–4', points: 4, title: 'Satisfactory', descriptor: 'Adequate vocabulary; some grammar/spelling errors occasionally affect clarity.' },
          { level: '1–2', points: 2, title: 'Limited', descriptor: 'Limited vocabulary and frequent language errors interfere with communication.' },
          { level: '0', points: 0, title: 'Not Reached', descriptor: 'Does not reach a standard described by any of the descriptors above.' },
        ],
      },
    ],
  },
  {
    id: 'myp-tea-ins-abcd',
    title: 'IB MYP TEA Individuals & Societies — Criteria A–D (0–8)',
    framework: 'IB MYP TEA',
    standardCode: 'IB MYP I&S · Criteria A, B, C, D',
    subject: 'Individuals & Societies',
    gradeBand: 'MYP Years 1–5 (Grades 6–10)',
    totalPoints: 32,
    reportedScaleNote: '4 criteria × 8 achievement levels = 32 max criterion points.',
    summary:
      'IB MYP Humanities Term-End Assessment rubric across Knowing & Understanding (A), Investigating (B), Communicating (C), and Thinking Critically (D).',
    sourceReference: 'IB MYP Individuals and Societies Guide — Achievement Level Bands (0–8)',
    tags: ['ib', 'myp', 'humanities', 'history', 'geography', 'economics', 'thinking critically', 'tea', '0-8'],
    traits: [
      {
        name: 'Criterion A: Knowing and Understanding',
        maxPoints: 8,
        bands: [
          { level: '7–8', points: 8, title: 'Excellent', descriptor: 'Consistently uses a wide range of accurate subject terminology; demonstrates detailed knowledge and conceptual understanding through thorough explanations and examples.' },
          { level: '5–6', points: 6, title: 'Substantial', descriptor: 'Uses accurate terminology and clear descriptions/examples to show substantial understanding.' },
          { level: '3–4', points: 4, title: 'Satisfactory', descriptor: 'Uses basic terminology and shows adequate knowledge with straightforward examples.' },
          { level: '1–2', points: 2, title: 'Limited', descriptor: 'Limited terminology and basic factual recall with minimal explanation.' },
          { level: '0', points: 0, title: 'Not Reached', descriptor: 'Does not reach a standard described by any of the descriptors above.' },
        ],
      },
      {
        name: 'Criterion B: Investigating',
        maxPoints: 8,
        bands: [
          { level: '7–8', points: 8, title: 'Excellent', descriptor: 'Formulates a clear, focused research question and justifies its relevance; designs and follows a complete, detailed action plan evaluating the research process.' },
          { level: '5–6', points: 6, title: 'Substantial', descriptor: 'Formulates a clear research question and follows a structured action plan using relevant methods and sources.' },
          { level: '3–4', points: 4, title: 'Satisfactory', descriptor: 'Outlines a research question and follows a basic action plan with simple information collection.' },
          { level: '1–2', points: 2, title: 'Limited', descriptor: 'States a general question or topic with minimal planning or reflection.' },
          { level: '0', points: 0, title: 'Not Reached', descriptor: 'Does not reach a standard described by any of the descriptors above.' },
        ],
      },
      {
        name: 'Criterion C: Communicating',
        maxPoints: 8,
        bands: [
          { level: '7–8', points: 8, title: 'Excellent', descriptor: 'Communicates information and ideas effectively in a style completely appropriate to audience and purpose; structures work coherently and documents sources consistently.' },
          { level: '5–6', points: 6, title: 'Substantial', descriptor: 'Communicates clearly in an appropriate format with structured paragraphs and accurate source documentation.' },
          { level: '3–4', points: 4, title: 'Satisfactory', descriptor: 'Communicates basic ideas clearly with simple organization and partial source referencing.' },
          { level: '1–2', points: 2, title: 'Limited', descriptor: 'Communicates ideas in a limited or fragmented way with little attention to format or citation.' },
          { level: '0', points: 0, title: 'Not Reached', descriptor: 'Does not reach a standard described by any of the descriptors above.' },
        ],
      },
      {
        name: 'Criterion D: Thinking Critically',
        maxPoints: 8,
        bands: [
          { level: '7–8', points: 8, title: 'Excellent', descriptor: 'Completes detailed, nuanced discussion of concepts and sources; synthesizes evidence into balanced, well-justified arguments evaluating multiple perspectives.' },
          { level: '5–6', points: 6, title: 'Substantial', descriptor: 'Discusses concepts and interprets diverse perspectives effectively; synthesizes evidence to support clear arguments.' },
          { level: '3–4', points: 4, title: 'Satisfactory', descriptor: 'Analyzes straightforward sources and recognizes different viewpoints with simple arguments.' },
          { level: '1–2', points: 2, title: 'Limited', descriptor: 'Basic identification of source origin/content with minimal analysis of perspectives.' },
          { level: '0', points: 0, title: 'Not Reached', descriptor: 'Does not reach a standard described by any of the descriptors above.' },
        ],
      },
    ],
  },
  {
    id: 'cer-lab-inquiry-rubric',
    title: 'Claim–Evidence–Reasoning (CER) Scientific Explanation',
    framework: 'Cross-Curricular',
    standardCode: 'TEKS Process · NGSS / MYP Crit C (0–6)',
    subject: 'Sciences',
    gradeBand: 'Grades 5–12',
    totalPoints: 6,
    summary:
      'Versatile 6-point analytic rubric separating Claim (0–2), Quantitative/Qualitative Evidence (0–2), and Scientific Reasoning (0–2) for lab reports and data questions.',
    sourceReference: 'Aligned to TEKS Scientific Inquiry Standards & IB MYP Criterion C',
    tags: ['cer', 'claim', 'evidence', 'reasoning', 'lab', 'science', 'inquiry', 'data'],
    traits: [
      {
        name: 'Claim',
        maxPoints: 2,
        bands: [
          { level: '2', points: 2, title: 'Accurate & Complete', descriptor: 'Makes a precise, direct, and scientifically accurate statement answering the research question.' },
          { level: '1', points: 1, title: 'Partial', descriptor: 'Partially accurate or overly vague claim that only addresses part of the question.' },
          { level: '0', points: 0, title: 'Missing / Incorrect', descriptor: 'Inaccurate claim or no claim stated.' },
        ],
      },
      {
        name: 'Evidence',
        maxPoints: 2,
        bands: [
          { level: '2', points: 2, title: 'Sufficient & Specific', descriptor: 'Cites accurate, sufficient quantitative data (with units) or specific observations from the table/diagram/experiment.' },
          { level: '1', points: 1, title: 'Partial / General', descriptor: 'Provides limited, qualitative-only, or unit-missing evidence; includes some irrelevant data.' },
          { level: '0', points: 0, title: 'Missing / Invalid', descriptor: 'No evidence provided or data contradicts the source.' },
        ],
      },
      {
        name: 'Reasoning',
        maxPoints: 2,
        bands: [
          { level: '2', points: 2, title: 'Explicit Scientific Link', descriptor: 'Clearly explains WHY the evidence supports the claim using underlying scientific laws, models, or mechanisms.' },
          { level: '1', points: 1, title: 'Implicit / Incomplete', descriptor: 'Restates evidence or names a concept without fully articulating the causal link.' },
          { level: '0', points: 0, title: 'Missing / Flawed', descriptor: 'No scientific reasoning or flawed logic.' },
        ],
      },
    ],
  },
];

export function getRubricFrameworks(): RubricFramework[] {
  return ['TEA STAAR', 'TEA TELPAS', 'IB MYP TEA', 'Cross-Curricular'];
}

export function getRubricSubjects(): string[] {
  return Array.from(new Set(RUBRIC_TEMPLATES.map((t) => t.subject))).sort();
}

export function filterRubricTemplates(
  templates: RubricTemplate[],
  options: RubricFilterOptions = {},
): RubricTemplate[] {
  const q = String(options.query || '').trim().toLowerCase();
  const fw = String(options.framework || 'all').trim();
  const subj = String(options.subject || 'all').trim();

  return templates.filter((tpl) => {
    if (fw && fw !== 'all' && tpl.framework !== fw) return false;
    if (subj && subj !== 'all' && tpl.subject !== subj) return false;
    if (!q) return true;

    const haystack = [
      tpl.title,
      tpl.framework,
      tpl.standardCode,
      tpl.subject,
      tpl.gradeBand,
      tpl.summary,
      tpl.scoringRule || '',
      ...tpl.tags,
      ...(tpl.teaCodes || []),
      ...(tpl.learningObjectives || []),
      ...tpl.traits.flatMap((tr) => [
        tr.name,
        ...tr.bands.flatMap((b) => [b.level, b.title, b.descriptor]),
      ]),
    ]
      .join(' ')
      .toLowerCase();

    return q.split(/\s+/).every((token) => haystack.includes(token));
  });
}

function escapePipeCell(text: string): string {
  return String(text || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

export function formatRubricAsMarkdownTable(template: RubricTemplate): string {
  const lines: string[] = [];
  lines.push(`**${template.title}** (${template.standardCode} · Max ${template.totalPoints} pts)`);
  if (template.teaCodes && template.teaCodes.length > 0) {
    lines.push(`*TEA Standard Codes:* ${template.teaCodes.join(' · ')}`);
  }
  if (template.scoringRule) {
    lines.push(`*Scoring Note:* ${template.scoringRule}`);
  }
  lines.push('');
  lines.push('| Trait / Criterion | Band | Level | Descriptor |');
  lines.push('| :--- | :---: | :--- | :--- |');
  for (const trait of template.traits) {
    for (const band of trait.bands) {
      lines.push(
        `| ${escapePipeCell(trait.name)} | ${escapePipeCell(band.level)} | ${escapePipeCell(band.title)} | ${escapePipeCell(band.descriptor)} |`,
      );
    }
  }
  return lines.join('\n');
}

export function formatRubricForAnswerKey(template: RubricTemplate): string {
  const lines: string[] = [
    `[RUBRIC: ${template.title} | ${template.standardCode} | Total: ${template.totalPoints} pts]`,
  ];
  if (template.teaCodes && template.teaCodes.length > 0) {
    lines.push(`TEA Codes: ${template.teaCodes.join(', ')}`);
  }
  if (template.scoringRule) {
    lines.push(`Rule: ${template.scoringRule}`);
  }
  for (const trait of template.traits) {
    lines.push(`\n${trait.name} (0–${trait.maxPoints} pts):`);
    for (const band of trait.bands) {
      lines.push(`- ${band.level} pt(s) — ${band.title}: ${band.descriptor}`);
    }
  }
  return lines.join('\n');
}

export const CUSTOM_RUBRICS_STORAGE_KEY = 'papertrail:custom-rubrics:v1';
export const RUBRIC_TAGS_STORAGE_KEY = 'papertrail:rubric-tea-tags:v1';

export interface RubricTagOverride {
  teaCodes: string[];
  learningObjectives: string[];
  tags: string[];
}

export function loadCustomRubricTemplates(): RubricTemplate[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_RUBRICS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RubricTemplate =>
        Boolean(item && typeof item === 'object' && typeof item.id === 'string' && typeof item.title === 'string' && Array.isArray(item.traits)),
    );
  } catch {
    return [];
  }
}

export function saveCustomRubricTemplates(templates: RubricTemplate[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CUSTOM_RUBRICS_STORAGE_KEY, JSON.stringify(templates));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadRubricTagOverrides(): Record<string, RubricTagOverride> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(RUBRIC_TAGS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, RubricTagOverride>;
  } catch {
    return {};
  }
}

export function saveRubricTagOverrides(overrides: Record<string, RubricTagOverride>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RUBRIC_TAGS_STORAGE_KEY, JSON.stringify(overrides));
  } catch {
    // Ignore storage quota errors
  }
}

export function mergeRubricTemplatesWithCustom(
  builtIn: RubricTemplate[],
  custom: RubricTemplate[],
  overrides: Record<string, RubricTagOverride>,
): RubricTemplate[] {
  const combined = [...custom.map((t) => ({ ...t, isCustom: true })), ...builtIn];
  return combined.map((tpl) => {
    const ov = overrides[tpl.id];
    if (!ov) return tpl;
    const teaCodes = Array.from(new Set([...(tpl.teaCodes || []), ...(ov.teaCodes || [])])).filter(Boolean);
    const learningObjectives = Array.from(
      new Set([...(tpl.learningObjectives || []), ...(ov.learningObjectives || [])]),
    ).filter(Boolean);
    const tags = Array.from(new Set([...(tpl.tags || []), ...(ov.tags || [])])).filter(Boolean);
    return {
      ...tpl,
      teaCodes,
      learningObjectives,
      tags,
    };
  });
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function parseUploadedRubricText(filename: string, rawText: string): RubricTemplate {
  const cleanName = String(filename || 'Uploaded Rubric')
    .replace(/\.[^.]+$/, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  const id = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const trimmed = String(rawText || '').trim();

  if (filename.toLowerCase().endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      const src = Array.isArray(parsed) ? parsed[0] : parsed;
      if (src && typeof src === 'object' && Array.isArray(src.traits) && src.traits.length > 0) {
        const traits: RubricTrait[] = src.traits.map((tr: any, idx: number) => {
          const bands: RubricBand[] = Array.isArray(tr.bands)
            ? tr.bands.map((b: any, bIdx: number) => ({
                level: String(b.level ?? b.points ?? bIdx),
                points: Number.isFinite(Number(b.points)) ? Number(b.points) : 0,
                title: String(b.title || `Band ${b.level ?? bIdx}`),
                descriptor: String(b.descriptor || '').trim(),
              }))
            : [];
          const maxPoints = Number.isFinite(Number(tr.maxPoints))
            ? Number(tr.maxPoints)
            : bands.reduce((acc, b) => Math.max(acc, b.points), 0);
          return {
            name: String(tr.name || `Criterion ${idx + 1}`),
            maxPoints,
            bands,
          };
        });
        const totalPoints = Number.isFinite(Number(src.totalPoints))
          ? Number(src.totalPoints)
          : traits.reduce((sum, t) => sum + t.maxPoints, 0);
        return {
          id,
          title: String(src.title || cleanName || 'Imported Rubric'),
          framework: getRubricFrameworks().includes(src.framework) ? src.framework : 'Cross-Curricular',
          standardCode: String(src.standardCode || 'Custom Imported Rubric'),
          subject: String(src.subject || 'General'),
          gradeBand: String(src.gradeBand || 'Grades 6–12'),
          totalPoints: totalPoints || 4,
          summary: String(src.summary || `Imported from ${filename}.`),
          scoringRule: src.scoringRule ? String(src.scoringRule) : undefined,
          sourceReference: String(src.sourceReference || `Uploaded file: ${filename}`),
          tags: Array.isArray(src.tags) ? src.tags.map(String) : ['custom', 'imported'],
          teaCodes: Array.isArray(src.teaCodes) ? src.teaCodes.map(String) : [],
          learningObjectives: Array.isArray(src.learningObjectives) ? src.learningObjectives.map(String) : [],
          isCustom: true,
          traits,
        };
      }
    } catch {
      // Fall through to text parser
    }
  }

  if (filename.toLowerCase().endsWith('.csv')) {
    const lines = trimmed
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length >= 2) {
      const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
      const traitIdx = headers.findIndex((h) => h.includes('trait') || h.includes('criterion'));
      const levelIdx = headers.findIndex((h) => h.includes('band') || h.includes('score') || h === 'level');
      const ptsIdx = headers.findIndex((h) => h.includes('numeric') || h.includes('point'));
      const titleIdx = headers.findIndex((h) => h.includes('performance') || h.includes('level title'));
      const descIdx = headers.findIndex((h) => h.includes('descriptor') || h.includes('description'));
      const rubricTitleIdx = headers.findIndex((h) => h.includes('rubric title'));
      const subjIdx = headers.findIndex((h) => h === 'subject');
      const stdIdx = headers.findIndex((h) => h.includes('standard'));

      const traitMap = new Map<string, RubricBand[]>();
      let detectedTitle = '';
      let detectedSubject = '';
      let detectedStandard = '';

      for (let r = 1; r < lines.length; r += 1) {
        const cols = parseCsvLine(lines[r]);
        if (!detectedTitle && rubricTitleIdx >= 0 && cols[rubricTitleIdx]) detectedTitle = cols[rubricTitleIdx];
        if (!detectedSubject && subjIdx >= 0 && cols[subjIdx]) detectedSubject = cols[subjIdx];
        if (!detectedStandard && stdIdx >= 0 && cols[stdIdx]) detectedStandard = cols[stdIdx];

        const tName = (traitIdx >= 0 ? cols[traitIdx] : cols[0]) || 'Criterion 1';
        const level = (levelIdx >= 0 ? cols[levelIdx] : cols[1]) || String(r);
        const ptsRaw = ptsIdx >= 0 ? Number(cols[ptsIdx]) : Number(level.split(/[–-]/).pop());
        const points = Number.isFinite(ptsRaw) ? ptsRaw : Math.max(0, 4 - (r - 1));
        const bTitle = (titleIdx >= 0 ? cols[titleIdx] : cols[2]) || `Level ${level}`;
        const desc = (descIdx >= 0 ? cols[descIdx] : cols[3] || cols[cols.length - 1]) || '';
        if (!desc && !bTitle) continue;
        const list = traitMap.get(tName) || [];
        list.push({ level, points, title: bTitle, descriptor: desc });
        traitMap.set(tName, list);
      }

      if (traitMap.size > 0) {
        const traits: RubricTrait[] = Array.from(traitMap.entries()).map(([name, bands]) => ({
          name,
          maxPoints: bands.reduce((m, b) => Math.max(m, b.points), 0),
          bands,
        }));
        const totalPoints = traits.reduce((s, t) => s + t.maxPoints, 0);
        return {
          id,
          title: detectedTitle || cleanName || 'Imported CSV Rubric',
          framework: 'Cross-Curricular',
          standardCode: detectedStandard || 'Custom CSV Rubric',
          subject: detectedSubject || 'General',
          gradeBand: 'Grades 6–12',
          totalPoints: totalPoints || 4,
          summary: `Imported from ${filename} (${traits.length} ${traits.length === 1 ? 'trait' : 'traits'}).`,
          sourceReference: `Uploaded file: ${filename}`,
          tags: ['custom', 'csv', 'imported'],
          teaCodes: [],
          learningObjectives: [],
          isCustom: true,
          traits,
        };
      }
    }
  }

  // Fallback plain-text / markdown rubric parser
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const bands: RubricBand[] = [];
  for (const line of lines) {
    const match = line.match(/^(?:[-*•]\s*)?(\d+(?:\s*[–-]\s*\d+)?)\s*(?:pts?|points?)?\s*[:—–-]\s*(.+)$/i);
    if (match) {
      const level = match[1].replace(/\s+/g, '');
      const rest = match[2].trim();
      const parts = rest.split(/[:—–-]\s+/);
      const bTitle = parts.length > 1 ? parts[0].trim() : `Level ${level}`;
      const descriptor = parts.length > 1 ? parts.slice(1).join(' — ').trim() : rest;
      const numeric = Number(level.split(/[–-]/).pop());
      bands.push({
        level,
        points: Number.isFinite(numeric) ? numeric : bands.length,
        title: bTitle,
        descriptor,
      });
    }
  }

  const finalBands: RubricBand[] =
    bands.length > 0
      ? bands
      : [
          {
            level: '4',
            points: 4,
            title: 'Exemplary',
            descriptor: trimmed.slice(0, 320) || 'Demonstrates complete mastery of the learning objective.',
          },
          { level: '2', points: 2, title: 'Developing', descriptor: 'Demonstrates partial understanding with supporting evidence.' },
          { level: '0', points: 0, title: 'Insufficient', descriptor: 'Does not yet meet the standard.' },
        ];

  const maxPoints = finalBands.reduce((m, b) => Math.max(m, b.points), 0) || 4;
  return {
    id,
    title: cleanName || 'Custom Rubric',
    framework: 'Cross-Curricular',
    standardCode: 'Custom Rubric',
    subject: 'General',
    gradeBand: 'Grades 6–12',
    totalPoints: maxPoints,
    summary: lines[0] && lines[0].length <= 220 ? lines[0] : `Imported from ${filename}.`,
    sourceReference: `Uploaded file: ${filename}`,
    tags: ['custom', 'imported'],
    teaCodes: [],
    learningObjectives: [],
    isCustom: true,
    traits: [
      {
        name: 'Primary Assessment Criterion',
        maxPoints,
        bands: finalBands,
      },
    ],
  };
}

export function getTaskAiLevelMeta(level?: string | null): TaskAiLevelDescriptor {
  if (level && level in TASK_AI_LEVEL_META) {
    return TASK_AI_LEVEL_META[level as TaskAiLevel];
  }
  return TASK_AI_LEVEL_META.hints_only;
}

export function getRecommendedAiLevelForTemplate(template: RubricTemplate): TaskAiLevel {
  const tags = (template.tags || []).map((t) => t.toLowerCase());
  if (
    template.id === 'tea-independent-retrieval-check' ||
    tags.includes('retrieval') ||
    tags.includes('no-ai') ||
    tags.includes('ai off')
  ) {
    return 'ai_off';
  }
  if (
    template.id.includes('ecr') ||
    template.id.includes('telpas') ||
    template.id.includes('cer') ||
    template.framework === 'IB MYP TEA'
  ) {
    return 'coach';
  }
  return 'hints_only';
}

export function templateToCriteriaTargets(template: RubricTemplate): Array<{
  slotId: string;
  name: string;
  maxMarks: number;
  focus: string;
}> {
  return template.traits.map((trait, idx) => {
    const sorted = [...trait.bands].sort((a, b) => Number(b.points || 0) - Number(a.points || 0));
    const topBand = sorted[0];
    const parts = [
      `${template.standardCode}`,
      topBand ? `${topBand.title} (${topBand.level}): ${topBand.descriptor}` : '',
      idx === 0 && template.scoringRule ? template.scoringRule : '',
    ].filter(Boolean);
    return {
      slotId: `tea-${template.id}-${idx + 1}`,
      name: trait.name,
      maxMarks: Number(trait.maxPoints || 0),
      focus: parts.join(' — '),
    };
  });
}

export function isBuilderQuestionComplete(question: any): boolean {
  if (!question || typeof question !== 'object') return false;
  const promptOk = String(question.prompt || '').trim().length > 0;
  if (!promptOk) return false;
  const qType = String(question.question_type || 'long');
  if (qType === 'section' || qType === 'content') {
    return true;
  }
  const answerKeyOk = String(question.answer_key || '').trim().length > 0;
  if (answerKeyOk) return true;
  if (qType === 'multiple_choice' || qType === 'multiple_select') {
    return Array.isArray(question.options) && question.options.filter((o: any) => String(o || '').trim()).length >= 2;
  }
  return false;
}

export const TASK_GUARDRAILS_STORAGE_KEY = 'papertrail:task-guardrails:v1';

export interface AssessmentGuardrailMeta {
  aiSupportLevel: TaskAiLevel;
  rubricTemplateId?: string;
  rubricTitle?: string;
  rubricStandardCode?: string;
  updatedAt: string;
}

export function saveAssessmentGuardrailMeta(keys: Array<string | undefined | null>, meta: AssessmentGuardrailMeta): void {
  if (typeof window === 'undefined') return;
  const validKeys = keys.map((k) => String(k || '').trim()).filter(Boolean);
  if (!validKeys.length) return;
  try {
    const raw = window.localStorage.getItem(TASK_GUARDRAILS_STORAGE_KEY);
    const map = raw && raw.startsWith('{') ? (JSON.parse(raw) as Record<string, AssessmentGuardrailMeta>) : {};
    for (const k of validKeys) {
      map[k] = meta;
    }
    window.localStorage.setItem(TASK_GUARDRAILS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadAssessmentGuardrailMeta(keys: Array<string | undefined | null>): AssessmentGuardrailMeta | null {
  if (typeof window === 'undefined') return null;
  const validKeys = keys.map((k) => String(k || '').trim()).filter(Boolean);
  if (!validKeys.length) return null;
  try {
    const raw = window.localStorage.getItem(TASK_GUARDRAILS_STORAGE_KEY);
    if (!raw || !raw.startsWith('{')) return null;
    const map = JSON.parse(raw) as Record<string, AssessmentGuardrailMeta>;
    for (const k of validKeys) {
      if (map[k] && typeof map[k] === 'object') return map[k];
    }
    return null;
  } catch {
    return null;
  }
}


