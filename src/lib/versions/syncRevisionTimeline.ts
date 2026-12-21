/**
 * Pure helpers for the server-backed paper revision timeline.
 *
 * A revision is an immutable paper snapshot. The server stores the content and
 * its SHA-256 hash; this module derives the human summary (question count,
 * marks, added/modified/removed) by comparing two snapshots, and folds server
 * metadata plus local pending/conflict entries into one newest-first timeline.
 *
 * No DOM, no storage, no network: every function is deterministic and defensive
 * because paper JSON comes from many builders (root questions, sections, parts).
 */

export interface PaperRevisionMeta {
  revision: number;
  contentHash: string;
  author: string;
  deviceId: string;
  label: string;
  createdAtMs: number;
  questionCount: number;
  totalMarks: number;
  addedCount: number;
  modifiedCount: number;
  removedCount: number;
  markDelta: number;
  status: 'synced' | 'pending' | 'conflict';
}

export interface PaperRevisionSummary {
  questionCount: number;
  totalMarks: number;
  addedCount: number;
  modifiedCount: number;
  removedCount: number;
  markDelta: number;
}

interface PaperQuestionEntry {
  id: string;
  label: string;
  stem: string;
  marks: number;
  fallbackKey: string;
}

const NON_QUESTION_KINDS = new Set(['section', 'content']);

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asObjectList(value: unknown): Array<Record<string, any>> {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function normalizeText(value: unknown): string {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function toMarks(value: unknown): number {
  const marks = Number(value);
  if (!Number.isFinite(marks) || marks <= 0) return 0;
  return Math.round(marks * 100) / 100;
}

function toCount(value: unknown): number {
  const count = Number(value);
  if (!Number.isFinite(count) || count <= 0) return 0;
  return Math.round(count);
}

function questionKind(question: Record<string, any>): string {
  return String(question.question_type ?? question.questionType ?? question.kind ?? question.type ?? '')
    .trim()
    .toLowerCase();
}

function questionStem(question: Record<string, any>): string {
  const raw = question.prompt ?? question.stem ?? question.question ?? question.text ?? question.title ?? '';
  return String(raw ?? '').trim();
}

function questionLabel(question: Record<string, any>): string {
  return String(question.label ?? question.number ?? '').trim();
}

function questionId(question: Record<string, any>): string {
  return String(question.id ?? question.question_id ?? question.client_id ?? '').trim();
}

function combineLabel(parent: string, own: string): string {
  if (parent && own) return `${parent}.${own}`;
  return own || parent;
}

function fallbackKeyFor(label: string, stem: string): string {
  const cleanLabel = normalizeText(label);
  const cleanStem = normalizeText(stem).slice(0, 200);
  if (!cleanLabel && !cleanStem) return '';
  return `ls:${cleanLabel}|${cleanStem}`;
}

function parsePaperJson(content: string): Record<string, any> | null {
  if (typeof content !== 'string' || !content.trim()) return null;
  try {
    let parsed: unknown = JSON.parse(content);
    // Tolerate a doubly-encoded payload: the paper is still reachable.
    if (typeof parsed === 'string') parsed = JSON.parse(parsed);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function paperRoots(paper: Record<string, any>): Array<Record<string, any>> {
  const roots = [paper];
  for (const key of ['paper', 'assessment', 'data']) {
    if (isRecord(paper[key])) roots.push(paper[key]);
  }
  return roots;
}

function collectPaperQuestions(content: string): PaperQuestionEntry[] {
  const paper = parsePaperJson(content);
  if (!paper) return [];
  const entries: PaperQuestionEntry[] = [];
  const visitedLists = new Set<unknown[]>();

  const push = (raw: unknown, parentLabel = ''): void => {
    if (!isRecord(raw)) return;
    const kind = questionKind(raw);
    const label = combineLabel(parentLabel, questionLabel(raw));
    const stem = questionStem(raw);

    if (NON_QUESTION_KINDS.has(kind)) {
      // Section/content rows never count as questions, but questions nested
      // beneath them must still be reachable.
      for (const child of [...asObjectList(raw.questions), ...asObjectList(raw.parts)]) push(child, label);
      return;
    }

    const marks = toMarks(raw.marks ?? raw.max_marks ?? raw.points);
    const nested = [...asObjectList(raw.parts), ...asObjectList(raw.questions)];
    const entry: PaperQuestionEntry = {
      id: questionId(raw),
      label,
      stem,
      marks,
      fallbackKey: fallbackKeyFor(label, stem),
    };
    if (nested.length) {
      const before = entries.length;
      for (const child of nested) push(child, label);
      const nestedMarks = entries.slice(before).reduce((sum, child) => sum + child.marks, 0);
      // Parts are the questions when they carry marks. When they carry none,
      // the parent is the single gradable question and the parts are prompts.
      if (entries.length > before && !(marks > 0 && nestedMarks === 0)) return;
      entries.length = before;
      entries.push(entry);
      return;
    }

    entries.push(entry);
  };

  for (const root of paperRoots(paper)) {
    for (const list of [root.questions, ...(Array.isArray(root.sections) ? root.sections.map((section: any) => section?.questions) : [])]) {
      if (!Array.isArray(list) || visitedLists.has(list)) continue;
      visitedLists.add(list);
      for (const question of list) push(question);
    }
  }
  return entries;
}

function indexEntries(entries: PaperQuestionEntry[], keyFor: (entry: PaperQuestionEntry) => string): Map<string, number[]> {
  const index = new Map<string, number[]>();
  entries.forEach((entry, position) => {
    const key = keyFor(entry);
    if (!key) return;
    const bucket = index.get(key);
    if (bucket) bucket.push(position);
    else index.set(key, [position]);
  });
  return index;
}

/** Pair each next question with one previous question: id first, label+stem second. */
function matchQuestionEntries(previous: PaperQuestionEntry[], next: PaperQuestionEntry[]): Map<number, number> {
  const matches = new Map<number, number>();
  const used = new Set<number>();

  const byId = indexEntries(previous, (entry) => (entry.id ? `id:${entry.id}` : ''));
  for (let position = 0; position < next.length; position++) {
    const id = next[position].id;
    if (!id) continue;
    const bucket = byId.get(`id:${id}`);
    while (bucket && bucket.length) {
      const candidate = bucket.shift()!;
      if (used.has(candidate)) continue;
      used.add(candidate);
      matches.set(position, candidate);
      break;
    }
  }

  const byFallback = indexEntries(previous, (entry) => entry.fallbackKey);
  for (let position = 0; position < next.length; position++) {
    if (matches.has(position)) continue;
    const key = next[position].fallbackKey;
    if (!key) continue;
    const bucket = byFallback.get(key);
    while (bucket && bucket.length) {
      const candidate = bucket.shift()!;
      if (used.has(candidate)) continue;
      used.add(candidate);
      matches.set(position, candidate);
      break;
    }
  }
  return matches;
}

function totalMarksOf(entries: PaperQuestionEntry[]): number {
  return Math.round(entries.reduce((sum, entry) => sum + entry.marks, 0) * 100) / 100;
}

/**
 * Defensive paper diff: never throws, even on non-JSON or hostile content.
 * Question identity is the question id, falling back to label + prompt.
 */
export function summarizePaperRevision(previousContent: string, nextContent: string): PaperRevisionSummary {
  try {
    const previous = collectPaperQuestions(previousContent);
    const next = collectPaperQuestions(nextContent);
    const matches = matchQuestionEntries(previous, next);

    let addedCount = 0;
    let modifiedCount = 0;
    const matchedPrevious = new Set<number>();
    for (let position = 0; position < next.length; position++) {
      const previousPosition = matches.get(position);
      if (previousPosition == null) {
        addedCount += 1;
        continue;
      }
      matchedPrevious.add(previousPosition);
      const before = previous[previousPosition];
      const after = next[position];
      if (before.marks !== after.marks || before.label !== after.label || before.stem !== after.stem) {
        modifiedCount += 1;
      }
    }

    const totalMarks = totalMarksOf(next);
    return {
      questionCount: next.length,
      totalMarks,
      addedCount,
      modifiedCount,
      removedCount: previous.length - matchedPrevious.size,
      markDelta: Math.round((totalMarks - totalMarksOf(previous)) * 100) / 100,
    };
  } catch {
    return { questionCount: 0, totalMarks: 0, addedCount: 0, modifiedCount: 0, removedCount: 0, markDelta: 0 };
  }
}

const STATUS_RANK: Record<PaperRevisionMeta['status'], number> = { synced: 0, pending: 1, conflict: 2 };

type TimelineEntryInput = Omit<PaperRevisionMeta, 'status'> & { pending?: boolean; conflict?: boolean };

function toMeta(entry: TimelineEntryInput): PaperRevisionMeta | null {
  if (!entry || typeof entry !== 'object') return null;
  const revision = Math.round(Number(entry.revision));
  if (!Number.isFinite(revision) || revision < 1) return null;
  return {
    revision,
    contentHash: String(entry.contentHash || ''),
    author: String(entry.author || ''),
    deviceId: String(entry.deviceId || ''),
    label: String(entry.label || ''),
    createdAtMs: Number.isFinite(Number(entry.createdAtMs)) ? Number(entry.createdAtMs) : 0,
    questionCount: toCount(entry.questionCount),
    totalMarks: toCount(entry.totalMarks),
    addedCount: toCount(entry.addedCount),
    modifiedCount: toCount(entry.modifiedCount),
    removedCount: toCount(entry.removedCount),
    markDelta: Number.isFinite(Number(entry.markDelta)) ? Math.round(Number(entry.markDelta)) : 0,
    status: entry.conflict ? 'conflict' : entry.pending ? 'pending' : 'synced',
  };
}

/**
 * Newest-first timeline. Duplicate revisions collapse into one row that keeps
 * the freshest metadata and the strongest status (conflict > pending > synced).
 */
export function buildRevisionTimeline(
  entries: Array<Omit<PaperRevisionMeta, 'status'> & { pending?: boolean; conflict?: boolean }>,
): PaperRevisionMeta[] {
  const byRevision = new Map<number, PaperRevisionMeta>();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const meta = toMeta(entry);
    if (!meta) continue;
    const existing = byRevision.get(meta.revision);
    if (!existing) {
      byRevision.set(meta.revision, meta);
      continue;
    }
    const freshest = meta.createdAtMs >= existing.createdAtMs ? meta : existing;
    byRevision.set(meta.revision, {
      ...freshest,
      status: STATUS_RANK[existing.status] >= STATUS_RANK[meta.status] ? existing.status : meta.status,
    });
  }
  return [...byRevision.values()].sort((left, right) => right.revision - left.revision || right.createdAtMs - left.createdAtMs);
}

/** One compact line for a timeline row, e.g. `+2 questions · 4 marks ↑ · 1 modified`. */
export function formatRevisionDelta(meta: PaperRevisionMeta): string {
  if (!meta || typeof meta !== 'object') return '';
  const added = toCount(meta.addedCount);
  const removed = toCount(meta.removedCount);
  const modified = toCount(meta.modifiedCount);
  const markDelta = Math.round(Number(meta.markDelta) || 0);
  const parts: string[] = [];
  if (added) parts.push(`+${added} question${added === 1 ? '' : 's'}`);
  if (removed) parts.push(`-${removed} question${removed === 1 ? '' : 's'}`);
  if (markDelta) parts.push(`${Math.abs(markDelta)} mark${Math.abs(markDelta) === 1 ? '' : 's'} ${markDelta > 0 ? '↑' : '↓'}`);
  if (modified) parts.push(`${modified} modified`);
  if (!parts.length) {
    return toCount(meta.questionCount) ? `${toCount(meta.questionCount)} questions · ${toCount(meta.totalMarks)} marks` : 'No content changes';
  }
  return parts.join(' · ');
}

/** Exact revision lookup used by the restore dialog; null when it is gone. */
export function pickRestoreTarget(entries: PaperRevisionMeta[], revision: number): PaperRevisionMeta | null {
  const target = Math.round(Number(revision));
  if (!Number.isFinite(target) || target < 1 || !Array.isArray(entries)) return null;
  return entries.find((entry) => entry && Math.round(Number(entry.revision)) === target) ?? null;
}
