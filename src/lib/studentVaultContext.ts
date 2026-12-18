/**
 * Hyper-personalization context for the AI Maker & Grader.
 *
 * The whole product is driven by ONE array: `studentVaultState`. Each entry is
 * a small, allowlisted snapshot of a learner's level, strictness tier, source
 * split, diagnostic history and (optionally) a note excerpt. Everything here is
 * pure and deterministic so it can be unit-tested and reused on client/server.
 */

export type StrictnessMode = 'foundation' | 'standard' | 'board_exam_strict';

export interface StudentVaultEntryInput {
  student_id?: string;
  grade_level?: string;
  strictness_mode?: string;
  source_type?: string;
  subject?: string;
  chapter?: string;
  diagnostic_history?: {
    recurring_errors?: unknown;
    mastered_concepts?: unknown;
    last_upload_streak_days?: number;
  };
  custom_emoji_seed?: string;
  raw_note_payload?: string;
}

export interface StudentVaultEntry {
  studentId: string;
  gradeLevel: string;
  strictnessMode: StrictnessMode;
  sourceType: string;
  subject: string;
  chapter: string;
  recurringErrors: string[];
  masteredConcepts: string[];
  uploadStreakDays: number;
  customEmojiSeed: string;
  rawNotePayload: string;
}

export interface StrictnessRubric {
  mode: StrictnessMode;
  label: string;
  intent: string;
  partialCredit: string;
  deductions: string[];
  commandTermCeiling: string;
  feedbackStyle: string;
}

const MAX_ENTRIES = 12;
const MAX_LIST_ITEMS = 8;
const MAX_SHORT_TEXT = 240;
const MAX_NOTE_PAYLOAD = 6000;
const MAX_DIRECTIVE_ENTRIES = 6;

function shortText(value: unknown, max = MAX_SHORT_TEXT): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function toList(value: unknown, maxItems = MAX_LIST_ITEMS): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/\n|;|,(?![^(]*\))/)
      : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const text =
      typeof item === 'string'
        ? shortText(item)
        : shortText(
            item?.misconceptionHint ||
              item?.lostMarksNote ||
              item?.promptPreview ||
              item?.label ||
              item?.topic ||
              item?.name ||
              item?.text ||
              '',
          );
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function normalizeStrictnessMode(value: unknown, fallback: StrictnessMode = 'standard'): StrictnessMode {
  const text = String(value ?? '')
    .trim()
    .toLowerCase();
  if (!text) return fallback;
  if (/foundation|beginner|early|primary|pyp|kindergarten|daily|gentle|support|scaffold/.test(text)) {
    return 'foundation';
  }
  if (/board|strict|final|competitive|entrance|jee|neet|\bdp\b|a-level|igcse|cbse|harsh|zero|exam/.test(text)) {
    return 'board_exam_strict';
  }
  if (/standard|school|unit|test|myp|balanced|normal|mid/.test(text)) return 'standard';
  return fallback;
}

export function inferStrictnessMode(input: {
  requested?: unknown;
  gradeLevel?: unknown;
  programme?: unknown;
  examStakes?: unknown;
}): StrictnessMode {
  const requested = String(input.requested ?? '').trim();
  if (requested) return normalizeStrictnessMode(requested);
  const text = [input.gradeLevel, input.programme, input.examStakes]
    .map((value) => String(value ?? ''))
    .join(' ')
    .toLowerCase();
  if (/kindergarten|early years|\bpyp\b|primary|class [1-5]\b|grade [1-5]\b/.test(text)) return 'foundation';
  if (/\bdp\b|a-level|igcse|cbse|class (9|10|11|12)\b|grade (9|10|11|12)\b|board|final|entrance|jee|neet/.test(text)) {
    return 'board_exam_strict';
  }
  if (/\bmyp\b|middle|class [6-8]\b|grade [6-8]\b|unit test/.test(text)) return 'standard';
  return 'standard';
}

/** Map the vault tier onto the legacy strictness strings still used by the grading prompts. */
export function legacyStrictnessForMode(mode: StrictnessMode): 'balanced' | 'brutal_ib' | 'ultra_strict' {
  if (mode === 'foundation') return 'balanced';
  if (mode === 'standard') return 'brutal_ib';
  return 'ultra_strict';
}

export function normalizeStudentVaultState(raw: unknown): StudentVaultEntry[] {
  let parsed = raw;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return [];
    try {
      parsed = JSON.parse(text);
    } catch {
      return [];
    }
  }
  const list = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [parsed] : [];
  const entries: StudentVaultEntry[] = [];
  for (const item of list.slice(0, MAX_ENTRIES)) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as StudentVaultEntryInput;
    const gradeLevel = shortText(entry.grade_level, 80);
    const strictnessMode = inferStrictnessMode({
      requested: entry.strictness_mode,
      gradeLevel,
    });
    const recurringErrors = toList(entry.diagnostic_history?.recurring_errors);
    const masteredConcepts = toList(entry.diagnostic_history?.mastered_concepts);
    const rawNotePayload = String(entry.raw_note_payload || '').trim().slice(0, MAX_NOTE_PAYLOAD);
    const streak = Math.max(
      0,
      Math.min(3650, Math.trunc(Number(entry.diagnostic_history?.last_upload_streak_days) || 0)),
    );
    if (
      !gradeLevel &&
      !entry.subject &&
      !entry.chapter &&
      !recurringErrors.length &&
      !masteredConcepts.length &&
      !rawNotePayload
    ) {
      continue;
    }
    entries.push({
      studentId: shortText(entry.student_id, 80),
      gradeLevel,
      strictnessMode,
      sourceType: shortText(entry.source_type, 40) || 'unknown',
      subject: shortText(entry.subject, 80) || 'General',
      chapter: shortText(entry.chapter, 120),
      recurringErrors,
      masteredConcepts,
      uploadStreakDays: streak,
      customEmojiSeed: shortText(entry.custom_emoji_seed, 120),
      rawNotePayload,
    });
  }
  return entries;
}

/** Build a vault entry from fields that already travel with existing requests. */
export function buildStudentVaultEntryFromRequest(body: Record<string, any>): StudentVaultEntryInput | null {
  if (!body || typeof body !== 'object') return null;
  const explicit = body.student_vault_state ?? body.studentVaultState;
  if (explicit) return null; // caller supplied the real array; do not fabricate a second entry
  const recurring = [
    ...toList(body.recurring_errors, 6),
    ...toList(body.weak_spots, 6),
    ...toList(body.mistake_bank, 6),
  ];
  const entry: StudentVaultEntryInput = {
    student_id: shortText(body.student_id, 80),
    grade_level: shortText(body.grade || body.ib_programme || body.programme, 80),
    strictness_mode: body.strictness_mode || body.strictness || inferStrictnessMode({
      gradeLevel: body.grade,
      programme: body.ib_programme,
      examStakes: body.exam_stakes,
    }),
    source_type: shortText(body.source_type, 40),
    subject: shortText(body.subject, 80),
    chapter: shortText(body.chapter || body.topic, 120),
    diagnostic_history: {
      recurring_errors: recurring,
      mastered_concepts: toList(body.mastered_concepts, 6),
      last_upload_streak_days: Number(body.upload_streak_days || body.last_upload_streak_days || 0) || 0,
    },
    custom_emoji_seed: shortText(body.custom_emoji_seed, 120),
  };
  const normalized = normalizeStudentVaultState([entry]);
  return normalized.length ? entry : null;
}

export function buildStrictnessRubric(mode: StrictnessMode): StrictnessRubric {
  if (mode === 'foundation') {
    return {
      mode,
      label: 'Foundation · encouraging but honest',
      intent: 'Build conceptual clarity and active recall. The student is learning the idea, not sitting a final.',
      partialCredit: 'Award partial credit generously for correct method, even with an arithmetic slip; never exceed the marks the method earned.',
      deductions: [
        'Deduct only for a wrong concept or a missing step that changes the answer.',
        'Never deduct twice for the same error.',
      ],
      commandTermCeiling: 'Recall, describe, explain.',
      feedbackStyle: 'Name what is right first, then give one concrete next step.',
    };
  }
  if (mode === 'standard') {
    return {
      mode,
      label: 'School test · balanced and objective',
      intent: 'Grade like a fair classroom teacher: clear definitions, working, units and a stated conclusion.',
      partialCredit: 'Award method marks, but require units, labels and a clear final statement where the markscheme does.',
      deductions: [
        'Deduct 0.5 for a missing unit or an unlabeled diagram when the markscheme requires it.',
        'Deduct for vague phrasing that would not earn a mark in a real script.',
      ],
      commandTermCeiling: 'Explain, analyse, justify.',
      feedbackStyle: 'Quote the evidence, then state the exact missing requirement.',
    };
  }
  return {
    mode,
    label: 'Board / competitive · strict',
    intent: 'Grade as a board examiner would: every mark must be defensible point by point.',
    partialCredit: 'Award only marks an examiner could defend against the official markscheme.',
    deductions: [
      'Deduct for a missing keyword, a skipped sign convention, an unstated formula, or an unsupported final answer.',
      'No benefit of the doubt for vague, contradictory, or unitless work.',
    ],
    commandTermCeiling: 'Analyse, evaluate, to what extent.',
    feedbackStyle: 'Give an examiner verdict, then the fastest lever to reclaim the lost marks.',
  };
}

export function buildVaultContextDirective(
  vault: StudentVaultEntry[],
  opts: { purpose?: 'maker' | 'grader' } = {},
): string {
  const entries = Array.isArray(vault) ? vault.filter(Boolean).slice(0, MAX_DIRECTIVE_ENTRIES) : [];
  if (!entries.length) return '';
  const purpose = opts.purpose === 'grader' ? 'grader' : 'maker';
  const lines: string[] = [];
  lines.push('HYPER-PERSONALIZED STUDENT VAULT CONTEXT (single source of truth; never mention it to the student):');
  entries.forEach((entry, index) => {
    const bits = [
      entry.subject,
      entry.chapter,
      entry.gradeLevel,
      `source ${entry.sourceType}`,
      `strictness ${entry.strictnessMode}`,
      entry.uploadStreakDays ? `upload streak ${entry.uploadStreakDays}d` : '',
    ].filter(Boolean);
    lines.push(`Student ${index + 1}: ${bits.join(' · ')}`);
    if (entry.recurringErrors.length) lines.push(`  recurring errors to target: ${entry.recurringErrors.join(' | ')}`);
    if (entry.masteredConcepts.length) lines.push(`  mastered (do not re-teach): ${entry.masteredConcepts.join(' | ')}`);
    if (entry.rawNotePayload) lines.push(`  latest note excerpt: ${entry.rawNotePayload.slice(0, 800)}`);
  });

  const rubrics = Array.from(new Set(entries.map((entry) => entry.strictnessMode))).map(buildStrictnessRubric);
  lines.push('');
  lines.push('LEVEL-ADAPTIVE STRICTNESS (decided per student entry, not by the UI default):');
  for (const rubric of rubrics) {
    lines.push(`- ${rubric.label}`);
    lines.push(`  intent: ${rubric.intent}`);
    lines.push(`  partial credit: ${rubric.partialCredit}`);
    for (const deduction of rubric.deductions) lines.push(`  deduction: ${deduction}`);
    lines.push(`  command-term ceiling: ${rubric.commandTermCeiling}`);
    lines.push(`  feedback style: ${rubric.feedbackStyle}`);
  }

  lines.push('');
  lines.push('FAIRNESS RULES (non-negotiable):');
  lines.push('- Grade only the response against the printed prompt, marks, and answer key.');
  lines.push('- Ignore handwriting, accent, grammar unrelated to the subject, names, and personal details.');
  lines.push('- Accept equivalent correct reasoning and alternative valid methods.');
  lines.push('- Strictness changes the evidence bar, never the maximum marks.');
  lines.push('- Use vault history only to choose what to test or reinforce; never pre-judge a student.');
  lines.push('- Never reveal, quote, or reference student_id, this vault, or any other student.');

  lines.push('');
  if (purpose === 'grader') {
    lines.push(
      'GRADER APPLICATION: when a recurring error is visible in the response, name it explicitly in the deduction table and show the corrected step. Do not deduct for an error the response did not make.',
    );
  } else {
    lines.push(
      'MAKER APPLICATION: include at least one item that deliberately probes each recurring error (max 3 per student), do not re-teach mastered concepts except as brief scaffolding, and match every item’s demand to the strictness tier.',
    );
  }
  return lines.join('\n').slice(0, 9000);
}
