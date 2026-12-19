/**
 * Structured competitive debate primitives.
 *
 * A format is data (teams, speech order, durations, POI policy), so the round
 * engine, flow sheet and adjudicator stay format-agnostic across WSDC, British
 * Parliamentary and Public Forum.
 */

export type DebateSide = 'proposition' | 'opposition';

export interface DebateTeamSpec {
  id: string;
  name: string;
  shortName: string;
  side: DebateSide;
}

export interface PoiPolicy {
  enabled: boolean;
  protectedFirstMinute: boolean;
  protectedLastMinute: boolean;
  acceptSeconds: number;
  cooldownSeconds: number;
}

export interface BellCue {
  atSeconds: number;
  kind: 'single' | 'double';
  label: string;
}

export type SpeechKind = 'constructive' | 'reply' | 'summary' | 'final_focus' | 'crossfire';

export interface DebateSpeechSpec {
  id: string;
  order: number;
  label: string;
  shortLabel: string;
  teamId: string;
  durationSeconds: number;
  kind: SpeechKind;
  poiOffered: boolean;
}

export interface AdjudicationProfile {
  model: 'schools' | 'worlds' | 'parliamentary' | 'diplomatic' | 'public_forum' | 'scholars' | 'custom';
  rubric: { matterMax: number; mannerMax: number; methodMax: number };
  speakerPointRange: { min: number; max: number };
  focus: string[];
  prompt: string;
  poiRule: string;
  crossfireRule: string;
}

export interface DebateFormatDefinition {
  id: string;
  name: string;
  abbreviation: string;
  description: string;
  teams: DebateTeamSpec[];
  speeches: DebateSpeechSpec[];
  prepMinutes: number;
  poi: PoiPolicy;
  adjudication: AdjudicationProfile;
}
