/** Persistence contract for live adaptive practice (pure; no DB imports). */

import type {
  AdaptiveItemRecord,
  AdaptiveResponseRecord,
  AdaptiveSessionRecord,
} from './adaptivePractice.ts';
import type { DriftFlag, EtsDifGrade, MirtItemParameters } from '../psychometrics/calibrationDriftEngine.ts';

export interface CalibrationUpdate {
  params: MirtItemParameters;
  driftFlag: DriftFlag;
  etsDifGrade: EtsDifGrade;
  quarantined: boolean;
}

export interface AdaptiveStore {
  /** Owner uid of the assessment, or null when it does not exist. */
  assessmentOwner(assessmentId: string): Promise<string | null>;
  listEligibleItems(assessmentId: string): Promise<AdaptiveItemRecord[]>;
  listAllItems(assessmentId: string): Promise<AdaptiveItemRecord[]>;
  createSession(session: AdaptiveSessionRecord): Promise<AdaptiveSessionRecord>;
  getSession(sessionId: string): Promise<AdaptiveSessionRecord | null>;
  listSessionsForAssessment(assessmentId: string): Promise<AdaptiveSessionRecord[]>;
  /** Persists one response and the resulting session state atomically. */
  saveStep(input: { session: AdaptiveSessionRecord; response: AdaptiveResponseRecord }): Promise<void>;
  incrementExposure(itemId: string): Promise<void>;
  upsertCalibratedItems(assessmentId: string, updates: readonly CalibrationUpdate[]): Promise<void>;
}
