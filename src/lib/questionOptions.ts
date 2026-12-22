/**
 * One normalized view of question types and choice options.
 *
 * Generators and imports use several spellings (`mcq`, `multiple_choice`,
 * `multi-select`) and option shapes (strings, `{key,text,misconception}`,
 * newline-delimited text). The exam renderer must understand all of them or a
 * student sees a question with no choices at all.
 */

export interface NormalizedChoice {
  value: string;
  label: string;
  key?: string;
  misconception?: string;
}

export const MAX_CHOICES = 12;

export function normalizeQuestionType(raw: unknown): string {
  const type = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (['mcq', 'multiple_choice', 'multiplechoice', 'single_choice', 'radio', 'choice'].includes(type)) {
    return 'multiple_choice';
  }
  if (['multiple_select', 'multi_select', 'multiselect', 'checkbox', 'checkboxes', 'select_all'].includes(type)) {
    return 'multiple_select';
  }
  if (['true_false', 'truefalse', 'tf', 'vrai_faux', 'true_or_false'].includes(type)) return 'true_false';
  if (['short', 'short_answer', 'short_response', 'open', 'text', 'free_text'].includes(type)) return 'short';
  if (['long', 'extended', 'essay', 'extended_response', 'extended_essay'].includes(type)) return 'extended';
  if (['numeric', 'number', 'calculation', 'calculate'].includes(type)) return 'numeric';
  if (['fill_blank', 'fill_in_the_blank', 'cloze'].includes(type)) return 'fill_blank';
  return type;
}

export function isChoiceQuestionType(raw: unknown): boolean {
  const type = normalizeQuestionType(raw);
  return type === 'multiple_choice' || type === 'multiple_select' || type === 'true_false';
}

function splitOptionText(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.includes('\n')) {
    return trimmed
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*(?:[A-Za-z]|\d+)[).:]\s*/, '').trim())
      .filter(Boolean);
  }
  if (trimmed.includes(' | ')) return trimmed.split(' | ').map((part) => part.trim()).filter(Boolean);
  return [trimmed];
}

function toChoice(raw: unknown, index: number): NormalizedChoice | null {
  if (typeof raw === 'string' || typeof raw === 'number') {
    const text = String(raw).trim();
    if (!text) return null;
    const prefixed = text.match(/^([A-Za-z]|\d+)[).:]\s+(.+)$/);
    if (prefixed) {
      return {
        value: prefixed[2].trim(),
        label: prefixed[2].trim(),
        key: /^\d+$/.test(prefixed[1]) ? undefined : prefixed[1].toUpperCase(),
      };
    }
    return { value: text, label: text };
  }
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const label = String(
    record.text ?? record.label ?? record.option ?? record.value ?? record.title ?? record.answer ?? '',
  ).trim();
  if (!label || label === '[object Object]') return null;
  const key = String(record.key ?? record.id ?? record.letter ?? String.fromCharCode(65 + index)).trim();
  const misconception = String(record.misconception ?? record.distractor ?? '').trim();
  return {
    value: String(record.value ?? label),
    label,
    key: key || undefined,
    misconception: misconception || undefined,
  };
}

function asOptionList(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') return splitOptionText(raw);
  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>;
    if (Array.isArray(record.options)) return record.options;
    if (Array.isArray(record.choices)) return record.choices;
    if ('text' in record || 'label' in record || 'value' in record || 'option' in record) return [record];
    return Object.entries(record)
      .sort(([left], [right]) => left.localeCompare(right, undefined, { numeric: true }))
      .map(([key, value]) => ({ key, text: value }));
  }
  return [];
}

export function normalizeOptionList(raw: unknown): NormalizedChoice[] {
  const list = asOptionList(raw);
  const seen = new Set<string>();
  const seenKeys = new Set<string>();
  const choices: NormalizedChoice[] = [];
  for (let index = 0; index < list.length && choices.length < MAX_CHOICES; index += 1) {
    const choice = toChoice(list[index], index);
    if (!choice) continue;
    const dedupeKey = choice.label.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    if (choice.key) {
      const normalizedKey = choice.key.toUpperCase();
      if (seenKeys.has(normalizedKey)) choice.key = undefined;
      else {
        choice.key = normalizedKey;
        seenKeys.add(normalizedKey);
      }
    }
    choices.push(choice);
  }
  return choices;
}

export function resolveQuestionOptions(question: Record<string, unknown> | null | undefined): NormalizedChoice[] {
  if (!question) return [];
  const candidates = [
    question.options,
    question.choices,
    question.answer_options,
    question.answerOptions,
    question.mcq_options,
    (question.data as Record<string, unknown> | undefined)?.options,
  ];
  for (const candidate of candidates) {
    const choices = normalizeOptionList(candidate);
    if (choices.length) return choices;
  }
  return [];
}

export function isChoiceSelected(value: unknown, choice: NormalizedChoice): boolean {
  if (Array.isArray(value)) return value.some((entry) => isChoiceSelected(entry, choice));
  const text = String(value ?? '').trim();
  return Boolean(text) && (text === choice.label || text === choice.value || text === choice.key);
}

export function choiceAnswerValue(choice: NormalizedChoice): string {
  return choice.label;
}

export function normalizeChoiceAnswer(
  value: unknown,
  choices: NormalizedChoice[],
  multiple = false,
): string | string[] | null {
  const match = (token: unknown): string | null => {
    const text = String(token ?? '').trim();
    if (!text) return null;
    if (/^\d+$/.test(text)) {
      const index = Number(text) - 1;
      if (index >= 0 && index < choices.length) return choices[index].label;
    }
    const choice = choices.find(
      (entry) =>
        entry.label === text ||
        entry.value === text ||
        (entry.key != null && entry.key.toUpperCase() === text.toUpperCase()),
    );
    return choice ? choice.label : null;
  };
  if (multiple) {
    const tokens = Array.isArray(value) ? value : String(value ?? '').split(/[;,|]/);
    const labels = [...new Set(tokens.map(match).filter((entry): entry is string => Boolean(entry)))];
    return labels.length ? labels : null;
  }
  return match(value);
}

export function missingOptionsMessage(type: unknown): string {
  const normalized = normalizeQuestionType(type);
  return normalized === 'true_false'
    ? 'No true/false options were attached to this question.'
    : 'No answer options were attached to this question. Ask your teacher to re-publish it.';
}
