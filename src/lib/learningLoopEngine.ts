export interface CriterionBreakdownBand {
  name: string;
  awarded: number | null;
  maxMarks: number;
  percent: number | null;
  bandLabel: 'Exemplary' | 'Proficient' | 'Developing' | 'Emerging' | 'Pending';
  bandTone: 'strong' | 'solid' | 'developing' | 'revisit' | 'pending';
  gapNote: string;
}

export function buildCriterionBreakdownBands(
  criteria: Array<{ name?: string; max_marks?: number; marks_awarded?: number | null }>,
): CriterionBreakdownBand[] {
  if (!Array.isArray(criteria) || criteria.length === 0) return [];
  return criteria.map((item) => {
    const name = String(item?.name || 'Criterion').trim();
    const maxMarks = Math.max(0, Number(item?.max_marks || 0));
    const rawAwarded = item?.marks_awarded;
    const awarded =
      rawAwarded !== null && rawAwarded !== undefined && Number.isFinite(Number(rawAwarded))
        ? Math.max(0, Number(rawAwarded))
        : null;

    if (awarded === null || maxMarks <= 0) {
      return {
        name,
        awarded,
        maxMarks,
        percent: null,
        bandLabel: 'Pending',
        bandTone: 'pending',
        gapNote: 'Awaiting criterion scoring from teacher or rubric evaluation.',
      };
    }

    const percent = Math.max(0, Math.min(100, Math.round((awarded / maxMarks) * 100)));
    const lost = Number(Math.max(0, maxMarks - awarded).toFixed(2));
    if (percent >= 85) {
      return {
        name,
        awarded,
        maxMarks,
        percent,
        bandLabel: 'Exemplary',
        bandTone: 'strong',
        gapNote: lost > 0 ? `Strong mastery (${lost} pt refinement possible for full marks).` : 'Full criterion credit earned.',
      };
    }
    if (percent >= 68) {
      return {
        name,
        awarded,
        maxMarks,
        percent,
        bandLabel: 'Proficient',
        bandTone: 'solid',
        gapNote: `Solid execution — recover ${lost} pt by sharpening precision and explicit justification.`,
      };
    }
    if (percent >= 45) {
      return {
        name,
        awarded,
        maxMarks,
        percent,
        bandLabel: 'Developing',
        bandTone: 'developing',
        gapNote: `Partial understanding (−${lost} pts). Focus practice on complete criterion steps.`,
      };
    }
    return {
      name,
      awarded,
      maxMarks,
      percent,
      bandLabel: 'Emerging',
      bandTone: 'revisit',
      gapNote: `Priority recovery target (−${lost} pts). Re-learn core concept and retry a similar variant.`,
    };
  });
}

export interface QuestionTagMeta {
  standard_code?: string;
  estimated_minutes?: number;
}

export function buildQuestionTagMap(questions: Array<Record<string, any>>): Record<string, QuestionTagMeta> {
  const out: Record<string, QuestionTagMeta> = {};
  (questions || []).forEach((q, idx) => {
    const std = String(q?.standard_code || '').trim().slice(0, 64);
    const estRaw = Number(q?.estimated_minutes);
    const est = Number.isFinite(estRaw) && estRaw > 0 ? Math.min(180, Math.round(estRaw)) : undefined;
    if (!std && est === undefined) return;
    const key = String(q?.id || q?.label || `idx-${idx}`);
    out[key] = {
      ...(std ? { standard_code: std } : {}),
      ...(est !== undefined ? { estimated_minutes: est } : {}),
    };
  });
  return out;
}

export function hydrateQuestionTagMeta(
  question: Record<string, any>,
  idx: number,
  tagMap?: Record<string, QuestionTagMeta> | null,
): { standard_code: string; estimated_minutes: string } {
  const directStd = String(question?.standard_code || '').trim();
  const directEst = question?.estimated_minutes;
  const fromMap =
    tagMap?.[String(question?.id || '')] ||
    tagMap?.[String(question?.label || '')] ||
    tagMap?.[`idx-${idx}`];
  const std = directStd || String(fromMap?.standard_code || '').trim();
  const estVal =
    directEst !== undefined && directEst !== '' && Number(directEst) > 0
      ? Number(directEst)
      : fromMap?.estimated_minutes;
  return {
    standard_code: std,
    estimated_minutes: estVal && Number.isFinite(Number(estVal)) ? String(estVal) : '',
  };
}

export interface HeatmapMasteryItem {
  question_id: string;
  assessment_title: string;
  label: string;
  prompt: string;
  average_percent: number;
  graded_count: number;
  max_marks: number;
}

export function computeLowestMasteryAlerts(
  heatmap: HeatmapMasteryItem[],
  thresholdPercent = 50,
  limit = 4,
): HeatmapMasteryItem[] {
  if (!Array.isArray(heatmap) || heatmap.length === 0) return [];
  return heatmap
    .filter((item) => Number(item.graded_count || 0) > 0 && Number(item.average_percent ?? 100) < thresholdPercent)
    .slice()
    .sort((a, b) => Number(a.average_percent) - Number(b.average_percent))
    .slice(0, limit);
}

export interface MistakeBankEntry {
  id: string;
  subject: string;
  assessmentTitle: string;
  label: string;
  topicOrStandard: string;
  promptPreview: string;
  lostMarksNote: string;
  practiced: boolean;
  savedAt: string;
}

function mistakeBankKey(studentId: string): string {
  return `papertrail:mistake-bank:v1:${String(studentId || 'local').trim()}`;
}

export function loadMistakeBank(studentId: string): MistakeBankEntry[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(mistakeBankKey(studentId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveMistakeBank(studentId: string, entries: MistakeBankEntry[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(mistakeBankKey(studentId), JSON.stringify(entries.slice(0, 40)));
  } catch {}
}

export function upsertMistakeBankEntry(
  existing: MistakeBankEntry[],
  entry: Omit<MistakeBankEntry, 'savedAt' | 'practiced'>,
): MistakeBankEntry[] {
  const cleanId = String(entry.id || '').trim();
  if (!cleanId) return existing;
  const idx = existing.findIndex((it) => it.id === cleanId);
  const nextItem: MistakeBankEntry = {
    ...entry,
    id: cleanId,
    practiced: idx >= 0 ? existing[idx].practiced : false,
    savedAt: new Date().toISOString(),
  };
  if (idx >= 0) {
    const copy = existing.slice();
    copy[idx] = nextItem;
    return copy;
  }
  return [nextItem, ...existing].slice(0, 40);
}

export function toggleMistakePracticed(existing: MistakeBankEntry[], id: string): MistakeBankEntry[] {
  return existing.map((it) => (it.id === id ? { ...it, practiced: !it.practiced } : it));
}

export function removeMistakeBankEntry(existing: MistakeBankEntry[], id: string): MistakeBankEntry[] {
  return existing.filter((it) => it.id !== id);
}
