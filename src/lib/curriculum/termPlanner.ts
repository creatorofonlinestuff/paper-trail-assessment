/**
 * Subject -> Term -> Topic planning (Schema v15).
 *
 * Pure normalization and validation for Toddle/ManageBac-style unit plans.
 * The database stores the normalized shape; this module owns the bounds,
 * ordering rules and the longitudinal Term progress report projection.
 */

import {
  aggregateTermCriterionGrades,
  type CriterionCode,
  type CriterionScoreSample,
  type TermCriterionSummary,
} from '../psychometrics/adaptiveBootstrap.ts';

export type CurriculumFramework = 'IB_MYP' | 'IB_DP' | 'CBSE' | 'CUSTOM';

export const CURRICULUM_FRAMEWORKS: readonly CurriculumFramework[] = [
  'IB_MYP',
  'IB_DP',
  'CBSE',
  'CUSTOM',
];

export interface UnitPlanTopicInput {
  id?: string;
  title: string;
  sequenceOrder?: number;
  keyConcept?: string;
  relatedConcepts?: readonly string[];
  globalContext?: string;
  statementOfInquiry?: string;
  atlSkills?: readonly string[];
  learningObjectives?: readonly string[];
  prerequisiteTopicIds?: readonly string[];
}

export interface TermPlanInput {
  subjectId: string;
  termNumber: number;
  termTitle: string;
  startDate?: string | null;
  endDate?: string | null;
  topics: readonly UnitPlanTopicInput[];
}

export interface NormalizedUnitPlanTopic {
  id: string | null;
  title: string;
  sequenceOrder: number;
  keyConcept: string;
  relatedConcepts: string[];
  globalContext: string;
  statementOfInquiry: string;
  atlSkills: string[];
  learningObjectives: string[];
  prerequisiteTopicIds: string[];
}

export interface NormalizedTermPlan {
  subjectId: string;
  termNumber: number;
  termTitle: string;
  startDate: string | null;
  endDate: string | null;
  topics: NormalizedUnitPlanTopic[];
}

export interface TermPlanValidation {
  ok: boolean;
  issues: string[];
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_TOPICS = 60;
const MAX_LIST_ITEMS = 20;
const MAX_SHORT_TEXT = 160;
const MAX_LONG_TEXT = 2_000;

function cleanText(value: unknown, maxLength: number): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function cleanList(value: unknown, maxItems = MAX_LIST_ITEMS): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of value) {
    const text = cleanText(entry, MAX_SHORT_TEXT);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    result.push(text);
    if (result.length >= maxItems) break;
  }
  return result;
}

function cleanDate(value: unknown): string | null {
  const text = String(value ?? '').trim();
  return ISO_DATE.test(text) ? text : null;
}

export function validateTermHeader(
  input: Pick<TermPlanInput, 'subjectId' | 'termNumber' | 'termTitle' | 'startDate' | 'endDate'>,
): TermPlanValidation {
  const issues: string[] = [];
  if (!String(input.subjectId ?? '').trim()) issues.push('subjectId is required.');
  if (!Number.isInteger(input.termNumber) || input.termNumber < 1 || input.termNumber > 12) {
    issues.push('termNumber must be an integer between 1 and 12.');
  }
  if (!cleanText(input.termTitle, MAX_SHORT_TEXT)) issues.push('termTitle is required.');

  const start = cleanDate(input.startDate);
  const end = cleanDate(input.endDate);
  if (input.startDate && !start) issues.push('startDate must be an ISO date (YYYY-MM-DD).');
  if (input.endDate && !end) issues.push('endDate must be an ISO date (YYYY-MM-DD).');
  if (start && end && end < start) issues.push('endDate cannot be before startDate.');
  return { ok: issues.length === 0, issues };
}

export function validateTermPlan(input: TermPlanInput): TermPlanValidation {
  const header = validateTermHeader(input);
  const issues = [...header.issues];

  if (!Array.isArray(input.topics) || input.topics.length === 0) {
    issues.push('At least one curriculum topic is required.');
  } else if (input.topics.length > MAX_TOPICS) {
    issues.push(`A term can hold at most ${MAX_TOPICS} topics.`);
  } else {
    const seenTitles = new Set<string>();
    input.topics.forEach((topic, index) => {
      const title = cleanText(topic?.title, MAX_SHORT_TEXT).toLowerCase();
      if (!title) issues.push(`Topic ${index + 1} needs a title.`);
      if (title && seenTitles.has(title)) issues.push(`Topic title "${topic.title}" is duplicated.`);
      seenTitles.add(title);
    });
  }
  return { ok: issues.length === 0, issues };
}

/** Trims, dedupes and caps one unit-plan topic. */
export function normalizeUnitPlanTopic(topic: UnitPlanTopicInput, index = 0): NormalizedUnitPlanTopic {
  return {
    id: topic.id ? cleanText(topic.id, 64) : null,
    title: cleanText(topic.title, MAX_SHORT_TEXT) || `Topic ${index + 1}`,
    sequenceOrder:
      Number.isInteger(topic.sequenceOrder) && topic.sequenceOrder! > 0
        ? Math.min(MAX_TOPICS, topic.sequenceOrder!)
        : index + 1,
    keyConcept: cleanText(topic.keyConcept, MAX_SHORT_TEXT),
    relatedConcepts: cleanList(topic.relatedConcepts),
    globalContext: cleanText(topic.globalContext, MAX_SHORT_TEXT),
    statementOfInquiry: cleanText(topic.statementOfInquiry, MAX_LONG_TEXT),
    atlSkills: cleanList(topic.atlSkills),
    learningObjectives: cleanList(topic.learningObjectives),
    prerequisiteTopicIds: cleanList(topic.prerequisiteTopicIds, 40),
  };
}

/** Trims, dedupes, sorts by sequence and caps every free-text field. */
export function normalizeTermPlan(input: TermPlanInput): NormalizedTermPlan {
  const topics = [...(input.topics ?? [])]
    .map((topic, index) => normalizeUnitPlanTopic(topic, index))
    .filter((topic) => topic.title.length > 0)
    .sort((a, b) => a.sequenceOrder - b.sequenceOrder || a.title.localeCompare(b.title))
    .slice(0, MAX_TOPICS)
    .map((topic, index) => ({ ...topic, sequenceOrder: index + 1 }));

  return {
    subjectId: cleanText(input.subjectId, 64),
    termNumber: Math.min(12, Math.max(1, Math.trunc(Number(input.termNumber) || 1))),
    termTitle: cleanText(input.termTitle, MAX_SHORT_TEXT) || 'Untitled Term',
    startDate: cleanDate(input.startDate),
    endDate: cleanDate(input.endDate),
    topics,
  };
}

/** A topic may only be graded or clipped inside the term that owns it. */
export function topicBelongsToTerm(
  topic: { subjectId: string; termId: string },
  scope: { subjectId: string; termId: string },
): boolean {
  return topic.subjectId === scope.subjectId && topic.termId === scope.termId;
}

export interface TermGradebookEntryInput {
  criterionCode: CriterionCode;
  levelAchieved: number;
  maxLevel: number;
  gradedAtMs: number;
  assessmentTitle?: string;
  teacherComment?: string;
}

export interface TermProgressReport {
  studentName: string;
  subjectTitle: string;
  termTitle: string;
  criteria: TermCriterionSummary[];
  overallBestFit: number;
  needsAttention: CriterionCode[];
  generatedAtMs: number;
}

export function buildTermProgressReport(input: {
  studentName: string;
  subjectTitle: string;
  termTitle: string;
  entries: readonly TermGradebookEntryInput[];
  generatedAtMs?: number;
}): TermProgressReport {
  const samples: CriterionScoreSample[] = input.entries.map((entry) => ({
    criterionCode: entry.criterionCode,
    levelAchieved: entry.levelAchieved,
    maxLevel: entry.maxLevel,
    gradedAtMs: entry.gradedAtMs,
  }));
  const criteria = aggregateTermCriterionGrades(samples);
  const sum = criteria.reduce((total, criterion) => total + criterion.bestFitLevel, 0);
  return {
    studentName: cleanText(input.studentName, MAX_SHORT_TEXT) || 'Student',
    subjectTitle: cleanText(input.subjectTitle, MAX_SHORT_TEXT) || 'Subject',
    termTitle: cleanText(input.termTitle, MAX_SHORT_TEXT) || 'Term',
    criteria,
    overallBestFit: criteria.length ? Math.round((sum / criteria.length) * 10) / 10 : 0,
    needsAttention: criteria.filter((criterion) => criterion.trend === 'needs_attention').map((c) => c.criterionCode),
    generatedAtMs: input.generatedAtMs ?? Date.now(),
  };
}
