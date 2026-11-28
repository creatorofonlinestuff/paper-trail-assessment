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

export interface ParsedQuestion {
  id?: string;
  label: string;
  prompt: string;
  source: string;
  image_data_url?: string;
  question_type: 'long' | 'short' | 'fill_blank' | 'multiple_choice' | 'multiple_select' | 'true_false' | 'numeric';
  marks: number;
  options: string[];
  criteria: QuestionCriterionLink[];
  answer_key?: string;
  explanation?: string;
}

export interface PaletteOption {
  id: 'roseberry-mint' | 'citron-mint' | 'linen-navy' | 'iris-obsidian';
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
    id: 'iris-obsidian',
    name: 'Iris Obsidian',
    subtitle: 'Iris · Lavender · Obsidian · Terracotta',
    swatches: ['#7664EE', '#DFDAFB', '#0A0529', '#7F392E'],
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
  return questions.map((question, index) => ({
    id: question.id || makeId(),
    assessment_id: assessmentId,
    position: index,
    label: question.label || String(index + 1),
    prompt: question.prompt.trim(),
    source: question.source || '',
    image_data_url: question.image_data_url || '',
    question_type: question.question_type || 'long',
    options: question.options || [],
    marks: Number(question.marks || 0),
  }));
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
    delivery_mode: practiceOnly ? 'browser' : String(form.delivery_mode || 'browser'),
    lockdown_url: practiceOnly ? null : safeLockdownUrl(String(form.lockdown_url || '')) || null,
  };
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
}): { questions: Array<any>; rows: MatrixRow[] } {
  const { assessment, questions, attempts, responses, grades = [] } = params;
  const sortedQuestions = [...questions].sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));

  const rows: MatrixRow[] = attempts.map((attempt) => {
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
        };
      }

      assignedCount += 1;
      maxMarks += qMax;

      const resp = responses.find((r) => r.attempt_id === attempt.id && r.question_id === question.id);
      const gradeRow = grades.find((g) => g.attempt_id === attempt.id && g.question_id === question.id);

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
  const sortedQuestions = [...questions].sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));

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
