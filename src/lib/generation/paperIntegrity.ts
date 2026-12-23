/**
 * Generated-paper integrity gates.
 *
 * A generated paper is only useful if it has the exact number of questions the
 * teacher asked for, every stem is genuinely distinct, and no stem is a
 * cliché borrowed from another subject. These helpers are pure so the same
 * gates run on the server response, the offline fallback and in tests.
 */

export type SubjectDomain =
  | 'math'
  | 'science'
  | 'humanities'
  | 'language'
  | 'arts'
  | 'computing'
  | 'general';

export interface QuestionLike {
  prompt?: string;
  question_type?: string;
  marks?: number;
}

export interface DuplicatePair {
  firstIndex: number;
  secondIndex: number;
  similarity: number;
  prompt: string;
}

export interface OffSubjectFinding {
  index: number;
  prompt: string;
  matched: string;
  reason: string;
}

export interface IntegrityReport {
  expectedCount: number | null;
  receivedCount: number;
  finalCount: number;
  addedCount: number;
  trimmedCount: number;
  duplicates: DuplicatePair[];
  offSubject: OffSubjectFinding[];
  ok: boolean;
  issues: string[];
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'you', 'are', 'was', 'were',
  'will', 'would', 'can', 'could', 'should', 'must', 'have', 'has', 'had', 'not', 'but', 'its', 'it',
  'they', 'them', 'their', 'there', 'then', 'than', 'when', 'where', 'which', 'while', 'who', 'whom',
  'what', 'why', 'how', 'all', 'any', 'each', 'every', 'both', 'few', 'more', 'most', 'other', 'some',
  'such', 'only', 'own', 'same', 'too', 'very', 'just', 'also', 'about', 'above', 'after', 'again',
  'against', 'below', 'between', 'during', 'before', 'under', 'over', 'out', 'off', 'up', 'down',
  'following', 'using', 'use', 'given', 'show', 'clearly', 'answer', 'question', 'marks', 'mark',
]);

function simpleStem(token: string): string {
  if (token.length <= 4) return token;
  for (const suffix of ['ingly', 'edly', 'ing', 'ied', 'ies', 'ed', 'es', 's']) {
    if (token.endsWith(suffix) && token.length - suffix.length >= 3) {
      return token.slice(0, token.length - suffix.length);
    }
  }
  return token;
}

/** Visible words only: markup, math delimiters and media URLs are stripped. */
export function normalizeStem(text: string): string {
  return String(text || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\$\$?[^$]*\$\$?/g, ' ')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function stemTokens(text: string): string[] {
  return normalizeStem(text)
    .split(' ')
    .filter((token) => token.length > 2 && !STOPWORDS.has(token))
    .map(simpleStem);
}

function shingles(tokens: string[], size = 2): Set<string> {
  const result = new Set<string>();
  if (tokens.length < size) {
    tokens.forEach((token) => result.add(token));
    return result;
  }
  for (let index = 0; index + size <= tokens.length; index += 1) {
    result.add(tokens.slice(index, index + size).join(' '));
  }
  return result;
}

function jaccard(left: Set<string>, right: Set<string>): number {
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const item of left) if (right.has(item)) shared += 1;
  return shared / (left.size + right.size - shared);
}

/**
 * Similarity of two stems in [0, 1]. Unigram overlap catches paraphrases and
 * bigram overlap catches "same sentence, swapped number" clones.
 */
export function stemSimilarity(left: string, right: string): number {
  const leftTokens = stemTokens(left);
  const rightTokens = stemTokens(right);
  if (leftTokens.length === 0 || rightTokens.length === 0) {
    return normalizeStem(left) === normalizeStem(right) && normalizeStem(left) ? 1 : 0;
  }
  const unigram = jaccard(new Set(leftTokens), new Set(rightTokens));
  const bigram = jaccard(shingles(leftTokens, 2), shingles(rightTokens, 2));
  const trigram = jaccard(shingles(leftTokens, 3), shingles(rightTokens, 3));
  return Math.round((0.35 * unigram + 0.4 * bigram + 0.25 * trigram) * 1000) / 1000;
}

export const DEFAULT_SIMILARITY_THRESHOLD = 0.7;
/** Stricter bar when comparing against an existing paper: a variant may be close, a clone may not. */
export const DEFAULT_AVOID_THRESHOLD = 0.9;

export function isNearDuplicate(
  left: string,
  right: string,
  threshold: number = DEFAULT_SIMILARITY_THRESHOLD,
): boolean {
  return stemSimilarity(left, right) >= threshold;
}

/* ------------------------- subject cliché guard ------------------------- */

const DOMAIN_HINTS: Record<Exclude<SubjectDomain, 'general'>, RegExp> = {
  math: /\b(math|mathemat|calculus|algebra|geometry|trigonometr|statistic|probabilit|number theor)/i,
  science: /\b(biolog|chemistr|physic|science|ecolog|anatom|astronom|geolog)/i,
  humanities: /\b(histor|philosoph|ethic|geograph|politic|economic|sociolog|psycholog|anthropolog|religion)/i,
  language: /\b(english|literature|language|linguistic|poetr|shakespeare|spanish|french|hindi|arabic)/i,
  arts: /\b(arts?|music|theatre|theater|dance|design|film|media studies)/i,
  computing: /\b(computer|computing|programming|informatics|coding|software|algorithm)/i,
};

export function subjectDomain(subject: string): SubjectDomain {
  const text = String(subject || '');
  for (const [domain, pattern] of Object.entries(DOMAIN_HINTS) as Array<[Exclude<SubjectDomain, 'general'>, RegExp]>) {
    if (pattern.test(text)) return domain;
  }
  return 'general';
}

interface ClicheRule {
  pattern: RegExp;
  allowed: SubjectDomain[];
  label: string;
}

/**
 * Conservative phrase-level rules. A rule only fires when the question's
 * subject domain is not allowed and the stem carries no hint of the target
 * domain, so a legitimate cross-disciplinary question is never blocked.
 */
const CLICHE_RULES: ClicheRule[] = [
  { pattern: /\brole of (?:the )?value in math/i, allowed: ['math', 'computing'], label: 'role of value in math' },
  { pattern: /\bsolve for x\b/i, allowed: ['math', 'science', 'computing'], label: 'solve for x' },
  { pattern: /\b(?:derivative|integral|quadratic equation|pythagor)/i, allowed: ['math', 'science'], label: 'pure math procedure' },
  { pattern: /\b(?:photosynthesis|mitochondri|molar mass|circuit diagram|free[- ]body)/i, allowed: ['science'], label: 'science procedure' },
  { pattern: /\b(?:shakespeare|hamlet|macbeth)\b/i, allowed: ['language', 'humanities'], label: 'literature reference' },
  { pattern: /\b(?:ethical dilemma|epistemolog|ontolog)\b/i, allowed: ['humanities'], label: 'philosophy reference' },
  { pattern: /\b(?:binary search|linked list|big-o|recursion)/i, allowed: ['computing', 'math'], label: 'computing procedure' },
];

export function findOffSubjectQuestions(
  questions: QuestionLike[],
  subject: string,
): OffSubjectFinding[] {
  const domain = subjectDomain(subject);
  const findings: OffSubjectFinding[] = [];
  questions.forEach((question, index) => {
    const prompt = String(question.prompt || '');
    if (!prompt || question.question_type === 'section' || question.question_type === 'content') return;
    for (const rule of CLICHE_RULES) {
      if (!rule.pattern.test(prompt)) continue;
      if (domain === 'general' || rule.allowed.includes(domain)) continue;
      const targetHint = DOMAIN_HINTS[domain as Exclude<SubjectDomain, 'general'>];
      if (targetHint && targetHint.test(prompt)) continue;
      findings.push({
        index,
        prompt: prompt.slice(0, 180),
        matched: rule.label,
        reason: `This reads like a ${rule.allowed.join('/')} cliché, not a ${subject || domain} question.`,
      });
      break;
    }
  });
  return findings;
}

/* ---------------------------- set operations ---------------------------- */

export function dedupeQuestions<T extends QuestionLike>(
  questions: T[],
  threshold: number = DEFAULT_SIMILARITY_THRESHOLD,
  avoidPrompts: string[] = [],
  avoidThreshold: number = DEFAULT_AVOID_THRESHOLD,
): { kept: T[]; duplicates: DuplicatePair[] } {
  const kept: T[] = [];
  const duplicates: DuplicatePair[] = [];
  const avoid = avoidPrompts.map((prompt) => String(prompt || '')).filter(Boolean);
  questions.forEach((question, index) => {
    const prompt = String(question.prompt || '');
    if (!prompt.trim()) return;
    const historical = avoid.find((existing) => isNearDuplicate(existing, prompt, avoidThreshold));
    if (historical) {
      duplicates.push({
        firstIndex: -1,
        secondIndex: index,
        similarity: stemSimilarity(historical, prompt),
        prompt: prompt.slice(0, 180),
      });
      return;
    }
    let matchIndex = -1;
    let matchScore = 0;
    for (let candidate = 0; candidate < kept.length; candidate += 1) {
      const score = stemSimilarity(kept[candidate].prompt || '', prompt);
      if (score >= threshold && score > matchScore) {
        matchIndex = candidate;
        matchScore = score;
      }
    }
    if (matchIndex >= 0) {
      duplicates.push({ firstIndex: matchIndex, secondIndex: index, similarity: matchScore, prompt: prompt.slice(0, 180) });
      return;
    }
    kept.push(question);
  });
  return { kept, duplicates };
}

export interface EnsureCountResult<T> {
  questions: T[];
  added: T[];
  trimmed: T[];
  duplicates: DuplicatePair[];
}

/**
 * Guarantees exactly `expectedCount` distinct questions.
 *
 * Over-long sets are trimmed from the tail; short sets are topped up by the
 * caller's `fill` callback, which is retried a bounded number of times and
 * rejected whenever it produces a near-duplicate. If a slot cannot be filled
 * the result is short rather than containing a fake duplicate, and the caller
 * can surface that honestly.
 */
export function ensureQuestionCount<T extends QuestionLike>(
  questions: T[],
  expectedCount: number,
  fill?: (index: number, existing: T[]) => T | null,
  options: {
    threshold?: number;
    maxFillAttempts?: number;
    avoidPrompts?: string[];
    avoidThreshold?: number;
  } = {},
): EnsureCountResult<T> {
  const threshold = options.threshold ?? DEFAULT_SIMILARITY_THRESHOLD;
  const maxFillAttempts = Math.max(1, Math.min(8, Math.round(options.maxFillAttempts ?? 4)));
  const target = Math.max(0, Math.round(Number(expectedCount) || 0));
  const avoidPrompts = options.avoidPrompts || [];
  const avoidThreshold = options.avoidThreshold ?? DEFAULT_AVOID_THRESHOLD;
  const { kept, duplicates } = dedupeQuestions(questions, threshold, avoidPrompts, avoidThreshold);
  const trimmed = kept.length > target ? kept.splice(target) : [];
  const added: T[] = [];
  if (fill) {
    let guard = 0;
    while (kept.length < target && guard < target * maxFillAttempts) {
      guard += 1;
      const candidate = fill(kept.length, kept);
      if (!candidate) break;
      const prompt = String(candidate.prompt || '').trim();
      if (!prompt) continue;
      if (kept.some((existing) => isNearDuplicate(existing.prompt || '', prompt, threshold))) continue;
      if (avoidPrompts.some((existing) => isNearDuplicate(existing, prompt, avoidThreshold))) continue;
      kept.push(candidate);
      added.push(candidate);
    }
  }
  return { questions: kept, added, trimmed, duplicates };
}

export function auditPaperIntegrity(
  questions: QuestionLike[],
  options: { expectedCount?: number | null; subject?: string; threshold?: number } = {},
): IntegrityReport {
  const threshold = options.threshold ?? DEFAULT_SIMILARITY_THRESHOLD;
  const duplicates: DuplicatePair[] = [];
  questions.forEach((question, index) => {
    for (let other = 0; other < index; other += 1) {
      const score = stemSimilarity(questions[other].prompt || '', question.prompt || '');
      if (score >= threshold) {
        duplicates.push({
          firstIndex: other,
          secondIndex: index,
          similarity: score,
          prompt: String(question.prompt || '').slice(0, 180),
        });
      }
    }
  });
  const offSubject = findOffSubjectQuestions(questions, options.subject || '');
  const expectedCount = options.expectedCount ?? null;
  const issues: string[] = [];
  if (expectedCount != null && questions.length !== expectedCount) {
    issues.push(`Requested ${expectedCount} questions but generated ${questions.length}.`);
  }
  if (duplicates.length) issues.push(`${duplicates.length} question${duplicates.length === 1 ? '' : 's'} repeat an earlier stem.`);
  if (offSubject.length) issues.push(`${offSubject.length} question${offSubject.length === 1 ? '' : 's'} drift off-subject.`);
  return {
    expectedCount,
    receivedCount: questions.length,
    finalCount: questions.length,
    addedCount: 0,
    trimmedCount: 0,
    duplicates,
    offSubject,
    ok: issues.length === 0,
    issues,
  };
}

/** Prompt fragment shared by every generator so the model is told the hard gates. */
export function originalityGenerationDirective(input: {
  questionCount: number;
  subject: string;
  board: string;
  avoidPrompts?: string[];
}): string {
  const count = Math.max(1, Math.round(Number(input.questionCount) || 1));
  const avoid = (input.avoidPrompts || [])
    .map((prompt) => String(prompt || '').trim())
    .filter(Boolean)
    .slice(0, 12)
    .map((prompt) => `- ${prompt.slice(0, 180)}`);
  return [
    `ORIGINALITY CONTRACT (HARD GATES):`,
    `1. Return EXACTLY ${count} questions. Not ${count - 1}, not ${count + 1}. Count them before answering.`,
    `2. Every question is anchored in a different unfamiliar, human-perspective situation. Never reuse a stem, a scenario or a sentence pattern with only numbers or names swapped.`,
    `3. Stay inside ${input.board} constraints and ${input.subject || 'the stated subject'} domain authenticity. A ${input.subject || 'subject'} paper must never contain a cliché from another subject.`,
    `4. Each stem must require the student to apply knowledge to the new context, not recite a memorised template.`,
    `5. Each mark point must say what earns it in this exact scenario, why the criterion applies, and which alternative methods get partial credit.`,
    ...(avoid.length ? [`6. These stems already exist in the paper or recent history. Do not repeat them or paraphrase them closely:`, ...avoid] : []),
  ].join('\n');
}

export interface PaperSectionLike<Q extends QuestionLike> {
  questions: Q[];
}

export interface PaperLike<Q extends QuestionLike> {
  sections: PaperSectionLike<Q>[];
}

/**
 * Applies every gate to a generated paper and rebuilds its sections.
 *
 * Off-subject stems are removed, near-duplicates are collapsed, and the set is
 * topped up to `expectedCount` from the caller's `fill` pool. Section shape is
 * preserved: each section keeps its original quota where possible and the last
 * section absorbs any overflow.
 */
export function normalizePaperQuestions<Q extends QuestionLike, P extends PaperLike<Q>>(
  paper: P,
  options: {
    expectedCount: number;
    subject?: string;
    threshold?: number;
    avoidPrompts?: string[];
    avoidThreshold?: number;
    fill?: (index: number, existing: Q[]) => Q | null;
  },
): { paper: P; report: IntegrityReport; changed: boolean } {
  const sections = Array.isArray(paper.sections) ? paper.sections : [];
  const sizes = sections.map((section) => (Array.isArray(section.questions) ? section.questions.length : 0));
  const flat = sections.flatMap((section) => (Array.isArray(section.questions) ? section.questions : []));
  const offSubject = findOffSubjectQuestions(flat, options.subject || '');
  const offIndexes = new Set(offSubject.map((finding) => finding.index));
  const filtered = flat.filter((_question, index) => !offIndexes.has(index));

  const enforced = ensureQuestionCount(filtered, options.expectedCount, options.fill, {
    threshold: options.threshold,
    avoidPrompts: options.avoidPrompts,
    avoidThreshold: options.avoidThreshold,
  });

  const total = enforced.questions.length;
  let cursor = 0;
  const rebuiltSections = sections.map((section, index) => {
    const quota =
      index === sections.length - 1 ? total - cursor : Math.min(sizes[index], Math.max(0, total - cursor));
    const questions = enforced.questions.slice(cursor, cursor + quota);
    cursor += questions.length;
    return { ...section, questions };
  });

  const report = auditPaperIntegrity(enforced.questions, {
    expectedCount: options.expectedCount,
    subject: options.subject,
    threshold: options.threshold,
  });
  report.addedCount = enforced.added.length;
  report.trimmedCount = enforced.trimmed.length;
  const changed = offIndexes.size > 0 || enforced.added.length > 0 || enforced.trimmed.length > 0 || enforced.duplicates.length > 0;
  return { paper: { ...paper, sections: rebuiltSections }, report, changed };
}

/** Deterministic human-world anchors used by the offline fallback and fill-in. */
export const SCENARIO_ANCHORS: string[] = [
  'a city bus depot re-planning routes after a bridge closure',
  'a community clinic triaging a sudden queue of patients',
  'a coastal town deciding whether to open a storm shelter',
  'a bakery scaling a recipe for a school fundraiser',
  'a cricket match interrupted by rain and a revised target',
  'a school installing solar panels on a shaded roof',
  'a museum cataloguing a newly donated collection',
  'a water-treatment plant balancing chlorine levels',
  'a debate team preparing for an unfamiliar motion',
  'a farmer comparing soil across two neighbouring fields',
  'a library deciding how to shelve a growing collection',
  'a delivery company re-routing parcels during a heat wave',
  'a theatre lighting crew budgeting power for a new rig',
  'a student council allocating a limited budget across clubs',
  'a hospital pharmacy checking a dosage chart',
  'a national park estimating visitor capacity on a holiday',
  'a newsroom fact-checking a viral statistic',
  'a robotics club tuning a line-following robot',
  'a market trader planning stock for a festival week',
  'a weather station comparing two years of rainfall records',
];

export function scenarioAnchor(subject: string, index: number): string {
  const seedText = String(subject || 'topic');
  let hash = 0x811c9dc5;
  for (let cursor = 0; cursor < seedText.length; cursor += 1) {
    hash ^= seedText.charCodeAt(cursor);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  // The subject fixes the starting point; the index rotates it so adjacent
  // questions in one paper can never share an anchor.
  const offset = (hash + Math.max(0, Math.round(index))) % SCENARIO_ANCHORS.length;
  return SCENARIO_ANCHORS[offset];
}
