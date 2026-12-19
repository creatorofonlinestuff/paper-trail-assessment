/**
 * Framework-agnostic curriculum meta-schema.
 *
 * A "framework" is data, not code: any board (IB, Cambridge, CBSE, AP or a
 * school-invented experimental board) is described by a scale, aggregation
 * rules, terminology and an AI pedagogical directive. Competency nodes form a
 * recursive tree and questions are mapped onto those nodes.
 */

export type ScaleType = 'numeric' | 'ordinal_band' | 'boolean_mastery';

export interface ScaleBand {
  id: string;
  label: string;
  gradeCode: string;
  /** Inclusive percentage bounds, 0-100. */
  minPct: number;
  maxPct: number;
  descriptor?: string;
}

export interface ScaleConfig {
  type: ScaleType;
  /** Numeric scales only. */
  min?: number;
  max?: number;
  /** Boolean/mastery scales only - ordered from lowest to highest. */
  labels?: string[];
  bands: ScaleBand[];
}

export type AggregationMethod =
  | 'weighted_mean'
  | 'decaying_avg'
  | 'conjunctive_hurdle'
  | 'best_fit_mode'
  | 'narrative_only';

export interface AggregationRules {
  method: AggregationMethod;
  /** 0-1. Higher favors recent evidence. Used by decaying_avg and best_fit_mode. */
  recencyBias?: number;
  /** 0-1. Every competency node must reach this score for conjunctive_hurdle. */
  minimumThresholdPerNode?: number;
  /** Whether every mapped node needs evidence before a final result is surfacing. */
  requireAllNodes?: boolean;
  /** How many recent evidence points best_fit_mode considers. */
  bestFitWindow?: number;
  /** Minimum evidence points before best_fit_mode trusts its result. */
  minEvidence?: number;
  /** 0-1. Share of recent evidence that must agree with the best-fit band. */
  consistencyRatio?: number;
}

export interface TerminologyMap {
  assessment: string;
  criterion: string;
  term: string;
  grade: string;
  [key: string]: string;
}

export interface FrameworkVersionDefinition {
  id?: string;
  frameworkId?: string;
  name: string;
  version: string;
  isExperimental?: boolean;
  scaleConfig: ScaleConfig;
  aggregationRules: AggregationRules;
  terminologyMap: TerminologyMap;
  aiPedagogicalDirective: string;
}

export interface CompetencyNodeDefinition {
  id?: string;
  code: string;
  title: string;
  parentCode?: string | null;
  rubricDescriptors?: Record<string, string>;
  weightMultiplier?: number;
}

/** One immutable performance fact. Corrections are new points that supersede old ones. */
export interface TelemetryPoint {
  id?: string;
  nodeId: string;
  /** rawScore / maxScore, 0-1. */
  normalizedScore: number;
  timestampMs: number;
  weight?: number;
  voided?: boolean;
}
