/**
 * Deterministic stimulus stitching.
 *
 * Exam papers often print one stimulus block and then ask several questions that
 * refer back to it. AI drafts sometimes drop the block from the individual
 * question objects. Instead of re-rolling the whole paper, inherit the nearest
 * preceding stimulus within the same section, and report what is still missing.
 */

const STIMULUS_DEPENDENT_RE =
  /\b(as shown|shown below|the (figure|graph|chart|table|diagram|image|photograph|map|circuit|source|extract|case study)|figure\s*\d|table\s*\d|source\s+[a-d]\b|extract\s+[a-d]\b|according to|refer to|using the (data|table|graph|source))\b/i;

const NON_GRADABLE = /^(section|heading|content|instructions?|divider|page[-_]?break)$/i;
const MIN_STIMULUS_CHARS = 20;

export interface StimulusQuestionLike {
  question_type?: string;
  prompt?: string;
  source?: string;
  stimulus_text?: string;
  image_data_url?: string;
  youtube_url?: string;
  needs_diagram?: boolean;
  [key: string]: any;
}

export interface StimulusStitchResult<T extends StimulusQuestionLike> {
  questions: T[];
  stitchedIndexes: number[];
  unresolvedIndexes: number[];
}

export function isStimulusDependentPrompt(prompt: unknown): boolean {
  return STIMULUS_DEPENDENT_RE.test(String(prompt || ''));
}

function ownStimulus(question: StimulusQuestionLike): string {
  return String(question?.source || question?.stimulus_text || '').trim();
}

function hasOwnMedia(question: StimulusQuestionLike): boolean {
  return Boolean(
    String(question?.image_data_url || '').trim() ||
      String(question?.youtube_url || '').trim() ||
      question?.needs_diagram === true,
  );
}

export interface StimulusBlockLike {
  id: string;
  kind?: string;
  title?: string;
  content: string;
}

/**
 * Resolve `stimulus_id` references against inspected stimulus blocks before
 * stitching. Unknown ids are reported, never silently ignored.
 */
export function bindStimulusIds<T extends StimulusQuestionLike & { stimulus_id?: string }>(
  questions: T[],
  blocks: StimulusBlockLike[],
): { questions: T[]; boundIndexes: number[]; unknownIds: string[] } {
  const map = new Map((blocks || []).map((block) => [String(block.id), block]));
  const boundIndexes: number[] = [];
  const unknownIds: string[] = [];
  const next = (Array.isArray(questions) ? questions : []).map((original, index) => {
    if (!original || typeof original !== 'object') return original;
    const question: T = { ...original };
    const id = String(question.stimulus_id || '').trim();
    if (!id) return question;
    const block = map.get(id);
    if (!block) {
      unknownIds.push(id);
      return question;
    }
    if (!ownStimulus(question)) {
      const label = `[${String(block.kind || 'stimulus').toUpperCase()}: ${block.title || id}]`;
      question.stimulus_text = `${label}\n${block.content}`;
      question.source = question.stimulus_text;
    }
    boundIndexes.push(index);
    return question;
  });
  return { questions: next, boundIndexes, unknownIds };
}

export function stitchStimulusContext<T extends StimulusQuestionLike>(questions: T[]): StimulusStitchResult<T> {
  const list = Array.isArray(questions) ? questions : [];
  const stitchedIndexes: number[] = [];
  const unresolvedIndexes: number[] = [];
  let currentStimulus = '';

  const next = list.map((original, index) => {
    if (!original || typeof original !== 'object') return original;
    const question: T = { ...original };
    const type = String(question.question_type || question.type || '').toLowerCase();

    if (type === 'section') {
      currentStimulus = '';
      return question;
    }
    if (NON_GRADABLE.test(type)) {
      const contentStimulus = ownStimulus(question);
      if (contentStimulus.length >= MIN_STIMULUS_CHARS) currentStimulus = contentStimulus;
      return question;
    }

    const own = ownStimulus(question);
    if (own.length >= MIN_STIMULUS_CHARS) {
      currentStimulus = own;
      if (!String(question.stimulus_text || '').trim()) question.stimulus_text = own;
      if (!String(question.source || '').trim()) question.source = own;
      return question;
    }

    if (isStimulusDependentPrompt(question.prompt)) {
      if (hasOwnMedia(question)) return question;
      if (currentStimulus) {
        question.stimulus_text = String(question.stimulus_text || '').trim() || currentStimulus;
        question.source = String(question.source || '').trim() || currentStimulus;
        (question as any).stimulus_inherited = true;
        stitchedIndexes.push(index);
      } else {
        unresolvedIndexes.push(index);
      }
    }
    return question;
  });

  return { questions: next, stitchedIndexes, unresolvedIndexes };
}
