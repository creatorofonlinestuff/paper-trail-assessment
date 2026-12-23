/** Shared, framework-free shape for the attempt integrity summary. */

export type FlightIntegrityStatus = 'VERIFIED' | 'DIVERGENT' | 'TAMPERED' | 'UNAVAILABLE';

export interface FlightIntegritySummary {
  attemptId: string;
  status: FlightIntegrityStatus;
  eventCount: number;
  pasteBurstCount: number;
  blurCount: number;
  headHash: string | null;
  verifiedAtIso: string | null;
}

export function flightIntegrityLabel(integrity: FlightIntegritySummary): string {
  if (integrity.status === 'VERIFIED') return `Chain verified · ${integrity.eventCount} events`;
  if (integrity.status === 'DIVERGENT') return `Chain needs review · ${integrity.eventCount} events`;
  if (integrity.status === 'TAMPERED') return 'Chain broken';
  return 'No attempt log';
}
