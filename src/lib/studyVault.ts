/**
 * Study Vault habit loop.
 *
 * Pure, deterministic helpers that decide (a) the one gentle nudge to show and
 * (b) the instant micro-asset a student gets after an upload. No AI call, no
 * invented statistics: every line is derived from the student's own resources.
 */

export type NoteSource = 'school' | 'tuition' | 'self' | 'unknown';

export interface StudyVaultResource {
  id?: string;
  title?: string;
  subject?: string;
  subjectLabel?: string;
  category?: string;
  tags?: string[] | string;
  created_at?: string;
  extracted_text?: string;
}

export type StudyVaultNudgeKind = 'first_upload' | 'daily_upload' | 'post_upload' | 'streak' | 'merge';

export interface StudyVaultNudge {
  kind: StudyVaultNudgeKind;
  tone: 'invite' | 'celebrate' | 'steady';
  title: string;
  body: string;
  ctaLabel: string;
  action: 'upload_note' | 'open_resources' | 'review_today';
  uploadsToday: number;
  uploadsThisWeek: number;
  subjectsToday: string[];
  streakDays: number;
  split: { school: number; tuition: number; self: number; unknown: number };
}

function validDate(value?: string | Date | null): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function dayKeyOffset(base: Date, daysAgo: number): string {
  return localDayKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() - daysAgo));
}

function normalizeTags(tags?: string[] | string): string[] {
  if (Array.isArray(tags)) return tags.map((tag) => String(tag || '').trim()).filter(Boolean);
  return String(tags || '')
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);
}

export function classifyNoteSource(resource: Pick<StudyVaultResource, 'title' | 'category' | 'tags' | 'extracted_text'>): NoteSource {
  const haystack = [
    ...normalizeTags(resource.tags),
    resource.category,
    resource.title,
    String(resource.extracted_text || '').slice(0, 400),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (/\b(tuition|coaching|coach|tutor|academy|institute|batch)\b/.test(haystack)) return 'tuition';
  if (/\b(school|lecture|period|classwork|class notes)\b/.test(haystack)) return 'school';
  if (/\b(self|revision|homework|practice notes)\b/.test(haystack)) return 'self';
  return 'unknown';
}

export function resourceSubjectLabel(resource: StudyVaultResource): string {
  const label = String(resource.subjectLabel || resource.subject || normalizeTags(resource.tags)[0] || '').trim();
  return label || 'General';
}

function computeStreak(dayKeys: Set<string>, now: Date): number {
  let start = -1;
  if (dayKeys.has(dayKeyOffset(now, 0))) start = 0;
  else if (dayKeys.has(dayKeyOffset(now, 1))) start = 1;
  if (start === -1) return 0;
  let streak = 0;
  while (dayKeys.has(dayKeyOffset(now, start + streak))) streak += 1;
  return streak;
}

export function buildStudyVaultNudge(input: { now?: Date; resources?: StudyVaultResource[] } = {}): StudyVaultNudge {
  const now = validDate(input.now) || new Date();
  const resources = Array.isArray(input.resources) ? input.resources.filter(Boolean) : [];
  const dates = resources
    .map((resource) => validDate(resource.created_at))
    .filter((date): date is Date => Boolean(date));
  const todayKey = localDayKey(now);
  const today = resources.filter((resource) => {
    const date = validDate(resource.created_at);
    return date ? localDayKey(date) === todayKey : false;
  });
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime();
  const uploadsThisWeek = dates.filter((date) => date.getTime() >= weekStart).length;
  const subjectsToday = Array.from(new Set(today.map(resourceSubjectLabel))).sort();
  const split = today.reduce(
    (acc, resource) => {
      acc[classifyNoteSource(resource)] += 1;
      return acc;
    },
    { school: 0, tuition: 0, self: 0, unknown: 0 },
  );
  const streakDays = computeStreak(new Set(dates.map(localDayKey)), now);
  const hour = now.getHours();

  if (!resources.length) {
    return {
      kind: 'first_upload',
      tone: 'invite',
      title: 'Start your Study Vault with one messy page',
      body: 'A photo of today’s class or tuition notes is enough. It stays filed permanently and becomes study material later.',
      ctaLabel: 'Upload a note',
      action: 'upload_note',
      uploadsToday: 0,
      uploadsThisWeek: 0,
      subjectsToday: [],
      streakDays: 0,
      split,
    };
  }

  if (today.length > 0) {
    if (split.school > 0 && split.tuition > 0) {
      return {
        kind: 'merge',
        tone: 'celebrate',
        title: 'School and tuition notes are together for today',
        body: 'You covered both sides of the same topic. They now live in one place instead of two separate notebooks.',
        ctaLabel: 'Review today',
        action: 'review_today',
        uploadsToday: today.length,
        uploadsThisWeek,
        subjectsToday,
        streakDays,
        split,
      };
    }
    if (streakDays >= 3) {
      return {
        kind: 'streak',
        tone: 'celebrate',
        title: `${streakDays}-day upload streak`,
        body: 'Today is already filed. Keeping the chain alive turns exam week into review instead of a rescue mission.',
        ctaLabel: 'Review today',
        action: 'review_today',
        uploadsToday: today.length,
        uploadsThisWeek,
        subjectsToday,
        streakDays,
        split,
      };
    }
    return {
      kind: 'post_upload',
      tone: 'steady',
      title: 'Today is locked in',
      body: `${today.length} page(s) saved across ${subjectsToday.length} subject(s). A 60-second look tonight is enough to keep it warm.`,
      ctaLabel: 'Review today',
      action: 'review_today',
      uploadsToday: today.length,
      uploadsThisWeek,
      subjectsToday,
      streakDays,
      split,
    };
  }

  const evening = hour >= 17 || hour < 4;
  return {
    kind: 'daily_upload',
    tone: 'invite',
    title: evening ? 'Before you close your bag' : 'Keep today’s page',
    body: evening
      ? 'Snap today’s school or tuition page. It takes 5 seconds now and saves re-learning later.'
      : 'Upload as you go. One clear photo of the page is enough to file it forever.',
    ctaLabel: 'Upload today’s notes',
    action: 'upload_note',
    uploadsToday: 0,
    uploadsThisWeek,
    subjectsToday: [],
    streakDays,
    split,
  };
}

export interface InstantStudyAsset {
  filedUnder: string;
  source: NoteSource;
  hasText: boolean;
  summaryBullets: string[];
  likelyQuestions: string[];
  cheatCard: { term: string; definition: string };
  badgeSeed: string;
}

function splitSentences(text: string): string[] {
  return String(text || '')
    .replace(/[•●▪◦]/g, '. ')
    .replace(/\r/g, '\n')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.replace(/\s+/g, ' ').trim())
    .filter((sentence) => sentence.length >= 25 && sentence.length <= 320);
}

function sentenceScore(sentence: string): number {
  let score = 0;
  if (/\b(is|are|means|refers to|defined as|because|therefore|however|formula|equals)\b/i.test(sentence)) score += 3;
  if (/\d/.test(sentence)) score += 1.5;
  if (/\b(key|important|must|always|never|exam|test)\b/i.test(sentence)) score += 1;
  if (/\?$/.test(sentence)) score -= 2;
  return score + Math.min(2, sentence.length / 120);
}

function clampText(value: string, max: number): string {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function slugify(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function sourceLabel(source: NoteSource): string {
  if (source === 'school') return 'School notes';
  if (source === 'tuition') return 'Tuition notes';
  if (source === 'self') return 'Your notes';
  return 'Unsorted';
}

export function buildInstantStudyAsset(input: {
  title?: string;
  text?: string;
  subject?: string;
  tags?: string[] | string;
  category?: string;
}): InstantStudyAsset {
  const title = String(input.title || 'Untitled note').trim() || 'Untitled note';
  const subject = String(input.subject || '').trim() || 'General';
  const rawText = String(input.text || '').trim();
  const source = classifyNoteSource(input);
  const filedUnder = `${subject} → ${clampText(title, 48)} → ${sourceLabel(source)}`;

  if (!rawText) {
    return {
      filedUnder,
      source,
      hasText: false,
      summaryBullets: [
        'Photo saved permanently in your Vault.',
        'Cover the page, write 3 things you remember, then check what you missed.',
        'Add a caption or run the analyzer if you want the text extracted.',
      ],
      likelyQuestions: [
        'What are the 3 most testable facts on this page?',
        'Which part of this page would you explain to a classmate?',
      ],
      cheatCard: { term: title, definition: 'Write the one rule you would need in the exam.' },
      badgeSeed: slugify(`${subject}-${title}-photo`),
    };
  }

  const sentences = splitSentences(rawText);
  const ranked = sentences
    .map((sentence, index) => ({ sentence, index, score: sentenceScore(sentence) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 3)
    .sort((a, b) => a.index - b.index)
    .map((item) => clampText(item.sentence, 190));

  const summaryBullets = ranked.length
    ? ranked
    : [clampText(rawText, 190), 'Turn this page into one question you could answer without looking.'];

  const definition = sentences
    .map((sentence) =>
      sentence.match(/^([A-Z][\w\s()/-]{2,50}?)\s+(?:is|are|means|refers to|defined as)\s+(.{12,160})$/),
    )
    .find(Boolean);
  const numeric = sentences.find((sentence) => /\d/.test(sentence));

  const likelyQuestions: string[] = [];
  if (definition) likelyQuestions.push(`What is ${definition[1].trim().replace(/[.,;:]$/, '')}?`);
  if (numeric) likelyQuestions.push('One value on this page is changed. Explain how the result would change.');
  for (const fallback of [
    `Explain the main idea of "${clampText(title, 60)}" without looking.`,
    'Which detail on this page is most likely to be tested, and why?',
  ]) {
    if (likelyQuestions.length >= 2) break;
    if (!likelyQuestions.includes(fallback)) likelyQuestions.push(fallback);
  }

  return {
    filedUnder,
    source,
    hasText: true,
    summaryBullets,
    likelyQuestions: likelyQuestions.slice(0, 2),
    cheatCard: {
      term: definition ? definition[1].trim().replace(/[.,;:]$/, '') : title,
      definition: definition ? clampText(definition[2], 190) : summaryBullets[0],
    },
    badgeSeed: slugify(`${subject}-${title}-${rawText.length}`),
  };
}
