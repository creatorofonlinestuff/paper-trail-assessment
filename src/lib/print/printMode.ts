export type PrintMode = 'student-booklet' | 'answer-key' | 'graded-attempt';

export const PRINT_MODE_ATTRIBUTE = 'data-print-mode';

const ALIASES: Record<string, PrintMode> = {
  student: 'student-booklet',
  booklet: 'student-booklet',
  'student-booklet': 'student-booklet',
  key: 'answer-key',
  answers: 'answer-key',
  'answer-key': 'answer-key',
  graded: 'graded-attempt',
  'graded-attempt': 'graded-attempt',
};

export function normalizePrintMode(value: string | null | undefined): PrintMode | null {
  if (!value) return null;
  return ALIASES[value.trim().toLowerCase()] ?? null;
}

export function printModeFromSearch(search: string): PrintMode | null {
  const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
  return normalizePrintMode(params.get('print') ?? params.get('printMode'));
}

export function applyPrintMode(
  mode: PrintMode,
  root: { setAttribute(name: string, value: string): void } = document.documentElement,
): void {
  root.setAttribute(PRINT_MODE_ATTRIBUTE, mode);
}

export function clearPrintMode(root: { removeAttribute(name: string): void } = document.documentElement): void {
  root.removeAttribute(PRINT_MODE_ATTRIBUTE);
}
