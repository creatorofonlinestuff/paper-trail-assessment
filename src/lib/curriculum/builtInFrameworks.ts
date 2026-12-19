import { normalizeFrameworkDefinition } from './frameworkDefinition.ts';
import type { CompetencyNodeDefinition, FrameworkVersionDefinition } from './types.ts';

export interface CurriculumTemplate {
  id: string;
  summary: string;
  definition: FrameworkVersionDefinition;
  nodes: CompetencyNodeDefinition[];
}

export const BUILT_IN_CURRICULUM_TEMPLATES: CurriculumTemplate[] = [
  {
    id: 'ib_myp_sciences',
    summary: 'Criterion-referenced 0–8 levels with holistic best-fit aggregation.',
    definition: normalizeFrameworkDefinition({
      name: 'IB MYP Sciences',
      version: '1.0',
      scaleConfig: { type: 'ordinal_band', min: 0, max: 8 },
      aggregationRules: {
        method: 'best_fit_mode',
        recencyBias: 0.65,
        requireAllNodes: false,
        bestFitWindow: 3,
        minEvidence: 2,
        consistencyRatio: 0.6,
      },
      terminologyMap: {
        assessment: 'Assessment',
        criterion: 'Criterion',
        term: 'Term',
        grade: 'Achievement Level',
      },
      aiPedagogicalDirective:
        'Evaluate strictly using IB command terms (Analyse, Evaluate, Outline). Award achievement levels 0–8 by holistic best-fit against the descriptors rather than fractional point counting.',
    }),
    nodes: [
      { code: 'CRIT-A', title: 'Knowing and understanding', rubricDescriptors: { '1-2': 'Recalls limited knowledge.', '7-8': 'Applies knowledge with sophistication.' }, weightMultiplier: 1 },
      { code: 'CRIT-B', title: 'Inquiring and designing', weightMultiplier: 1 },
      { code: 'CRIT-C', title: 'Processing and evaluating', weightMultiplier: 1 },
      { code: 'CRIT-D', title: 'Reflecting on the impacts of science', weightMultiplier: 1 },
    ],
  },
  {
    id: 'cambridge_igcse',
    summary: 'Assessment objectives with weighted paper components and grade boundaries.',
    definition: normalizeFrameworkDefinition({
      name: 'Cambridge IGCSE',
      version: '1.0',
      scaleConfig: {
        type: 'numeric',
        min: 0,
        max: 100,
        bands: [
          { id: 'u', label: 'Ungraded', gradeCode: 'U', minPct: 0, maxPct: 29 },
          { id: 'e', label: 'Basic', gradeCode: 'E', minPct: 30, maxPct: 44 },
          { id: 'd', label: 'Developing', gradeCode: 'D', minPct: 45, maxPct: 54 },
          { id: 'c', label: 'Competent', gradeCode: 'C', minPct: 55, maxPct: 66 },
          { id: 'b', label: 'Strong', gradeCode: 'B', minPct: 67, maxPct: 77 },
          { id: 'a', label: 'High', gradeCode: 'A', minPct: 78, maxPct: 88 },
          { id: 'a_star', label: 'Distinction', gradeCode: 'A*', minPct: 89, maxPct: 100 },
        ],
      },
      aggregationRules: { method: 'weighted_mean' },
      terminologyMap: {
        assessment: 'Component',
        criterion: 'Assessment Objective',
        term: 'Series',
        grade: 'Grade',
      },
      aiPedagogicalDirective:
        'Map each question to AO1 knowledge, AO2 application, AO3 analysis or AO4 evaluation. Respect component weightings and map the final percentage to the published grade boundary curve.',
    }),
    nodes: [
      { code: 'AO1', title: 'Knowledge and understanding', weightMultiplier: 1 },
      { code: 'AO2', title: 'Application', weightMultiplier: 1 },
      { code: 'AO3', title: 'Analysis', weightMultiplier: 1 },
      { code: 'AO4', title: 'Evaluation', weightMultiplier: 1 },
    ],
  },
  {
    id: 'cbse_nep_competency',
    summary: 'Marks-based card with competency-based question tags and Bloom mapping.',
    definition: normalizeFrameworkDefinition({
      name: 'CBSE / NEP Competency',
      version: '1.0',
      scaleConfig: {
        type: 'numeric',
        min: 0,
        max: 100,
        bands: [
          { id: 'needs_improvement', label: 'Needs Improvement', gradeCode: 'E', minPct: 0, maxPct: 32 },
          { id: 'emerging', label: 'Emerging', gradeCode: 'D', minPct: 33, maxPct: 49 },
          { id: 'developing', label: 'Developing', gradeCode: 'C', minPct: 50, maxPct: 69 },
          { id: 'proficient', label: 'Proficient', gradeCode: 'B', minPct: 70, maxPct: 89 },
          { id: 'advanced', label: 'Advanced', gradeCode: 'A', minPct: 90, maxPct: 100 },
        ],
      },
      aggregationRules: { method: 'weighted_mean' },
      terminologyMap: {
        assessment: 'Exam',
        criterion: 'Competency',
        term: 'Term',
        grade: 'Marks',
      },
      aiPedagogicalDirective:
        'Tag competency-based questions by Bloom level and chapter weightage. Separate competency mastery from raw percentage so rote marks cannot mask weak application.',
    }),
    nodes: [
      { code: 'K', title: 'Knowledge', weightMultiplier: 1 },
      { code: 'U', title: 'Understanding', weightMultiplier: 1 },
      { code: 'A', title: 'Application', weightMultiplier: 1 },
      { code: 'AN', title: 'Analysis', weightMultiplier: 1 },
      { code: 'E', title: 'Evaluation', weightMultiplier: 1 },
      { code: 'C', title: 'Creativity', weightMultiplier: 1 },
    ],
  },
  {
    id: 'applied_engineering_mastery',
    summary: 'Experimental hurdle board: every capability must clear 80% mastery.',
    definition: normalizeFrameworkDefinition({
      name: 'Applied Engineering Mastery',
      version: '1.0',
      isExperimental: true,
      scaleConfig: {
        type: 'boolean_mastery',
        labels: ['Not Yet Competent', 'Competent', 'Distinction'],
        bands: [
          { id: 'nyc', label: 'Not Yet Competent', gradeCode: 'NYC', minPct: 0, maxPct: 69 },
          { id: 'comp', label: 'Competent', gradeCode: 'C', minPct: 70, maxPct: 89 },
          { id: 'dist', label: 'Distinction', gradeCode: 'D', minPct: 90, maxPct: 100 },
        ],
      },
      aggregationRules: {
        method: 'conjunctive_hurdle',
        minimumThresholdPerNode: 0.8,
        requireAllNodes: true,
      },
      terminologyMap: {
        assessment: 'Sprint',
        criterion: 'Capability',
        term: 'Cycle',
        grade: 'Certification',
      },
      aiPedagogicalDirective:
        'Grade strictly for production-readiness and edge-case handling. Deduct heavily for unhandled exceptions or brittle logic. No partial credit for non-functional architecture.',
    }),
    nodes: [
      { code: 'SYS-ARCH', title: 'System architecture', weightMultiplier: 1 },
      { code: 'EDGE-CASES', title: 'Edge-case resilience', weightMultiplier: 1 },
      { code: 'ITER-VELOCITY', title: 'Iterative velocity', weightMultiplier: 1 },
    ],
  },
];

export function getCurriculumTemplate(id: string): CurriculumTemplate {
  return BUILT_IN_CURRICULUM_TEMPLATES.find((template) => template.id === id) || BUILT_IN_CURRICULUM_TEMPLATES[0];
}
