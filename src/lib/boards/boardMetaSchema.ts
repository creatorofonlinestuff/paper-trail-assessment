/**
 * Framework-agnostic board meta-schema.
 *
 * Every board - the six built-ins and any teacher-authored sandbox board -
 * is described by the same validated `BoardProfile`: criteria with weights and
 * mark-code taxonomies, a command-term cognitive matrix, exact grade
 * boundaries and AI directives. Built-in presets are derived from the
 * canonical definitions in `boardEngine.ts` so their boundaries can never
 * drift from the existing grade calculator.
 */

import { listBoards, type BoardDefinition } from '../curriculum/boardEngine.ts';
import { toHundredths } from '../grading/exactMarks.ts';

export type BoardAggregationMode = 'point_sum' | 'criterion_level' | 'weighted_component';
export type BoardVisibility = 'system' | 'private' | 'school_shared';
export type BoundaryBasis = 'percent' | 'points';
export type CommandDepthTier = 1 | 2 | 3 | 4;
export type RubricStrictness = 'standard' | 'strict' | 'maximum';

export interface BoardCriterion {
  code: string;
  label: string;
  weightPct: number;
  maxLevel: number;
  markCodes: string[];
}

export interface BoardCommandTerm {
  term: string;
  depthTier: CommandDepthTier;
  minMarks: number;
  maxMarks: number;
  rubricStrictness: RubricStrictness;
}

export interface BoardBoundary {
  minInclusive: number;
  maxInclusive: number;
  gradeLabel: string;
  gpaEquivalent?: number;
  descriptor?: string;
}

export interface CompensatoryFloor {
  criterionCode: string;
  minLevel: number;
  /** Highest grade label allowed when the floor is missed. */
  capsGradeAt: string;
}

export interface BoardGradingScale {
  aggregationMode: BoardAggregationMode;
  boundaryBasis: BoundaryBasis;
  scaleMax: number;
  boundaries: BoardBoundary[];
  equalWeighted?: boolean;
  compensatoryFloors?: CompensatoryFloor[];
}

export interface BoardVisualConventions {
  preferredKinds?: string[];
  annotationDensity?: 'low' | 'medium' | 'high';
  axisUnitStrictness?: 'relaxed' | 'strict';
  schematicStyle?: string;
}

export interface BoardProfile {
  id: string;
  slug: string;
  name: string;
  visibility: BoardVisibility;
  baseTemplateId?: string;
  criteria: BoardCriterion[];
  commandTerms: BoardCommandTerm[];
  gradingScale: BoardGradingScale;
  visualConventions?: BoardVisualConventions;
  aiDirectives: string[];
  version: number;
  isSystem?: boolean;
}

const MARK_CODE_PATTERN = /^[A-Z]{1,4}\d{0,2}$/;
const WEIGHT_TOLERANCE_HUNDREDTHS = 1;

function uniqueProblems(values: string[], label: string): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) problems.push(`${label} "${value}" is duplicated.`);
    seen.add(value);
  }
  return problems;
}

/** Strict validation: returns every problem, empty when the profile is usable. */
export function validateBoardProfile(profile: BoardProfile): string[] {
  const problems: string[] = [];
  if (!profile || typeof profile !== 'object') return ['profile must be an object'];
  for (const field of ['id', 'slug', 'name'] as const) {
    if (!String(profile[field] ?? '').trim()) problems.push(`${field} is required.`);
  }
  if (!['system', 'private', 'school_shared'].includes(profile.visibility)) {
    problems.push('visibility must be system, private or school_shared.');
  }
  if (!['point_sum', 'criterion_level', 'weighted_component'].includes(profile.gradingScale?.aggregationMode)) {
    problems.push('gradingScale.aggregationMode is invalid.');
  }
  if (!['percent', 'points'].includes(profile.gradingScale?.boundaryBasis)) {
    problems.push('gradingScale.boundaryBasis must be percent or points.');
  }
  const scaleMax = Number(profile.gradingScale?.scaleMax);
  if (!Number.isFinite(scaleMax) || scaleMax <= 0) problems.push('gradingScale.scaleMax must be positive.');

  const criteria = Array.isArray(profile.criteria) ? profile.criteria : [];
  if (criteria.length === 0) problems.push('At least one criterion is required.');
  problems.push(...uniqueProblems(criteria.map((criterion) => String(criterion?.code ?? '')), 'criterion code'));
  let weightHundredths = 0;
  for (const criterion of criteria) {
    const code = String(criterion?.code ?? '');
    if (!code) problems.push('A criterion has no code.');
    if (!(Number(criterion?.maxLevel) > 0)) problems.push(`criterion ${code || '?'} needs a positive maxLevel.`);
    const weight = Number(criterion?.weightPct);
    if (!Number.isFinite(weight) || weight < 0) problems.push(`criterion ${code || '?'} has a negative weight.`);
    else weightHundredths += toHundredths(weight);
    const codes = Array.isArray(criterion?.markCodes) ? criterion.markCodes : [];
    if (codes.length === 0) problems.push(`criterion ${code || '?'} needs at least one mark code.`);
    for (const markCode of codes) {
      if (!MARK_CODE_PATTERN.test(String(markCode))) problems.push(`mark code "${markCode}" is not a valid taxonomy entry.`);
    }
    problems.push(...uniqueProblems(codes.map(String), `mark code in ${code || '?'}`));
  }
  if (!profile.gradingScale?.equalWeighted && criteria.length > 0) {
    const diff = Math.abs(weightHundredths - 10_000);
    if (diff > WEIGHT_TOLERANCE_HUNDREDTHS) {
      problems.push(`criterion weights sum to ${weightHundredths / 100}%, not 100%.`);
    }
  }

  const terms = Array.isArray(profile.commandTerms) ? profile.commandTerms : [];
  problems.push(...uniqueProblems(terms.map((entry) => String(entry?.term ?? '').toLowerCase()), 'command term'));
  for (const entry of terms) {
    if (!entry?.term) problems.push('A command term has no term.');
    if (![1, 2, 3, 4].includes(Number(entry?.depthTier))) problems.push(`command term ${entry?.term || '?'} needs a depthTier 1-4.`);
    if (Number(entry?.minMarks) > Number(entry?.maxMarks)) {
      problems.push(`command term ${entry?.term || '?'} has minMarks > maxMarks.`);
    }
  }

  const boundaries = Array.isArray(profile.gradingScale?.boundaries) ? profile.gradingScale.boundaries : [];
  if (boundaries.length === 0) {
    problems.push('At least one grade boundary is required.');
  } else {
    const sorted = [...boundaries].sort((left, right) => left.minInclusive - right.minInclusive);
    if (toHundredths(sorted[0].minInclusive) !== 0) problems.push('grade boundaries must start at 0.');
    for (let index = 0; index < sorted.length; index++) {
      const boundary = sorted[index];
      if (boundary.maxInclusive < boundary.minInclusive) {
        problems.push(`boundary ${boundary.gradeLabel || index} has maxInclusive < minInclusive.`);
      }
      if (index > 0 && toHundredths(boundary.minInclusive) !== toHundredths(sorted[index - 1].maxInclusive + 1)) {
        problems.push(
          `grade boundaries overlap or leave a gap before ${boundary.gradeLabel || index} (expected ${sorted[index - 1].maxInclusive + 1}).`,
        );
      }
    }
    const top = sorted[sorted.length - 1];
    if (scaleMax > 0 && toHundredths(top.maxInclusive) !== toHundredths(scaleMax)) {
      problems.push(`the top boundary must end at scaleMax (${scaleMax}).`);
    }
    problems.push(...uniqueProblems(boundaries.map((entry) => String(entry.gradeLabel ?? '')), 'grade label'));
  }

  for (const floor of profile.gradingScale?.compensatoryFloors ?? []) {
    if (!criteria.some((criterion) => criterion.code === floor.criterionCode)) {
      problems.push(`compensatory floor references unknown criterion ${floor.criterionCode}.`);
    }
    if (!boundaries.some((boundary) => boundary.gradeLabel === floor.capsGradeAt)) {
      problems.push(`compensatory floor caps at unknown grade ${floor.capsGradeAt}.`);
    }
  }

  return problems;
}

/** Clamps a profile into valid ranges; validation still decides if it is usable. */
export function normalizeBoardProfile(input: Partial<BoardProfile> & { id?: string }): BoardProfile {
  const criteria = (Array.isArray(input.criteria) ? input.criteria : []).slice(0, 24).map((criterion) => ({
    code: String(criterion?.code ?? '').trim().toUpperCase().slice(0, 8),
    label: String(criterion?.label ?? '').trim().slice(0, 120),
    weightPct: Math.max(0, Math.min(100, Number(criterion?.weightPct) || 0)),
    maxLevel: Math.max(1, Math.min(1000, Math.round(Number(criterion?.maxLevel) || 1))),
    markCodes: (Array.isArray(criterion?.markCodes) ? criterion.markCodes : [])
      .map((code) => String(code ?? '').trim().toUpperCase().slice(0, 6))
      .filter((code) => MARK_CODE_PATTERN.test(code))
      .slice(0, 24),
  }));
  const boundaries = (Array.isArray(input.gradingScale?.boundaries) ? input.gradingScale.boundaries : [])
    .map((boundary) => ({
      minInclusive: Math.max(0, Number(boundary?.minInclusive) || 0),
      maxInclusive: Math.max(0, Number(boundary?.maxInclusive) || 0),
      gradeLabel: String(boundary?.gradeLabel ?? '').trim().slice(0, 24),
      gpaEquivalent: Number.isFinite(Number(boundary?.gpaEquivalent)) ? Number(boundary?.gpaEquivalent) : undefined,
      descriptor: boundary?.descriptor ? String(boundary.descriptor).slice(0, 240) : undefined,
    }))
    .sort((left, right) => left.minInclusive - right.minInclusive);
  return {
    id: String(input.id ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'custom-board',
    slug: String(input.slug ?? input.id ?? 'custom-board').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64),
    name: String(input.name ?? 'Custom board').trim().slice(0, 120) || 'Custom board',
    visibility: input.visibility === 'system' ? 'system' : input.visibility === 'school_shared' ? 'school_shared' : 'private',
    baseTemplateId: input.baseTemplateId ? String(input.baseTemplateId).slice(0, 64) : undefined,
    criteria,
    commandTerms: (Array.isArray(input.commandTerms) ? input.commandTerms : []).slice(0, 80).map((entry) => ({
      term: String(entry?.term ?? '').trim().toLowerCase().slice(0, 40),
      depthTier: (Math.max(1, Math.min(4, Math.round(Number(entry?.depthTier) || 1))) as CommandDepthTier),
      minMarks: Math.max(0, Number(entry?.minMarks) || 0),
      maxMarks: Math.max(0, Number(entry?.maxMarks) || 0),
      rubricStrictness: (['standard', 'strict', 'maximum'].includes(String(entry?.rubricStrictness))
        ? entry?.rubricStrictness
        : 'standard') as RubricStrictness,
    })),
    gradingScale: {
      aggregationMode: (['point_sum', 'criterion_level', 'weighted_component'].includes(
        String(input.gradingScale?.aggregationMode),
      )
        ? input.gradingScale?.aggregationMode
        : 'point_sum') as BoardAggregationMode,
      boundaryBasis: input.gradingScale?.boundaryBasis === 'percent' ? 'percent' : 'points',
      scaleMax: Math.max(1, Number(input.gradingScale?.scaleMax) || 100),
      boundaries,
      equalWeighted: Boolean(input.gradingScale?.equalWeighted),
      compensatoryFloors: (Array.isArray(input.gradingScale?.compensatoryFloors)
        ? input.gradingScale.compensatoryFloors
        : []
      ).slice(0, 8).map((floor) => ({
        criterionCode: String(floor?.criterionCode ?? '').slice(0, 8),
        minLevel: Math.max(0, Number(floor?.minLevel) || 0),
        capsGradeAt: String(floor?.capsGradeAt ?? '').slice(0, 24),
      })),
    },
    visualConventions: input.visualConventions
      ? {
          preferredKinds: (input.visualConventions.preferredKinds ?? []).map(String).slice(0, 12),
          annotationDensity: input.visualConventions.annotationDensity,
          axisUnitStrictness: input.visualConventions.axisUnitStrictness,
          schematicStyle: input.visualConventions.schematicStyle
            ? String(input.visualConventions.schematicStyle).slice(0, 120)
            : undefined,
        }
      : undefined,
    aiDirectives: (Array.isArray(input.aiDirectives) ? input.aiDirectives : []).map(String).slice(0, 20),
    version: Math.max(1, Math.round(Number(input.version) || 1)),
    isSystem: Boolean(input.isSystem),
  };
}

function boundariesFromDefinition(definition: BoardDefinition, scaleMax: number): BoardBoundary[] {
  const sorted = [...definition.boundaries].sort((left, right) => left.min - right.min);
  return sorted.map((boundary, index) => ({
    minInclusive: boundary.min,
    maxInclusive: index === sorted.length - 1 ? scaleMax : Math.max(boundary.min, sorted[index + 1].min - 1),
    gradeLabel: boundary.grade,
    descriptor: boundary.label,
  }));
}

function profileFromDefinition(
  definition: BoardDefinition,
  options: {
    slug: string;
    scaleMax: number;
    aggregationMode: BoardAggregationMode;
    boundaryBasis: BoundaryBasis;
    commandTerms?: BoardCommandTerm[];
    visual?: BoardVisualConventions;
    aiDirectives?: string[];
  },
): BoardProfile {
  const equalWeighted = definition.rule === 'sum_criteria';
  const rawWeights = definition.criteria.map((criterion) => Number(criterion.weight ?? 1));
  const weightTotal = rawWeights.reduce((sum, weight) => sum + weight, 0) || 1;
  const criteria: BoardCriterion[] = definition.criteria.map((criterion, index) => ({
    code: criterion.id,
    label: criterion.name,
    maxLevel: criterion.maxLevel,
    weightPct: equalWeighted
      ? Math.round((100 / definition.criteria.length) * 100) / 100
      : Math.round(((rawWeights[index] / weightTotal) * 100) * 100) / 100,
    markCodes:
      definition.id === 'ib_myp' || definition.id === 'ib_dp'
        ? ['A1', 'B1', 'C1', 'D1', 'R1']
        : ['M1', 'A1', 'B1'],
  }));
  return normalizeBoardProfile({
    id: definition.id,
    slug: options.slug,
    name: definition.name,
    visibility: 'system',
    criteria,
    commandTerms:
      options.commandTerms ??
      [
        { term: 'state', depthTier: 1, minMarks: 1, maxMarks: 2, rubricStrictness: 'standard' },
        { term: 'calculate', depthTier: 2, minMarks: 2, maxMarks: 4, rubricStrictness: 'standard' },
        { term: 'explain', depthTier: 3, minMarks: 3, maxMarks: 6, rubricStrictness: 'strict' },
        { term: 'evaluate', depthTier: 4, minMarks: 5, maxMarks: 12, rubricStrictness: 'maximum' },
      ],
    gradingScale: {
      aggregationMode: options.aggregationMode,
      boundaryBasis: options.boundaryBasis,
      scaleMax: options.scaleMax,
      boundaries: boundariesFromDefinition(definition, options.scaleMax),
      equalWeighted,
    },
    visualConventions: options.visual,
    aiDirectives: options.aiDirectives ?? [definition.rubricHint],
    version: 1,
    isSystem: true,
  });
}

function buildSystemProfiles(): BoardProfile[] {
  const profiles: BoardProfile[] = [];
  for (const definition of listBoards()) {
    if (definition.id === 'ib_myp') {
      profiles.push(
        profileFromDefinition(definition, {
          slug: 'ib-myp',
          scaleMax: 32,
          aggregationMode: 'criterion_level',
          boundaryBasis: 'points',
          visual: { preferredKinds: ['annotated_infographic', 'data_chart', 'process_flow'], annotationDensity: 'high' },
        }),
      );
    } else if (definition.id === 'ib_dp') {
      profiles.push(
        profileFromDefinition(definition, {
          slug: 'ib-dp',
          scaleMax: 100,
          aggregationMode: 'weighted_component',
          boundaryBasis: 'percent',
          visual: { preferredKinds: ['data_chart', 'technical_diagram'], annotationDensity: 'medium' },
        }),
      );
    } else if (definition.id === 'ap') {
      profiles.push(
        profileFromDefinition(definition, {
          slug: 'ap',
          scaleMax: 100,
          aggregationMode: 'weighted_component',
          boundaryBasis: 'percent',
          visual: { preferredKinds: ['data_chart', 'comparison_matrix'], annotationDensity: 'medium' },
        }),
      );
    } else if (definition.id === 'igcse') {
      profiles.push(
        profileFromDefinition(definition, {
          slug: 'igcse',
          scaleMax: 100,
          aggregationMode: 'point_sum',
          boundaryBasis: 'percent',
          visual: { preferredKinds: ['technical_diagram', 'data_chart'], annotationDensity: 'medium' },
        }),
      );
    }
  }

  const aLevel: BoardProfile = normalizeBoardProfile({
    id: 'a_level',
    slug: 'a-level',
    name: 'A Level',
    visibility: 'system',
    criteria: [
      { code: 'AO1', label: 'Knowledge & understanding', weightPct: 30, maxLevel: 100, markCodes: ['M1', 'A1'] },
      { code: 'AO2', label: 'Application & analysis', weightPct: 40, maxLevel: 100, markCodes: ['M1', 'A1', 'R1'] },
      { code: 'AO3', label: 'Evaluation & synthesis', weightPct: 30, maxLevel: 100, markCodes: ['R1', 'B1'] },
    ],
    commandTerms: [
      { term: 'state', depthTier: 1, minMarks: 1, maxMarks: 2, rubricStrictness: 'standard' },
      { term: 'derive', depthTier: 3, minMarks: 3, maxMarks: 6, rubricStrictness: 'strict' },
      { term: 'evaluate', depthTier: 4, minMarks: 5, maxMarks: 12, rubricStrictness: 'maximum' },
    ],
    gradingScale: {
      aggregationMode: 'weighted_component',
      boundaryBasis: 'percent',
      scaleMax: 100,
      boundaries: [
        { minInclusive: 0, maxInclusive: 39, gradeLabel: 'U' },
        { minInclusive: 40, maxInclusive: 49, gradeLabel: 'E' },
        { minInclusive: 50, maxInclusive: 59, gradeLabel: 'D' },
        { minInclusive: 60, maxInclusive: 69, gradeLabel: 'C' },
        { minInclusive: 70, maxInclusive: 79, gradeLabel: 'B' },
        { minInclusive: 80, maxInclusive: 89, gradeLabel: 'A' },
        { minInclusive: 90, maxInclusive: 100, gradeLabel: 'A*' },
      ],
    },
    visualConventions: { preferredKinds: ['technical_diagram', 'process_flow'], annotationDensity: 'medium' },
    aiDirectives: ['Mechanism accuracy first; label only what the markscheme rewards.'],
    version: 1,
    isSystem: true,
  });

  const cbse: BoardProfile = normalizeBoardProfile({
    id: 'cbse',
    slug: 'cbse',
    name: 'CBSE',
    visibility: 'system',
    criteria: [
      { code: 'K', label: 'Knowledge / recall', weightPct: 30, maxLevel: 100, markCodes: ['K1', 'K2'] },
      { code: 'U', label: 'Understanding & application', weightPct: 40, maxLevel: 100, markCodes: ['A1', 'A2'] },
      { code: 'AN', label: 'Analysis / competency', weightPct: 30, maxLevel: 100, markCodes: ['AN1', 'E1'] },
    ],
    commandTerms: [
      { term: 'define', depthTier: 1, minMarks: 1, maxMarks: 1, rubricStrictness: 'standard' },
      { term: 'derive', depthTier: 3, minMarks: 2, maxMarks: 5, rubricStrictness: 'strict' },
      { term: 'justify', depthTier: 4, minMarks: 3, maxMarks: 6, rubricStrictness: 'maximum' },
    ],
    gradingScale: {
      aggregationMode: 'weighted_component',
      boundaryBasis: 'percent',
      scaleMax: 100,
      boundaries: [
        { minInclusive: 0, maxInclusive: 32, gradeLabel: 'E' },
        { minInclusive: 33, maxInclusive: 40, gradeLabel: 'D' },
        { minInclusive: 41, maxInclusive: 50, gradeLabel: 'C2' },
        { minInclusive: 51, maxInclusive: 60, gradeLabel: 'C1' },
        { minInclusive: 61, maxInclusive: 70, gradeLabel: 'B2' },
        { minInclusive: 71, maxInclusive: 80, gradeLabel: 'B1' },
        { minInclusive: 81, maxInclusive: 90, gradeLabel: 'A2' },
        { minInclusive: 91, maxInclusive: 100, gradeLabel: 'A1' },
      ],
    },
    visualConventions: { preferredKinds: ['technical_diagram', 'process_flow'], annotationDensity: 'high' },
    aiDirectives: ['NCERT-style labelled diagrams; step marks are explicit.'],
    version: 1,
    isSystem: true,
  });

  const universal: BoardProfile = normalizeBoardProfile({
    id: 'universal',
    slug: 'universal',
    name: 'Universal',
    visibility: 'system',
    criteria: [{ code: 'Q', label: 'Question', weightPct: 100, maxLevel: 100, markCodes: ['M1', 'A1', 'R1', 'B1', 'C1'] }],
    commandTerms: [
      { term: 'describe', depthTier: 2, minMarks: 1, maxMarks: 4, rubricStrictness: 'standard' },
      { term: 'evaluate', depthTier: 4, minMarks: 4, maxMarks: 12, rubricStrictness: 'maximum' },
    ],
    gradingScale: {
      aggregationMode: 'weighted_component',
      boundaryBasis: 'percent',
      scaleMax: 100,
      boundaries: [
        { minInclusive: 0, maxInclusive: 49, gradeLabel: 'Developing' },
        { minInclusive: 50, maxInclusive: 69, gradeLabel: 'Secure' },
        { minInclusive: 70, maxInclusive: 84, gradeLabel: 'Strong' },
        { minInclusive: 85, maxInclusive: 100, gradeLabel: 'Mastery' },
      ],
    },
    aiDirectives: ['Add information, never decoration.'],
    version: 1,
    isSystem: true,
  });

  return [...profiles, aLevel, cbse, universal];
}

export const SYSTEM_BOARD_PROFILES: BoardProfile[] = buildSystemProfiles();

export function listSystemBoardProfiles(): BoardProfile[] {
  return SYSTEM_BOARD_PROFILES.map((profile) => ({ ...profile }));
}

export function getSystemBoardProfile(id: string): BoardProfile | null {
  const needle = String(id ?? '').toLowerCase();
  const found = SYSTEM_BOARD_PROFILES.find(
    (profile) => profile.id === needle || profile.slug === needle || profile.name.toLowerCase() === needle,
  );
  return found ? { ...found } : null;
}

/** Deep clone of a preset with sandbox overrides; never mutates the system profile. */
export function cloneBoardProfile(
  id: string,
  sourceId: string,
  overrides: Partial<BoardProfile> = {},
): BoardProfile {
  const source = getSystemBoardProfile(sourceId);
  if (!source) throw new Error(`Unknown board preset: ${sourceId}`);
  const clone = normalizeBoardProfile({
    ...JSON.parse(JSON.stringify(source)),
    ...JSON.parse(JSON.stringify(overrides)),
    id,
    slug: String(overrides.slug ?? id).toLowerCase().replace(/[^a-z0-9_-]+/g, '-'),
    name: overrides.name ?? `${source.name} (custom)`,
    visibility: overrides.visibility ?? 'private',
    baseTemplateId: source.id,
    isSystem: false,
    version: 1,
  });
  return clone;
}

/** Directive block a prompt can embed for any board profile. */
export function compileBoardDirectives(profile: BoardProfile): string {
  const criteria = profile.criteria
    .map((criterion) => `${criterion.code} (${criterion.label}, max ${criterion.maxLevel}, ${criterion.weightPct}%): codes ${criterion.markCodes.join('/')}`)
    .join('; ');
  const terms = profile.commandTerms
    .map((entry) => `${entry.term} (tier ${entry.depthTier}, ${entry.minMarks}-${entry.maxMarks} marks, ${entry.rubricStrictness})`)
    .join('; ');
  return [
    `BOARD PROFILE: ${profile.name} · aggregation ${profile.gradingScale.aggregationMode} · scale 0-${profile.gradingScale.scaleMax}.`,
    `Criteria: ${criteria}.`,
    terms ? `Command terms: ${terms}.` : '',
    profile.aiDirectives.length ? `AI directives: ${profile.aiDirectives.join(' ')}` : '',
    'Every mark must be justified against the named criterion and a valid mark code.',
  ]
    .filter(Boolean)
    .join('\n');
}
