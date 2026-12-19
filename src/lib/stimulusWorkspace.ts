/**
 * Text stimuli and the AI paper workspace.
 *
 * - Text stimuli are first-class, validated objects that attach to questions.
 * - AI generation is a continuous workflow, not a one-shot button: generate a
 *   paper, edit it with an instruction, or refine an existing paper from
 *   evidence of weakness. The prompt builders here are compact and bounded.
 * - AI edits are applied as structured operations, so an existing paper is
 *   never replaced wholesale and every change is auditable.
 */

export type TextStimulusKind = 'passage' | 'data_table' | 'case_study' | 'source_extract' | 'graph_description';

export interface TextStimulus {
  id: string;
  kind: TextStimulusKind;
  title: string;
  content: string;
  source?: string;
  wordCount: number;
  createdAtMs: number;
}

export interface StimulusQuestion {
  id?: string;
  prompt?: string;
  source?: string;
  stimulus?: TextStimulus | null;
  stimulus_id?: string;
  [key: string]: any;
}

export interface PaperLike {
  title?: string;
  subject?: string;
  duration_minutes?: number;
  sections?: Array<{ title?: string; questions?: StimulusQuestion[] }>;
  questions?: StimulusQuestion[];
  [key: string]: any;
}

export const TEXT_STIMULUS_KINDS: Array<{ value: TextStimulusKind; label: string; description: string }> = [
  { value: 'passage', label: 'Passage', description: 'A short prose extract students read before answering.' },
  { value: 'data_table', label: 'Data table', description: 'Tabulated observations or results to interpret.' },
  { value: 'case_study', label: 'Case study', description: 'An applied scenario with actors, constraints and outcomes.' },
  { value: 'source_extract', label: 'Source extract', description: 'A primary or secondary source with provenance.' },
  { value: 'graph_description', label: 'Graph description', description: 'A described trend or relationship when an image is unavailable.' },
];

export const MAX_STIMULUS_CHARS = 12_000;
export const MAX_STIMULUS_WORDS = 2_000;

let stimulusCounter = 0;

export function stimulusWordCount(text: string): number {
  return String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

function cleanText(value: unknown, max = MAX_STIMULUS_CHARS): string {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\r\n?/g, '\n')
    .trim()
    .slice(0, max);
}

export function createTextStimulus(input: {
  kind?: TextStimulusKind;
  title?: string;
  content: string;
  source?: string;
  id?: string;
  createdAtMs?: number;
}): TextStimulus {
  stimulusCounter += 1;
  const content = cleanText(input.content);
  const kind = TEXT_STIMULUS_KINDS.some((item) => item.value === input.kind) ? input.kind! : 'passage';
  return {
    id: input.id || `stim_${Date.now().toString(36)}_${stimulusCounter.toString(36)}`,
    kind,
    title: cleanText(input.title, 160) || 'Text stimulus',
    content,
    source: input.source ? cleanText(input.source, 240) : undefined,
    wordCount: stimulusWordCount(content),
    createdAtMs: input.createdAtMs ?? Date.now(),
  };
}

export function normalizeTextStimulus(raw: unknown): TextStimulus | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, any>;
  const content = cleanText(source.content ?? source.text ?? '');
  if (!content) return null;
  return createTextStimulus({
    id: typeof source.id === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/.test(source.id) ? source.id : undefined,
    kind: source.kind,
    title: source.title,
    content,
    source: source.source,
    createdAtMs: Number(source.createdAtMs) || undefined,
  });
}

export function attachStimulusToQuestion<T extends StimulusQuestion>(question: T, stimulus: TextStimulus | null): T {
  if (!stimulus) {
    const { stimulus: _removed, stimulus_id: _removedId, ...rest } = question;
    return rest as T;
  }
  return { ...question, stimulus, stimulus_id: stimulus.id };
}

export function collectPaperStimuli(paper: PaperLike): TextStimulus[] {
  const byId = new Map<string, TextStimulus>();
  for (const question of allQuestions(paper)) {
    const stimulus = normalizeTextStimulus(question.stimulus);
    if (stimulus) byId.set(stimulus.id, stimulus);
  }
  return [...byId.values()];
}

export function allQuestions(paper: PaperLike): StimulusQuestion[] {
  const fromSections = (paper?.sections || []).flatMap((section) => section.questions || []);
  const direct = paper?.questions || [];
  return [...direct, ...fromSections];
}

export function validatePaperStimuli(paper: PaperLike): string[] {
  const issues: string[] = [];
  const seen = new Set<string>();
  for (const question of allQuestions(paper)) {
    const raw = question.stimulus;
    if (raw) {
      const stimulus = normalizeTextStimulus(raw);
      if (!stimulus) {
        issues.push(`Question ${question.id || '(unnamed)'} has an empty stimulus.`);
        continue;
      }
      if (stimulus.content.length > MAX_STIMULUS_CHARS) {
        issues.push(`Stimulus ${stimulus.id} exceeds ${MAX_STIMULUS_CHARS} characters.`);
      }
      if (stimulus.wordCount > MAX_STIMULUS_WORDS) {
        issues.push(`Stimulus ${stimulus.id} exceeds ${MAX_STIMULUS_WORDS} words.`);
      }
      if (seen.has(stimulus.id)) {
        issues.push(`Stimulus ${stimulus.id} is attached to more than one question without being shared deliberately.`);
      }
      seen.add(stimulus.id);
    } else if (question.stimulus_id) {
      issues.push(`Question ${question.id || '(unnamed)'} references missing stimulus ${question.stimulus_id}.`);
    }
  }
  return issues;
}

/* ---------------- AI prompt builders ---------------- */

export interface StimulusGenerationRequest {
  subject: string;
  topic?: string;
  board?: string;
  gradeBand?: string;
  kind: TextStimulusKind;
  questionPrompt?: string;
  lengthWords?: number;
  difficulty?: string;
}

export function buildStimulusGenerationPrompt(request: StimulusGenerationRequest): string {
  const kind = TEXT_STIMULUS_KINDS.find((item) => item.value === request.kind) || TEXT_STIMULUS_KINDS[0];
  return [
    'You are writing a text stimulus for a school assessment.',
    `Subject: ${String(request.subject || 'General').slice(0, 120)}`,
    `Topic: ${String(request.topic || request.subject || 'General').slice(0, 160)}`,
    `Board / programme: ${String(request.board || 'Universal').slice(0, 80)}`,
    `Grade band: ${String(request.gradeBand || 'unspecified').slice(0, 40)}`,
    `Stimulus kind: ${kind.label} - ${kind.description}`,
    `Target length: about ${Math.max(40, Math.min(800, Math.round(Number(request.lengthWords) || 180)))} words.`,
    request.questionPrompt
      ? `The questions will ask: ${String(request.questionPrompt).slice(0, 800)}`
      : '',
    `Difficulty: ${String(request.difficulty || 'standard').slice(0, 40)}`,
    'Rules: self-contained, factual or clearly fictional, no answer key, no named real students.',
    'Return strict JSON: {"kind":"...","title":"...","content":"...","source":"optional attribution"}.',
  ]
    .filter(Boolean)
    .join('\n');
}

export interface PaperGenerationRequest {
  subject: string;
  board?: string;
  gradeBand?: string;
  totalMarks?: number;
  durationMinutes?: number;
  questionMix?: string[];
  stimulusKinds?: TextStimulusKind[];
  difficulty?: string;
  instructions?: string;
}

export function buildPaperGenerationPrompt(request: PaperGenerationRequest): string {
  return [
    'Create a complete exam paper.',
    `Subject: ${String(request.subject || 'General').slice(0, 120)}`,
    `Board / programme: ${String(request.board || 'Universal').slice(0, 80)}`,
    `Grade band: ${String(request.gradeBand || 'unspecified').slice(0, 40)}`,
    `Total marks: ${Math.max(1, Math.round(Number(request.totalMarks) || 40))}`,
    `Duration: ${Math.max(1, Math.round(Number(request.durationMinutes) || 60))} minutes`,
    `Question mix: ${(request.questionMix || ['multiple choice', 'structured', 'extended']).join(', ').slice(0, 300)}`,
    `Text stimuli to include: ${(request.stimulusKinds || ['passage', 'data_table', 'case_study']).join(', ')}`,
    `Difficulty: ${String(request.difficulty || 'standard').slice(0, 40)}`,
    request.instructions ? `Teacher instructions: ${String(request.instructions).slice(0, 1000)}` : '',
    'Every stimulus-driven question must print its own passage, table or case study.',
    'Return strict JSON with sections and questions (prompt, marks, type, options, answer_key, stimulus).',
  ]
    .filter(Boolean)
    .join('\n');
}

function summarizePaper(paper: PaperLike, includeAnswerKeys = false): string {
  const questions = allQuestions(paper);
  const lines = [
    `Title: ${String(paper?.title || 'Untitled').slice(0, 160)}`,
    `Subject: ${String(paper?.subject || 'General').slice(0, 120)}`,
    `Questions: ${questions.length}`,
  ];
  questions.slice(0, 40).forEach((question, index) => {
    lines.push(
      `${index + 1}. [${question.id || `q${index + 1}`}] ${String(question.prompt || '').slice(0, 240)}` +
        (includeAnswerKeys && question.answer_key ? ` | key: ${String(question.answer_key).slice(0, 160)}` : '') +
        (question.stimulus ? ` | stimulus: ${String((question.stimulus as TextStimulus).title || '').slice(0, 80)}` : ''),
    );
  });
  if (questions.length > 40) lines.push(`... ${questions.length - 40} more questions omitted`);
  return lines.join('\n');
}

export function buildPaperEditPrompt(paper: PaperLike, instruction: string): string {
  return [
    'You are editing an existing exam paper. Apply ONLY the requested changes.',
    'CURRENT PAPER:',
    summarizePaper(paper, true),
    '',
    `TEACHER INSTRUCTION: ${String(instruction || '').slice(0, 2000)}`,
    '',
    'Return strict JSON: {"edits":[{"op":"add_question|update_question|remove_question|move_question|set_stimulus|update_meta", ...}]}',
    'Never remove questions the instruction did not mention. Keep existing ids stable.',
  ].join('\n');
}

export function buildPaperRefinementPrompt(
  paper: PaperLike,
  signals: { weakSpots?: string[]; studentErrors?: string[]; targetDifficulty?: string },
): string {
  return [
    'Refine this existing exam paper using the evidence below. Keep the teacher in control.',
    'CURRENT PAPER:',
    summarizePaper(paper),
    '',
    `WEAK SPOTS: ${(signals.weakSpots || []).slice(0, 20).join('; ').slice(0, 1500) || 'none specified'}`,
    `STUDENT ERRORS: ${(signals.studentErrors || []).slice(0, 20).join('; ').slice(0, 1500) || 'none specified'}`,
    `TARGET DIFFICULTY: ${String(signals.targetDifficulty || 'unchanged').slice(0, 40)}`,
    '',
    'Return strict JSON edits (add_question, update_question, set_stimulus) that address the evidence without deleting untouched questions.',
  ].join('\n');
}

/* ---------------- Structured AI edits ---------------- */

export type PaperEdit =
  | { op: 'add_question'; sectionIndex?: number; question: StimulusQuestion }
  | { op: 'update_question'; questionId: string; patch: Partial<StimulusQuestion> }
  | { op: 'remove_question'; questionId: string }
  | { op: 'move_question'; questionId: string; toSectionIndex: number }
  | { op: 'set_stimulus'; questionId: string; stimulus: TextStimulus | null }
  | { op: 'update_meta'; title?: string; subject?: string; duration_minutes?: number };

export interface ApplyEditsResult<T> {
  paper: T;
  applied: number;
  skipped: Array<{ edit: PaperEdit; reason: string }>;
}

function clonePaper<T extends PaperLike>(paper: T): T {
  return JSON.parse(JSON.stringify(paper ?? {})) as T;
}

/**
 * Applies AI-proposed edits to a paper without mutating the input. Unknown
 * question ids are skipped with a reason, never thrown.
 */
export function applyPaperEdits<T extends PaperLike>(paper: T, edits: PaperEdit[]): ApplyEditsResult<T> {
  const next = clonePaper(paper);
  next.sections = Array.isArray(next.sections) ? next.sections : [];
  next.sections.forEach((section) => {
    section.questions = Array.isArray(section.questions) ? section.questions : [];
  });
  const skipped: ApplyEditsResult<T>['skipped'] = [];
  let applied = 0;

  const findQuestion = (questionId: string): { sectionIndex: number; index: number } | null => {
    for (let sectionIndex = 0; sectionIndex < next.sections!.length; sectionIndex += 1) {
      const index = (next.sections![sectionIndex].questions || []).findIndex((question) => question.id === questionId);
      if (index >= 0) return { sectionIndex, index };
    }
    return null;
  };

  for (const edit of Array.isArray(edits) ? edits : []) {
    if (!edit || typeof edit !== 'object') {
      skipped.push({ edit, reason: 'Edit is not an object.' });
      continue;
    }
    if (edit.op === 'update_meta') {
      if (edit.title) next.title = String(edit.title).slice(0, 200);
      if (edit.subject) next.subject = String(edit.subject).slice(0, 120);
      if (Number.isFinite(Number(edit.duration_minutes))) next.duration_minutes = Math.max(0, Math.round(Number(edit.duration_minutes)));
      applied += 1;
      continue;
    }
    if (edit.op === 'add_question') {
      const sectionIndex = Math.max(0, Math.min(next.sections!.length - 1, Math.round(Number(edit.sectionIndex) || 0)));
      if (!next.sections!.length) next.sections = [{ title: 'Section A', questions: [] }];
      const question = edit.question && typeof edit.question === 'object' ? edit.question : null;
      if (!question) {
        skipped.push({ edit, reason: 'Missing question payload.' });
        continue;
      }
      const target = next.sections[Math.min(sectionIndex, next.sections.length - 1)];
      target.questions = target.questions || [];
      target.questions.push(question);
      applied += 1;
      continue;
    }

    const questionId = 'questionId' in edit ? String(edit.questionId || '') : '';
    const location = questionId ? findQuestion(questionId) : null;
    if (!location) {
      skipped.push({ edit, reason: `Question ${questionId || '(missing id)'} was not found.` });
      continue;
    }
    const section = next.sections![location.sectionIndex];
    const questions = section.questions!;
    if (edit.op === 'update_question') {
      questions[location.index] = { ...questions[location.index], ...(edit.patch || {}), id: questions[location.index].id };
      applied += 1;
    } else if (edit.op === 'remove_question') {
      questions.splice(location.index, 1);
      applied += 1;
    } else if (edit.op === 'move_question') {
      const [moved] = questions.splice(location.index, 1);
      const targetIndex = Math.max(0, Math.min(next.sections!.length - 1, Math.round(Number(edit.toSectionIndex) || 0)));
      next.sections![targetIndex].questions = next.sections![targetIndex].questions || [];
      next.sections![targetIndex].questions!.push(moved);
      applied += 1;
    } else if (edit.op === 'set_stimulus') {
      questions[location.index] = attachStimulusToQuestion(questions[location.index], edit.stimulus);
      applied += 1;
    } else {
      skipped.push({ edit, reason: 'Unknown edit operation.' });
    }
  }
  return { paper: next, applied, skipped };
}
