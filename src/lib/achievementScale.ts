export interface AchievementBand {
  id: string;
  label: string;
  gradeCode: string;
  minPct: number;
  maxPct: number;
  descriptor: string;
  colorHex: string;
}

export interface AchievementScaleDefinition {
  id: string;
  name: string;
  description: string;
  bands: AchievementBand[];
}

export interface DualScoreEvaluation {
  pointsEarned: number;
  totalPoints: number;
  rawPointsLabel: string;
  percentage: number | null;
  percentageLabel: string;
  band: AchievementBand | null;
  achievementLabel: string;
  gradeCode: string;
  transparentSummary: string;
  mappingRule: string;
}

export const BUILT_IN_ACHIEVEMENT_SCALES: AchievementScaleDefinition[] = [
  {
    id: 'standard_mastery',
    name: 'Criterion Mastery (4-Band)',
    description: 'Separates raw test points from four transparent mastery bands.',
    bands: [
      {
        id: 'emerging',
        label: 'Emerging',
        gradeCode: 'Level 1',
        minPct: 0,
        maxPct: 39,
        descriptor: 'Beginning to recall core concepts; requires structured scaffolding.',
        colorHex: '#B85C4F',
      },
      {
        id: 'developing',
        label: 'Developing',
        gradeCode: 'Level 2',
        minPct: 40,
        maxPct: 64,
        descriptor: 'Applies familiar methods with occasional gaps in reasoning or accuracy.',
        colorHex: '#C88A3B',
      },
      {
        id: 'secure',
        label: 'Secure',
        gradeCode: 'Level 3',
        minPct: 65,
        maxPct: 84,
        descriptor: 'Consistently applies key techniques with clear, accurate justification.',
        colorHex: '#4F8A6E',
      },
      {
        id: 'advanced',
        label: 'Advanced',
        gradeCode: 'Level 4',
        minPct: 85,
        maxPct: 100,
        descriptor: 'Synthesises ideas fluently across unseen contexts with nuanced judgement.',
        colorHex: '#3B78A8',
      },
    ],
  },
  {
    id: 'ib_myp_1_8',
    name: 'IB MYP Criterion (0–8)',
    description: 'Standard IB Middle Years Programme achievement-level bands.',
    bands: [
      {
        id: 'myp_0',
        label: 'Not Demonstrated',
        gradeCode: '0',
        minPct: 0,
        maxPct: 0,
        descriptor: 'Work does not reach a standard described by any descriptor below.',
        colorHex: '#7A746E',
      },
      {
        id: 'myp_1_2',
        label: 'Limited',
        gradeCode: '1–2',
        minPct: 1,
        maxPct: 34,
        descriptor: 'Limited recall and basic attempt at techniques in familiar situations.',
        colorHex: '#B85C4F',
      },
      {
        id: 'myp_3_4',
        label: 'Adequate',
        gradeCode: '3–4',
        minPct: 35,
        maxPct: 59,
        descriptor: 'Adequate understanding; communicates ideas with some consistency.',
        colorHex: '#C88A3B',
      },
      {
        id: 'myp_5_6',
        label: 'Substantial',
        gradeCode: '5–6',
        minPct: 60,
        maxPct: 82,
        descriptor: 'Substantial command; analyses and selects appropriate strategies effectively.',
        colorHex: '#4F8A6E',
      },
      {
        id: 'myp_7_8',
        label: 'Excellent',
        gradeCode: '7–8',
        minPct: 83,
        maxPct: 100,
        descriptor: 'Perceptive, thorough, and consistently effective across complex tasks.',
        colorHex: '#3B78A8',
      },
    ],
  },
  {
    id: 'ib_dp_1_7',
    name: 'IB Diploma (1–7)',
    description: 'Editable Diploma Programme boundary mapping from raw paper points.',
    bands: [
      { id: 'dp_1', label: 'Very Poor', gradeCode: '1', minPct: 0, maxPct: 19, descriptor: 'Minimal achievement across assessment objectives.', colorHex: '#9C443B' },
      { id: 'dp_2', label: 'Poor', gradeCode: '2', minPct: 20, maxPct: 34, descriptor: 'Limited knowledge and weak application of techniques.', colorHex: '#B85C4F' },
      { id: 'dp_3', label: 'Mediocre', gradeCode: '3', minPct: 35, maxPct: 48, descriptor: 'Basic competence on routine items with frequent omissions.', colorHex: '#C4793B' },
      { id: 'dp_4', label: 'Satisfactory', gradeCode: '4', minPct: 49, maxPct: 61, descriptor: 'Sound foundational understanding and clear structure.', colorHex: '#C89B3B' },
      { id: 'dp_5', label: 'Good', gradeCode: '5', minPct: 62, maxPct: 73, descriptor: 'Consistent command with solid analytical evidence.', colorHex: '#5C8A58' },
      { id: 'dp_6', label: 'Very Good', gradeCode: '6', minPct: 74, maxPct: 84, descriptor: 'Strong synthesis, precise terminology, and critical evaluation.', colorHex: '#3D8273' },
      { id: 'dp_7', label: 'Excellent', gradeCode: '7', minPct: 85, maxPct: 100, descriptor: 'Outstanding insight, rigour, and sophistication throughout.', colorHex: '#3B78A8' },
    ],
  },
  {
    id: 'cambridge_igcse',
    name: 'Cambridge IGCSE / O-Level (A*–U)',
    description: 'Editable external grade boundary template.',
    bands: [
      { id: 'u', label: 'Ungraded', gradeCode: 'U', minPct: 0, maxPct: 29, descriptor: 'Below minimum threshold evidence.', colorHex: '#7A746E' },
      { id: 'e', label: 'Basic', gradeCode: 'E', minPct: 30, maxPct: 44, descriptor: 'Shows recall of core facts in simple prompts.', colorHex: '#B85C4F' },
      { id: 'd', label: 'Developing', gradeCode: 'D', minPct: 45, maxPct: 54, descriptor: 'Demonstrates routine skills with partial accuracy.', colorHex: '#C4793B' },
      { id: 'c', label: 'Competent', gradeCode: 'C', minPct: 55, maxPct: 66, descriptor: 'Reliable performance across core syllabus objectives.', colorHex: '#C89B3B' },
      { id: 'b', label: 'Strong', gradeCode: 'B', minPct: 67, maxPct: 77, descriptor: 'Well-developed application and logical argument.', colorHex: '#4F8A6E' },
      { id: 'a', label: 'High', gradeCode: 'A', minPct: 78, maxPct: 88, descriptor: 'Thorough mastery across extended objectives.', colorHex: '#3D8273' },
      { id: 'a_star', label: 'Distinction', gradeCode: 'A*', minPct: 89, maxPct: 100, descriptor: 'Exceptional precision, independence, and synthesis.', colorHex: '#3B78A8' },
    ],
  },
];

export function cloneAchievementScale(scale: AchievementScaleDefinition): AchievementScaleDefinition {
  return {
    ...scale,
    bands: scale.bands.map((b) => ({ ...b })),
  };
}

export function getAchievementScaleById(scaleId?: string | null): AchievementScaleDefinition {
  const found = BUILT_IN_ACHIEVEMENT_SCALES.find((s) => s.id === scaleId);
  return cloneAchievementScale(found || BUILT_IN_ACHIEVEMENT_SCALES[0]);
}

export function evaluatePointsVsAchievement(
  pointsEarned: number,
  totalPoints: number,
  scale: AchievementScaleDefinition = BUILT_IN_ACHIEVEMENT_SCALES[0],
): DualScoreEvaluation {
  const safeTotal = Number.isFinite(totalPoints) && totalPoints > 0 ? totalPoints : 0;
  const safeEarned = Number.isFinite(pointsEarned) ? Math.max(0, pointsEarned) : 0;
  const earnedStr = Number.isInteger(safeEarned) ? String(safeEarned) : safeEarned.toFixed(1);
  const totalStr = Number.isInteger(safeTotal) ? String(safeTotal) : safeTotal.toFixed(1);
  const rawPointsLabel = safeTotal > 0 ? `${earnedStr}/${totalStr} pts` : `${earnedStr} pts`;

  if (safeTotal <= 0) {
    return {
      pointsEarned: safeEarned,
      totalPoints: 0,
      rawPointsLabel,
      percentage: null,
      percentageLabel: '—',
      band: null,
      achievementLabel: 'Not yet mapped',
      gradeCode: '—',
      transparentSummary: `${rawPointsLabel} · Add total marks to map to an achievement level`,
      mappingRule: `${scale.name}: waiting for total test points (> 0).`,
    };
  }

  const pct = Math.min(100, Math.max(0, Math.round((safeEarned / safeTotal) * 100)));
  const sorted = [...scale.bands].sort((a, b) => a.minPct - b.minPct);
  let matched = sorted.find((b) => pct >= b.minPct && pct <= b.maxPct) || null;
  if (!matched && sorted.length > 0) {
    matched = pct >= sorted[sorted.length - 1].maxPct ? sorted[sorted.length - 1] : sorted[0];
  }

  const achievementLabel = matched ? matched.label : 'Unmapped';
  const gradeCode = matched ? matched.gradeCode : '—';
  const mappingRule = matched
    ? `${scale.name}: ${matched.minPct}%–${matched.maxPct}% maps to ${matched.label} (${matched.gradeCode})`
    : `${scale.name}: no band matched ${pct}%`;

  return {
    pointsEarned: safeEarned,
    totalPoints: safeTotal,
    rawPointsLabel,
    percentage: pct,
    percentageLabel: `${pct}%`,
    band: matched,
    achievementLabel,
    gradeCode,
    transparentSummary: `${earnedStr}/${totalStr} points (${pct}%) → ${achievementLabel} (${gradeCode})`,
    mappingRule,
  };
}

export function validateAchievementBands(bands: AchievementBand[]): string[] {
  const issues: string[] = [];
  if (!bands.length) {
    issues.push('Add at least one achievement band.');
    return issues;
  }
  const sorted = [...bands].sort((a, b) => a.minPct - b.minPct);
  for (const b of sorted) {
    if (!b.label.trim()) issues.push('Every achievement band needs a label.');
    if (b.minPct < 0 || b.maxPct > 100 || b.minPct > b.maxPct) {
      issues.push(`Band "${b.label || b.id}" has an invalid range (${b.minPct}%–${b.maxPct}%).`);
    }
  }
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (curr.minPct <= prev.maxPct) {
      issues.push(`Bands "${prev.label}" and "${curr.label}" overlap at ${curr.minPct}%.`);
    } else if (curr.minPct > prev.maxPct + 1) {
      issues.push(`Gap between "${prev.label}" (ends ${prev.maxPct}%) and "${curr.label}" (starts ${curr.minPct}%).`);
    }
  }
  return issues;
}

export function achievementScaleStorageKey(assessmentId?: string | null): string {
  return assessmentId
    ? `papertrail.achievementScale.v1.${assessmentId}`
    : 'papertrail.achievementScale.v1.default';
}

export function loadSavedAchievementScale(assessmentId?: string | null): AchievementScaleDefinition {
  try {
    if (typeof window === 'undefined') return getAchievementScaleById('standard_mastery');
    const raw =
      window.localStorage.getItem(achievementScaleStorageKey(assessmentId)) ||
      window.localStorage.getItem(achievementScaleStorageKey(null));
    if (raw) {
      const parsed = JSON.parse(raw) as AchievementScaleDefinition;
      if (parsed && Array.isArray(parsed.bands) && parsed.bands.length > 0) {
        return parsed;
      }
    }
  } catch {
    // ignore storage errors
  }
  return getAchievementScaleById('standard_mastery');
}

export function persistAchievementScale(
  scale: AchievementScaleDefinition,
  assessmentId?: string | null,
): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(achievementScaleStorageKey(assessmentId), JSON.stringify(scale));
  } catch {
    // ignore storage errors
  }
}
