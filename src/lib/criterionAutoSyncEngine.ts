export interface CriterionDescriptorLike {
  id: string;
  name: string;
  max_level?: number;
}

export interface QuestionCriterionAllocation {
  criterion_id: string;
  max_marks: number;
}

export interface DetectedCriterionTag {
  rawText: string;
  criterionKey: string; // e.g. 'A', 'B', 'C', 'D', or custom label
  marks: number;
}

export interface SyncedCriterionRow {
  criterion_id: string;
  criterion_name: string;
  criterion_key: string;
  total_marks: number;
  question_count: number;
  source: 'structured' | 'inline' | 'mixed';
}

export interface CriterionAutoSyncSummary {
  breakdown: SyncedCriterionRow[];
  totalCriteriaMarks: number;
  totalPaperMarks: number;
  syncedQuestionCount: number;
  inlineDetectedCount: number;
  hasAnyCriteria: boolean;
  /** Non-empty when structured allocations exist or inline tags were parsed */
  statusLabel: string;
  /** Per-question suggested structured criterion link patches when parsed from inline prompt text */
  suggestedPatches: Record<number, { criteria: QuestionCriterionAllocation[]; marks?: number }>;
}

const NON_GRADABLE_TYPES = new Set(['section', 'content']);

function extractCriterionLetter(raw: string): string {
  const m = String(raw || '')
    .trim()
    .match(/^(?:criterion|crit\.?|objective|obj\.?)\s*([a-z0-9]+)/i);
  if (m) return m[1].toUpperCase();
  const single = String(raw || '').trim().match(/^([A-H])\b/i);
  return single ? single[1].toUpperCase() : String(raw || '').trim().toUpperCase().slice(0, 6);
}

/**
 * Parses inline criterion & mark tags from question stems/labels such as:
 *   "Criterion A: 4m"
 *   "[Crit B · 6 marks]"
 *   "(Crit. C - 5 pts)"
 *   "Criterion D (8 marks)"
 */
export function parseInlineCriterionMarks(text: string): DetectedCriterionTag[] {
  const src = String(text || '');
  if (!src.trim()) return [];
  const results: DetectedCriterionTag[] = [];
  const seen = new Set<string>();

  const regex =
    /(?:^|[\s([{\n•\-|])(?:criterion|crit\.?|objective|obj\.?)\s*([a-z0-9]{1,3})\s*(?:[:\-–·•|]|\s)+\s*\(?\s*(\d+(?:\.\d+)?)\s*(?:marks?|pts?|points?|m\b|\/?\s*\d*)\)?[\]\)}]?/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(src)) !== null) {
    const key = match[1].toUpperCase();
    const marks = Number(match[2]);
    if (!Number.isFinite(marks) || marks < 0 || marks > 200) continue;
    const dedupeKey = `${key}:${marks}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    results.push({
      rawText: match[0].trim(),
      criterionKey: key,
      marks,
    });
  }
  return results;
}

/**
 * Extracts standalone inline mark annotation from text such as "[6 marks]" or "(4m)" when present.
 */
export function parseInlineTotalMarks(text: string): number | null {
  const src = String(text || '');
  const m = src.match(/[\[(]\s*(\d+(?:\.\d+)?)\s*(?:marks?|pts?|points?|m)\s*[\])]/i);
  if (!m) return null;
  const val = Number(m[1]);
  return Number.isFinite(val) && val > 0 && val <= 500 ? val : null;
}

export function resolveCriterionMatch(
  keyOrId: string,
  availableCriteria: CriterionDescriptorLike[],
): CriterionDescriptorLike | null {
  if (!availableCriteria.length) return null;
  const exactId = availableCriteria.find((c) => c.id === keyOrId);
  if (exactId) return exactId;
  const normKey = extractCriterionLetter(keyOrId);
  return (
    availableCriteria.find((c) => extractCriterionLetter(c.name) === normKey) ||
    availableCriteria.find((c) => c.name.toLowerCase().includes(`criterion ${normKey.toLowerCase()}`)) ||
    null
  );
}

/**
 * Scans every question & subpart in the assessment and aggregates exact per-criterion totals
 * plus overall paper marks in real time.
 */
export function computeCriterionAutoSync(
  questions: Array<Record<string, any>>,
  availableCriteria: CriterionDescriptorLike[],
): CriterionAutoSyncSummary {
  const gradable = (Array.isArray(questions) ? questions : []).filter(
    (q) => q && !NON_GRADABLE_TYPES.has(String(q.question_type || 'long')),
  );

  // Determine parent IDs that have children so we don't double-count wrapper stems
  const parentIdsWithChildren = new Set<string>();
  for (const q of gradable) {
    const pid = String(q.parent_id || '').trim();
    if (pid) parentIdsWithChildren.add(pid);
  }

  const bucketMap = new Map<string, SyncedCriterionRow>();
  const suggestedPatches: Record<number, { criteria: QuestionCriterionAllocation[]; marks?: number }> = {};

  let totalPaperMarks = 0;
  let syncedQuestionCount = 0;
  let inlineDetectedCount = 0;

  (Array.isArray(questions) ? questions : []).forEach((q, qIndex) => {
    if (!q || NON_GRADABLE_TYPES.has(String(q.question_type || 'long'))) return;
    const qId = String(q.id || q.client_id || '');
    const hasSubparts = qId && parentIdsWithChildren.has(qId);

    const structuredLinks: QuestionCriterionAllocation[] = Array.isArray(q.criteria)
      ? q.criteria
          .filter((c: any) => c && c.criterion_id && Number(c.max_marks) > 0)
          .map((c: any) => ({
            criterion_id: String(c.criterion_id),
            max_marks: Math.round(Number(c.max_marks) * 100) / 100,
          }))
      : [];

    const combinedText = `${String(q.label || '')} ${String(q.prompt || '')} ${String(q.source || '')}`;
    const inlineTags = parseInlineCriterionMarks(combinedText);

    if (!hasSubparts) {
      totalPaperMarks += Math.max(0, Number(q.marks) || 0);
    }

    if (structuredLinks.length > 0) {
      syncedQuestionCount += 1;
      for (const link of structuredLinks) {
        const matched = resolveCriterionMatch(link.criterion_id, availableCriteria);
        const key = matched ? matched.id : link.criterion_id;
        const critName = matched?.name || link.criterion_id;
        const critKey = extractCriterionLetter(critName);
        const existing = bucketMap.get(key);
        if (existing) {
          existing.total_marks = Math.round((existing.total_marks + link.max_marks) * 100) / 100;
          existing.question_count += 1;
        } else {
          bucketMap.set(key, {
            criterion_id: key,
            criterion_name: critName,
            criterion_key: critKey,
            total_marks: link.max_marks,
            question_count: 1,
            source: 'structured',
          });
        }
      }
      return;
    }

    if (inlineTags.length > 0) {
      inlineDetectedCount += 1;
      syncedQuestionCount += 1;
      const patchLinks: QuestionCriterionAllocation[] = [];
      let inlineSum = 0;

      for (const tag of inlineTags) {
        inlineSum += tag.marks;
        const matched = resolveCriterionMatch(tag.criterionKey, availableCriteria);
        const bucketId = matched ? matched.id : `inline:${tag.criterionKey}`;
        const bucketName = matched ? matched.name : `Criterion ${tag.criterionKey}`;
        if (matched) {
          patchLinks.push({ criterion_id: matched.id, max_marks: tag.marks });
        }
        const existing = bucketMap.get(bucketId);
        if (existing) {
          existing.total_marks = Math.round((existing.total_marks + tag.marks) * 100) / 100;
          existing.question_count += 1;
          if (existing.source === 'structured') existing.source = 'mixed';
        } else {
          bucketMap.set(bucketId, {
            criterion_id: bucketId,
            criterion_name: bucketName,
            criterion_key: tag.criterionKey,
            total_marks: tag.marks,
            question_count: 1,
            source: 'inline',
          });
        }
      }

      if (patchLinks.length > 0 || inlineSum > 0) {
        suggestedPatches[qIndex] = {
          criteria: patchLinks,
          ...(inlineSum > 0 && Number(q.marks || 0) <= 1 ? { marks: inlineSum } : {}),
        };
      }
    }
  });

  const breakdown = Array.from(bucketMap.values()).sort((a, b) =>
    a.criterion_key.localeCompare(b.criterion_key, undefined, { numeric: true }),
  );
  const totalCriteriaMarks = Math.round(
    breakdown.reduce((acc, row) => acc + row.total_marks, 0) * 100,
  ) / 100;
  totalPaperMarks = Math.round(totalPaperMarks * 100) / 100;

  return {
    breakdown,
    totalCriteriaMarks,
    totalPaperMarks,
    syncedQuestionCount,
    inlineDetectedCount,
    hasAnyCriteria: breakdown.length > 0,
    statusLabel: breakdown.length
      ? `Auto-synced from ${syncedQuestionCount} question${syncedQuestionCount === 1 ? '' : 's'}`
      : 'No criterion tags detected yet',
    suggestedPatches,
  };
}
