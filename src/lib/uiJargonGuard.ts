/**
 * UI jargon guard.
 *
 * Algorithms may be rigorous internally, but the interface must speak plain
 * language. This scanner extracts user-facing strings (JSX text and the
 * attributes that become labels/help text) and reports any banned internal
 * term. The test compares against a checked-in baseline so pre-existing copy is
 * frozen and every NEW leak fails the build.
 */

export const BANNED_UI_JARGON = [
  'IRT',
  '2PL',
  '3PL',
  'Rasch',
  'Fisher information',
  'Krippendorff',
  'Cronbach',
  'Newton-Raphson',
  'branch-and-bound',
  'knapsack',
  'logits',
  'latent trait',
  'theta',
  'simplex',
  'EMA',
  'stratified anchor',
  'stratified anchors',
  'two-pass',
  '1.5 SD',
  'standard deviation',
  'drift guard',
  'integer hundredths',
  'reconciled',
  'allowlist',
  'DTO',
  'schema',
  'quorum',
  'deterministic',
  'tariff',
  'heuristic',
  'idempotent',
] as const;

export type BannedJargonTerm = (typeof BANNED_UI_JARGON)[number];

export interface JargonHit {
  file: string;
  term: BannedJargonTerm;
  text: string;
}

const USER_FACING_ATTRIBUTES =
  /(?:placeholder|title|aria-label|aria-description|label|hint|caption|alt|summary|description)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const JSX_TEXT = />([^<>{}]+)</g;

function termPattern(term: string): RegExp {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'i');
}

/** Plain strings a user can actually read in this component source. */
export function extractUserFacingStrings(source: string): string[] {
  const text = String(source ?? '');
  const strings: string[] = [];
  for (const match of text.matchAll(JSX_TEXT)) {
    const value = match[1].replace(/\s+/g, ' ').trim();
    if (value) strings.push(value);
  }
  for (const match of text.matchAll(USER_FACING_ATTRIBUTES)) {
    const value = String(match[1] ?? match[2] ?? '').replace(/\s+/g, ' ').trim();
    if (value) strings.push(value);
  }
  return strings;
}

export function scanUiJargon(files: Array<{ path: string; source: string }>): JargonHit[] {
  const hits: JargonHit[] = [];
  for (const file of files) {
    for (const text of extractUserFacingStrings(file.source)) {
      for (const term of BANNED_UI_JARGON) {
        if (termPattern(term).test(text)) {
          hits.push({ file: file.path.replace(/\\/g, '/'), term, text: text.slice(0, 180) });
        }
      }
    }
  }
  return hits;
}

/** Stable `file::term` counts for baseline comparison. */
export function summarizeJargonHits(hits: JargonHit[]): Record<string, number> {
  const summary: Record<string, number> = {};
  for (const hit of hits) {
    const key = `${hit.file}::${hit.term}`;
    summary[key] = (summary[key] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(summary).sort(([left], [right]) => left.localeCompare(right)));
}

/** New leaks (count above baseline), with one readable example per key. */
export function findNewJargonLeaks(
  hits: JargonHit[],
  baseline: Record<string, number>,
): Array<{ key: string; count: number; allowed: number; example: string }> {
  const summary = summarizeJargonHits(hits);
  const exampleByKey = new Map<string, string>();
  for (const hit of hits) {
    const key = `${hit.file}::${hit.term}`;
    if (!exampleByKey.has(key)) exampleByKey.set(key, hit.text);
  }
  return Object.entries(summary)
    .filter(([key, count]) => count > (baseline[key] ?? 0))
    .map(([key, count]) => ({
      key,
      count,
      allowed: baseline[key] ?? 0,
      example: exampleByKey.get(key) ?? '',
    }));
}
