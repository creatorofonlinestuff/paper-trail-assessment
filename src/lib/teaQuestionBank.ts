/**
 * TEA Learning Standards Catalog & Curated Question Bank Store
 *
 * Bridges TEA (TEKS) curriculum standards with the deterministic Adaptive Engine:
 * - Each TEA standard maps cleanly to an AdaptiveSkill with prerequisites & BKT defaults.
 * - Each Question Bank item stores TEA standard IDs, tier, logit delta, baseline time,
 *   distractor misconception tags, 3-level hints (nudge / partial / worked), and
 *   human review gate status ("draft" | "approved" | "retired").
 * - Includes strict validation before items can move to "approved" and export helpers
 *   for Paper Builder.
 */

import type {
  AdaptiveItem,
  AdaptiveSkill,
  BktParams,
  ItemReviewStatus,
  ItemTier,
} from './adaptiveEngine.ts';

export interface TeaStandard extends AdaptiveSkill {
  code: string;
  domain: 'Mathematics' | 'Science' | 'ELAR' | 'Social Studies' | string;
  reportingCategory: string;
  gradeBand: string;
  readinessType: 'Readiness' | 'Supporting' | 'Process';
  description: string;
}

export interface TeaDistractorTag {
  text: string;
  misconceptionId: string;
}

export interface TeaQuestionItem extends AdaptiveItem {
  stem: string;
  questionType: 'multiple_choice' | 'short' | 'long' | 'numeric';
  options: string[];
  answerSpec: string;
  marks: number;
  subject: string;
  gradeBand: string;
  teaTags: string[];
  distractors: TeaDistractorTag[];
  hints: [string, string, string]; // [nudge, partial, worked]
  source?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TeaQuestionValidation {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface TeaBankFilter {
  search?: string;
  domain?: string;
  standardId?: string;
  tier?: ItemTier | 'all';
  status?: ItemReviewStatus | 'all';
  tag?: string;
}

export const TEA_STANDARDS_STORAGE_KEY = 'papertrail:tea-standards:v1';
export const TEA_BANK_STORAGE_KEY = 'papertrail:tea-question-bank:v1';

export const DEFAULT_TEA_STANDARDS: TeaStandard[] = [
  {
    id: 'tea-math-7-4a',
    code: 'TEKS 7.4A',
    name: 'Constant rates of change',
    domain: 'Mathematics',
    reportingCategory: 'Proportionality & Linear Foundations',
    gradeBand: 'Grade 7',
    readinessType: 'Readiness',
    description: 'Represent constant rates of change in mathematical and real-world problems given pictorial, tabular, verbal, numeric, graphical, and algebraic representations.',
    prerequisites: [],
    bkt: { pL0: 0.3, pT: 0.18, pG: 0.25, pS: 0.1 },
  },
  {
    id: 'tea-math-8-4b',
    code: 'TEKS 8.4B',
    name: 'Unit rate as slope of a line',
    domain: 'Mathematics',
    reportingCategory: 'Computations & Algebraic Relationships',
    gradeBand: 'Grade 8',
    readinessType: 'Readiness',
    description: 'Graph proportional relationships, interpreting the unit rate as the slope of the line that models the relationship.',
    prerequisites: ['tea-math-7-4a'],
    bkt: { pL0: 0.25, pT: 0.16, pG: 0.25, pS: 0.1 },
  },
  {
    id: 'tea-math-8-4c',
    code: 'TEKS 8.4C',
    name: 'Slope & y-intercept from multiple views',
    domain: 'Mathematics',
    reportingCategory: 'Computations & Algebraic Relationships',
    gradeBand: 'Grade 8',
    readinessType: 'Readiness',
    description: 'Use data from a table or graph to determine the rate of change or slope and y-intercept in mathematical and real-world problems.',
    prerequisites: ['tea-math-8-4b'],
    bkt: { pL0: 0.2, pT: 0.15, pG: 0.25, pS: 0.1 },
  },
  {
    id: 'tea-math-a-3c',
    code: 'TEKS A.3C',
    name: 'Key features of linear functions',
    domain: 'Mathematics',
    reportingCategory: 'Graphing Linear Functions',
    gradeBand: 'Algebra I',
    readinessType: 'Readiness',
    description: 'Graph linear functions on the coordinate plane and identify key features, including x-intercept, y-intercept, zeros, and slope.',
    prerequisites: ['tea-math-8-4c'],
    bkt: { pL0: 0.2, pT: 0.15, pG: 0.2, pS: 0.1 },
  },
  {
    id: 'tea-sci-bio-4b',
    code: 'TEKS BIO.4B',
    name: 'Cellular homeostasis & transport',
    domain: 'Science',
    reportingCategory: 'Cell Structure & Function',
    gradeBand: 'High School Biology',
    readinessType: 'Readiness',
    description: 'Investigate and explain cellular processes, including homeostasis and transport of molecules across selectively permeable membranes.',
    prerequisites: [],
    bkt: { pL0: 0.25, pT: 0.18, pG: 0.25, pS: 0.1 },
  },
  {
    id: 'tea-sci-bio-5a',
    code: 'TEKS BIO.5A',
    name: 'Cell cycle & DNA replication',
    domain: 'Science',
    reportingCategory: 'Cell Cycle & Growth',
    gradeBand: 'High School Biology',
    readinessType: 'Readiness',
    description: 'Describe the stages of the cell cycle, including deoxyribonucleic acid (DNA) replication and mitosis, and the importance of the cell cycle to growth of organisms.',
    prerequisites: ['tea-sci-bio-4b'],
    bkt: { pL0: 0.2, pT: 0.16, pG: 0.25, pS: 0.1 },
  },
  {
    id: 'tea-sci-chem-7c',
    code: 'TEKS CHEM.7C',
    name: 'Electron dot structures & bonding geometry',
    domain: 'Science',
    reportingCategory: 'Chemical Bonding',
    gradeBand: 'Chemistry',
    readinessType: 'Supporting',
    description: 'Construct electron dot formulas to illustrate ionic and covalent bonds and predict molecular polarity.',
    prerequisites: [],
    bkt: { pL0: 0.2, pT: 0.15, pG: 0.2, pS: 0.1 },
  },
  {
    id: 'tea-elar-8-5f',
    code: 'TEKS ELAR 8.5F',
    name: 'Make inferences supported by text evidence',
    domain: 'ELAR',
    reportingCategory: 'Comprehension & Analysis',
    gradeBand: 'Grade 8',
    readinessType: 'Readiness',
    description: 'Make inferences and use evidence to support understanding across informational and literary texts.',
    prerequisites: [],
    bkt: { pL0: 0.3, pT: 0.16, pG: 0.2, pS: 0.12 },
  },
  {
    id: 'tea-elar-8-9a',
    code: 'TEKS ELAR 8.9A',
    name: 'Analyze author purpose & rhetorical craft',
    domain: 'ELAR',
    reportingCategory: 'Author Purpose & Craft',
    gradeBand: 'Grade 8',
    readinessType: 'Supporting',
    description: 'Explain the author’s purpose and message within a text and analyze how structural choices shape meaning.',
    prerequisites: ['tea-elar-8-5f'],
    bkt: { pL0: 0.22, pT: 0.15, pG: 0.2, pS: 0.12 },
  },
  {
    id: 'tea-ss-wh-16a',
    code: 'TEKS WH.16A',
    name: 'Causes & global effects of industrialization',
    domain: 'Social Studies',
    reportingCategory: 'History & Global Change',
    gradeBand: 'World History',
    readinessType: 'Readiness',
    description: 'Identify important changes in human life caused by the Industrial Revolution and analyze shifts in labor, trade, and urbanization.',
    prerequisites: [],
    bkt: { pL0: 0.25, pT: 0.16, pG: 0.2, pS: 0.1 },
  },
];

export const DEFAULT_TEA_QUESTION_BANK: TeaQuestionItem[] = [
  {
    id: 'tea-q-1',
    stem: 'A bicycle courier rides at a steady pace, covering 36 km in 1.5 hours. What is the constant rate of change in km per hour?',
    questionType: 'multiple_choice',
    options: ['24 km/h', '54 km/h', '18 km/h', '37.5 km/h'],
    answerSpec: '24 km/h (divide distance 36 by time 1.5 hours)',
    marks: 2,
    subject: 'Mathematics',
    gradeBand: 'Grade 7',
    skills: ['tea-math-7-4a'],
    teaTags: ['Readiness', 'Proportionality'],
    tier: 'core',
    delta: -1.15,
    deltaSE: 0.75,
    exposures: 14,
    timeBaselineSec: 40,
    status: 'approved',
    lastServedAt: null,
    distractors: [
      { text: '54 km/h', misconceptionId: 'multiplied-instead-of-divided' },
      { text: '18 km/h', misconceptionId: 'halved-without-scaling-decimal' },
      { text: '37.5 km/h', misconceptionId: 'added-quantities-instead-of-ratio' },
    ],
    hints: [
      'Rate of change asks how many kilometers happen in 1 single hour.',
      'Set up the ratio 36 km / 1.5 hours and simplify.',
      '36 ÷ 1.5 = 36 ÷ (3/2) = 36 × (2/3) = 24 km/h.',
    ],
    createdAt: '2026-12-01T09:00:00Z',
    updatedAt: '2026-12-01T09:00:00Z',
  },
  {
    id: 'tea-q-2',
    stem: 'A water tank starts with 120 L and drains steadily. After 4 minutes, 92 L remain. Identify both the slope (rate per minute) and the y-intercept.',
    questionType: 'multiple_choice',
    options: [
      'Slope = -7 L/min, y-intercept = 120 L',
      'Slope = 7 L/min, y-intercept = 92 L',
      'Slope = -28 L/min, y-intercept = 120 L',
      'Slope = -7 L/min, y-intercept = 92 L',
    ],
    answerSpec: 'Slope = -7 L/min, y-intercept = 120 L',
    marks: 2,
    subject: 'Mathematics',
    gradeBand: 'Grade 8',
    skills: ['tea-math-8-4c', 'tea-math-8-4b'],
    teaTags: ['Readiness', 'Rate of Change'],
    tier: 'solid',
    delta: -0.25,
    deltaSE: 0.7,
    exposures: 9,
    timeBaselineSec: 55,
    status: 'approved',
    lastServedAt: null,
    distractors: [
      { text: 'Slope = 7 L/min, y-intercept = 92 L', misconceptionId: 'sign-reversal-on-decrease' },
      { text: 'Slope = -28 L/min, y-intercept = 120 L', misconceptionId: 'forgot-to-divide-by-run' },
      { text: 'Slope = -7 L/min, y-intercept = 92 L', misconceptionId: 'confused-current-value-with-intercept' },
    ],
    hints: [
      'Find how much the water changed over those 4 minutes first.',
      'Total change = 92 - 120 = -28 L over 4 minutes; divide by 4.',
      'Slope = (-28)/4 = -7 L/min, and at t = 0 the tank started at 120 L.',
    ],
    createdAt: '2026-12-01T09:05:00Z',
    updatedAt: '2026-12-01T09:05:00Z',
  },
  {
    id: 'tea-q-3',
    stem: 'Explain in two steps how shifting the line y = (3/4)x - 2 upward by 5 units changes its zero (x-intercept) while leaving its slope unchanged.',
    questionType: 'short',
    options: [],
    answerSpec: 'New equation is y = (3/4)x + 3. Slope stays 3/4 because vertical translation shifts every y-value equally. Setting y = 0 gives (3/4)x = -3, so the x-intercept moves from 8/3 to -4.',
    marks: 4,
    subject: 'Mathematics',
    gradeBand: 'Algebra I',
    skills: ['tea-math-a-3c', 'tea-math-8-4c'],
    teaTags: ['Readiness', 'Transfer', 'Explain-It'],
    tier: 'stretch',
    delta: 1.25,
    deltaSE: 0.85,
    exposures: 3,
    timeBaselineSec: 95,
    status: 'approved',
    lastServedAt: null,
    isTransfer: true,
    distractors: [],
    hints: [
      'Write the new equation after adding +5 to every output.',
      'Set y = 0 in the new equation to solve for the zero (x-intercept).',
      'Original zero: (3/4)x - 2 = 0 -> x = 8/3. Shifted: (3/4)x + 3 = 0 -> x = -4; Δy/Δx stays 3/4.',
    ],
    createdAt: '2026-12-01T09:10:00Z',
    updatedAt: '2026-12-01T09:10:00Z',
  },
  {
    id: 'tea-q-4',
    stem: 'A linear table shows points (-2, 11), (0, 5), and (4, -7). Find the x-intercept of this function.',
    questionType: 'numeric',
    options: [],
    answerSpec: '5/3 (or ~1.67); equation y = -3x + 5 gives 0 = -3x + 5 -> x = 5/3.',
    marks: 3,
    subject: 'Mathematics',
    gradeBand: 'Algebra I',
    skills: ['tea-math-a-3c'],
    teaTags: ['Readiness', 'Numerical'],
    tier: 'solid',
    delta: 0.35,
    deltaSE: 0.72,
    exposures: 6,
    timeBaselineSec: 65,
    status: 'approved',
    lastServedAt: null,
    distractors: [],
    hints: [
      'First compute the slope m from any two rows of the table.',
      'With m = -3 and y-intercept (0, 5), write y = -3x + 5.',
      'Set y = 0: 0 = -3x + 5 -> 3x = 5 -> x = 5/3.',
    ],
    createdAt: '2026-12-01T09:15:00Z',
    updatedAt: '2026-12-01T09:15:00Z',
  },
  {
    id: 'tea-q-5',
    stem: 'Red blood cells placed in pure distilled water swell and may burst. Which transport mechanism best explains why water moves into the cells?',
    questionType: 'multiple_choice',
    options: [
      'Osmosis moving water down its concentration gradient across a semipermeable membrane',
      'Active transport pumping water molecules using ATP hydrolysis',
      'Exocytosis releasing cytoplasmic solutes into distilled water',
      'Facilitated diffusion of salt ions out of the nucleus',
    ],
    answerSpec: 'Osmosis moving water down its concentration gradient across a semipermeable membrane',
    marks: 2,
    subject: 'Science',
    gradeBand: 'High School Biology',
    skills: ['tea-sci-bio-4b'],
    teaTags: ['Readiness', 'Cell Transport'],
    tier: 'core',
    delta: -0.9,
    deltaSE: 0.75,
    exposures: 11,
    timeBaselineSec: 40,
    status: 'approved',
    lastServedAt: null,
    distractors: [
      { text: 'Active transport pumping water molecules using ATP hydrolysis', misconceptionId: 'confused-osmosis-with-active-transport' },
      { text: 'Exocytosis releasing cytoplasmic solutes into distilled water', misconceptionId: 'confused-bulk-vesicle-transport' },
      { text: 'Facilitated diffusion of salt ions out of the nucleus', misconceptionId: 'reversed-solute-solvent-direction' },
    ],
    hints: [
      'Ask which molecule can cross easily when outside solute concentration is near zero.',
      'Pure water has higher water potential outside than inside the cell.',
      'Water diffuses passively via osmosis from high water potential (outside) to lower water potential (inside).',
    ],
    createdAt: '2026-12-01T09:20:00Z',
    updatedAt: '2026-12-01T09:20:00Z',
  },
  {
    id: 'tea-q-6',
    stem: 'A chemical inhibitor blocks S-phase DNA synthesis in a culture of onion root tip cells. Predict the immediate effect on mitosis and explain why checkpoints prevent division.',
    questionType: 'short',
    options: [],
    answerSpec: 'Cells arrest at the G2/M checkpoint because unreplicated chromosomes cannot split into identical sister chromatids; dividing would create inviable daughter cells.',
    marks: 4,
    subject: 'Science',
    gradeBand: 'High School Biology',
    skills: ['tea-sci-bio-5a'],
    teaTags: ['Readiness', 'Experimental Prediction'],
    tier: 'solid',
    delta: 0.45,
    deltaSE: 0.78,
    exposures: 5,
    timeBaselineSec: 75,
    status: 'approved',
    lastServedAt: null,
    distractors: [],
    hints: [
      'Recall what S phase accomplishes before G2 and M phase.',
      'Without replicated sister chromatids, what happens at the G2 checkpoint?',
      'DNA stays unreplicated -> G2 checkpoint halts entry into mitosis so daughter cells avoid missing chromosomes.',
    ],
    createdAt: '2026-12-01T09:25:00Z',
    updatedAt: '2026-12-01T09:25:00Z',
  },
  {
    id: 'tea-q-7',
    stem: 'Draw or describe the Lewis electron-dot structure of ammonia (NH3) and explain why its lone pair creates a trigonal pyramidal shape rather than trigonal planar.',
    questionType: 'short',
    options: [],
    answerSpec: 'Nitrogen has 5 valence electrons + 3 H electrons = 8 total (3 single N-H bonds + 1 lone pair). The lone pair repels bonding pairs downward (VSEPR), yielding ~107° trigonal pyramidal geometry.',
    marks: 4,
    subject: 'Science',
    gradeBand: 'Chemistry',
    skills: ['tea-sci-chem-7c'],
    teaTags: ['Supporting', 'VSEPR', 'Bonding'],
    tier: 'stretch',
    delta: 1.05,
    deltaSE: 0.9,
    exposures: 2,
    timeBaselineSec: 85,
    status: 'approved',
    lastServedAt: null,
    isTransfer: true,
    distractors: [],
    hints: [
      'Count total valence electrons: N (Group 15 = 5) + 3 × H (1 each).',
      'After forming three N-H single bonds (6 electrons), 2 electrons remain on N as a lone pair.',
      'Four electron domains repel tetrahedrally; 3 bonds + 1 lone pair produces trigonal pyramidal geometry.',
    ],
    createdAt: '2026-12-01T09:30:00Z',
    updatedAt: '2026-12-01T09:30:00Z',
  },
  {
    id: 'tea-q-8',
    stem: 'In the excerpt, the mayor pauses mid-speech to adjust his collar and repeats "We only ask for patience" while glancing toward the packed gallery. What inference is best supported by this detail?',
    questionType: 'multiple_choice',
    options: [
      'The mayor feels pressured by public scrutiny despite projecting calm authority.',
      'The mayor has forgotten the rest of his prepared remarks.',
      'The audience agrees completely with the proposed tax schedule.',
      'The gallery microphones malfunctioned during the opening paragraph.',
    ],
    answerSpec: 'The mayor feels pressured by public scrutiny despite projecting calm authority.',
    marks: 2,
    subject: 'ELAR',
    gradeBand: 'Grade 8',
    skills: ['tea-elar-8-5f'],
    teaTags: ['Readiness', 'Text Evidence'],
    tier: 'core',
    delta: -0.75,
    deltaSE: 0.72,
    exposures: 10,
    timeBaselineSec: 45,
    status: 'approved',
    lastServedAt: null,
    distractors: [
      { text: 'The mayor has forgotten the rest of his prepared remarks.', misconceptionId: 'overliteral-gesture-reading' },
      { text: 'The audience agrees completely with the proposed tax schedule.', misconceptionId: 'ignored-context-tension' },
      { text: 'The gallery microphones malfunctioned during the opening paragraph.', misconceptionId: 'unsupported-plot-invention' },
    ],
    hints: [
      'Pair the physical gesture ("adjust his collar") with where he looks ("packed gallery").',
      'Notice the contrast between asking for patience and nervous body language.',
      'The repeated plea + tense glance point to discomfort under audience scrutiny.',
    ],
    createdAt: '2026-12-01T09:35:00Z',
    updatedAt: '2026-12-01T09:35:00Z',
  },
  {
    id: 'tea-q-9',
    stem: 'Why does the author open the essay with a two-sentence anecdote about a broken municipal clock before introducing city budget figures?',
    questionType: 'short',
    options: [],
    answerSpec: 'The visible broken clock turns an abstract municipal budget debate into an immediate civic symbol of delayed maintenance, preparing readers to weigh the funding numbers.',
    marks: 3,
    subject: 'ELAR',
    gradeBand: 'Grade 8',
    skills: ['tea-elar-8-9a', 'tea-elar-8-5f'],
    teaTags: ['Supporting', 'Author Craft'],
    tier: 'solid',
    delta: 0.15,
    deltaSE: 0.78,
    exposures: 4,
    timeBaselineSec: 65,
    status: 'approved',
    lastServedAt: null,
    distractors: [],
    hints: [
      'Compare how concrete the opening image feels versus statistics later on.',
      'Ask what emotion or urgency the broken clock establishes before any numbers appear.',
      'It anchors abstract budget tables in a shared everyday failure readers already recognize.',
    ],
    createdAt: '2026-12-01T09:40:00Z',
    updatedAt: '2026-12-01T09:40:00Z',
  },
  {
    id: 'tea-q-10',
    stem: 'Contrast two ways steam-powered textile factories changed daily household life between 1780 and 1850 compared with earlier cottage industry weaving.',
    questionType: 'long',
    options: [],
    answerSpec: '1) Work shifted from home-paced seasonal tasks to clock-regulated factory shifts outside the household. 2) Urban migration concentrated families in dense mill towns while lowering textile unit prices.',
    marks: 6,
    subject: 'Social Studies',
    gradeBand: 'World History',
    skills: ['tea-ss-wh-16a'],
    teaTags: ['Readiness', 'Historical Comparison'],
    tier: 'solid',
    delta: 0.3,
    deltaSE: 0.8,
    exposures: 5,
    timeBaselineSec: 110,
    status: 'approved',
    lastServedAt: null,
    isTransfer: true,
    distractors: [],
    hints: [
      'Think about *where* and *when* people worked before versus after steam mills.',
      'Compare family schedule autonomy under cottage work against whistle-regulated shifts.',
      'Mention separation of home/workplace plus urban tenement growth vs rural weaving.',
    ],
    createdAt: '2026-12-01T09:45:00Z',
    updatedAt: '2026-12-01T09:45:00Z',
  },
  {
    id: 'tea-q-11',
    stem: 'Draft item awaiting review: A student reads a graph where each horizontal step of 2 units raises y by 6 units. What is the unit rate?',
    questionType: 'multiple_choice',
    options: ['3', '12', '4', '0.33'],
    answerSpec: '3 (rise 6 / run 2 = 3)',
    marks: 2,
    subject: 'Mathematics',
    gradeBand: 'Grade 8',
    skills: ['tea-math-8-4b'],
    teaTags: ['Draft', 'Readiness'],
    tier: 'core',
    delta: -1.0,
    deltaSE: 1.0,
    exposures: 0,
    timeBaselineSec: 35,
    status: 'draft',
    lastServedAt: null,
    distractors: [
      { text: '12', misconceptionId: 'multiplied-rise-by-run' },
      { text: '4', misconceptionId: 'subtracted-run-from-rise' },
      { text: '0.33', misconceptionId: 'inverted-run-over-rise' },
    ],
    hints: [
      'Slope equals rise divided by run.',
      'Divide the vertical change (6) by horizontal step (2).',
      '6 / 2 = 3 units of y per 1 unit of x.',
    ],
    createdAt: '2026-12-08T14:00:00Z',
    updatedAt: '2026-12-08T14:00:00Z',
  },
];

export function loadTeaStandards(): TeaStandard[] {
  if (typeof window === 'undefined') return [...DEFAULT_TEA_STANDARDS];
  try {
    const raw = window.localStorage.getItem(TEA_STANDARDS_STORAGE_KEY);
    if (!raw) return [...DEFAULT_TEA_STANDARDS];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {}
  return [...DEFAULT_TEA_STANDARDS];
}

export function saveTeaStandards(standards: TeaStandard[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TEA_STANDARDS_STORAGE_KEY, JSON.stringify(standards));
  } catch {}
}

export function loadTeaQuestionBank(): TeaQuestionItem[] {
  if (typeof window === 'undefined') return [...DEFAULT_TEA_QUESTION_BANK];
  try {
    const raw = window.localStorage.getItem(TEA_BANK_STORAGE_KEY);
    if (!raw) return [...DEFAULT_TEA_QUESTION_BANK];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {}
  return [...DEFAULT_TEA_QUESTION_BANK];
}

export function saveTeaQuestionBank(items: TeaQuestionItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TEA_BANK_STORAGE_KEY, JSON.stringify(items));
  } catch {}
}

export function validateTeaQuestion(item: Partial<TeaQuestionItem>): TeaQuestionValidation {
  const errors: string[] = [];
  const warnings: string[] = [];

  const stem = String(item.stem || '').trim();
  if (stem.length < 8) {
    errors.push('Question stem must be at least 8 characters.');
  }
  if (!Array.isArray(item.skills) || item.skills.length === 0) {
    errors.push('Assign at least one TEA learning standard.');
  }
  const answerSpec = String(item.answerSpec || '').trim();
  if (answerSpec.length < 1) {
    errors.push('Answer specification / markscheme cannot be empty.');
  }
  if (!Number.isFinite(Number(item.marks)) || Number(item.marks) < 0.5) {
    errors.push('Marks must be at least 0.5.');
  }
  if (!Number.isFinite(Number(item.timeBaselineSec)) || Number(item.timeBaselineSec) < 10) {
    errors.push('Response-time baseline must be at least 10 seconds.');
  }
  if (item.questionType === 'multiple_choice') {
    const cleanOpts = (item.options || []).map((o) => String(o).trim()).filter(Boolean);
    if (cleanOpts.length < 2) {
      errors.push('Multiple-choice items need at least 2 answer options.');
    }
    const lowerSet = new Set(cleanOpts.map((o) => o.toLowerCase()));
    if (lowerSet.size !== cleanOpts.length) {
      errors.push('Multiple-choice options must be distinct.');
    }
    if (!item.distractors || item.distractors.length === 0) {
      warnings.push('Add misconception tags to distractors so error analysis stays specific.');
    }
  }
  if (!item.hints || item.hints.filter((h) => String(h || '').trim().length > 0).length < 2) {
    warnings.push('Include at least a nudge and a worked step so fragile learners get structured help.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

export function filterTeaQuestions(
  items: TeaQuestionItem[],
  standardsById: Record<string, TeaStandard>,
  filter: TeaBankFilter,
): TeaQuestionItem[] {
  const q = String(filter.search || '').trim().toLowerCase();
  const dom = filter.domain && filter.domain !== 'all' ? filter.domain : '';
  const stdId = filter.standardId && filter.standardId !== 'all' ? filter.standardId : '';
  const tier = filter.tier && filter.tier !== 'all' ? filter.tier : '';
  const status = filter.status && filter.status !== 'all' ? filter.status : '';
  const tag = filter.tag && filter.tag !== 'all' ? filter.tag.toLowerCase() : '';

  return items.filter((item) => {
    if (status && item.status !== status) return false;
    if (tier && item.tier !== tier) return false;
    if (stdId && !item.skills.includes(stdId)) return false;
    if (dom) {
      const itemDomains = new Set([
        item.subject,
        ...item.skills.map((sid) => standardsById[sid]?.domain || ''),
      ]);
      if (!itemDomains.has(dom)) return false;
    }
    if (tag && !item.teaTags.some((t) => t.toLowerCase() === tag)) return false;
    if (q) {
      const stdText = item.skills
        .map((sid) => {
          const st = standardsById[sid];
          return st ? `${st.code} ${st.name} ${st.reportingCategory}` : sid;
        })
        .join(' ');
      const haystack = `${item.stem} ${item.subject} ${item.gradeBand} ${item.teaTags.join(' ')} ${stdText}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export function summarizeTeaCoverage(
  items: TeaQuestionItem[],
  standards: TeaStandard[],
): {
  totalItems: number;
  approvedCount: number;
  draftCount: number;
  retiredCount: number;
  coveredStandards: number;
  totalStandards: number;
  byTier: Record<ItemTier, number>;
} {
  const approvedSet = new Set<string>();
  const byTier: Record<ItemTier, number> = { core: 0, solid: 0, stretch: 0 };
  let approvedCount = 0;
  let draftCount = 0;
  let retiredCount = 0;

  for (const item of items) {
    byTier[item.tier] = (byTier[item.tier] || 0) + 1;
    if (item.status === 'approved') {
      approvedCount += 1;
      for (const sid of item.skills) approvedSet.add(sid);
    } else if (item.status === 'draft') {
      draftCount += 1;
    } else {
      retiredCount += 1;
    }
  }

  const coveredStandards = standards.filter((s) => approvedSet.has(s.id)).length;
  return {
    totalItems: items.length,
    approvedCount,
    draftCount,
    retiredCount,
    coveredStandards,
    totalStandards: standards.length,
    byTier,
  };
}

export function toBuilderQuestions(
  selectedItems: TeaQuestionItem[],
  standardsById: Record<string, TeaStandard>,
): Array<{
  label: string;
  prompt: string;
  source: string;
  question_type: string;
  options: string[];
  marks: number;
  answer_key: string;
  explanation: string;
}> {
  return selectedItems.map((item, idx) => {
    const codes = item.skills
      .map((sid) => standardsById[sid]?.code || sid)
      .filter(Boolean)
      .join(', ');
    const hintSummary = item.hints.filter(Boolean).join(' | ');
    return {
      label: String(idx + 1),
      prompt: item.stem,
      source: codes ? `TEA Standard: ${codes} · Tier: ${item.tier} (δ=${item.delta.toFixed(2)})` : '',
      question_type: item.questionType,
      options: item.questionType === 'multiple_choice' ? [...item.options] : [],
      marks: item.marks,
      answer_key: item.answerSpec,
      explanation: hintSummary || item.answerSpec,
    };
  });
}

export function createEmptyTeaQuestionDraft(standard?: TeaStandard): TeaQuestionItem {
  const now = new Date().toISOString();
  const defaultBkt: BktParams = standard?.bkt || { pL0: 0.2, pT: 0.15, pG: 0.2, pS: 0.1 };
  void defaultBkt;
  return {
    id: `tea-q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    stem: '',
    questionType: 'multiple_choice',
    options: ['', '', '', ''],
    answerSpec: '',
    marks: 2,
    subject: standard?.domain || 'Mathematics',
    gradeBand: standard?.gradeBand || 'Grade 8',
    skills: standard ? [standard.id] : [],
    teaTags: [standard?.readinessType || 'Readiness'],
    tier: 'solid',
    delta: 0,
    deltaSE: 1.0,
    exposures: 0,
    timeBaselineSec: 45,
    status: 'draft',
    lastServedAt: null,
    distractors: [],
    hints: ['', '', ''],
    createdAt: now,
    updatedAt: now,
  };
}
