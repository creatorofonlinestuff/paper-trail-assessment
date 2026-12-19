import type { AdjudicationProfile, BellCue, DebateFormatDefinition, DebateSpeechSpec } from './types.ts';

const STANDARD_POI = {
  enabled: true,
  protectedFirstMinute: true,
  protectedLastMinute: true,
  acceptSeconds: 15,
  cooldownSeconds: 20,
};

function speech(
  order: number,
  id: string,
  label: string,
  shortLabel: string,
  teamId: string,
  durationSeconds: number,
  kind: DebateSpeechSpec['kind'] = 'constructive',
  poiOffered = true,
): DebateSpeechSpec {
  return { id, order, label, shortLabel, teamId, durationSeconds, kind, poiOffered };
}

/** World Schools Debating Championships: 8-minute constructive and 4-minute replies. */
export const WSDC_FORMAT: DebateFormatDefinition = {
  id: 'wsdc',
  name: 'World Schools (WSDC)',
  abbreviation: 'WSDC',
  description: 'Three speakers per side plus reply speeches. POIs allowed outside the protected first and last minute.',
  teams: [
    { id: 'prop', name: 'Proposition', shortName: 'PROP', side: 'proposition' },
    { id: 'opp', name: 'Opposition', shortName: 'OPP', side: 'opposition' },
  ],
  prepMinutes: 15,
  poi: { ...STANDARD_POI },
  speeches: [
    speech(1, 'wsdc-pm', 'Prime Minister', 'PM', 'prop', 8 * 60),
    speech(2, 'wsdc-lo', 'Leader of Opposition', 'LO', 'opp', 8 * 60),
    speech(3, 'wsdc-dpm', 'Deputy Prime Minister', 'DPM', 'prop', 8 * 60),
    speech(4, 'wsdc-dlo', 'Deputy Leader of Opposition', 'DLO', 'opp', 8 * 60),
    speech(5, 'wsdc-mg', 'Member of Government', 'MG', 'prop', 8 * 60),
    speech(6, 'wsdc-mo', 'Member of Opposition', 'MO', 'opp', 8 * 60),
    speech(7, 'wsdc-or', 'Opposition Reply', 'OR', 'opp', 4 * 60, 'reply', false),
    speech(8, 'wsdc-gr', 'Government Reply', 'GR', 'prop', 4 * 60, 'reply', false),
  ],
  adjudication: {
    model: 'schools',
    rubric: { matterMax: 40, mannerMax: 40, methodMax: 20 },
    speakerPointRange: { min: 60, max: 100 },
    focus: ['Content: arguments, evidence and analysis', 'Style: persuasion, structure and delivery', 'Strategy: timing, POIs, engagement and weighing'],
    prompt:
      'Adjudicate as a WSDC judge: reward clear burden-setting, principled and practical cases, direct engagement, and comparative weighing. Reply speeches must crystallize, not re-litigate.',
    poiRule:
      'POIs are offered by the opposing side during unprotected time (minutes 2-7 of 8-minute speeches). The first and last minute are protected. Replies take no POIs.',
    crossfireRule: 'No crossfire; POIs are the only direct interaction.',
  },
};

/** British Parliamentary: four teams, eight seven-minute speeches. */
export const BP_FORMAT: DebateFormatDefinition = {
  id: 'bp',
  name: 'British Parliamentary',
  abbreviation: 'BP',
  description: 'Four teams of two speakers. POIs allowed in minutes 1-6 of every seven-minute speech.',
  teams: [
    { id: 'og', name: 'Opening Government', shortName: 'OG', side: 'proposition' },
    { id: 'oo', name: 'Opening Opposition', shortName: 'OO', side: 'opposition' },
    { id: 'cg', name: 'Closing Government', shortName: 'CG', side: 'proposition' },
    { id: 'co', name: 'Closing Opposition', shortName: 'CO', side: 'opposition' },
  ],
  prepMinutes: 15,
  poi: { ...STANDARD_POI },
  speeches: [
    speech(1, 'bp-pm', 'Prime Minister', 'PM', 'og', 7 * 60),
    speech(2, 'bp-lo', 'Leader of Opposition', 'LO', 'oo', 7 * 60),
    speech(3, 'bp-dpm', 'Deputy Prime Minister', 'DPM', 'og', 7 * 60),
    speech(4, 'bp-dlo', 'Deputy Leader of Opposition', 'DLO', 'oo', 7 * 60),
    speech(5, 'bp-mg', 'Member of Government', 'MG', 'cg', 7 * 60),
    speech(6, 'bp-mo', 'Member of Opposition', 'MO', 'co', 7 * 60),
    speech(7, 'bp-gw', 'Government Whip', 'GW', 'cg', 7 * 60),
    speech(8, 'bp-ow', 'Opposition Whip', 'OW', 'co', 7 * 60),
  ],
  adjudication: {
    model: 'worlds',
    rubric: { matterMax: 40, mannerMax: 40, methodMax: 20 },
    speakerPointRange: { min: 60, max: 100 },
    focus: ['Matter: arguments and evidence', 'Manner: rhetoric and delivery', 'Method: structure, POIs, extension and weighing'],
    prompt:
      'Adjudicate as a British Parliamentary judge: rank all four teams. Reward distinct closing extensions, consistent burdens, direct clashes, and explicit weighing. Offering and taking POIs counts under method.',
    poiRule: 'POIs are allowed in minutes 1-6 of every seven-minute speech; the first and last minute are protected.',
    crossfireRule: 'No crossfire; POIs are the only direct interaction.',
  },
};

/** Public Forum: constructives, rebuttals, summaries and final focuses with crossfires. */
export const PUBLIC_FORUM_FORMAT: DebateFormatDefinition = {
  id: 'public_forum',
  name: 'Public Forum',
  abbreviation: 'PF',
  description: 'Pro/Con constructives, rebuttals, summaries and final focuses separated by crossfire.',
  teams: [
    { id: 'pro', name: 'Pro', shortName: 'PRO', side: 'proposition' },
    { id: 'con', name: 'Con', shortName: 'CON', side: 'opposition' },
  ],
  prepMinutes: 3,
  poi: { ...STANDARD_POI, enabled: false },
  speeches: [
    speech(1, 'pf-pro-c', 'Pro Constructive', 'PRO-C', 'pro', 4 * 60, 'constructive', false),
    speech(2, 'pf-con-c', 'Con Constructive', 'CON-C', 'con', 4 * 60, 'constructive', false),
    speech(3, 'pf-cross-1', 'Crossfire', 'CF1', 'pro', 3 * 60, 'crossfire', false),
    speech(4, 'pf-pro-r', 'Pro Rebuttal', 'PRO-R', 'pro', 4 * 60, 'constructive', false),
    speech(5, 'pf-con-r', 'Con Rebuttal', 'CON-R', 'con', 4 * 60, 'constructive', false),
    speech(6, 'pf-cross-2', 'Crossfire', 'CF2', 'con', 3 * 60, 'crossfire', false),
    speech(7, 'pf-pro-s', 'Pro Summary', 'PRO-S', 'pro', 3 * 60, 'summary', false),
    speech(8, 'pf-con-s', 'Con Summary', 'CON-S', 'con', 3 * 60, 'summary', false),
    speech(9, 'pf-cross-3', 'Grand Crossfire', 'GCF', 'pro', 3 * 60, 'crossfire', false),
    speech(10, 'pf-pro-ff', 'Pro Final Focus', 'PRO-FF', 'pro', 2 * 60, 'final_focus', false),
    speech(11, 'pf-con-ff', 'Con Final Focus', 'CON-FF', 'con', 2 * 60, 'final_focus', false),
  ],
  adjudication: {
    model: 'public_forum',
    rubric: { matterMax: 40, mannerMax: 40, methodMax: 20 },
    speakerPointRange: { min: 60, max: 100 },
    focus: ['Argument quality and evidence', 'Crossfire conduct', 'Weighing and voter issues', 'Summary and final focus discipline'],
    prompt:
      'Adjudicate as a Public Forum citizen judge: weigh the resolution, not the debaters. Reward cited evidence, clear impacts, respectful crossfire, and a final focus that narrows to the winning voter issue.',
    poiRule: 'No POIs; direct interaction happens in crossfire.',
    crossfireRule: 'Three crossfires (team, team, grand) are scored under manner and method; badgering or grandstanding is penalized.',
  },
};

/** World Scholar's Cup team debate: six four-minute speeches, no POIs. */
export const WSC_FORMAT: DebateFormatDefinition = {
  id: 'wsc',
  name: "World Scholar's Cup",
  abbreviation: 'WSC',
  description: 'Team debate with alternating four-minute constructive speeches and no points of information.',
  teams: [
    { id: 'prop', name: 'Proposition', shortName: 'PROP', side: 'proposition' },
    { id: 'opp', name: 'Opposition', shortName: 'OPP', side: 'opposition' },
  ],
  prepMinutes: 15,
  poi: { ...STANDARD_POI, enabled: false },
  speeches: [
    speech(1, 'wsc-1p', 'Proposition Speaker 1', 'P1', 'prop', 4 * 60, 'constructive', false),
    speech(2, 'wsc-1o', 'Opposition Speaker 1', 'O1', 'opp', 4 * 60, 'constructive', false),
    speech(3, 'wsc-2p', 'Proposition Speaker 2', 'P2', 'prop', 4 * 60, 'constructive', false),
    speech(4, 'wsc-2o', 'Opposition Speaker 2', 'O2', 'opp', 4 * 60, 'constructive', false),
    speech(5, 'wsc-3p', 'Proposition Speaker 3', 'P3', 'prop', 4 * 60, 'constructive', false),
    speech(6, 'wsc-3o', 'Opposition Speaker 3', 'O3', 'opp', 4 * 60, 'constructive', false),
  ],
  adjudication: {
    model: 'scholars',
    rubric: { matterMax: 40, mannerMax: 30, methodMax: 30 },
    speakerPointRange: { min: 60, max: 100 },
    focus: ['Content: clarity and relevance', 'Style: engagement and speaking skill', 'Strategy: teamwork and time management'],
    prompt:
      "Adjudicate as a World Scholar's Cup team-debate judge: reward clear arguments, engaging style and visible team strategy across the six speeches. No POIs.",
    poiRule: 'No POIs in WSC team debate.',
    crossfireRule: 'No crossfire.',
  },
};

/** Model United Nations moderated caucus practice on a resolution. */
export const MUN_FORMAT: DebateFormatDefinition = {
  id: 'mun',
  name: 'Model United Nations',
  abbreviation: 'MUN',
  description: 'Moderated caucus practice: short intervention speeches for and against a resolution clause.',
  teams: [
    { id: 'for', name: 'For the clause', shortName: 'FOR', side: 'proposition' },
    { id: 'against', name: 'Against the clause', shortName: 'AGAINST', side: 'opposition' },
  ],
  prepMinutes: 5,
  poi: { ...STANDARD_POI, enabled: false },
  speeches: [
    speech(1, 'mun-for-1', 'Delegate for the clause', 'FOR-1', 'for', 90, 'constructive', false),
    speech(2, 'mun-against-1', 'Delegate against the clause', 'AG-1', 'against', 90, 'constructive', false),
    speech(3, 'mun-for-2', 'Second delegate for', 'FOR-2', 'for', 90, 'constructive', false),
    speech(4, 'mun-against-2', 'Second delegate against', 'AG-2', 'against', 90, 'constructive', false),
    speech(5, 'mun-chair', 'Chair wrap-up', 'CHAIR', 'for', 3 * 60, 'summary', false),
  ],
  adjudication: {
    model: 'diplomatic',
    rubric: { matterMax: 35, mannerMax: 35, methodMax: 30 },
    speakerPointRange: { min: 60, max: 100 },
    focus: ['Substance and policy accuracy', 'Diplomacy and collaboration', 'Procedure and caucus discipline'],
    prompt:
      'Adjudicate as a Model UN chair: reward accurate policy, diplomatic language, collaboration across blocs and correct procedure. Penalize personal attacks and unparliamentary conduct.',
    poiRule: 'No POIs; points of order and moderated-caucus procedure apply.',
    crossfireRule: 'Moderated caucus interventions only; the chair manages speaking time.',
  },
};

/** Indian Parliament (Lok Sabha) style floor debate. */
export const INDIAN_PARLIAMENT_FORMAT: DebateFormatDefinition = {
  id: 'indian-parliament',
  name: 'Indian Parliament (Lok Sabha)',
  abbreviation: 'LS',
  description: 'Treasury bench versus opposition bench with question hour cross-examination.',
  teams: [
    { id: 'treasury', name: 'Treasury Bench', shortName: 'TREASURY', side: 'proposition' },
    { id: 'opposition', name: 'Opposition Bench', shortName: 'OPP', side: 'opposition' },
  ],
  prepMinutes: 10,
  poi: { ...STANDARD_POI, enabled: false },
  speeches: [
    speech(1, 'ls-treasury-1', 'Treasury opening', 'T1', 'treasury', 5 * 60, 'constructive', false),
    speech(2, 'ls-opposition-1', 'Opposition response', 'O1', 'opposition', 5 * 60, 'constructive', false),
    speech(3, 'ls-question-hour', 'Question Hour', 'QH', 'opposition', 3 * 60, 'crossfire', false),
    speech(4, 'ls-treasury-2', 'Treasury reply', 'T2', 'treasury', 4 * 60, 'constructive', false),
    speech(5, 'ls-opposition-2', 'Opposition reply', 'O2', 'opposition', 4 * 60, 'constructive', false),
  ],
  adjudication: {
    model: 'parliamentary',
    rubric: { matterMax: 40, mannerMax: 30, methodMax: 30 },
    speakerPointRange: { min: 60, max: 100 },
    focus: ['Substantive argument', 'Floor conduct and courtesy', 'Rebuttal and question hour'],
    prompt:
      'Adjudicate as a Lok Sabha speaker: reward substantive arguments, parliamentary courtesy, effective Question Hour and rebuttal. Penalize disruption and personal remarks.',
    poiRule: 'Question Hour replaces POIs; members raise questions during the designated slot.',
    crossfireRule: 'Question Hour is structured cross-examination scored under method.',
  },
};

export interface CustomFormatInput {
  id?: string;
  name: string;
  abbreviation?: string;
  description?: string;
  teams: DebateFormatDefinition['teams'];
  speeches: Array<{
    label: string;
    shortLabel?: string;
    teamId: string;
    durationSeconds: number;
    kind?: DebateSpeechSpec['kind'];
    poiOffered?: boolean;
  }>;
  prepMinutes?: number;
  poi?: Partial<DebateFormatDefinition['poi']>;
  adjudication?: Partial<AdjudicationProfile>;
}

/** Builds a validated, fully-formed format from a school's own rules. */
export function createCustomFormat(input: CustomFormatInput): DebateFormatDefinition {
  const id = String(input?.id || 'custom')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'custom';
  const teams = (Array.isArray(input?.teams) ? input.teams : [])
    .filter((team) => team && team.id)
    .slice(0, 8)
    .map((team) => ({
      id: String(team.id).slice(0, 40),
      name: String(team.name || team.id).slice(0, 80),
      shortName: String(team.shortName || team.id).slice(0, 16).toUpperCase(),
      side: team.side === 'opposition' ? ('opposition' as const) : ('proposition' as const),
    }));
  if (teams.length < 2) throw new Error('A debate format needs at least two teams.');
  const teamIds = new Set(teams.map((team) => team.id));

  const speeches: DebateSpeechSpec[] = (Array.isArray(input?.speeches) ? input.speeches : [])
    .slice(0, 40)
    .map((item, index) => {
      if (!teamIds.has(String(item?.teamId))) {
        throw new Error(`Speech ${index + 1} references an unknown team.`);
      }
      return {
        id: `${id}-${index + 1}`,
        order: index + 1,
        label: String(item?.label || `Speech ${index + 1}`).slice(0, 120),
        shortLabel: String(item?.shortLabel || `S${index + 1}`).slice(0, 12).toUpperCase(),
        teamId: String(item.teamId),
        durationSeconds: Math.max(30, Math.min(1800, Math.round(Number(item?.durationSeconds) || 240))),
        kind: item?.kind || 'constructive',
        poiOffered: Boolean(item?.poiOffered),
      };
    });
  if (!speeches.length) throw new Error('A debate format needs at least one speech.');

  const base = input?.adjudication || {};
  const anyPoi = speeches.some((speechItem) => speechItem.poiOffered);
  return {
    id,
    name: String(input?.name || 'Custom Format').slice(0, 120),
    abbreviation: String(input?.abbreviation || 'CUSTOM').slice(0, 10).toUpperCase(),
    description: String(input?.description || '').slice(0, 400),
    teams,
    speeches,
    prepMinutes: Math.max(0, Math.min(60, Math.round(Number(input?.prepMinutes ?? 15) || 0))),
    poi: { ...STANDARD_POI, enabled: anyPoi, ...(input?.poi || {}) },
    adjudication: {
      model: base.model || 'custom',
      rubric: {
        matterMax: Math.max(0, Number(base.rubric?.matterMax ?? 40)),
        mannerMax: Math.max(0, Number(base.rubric?.mannerMax ?? 40)),
        methodMax: Math.max(0, Number(base.rubric?.methodMax ?? 20)),
      },
      speakerPointRange: base.speakerPointRange || { min: 60, max: 100 },
      focus: base.focus?.length ? base.focus.slice(0, 10) : ['Argument quality', 'Style', 'Strategy'],
      prompt: base.prompt || "Adjudicate using the format's own speaker order and rubric.",
      poiRule: base.poiRule || (anyPoi ? 'POIs are allowed only for speeches that opt in.' : 'No POIs in this format.'),
      crossfireRule: base.crossfireRule || 'Custom crossfire rules.',
    },
  };
}

/** Neutral configurable preset for schools running their own national rules. */
export const CUSTOM_FORMAT: DebateFormatDefinition = createCustomFormat({
  id: 'custom',
  name: 'Other Countries / Custom',
  abbreviation: 'CUSTOM',
  description: 'A configurable three-a-side format for national or school-specific rules.',
  teams: [
    { id: 'prop', name: 'Proposition', shortName: 'PROP', side: 'proposition' },
    { id: 'opp', name: 'Opposition', shortName: 'OPP', side: 'opposition' },
  ],
  speeches: [
    { label: 'Proposition Speaker 1', shortLabel: 'P1', teamId: 'prop', durationSeconds: 5 * 60, poiOffered: true },
    { label: 'Opposition Speaker 1', shortLabel: 'O1', teamId: 'opp', durationSeconds: 5 * 60, poiOffered: true },
    { label: 'Proposition Speaker 2', shortLabel: 'P2', teamId: 'prop', durationSeconds: 5 * 60, poiOffered: true },
    { label: 'Opposition Speaker 2', shortLabel: 'O2', teamId: 'opp', durationSeconds: 5 * 60, poiOffered: true },
    { label: 'Proposition Reply', shortLabel: 'PR', teamId: 'prop', durationSeconds: 3 * 60, kind: 'reply' },
    { label: 'Opposition Reply', shortLabel: 'OR', teamId: 'opp', durationSeconds: 3 * 60, kind: 'reply' },
  ],
  prepMinutes: 15,
  adjudication: {
    model: 'custom',
    prompt: 'Adjudicate with the configured national or school rubric, preserving its own terminology.',
  },
});

export const DEBATE_FORMATS: DebateFormatDefinition[] = [
  WSDC_FORMAT,
  BP_FORMAT,
  PUBLIC_FORUM_FORMAT,
  WSC_FORMAT,
  MUN_FORMAT,
  INDIAN_PARLIAMENT_FORMAT,
  CUSTOM_FORMAT,
];

export function getDebateFormat(id: string): DebateFormatDefinition {
  const normalized = normalizeFormatId(id);
  return DEBATE_FORMATS.find((format) => format.id === normalized) || BP_FORMAT;
}

const FORMAT_ALIASES: Record<string, string> = {
  wsdc: 'wsdc',
  worldschools: 'wsdc',
  worldschoolsdebate: 'wsdc',
  worldschoolschampionships: 'wsdc',
  bp: 'bp',
  britishparliament: 'bp',
  britishparliamentary: 'bp',
  publicforum: 'public_forum',
  pf: 'public_forum',
  wsc: 'wsc',
  worldscholarscup: 'wsc',
  scholars: 'wsc',
  mun: 'mun',
  modelun: 'mun',
  modelunitednations: 'mun',
  indianparliament: 'indian-parliament',
  parliamentindia: 'indian-parliament',
  loksabha: 'indian-parliament',
  india: 'indian-parliament',
  custom: 'custom',
  other: 'custom',
  othercountries: 'custom',
  othercountry: 'custom',
  school: 'custom',
  schoolrules: 'custom',
  national: 'custom',
  configurable: 'custom',
  clasroom: 'public_forum',
  classroom: 'public_forum',
  ld: 'wsdc',
  lincolndouglas: 'wsdc',
  practice: 'wsdc',
};

/** Maps free-form labels ("Lok Sabha", "MUN", "British Parliament") to a format id. */
export function normalizeFormatId(value: unknown): string {
  const key = String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  return FORMAT_ALIASES[key] || 'bp';
}

export function teamById(format: DebateFormatDefinition, teamId: string) {
  return format.teams.find((team) => team.id === teamId) || null;
}

export function opposingTeamIds(format: DebateFormatDefinition, teamId: string): string[] {
  const team = teamById(format, teamId);
  if (!team) return [];
  return format.teams.filter((candidate) => candidate.side !== team.side).map((candidate) => candidate.id);
}

/**
 * Bell cues: single bell at the first minute and at one minute remaining,
 * double bell at time. Duplicates are removed for very short speeches.
 */
export function bellCuesForSpeech(spec: DebateSpeechSpec): BellCue[] {
  const duration = Math.max(0, Number(spec.durationSeconds) || 0);
  if (duration <= 0) return [];
  const cues: BellCue[] = [
    { atSeconds: Math.min(60, duration), kind: 'single', label: 'First minute' },
    { atSeconds: Math.max(0, duration - 60), kind: 'single', label: 'One minute left' },
    { atSeconds: duration, kind: 'double', label: 'Time' },
  ];
  const seen = new Set<number>();
  return cues.filter((cue) => {
    if (seen.has(cue.atSeconds)) return false;
    seen.add(cue.atSeconds);
    return true;
  });
}
