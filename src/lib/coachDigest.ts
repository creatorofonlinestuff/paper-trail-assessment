/**
 * Coach Digest: turns the student's own history into one honest, self-referenced
 * summary. It never ranks the student against classmates and never invents data:
 * every line is traceable to an attempt or a saved mistake-bank entry.
 */

import type { MistakeBankEntry } from './learningLoopEngine';

export type CoachDigestAction =
  | 'open_attempt'
  | 'review_feedback'
  | 'practice_topic'
  | 'open_mistakes'
  | 'join_code';

export interface CoachDigestSkill {
  id: string;
  name: string;
  level: string;
  trend: 'up' | 'steady' | 'early';
  evidenceCount: number;
  standardMet: boolean;
  nextMove: string;
}

export interface CoachDigestInput {
  attempts?: any[];
  mistakeBank?: MistakeBankEntry[];
  skills?: CoachDigestSkill[];
  now?: Date;
}

export interface CoachDigest {
  tone: 'celebrate' | 'steady' | 'focus';
  headline: string;
  strength: { title: string; detail: string } | null;
  blindSpot: {
    title: string;
    detail: string;
    subject: string;
    topic: string;
    occurrences: number;
    unpracticed: number;
  } | null;
  nextStep: {
    title: string;
    detail: string;
    minutes: number;
    action: CoachDigestAction;
    assessmentCode?: string;
    attemptId?: string;
    subject?: string;
    topic?: string;
  };
  privacy: string;
}

const PRIVACY_LINE =
  'Only you see this digest. It compares you with your own past work, never with classmates.';

function scoreRatio(attempt: any): number | null {
  const total = Number(attempt?.total_marks);
  const score = Number(attempt?.total_score);
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(score)) return null;
  return Math.max(0, Math.min(1, score / total));
}

function publishedAttempts(attempts: any[]): any[] {
  return attempts.filter(
    (attempt) =>
      attempt?.status === 'submitted' &&
      (attempt.result_visibility_override === 'published' ||
        (attempt.result_visibility_override !== 'hidden' && attempt.assessment?.results_published)),
  );
}

function mistakeTopic(entry: MistakeBankEntry): string {
  return String(entry.topicOrStandard || entry.subject || 'General').trim() || 'General';
}

function mistakeSubject(entry: MistakeBankEntry): string {
  return String(entry.subject || 'General').trim() || 'General';
}

function savedAtMs(entry: MistakeBankEntry): number {
  const value = Date.parse(String(entry.savedAt || ''));
  return Number.isFinite(value) ? value : 0;
}

interface TopicCluster {
  subject: string;
  topic: string;
  occurrences: number;
  unpracticed: number;
  latestMs: number;
  latestNote: string;
}

function clusterMistakes(bank: MistakeBankEntry[]): TopicCluster[] {
  const map = new Map<string, TopicCluster>();
  for (const entry of bank) {
    if (!entry) continue;
    const subject = mistakeSubject(entry);
    const topic = mistakeTopic(entry);
    const key = `${subject.toLowerCase()}::${topic.toLowerCase()}`;
    const current = map.get(key) || {
      subject,
      topic,
      occurrences: 0,
      unpracticed: 0,
      latestMs: 0,
      latestNote: '',
    };
    current.occurrences += 1;
    if (!entry.practiced) current.unpracticed += 1;
    const saved = savedAtMs(entry);
    if (saved >= current.latestMs) {
      current.latestMs = saved;
      current.latestNote = String(entry.lostMarksNote || entry.promptPreview || '').trim();
    }
    map.set(key, current);
  }
  return Array.from(map.values()).sort(
    (a, b) =>
      b.unpracticed - a.unpracticed ||
      b.occurrences - a.occurrences ||
      b.latestMs - a.latestMs ||
      a.topic.localeCompare(b.topic),
  );
}

export function buildCoachDigest(input: CoachDigestInput = {}): CoachDigest {
  const attempts = Array.isArray(input.attempts) ? input.attempts.filter(Boolean) : [];
  const bank = Array.isArray(input.mistakeBank) ? input.mistakeBank.filter(Boolean) : [];
  const skills = Array.isArray(input.skills) ? input.skills.filter(Boolean) : [];

  const activeAttempt =
    attempts.find((attempt) => attempt?.status === 'in_progress') ||
    attempts.find((attempt) => attempt?.status === 'joined') ||
    null;
  const submitted = attempts.filter((attempt) => attempt?.status === 'submitted');
  const published = publishedAttempts(attempts);
  const latestPublished = published[0] || null;

  const clusters = clusterMistakes(bank);
  const blindCluster = clusters.find((cluster) => cluster.unpracticed > 0) || null;

  const risingSkill =
    skills
      .filter((skill) => skill.trend === 'up' && Number(skill.evidenceCount) >= 2)
      .sort(
        (a, b) =>
          Number(b.evidenceCount) - Number(a.evidenceCount) ||
          Number(b.standardMet ? 1 : 0) - Number(a.standardMet ? 1 : 0) ||
          a.name.localeCompare(b.name),
      )[0] || null;

  let strength: CoachDigest['strength'] = null;
  if (risingSkill) {
    strength = {
      title: `${risingSkill.name} is moving up`,
      detail: `You have reached "${risingSkill.level}" across ${risingSkill.evidenceCount} piece(s) of work${
        risingSkill.standardMet ? ' and met the standard' : ''
      }.${risingSkill.nextMove ? ` ${risingSkill.nextMove}` : ''}`,
    };
  } else {
    const bestRatio = published.reduce<number | null>((best, attempt) => {
      const ratio = scoreRatio(attempt);
      if (ratio == null) return best;
      return best == null ? ratio : Math.max(best, ratio);
    }, null);
    if (bestRatio != null && bestRatio >= 0.7) {
      strength = {
        title: 'Your reasoning held up in a real paper',
        detail: `Your strongest published result so far was ${Math.round(bestRatio * 100)}%. That is your own benchmark to build from.`,
      };
    } else if (clusters.some((cluster) => cluster.unpracticed === 0) && bank.length) {
      strength = {
        title: 'You clear mistakes instead of collecting them',
        detail: `You have worked through saved mistakes in ${clusters.filter((cluster) => cluster.unpracticed === 0).length} topic(s) already.`,
      };
    } else if (submitted.length >= 2) {
      strength = {
        title: 'You keep coming back',
        detail: `${submitted.length} completed paper(s) are on your trail. Consistency is the part most students skip.`,
      };
    }
  }

  let blindSpot: CoachDigest['blindSpot'] = null;
  if (blindCluster) {
    blindSpot = {
      title:
        blindCluster.occurrences >= 2
          ? `You keep losing marks on ${blindCluster.topic}`
          : `One recent stumble in ${blindCluster.topic}`,
      detail: `${blindCluster.occurrences} saved mistake(s) in ${blindCluster.subject}${
        blindCluster.unpracticed ? `, ${blindCluster.unpracticed} still unpracticed` : ''
      }.${blindCluster.latestNote ? ` Latest note: ${blindCluster.latestNote.slice(0, 140)}` : ''}`,
      subject: blindCluster.subject,
      topic: blindCluster.topic,
      occurrences: blindCluster.occurrences,
      unpracticed: blindCluster.unpracticed,
    };
  }

  let nextStep: CoachDigest['nextStep'];
  if (blindSpot) {
    nextStep = {
      title: `Spend 10 minutes on ${blindSpot.topic}`,
      detail: 'Practice just this weak spot, then mark one saved mistake as cleared.',
      minutes: 10,
      action: 'practice_topic',
      subject: blindSpot.subject,
      topic: blindSpot.topic,
    };
  } else if (activeAttempt) {
    nextStep = {
      title: `Pick up "${String(activeAttempt.assessment?.title || 'your in-progress paper')}"`,
      detail: 'Your draft is saved. Read the first remaining prompt and write one rough sentence.',
      minutes: 15,
      action: 'open_attempt',
      assessmentCode: String(activeAttempt.assessment?.code || '').trim() || undefined,
      attemptId: String(activeAttempt.id || '').trim() || undefined,
    };
  } else if (latestPublished) {
    nextStep = {
      title: 'Read one feedback note, then rewrite one answer',
      detail: `Open the feedback for "${String(latestPublished.assessment?.title || 'your latest paper')}" and fix only the highest-weight missing step.`,
      minutes: 8,
      action: 'review_feedback',
      attemptId: String(latestPublished.id || '').trim() || undefined,
    };
  } else if (bank.length) {
    nextStep = {
      title: 'Clear one saved mistake',
      detail: 'Open your mistake bank and redo the oldest unpracticed question.',
      minutes: 8,
      action: 'open_mistakes',
    };
  } else {
    nextStep = {
      title: 'Join your first assessment',
      detail: 'Enter the code your teacher shared on the home screen.',
      minutes: 5,
      action: 'join_code',
    };
  }

  const tone: CoachDigest['tone'] =
    blindSpot && blindSpot.occurrences >= 3 ? 'focus' : strength ? 'celebrate' : 'steady';
  const headline =
    !attempts.length && !bank.length
      ? 'Your first paper will start the picture.'
      : blindSpot && blindSpot.unpracticed >= 2
        ? 'One pattern is worth your attention today.'
        : activeAttempt
          ? 'You have work in progress.'
          : strength
            ? 'You are building on something real.'
            : 'Here is the honest next step.';

  return { tone, headline, strength, blindSpot, nextStep, privacy: PRIVACY_LINE };
}
