/**
 * Offline cache for computed model insights, backed by safeLocalStore
 * (schema-versioned, corrupt-cache quarantine, quota tolerance).
 *
 * Each insight keeps plain language for the card and the exact formula plus
 * live variables for the optional "How this is calculated" popover.
 */

import { defaultSafeStorage, readSafeJson, writeSafeJson, type SafeStorage } from '../storage/safeLocalStore.ts';

export interface ModelInsight {
  id: string;
  label: string;
  plainLanguage: string;
  formula: string;
  variables: Record<string, number | string>;
  computedAtMs: number;
}

const INSIGHTS_KEY = 'papertrail:model-insights:v1';
const INSIGHTS_VERSION = 1;
const MAX_INSIGHTS = 200;

export function readModelInsights(storage: SafeStorage | null = defaultSafeStorage()): ModelInsight[] {
  const result = readSafeJson<ModelInsight[]>(storage, INSIGHTS_KEY, {
    schemaVersion: INSIGHTS_VERSION,
    fallback: [],
    // Insights are derived: a corrupted cache should be rebuilt, not resurrected.
    restoreFromBackup: false,
  });
  return Array.isArray(result.data)
    ? result.data.filter((item) => item && typeof item.id === 'string' && typeof item.label === 'string')
    : [];
}

export function writeModelInsights(
  insights: ModelInsight[],
  storage: SafeStorage | null = defaultSafeStorage(),
): { ok: boolean; reason?: string } {
  const bounded = (Array.isArray(insights) ? insights : []).slice(0, MAX_INSIGHTS);
  return writeSafeJson(storage, INSIGHTS_KEY, bounded, INSIGHTS_VERSION);
}
