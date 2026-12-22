/**
 * Single source of truth for every colour, type size and page metric used by
 * the jsPDF exporters. Values mirror the `pt-ui` Editorial Ink palette so a
 * printed paper and the on-screen paper read as the same document.
 *
 * Renderers must consume tokens (directly or via `pdfTokenColor`) instead of
 * writing raw RGB/hex literals.
 */

export const PDF_THEME_VERSION = '1.0.0';
export const PDF_THEME_SOURCE = 'pt-ui/editorial-ink';

export const PDF_THEME_TOKENS = {
  version: PDF_THEME_VERSION,
  source: PDF_THEME_SOURCE,
  ink: {
    primary: '#0F172A',
    secondary: '#475569',
    muted: '#64748B',
    faint: '#94A3B8',
    inverse: '#FFFFFF',
  },
  surface: {
    canvas: '#FAF8F5',
    elevated: '#FFFFFF',
    sunken: '#F1EDE6',
    tinted: '#F8FAFC',
  },
  hairline: {
    base: '#E4DFD6',
    strong: '#C8C1B4',
  },
  accent: {
    base: '#2563EB',
    strong: '#1E3A8A',
    soft: '#E4ECFB',
    onAccent: '#FFFFFF',
  },
  semantic: {
    success: '#059669',
    successSoft: '#D1FAE5',
    warning: '#D97706',
    warningSoft: '#FEF3C7',
    danger: '#DC2626',
    dangerSoft: '#FEE2E2',
    info: '#2563EB',
    infoSoft: '#E4ECFB',
  },
  certainty: {
    VERIFIED_INSTITUTIONAL: { fill: '#D1FAE5', ink: '#047857' },
    CLAIM_BOUND_HYBRID: { fill: '#E4ECFB', ink: '#1E3A8A' },
    UNVERIFIED_ALIAS: { fill: '#FEF3C7', ink: '#92400E' },
    COLLISION_OR_REPLAY_FLAGGED: { fill: '#FEE2E2', ink: '#B91C1C' },
  },
  badge: {
    marks: { fill: '#E4ECFB', ink: '#1E3A8A' },
    commandTerm: { fill: '#F1EDE6', ink: '#0F172A' },
    studentCopy: { fill: '#D1FAE5', ink: '#047857' },
    teacherCopy: { fill: '#FEE2E2', ink: '#B91C1C' },
  },
  typography: {
    family: { ui: 'helvetica', display: 'times' },
    size: {
      title: 17.5,
      heading: 10.5,
      subtitle: 9.5,
      body: 8.5,
      label: 8,
      table: 8.2,
      caption: 7.4,
    },
    lineHeight: { heading: 12, body: 11, table: 10.5 },
    weight: { regular: 'normal', bold: 'bold', italic: 'italic' },
  },
  spacing: { xs: 2, sm: 4, md: 8, lg: 12, xl: 16, xxl: 24 },
  page: {
    format: 'a4',
    unit: 'pt',
    margin: 40,
    headerSafeZone: 61,
    footerSafeZone: 30,
    bodyTop: 46,
    contentBottomInset: 44,
  },
} as const;

export type PdfThemeTokens = typeof PDF_THEME_TOKENS;
export type PdfRgbTuple = [number, number, number];

export type PdfDocumentKind =
  | 'student_copy'
  | 'teacher_copy'
  | 'results_report'
  | 'matrix_only'
  | 'branded_export';

export interface PdfContentPolicy {
  studentAnswerSpaces: boolean;
  markscheme: boolean;
  rubricRationales: boolean;
  criteriaTable: boolean;
  achievementMapping: boolean;
  attemptResults: boolean;
  invigilatorNotes: boolean;
}

/**
 * Which content each preset is allowed to render. The student copy is the
 * strict floor: no markscheme, rubric, criteria or results may ever appear.
 */
export const PDF_CONTENT_POLICIES: Record<PdfDocumentKind, PdfContentPolicy> = {
  student_copy: {
    studentAnswerSpaces: true,
    markscheme: false,
    rubricRationales: false,
    criteriaTable: false,
    achievementMapping: false,
    attemptResults: false,
    invigilatorNotes: false,
  },
  teacher_copy: {
    studentAnswerSpaces: false,
    markscheme: true,
    rubricRationales: true,
    criteriaTable: true,
    achievementMapping: true,
    attemptResults: false,
    invigilatorNotes: true,
  },
  results_report: {
    studentAnswerSpaces: false,
    markscheme: false,
    rubricRationales: false,
    criteriaTable: false,
    achievementMapping: true,
    attemptResults: true,
    invigilatorNotes: false,
  },
  matrix_only: {
    studentAnswerSpaces: false,
    markscheme: false,
    rubricRationales: false,
    criteriaTable: false,
    achievementMapping: true,
    attemptResults: true,
    invigilatorNotes: false,
  },
  branded_export: {
    studentAnswerSpaces: false,
    markscheme: true,
    rubricRationales: true,
    criteriaTable: true,
    achievementMapping: true,
    attemptResults: true,
    invigilatorNotes: true,
  },
};

export function pdfContentPolicy(kind: PdfDocumentKind): PdfContentPolicy {
  return PDF_CONTENT_POLICIES[kind] ?? PDF_CONTENT_POLICIES.student_copy;
}

const HEX_PATTERN = /^#[0-9A-Fa-f]{6}$/;

export function isPdfHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_PATTERN.test(value);
}

export function hexToPdfRgb(hex: string): PdfRgbTuple {
  if (!isPdfHexColor(hex)) throw new Error(`Invalid PDF colour token: ${String(hex)}`);
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

/** Resolves a dotted token path such as `ink.primary` or `certainty.UNVERIFIED_ALIAS.ink`. */
export function pdfTokenColor(path: string, tokens: PdfThemeTokens = PDF_THEME_TOKENS): PdfRgbTuple {
  const parts = String(path || '').split('.').filter(Boolean);
  let cursor: unknown = tokens;
  for (const part of parts) {
    if (!cursor || typeof cursor !== 'object' || !(part in cursor)) {
      throw new Error(`Unknown PDF token: ${path}`);
    }
    cursor = (cursor as Record<string, unknown>)[part];
  }
  if (!isPdfHexColor(cursor)) throw new Error(`PDF token is not a colour: ${path}`);
  return hexToPdfRgb(cursor);
}

/** An explicit valid accent wins; otherwise the pt-ui accent is used. */
export function resolvePdfAccent(accentHex?: string): PdfRgbTuple {
  return hexToPdfRgb(isPdfHexColor(accentHex) ? accentHex : PDF_THEME_TOKENS.accent.strong);
}

/** Structural audit used by tests and by the export modal before rendering. */
export function auditPdfThemeTokens(tokens: PdfThemeTokens = PDF_THEME_TOKENS): string[] {
  const problems: string[] = [];
  const requiredGroups = ['ink', 'surface', 'hairline', 'accent', 'semantic', 'certainty', 'badge', 'typography', 'spacing', 'page'];
  for (const group of requiredGroups) {
    if (!(group in tokens)) problems.push(`missing token group: ${group}`);
  }
  const colors: Array<[string, unknown]> = [
    ['ink.primary', tokens.ink.primary],
    ['ink.secondary', tokens.ink.secondary],
    ['ink.muted', tokens.ink.muted],
    ['ink.inverse', tokens.ink.inverse],
    ['surface.canvas', tokens.surface.canvas],
    ['surface.elevated', tokens.surface.elevated],
    ['surface.sunken', tokens.surface.sunken],
    ['hairline.base', tokens.hairline.base],
    ['hairline.strong', tokens.hairline.strong],
    ['accent.base', tokens.accent.base],
    ['accent.strong', tokens.accent.strong],
    ['accent.onAccent', tokens.accent.onAccent],
    ['semantic.success', tokens.semantic.success],
    ['semantic.warning', tokens.semantic.warning],
    ['semantic.danger', tokens.semantic.danger],
  ];
  for (const [name, value] of colors) {
    if (!isPdfHexColor(value)) problems.push(`${name} must be a #RRGGBB colour`);
  }
  for (const [tier, pair] of Object.entries(tokens.certainty)) {
    if (!isPdfHexColor(pair.fill) || !isPdfHexColor(pair.ink)) problems.push(`certainty.${tier} is incomplete`);
  }
  const size = tokens.typography.size;
  if (!(size.title > size.heading && size.heading > size.body && size.body > size.caption)) {
    problems.push('typography scale must descend title > heading > body > caption');
  }
  if (tokens.page.margin <= 0) problems.push('page margin must be positive');
  if (tokens.page.contentBottomInset <= tokens.page.footerSafeZone) {
    problems.push('content must stop above the footer safe zone');
  }
  if (tokens.page.headerSafeZone <= tokens.page.margin) {
    problems.push('the header safe zone must clear the page margin');
  }
  return problems;
}
