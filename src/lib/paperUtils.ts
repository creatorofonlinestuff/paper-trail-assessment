export interface CriterionOption {
  id: string;
  name: string;
  max_level?: number;
  descriptor?: string;
}

export interface QuestionCriterionLink {
  criterion_id: string;
  max_marks: number;
}

export interface ReferenceFileItem {
  name: string;
  mime: string;
  data_url: string;
  text_excerpt?: string;
}

export interface ParsedQuestion {
  id?: string;
  label: string;
  prompt: string;
  source: string;
  image_data_url?: string;
  video_data_url?: string;
  geogebra_config?: string;
  reference_files?: ReferenceFileItem[];
  question_type:
    | 'section'
    | 'content'
    | 'long'
    | 'short'
    | 'fill_blank'
    | 'multiple_choice'
    | 'multiple_select'
    | 'true_false'
    | 'numeric'
    | 'geogebra_graph'
    | 'calculation_sci'
    | 'multimedia_response';
  marks: number;
  options: string[];
  criteria: QuestionCriterionLink[];
  answer_key?: string;
  explanation?: string;
}

export function isGradableQuestion(
  question: { question_type?: string | null; questionType?: string | null } | string | null | undefined,
): boolean {
  const kind =
    typeof question === 'string'
      ? question
      : String(question?.question_type || question?.questionType || 'long');
  return kind !== 'section' && kind !== 'content';
}

export type PaletteId =
  | 'roseberry-mint'
  | 'citron-mint'
  | 'linen-navy'
  | 'iris-obsidian'
  | 'slate-amber'
  | 'terracotta-sage'
  | 'cobalt-chalk'
  | 'emerald-charcoal'
  | 'espresso-gold'
  | 'nordic-midnight';

export interface PaletteOption {
  id: PaletteId;
  name: string;
  subtitle: string;
  swatches: [string, string, string, string];
}

export const USER_PALETTES: PaletteOption[] = [
  {
    id: 'roseberry-mint',
    name: 'Roseberry Mint',
    subtitle: 'Mint · Berry · Blush · Espresso',
    swatches: ['#76C6A7', '#22020E', '#BE0A4F', '#FDDDE9'],
  },
  {
    id: 'citron-mint',
    name: 'Citron Mint',
    subtitle: 'Olive · Ochre · Glacier · Emerald',
    swatches: ['#96A749', '#CF9826', '#7CEFCA', '#1AD99B'],
  },
  {
    id: 'linen-navy',
    name: 'Linen & Navy',
    subtitle: 'Linen · Lime · Olive · Deep Navy',
    swatches: ['#DEC9B5', '#C2F292', '#B5B569', '#101A47'],
  },
  {
    id: 'slate-amber',
    name: 'Slate & Amber',
    subtitle: 'Paper Slate · Ink · Copper Amber',
    swatches: ['#F8FAFC', '#0F172A', '#B45309', '#FEF3C7'],
  },
  {
    id: 'terracotta-sage',
    name: 'Terracotta & Sage',
    subtitle: 'Studio Cream · Forest · Burnt Clay',
    swatches: ['#FAF6F2', '#1E352F', '#B8442A', '#E6F0EC'],
  },
  {
    id: 'cobalt-chalk',
    name: 'Cobalt & Chalk',
    subtitle: 'Crisp Chalk · Midnight · Swiss Blue',
    swatches: ['#F7F9FC', '#0F172A', '#1D4ED8', '#DBEAFE'],
  },
  {
    id: 'iris-obsidian',
    name: 'Iris Obsidian (Dark)',
    subtitle: 'Iris · Lavender · Obsidian · Clay',
    swatches: ['#7664EE', '#DFDAFB', '#0A0529', '#7F392E'],
  },
  {
    id: 'emerald-charcoal',
    name: 'Emerald Charcoal (Dark)',
    subtitle: 'Charcoal Moss · Pine · Mint Emerald',
    swatches: ['#0B1311', '#111D1A', '#22C58B', '#D1FAE5'],
  },
  {
    id: 'espresso-gold',
    name: 'Espresso & Gold (Dark)',
    subtitle: 'Deep Espresso · Cocoa · Warm Gold',
    swatches: ['#14100E', '#261D19', '#E5A93C', '#FAF3E8'],
  },
  {
    id: 'nordic-midnight',
    name: 'Nordic Midnight (Dark)',
    subtitle: 'Midnight Navy · Steel · Glacier Blue',
    swatches: ['#0D131F', '#141D2E', '#38BDF8', '#E0F2FE'],
  },
];

export function safeLockdownUrl(value = ''): string {
  try {
    const url = new URL(value.trim());
    return ['https:', 'seb:', 'sebs:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

export const IB_EXAM_STAKES = [
  'Practice',
  'FA',
  'SA',
  'Term End',
  'Final Exam',
] as const;

export type IbExamStakes = (typeof IB_EXAM_STAKES)[number];

export const CURRICULUM_BOARDS = [
  'IB',
  'Cambridge',
  'CBSE',
  'Universal',
] as const;

export type CurriculumBoard = (typeof CURRICULUM_BOARDS)[number];

export const IB_PROGRAMMES = [
  'MYP 1–3',
  'MYP 4–5',
  'IB DP SL',
  'IB DP HL',
  'Cambridge IGCSE / O-Level',
  'Cambridge AS & A-Level',
  'CBSE Class 10 Board',
  'CBSE Class 12 Board',
  'PYP',
] as const;

export const IB_GLOBAL_CONTEXTS = [
  'Identities and relationships',
  'Orientation in space and time',
  'Personal and cultural expression',
  'Scientific and technical innovation',
  'Globalization and sustainability',
  'Fairness and development',
] as const;

export const ULTRA_STRICT_EXAMINER_PROMPT = `Grade at MAXIMUM CHIEF-EXAMINER STRICTNESS (zero grade inflation, zero benefit of the doubt, zero sympathy marks):
1. Strict Board Markscheme Gate: Only award marks for EXPLICIT, VERIFIABLE markscheme points written on the page. Implied, vague, or partially hinted ideas earn ZERO credit.
2. Command-Term & Method-Accuracy Enforcement:
   - IB (MYP/DP): Failure to execute the exact command term (e.g. writing a narrative/definition on an "Analyse", "Evaluate", "Compare and contrast", or "To what extent" question) caps marks rigidly in the lowest descriptor band (<= 25%).
   - Cambridge (IGCSE / AS / A-Level): Apply strict M1 (method), A1 (accuracy), B1 (independent), and E1 (explanation) separation. Correct answer with missing/wrong working loses M-marks; sign errors, premature rounding, wrong significant figures, or missing physical units lose A-marks immediately. State/Describe gets zero marks without exact scientific/technical keywords.
   - CBSE (Class 10 / 12): Apply strict Board Marking Scheme value-point rules and step-marking. Missing formula statement, wrong substitution, missing S.I. unit, or omitting mandatory NCERT key terms deducts exact step-marks immediately.
3. No "Buzzword Soup" Credit: Listing keywords without demonstrating causal mechanism, mathematical proof, or source data citation is capped at 0–1 marks. Repeating the question stem earns 0 marks.
4. Zero Generic Praise: Never write flattering filler ("Good effort", "Great start", "You tried"). Address ONLY this specific question and student response, quote the flawed or missing segment, explain why marks were deducted under official examiner standards, and state the exact required point.`;

export const BRUTAL_IB_EXAMINER_PROMPT = `Grade as a senior IB Chief Examiner applying official IB markscheme & command-term discipline with zero fluff or unearned sympathy:
1. Command-term audit first: verify whether the student actually executed the command term ("Outline", "Explain", "Analyse", "Evaluate", "To what extent"). Giving only definitions or summary on an "Analyse" or "Evaluate" prompt caps the score in Band 1–2 or 3–4.
2. Evidence & precision: penalize vague generalizations, missing quantitative/source citations, and unsubstantiated assertions. Only award top-band marks (7–8 or full criterion marks) when explicit reasoning, counter-perspectives, and accurate terminology are demonstrated.
3. No filler praise: speak directly to this specific question and answer (never say "this assessment asks" when grading one question). Cite the exact gap preventing the next mark band and give one sharp concrete correction.`;

export const IB_LANG_LIT_STRICT_RUBRIC = `IB LANGUAGE & LITERATURE ZERO-LENIENCE CHIEF EXAMINER RUBRIC (Criterion A/B/C/D):
- Criterion A (Knowledge, understanding & interpretation — ZERO PLOT-SUMMARY INFLATION): Retelling plot or stating obvious surface themes earns MAX Band 1–2 (<= 25% of criterion). Award Band 5–6 ONLY with nuanced, non-obvious textual interpretation anchored by precise embedded quotations. Award Band 7–8 ONLY for perceptive, sustained conceptual insight into deeper implications.
- Criterion B (Analysis & evaluation — MANDATORY AUTHORIAL CHOICES): Naming literary devices ("uses imagery/metaphor") without analyzing HOW specific lexical, structural, syntactical, or visual/stylistic choices shape meaning/effect on the reader earns MAX Band 1–2. Band 5+ requires evaluative analysis of multiple distinct authorial techniques working together.
- Criterion C (Focus & organization): Rambling, unstructured paragraphs, missing thesis line-of-inquiry, or weak transitions cap Criterion C at Band 3–4.
- Criterion D (Language & register): Informal phrasing, imprecise literary metalanguage, or mechanical errors prevent Band 7–8. Command terms ("Analyse", "Evaluate", "Compare and contrast", "To what extent") MUST be executed from paragraph 1.`;

export function isIbLangLitContext(subject = '', programme = '', prompt = ''): boolean {
  const hay = `${subject} ${programme} ${prompt}`.toLowerCase();
  return (
    /\blang(uage)?\s*(&|and)?\s*lit(erature)?\b/.test(hay) ||
    /\benglish\s+(a|lit|lang)\b/.test(hay) ||
    /\b(criterion\s*[abcd]|stylistic|authorial\s+choice|literary\s+device|global\s+issue|unseen\s+text)\b/.test(hay)
  );
}

export const BUILT_IN_GRADING_PRESETS: Array<{
  id: string;
  title: string;
  board?: CurriculumBoard;
  strictness?: 'ultra_strict' | 'brutal_ib' | 'balanced';
  prompt_text: string;
}> = [
  {
    id: '__preset_ultra_strict__',
    title: 'Zero-Mercy Chief Examiner (100% Strict — IB / Cambridge / CBSE)',
    board: 'Universal',
    strictness: 'ultra_strict',
    prompt_text: ULTRA_STRICT_EXAMINER_PROMPT,
  },
  {
    id: '__preset_ib_langlit_strict__',
    title: 'IB Language & Literature Chief Examiner (Zero-Lenience A/B/C/D)',
    board: 'IB',
    strictness: 'ultra_strict',
    prompt_text: IB_LANG_LIT_STRICT_RUBRIC,
  },
  {
    id: '__preset_brutal_ib__',
    title: 'IB Chief Examiner (Brutal Zero-Fluff)',
    board: 'IB',
    strictness: 'brutal_ib',
    prompt_text: BRUTAL_IB_EXAMINER_PROMPT,
  },
  {
    id: '__preset_cambridge_strict__',
    title: 'Cambridge IGCSE / A-Level Strict Marker (M1 / A1 / B1)',
    board: 'Cambridge',
    strictness: 'ultra_strict',
    prompt_text:
      'Mark strictly to Cambridge Assessment International Education (CAIE) IGCSE/AS/A-Level markscheme rules. Separate Method (M), Accuracy (A), and Independent (B) marks strictly. Penalize missing units, incorrect significant figures (must be 3 s.f. unless stated), wrong signs, or imprecise scientific terminology. Zero marks for vague everyday phrasing where exact Cambridge syllabus terms are required.',
  },
  {
    id: '__preset_cbse_strict__',
    title: 'CBSE Board Strict Step-Marker (Value Points & Units)',
    board: 'CBSE',
    strictness: 'ultra_strict',
    prompt_text:
      'Mark strictly to official CBSE Board Examination Marking Scheme value-points and step-marking rules. Deduct 0.5–1 mark for missing formula statement, wrong substitution, missing S.I. units, missing diagram/direction labels, or missing NCERT keyword definitions. Award full marks ONLY when every mandatory value point is explicitly stated.',
  },
  {
    id: '__preset_diagnostic_ib__',
    title: 'Formative Diagnostic Coach (Structured Feedback)',
    board: 'IB',
    strictness: 'balanced',
    prompt_text:
      'Evaluate using clear criterion band descriptors. Credit valid conceptual understanding clearly, pinpoint the exact command-term or evidence omission holding the response back, and propose one concrete step to reach full marks.',
  },
];

export const TIMED_ALERT_THRESHOLDS = [600, 300, 120, 60] as const;

export function parseUrlAssessmentCode(search = ''): string {
  try {
    const params = new URLSearchParams(String(search || ''));
    const raw = params.get('code') || params.get('join') || '';
    return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
  } catch {
    return '';
  }
}

export interface ProctorLockState {
  locked: boolean;
  warningsRemaining: number;
  severity: 'clear' | 'caution' | 'locked';
}

export function computeProctorLockState(params: {
  focusLockEnabled?: boolean;
  maxFocusWarnings?: number;
  focusLossCount?: number;
  proctorLocked?: boolean;
}): ProctorLockState {
  const focusLockEnabled = params.focusLockEnabled !== false;
  const maxWarnings = Math.max(1, Math.min(20, Number(params.maxFocusWarnings ?? 3)));
  const count = Math.max(0, Number(params.focusLossCount ?? 0));
  const locked = Boolean(params.proctorLocked) || (focusLockEnabled && count >= maxWarnings);
  const warningsRemaining = Math.max(0, maxWarnings - count);
  const severity: ProctorLockState['severity'] = locked
    ? 'locked'
    : count > 0
      ? 'caution'
      : 'clear';
  return { locked, warningsRemaining, severity };
}

export function makeCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => chars[byte % chars.length]).join('');
}

export function answerText(answer: unknown): string {
  if (answer == null || answer === '') return 'No response';
  if (Array.isArray(answer)) return answer.length ? answer.join(', ') : 'No response';
  if (typeof answer === 'object') return JSON.stringify(answer);
  return String(answer);
}

export function hasNonEmptyAnswer(answer: unknown): boolean {
  if (answer == null) return false;
  if (Array.isArray(answer)) return answer.length > 0;
  return String(answer).trim() !== '';
}

export function cleanSearchSnippet(value = ''): string {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parsePaper(text: string, criteria: CriterionOption[] = []): ParsedQuestion[] {
  const lines = text.replace(/\r/g, '').split('\n');
  const start = /^\s*((?:question\s*)?\d+(?:\.\d+)*(?:[.)])?|\([a-zivx]+\)|[a-zivx][.)])\s+(.+)$/i;
  const sectionHeading = /^\s*question\s+\d+(?:\.\d+)*\s*[—–:-]\s*(.+)$/i;
  const parsed: ParsedQuestion[] = [];
  const preamble: string[] = [];
  let current: ParsedQuestion | null = null;
  let pendingSection = '';

  const cleanPrompt = (value: string) =>
    value
      .replace(/^\s*[—–:-]\s*/, '')
      .replace(/^(?:criterion\s+[A-D](?:\s*[|,&]\s*criterion\s+[A-D])*\s*[—–:-]\s*)+/i, '')
      .trim();

  const detectedCriteria = (value: string) => {
    const labels = [...value.matchAll(/\bcriterion\s+([A-D])\b/gi)].map((match) => match[1].toLowerCase());
    return [...new Set(labels)]
      .map((label) => criteria.find((item) => item.name.toLowerCase().includes('criterion ' + label)))
      .filter((item): item is CriterionOption => Boolean(item));
  };

  const addMarks = (question: ParsedQuestion, value: string) => {
    const mark = value.match(
      /(?:\[(\d+(?:\.\d+)?)\s*(?:marks?|pts?)\]|\((\d+(?:\.\d+)?)\s*(?:marks?|pts?)\)|\/\s*(\d+(?:\.\d+)?)|\bout of\s+(\d+(?:\.\d+)?))/i,
    );
    if (!mark) return value;
    question.marks = Number(mark[1] || mark[2] || mark[3] || mark[4]);
    if (question.criteria.length === 1) question.criteria[0].max_marks = question.marks;
    return value.replace(mark[0], '').trim();
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const heading = line.match(sectionHeading);
    if (heading) {
      pendingSection = heading[1].trim();
      continue;
    }
    const found = line.match(start);
    const option = line.match(/^\s*([A-H])[.)]\s+(.+)$/i);
    if (found) {
      if (option && current && !/^\s*(?:question\s*)?\d/i.test(line)) {
        current.options.push(option[2]);
        current.question_type = 'multiple_choice';
        continue;
      }
      current = {
        label: found[1].replace(/^question\s*/i, ''),
        prompt: cleanPrompt(found[2]),
        source: pendingSection ? 'Section: ' + pendingSection : '',
        question_type: 'long',
        marks: 1,
        options: [],
        criteria: [],
      };
      const matchedCriteria = detectedCriteria(found[2]);
      if (matchedCriteria.length === 1) {
        current.criteria = [{ criterion_id: matchedCriteria[0].id, max_marks: current.marks }];
      }
      current.prompt = addMarks(current, current.prompt);
      pendingSection = '';
      parsed.push(current);
    } else if (current) {
      if (option) {
        current.options.push(option[2]);
        current.question_type = 'multiple_choice';
        continue;
      }
      current.prompt += (current.prompt ? '\n' : '') + line;
      current.prompt = addMarks(current, current.prompt);
    } else if (line.trim()) {
      preamble.push(line);
    }
  }

  if (!parsed.length) {
    const blocks = text
      .split(/\n\s*\n/)
      .map((part) => part.trim())
      .filter(Boolean);
    return blocks.map((prompt, index) => ({
      label: String(index + 1),
      prompt,
      source: '',
      question_type: 'long',
      marks: 1,
      options: [],
      criteria: [],
    }));
  }

  if (preamble.length) {
    parsed[0].source = [preamble.join('\n'), parsed[0].source].filter(Boolean).join('\n\n');
  }
  return parsed;
}

export function normalizeQuestionRowsForUpsert(
  assessmentId: string,
  questions: ParsedQuestion[],
  makeId: () => string = () => crypto.randomUUID(),
) {
  return questions.map((question, index) => {
    const gradable = isGradableQuestion(question);
    const defaultLabel =
      question.question_type === 'section'
        ? `Section ${index + 1}`
        : question.question_type === 'content'
          ? ''
          : String(index + 1);
    return {
      id: question.id || makeId(),
      assessment_id: assessmentId,
      position: index,
      label: question.label !== undefined ? question.label : defaultLabel,
      prompt: question.prompt.trim(),
      source: question.source || '',
      image_data_url: question.image_data_url || '',
      video_data_url: question.video_data_url || '',
      geogebra_config: question.geogebra_config || '',
      reference_files: Array.isArray(question.reference_files) ? question.reference_files : [],
      question_type: question.question_type || 'long',
      options: gradable ? question.options || [] : [],
      marks: gradable ? Number(question.marks || 0) : 0,
    };
  });
}

export function answerMatchesKey(question: {
  answer_key?: string | null;
  answer?: unknown;
  question_type?: string;
}): boolean | null {
  if (!question.answer_key?.trim()) return null;
  const answer = question.answer;
  const key = question.answer_key.trim();
  if (
    question.question_type === 'multiple_choice' ||
    question.question_type === 'true_false' ||
    question.question_type === 'fill_blank'
  ) {
    return String(answer ?? '').trim().toLocaleLowerCase() === key.toLocaleLowerCase();
  }
  if (question.question_type === 'numeric') {
    const actual = Number(answer);
    const expected = Number(key);
    return Number.isFinite(actual) && Number.isFinite(expected) && Math.abs(actual - expected) < 0.000001;
  }
  if (question.question_type === 'multiple_select') {
    const expected = key.startsWith('[')
      ? (() => {
          try {
            return JSON.parse(key);
          } catch {
            return [];
          }
        })()
      : key
          .split(/[;|]/)
          .map((item) => item.trim())
          .filter(Boolean);
    const actual = Array.isArray(answer) ? answer : [];
    return (
      expected.length > 0 &&
      expected.map(String).sort().join('\u0000').toLocaleLowerCase() ===
        actual.map(String).sort().join('\u0000').toLocaleLowerCase()
    );
  }
  return null;
}

export function buildAssessmentSavePayload(params: {
  ownerId: string;
  practiceOnly: boolean;
  form: Record<string, unknown>;
}) {
  const { ownerId, practiceOnly, form } = params;
  const multipleAttempts = practiceOnly ? true : Boolean(form.multiple_attempts);
  const attemptLimit = practiceOnly
    ? 0
    : multipleAttempts
      ? Number(form.attempt_limit ?? 0)
      : 1;

  return {
    owner_id: ownerId,
    subject_id: practiceOnly ? null : form.subject_id || null,
    subject_label: practiceOnly ? String(form.subject_label || '').trim() : '',
    title: String(form.title || '').trim(),
    topic: String(form.topic || ''),
    grade: String(form.grade || ''),
    instructions: String(form.instructions || ''),
    duration_minutes: Number(form.duration_minutes || 60),
    status: String(form.status || 'draft'),
    practice_only: practiceOnly,
    multiple_attempts: multipleAttempts,
    attempt_limit: attemptLimit,
    resume_allowed: practiceOnly ? true : Boolean(form.resume_allowed),
    auto_submit: Boolean(form.auto_submit),
    results_published: practiceOnly ? false : Boolean(form.results_published),
    reveal_responses: practiceOnly ? false : Boolean(form.reveal_responses),
    reveal_marks: practiceOnly ? false : Boolean(form.reveal_marks),
    reveal_feedback: practiceOnly ? false : Boolean(form.reveal_feedback),
    allow_peer_viewing: Boolean(form.allow_peer_viewing),
    allow_peer_grading: Boolean(form.allow_peer_grading),
    peer_anonymize: form.peer_anonymize === undefined ? true : Boolean(form.peer_anonymize),
    delivery_mode: practiceOnly ? 'browser' : String(form.delivery_mode || 'browser'),
    lockdown_url: practiceOnly ? null : safeLockdownUrl(String(form.lockdown_url || '')) || null,
    seb_browser_exam_key: practiceOnly ? '' : String(form.seb_browser_exam_key || '').trim(),
    seb_config_key_hash: practiceOnly ? '' : String(form.seb_config_key_hash || '').trim(),
    seb_require_hash: practiceOnly ? false : Boolean(form.seb_require_hash),
    seb_quit_password: practiceOnly ? '' : String(form.seb_quit_password || ''),
    exam_stakes: String(form.exam_stakes || 'FA'),
    weight_percent: Math.max(0, Math.min(100, Number(form.weight_percent ?? 100))),
    scheduled_start_at: form.scheduled_start_at ? String(form.scheduled_start_at) : null,
    reference_files: Array.isArray(form.reference_files) ? form.reference_files : [],
    global_context: String(form.global_context || '').trim(),
    ib_programme: String(form.ib_programme || 'MYP 4–5'),
    school_profile: String(form.school_profile || '').trim(),
    focus_lock_enabled: practiceOnly ? false : form.focus_lock_enabled === undefined ? true : Boolean(form.focus_lock_enabled),
    max_focus_warnings: Math.max(1, Math.min(20, Number(form.max_focus_warnings ?? 3))),
    block_clipboard: practiceOnly ? false : form.block_clipboard === undefined ? true : Boolean(form.block_clipboard),
  };
}

export type AttemptLifecycleState = 'joined' | 'in_progress' | 'time_up' | 'submitted';

export function computeAttemptLifecycleState(
  attempt: { status?: string | null; ends_at?: string | null; endsAt?: string | null } | null | undefined,
  nowMs: number = Date.now(),
): AttemptLifecycleState {
  if (!attempt) return 'joined';
  if (attempt.status === 'submitted') return 'submitted';
  if (attempt.status === 'joined') return 'joined';
  const endsRaw = attempt.ends_at ?? attempt.endsAt ?? '';
  const endsMs = endsRaw ? new Date(endsRaw).getTime() : NaN;
  if (Number.isFinite(endsMs) && endsMs <= nowMs) {
    return 'time_up';
  }
  return 'in_progress';
}

export function computeExtendedDeadline(endsAt: string | Date, nowMs: number, extraMinutes: number): Date {
  const baseMs = Math.max(nowMs, new Date(endsAt).getTime() || 0);
  const clampedMins = Math.max(1, Math.min(120, Math.round(Number(extraMinutes) || 0)));
  return new Date(baseMs + clampedMins * 60000);
}

export function cleanSingleQuestionFeedback(text = ''): string {
  return String(text || '')
    .replace(/\b(this|the)\s+(whole\s+)?assessment\s+asks\b/gi, 'this question asks')
    .replace(/\bacross\s+this\s+assessment\b/gi, 'in this answer')
    .replace(/\bin\s+this\s+(test|paper)\s+overall\b/gi, 'in this response')
    .replace(/\b(Feed Up|Feed Back|Feed Forward)\s*:\s*/gi, '')
    .trim();
}

/* ---------- AssessPrep-Style Horizontal Grading Matrix & Safe CSV Export ---------- */

export interface MatrixCell {
  questionId: string;
  label: string;
  maxMarks: number;
  marksAwarded: number | null;
  status: 'graded' | 'answered' | 'blank' | 'not_assigned';
  answer: unknown;
  feedback: string;
  flagged: boolean;
  criterionMarks: Record<string, number>;
  peerReviewCount?: number;
  peerAvgMarks?: number | null;
}

export interface MatrixRow {
  attemptId: string;
  studentId: string;
  studentName: string;
  status: string;
  startedAt: string;
  submittedAt: string | null;
  endsAt: string;
  extraTimeMinutes: number;
  isPublished: boolean;
  totalAwarded: number;
  maxMarks: number;
  percent: number;
  gradedCount: number;
  assignedCount: number;
  cells: MatrixCell[];
}

export function buildGradingMatrix(params: {
  assessment: { results_published?: boolean } | null | undefined;
  questions: Array<any>;
  attempts: Array<any>;
  responses: Array<any>;
  grades?: Array<any>;
  peerReviews?: Array<any>;
}): { questions: Array<any>; rows: MatrixRow[] } {
  const { assessment, questions, attempts, responses, grades = [], peerReviews = [] } = params;
  const sortedQuestions = [...questions]
    .filter((q) => isGradableQuestion(q))
    .sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));

  const rows: MatrixRow[] = attempts
    .filter((attempt) => attempt.status !== 'joined')
    .map((attempt) => {
    const assignedSet = Array.isArray(attempt.question_ids) ? new Set<string>(attempt.question_ids) : null;
    let totalAwarded = 0;
    let maxMarks = 0;
    let gradedCount = 0;
    let assignedCount = 0;

    const cells: MatrixCell[] = sortedQuestions.map((question, idx) => {
      const label = String(question.label || idx + 1);
      const qMax = Number(question.marks ?? 0);
      if (assignedSet && !assignedSet.has(question.id)) {
        return {
          questionId: question.id,
          label,
          maxMarks: qMax,
          marksAwarded: null,
          status: 'not_assigned',
          answer: null,
          feedback: '',
          flagged: false,
          criterionMarks: {},
          peerReviewCount: 0,
          peerAvgMarks: null,
        };
      }

      assignedCount += 1;
      maxMarks += qMax;

      const resp = responses.find((r) => r.attempt_id === attempt.id && r.question_id === question.id);
      const gradeRow = grades.find((g) => g.attempt_id === attempt.id && g.question_id === question.id);
      const cellPeers = peerReviews.filter((p) => p.attempt_id === attempt.id && p.question_id === question.id);

      const rawMarks =
        gradeRow?.marks_awarded != null
          ? Number(gradeRow.marks_awarded)
          : resp?.marks_awarded != null
            ? Number(resp.marks_awarded)
            : null;

      const criterionMarks = (gradeRow?.criterion_marks ?? resp?.criterion_marks ?? {}) as Record<string, number>;
      const feedback = String(gradeRow?.feedback ?? resp?.feedback ?? '');
      const answer = resp?.answer ?? null;
      const answered = hasNonEmptyAnswer(answer);
      const isGraded = rawMarks !== null && Number.isFinite(rawMarks);

      if (isGraded) {
        totalAwarded += rawMarks;
        gradedCount += 1;
      }

      const peerAvgMarks = cellPeers.length
        ? Number((cellPeers.reduce((s, p) => s + Number(p.marks_awarded || 0), 0) / cellPeers.length).toFixed(2))
        : null;

      const status: MatrixCell['status'] = isGraded ? 'graded' : answered ? 'answered' : 'blank';

      return {
        questionId: question.id,
        label,
        maxMarks: qMax,
        marksAwarded: isGraded ? rawMarks : null,
        status,
        answer,
        feedback,
        flagged: Boolean(resp?.flagged),
        criterionMarks,
        peerReviewCount: cellPeers.length,
        peerAvgMarks,
      };
    });

    const isPublished =
      attempt.result_visibility_override === 'published' ||
      (attempt.result_visibility_override !== 'hidden' && Boolean(assessment?.results_published));

    const percent = maxMarks > 0 ? Math.round((totalAwarded / maxMarks) * 100) : 0;

    return {
      attemptId: attempt.id,
      studentId: attempt.student_id,
      studentName: attempt.student?.display_name || 'Student',
      status: attempt.status || 'in_progress',
      startedAt: attempt.started_at || '',
      submittedAt: attempt.submitted_at || null,
      endsAt: attempt.ends_at || '',
      extraTimeMinutes: Number(attempt.extra_time_minutes ?? 0),
      isPublished,
      totalAwarded: Number(totalAwarded.toFixed(2)),
      maxMarks: Number(maxMarks.toFixed(2)),
      percent,
      gradedCount,
      assignedCount,
      cells,
    };
  });

  return { questions: sortedQuestions, rows };
}

export function sanitizeCsvCell(value: unknown): string {
  const raw = value == null ? '' : String(value);
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? "'" + raw : raw;
  return '"' + neutralized.replace(/"/g, '""') + '"';
}

export function buildResponsesCsv(params: {
  assessmentTitle: string;
  questions: Array<any>;
  attempts: Array<any>;
  responses: Array<any>;
  grades?: Array<any>;
  includeMarks?: boolean;
}): string {
  const { assessmentTitle, questions, attempts, responses, grades = [], includeMarks = true } = params;
  const sortedQuestions = [...questions]
    .filter((q) => isGradableQuestion(q))
    .sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));

  const header = [
    'Student',
    'Assessment',
    'Submitted at',
    'Question',
    'Question text',
    'Response',
    ...(includeMarks ? ['Marks awarded', 'Maximum marks', 'Feedback'] : []),
  ];

  const rows: unknown[][] = [header];

  for (const attempt of attempts) {
    if (attempt.status === 'joined') continue;
    const visibleQs = sortedQuestions.filter(
      (q) => !Array.isArray(attempt.question_ids) || attempt.question_ids.includes(q.id),
    );
    for (let idx = 0; idx < visibleQs.length; idx += 1) {
      const question = visibleQs[idx];
      const resp = responses.find((r) => r.attempt_id === attempt.id && r.question_id === question.id);
      const gradeRow = grades.find((g) => g.attempt_id === attempt.id && g.question_id === question.id);
      const marksAwarded =
        gradeRow?.marks_awarded != null
          ? gradeRow.marks_awarded
          : resp?.marks_awarded != null
            ? resp.marks_awarded
            : '';
      const feedback = gradeRow?.feedback ?? resp?.feedback ?? '';

      rows.push([
        attempt.student?.display_name || 'Student',
        assessmentTitle || '',
        attempt.submitted_at || '',
        question.label || String((question.position ?? idx) + 1),
        question.prompt || '',
        answerText(resp?.answer),
        ...(includeMarks ? [marksAwarded, question.marks ?? 0, feedback] : []),
      ]);
    }
  }

  return rows.map((row) => row.map(sanitizeCsvCell).join(',')).join('\r\n');
}

/* ---------- Zero-Trust Exam Helpers & Bulk Export ---------- */

export function sanitizeQuestionForStudent<T extends Record<string, any>>(question: T) {
  const {
    answer_key: _ak,
    answerKey: _akCamel,
    explanation: _exp,
    ...safe
  } = question;
  return safe;
}

export function gradeObjectiveResponse(params: {
  questionType?: string;
  answerKey?: string | null;
  answer: unknown;
  maxMarks: number;
}): { autoGraded: boolean; isCorrect: boolean | null; marksAwarded: number | null } {
  const maxMarks = Math.max(0, Number(params.maxMarks || 0));
  const outcome = answerMatchesKey({
    question_type: params.questionType,
    answer_key: params.answerKey,
    answer: params.answer,
  });
  if (outcome === null) {
    return { autoGraded: false, isCorrect: null, marksAwarded: null };
  }
  return {
    autoGraded: true,
    isCorrect: outcome,
    marksAwarded: outcome ? maxMarks : 0,
  };
}

export interface BulkExportPaperItem {
  paper: Record<string, any>;
  questions: Array<Record<string, any>>;
  totalMarks: number;
  questionCount: number;
}

export function prepareBulkExportPapers(
  items: Array<{ paper: Record<string, any>; questions: Array<Record<string, any>> }>,
): BulkExportPaperItem[] {
  return items.map(({ paper, questions }) => {
    const sorted = [...(questions || [])].sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));
    const gradables = sorted.filter((q) => isGradableQuestion(q));
    const totalMarks = gradables.reduce((sum, q) => sum + Number(q.marks || 0), 0);
    return {
      paper,
      questions: sorted,
      totalMarks: Number(totalMarks.toFixed(2)),
      questionCount: gradables.length,
    };
  });
}

/* ---------- Scheduled Start Redaction, Section Tabs, Connectivity & Debounce ---------- */

export function formatCountdownHms(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function redactPreviewForScheduledTest<T extends Record<string, any>>(
  preview: T,
  nowMs: number = Date.now(),
): T & {
  is_scheduled_locked: boolean;
  starts_in_seconds: number;
  questions_concealed: boolean;
} {
  const rawStart = preview?.scheduled_start_at ?? preview?.scheduledStartAt ?? null;
  const startMs = rawStart ? new Date(rawStart).getTime() : NaN;
  const locked = Number.isFinite(startMs) && startMs > nowMs;
  const startsInSeconds = locked ? Math.max(0, Math.ceil((startMs - nowMs) / 1000)) : 0;

  if (!locked) {
    return {
      ...preview,
      is_scheduled_locked: false,
      starts_in_seconds: 0,
      questions_concealed: false,
    };
  }

  return {
    ...preview,
    question_count: null,
    total_marks: null,
    instructions: '',
    is_scheduled_locked: true,
    starts_in_seconds: startsInSeconds,
    questions_concealed: true,
  };
}

export interface PaperSectionTab {
  id: string;
  label: string;
  title: string;
  firstIndex: number;
  itemIndices: number[];
  gradableCount: number;
}

export function extractPaperSections(questions: Array<Record<string, any>>): PaperSectionTab[] {
  const items = Array.isArray(questions) ? questions : [];
  if (!items.length) return [];

  const hasSectionRow = items.some((q) => String(q?.question_type || q?.questionType) === 'section');
  if (!hasSectionRow) {
    return [
      {
        id: 'sec-all',
        label: 'All Items',
        title: 'Main Paper',
        firstIndex: 0,
        itemIndices: items.map((_, idx) => idx),
        gradableCount: items.filter((q) => isGradableQuestion(q)).length,
      },
    ];
  }

  const tabs: PaperSectionTab[] = [];
  let current: PaperSectionTab | null = null;

  items.forEach((q, idx) => {
    const qType = String(q?.question_type || q?.questionType || 'long');
    if (qType === 'section') {
      current = {
        id: String(q.id || `sec-${idx}`),
        label: String(q.label || `Section ${tabs.length + 1}`),
        title: String(q.prompt || q.label || `Section ${tabs.length + 1}`).slice(0, 64),
        firstIndex: idx,
        itemIndices: [idx],
        gradableCount: 0,
      };
      tabs.push(current);
      return;
    }

    if (!current) {
      current = {
        id: 'sec-intro',
        label: 'Part 1',
        title: 'Opening Questions',
        firstIndex: idx,
        itemIndices: [],
        gradableCount: 0,
      };
      tabs.push(current);
    }
    current.itemIndices.push(idx);
    if (isGradableQuestion({ question_type: qType })) {
      current.gradableCount += 1;
    }
  });

  return tabs;
}

export type ExamConnectivityLabel = 'Online' | 'Offline' | 'Syncing';

export function computeExamConnectivityState(params: {
  online: boolean;
  saving: boolean;
  dirtyCount: number;
  isFrozen?: boolean;
}): { label: ExamConnectivityLabel; detail: string; statusClass: 'online' | 'offline' | 'syncing' } {
  if (!params.online) {
    return {
      label: 'Offline',
      detail: params.dirtyCount > 0 ? `${params.dirtyCount} change(s) queued locally` : 'Working offline — queued safely',
      statusClass: 'offline',
    };
  }
  if (params.saving || (params.dirtyCount > 0 && !params.isFrozen)) {
    return {
      label: 'Syncing',
      detail: params.saving ? 'Saving responses to cloud…' : 'Preparing auto-save…',
      statusClass: 'syncing',
    };
  }
  return {
    label: 'Online',
    detail: params.isFrozen ? 'All answers synced (time up)' : 'All changes synced',
    statusClass: 'online',
  };
}

export function computeWeightedPaperScore(params: {
  awarded: number;
  max: number;
  weightPercent?: number | null;
}): { rawPercent: number; weightedContribution: number; weightPercent: number } {
  const max = Math.max(0, Number(params.max || 0));
  const awarded = Math.max(0, Number(params.awarded || 0));
  const weightPercent = Math.max(0, Math.min(100, Number(params.weightPercent ?? 100)));
  const rawPercent = max > 0 ? Number(((awarded / max) * 100).toFixed(2)) : 0;
  const weightedContribution = Number(((rawPercent * weightPercent) / 100).toFixed(2));
  return { rawPercent, weightedContribution, weightPercent };
}

export function createDebouncedTask(fn: () => void | Promise<void>, delayMs = 1200) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    schedule() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void fn();
      }, delayMs);
    },
    flush() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      return fn();
    },
    cancel() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
    isPending() {
      return timer !== null;
    },
  };
}

export function composeMixedAccessCode(paperCode: string, studentCode: string): string {
  const p = String(paperCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const s = String(studentCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (!p) return s;
  if (!s) return p;
  return `${p}-${s}`;
}

export function parseMixedAccessCode(rawInput: string): {
  paperCode: string;
  studentCode: string;
  isMixed: boolean;
} {
  const cleaned = String(rawInput || '')
    .trim()
    .toUpperCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^A-Z0-9-]/g, '');
  if (!cleaned) return { paperCode: '', studentCode: '', isMixed: false };

  const parts = cleaned.split('-').filter(Boolean);
  if (parts.length >= 2) {
    const isStudentToken = (token: string) => /^S[A-Z0-9]{4,8}$/.test(token);
    if (isStudentToken(parts[0]) && !isStudentToken(parts[1])) {
      return { paperCode: parts[1], studentCode: parts[0], isMixed: true };
    }
    return { paperCode: parts[0], studentCode: parts[1], isMixed: true };
  }

  return { paperCode: parts[0] || '', studentCode: '', isMixed: false };
}

export interface RecentProgressPoint {
  attemptId: string;
  title: string;
  shortTitle: string;
  code: string;
  earnedMarks: number;
  totalMarks: number;
  percent: number;
  dateLabel: string;
  timestampMs: number;
}

export function buildRecentProgressPoints(
  attempts: Array<Record<string, any>>,
  maxPoints = 10,
): RecentProgressPoint[] {
  const rows = Array.isArray(attempts) ? attempts : [];
  const points: RecentProgressPoint[] = [];

  for (const att of rows) {
    if (!att || att.status !== 'submitted') continue;
    const assessment = att.assessment || {};
    const isPractice = Boolean(assessment.practice_only);
    const published =
      isPractice ||
      att.result_visibility_override === 'published' ||
      (att.result_visibility_override !== 'hidden' && Boolean(assessment.results_published));
    if (!published || att.scores_visible === false) continue;

    const totalMarks = Number(att.total_marks ?? 0);
    const earnedMarks = Number(att.earned_marks ?? 0);
    if (!Number.isFinite(totalMarks) || totalMarks <= 0) continue;

    const computedPercent =
      att.score_percent != null && Number.isFinite(Number(att.score_percent))
        ? Math.max(0, Math.min(100, Math.round(Number(att.score_percent))))
        : Math.max(0, Math.min(100, Math.round((Math.max(0, earnedMarks) / totalMarks) * 100)));

    const rawDate = att.submitted_at || att.ended_at || att.started_at || att.joined_at;
    const ts = rawDate ? new Date(rawDate).getTime() : 0;
    const title = String(assessment.title || 'Assessment').trim();
    const shortTitle = title.length > 14 ? `${title.slice(0, 12)}…` : title;
    const dateLabel = ts
      ? new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      : 'Recent';

    points.push({
      attemptId: String(att.id || ''),
      title,
      shortTitle,
      code: String(assessment.code || ''),
      earnedMarks: Math.round(Math.max(0, earnedMarks) * 10) / 10,
      totalMarks: Math.round(totalMarks * 10) / 10,
      percent: computedPercent,
      dateLabel,
      timestampMs: Number.isFinite(ts) ? ts : 0,
    });
  }

  points.sort((a, b) => a.timestampMs - b.timestampMs);
  return points.slice(-Math.max(1, maxPoints));
}

export function shouldShowStrictTimeUpScreen(params: {
  seconds: number;
  submitted: boolean;
  autoSubmit?: boolean;
}): boolean {
  return Number(params.seconds) <= 0 && !params.submitted && !params.autoSubmit;
}

export type AdaptiveDebateRigor = 'accessible' | 'balanced' | 'rigorous';

export function computeAdaptiveDebateState(
  roundScores: Array<{ claim?: number; evidence?: number; rebuttal?: number }>,
): {
  avgScore: number;
  rigor: AdaptiveDebateRigor;
  label: string;
} {
  const valid = (Array.isArray(roundScores) ? roundScores : []).filter(
    (r) =>
      r &&
      (Number.isFinite(Number(r.claim)) ||
        Number.isFinite(Number(r.evidence)) ||
        Number.isFinite(Number(r.rebuttal))),
  );
  if (!valid.length) {
    return { avgScore: 0, rigor: 'balanced', label: 'Balanced · Diagnostic Round' };
  }
  const latest = valid.slice(-3);
  const perRound = latest.map((r) => {
    const c = Math.max(0, Math.min(10, Number(r.claim ?? 5)));
    const e = Math.max(0, Math.min(10, Number(r.evidence ?? 5)));
    const reb = Math.max(0, Math.min(10, Number(r.rebuttal ?? 5)));
    return (c + e + reb) / 3;
  });
  const avgScore = Math.round((perRound.reduce((s, v) => s + v, 0) / perRound.length) * 10) / 10;

  if (avgScore >= 7.5) {
    return { avgScore, rigor: 'rigorous', label: 'Chief Examiner Counter · Band 7 Rigor' };
  }
  if (avgScore < 4.5) {
    return { avgScore, rigor: 'accessible', label: 'Scaffolded Coaching · Guided Counter' };
  }
  return { avgScore, rigor: 'balanced', label: 'Balanced Debate Sparring' };
}


