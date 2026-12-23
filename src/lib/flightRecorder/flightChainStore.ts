/** Persistence contract for verified attempt flight chains. */

import type { FlightChainStatus } from '../security/verifyFlightChain.ts';

export interface AttemptFlightScope {
  attemptId: string;
  studentUid: string;
  assessmentOwnerUid: string;
}

export interface StoredFlightVerification {
  attemptId: string;
  status: FlightChainStatus;
  eventCount: number;
  pasteBurstCount: number;
  blurCount: number;
  headHash: string | null;
  verifiedAtMs: number | null;
}

export interface FlightChainStore {
  attemptScope(attemptId: string): Promise<AttemptFlightScope | null>;
  readVerification(attemptId: string): Promise<StoredFlightVerification | null>;
  saveVerification(verification: StoredFlightVerification): Promise<void>;
}
