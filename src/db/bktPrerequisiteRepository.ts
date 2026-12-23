/**
 * Schema v17 root-cause lookup for the adaptive practice pivot.
 *
 * Mastery comes from the student's criterion gradebook evidence per topic,
 * falls back to 0.5 for unpracticed topics, and is fed through the coupled BKT
 * prerequisite graph.
 */

import { and, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { criterionGradebookEntries, curriculumTopics } from './schema.ts';
import {
  findRootCause,
  type PrerequisiteTopicNode,
  type RootCauseFinding,
} from '../lib/psychometrics/bktPrerequisiteGraph.ts';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function masteryFromCriterionEntries(
  entries: ReadonlyArray<{ topicId: string | null; levelAchieved: number; maxLevel: number }>,
): Map<string, number> {
  const sums = new Map<string, { total: number; count: number }>();
  for (const entry of entries) {
    if (!entry.topicId) continue;
    const normalized = Math.min(1, Math.max(0, entry.levelAchieved / Math.max(1, entry.maxLevel)));
    const acc = sums.get(entry.topicId) ?? { total: 0, count: 0 };
    acc.total += normalized;
    acc.count += 1;
    sums.set(entry.topicId, acc);
  }
  return new Map([...sums].map(([topicId, acc]) => [topicId, acc.total / acc.count]));
}

export function buildPrerequisiteNodes(
  topics: ReadonlyArray<{ id: string; title: string; prerequisiteTopicIds: string[] }>,
  masteryByTopic: ReadonlyMap<string, number>,
): PrerequisiteTopicNode[] {
  return topics.map((topic) => ({
    topicId: topic.id,
    title: topic.title,
    prerequisiteTopicIds: topic.prerequisiteTopicIds,
    mastery: masteryByTopic.get(topic.id) ?? 0.5,
  }));
}

export async function findRootCauseForTopic(input: {
  topicId: string;
  studentUid: string;
  threshold?: number;
}): Promise<RootCauseFinding | null> {
  if (!UUID_PATTERN.test(String(input.topicId ?? ''))) return null;
  const [target] = await db
    .select({ subjectId: curriculumTopics.subjectId })
    .from(curriculumTopics)
    .where(eq(curriculumTopics.id, input.topicId))
    .limit(1);
  if (!target) return null;

  const topics = await db
    .select({
      id: curriculumTopics.id,
      title: curriculumTopics.title,
      prerequisiteTopicIdsJson: curriculumTopics.prerequisiteTopicIdsJson,
    })
    .from(curriculumTopics)
    .where(eq(curriculumTopics.subjectId, target.subjectId))
    .limit(500);

  const entries = await db
    .select({
      topicId: criterionGradebookEntries.topicId,
      levelAchieved: criterionGradebookEntries.levelAchieved,
      maxLevel: criterionGradebookEntries.maxLevel,
    })
    .from(criterionGradebookEntries)
    .where(
      and(
        eq(criterionGradebookEntries.studentUid, input.studentUid),
        eq(criterionGradebookEntries.subjectId, target.subjectId),
      ),
    )
    .limit(2000);

  const nodes = buildPrerequisiteNodes(
    topics.map((topic) => ({
      id: topic.id,
      title: topic.title,
      prerequisiteTopicIds: Array.isArray(topic.prerequisiteTopicIdsJson)
        ? topic.prerequisiteTopicIdsJson
        : [],
    })),
    masteryFromCriterionEntries(entries),
  );
  return findRootCause({ nodes, topicId: input.topicId, threshold: input.threshold });
}
