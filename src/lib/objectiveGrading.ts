/**
 * Deterministic grading for objective items (MCQ, true/false, multi-select,
 * numeric, fill-in-the-blank). Runs in milliseconds with no AI call, so the
 * expensive model budget is reserved for open-ended responses.
 *
 * Anything ambiguous - no definitive answer key, unparseable options - is
 * reported as ungradable and left to the AI/teacher instead of guessing.
 */

import { answerMatchesKey } from './paperUtils';

export type ObjectiveVerdict = 'correct' | 'incorrect' | 'ungradable';

export interface ObjectiveGradeInput {
  question_type?: string;
  options?: unknown;
  correct_option?: unknown;
  answer_key?: string;
  marks?: number;
}

export interface ObjectiveGradeResult {
  gradable: boolean;
  verdict: ObjectiveVerdict;
  awarded: number;
  maxMarks: number;
  reason: string;
  matchedOption?: string;
}

interface OptionEntry {
  index: number;
  label: string;
  value: string;
}

const OBJECTIVE_TYPES = new Set([
  'multiple_choice',
  'mcq',
  'true_false',
  'multiple_select',
  'numeric',
  'fill_blank',
]);

export function normalizeObjectiveType(type: unknown): string {
  const raw = String(type ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (raw === 'mcq' || raw === 'multiple_choice_question') return 'multiple_choice';
  if (raw === 'truefalse' || raw === 'tf') return 'true_false';
  if (raw === 'multi_select' || raw === 'multiple_answer') return 'multiple_select';
  if (raw === 'short_numeric' || raw === 'number') return 'numeric';
  return raw;
}

export function isObjectiveQuestion(input: ObjectiveGradeInput | null | undefined): boolean {
  return OBJECTIVE_TYPES.has(normalizeObjectiveType(input?.question_type));
}

function optionEntries(options: unknown): OptionEntry[] {
  if (!Array.isArray(options)) return [];
  return options.map((option, index) => {
    if (option && typeof option === 'object') {
      const record = option as Record<string, unknown>;
      const value = String(record.value ?? record.id ?? record.text ?? record.label ?? index);
      const label = String(record.label ?? record.text ?? record.value ?? value);
      return { index, label, value };
    }
    return { index, label: String(option), value: String(option) };
  });
}

function stripOptionPrefix(text: string): string {
  return text
    .trim()
    .replace(/^[A-Za-z][).:\-]\s*/, '')
    .trim()
    .toLowerCase();
}

function resolveOptionIndex(raw: unknown, entries: OptionEntry[]): number {
  if (raw == null || entries.length === 0) return -1;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const asIndex = raw;
    if (asIndex >= 0 && asIndex < entries.length) return Math.trunc(asIndex);
    if (asIndex >= 1 && asIndex <= entries.length) return Math.trunc(asIndex) - 1;
    return -1;
  }
  const text = String(raw).trim();
  if (!text) return -1;
  if (/^[A-Za-z]$/.test(text)) {
    const index = text.toUpperCase().charCodeAt(0) - 65;
    return index >= 0 && index < entries.length ? index : -1;
  }
  const optionNumber = /^option\s*(\d+)$/i.exec(text);
  if (optionNumber) {
    const index = Number(optionNumber[1]) - 1;
    return index >= 0 && index < entries.length ? index : -1;
  }
  if (/^\d+$/.test(text)) {
    const index = Number(text) - 1;
    if (index >= 0 && index < entries.length) return index;
  }
  const target = stripOptionPrefix(text);
  const exact = entries.find(
    (entry) => stripOptionPrefix(entry.label) === target || stripOptionPrefix(entry.value) === target,
  );
  return exact ? exact.index : -1;
}

function result(
  verdict: ObjectiveVerdict,
  maxMarks: number,
  reason: string,
  matchedOption?: string,
): ObjectiveGradeResult {
  return {
    gradable: verdict !== 'ungradable',
    verdict,
    awarded: verdict === 'correct' ? maxMarks : 0,
    maxMarks,
    reason,
    matchedOption,
  };
}

export function gradeObjectiveQuestion(
  input: ObjectiveGradeInput,
  answer: unknown,
): ObjectiveGradeResult {
  const type = normalizeObjectiveType(input?.question_type);
  const maxMarks = Math.max(0, Number(input?.marks || 0));
  if (!OBJECTIVE_TYPES.has(type)) {
    return result('ungradable', maxMarks, 'Open-ended response - needs rubric grading.');
  }

  if (type === 'multiple_choice' || type === 'true_false') {
    const entries = optionEntries(input.options);
    if (entries.length > 0) {
      const studentIndex = resolveOptionIndex(answer, entries);
      const keyIndex = resolveOptionIndex(input.correct_option ?? input.answer_key, entries);
      if (studentIndex >= 0 && keyIndex >= 0) {
        const matched = entries[keyIndex];
        return studentIndex === keyIndex
          ? result('correct', maxMarks, `Selected "${matched.label}".`, matched.label)
          : result('incorrect', maxMarks, `Expected "${matched.label}".`, matched.label);
      }
    }
  }

  const textMatch = answerMatchesKey({
    answer_key: input.answer_key,
    answer,
    question_type: type,
  });
  if (textMatch === null) {
    return result('ungradable', maxMarks, 'No definitive answer key for deterministic checking.');
  }
  return textMatch
    ? result('correct', maxMarks, 'Answer matches the key.')
    : result('incorrect', maxMarks, 'Answer does not match the key.');
}
