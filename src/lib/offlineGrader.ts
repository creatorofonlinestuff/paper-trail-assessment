/**
 * Papertrail Local Offline Grading Fallback Engine
 *
 * Provides deterministic, zero-API grading and formative rubric feedback when
 * offline or when cloud AI returns 503. Clearly distinguishes:
 * - definitive: objective answer verified deterministically (MCQ, true/false, exact numeric/blank)
 * - provisional: rubric-assisted short answer estimate with explicit confidence + evidence
 * - pending_review: extended writing / open-ended responses requiring teacher or cloud review
 * - insufficient_evidence: blank or trivially short response
 *
 * Raw points are ALWAYS kept separate from criterion achievement levels.
 */

export type OfflineGradeStatus =
  | 'definitive'
  | 'provisional'
  | 'pending_review'
  | 'insufficient_evidence';

export type OfflineGradeConfidence = 'high' | 'medium' | 'low';

export interface OfflineQuestionInput {
  id: string;
  label?: string;
  question_type?: string;
  prompt?: string;
  marks?: number;
  max_marks?: number;
  options?: string[];
  correct_option?: number | string;
  answer_key?: string;
  model_answer?: string;
  rubric?: string;
  command_term?: string;
  numeric_tolerance?: number;
}

export interface OfflineQuestionGrade {
  question_id: string;
  label: string;
  status: OfflineGradeStatus;
  status_label: string;
  score: number | null; // null when pending_review so provisional totals stay honest
  suggested_score: number; // always numeric for optional teacher draft fill
  max_marks: number;
  confidence: OfflineGradeConfidence;
  matched_concepts: string[];
  missing_concepts: string[];
  feedback: string;
  needs_teacher_review: boolean;
}

export interface OfflineAssessmentGradeReport {
  mode: 'offline_local';
  generated_at: string;
  definitive_marks: number;
  provisional_marks: number;
  total_suggested_marks: number;
  max_marks: number;
  definitive_count: number;
  provisional_count: number;
  pending_count: number;
  achievement_level_status: 'Not finalized — teacher approval required';
  reporting_note: string;
  items: OfflineQuestionGrade[];
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'about',
  'have', 'has', 'been', 'were', 'will', 'would', 'could', 'should', 'which',
  'when', 'where', 'what', 'then', 'than', 'them', 'they', 'their', 'there',
  'because', 'while', 'also', 'such', 'only', 'more', 'most', 'some', 'each',
  'both', 'does', 'not', 'are', 'was', 'can', 'may', 'must', 'accept', 'mark',
  'marks', 'award', 'credit', 'answer', 'student', 'explain', 'state', 'define',
]);

function normalizeText(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s.%/-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractKeyConcepts(reference: string): string[] {
  const clean = normalizeText(reference);
  if (!clean) return [];
  const tokens = clean
    .split(/\s+/)
    .map((t) => t.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ''))
    .filter((t) => t.length >= 4 && !STOP_WORDS.has(t));

  const freq = new Map<string, number>();
  for (const tok of tokens) {
    freq.set(tok, (freq.get(tok) || 0) + 1);
  }
  return Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .map(([w]) => w)
    .slice(0, 10);
}

function parseFirstNumber(s: string): number | null {
  const m = String(s || '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

/**
 * Grades a single student response deterministically offline.
 */
export function gradeQuestionOffline(
  q: OfflineQuestionInput,
  rawResponse: unknown,
): OfflineQuestionGrade {
  const maxMarks = Math.max(0, Math.round(Number(q.max_marks ?? q.marks ?? 0)));
  const label = String(q.label || q.id || 'Q');
  const qType = String(q.question_type || 'short_answer').toLowerCase();
  const responseText = String(
    typeof rawResponse === 'object' && rawResponse !== null
      ? (rawResponse as any).text ?? (rawResponse as any).value ?? (rawResponse as any).answer ?? ''
      : rawResponse ?? '',
  ).trim();

  if (maxMarks === 0) {
    return {
      question_id: q.id,
      label,
      status: 'definitive',
      status_label: 'Unscored prompt',
      score: 0,
      suggested_score: 0,
      max_marks: 0,
      confidence: 'high',
      matched_concepts: [],
      missing_concepts: [],
      feedback: 'Instructional or ungraded item (0 marks).',
      needs_teacher_review: false,
    };
  }

  if (!responseText) {
    return {
      question_id: q.id,
      label,
      status: 'insufficient_evidence',
      status_label: 'Insufficient evidence',
      score: 0,
      suggested_score: 0,
      max_marks: maxMarks,
      confidence: 'high',
      matched_concepts: [],
      missing_concepts: [],
      feedback: 'No response recorded yet. Add an attempt or leave a note before finalizing.',
      needs_teacher_review: false,
    };
  }

  // 1. Multiple Choice / True-False (definitive)
  if (/mcq|multiple|choice|true_false|boolean/.test(qType)) {
    const options = Array.isArray(q.options) ? q.options : [];
    const correctIdx =
      typeof q.correct_option === 'number'
        ? q.correct_option
        : Number.isInteger(Number(q.correct_option)) && String(q.correct_option).trim() !== ''
          ? Number(q.correct_option)
          : -1;
    const correctOptText =
      correctIdx >= 0 && options[correctIdx]
        ? normalizeText(options[correctIdx])
        : normalizeText(String(q.correct_option ?? q.answer_key ?? q.model_answer ?? ''));

    const normResp = normalizeText(responseText);
    const respLetterIdx = /^[a-f]$/.test(normResp) ? normResp.charCodeAt(0) - 97 : -1;
    const respNumIdx = /^\d+$/.test(normResp) ? Number(normResp) : -1;

    const isCorrect =
      (correctIdx >= 0 && (respLetterIdx === correctIdx || respNumIdx === correctIdx)) ||
      (correctOptText.length > 0 &&
        (normResp === correctOptText ||
          (correctOptText.length >= 4 && normResp.includes(correctOptText))));

    return {
      question_id: q.id,
      label,
      status: 'definitive',
      status_label: 'Definitive score',
      score: isCorrect ? maxMarks : 0,
      suggested_score: isCorrect ? maxMarks : 0,
      max_marks: maxMarks,
      confidence: 'high',
      matched_concepts: isCorrect ? [options[correctIdx] || responseText] : [],
      missing_concepts: isCorrect ? [] : [options[correctIdx] || String(q.answer_key || 'Expected option')],
      feedback: isCorrect
        ? `Matches the verified answer key (${maxMarks}/${maxMarks}).`
        : `Does not match the expected option${options[correctIdx] ? ` ("${options[correctIdx]}")` : ''}. Review the underlying concept before retrying.`,
      needs_teacher_review: false,
    };
  }

  // 2. Numeric exact / tolerance check (definitive)
  if (/numeric|number|calculation_exact/.test(qType)) {
    const expectedNum = parseFirstNumber(String(q.answer_key || q.model_answer || ''));
    const studentNum = parseFirstNumber(responseText);
    if (expectedNum !== null && studentNum !== null) {
      const tol = Number.isFinite(Number(q.numeric_tolerance))
        ? Math.abs(Number(q.numeric_tolerance))
        : Math.max(0.01, Math.abs(expectedNum) * 0.01);
      const isCorrect = Math.abs(studentNum - expectedNum) <= tol;
      return {
        question_id: q.id,
        label,
        status: 'definitive',
        status_label: 'Definitive score',
        score: isCorrect ? maxMarks : 0,
        suggested_score: isCorrect ? maxMarks : 0,
        max_marks: maxMarks,
        confidence: 'high',
        matched_concepts: isCorrect ? [String(expectedNum)] : [],
        missing_concepts: isCorrect ? [] : [String(expectedNum)],
        feedback: isCorrect
          ? `Numeric value (${studentNum}) is within accepted tolerance of ${expectedNum}.`
          : `Expected approximately ${expectedNum} (received ${studentNum}). Check intermediate steps and units.`,
        needs_teacher_review: false,
      };
    }
  }

  const refText = [q.answer_key, q.model_answer, q.rubric].filter(Boolean).join(' ');
  const keyConcepts = extractKeyConcepts(refText);
  const normResp = normalizeText(responseText);
  const matched = keyConcepts.filter((c) => normResp.includes(c));
  const missing = keyConcepts.filter((c) => !normResp.includes(c));
  const wordCount = responseText.split(/\s+/).filter(Boolean).length;

  // 3. Extended writing / essay / high-mark open tasks -> honest Pending Review
  const isExtended =
    /essay|extended|creative|oral|practical|open/.test(qType) || maxMarks >= 8;
  if (isExtended) {
    const coverage = keyConcepts.length > 0 ? matched.length / keyConcepts.length : 0;
    const est =
      keyConcepts.length > 0
        ? Math.min(maxMarks, Math.max(wordCount >= 20 ? 1 : 0, Math.round(coverage * maxMarks)))
        : Math.min(maxMarks, wordCount >= 35 ? Math.round(maxMarks * 0.5) : 1);

    return {
      question_id: q.id,
      label,
      status: 'pending_review',
      status_label: 'Pending teacher review',
      score: null,
      suggested_score: est,
      max_marks: maxMarks,
      confidence: 'low',
      matched_concepts: matched.slice(0, 6),
      missing_concepts: missing.slice(0, 5),
      feedback:
        `Extended response (${wordCount} words) requires teacher judgment or cloud rubric review before scoring.` +
        (matched.length > 0
          ? ` Mentions: ${matched.slice(0, 4).join(', ')}.`
          : '') +
        (missing.length > 0
          ? ` Consider checking for: ${missing.slice(0, 3).join(', ')}.`
          : ''),
      needs_teacher_review: true,
    };
  }

  // 4. Short-answer / structured response -> Provisional rubric-assisted estimate
  if (keyConcepts.length === 0) {
    return {
      question_id: q.id,
      label,
      status: 'pending_review',
      status_label: 'Pending teacher review',
      score: null,
      suggested_score: 0,
      max_marks: maxMarks,
      confidence: 'low',
      matched_concepts: [],
      missing_concepts: [],
      feedback:
        'No local answer key or rubric terms were provided for this question — review manually or queue cloud grading when online.',
      needs_teacher_review: true,
    };
  }

  const coverage = matched.length / keyConcepts.length;
  const hasReasoningLink = /\bbecause|therefore|causes?|leads? to|results? in|whereas|however|gradient|compared\b/i.test(
    responseText,
  );
  const needsReasoning = /explain|compare|evaluate|justify|analyse|analyze|discuss/i.test(
    String(q.command_term || q.prompt || ''),
  );
  const reasoningBonus = needsReasoning && hasReasoningLink ? 0.12 : 0;
  const effectiveRatio = Math.max(0, Math.min(1, coverage * 1.15 + reasoningBonus));
  const provisionalScore = Math.max(
    0,
    Math.min(maxMarks, Math.round(effectiveRatio * maxMarks)),
  );
  const confidence: OfflineGradeConfidence =
    keyConcepts.length >= 4 && wordCount >= 8 ? 'medium' : 'low';

  const feedbackParts: string[] = [];
  if (matched.length > 0) {
    feedbackParts.push(`Response includes key ideas (${matched.slice(0, 4).join(', ')}).`);
  } else {
    feedbackParts.push('Response does not yet reference the core rubric concepts.');
  }
  if (missing.length > 0 && provisionalScore < maxMarks) {
    feedbackParts.push(
      `Check if it clearly addresses: ${missing.slice(0, 3).join(', ')}.`,
    );
  }
  if (needsReasoning && !hasReasoningLink && provisionalScore < maxMarks) {
    feedbackParts.push('Try linking cause and effect explicitly (e.g., "because… therefore…").');
  }
  feedbackParts.push('Provisional local estimate — confirm with teacher review.');

  return {
    question_id: q.id,
    label,
    status: 'provisional',
    status_label: 'Provisional estimate',
    score: provisionalScore,
    suggested_score: provisionalScore,
    max_marks: maxMarks,
    confidence,
    matched_concepts: matched.slice(0, 6),
    missing_concepts: missing.slice(0, 5),
    feedback: feedbackParts.join(' '),
    needs_teacher_review: true,
  };
}

/**
 * Grades an entire assessment attempt locally without any network call.
 */
export function gradeAssessmentOffline(
  questions: OfflineQuestionInput[],
  responsesByQuestionId: Record<string, unknown>,
): OfflineAssessmentGradeReport {
  const items = (questions || []).map((q) =>
    gradeQuestionOffline(q, responsesByQuestionId?.[q.id]),
  );
  let definitiveMarks = 0;
  let provisionalMarks = 0;
  let totalSuggested = 0;
  let maxMarks = 0;
  let definitiveCount = 0;
  let provisionalCount = 0;
  let pendingCount = 0;

  for (const item of items) {
    maxMarks += item.max_marks;
    totalSuggested += item.suggested_score;
    if (item.status === 'definitive' || item.status === 'insufficient_evidence') {
      definitiveMarks += item.score ?? 0;
      if (item.max_marks > 0) definitiveCount += 1;
    } else if (item.status === 'provisional') {
      provisionalMarks += item.score ?? 0;
      provisionalCount += 1;
    } else {
      pendingCount += 1;
    }
  }

  return {
    mode: 'offline_local',
    generated_at: new Date().toISOString(),
    definitive_marks: definitiveMarks,
    provisional_marks: provisionalMarks,
    total_suggested_marks: totalSuggested,
    max_marks: maxMarks,
    definitive_count: definitiveCount,
    provisional_count: provisionalCount,
    pending_count: pendingCount,
    achievement_level_status: 'Not finalized — teacher approval required',
    reporting_note:
      'Raw points are separated from criterion achievement levels. Provisional and pending items require teacher confirmation.',
    items,
  };
}
