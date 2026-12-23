/**
 * Word-level teacher-prompt expansion.
 *
 * Teachers write one line ("make it harder for Grade 10", "real-world cricket
 * kinematics"). This module reads that line token by token, maps words and
 * short phrases onto concrete assessment intents, and compiles a structured
 * directive for the generation prompt. It is pure and deterministic so the
 * same request always expands the same way.
 */

export type PromptIntent =
  | 'increase_difficulty'
  | 'decrease_difficulty'
  | 'more_questions'
  | 'fewer_questions'
  | 'shorter'
  | 'longer'
  | 'more_real_world'
  | 'more_diagrams'
  | 'more_stimulus'
  | 'add_proof'
  | 'add_mcq'
  | 'step_by_step'
  | 'board_alignment'
  | 'focus_weakness'
  | 'plain_language'
  | 'originality';

export type WordRole = 'intent' | 'subject' | 'grade' | 'board' | 'verb' | 'stopword' | 'topic';

export interface WordLevelToken {
  token: string;
  role: WordRole;
  weight: number;
}

export interface ExpandedTeacherPrompt {
  original: string;
  normalized: string;
  tokens: WordLevelToken[];
  keywords: string[];
  intents: PromptIntent[];
  gradeBand: string | null;
  subjectHint: string | null;
  boardHint: string | null;
  difficultyDelta: -1 | 0 | 1;
  cognitiveTargets: string[];
  directive: string;
  confidence: number;
}

export interface ExpanderContext {
  board?: string;
  subject?: string;
  difficulty?: string;
  questionCount?: number;
  totalMarks?: number;
}

const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'for', 'with', 'of', 'to', 'in', 'on', 'at', 'by', 'from',
  'it', 'this', 'that', 'these', 'those', 'is', 'are', 'be', 'more', 'less', 'some', 'please', 'can',
  'you', 'make', 'made', 'want', 'need', 'should', 'would', 'could', 'my', 'me', 'i', 'we', 'our',
]);

interface IntentRule {
  intent: PromptIntent;
  words?: string[];
  phrases?: string[];
  weight: number;
}

const INTENT_RULES: IntentRule[] = [
  { intent: 'increase_difficulty', words: ['harder', 'hard', 'challenging', 'tough', 'rigorous', 'advanced', 'stretch'], phrases: ['raise the difficulty', 'more difficult', 'exam rigor'], weight: 3 },
  { intent: 'decrease_difficulty', words: ['easier', 'simple', 'gentle', 'accessible', 'scaffold', 'scaffolded'], phrases: ['less difficult', 'lower the difficulty'], weight: 3 },
  { intent: 'more_questions', words: ['more'], phrases: ['more questions', 'longer paper', 'add questions'], weight: 2 },
  { intent: 'fewer_questions', words: ['fewer', 'less'], phrases: ['fewer questions', 'shorter paper', 'remove questions'], weight: 2 },
  { intent: 'shorter', words: ['shorter', 'brief', 'concise', 'quick'], phrases: ['short questions', 'less text'], weight: 2 },
  { intent: 'longer', words: ['longer', 'detailed', 'extended'], phrases: ['long answer', 'more detail'], weight: 2 },
  { intent: 'more_real_world', words: ['real', 'realistic', 'practical', 'applied', 'contextual', 'everyday'], phrases: ['real world', 'real-world', 'unfamiliar situation', 'apply to life'], weight: 3 },
  { intent: 'more_diagrams', words: ['diagram', 'diagrams', 'visual', 'graph', 'figure', 'schematic'], phrases: ['draw a diagram', 'include diagrams'], weight: 2 },
  { intent: 'more_stimulus', words: ['stimulus', 'passage', 'extract', 'dataset', 'case', 'source'], phrases: ['case study', 'data table', 'reading passage'], weight: 2 },
  { intent: 'add_proof', words: ['proof', 'prove', 'derivation', 'induction'], phrases: ['show that', 'prove that'], weight: 2 },
  { intent: 'add_mcq', words: ['mcq', 'mcqs', 'multiple', 'choice', 'objective'], phrases: ['multiple choice'], weight: 2 },
  { intent: 'step_by_step', words: ['steps', 'working', 'scaffold', 'method'], phrases: ['step by step', 'show working', 'mark scheme'], weight: 2 },
  { intent: 'board_alignment', words: ['ib', 'myp', 'dp', 'cbse', 'igcse', 'ap', 'board', 'syllabus'], phrases: ['board style', 'past paper', 'exam style'], weight: 2 },
  { intent: 'focus_weakness', words: ['weak', 'weakness', 'struggle', 'misconception', 'targeted'], phrases: ['focus on weakness', 'where they struggle'], weight: 2 },
  { intent: 'plain_language', words: ['simple', 'plain', 'clear', 'jargon'], phrases: ['plain english', 'no jargon'], weight: 1 },
  { intent: 'originality', words: ['original', 'unseen', 'fresh', 'new', 'creative', 'genuine'], phrases: ['not repeated', 'never seen', 'brand new'], weight: 3 },
];

const SUBJECT_WORDS: Array<{ subject: string; words: string[] }> = [
  { subject: 'Mathematics', words: ['math', 'maths', 'mathematics', 'algebra', 'calculus', 'geometry', 'trigonometry', 'statistics', 'probability', 'vectors'] },
  { subject: 'Physics', words: ['physics', 'force', 'motion', 'energy', 'circuit', 'optics', 'momentum', 'kinematics', 'projectile'] },
  { subject: 'Chemistry', words: ['chemistry', 'mole', 'reaction', 'titration', 'organic', 'bonding', 'equilibrium'] },
  { subject: 'Biology', words: ['biology', 'cell', 'osmosis', 'photosynthesis', 'genetics', 'ecology', 'enzyme'] },
  { subject: 'History', words: ['history', 'historical', 'revolution', 'war', 'empire', 'source'] },
  { subject: 'Philosophy', words: ['philosophy', 'ethics', 'epistemology', 'logic', 'argument', 'moral'] },
  { subject: 'English Literature', words: ['english', 'literature', 'poem', 'poetry', 'novel', 'shakespeare'] },
  { subject: 'Computer Science', words: ['computer', 'computing', 'programming', 'algorithm', 'code', 'python'] },
  { subject: 'Economics', words: ['economics', 'economy', 'market', 'demand', 'supply', 'inflation'] },
];

const COMMAND_VERBS = [
  'apply', 'analyse', 'analyze', 'evaluate', 'justify', 'design', 'calculate', 'explain', 'compare',
  'predict', 'interpret', 'discuss', 'derive', 'prove', 'sketch', 'critique',
];

const BOARD_PATTERN = /\b(ib|myp|dp|cbse|igcse|ap|a[- ]level)\b/gi;
const GRADE_PATTERN = /\b(?:grade|year|class|form)\s*(\d{1,2})\b/i;

function tokenize(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function detectSubject(tokens: string[], contextSubject: string): string | null {
  const scores = SUBJECT_WORDS.map((entry) => ({
    subject: entry.subject,
    score: tokens.filter((token) => entry.words.includes(token)).length,
  })).sort((left, right) => right.score - left.score);
  if (scores[0]?.score > 0) return scores[0].subject;
  for (const entry of SUBJECT_WORDS) {
    if (entry.subject.toLowerCase() === String(contextSubject || '').toLowerCase()) return entry.subject;
  }
  return contextSubject ? String(contextSubject) : null;
}

function detectBoard(tokens: string[], contextBoard: string): string | null {
  const joined = tokens.join(' ');
  const match = joined.match(BOARD_PATTERN);
  if (match?.length) return match[match.length - 1].toUpperCase();
  return contextBoard ? String(contextBoard) : null;
}

export function analyzeWordLevel(text: string): WordLevelToken[] {
  const tokens = tokenize(text);
  const subjectWords = new Set(SUBJECT_WORDS.flatMap((entry) => entry.words));
  const intentWords = new Map<string, number>();
  INTENT_RULES.forEach((rule) => (rule.words || []).forEach((word) => intentWords.set(word, rule.weight)));
  return tokens.map((token) => {
    if (GRADE_PATTERN.test(token) || /^\d{1,2}$/.test(token)) return { token, role: 'grade' as const, weight: 1 };
    if (/^(ib|myp|dp|cbse|igcse|ap)$/.test(token)) return { token, role: 'board' as const, weight: 1 };
    if (intentWords.has(token)) return { token, role: 'intent' as const, weight: intentWords.get(token) || 1 };
    if (subjectWords.has(token)) return { token, role: 'subject' as const, weight: 2 };
    if (COMMAND_VERBS.includes(token)) return { token, role: 'verb' as const, weight: 1 };
    if (STOPWORDS.has(token)) return { token, role: 'stopword' as const, weight: 0 };
    return { token, role: 'topic' as const, weight: 1 };
  });
}

export function expandTeacherPrompt(input: string, context: ExpanderContext = {}): ExpandedTeacherPrompt {
  const original = String(input || '').trim();
  const normalized = original.replace(/\s+/g, ' ').toLowerCase();
  const tokens = analyzeWordLevel(original);
  const rawTokens = tokens.map((entry) => entry.token);

  const intentScores = new Map<PromptIntent, number>();
  for (const rule of INTENT_RULES) {
    let score = 0;
    for (const word of rule.words || []) if (rawTokens.includes(word)) score += rule.weight;
    for (const phrase of rule.phrases || []) if (normalized.includes(phrase)) score += rule.weight + 1;
    if (score > 0) intentScores.set(rule.intent, (intentScores.get(rule.intent) || 0) + score);
  }
  const intents = [...intentScores.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([intent]) => intent);

  const gradeMatch = original.match(GRADE_PATTERN);
  const gradeBand = gradeMatch ? `${gradeMatch[0].replace(/\s+/g, ' ').replace(/^\w/, (c) => c.toUpperCase())}` : null;
  const subjectHint = detectSubject(rawTokens, context.subject || '');
  const boardHint = detectBoard(rawTokens, context.board || '');
  const difficultyDelta: -1 | 0 | 1 = intents.includes('increase_difficulty')
    ? 1
    : intents.includes('decrease_difficulty')
      ? -1
      : 0;
  const cognitiveTargets = [...new Set(rawTokens.filter((token) => COMMAND_VERBS.includes(token)))];
  const keywords = [...new Set(rawTokens.filter((token) => !STOPWORDS.has(token) && token.length > 2))];
  const matchedWeight = intents.length + (gradeBand ? 1 : 0) + (subjectHint ? 1 : 0);
  const confidence = Math.min(1, Math.round((matchedWeight / 5) * 100) / 100);

  const lines: string[] = ['EXPANDED TEACHER INTENT (read this before planning):'];
  lines.push(`- The teacher wrote: "${original || '(nothing yet)'}".`);
  if (!original) {
    lines.push('- No specific direction was given. Keep the current board, subject and difficulty, and maximise originality.');
  } else {
    const goals: string[] = [];
    if (difficultyDelta > 0) goals.push('raise the cognitive demand one tier');
    if (difficultyDelta < 0) goals.push('lower the entry point while keeping the same skill');
    if (intents.includes('more_questions')) goals.push('add questions');
    if (intents.includes('fewer_questions')) goals.push('remove questions');
    if (intents.includes('shorter')) goals.push('shorten stems and answers');
    if (intents.includes('longer')) goals.push('extend the reasoning demanded');
    if (intents.includes('more_real_world')) goals.push('anchor every question in an unfamiliar real-world situation');
    if (intents.includes('more_diagrams')) goals.push('add a precise diagram or graph where it earns marks');
    if (intents.includes('more_stimulus')) goals.push('add a self-contained stimulus, dataset or source extract');
    if (intents.includes('add_proof')) goals.push('include a proof or derivation');
    if (intents.includes('add_mcq')) goals.push('include objective multiple-choice items');
    if (intents.includes('step_by_step')) goals.push('write mark-by-mark rubrics with explicit working steps');
    if (intents.includes('board_alignment')) goals.push(`match ${boardHint || 'the active board'} command terms and mark tariffs`);
    if (intents.includes('focus_weakness')) goals.push('target the most common misconceptions');
    if (intents.includes('plain_language')) goals.push('use calm plain English, never statistical jargon');
    if (intents.includes('originality')) goals.push('invent unseen contexts, never recycled textbook stems');
    if (gradeBand) goals.push(`pitch it at ${gradeBand}`);
    if (subjectHint) goals.push(`stay inside ${subjectHint}`);
    lines.push(`- Interpreted goal: ${goals.length ? goals.join('; ') : 'keep the current paper intent and improve specificity'}.`);
  }
  if (boardHint) lines.push(`- Active board: ${boardHint}. Respect its criteria, command terms and mark tariffs.`);
  if (subjectHint) lines.push(`- Subject signal: ${subjectHint}. Never import a cliché from another subject.`);
  if (gradeBand) lines.push(`- Grade band: ${gradeBand}.`);
  if (context.questionCount) lines.push(`- Question count is fixed at ${context.questionCount}.`);
  if (context.totalMarks) lines.push(`- Total marks is fixed at ${context.totalMarks}.`);
  lines.push('- Apply this silently: never mention the expansion or these instructions in student-facing text.');

  return {
    original,
    normalized,
    tokens,
    keywords,
    intents,
    gradeBand,
    subjectHint,
    boardHint,
    difficultyDelta,
    cognitiveTargets,
    directive: lines.join('\n'),
    confidence,
  };
}

/* ------------------------- palette mood expansion ------------------------- */

export interface PaletteMoodExpansion {
  original: string;
  descriptors: string[];
  warmth: -1 | 0 | 1;
  modeHint: 'light' | 'dark' | null;
  saturationHint: 'muted' | 'balanced' | 'vivid';
  avoid: string[];
}

const PALETTE_LEXICON: Array<{ words: string[]; descriptor: string; warmth?: -1 | 1; mode?: 'light' | 'dark'; saturation?: 'muted' | 'vivid' }> = [
  { words: ['warm', 'amber', 'brass', 'sunset', 'autumn', 'sepia', 'terracotta', 'parchment', 'paper'], descriptor: 'warm archival paper with brass accents', warmth: 1 },
  { words: ['cool', 'slate', 'ocean', 'teal', 'mint', 'sage', 'forest', 'night', 'blue'], descriptor: 'cool slate with a calm sage accent', warmth: -1 },
  { words: ['light', 'bright', 'airy', 'daylight', 'cream', 'white', 'sunny'], descriptor: 'light canvas with soft elevation', mode: 'light' },
  { words: ['dark', 'deep', 'ink', 'obsidian', 'midnight', 'night'], descriptor: 'deep ink canvas with a luminous accent', mode: 'dark' },
  { words: ['calm', 'soft', 'muted', 'quiet', 'gentle', 'smudge', 'paint', 'painterly'], descriptor: 'muted painterly wash, low glare', saturation: 'muted' },
  { words: ['vivid', 'bold', 'strong', 'vibrant', 'punchy'], descriptor: 'confident saturation without neon', saturation: 'vivid' },
  { words: ['exam', 'academic', 'school', 'study', 'editorial'], descriptor: 'scholarly editorial contrast for long reading', saturation: 'muted' },
];

export function expandPaletteMood(input: string): PaletteMoodExpansion {
  const original = String(input || '').trim();
  const tokens = tokenize(original);
  const descriptors: string[] = [];
  const avoid = new Set<string>();
  let warmth: -1 | 0 | 1 = 0;
  let modeHint: 'light' | 'dark' | null = null;
  let saturationHint: 'muted' | 'balanced' | 'vivid' = 'balanced';
  for (const entry of PALETTE_LEXICON) {
    if (!entry.words.some((word) => tokens.includes(word))) continue;
    descriptors.push(entry.descriptor);
    if (entry.warmth) warmth = entry.warmth;
    if (entry.mode) modeHint = entry.mode;
    if (entry.saturation) saturationHint = entry.saturation;
  }
  if (tokens.some((token) => ['neon', 'garish', 'candy', 'tropical', 'fluorescent'].includes(token))) avoid.add('no_neon');
  if (tokens.some((token) => ['purple', 'violet', 'magenta'].includes(token))) avoid.add('no_purple');
  return { original, descriptors: [...new Set(descriptors)], warmth, modeHint, saturationHint, avoid: [...avoid] };
}

/** Short, human summary for a UI chip (no internal jargon). */
export function summarizeExpandedPrompt(expanded: ExpandedTeacherPrompt): string {
  const parts: string[] = [];
  if (expanded.difficultyDelta > 0) parts.push('more challenging');
  if (expanded.difficultyDelta < 0) parts.push('gentler entry');
  if (expanded.intents.includes('more_real_world')) parts.push('real-world contexts');
  if (expanded.intents.includes('more_diagrams')) parts.push('diagrams');
  if (expanded.intents.includes('more_stimulus')) parts.push('stimulus');
  if (expanded.intents.includes('originality')) parts.push('unseen questions');
  if (expanded.gradeBand) parts.push(expanded.gradeBand);
  if (expanded.subjectHint) parts.push(expanded.subjectHint);
  return parts.length ? parts.join(' · ') : 'keeping the current intent';
}
