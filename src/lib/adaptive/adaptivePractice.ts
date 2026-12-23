/**
 * Live 2D MIRT adaptive practice domain.
 *
 * The posterior update is a deterministic EAP quadrature over a local
 * bivariate-normal grid: the current (mean, covariance) is the prior, the item
 * response is the likelihood, and the returned mean/covariance are the first
 * two posterior moments. Item selection delegates to adaptiveEngine's
 * Fisher/KL selector with Sympson-Hetter exposure control and topic quotas.
 *
 * Student projections are allowlists: item parameters, exposure, drift and DIF
 * metadata never enter a student DTO.
 */

import {
  selectNextAdaptiveItem,
  type AdaptiveSelection,
  type Matrix2,
  type MirtItem,
} from '../psychometrics/adaptiveEngine.ts';
import type { DriftFlag, EtsDifGrade } from '../psychometrics/calibrationDriftEngine.ts';

export type AdaptiveStatus = 'in_progress' | 'completed';

export interface AdaptiveItemRecord {
  itemId: string;
  assessmentId: string;
  topic: string;
  promptText: string;
  options: string[];
  /** Server-only answer key; never projected into a student DTO. */
  correctOptionIndex: number;
  a1: number;
  a2: number;
  d: number;
  c: number;
  exposureRate: number;
  exposureCount: number;
  maxExposureCount: number;
  driftFlag: DriftFlag;
  etsDifGrade: EtsDifGrade;
  quarantined: boolean;
  /** Optional curriculum scope used by "practice weakest term topics". */
  termId?: string | null;
  curriculumTopicId?: string | null;
}

export interface AdaptiveSessionRecord {
  id: string;
  ownerUid: string;
  assessmentId: string;
  status: AdaptiveStatus;
  maxItems: number;
  theta1: number;
  theta2: number;
  covariance: Matrix2;
  answeredItemIds: string[];
  currentItemId: string | null;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface AdaptiveResponseRecord {
  sessionId: string;
  itemId: string;
  stepIndex: number;
  score: number;
  theta1After: number;
  theta2After: number;
}

export interface AdaptiveStepResult {
  theta: [number, number];
  covariance: Matrix2;
  posterior: Array<{ theta: [number, number]; weight: number }>;
}

export interface StudentAdaptiveItem {
  itemId: string;
  topic: string;
  promptText: string;
  options: string[];
}

export interface StudentAdaptiveSession {
  sessionId: string;
  assessmentId: string;
  status: AdaptiveStatus;
  itemsAnswered: number;
  maxItems: number;
  masteryBands: {
    conceptualMasteryPct: number;
    analyticalMasteryPct: number;
    confidencePct: number;
  };
  currentItem: StudentAdaptiveItem | null;
}

export interface TeacherAdaptiveOverview {
  assessmentId: string;
  sessions: number;
  abilityDistribution: Array<{ sessionId: string; theta1: number; theta2: number; answered: number }>;
  meanAbility: [number, number];
  itemExposure: Array<{ itemId: string; exposureRate: number; exposureCount: number; driftFlag: DriftFlag; etsDifGrade: EtsDifGrade; quarantined: boolean }>;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function inverse2(matrix: Matrix2): Matrix2 | null {
  const determinant = matrix[0][0] * matrix[1][1] - matrix[0][1] * matrix[1][0];
  if (Math.abs(determinant) < 1e-12) return null;
  return [
    [matrix[1][1] / determinant, -matrix[0][1] / determinant],
    [-matrix[1][0] / determinant, matrix[0][0] / determinant],
  ];
}

export function toMirtItem(item: AdaptiveItemRecord): MirtItem {
  return {
    id: item.itemId,
    a: [item.a1, item.a2],
    d: item.d,
    c: item.c,
    topic: item.topic,
    marks: 1,
  };
}

export function itemProbability(theta: [number, number], item: Pick<AdaptiveItemRecord, 'a1' | 'a2' | 'd' | 'c'>): number {
  const z = item.a1 * theta[0] + item.a2 * theta[1] + item.d;
  const logistic = 1 / (1 + Math.exp(-z));
  return clamp(item.c + (1 - item.c) * logistic, item.c, 1);
}

/** Deterministic 2D EAP update on a local normal grid (13 x 13 nodes). */
export function updateAbilityPosterior(input: {
  theta: [number, number];
  covariance: Matrix2;
  item: Pick<AdaptiveItemRecord, 'a1' | 'a2' | 'd' | 'c'>;
  score: number;
}): AdaptiveStepResult {
  const score = clamp(input.score, 0, 1);
  const sd1 = clamp(Math.sqrt(Math.max(1e-6, input.covariance[0][0])), 0.35, 2.5);
  const sd2 = clamp(Math.sqrt(Math.max(1e-6, input.covariance[1][1])), 0.35, 2.5);
  const inverse = inverse2([
    [input.covariance[0][0], input.covariance[0][1]],
    [input.covariance[1][0], input.covariance[1][1]],
  ]) ?? [
    [1 / (sd1 * sd1), 0],
    [0, 1 / (sd2 * sd2)],
  ];

  const nodes = 13;
  const step1 = (6 * sd1) / (nodes - 1);
  const step2 = (6 * sd2) / (nodes - 1);
  const posterior: Array<{ theta: [number, number]; weight: number }> = [];
  let mass = 0;

  for (let i = 0; i < nodes; i += 1) {
    const theta1 = input.theta[0] - 3 * sd1 + i * step1;
    for (let j = 0; j < nodes; j += 1) {
      const theta2 = input.theta[1] - 3 * sd2 + j * step2;
      const delta1 = theta1 - input.theta[0];
      const delta2 = theta2 - input.theta[1];
      const exponent =
        -0.5 * (inverse[0][0] * delta1 * delta1 + 2 * inverse[0][1] * delta1 * delta2 + inverse[1][1] * delta2 * delta2);
      const prior = Math.exp(Math.max(-60, exponent));
      const p = clamp(itemProbability([theta1, theta2], input.item), 1e-9, 1 - 1e-9);
      const likelihood = Math.exp(score * Math.log(p) + (1 - score) * Math.log(1 - p));
      const weight = prior * likelihood;
      if (!(weight > 0) || !Number.isFinite(weight)) continue;
      posterior.push({ theta: [theta1, theta2], weight });
      mass += weight;
    }
  }

  if (!(mass > 0)) {
    return {
      theta: [input.theta[0], input.theta[1]],
      covariance: input.covariance,
      posterior: [{ theta: [input.theta[0], input.theta[1]], weight: 1 }],
    };
  }

  let mean1 = 0;
  let mean2 = 0;
  for (const node of posterior) {
    node.weight /= mass;
    mean1 += node.weight * node.theta[0];
    mean2 += node.weight * node.theta[1];
  }
  let var11 = 0;
  let var12 = 0;
  let var22 = 0;
  for (const node of posterior) {
    const delta1 = node.theta[0] - mean1;
    const delta2 = node.theta[1] - mean2;
    var11 += node.weight * delta1 * delta1;
    var12 += node.weight * delta1 * delta2;
    var22 += node.weight * delta2 * delta2;
  }
  const floor = 0.04;
  return {
    theta: [mean1, mean2],
    covariance: [
      [Math.max(floor, var11), var12],
      [var12, Math.max(floor, var22)],
    ],
    posterior,
  };
}

/** Sympson-Hetter/topic-quota item selection over the calibrated pool. */
export function selectAdaptiveItem(input: {
  pool: readonly AdaptiveItemRecord[];
  theta: [number, number];
  covariance: Matrix2;
  answeredItemIds: readonly string[];
  exposure?: Record<string, { selected: number; administered: number }>;
  maxExposure?: number;
  topicQuotas?: Array<{ topic: string; min?: number; max?: number }>;
  posterior?: Array<{ theta: [number, number]; weight: number }>;
  random?: () => number;
}): AdaptiveSelection {
  const pool: MirtItem[] = input.pool.map(toMirtItem);
  const inverse = inverse2(input.covariance);
  return selectNextAdaptiveItem(pool, {
    administered: input.answeredItemIds,
    targetTheta: input.theta,
    currentInformation: inverse ?? undefined,
    exposure: input.exposure,
    maxExposure: input.maxExposure ?? 0.3,
    topicQuotas: input.topicQuotas,
    posterior: input.posterior,
    method: input.posterior?.length ? 'both' : 'MFI',
    random: input.random,
  });
}

export function toStudentItem(item: AdaptiveItemRecord | null): StudentAdaptiveItem | null {
  if (!item) return null;
  return {
    itemId: item.itemId,
    topic: item.topic,
    promptText: item.promptText,
    options: [...item.options],
  };
}

function masteryPercent(theta: number): number {
  const logistic = 1 / (1 + Math.exp(-1.15 * theta));
  return Math.round(clamp(logistic * 100, 5, 98));
}

export function toStudentSession(
  session: AdaptiveSessionRecord,
  currentItem: AdaptiveItemRecord | null,
): StudentAdaptiveSession {
  const trace = Math.max(0.05, session.covariance[0][0] + session.covariance[1][1]);
  return {
    sessionId: session.id,
    assessmentId: session.assessmentId,
    status: session.status,
    itemsAnswered: session.answeredItemIds.length,
    maxItems: session.maxItems,
    masteryBands: {
      conceptualMasteryPct: masteryPercent(session.theta1),
      analyticalMasteryPct: masteryPercent(session.theta2),
      confidencePct: Math.round(clamp(100 * (1 / (1 + 0.65 * trace)), 15, 98)),
    },
    currentItem: toStudentItem(currentItem),
  };
}

export function buildTeacherOverview(
  assessmentId: string,
  sessions: readonly AdaptiveSessionRecord[],
  items: readonly AdaptiveItemRecord[],
): TeacherAdaptiveOverview {
  const meanAbility: [number, number] = sessions.length
    ? [
        sessions.reduce((sum, session) => sum + session.theta1, 0) / sessions.length,
        sessions.reduce((sum, session) => sum + session.theta2, 0) / sessions.length,
      ]
    : [0, 0];
  return {
    assessmentId,
    sessions: sessions.length,
    abilityDistribution: sessions.map((session) => ({
      sessionId: session.id,
      theta1: session.theta1,
      theta2: session.theta2,
      answered: session.answeredItemIds.length,
    })),
    meanAbility,
    itemExposure: items.map((item) => ({
      itemId: item.itemId,
      exposureRate: item.exposureRate,
      exposureCount: item.exposureCount,
      driftFlag: item.driftFlag,
      etsDifGrade: item.etsDifGrade,
      quarantined: item.quarantined,
    })),
  };
}
