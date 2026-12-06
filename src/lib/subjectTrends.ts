export type TrendDateRange = '30d' | '3m' | 'semester' | 'custom' | 'all';

export const TREND_DATE_RANGE_OPTIONS: Array<{ id: TrendDateRange; label: string }> = [
  { id: '30d', label: 'Last 30 days' },
  { id: '3m', label: 'Last 3 months' },
  { id: 'semester', label: 'This Semester' },
  { id: 'custom', label: 'Custom Range' },
  { id: 'all', label: 'All time' },
];

export interface RawStudentAttempt {
  id?: string;
  assessment_id?: string;
  assessment_title?: string;
  title?: string;
  subject_name?: string;
  subject_label?: string;
  subject?: string;
  status?: string;
  submitted_at?: string | null;
  started_at?: string | null;
  created_at?: string | null;
  score?: number | null;
  total_score?: number | null;
  marks_awarded?: number | null;
  max_score?: number | null;
  total_marks?: number | null;
  percentage?: number | null;
  results_published?: boolean | null;
  assessment?: {
    title?: string;
    subject_name?: string;
    subject_label?: string;
    subject?: string;
    total_marks?: number;
    results_published?: boolean;
  } | null;
}

export interface SubjectTrendSummary {
  subject: string;
  color: string;
  count: number;
  averagePct: number;
  latestPct: number;
  firstPct: number;
  deltaPct: number;
  direction: 'improving' | 'steady' | 'needs_focus';
}

export interface TrendChartPoint {
  index: number;
  label: string;
  fullDate: string;
  assessmentTitle: string;
  subject: string;
  pct: number;
  [subjectKey: string]: string | number | null | undefined;
}

export interface SubjectTrendsModel {
  points: TrendChartPoint[];
  subjects: SubjectTrendSummary[];
  allSubjects: string[];
  overallAveragePct: number;
  overallDeltaPct: number;
  bestSubject: SubjectTrendSummary | null;
  totalGraded: number;
  totalUnfiltered: number;
  isEmpty: boolean;
  isEmptyAfterFilter: boolean;
}

// High-contrast, colorblind-conscious academic palette distinct across light & dark surfaces
export const TREND_SERIES_COLORS = [
  '#0F766E', // Deep Teal
  '#2563EB', // Royal Cobalt
  '#B45309', // Warm Ochre
  '#9F1239', // Editorial Roseberry
  '#6D28D9', // Academic Iris
  '#15803D', // Botanical Pine
  '#0E7490', // Slate Cyan
  '#C2410C', // Burnt Sienna
  '#4338CA', // Oxford Indigo
  '#BE185D', // Mulberry
];

export const SUBJECT_COLOR_STORAGE_PREFIX = 'papertrail:subject-trend-colors:v1:';

export function isValidHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(String(value || '').trim());
}

export function readSubjectColorMap(
  userId: string,
  storage?: Pick<Storage, 'getItem'>,
): Record<string, string> {
  const store = storage || (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return {};
  try {
    const raw = store.getItem(`${SUBJECT_COLOR_STORAGE_PREFIX}${userId || 'local'}`);
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && isValidHexColor(v)) {
        out[k] = v.toUpperCase();
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function writeSubjectColorMap(
  userId: string,
  map: Record<string, string>,
  storage?: Pick<Storage, 'setItem'>,
): void {
  const store = storage || (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return;
  try {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(map || {})) {
      if (typeof v === 'string' && isValidHexColor(v)) {
        clean[k] = v.toUpperCase();
      }
    }
    store.setItem(`${SUBJECT_COLOR_STORAGE_PREFIX}${userId || 'local'}`, JSON.stringify(clean));
  } catch {
    // Ignore storage quota errors
  }
}

export function getDateRangeCutoffMs(range: TrendDateRange, nowMs: number = Date.now()): number | null {
  if (range === 'all' || range === 'custom') return null;
  if (range === '30d') return nowMs - 30 * 24 * 60 * 60 * 1000;
  if (range === '3m') return nowMs - 92 * 24 * 60 * 60 * 1000;
  // This Semester: Jan 1 – Jun 30 (Spring) or Aug 1 – Dec 31 (Fall)
  const d = new Date(nowMs);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth(); // 0-indexed
  if (month >= 7) {
    return Date.UTC(year, 7, 1); // Aug 1
  }
  return Date.UTC(year, 0, 1); // Jan 1
}

function extractPercentage(a: RawStudentAttempt): number | null {
  if (typeof a.percentage === 'number' && Number.isFinite(a.percentage)) {
    return Math.max(0, Math.min(100, Math.round(a.percentage)));
  }
  const scored = a.score ?? a.total_score ?? a.marks_awarded;
  const max = a.max_score ?? a.total_marks ?? a.assessment?.total_marks;
  if (
    typeof scored === 'number' &&
    Number.isFinite(scored) &&
    typeof max === 'number' &&
    Number.isFinite(max) &&
    max > 0
  ) {
    return Math.max(0, Math.min(100, Math.round((scored / max) * 100)));
  }
  return null;
}

function extractSubjectName(a: RawStudentAttempt): string {
  const raw =
    a.subject_name ||
    a.subject_label ||
    a.subject ||
    a.assessment?.subject_name ||
    a.assessment?.subject_label ||
    a.assessment?.subject ||
    'General TEA';
  const cleaned = String(raw).trim();
  return cleaned || 'General TEA';
}

function formatShortDate(iso: string, fallbackIndex: number): { label: string; fullDate: string; ts: number; hasRealDate: boolean } {
  const parsed = iso ? new Date(iso) : null;
  if (parsed && !Number.isNaN(parsed.getTime())) {
    return {
      label: parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      fullDate: parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
      ts: parsed.getTime(),
      hasRealDate: true,
    };
  }
  return {
    label: `Test ${fallbackIndex + 1}`,
    fullDate: `Attempt ${fallbackIndex + 1}`,
    ts: fallbackIndex,
    hasRealDate: false,
  };
}

export function buildSubjectTrendsModel(
  attempts: RawStudentAttempt[],
  optionsOrMax:
    | number
    | {
        maxPoints?: number;
        dateRange?: TrendDateRange;
        customStart?: string;
        customEnd?: string;
        nowMs?: number;
        colorMap?: Record<string, string>;
      } = 30,
): SubjectTrendsModel {
  const opts =
    typeof optionsOrMax === 'number'
      ? { maxPoints: optionsOrMax, dateRange: 'all' as TrendDateRange }
      : optionsOrMax || {};
  const maxPoints = opts.maxPoints ?? 30;
  const dateRange = opts.dateRange ?? 'all';
  const customStart = String(opts.customStart || '').trim();
  const customEnd = String(opts.customEnd || '').trim();
  const nowMs = opts.nowMs ?? Date.now();
  const colorMap = opts.colorMap || {};

  const allNormalized = (Array.isArray(attempts) ? attempts : [])
    .map((a, idx) => {
      const pct = extractPercentage(a);
      if (pct === null) return null;
      const status = String(a.status || '').toLowerCase();
      if (status && status !== 'submitted' && status !== 'graded' && status !== 'published') {
        return null;
      }
      const iso = String(a.submitted_at || a.started_at || a.created_at || '');
      const dateInfo = formatShortDate(iso, idx);
      return {
        subject: extractSubjectName(a),
        title: String(a.assessment_title || a.title || a.assessment?.title || `Assessment ${idx + 1}`).trim(),
        pct,
        ...dateInfo,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => a.ts - b.ts);

  const allSubjects: string[] = [];
  for (const row of allNormalized) {
    if (!allSubjects.includes(row.subject)) allSubjects.push(row.subject);
  }

  if (allNormalized.length === 0) {
    return {
      points: [],
      subjects: [],
      allSubjects: [],
      overallAveragePct: 0,
      overallDeltaPct: 0,
      bestSubject: null,
      totalGraded: 0,
      totalUnfiltered: 0,
      isEmpty: true,
      isEmptyAfterFilter: false,
    };
  }

  let filteredRows = allNormalized;
  if (dateRange === 'custom') {
    const startParsed = customStart ? Date.parse(`${customStart}T00:00:00.000Z`) : Number.NaN;
    const endParsed = customEnd ? Date.parse(`${customEnd}T23:59:59.999Z`) : Number.NaN;
    let minTs = Number.isFinite(startParsed) ? startParsed : null;
    let maxTs = Number.isFinite(endParsed) ? endParsed : null;
    if (minTs !== null && maxTs !== null && minTs > maxTs) {
      const swapStart = Date.parse(`${customEnd}T00:00:00.000Z`);
      const swapEnd = Date.parse(`${customStart}T23:59:59.999Z`);
      minTs = Number.isFinite(swapStart) ? swapStart : maxTs;
      maxTs = Number.isFinite(swapEnd) ? swapEnd : minTs;
    }
    filteredRows = allNormalized.filter((r) => {
      if (!r.hasRealDate) return true;
      if (minTs !== null && r.ts < minTs) return false;
      if (maxTs !== null && r.ts > maxTs) return false;
      return true;
    });
  } else {
    const cutoffMs = getDateRangeCutoffMs(dateRange, nowMs);
    if (cutoffMs !== null) {
      filteredRows = allNormalized.filter((r) => !r.hasRealDate || r.ts >= cutoffMs);
    }
  }
  const filtered = filteredRows.slice(-maxPoints);

  if (filtered.length === 0) {
    return {
      points: [],
      subjects: [],
      allSubjects,
      overallAveragePct: 0,
      overallDeltaPct: 0,
      bestSubject: null,
      totalGraded: 0,
      totalUnfiltered: allNormalized.length,
      isEmpty: false,
      isEmptyAfterFilter: true,
    };
  }

  const subjectOrder: string[] = [];
  const bySubject = new Map<string, number[]>();
  for (const row of filtered) {
    if (!bySubject.has(row.subject)) {
      bySubject.set(row.subject, []);
      subjectOrder.push(row.subject);
    }
    bySubject.get(row.subject)!.push(row.pct);
  }

  const subjects: SubjectTrendSummary[] = subjectOrder.map((subject) => {
    const scores = bySubject.get(subject)!;
    const avg = Math.round(scores.reduce((sum, v) => sum + v, 0) / scores.length);
    const first = scores[0];
    const latest = scores[scores.length - 1];
    const delta = latest - first;
    const direction: SubjectTrendSummary['direction'] =
      delta >= 3 ? 'improving' : delta <= -3 ? 'needs_focus' : 'steady';
    const stableIdx = Math.max(0, allSubjects.indexOf(subject));
    const customColor = colorMap[subject];
    return {
      subject,
      color: customColor && isValidHexColor(customColor)
        ? customColor
        : TREND_SERIES_COLORS[stableIdx % TREND_SERIES_COLORS.length],
      count: scores.length,
      averagePct: avg,
      latestPct: latest,
      firstPct: first,
      deltaPct: delta,
      direction,
    };
  });

  const points: TrendChartPoint[] = filtered.map((row, idx) => {
    const pt: TrendChartPoint = {
      index: idx + 1,
      label: row.label,
      fullDate: row.fullDate,
      assessmentTitle: row.title,
      subject: row.subject,
      pct: row.pct,
    };
    pt[row.subject] = row.pct;
    return pt;
  });

  const overallAveragePct = Math.round(
    filtered.reduce((sum, r) => sum + r.pct, 0) / filtered.length,
  );
  const overallDeltaPct =
    filtered.length >= 2 ? filtered[filtered.length - 1].pct - filtered[0].pct : 0;
  const bestSubject = [...subjects].sort((a, b) => b.averagePct - a.averagePct)[0] || null;

  return {
    points,
    subjects,
    allSubjects,
    overallAveragePct,
    overallDeltaPct,
    bestSubject,
    totalGraded: filtered.length,
    totalUnfiltered: allNormalized.length,
    isEmpty: false,
    isEmptyAfterFilter: false,
  };
}

export const SAMPLE_TEA_TREND_ATTEMPTS: RawStudentAttempt[] = [
  { title: 'Diagnostic Algebra Baseline', subject_name: 'Mathematics', status: 'submitted', submitted_at: '2026-05-12T10:00:00Z', percentage: 58 },
  { title: 'STAAR Algebra Linear Check', subject_name: 'Mathematics', status: 'submitted', submitted_at: '2026-09-10T10:00:00Z', percentage: 64 },
  { title: 'Individuals & Societies Source A', subject_name: 'Individuals & Societies', status: 'submitted', submitted_at: '2026-09-18T10:00:00Z', percentage: 71 },
  { title: 'Sciences Lab Design FA1', subject_name: 'Sciences', status: 'submitted', submitted_at: '2026-09-25T10:00:00Z', percentage: 68 },
  { title: 'Quadratics Investigation', subject_name: 'Mathematics', status: 'submitted', submitted_at: '2026-10-08T10:00:00Z', percentage: 74 },
  { title: 'Fairness & Development Essay', subject_name: 'Individuals & Societies', status: 'submitted', submitted_at: '2026-10-19T10:00:00Z', percentage: 79 },
  { title: 'Stoichiometry & Energy Quiz', subject_name: 'Sciences', status: 'submitted', submitted_at: '2026-11-02T10:00:00Z', percentage: 77 },
  { title: 'Functions & Modeling Mock', subject_name: 'Mathematics', status: 'submitted', submitted_at: '2026-11-16T10:00:00Z', percentage: 85 },
  { title: 'Global Governance Synthesis', subject_name: 'Individuals & Societies', status: 'submitted', submitted_at: '2026-11-28T10:00:00Z', percentage: 88 },
  { title: 'Experimental Evaluation SA', subject_name: 'Sciences', status: 'submitted', submitted_at: '2026-12-03T10:00:00Z', percentage: 84 },
];
