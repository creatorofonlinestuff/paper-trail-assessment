import type {
  AggregationMethod,
  AggregationRules,
  CompetencyNodeDefinition,
  FrameworkVersionDefinition,
  ScaleBand,
  ScaleConfig,
  TerminologyMap,
} from './types.ts';

export const DEFAULT_TERMINOLOGY: TerminologyMap = {
  assessment: 'Assessment',
  criterion: 'Criterion',
  term: 'Term',
  grade: 'Grade',
};

export const DEFAULT_AGGREGATION_RULES: AggregationRules = {
  method: 'weighted_mean',
  recencyBias: 0.65,
  minimumThresholdPerNode: 0.75,
  requireAllNodes: false,
  bestFitWindow: 3,
  minEvidence: 2,
  consistencyRatio: 0.6,
};

export const DEFAULT_SCALE: ScaleConfig = {
  type: 'ordinal_band',
  min: 0,
  max: 8,
  bands: [
    { id: 'myp_0', label: 'Not Demonstrated', gradeCode: '0', minPct: 0, maxPct: 0 },
    { id: 'myp_1_2', label: 'Limited', gradeCode: '1–2', minPct: 1, maxPct: 34 },
    { id: 'myp_3_4', label: 'Adequate', gradeCode: '3–4', minPct: 35, maxPct: 59 },
    { id: 'myp_5_6', label: 'Substantial', gradeCode: '5–6', minPct: 60, maxPct: 82 },
    { id: 'myp_7_8', label: 'Excellent', gradeCode: '7–8', minPct: 83, maxPct: 100 },
  ],
};

export const AGGREGATION_METHODS: AggregationMethod[] = [
  'weighted_mean',
  'decaying_avg',
  'conjunctive_hurdle',
  'best_fit_mode',
  'narrative_only',
];

const SCALE_TYPES = new Set(['numeric', 'ordinal_band', 'boolean_mastery']);
const CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,49}$/;
const MAX_DIRECTIVE_CHARS = 4000;
const MAX_DESCRIPTOR_CHARS = 2000;
const MAX_DEPTH = 8;

function cleanText(value: unknown, maxLength: number): string {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export function normalizeTerminology(input?: Partial<TerminologyMap> | null): TerminologyMap {
  const map: TerminologyMap = { ...DEFAULT_TERMINOLOGY };
  for (const [key, value] of Object.entries(input || {})) {
    const clean = cleanText(value, 80);
    if (clean) map[key] = clean;
  }
  return map;
}

export function normalizeAggregationRules(input?: Partial<AggregationRules> | null): AggregationRules {
  const merged = { ...DEFAULT_AGGREGATION_RULES, ...(input || {}) };
  return {
    ...merged,
    method: AGGREGATION_METHODS.includes(merged.method) ? merged.method : 'weighted_mean',
    recencyBias: clamp01(merged.recencyBias, DEFAULT_AGGREGATION_RULES.recencyBias!),
    minimumThresholdPerNode: clamp01(
      merged.minimumThresholdPerNode,
      DEFAULT_AGGREGATION_RULES.minimumThresholdPerNode!,
      0.01,
    ),
    requireAllNodes: Boolean(merged.requireAllNodes),
    bestFitWindow: Math.max(1, Math.round(Number(merged.bestFitWindow) || 3)),
    minEvidence: Math.max(1, Math.round(Number(merged.minEvidence) || 2)),
    consistencyRatio: clamp01(merged.consistencyRatio, 0.6, 0.01),
  };
}

export function normalizeScaleConfig(input?: Partial<ScaleConfig> | null): ScaleConfig {
  const scale = input || {};
  const bands = Array.isArray(scale.bands) && scale.bands.length
    ? scale.bands.map((band, index) => ({
        id: cleanText(band?.id, 60) || `band_${index + 1}`,
        label: cleanText(band?.label, 80) || `Band ${index + 1}`,
        gradeCode: cleanText(band?.gradeCode, 20) || String(index + 1),
        minPct: clampPercent(band?.minPct),
        maxPct: clampPercent(band?.maxPct),
        descriptor: band?.descriptor ? cleanText(band.descriptor, MAX_DESCRIPTOR_CHARS) : undefined,
      }))
    : DEFAULT_SCALE.bands.map((band) => ({ ...band }));
  return {
    type: SCALE_TYPES.has(String(scale.type)) ? (scale.type as ScaleConfig['type']) : 'ordinal_band',
    min: Number.isFinite(Number(scale.min)) ? Number(scale.min) : 0,
    max: Number.isFinite(Number(scale.max)) ? Number(scale.max) : bands.length,
    labels: Array.isArray(scale.labels) ? scale.labels.map((label) => cleanText(label, 60)).filter(Boolean) : [],
    bands,
  };
}

export interface FrameworkDefinitionInput
  extends Omit<Partial<FrameworkVersionDefinition>, 'scaleConfig' | 'aggregationRules' | 'terminologyMap'> {
  name?: string;
  scaleConfig?: Partial<ScaleConfig> | null;
  aggregationRules?: Partial<AggregationRules> | null;
  terminologyMap?: Partial<TerminologyMap> | null;
}

export function normalizeFrameworkDefinition(input: FrameworkDefinitionInput): FrameworkVersionDefinition {
  return {
    id: input.id,
    frameworkId: input.frameworkId,
    name: cleanText(input.name, 150) || 'Untitled Framework',
    version: cleanText(input.version, 20) || '1.0',
    isExperimental: Boolean(input.isExperimental),
    scaleConfig: normalizeScaleConfig(input.scaleConfig),
    aggregationRules: normalizeAggregationRules(input.aggregationRules),
    terminologyMap: normalizeTerminology(input.terminologyMap),
    aiPedagogicalDirective: cleanText(input.aiPedagogicalDirective, MAX_DIRECTIVE_CHARS),
  };
}

/**
 * Returns human-readable problems. An empty array means the definition is
 * internally consistent and safe to compile into an AI prompt.
 */
export function validateFrameworkDefinition(definition: FrameworkVersionDefinition): string[] {
  const issues: string[] = [];
  if (!cleanText(definition?.name, 150)) issues.push('Framework name is required.');
  if (!cleanText(definition?.version, 20)) issues.push('Framework version is required.');

  const scale = definition?.scaleConfig;
  if (!scale || !SCALE_TYPES.has(scale.type)) {
    issues.push('Scale type must be numeric, ordinal_band or boolean_mastery.');
  } else {
    issues.push(...validateScale(scale));
  }

  const rules = definition?.aggregationRules;
  if (!rules || !AGGREGATION_METHODS.includes(rules.method)) {
    issues.push('Choose a supported aggregation method.');
  } else {
    if (rules.recencyBias != null && (rules.recencyBias <= 0 || rules.recencyBias > 1)) {
      issues.push('Recency bias must be greater than 0 and at most 1.');
    }
    if (rules.method === 'conjunctive_hurdle') {
      const threshold = Number(rules.minimumThresholdPerNode);
      if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 1) {
        issues.push('Conjunctive hurdle needs a minimum threshold between 0 and 1.');
      }
    }
    if (rules.consistencyRatio != null && (rules.consistencyRatio <= 0 || rules.consistencyRatio > 1)) {
      issues.push('Consistency ratio must be greater than 0 and at most 1.');
    }
  }

  for (const [key, value] of Object.entries(definition?.terminologyMap || {})) {
    if (typeof value !== 'string' || !value.trim()) issues.push(`Terminology "${key}" needs a label.`);
    if (String(value).length > 80) issues.push(`Terminology "${key}" is longer than 80 characters.`);
  }

  if (String(definition?.aiPedagogicalDirective || '').length > MAX_DIRECTIVE_CHARS) {
    issues.push(`AI pedagogical directive must be ${MAX_DIRECTIVE_CHARS} characters or fewer.`);
  }
  return issues;
}

function validateScale(scale: ScaleConfig): string[] {
  const issues: string[] = [];
  if (scale.type === 'numeric' && Number(scale.min) >= Number(scale.max)) {
    issues.push('Numeric scale minimum must be lower than its maximum.');
  }
  if (scale.type === 'boolean_mastery' && (!scale.labels || scale.labels.length < 2)) {
    issues.push('Mastery scales need at least two ordered labels.');
  }

  const bands = Array.isArray(scale.bands) ? scale.bands : [];
  if (!bands.length) {
    issues.push('Add at least one scale band.');
    return issues;
  }
  const ids = new Set<string>();
  for (const band of bands) {
    if (!band.label?.trim()) issues.push('Every scale band needs a label.');
    if (!band.gradeCode?.trim()) issues.push(`Band "${band.label || band.id}" needs a grade code.`);
    if (ids.has(band.id)) issues.push(`Duplicate band id "${band.id}".`);
    ids.add(band.id);
    if (!Number.isFinite(band.minPct) || !Number.isFinite(band.maxPct) || band.minPct < 0 || band.maxPct > 100 || band.minPct > band.maxPct) {
      issues.push(`Band "${band.label || band.id}" has an invalid range (${band.minPct}%–${band.maxPct}%).`);
    }
  }

  const sorted = [...bands].sort((a, b) => a.minPct - b.minPct);
  if (sorted[0].minPct > 0) issues.push('Scale bands must start at 0%.');
  if (sorted[sorted.length - 1].maxPct < 100) issues.push('Scale bands must reach 100%.');
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const current = sorted[i];
    if (current.minPct <= prev.maxPct) {
      issues.push(`Bands "${prev.label}" and "${current.label}" overlap at ${current.minPct}%.`);
    } else if (current.minPct > prev.maxPct + 1) {
      issues.push(`Gap between "${prev.label}" (ends ${prev.maxPct}%) and "${current.label}" (starts ${current.minPct}%).`);
    }
  }
  return issues;
}

/** Validates the recursive competency tree: unique codes, existing parents, no cycles, bounded depth. */
export function validateCompetencyTree(nodes: CompetencyNodeDefinition[]): string[] {
  const issues: string[] = [];
  const list = Array.isArray(nodes) ? nodes : [];
  if (!list.length) {
    issues.push('Add at least one competency node.');
    return issues;
  }

  const byCode = new Map<string, CompetencyNodeDefinition>();
  for (const node of list) {
    const code = String(node.code || '').trim();
    if (!CODE_PATTERN.test(code)) {
      issues.push(`Competency code "${code || '(empty)'}" must be 1-50 letters, digits, ".", ":", "_" or "-".`);
      continue;
    }
    if (byCode.has(code)) issues.push(`Duplicate competency code "${code}".`);
    byCode.set(code, node);
    const weight = Number(node.weightMultiplier ?? 1);
    if (!Number.isFinite(weight) || weight <= 0 || weight > 100) {
      issues.push(`Competency "${code}" weight must be between 0 and 100.`);
    }
    for (const [band, descriptor] of Object.entries(node.rubricDescriptors || {})) {
      if (!band.trim()) issues.push(`Competency "${code}" has an empty rubric band.`);
      if (String(descriptor).length > MAX_DESCRIPTOR_CHARS) {
        issues.push(`Competency "${code}" descriptor for "${band}" is too long.`);
      }
    }
  }

  for (const node of list) {
    const parent = String(node.parentCode || '').trim();
    if (parent && !byCode.has(parent)) {
      issues.push(`Competency "${node.code}" references missing parent "${parent}".`);
    }
    const seen = new Set<string>([String(node.code)]);
    let cursor = parent;
    let depth = 0;
    while (cursor) {
      if (seen.has(cursor)) {
        issues.push(`Competency tree has a cycle through "${node.code}".`);
        break;
      }
      seen.add(cursor);
      depth += 1;
      cursor = String(byCode.get(cursor)?.parentCode || '').trim();
    }
    if (depth > MAX_DEPTH) issues.push(`Competency "${node.code}" is nested deeper than ${MAX_DEPTH} levels.`);
  }
  return issues;
}

export function mapScoreToBand(score01: number, scale: ScaleConfig): ScaleBand | null {
  const bands = Array.isArray(scale?.bands) ? scale.bands : [];
  if (!bands.length) return null;
  const pct = Math.max(0, Math.min(100, Number(score01) * 100));
  const sorted = [...bands].sort((a, b) => a.minPct - b.minPct);
  const exact = sorted.find((band) => pct >= band.minPct && pct <= band.maxPct);
  if (exact) return exact;
  return pct >= sorted[sorted.length - 1].maxPct ? sorted[sorted.length - 1] : sorted[0];
}

function clamp01(value: unknown, fallback: number, min = 0): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(1, parsed));
}

function clampPercent(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.min(100, Math.round(parsed)));
}
