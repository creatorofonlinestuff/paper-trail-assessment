/**
 * Margin co-pilot threads.
 *
 * Teacher notes and one-click suggestions live beside a single question or
 * rubric row, never inside the student copy. Applying a suggestion patches only
 * that question and returns a history label so the version drawer can record it.
 * Presence cursors merge last-writer-wins for live co-teaching.
 */

import { defaultSafeStorage, readSafeJson, writeSafeJson, type SafeStorage } from '../storage/safeLocalStore.ts';

export type MarginAnchor = 'question' | 'rubric' | 'criterion';
export type MarginAuthorRole = 'teacher' | 'co_teacher' | 'assistant';

export interface MarginReply {
  id: string;
  author: string;
  role: MarginAuthorRole;
  text: string;
  createdAtMs: number;
}

export interface MarginComment {
  id: string;
  assessmentId: string;
  questionId: string;
  anchor: MarginAnchor;
  rubricIndex?: number;
  author: string;
  role: MarginAuthorRole;
  text: string;
  createdAtMs: number;
  updatedAtMs?: number;
  resolvedAtMs?: number;
  replies: MarginReply[];
}

export interface MarginSuggestion {
  id: string;
  questionId: string;
  anchor: MarginAnchor;
  rubricIndex?: number;
  title: string;
  body: string;
  rationale: string;
  confidence: number;
  patch?: { field: 'prompt' | 'marks' | 'answer_key' | 'options'; value: unknown };
}

export interface MarginThreadState {
  assessmentId: string;
  comments: MarginComment[];
  updatedAtMs: number;
}

export interface MarginPresence {
  id: string;
  userId: string;
  displayName: string;
  questionId: string;
  anchor: MarginAnchor;
  updatedAtMs: number;
  color: string;
}

export interface MarginQuestionLike {
  id?: string;
  prompt?: string;
  marks?: number;
  question_type?: string;
  options?: string[];
  answer_key?: string;
  bloom_level?: string;
  source?: string;
}

const THREAD_SCHEMA = 1;
const MAX_COMMENTS = 500;
const MAX_TEXT = 2000;

function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

function cleanText(value: unknown, max = MAX_TEXT): string {
  return String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
}

export function marginThreadsKey(assessmentId: string): string {
  return `papertrail:margin-threads:${assessmentId || 'draft'}`;
}

export function createMarginComment(input: {
  assessmentId: string;
  questionId: string;
  anchor?: MarginAnchor;
  rubricIndex?: number;
  author: string;
  role?: MarginAuthorRole;
  text: string;
  nowMs?: number;
}): MarginComment {
  const nowMs = Number(input.nowMs) || Date.now();
  const text = cleanText(input.text);
  const seed = `${input.assessmentId}:${input.questionId}:${input.author}:${text}:${nowMs}`;
  return {
    id: `mc_${hashText(seed)}`,
    assessmentId: cleanText(input.assessmentId, 80) || 'draft',
    questionId: cleanText(input.questionId, 120),
    anchor: input.anchor || 'question',
    ...(input.rubricIndex != null ? { rubricIndex: Math.max(0, Math.round(input.rubricIndex)) } : {}),
    author: cleanText(input.author, 80) || 'Teacher',
    role: input.role || 'teacher',
    text,
    createdAtMs: nowMs,
    replies: [],
  };
}

export function addMarginReply(
  comment: MarginComment,
  input: { author: string; role?: MarginAuthorRole; text: string; nowMs?: number },
): { ok: boolean; comment: MarginComment; error?: string } {
  const text = cleanText(input.text);
  if (!text) return { ok: false, comment, error: 'Write a reply first.' };
  const nowMs = Number(input.nowMs) || Date.now();
  const reply: MarginReply = {
    id: `mr_${hashText(`${comment.id}:${input.author}:${text}:${nowMs}`)}`,
    author: cleanText(input.author, 80) || 'Teacher',
    role: input.role || 'teacher',
    text,
    createdAtMs: nowMs,
  };
  return { ok: true, comment: { ...comment, replies: [...comment.replies, reply], updatedAtMs: nowMs } };
}

export function editMarginComment(
  comment: MarginComment,
  input: { editor: string; text: string; nowMs?: number },
): { ok: boolean; comment: MarginComment; error?: string } {
  if (cleanText(input.editor) !== comment.author) {
    return { ok: false, comment, error: 'Only the author can edit this note.' };
  }
  const text = cleanText(input.text);
  if (!text) return { ok: false, comment, error: 'A note cannot be empty.' };
  return {
    ok: true,
    comment: { ...comment, text, updatedAtMs: Number(input.nowMs) || Date.now() },
  };
}

export function resolveMarginComment(comment: MarginComment, nowMs = Date.now()): MarginComment {
  return { ...comment, resolvedAtMs: comment.resolvedAtMs ?? nowMs, updatedAtMs: nowMs };
}

export function reopenMarginComment(comment: MarginComment, nowMs = Date.now()): MarginComment {
  const { resolvedAtMs: _resolved, ...rest } = comment;
  return { ...rest, updatedAtMs: nowMs };
}

/**
 * Local, deterministic suggestions. They are labelled as suggestions, never as
 * authoritative AI output, and only carry a patch when the change is safe.
 */
export function suggestMarginImprovements(question: MarginQuestionLike): MarginSuggestion[] {
  const questionId = String(question.id || 'question');
  const prompt = String(question.prompt || '');
  const options = Array.isArray(question.options) ? question.options.map(String) : [];
  const marks = Number(question.marks) || 0;
  const isGradable = question.question_type !== 'section' && question.question_type !== 'content';
  const suggestions: MarginSuggestion[] = [];
  const base = { questionId, anchor: 'question' as MarginAnchor };

  const cleaned = prompt.replace(/[ \t]{2,}/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
  if (prompt && cleaned !== prompt) {
    suggestions.push({
      ...base,
      id: `ms_${hashText(`${questionId}:spacing`)}`,
      title: 'Tidy the spacing',
      body: 'Remove doubled spaces and stray spaces before punctuation.',
      rationale: 'Clean typography makes the question easier to read and less likely to be misread under exam pressure.',
      confidence: 0.95,
      patch: { field: 'prompt', value: cleaned },
    });
  } else if (isGradable && prompt && !/[.?!]$/.test(prompt)) {
    suggestions.push({
      ...base,
      id: `ms_${hashText(`${questionId}:punctuation`)}`,
      title: 'Finish the stem with punctuation',
      body: 'End the question with a full stop or question mark.',
      rationale: 'A complete sentence signals the end of the stem and keeps the command term easy to find.',
      confidence: 0.9,
      patch: { field: 'prompt', value: `${prompt}.` },
    });
  }

  if (isGradable && marks > 8) {
    suggestions.push({
      ...base,
      id: `ms_${hashText(`${questionId}:split`)}`,
      title: 'Split this long mark step into checkpoints',
      body: `At ${marks} marks, add two or three labelled checkpoints so partial credit is fair and two teachers award the same mark.`,
      rationale: 'Long single steps hide where a student lost the thread, which makes marking inconsistent.',
      confidence: 0.85,
    });
  }

  if (isGradable && !String(question.answer_key || '').trim()) {
    suggestions.push({
      ...base,
      id: `ms_${hashText(`${questionId}:key`)}`,
      title: 'Add a mark-by-mark answer key',
      body: 'Write what earns each mark and one alternative method that also earns it.',
      rationale: 'A key with alternatives is what keeps two markers consistent on the same script.',
      confidence: 0.8,
    });
  }

  if (!String(question.bloom_level || '').trim() && isGradable) {
    suggestions.push({
      ...base,
      id: `ms_${hashText(`${questionId}:bloom`)}`,
      title: 'Name the thinking skill',
      body: 'Tag whether this asks students to recall, apply, analyse or evaluate.',
      rationale: 'It helps balance the paper so consecutive questions do not all test memory.',
      confidence: 0.7,
    });
  }

  if (options.length >= 2) {
    const unique = [...new Set(options.map((option) => option.trim()).filter(Boolean))];
    if (unique.length !== options.length) {
      suggestions.push({
        ...base,
        id: `ms_${hashText(`${questionId}:options`)}`,
        title: 'Remove duplicate choices',
        body: 'Two choices say the same thing, so one of them is wasted.',
        rationale: 'Every wrong choice should represent a different misconception.',
        confidence: 0.9,
        patch: { field: 'options', value: unique },
      });
    }
    if (options.length < 4) {
      suggestions.push({
        ...base,
        id: `ms_${hashText(`${questionId}:more-options`)}`,
        title: 'Add one more plausible wrong answer',
        body: 'A fourth choice based on a common slip (sign error, unit mix-up, half the reasoning) makes guessing less rewarding.',
        rationale: 'Three choices give a one-in-three guess; four with real misconceptions give a one-in-four guess.',
        confidence: 0.75,
      });
    }
  }

  if (isGradable && /diagram|figure|graph|shown below|table below/i.test(prompt) && !String(question.source || '').trim()) {
    suggestions.push({
      ...base,
      id: `ms_${hashText(`${questionId}:figure`)}`,
      title: 'Print the figure with the question',
      body: 'The stem points at a figure or table that is not attached. Add it to the question source.',
      rationale: 'A question that depends on missing material is unanswerable and unfair.',
      confidence: 0.95,
    });
  }

  return suggestions;
}

export function applyMarginSuggestion<T extends Record<string, any>>(
  suggestion: MarginSuggestion,
  question: T,
): { question: T; applied: boolean; before?: unknown; after?: unknown; historyLabel: string } {
  if (!suggestion.patch) {
    return { question, applied: false, historyLabel: suggestion.title };
  }
  const { field, value } = suggestion.patch;
  const before = question[field];
  if (JSON.stringify(before) === JSON.stringify(value)) {
    return { question, applied: false, historyLabel: suggestion.title };
  }
  return {
    question: { ...question, [field]: value },
    applied: true,
    before,
    after: value,
    historyLabel: `Accepted suggestion: ${suggestion.title}`,
  };
}

/** Student copies never contain margin threads, suggestions or presence. */
export function projectMarginThreadsForStudent(state: MarginThreadState): { comments: MarginComment[]; suggestions: MarginSuggestion[] } {
  void state;
  return { comments: [], suggestions: [] };
}

export function mergeMarginPresence(
  local: MarginPresence[],
  remote: MarginPresence[],
  nowMs = Date.now(),
  staleMs = 60_000,
): MarginPresence[] {
  const merged = new Map<string, MarginPresence>();
  for (const entry of [...(local || []), ...(remote || [])]) {
    if (!entry?.userId || nowMs - Number(entry.updatedAtMs || 0) > staleMs) continue;
    const key = `${entry.userId}:${entry.questionId}:${entry.anchor}`;
    const previous = merged.get(key);
    if (!previous || entry.updatedAtMs >= previous.updatedAtMs) merged.set(key, entry);
  }
  return [...merged.values()].sort((left, right) => left.userId.localeCompare(right.userId) || left.questionId.localeCompare(right.questionId));
}

export function summarizeMarginThreads(state: MarginThreadState): { total: number; open: number; resolved: number; replies: number } {
  const comments = state.comments || [];
  return {
    total: comments.length,
    open: comments.filter((comment) => !comment.resolvedAtMs).length,
    resolved: comments.filter((comment) => Boolean(comment.resolvedAtMs)).length,
    replies: comments.reduce((sum, comment) => sum + comment.replies.length, 0),
  };
}

export function emptyMarginThreads(assessmentId: string): MarginThreadState {
  return { assessmentId: assessmentId || 'draft', comments: [], updatedAtMs: 0 };
}

export function loadMarginThreads(
  assessmentId: string,
  storage: SafeStorage | null = defaultSafeStorage(),
): MarginThreadState {
  const result = readSafeJson<MarginThreadState>(storage, marginThreadsKey(assessmentId), {
    schemaVersion: THREAD_SCHEMA,
    fallback: emptyMarginThreads(assessmentId),
  });
  const data = result.data;
  if (!data || !Array.isArray(data.comments)) return emptyMarginThreads(assessmentId);
  return {
    assessmentId: String(data.assessmentId || assessmentId || 'draft'),
    comments: data.comments.slice(0, MAX_COMMENTS),
    updatedAtMs: Number(data.updatedAtMs) || 0,
  };
}

export function persistMarginThreads(
  state: MarginThreadState,
  storage: SafeStorage | null = defaultSafeStorage(),
): { ok: boolean; reason?: string } {
  return writeSafeJson(
    storage,
    marginThreadsKey(state.assessmentId),
    { ...state, comments: state.comments.slice(0, MAX_COMMENTS) },
    THREAD_SCHEMA,
    Date.now(),
  );
}
