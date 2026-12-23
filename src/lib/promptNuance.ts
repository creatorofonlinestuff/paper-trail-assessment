/**
 * Reusable prompt-nuance directives shared by every AI authoring surface.
 *
 * These are deliberately concrete: they tell the model HOW to be integrated and
 * nuanced (evidence chains, command-term gradients, stimulus coherence, media
 * that carries answerable information) instead of vaguely asking it to "be good".
 */

export interface YouTubePromptCandidate {
  title: string;
  channelTitle?: string;
  watchUrl: string;
}

/**
 * Core authoring nuance for full exam papers: one coherent paper, not a pile of
 * disconnected questions. Every item should feel like it belongs to the same
 * intellectual arc while remaining independently answerable.
 */
export const EXAM_NUANCE_INTEGRATION_DIRECTIVE =
  'NUANCE & INTEGRATION DIRECTIVE (applies to the whole paper):\n' +
  '- Build ONE coherent assessment narrative: a shared scenario, dataset, or source thread may run across a section, but every question MUST remain independently answerable from the material actually printed for it (never rely on an earlier answer).\n' +
  '- Calibrate a deliberate command-term gradient across items (e.g. identify → describe → explain → analyse → evaluate → justify), and make the mark allocation honestly match the cognitive demand of each command term.\n' +
  '- Integrate skills instead of siloing them: where authentic, ask students to read data AND reason quantitatively AND communicate a judgement in the same item; interleave text, table, graph and diagram stimuli rather than repeating one format.\n' +
  '- Write stems with precise, exam-authentic wording: define every non-standard term, give units, state assumptions, and remove accidental ambiguity. Do not leak the answer in the stem or in the options.\n' +
  '- Keep the answer_key in exact symmetry with the prompt: every awarded mark point must be traceable to an explicit requirement in the question, and every requirement must be markable. Include accepted alternatives, common wrong answers, and where partial credit is earned.\n' +
  '- Distractors and misconceptions must be diagnostic (each maps to a specific, realistic error), never filler like "none of the above" or absurd options.\n' +
  '- Vary context and difficulty purposefully: at least one accessible anchor item, core application items, and one rich transfer/evaluation item. Avoid near-duplicate questions that test the same micro-skill twice.\n' +
  '- Keep everything accessible: plain, active sentences, no unnecessary jargon stacking, and captions/alt text for every visual.';

/**
 * Nuance for reference figures and video stimuli. Media must be load-bearing:
 * a student should need it to answer, and it must not contradict the text.
 */
export const MEDIA_INTEGRATION_NUANCE_DIRECTIVE =
  'MEDIA INTEGRATION NUANCE:\n' +
  '- Only request a figure or video when it genuinely carries information the question tests. Decorative media is a defect. When media is used, the question must explicitly require the student to interpret a labelled value, trend, structure, or process shown in it.\n' +
  '- For figures: write a self-contained `image_prompt` that a diagram generator can render legibly (what is drawn, all labels, axes with units and scale, values, orientation, what is NOT shown). Write `media_caption` as student-facing alt text. The text must never depend on an unstated feature of the figure.\n' +
  '- For video: emit a precise `youtube_search_query` of the form "{subject} {exact concept} {level/board} explained/tutorial" (no quotes, no URL, no channel name). Only fill `youtube_url` when a verified link is supplied to you. Set `youtube_start`/`youtube_end` only when you know the exact segment, and write `media_caption` telling the student exactly what to watch or listen for.\n' +
  '- One strong media reference beats many weak ones. Do not attach the same clip to several questions unless each uses a different aspect of it, and never let media replace the written stimulus it is meant to support.\n' +
  '- Paragraph discipline: each stimulus/source block is a tight, purposeful paragraph (or labelled data block) that a student can parse once and reuse across its linked questions.';

/**
 * Grading nuance: reward evidence, not vibes, and explain the gap.
 */
export const GRADING_NUANCE_DIRECTIVE =
  'GRADING NUANCE:\n' +
  '- Tie every mark to a quoted or paraphrased piece of the student response, or to the explicit absence of a required step.\n' +
  '- Separate conceptual error from execution error (units, sig figs, algebra slip, command-term mismatch) so the student knows which lever to fix.\n' +
  '- Never average away a hard failure and never inflate for effort; keep feedback specific, humane, and forward-looking.\n' +
  '- When the answer is ambiguous, grade the most defensible reading and say so rather than silently assuming.';

/**
 * Conversational nuance for the chat/coach surfaces.
 */
export const CHAT_NUANCE_DIRECTIVE =
  'RESPONSE NUANCE:\n' +
  '- Weave relevant context together (the student question, prior turns, curriculum, and any supplied sources) into one integrated answer instead of a checklist of disconnected facts.\n' +
  '- State the key idea first, then the reasoning, then a concrete example or next step. Distinguish what is certain from what is a judgement call.\n' +
  '- Match register and depth to the learner, use precise technical vocabulary with a plain gloss, and never invent citations, data, or links.';

/**
 * Formats verified YouTube candidates into a compact prompt block so the model
 * can design questions around real, embeddable clips instead of guessing.
 */
export function buildYouTubeStimulusContext(videos: YouTubePromptCandidate[]): string {
  const clean = (Array.isArray(videos) ? videos : [])
    .filter((v) => v && v.watchUrl && v.title)
    .slice(0, 6)
    .map((v) => ({
      title: String(v.title).slice(0, 160),
      channel: String(v.channelTitle || 'YouTube').slice(0, 80),
      url: String(v.watchUrl).slice(0, 200),
    }));
  if (!clean.length) return '';
  return (
    'VERIFIED YOUTUBE CLIPS AVAILABLE FOR THIS TOPIC (real, embeddable; use one only if it genuinely supports a question, and reference it by title in `media_caption`):\n' +
    JSON.stringify(clean) +
    '\nPrefer these verified clips over inventing a URL. If none fits, emit a precise `youtube_search_query` instead.'
  );
}

/**
 * Directive appended to image-generation prompts to keep generated figures
 * legible and assessment-safe.
 */
export const REFERENCE_FIGURE_AUTHORING_DIRECTIVE =
  'Create a clean, legible educational figure suitable for an exam paper. Requirements: ' +
  'flat vector-like illustration, high contrast, generous white space, every element labelled with correct spelling, ' +
  'axes (when present) labelled with quantities and units, no watermark, no logos, no decorative clutter, ' +
  'no hands or people unless explicitly requested, and no embedded paragraphs of text. ' +
  'The figure must accurately depict the stated science/maths structure and be reproducible from the description.';

/**
 * Rubric contract for generated papers: every mark must be independently
 * awardable and justified, and the point maxima must reconcile to the question.
 */
export const MARKS_JUSTIFIED_RUBRIC_DIRECTIVE =
  'RUBRIC CONTRACT (mark by mark, non-negotiable):\n' +
  '- Emit one row per independently awardable mark with: id, code (M method / A accuracy / R reasoning / B band / C criterion / ECF), criterion, maxMarks, howToEarn and justification.\n' +
  '- howToEarn states the exact observable evidence (a substitution, a named structure, a quoted idea) - never "good answer".\n' +
  '- justification explains why the mark exists: tie it to the command term, the tariff and the skill it isolates. A mark without a justification is invalid.\n' +
  '- No bundled points: if a question is worth 6, the rows total exactly 6, and each row is defensible alone.\n' +
  '- Distribute marks across the demand of the question (recall, application, analysis, evaluation) instead of stacking them on one point.\n' +
  '- Award ECF only by naming the earlier point it carries forward; never double-penalise the same slip.\n' +
  '- The rubric total must equal the question marks exactly. If it does not, fix the rubric before returning it.';
