/**
 * Language & Literature paper generator.
 *
 * Publication-grade unseen stimuli, line-anchored analytical questions and
 * multi-strand level-descriptor marking guides. The offline path uses curated
 * original passages; the AI prompt builders enforce the same craft rules and
 * `normalizeLangLitPaper` rejects generic filler before it reaches students.
 */

import { escapeSvgText } from '../sceneStimulus.ts';
import { sampleTextFor, type SampledText } from './sampleTexts.ts';
import type {
  LangLitDifficulty,
  LangLitFocus,
  LangLitMarkingGuide,
  LangLitMarkingStrand,
  LangLitPaper,
  LangLitQuestion,
  LangLitRequest,
  LangLitStrand,
  LangLitStimulus,
  LangLitText,
  LangLitTextType,
  LineRange,
  NumberedLine,
} from './types.ts';

export const LANG_LIT_STRANDS: Array<{ strand: LangLitStrand; label: string }> = [
  { strand: 'understanding_interpretation', label: 'Understanding & Interpretation' },
  { strand: 'analysis_evaluation', label: 'Analysis & Evaluation of Authorial Choices' },
  { strand: 'focus_organization', label: 'Focus & Organization' },
  { strand: 'language_register', label: 'Language & Register' },
];

export const BANNED_TROPE_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: 'bustling city', re: /\bin a bustling (city|town|world)\b/i },
  { name: 'technology ruled', re: /\bwhere technology (ruled|reigned)\b/i },
  { name: 'fast-paced world', re: /\bin today'?s fast[- ]paced world\b/i },
  { name: 'delve', re: /\bdelv(e|ing|ed)\b/i },
  { name: 'tapestry', re: /\btapestry\b/i },
  { name: 'important to note', re: /\bit is important to note\b/i },
  { name: 'ever-evolving', re: /\bever[- ]evolving\b/i },
  { name: 'journey of', re: /\bjourney of (self[- ]discovery|growth)\b/i },
  { name: 'moralizing ending', re: /\band (that|this) is why we (must|should) always\b/i },
  { name: 'in conclusion', re: /\bin conclusion,? (the author|it) (uses|shows)\b/i },
];

export function detectBannedTropes(text: string): string[] {
  return BANNED_TROPE_PATTERNS.filter((pattern) => pattern.re.test(String(text || ''))).map((pattern) => pattern.name);
}

export function lineNumberPassage(lines: string[], every = 5): NumberedLine[] {
  const step = Math.max(1, Math.round(every));
  return (lines || []).map((text, index) => ({
    number: index + 1,
    text,
    showNumber: index === 0 || (index + 1) % step === 0,
  }));
}

export function countWords(lines: string[]): number {
  return (lines || [])
    .join(' ')
    .split(/\s+/)
    .filter(Boolean).length;
}

export function citeLines(range: LineRange | null | undefined): string {
  if (!range) return 'the whole text';
  return range.start === range.end ? `Line ${range.start}` : `Lines ${range.start}–${range.end}`;
}

export function extractLineRange(lines: string[], range: LineRange): string {
  if (!lines?.length) return '';
  const start = Math.max(1, Math.min(lines.length, Math.round(range.start)));
  const end = Math.max(start, Math.min(lines.length, Math.round(range.end)));
  return lines.slice(start - 1, end).join('\n');
}

function buildStimulus(text: SampledText): LangLitStimulus {
  const numberedLines = lineNumberPassage(text.lines);
  return {
    ...text,
    numberedLines,
    wordCount: countWords(text.lines),
    visualSvg:
      text.textType === 'visual_campaign'
        ? renderVisualCampaignSvg({
            headline: 'EVERY MINUTE COUNTS',
            subhead: 'Protect the walk to school',
            statistic: '1 in 3 students walks 20+ minutes',
            callToAction: 'Sign the crossing petition',
          })
        : undefined,
    pairedWith: text.pairedWith
      ? { ...text.pairedWith, numberedLines: lineNumberPassage(text.pairedWith.lines) }
      : undefined,
  };
}

/* ---------------- Visual / multimodal stimuli ---------------- */

export interface VisualCampaignSpec {
  headline: string;
  subhead?: string;
  statistic?: string;
  callToAction?: string;
  tone?: 'urgent' | 'calm' | 'civic';
  width?: number;
  height?: number;
}

const TONES: Record<string, { bg: string; ink: string; accent: string }> = {
  urgent: { bg: '#12100E', ink: '#FAF8F5', accent: '#C4553B' },
  calm: { bg: '#FAF8F5', ink: '#12100E', accent: '#1F6F4F' },
  civic: { bg: '#FAF8F5', ink: '#12100E', accent: '#6B1D2F' },
};

/** Crisp, self-contained poster SVG (typographic hierarchy + simple iconography). */
export function renderVisualCampaignSvg(spec: VisualCampaignSpec): string {
  const width = Math.max(280, Math.min(900, Math.round(Number(spec.width) || 520)));
  const height = Math.max(320, Math.min(1100, Math.round(Number(spec.height) || 620)));
  const tone = TONES[spec.tone || 'civic'] || TONES.civic;
  const headline = String(spec.headline || 'Untitled campaign').slice(0, 80);
  const subhead = String(spec.subhead || '').slice(0, 120);
  const statistic = String(spec.statistic || '').slice(0, 90);
  const cta = String(spec.callToAction || '').slice(0, 90);
  const roadY = height - 150;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">`,
    `<title>${escapeSvgText(headline)}</title>`,
    `<desc>${escapeSvgText('Advocacy campaign poster: ' + headline)}</desc>`,
    `<rect width="100%" height="100%" fill="${tone.bg}"/>`,
    `<rect x="24" y="24" width="${width - 48}" height="${height - 48}" fill="none" stroke="${tone.accent}" stroke-width="2"/>`,
    `<text x="48" y="96" font-family="Georgia, serif" font-size="${Math.round(width / 14)}" font-weight="700" fill="${tone.ink}">${escapeSvgText(headline)}</text>`,
    subhead
      ? `<text x="48" y="132" font-family="Segoe UI, Arial, sans-serif" font-size="16" fill="${tone.accent}">${escapeSvgText(subhead)}</text>`
      : '',
    statistic
      ? `<text x="48" y="${roadY - 130}" font-family="Segoe UI, Arial, sans-serif" font-size="22" font-weight="700" fill="${tone.ink}">${escapeSvgText(statistic)}</text>`
      : '',
    `<rect x="48" y="${roadY}" width="${width - 96}" height="56" fill="${tone.ink}" opacity="0.08"/>`,
    Array.from({ length: 9 }, (_, index) => {
      const x = 60 + index * ((width - 120) / 9);
      return `<rect x="${Math.round(x)}" y="${roadY + 24}" width="${Math.round((width - 120) / 18)}" height="8" fill="${tone.accent}" opacity="0.7"/>`;
    }).join(''),
    `<circle cx="${Math.round(width / 2)}" cy="${roadY - 36}" r="16" fill="none" stroke="${tone.accent}" stroke-width="3"/>`,
    `<path d="M ${Math.round(width / 2)} ${roadY - 20} l -6 22 h 12 z" fill="${tone.accent}"/>`,
    `<path d="M ${Math.round(width / 2 - 22)} ${roadY - 36} a 22 22 0 0 1 44 0" fill="none" stroke="${tone.accent}" stroke-width="2" stroke-dasharray="4 4"/>`,
    cta
      ? `<rect x="48" y="${height - 96}" width="${width - 96}" height="44" rx="22" fill="${tone.accent}"/><text x="${width / 2}" y="${height - 67}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="16" font-weight="700" fill="#FFFFFF">${escapeSvgText(cta)}</text>`
      : '',
    '</svg>',
  ].join('');
}

/* ---------------- Questions ---------------- */

const TECHNIQUES: Record<LangLitTextType, string[]> = {
  prose_fiction: ['narrative perspective', 'syntax and rhythm', 'motif and repetition', 'tonal ambiguity', 'dialogue and stage business'],
  poetry: ['meter and rhythm', 'enjambment and caesura', 'conceit and imagery', 'volta and structure', 'diction and register'],
  op_ed_speech: ['anaphora and parallelism', 'ethos, pathos and logos', 'antithesis', 'sentence rhythm', 'address and audience'],
  satire: ['irony and understatement', 'register collision', 'euphemism', 'parody of form', 'target and tone'],
  visual_campaign: ['layout and hierarchy', 'typography and colour', 'image-text interplay', 'call to action', 'audience positioning'],
  paired_texts: ['comparative register', 'shared metaphor', 'purpose and genre', 'tone shift', 'evidence selection'],
};

const TEXT_TYPE_LABEL: Record<LangLitTextType, string> = {
  prose_fiction: 'Prose fiction',
  poetry: 'Poetry',
  op_ed_speech: 'Speech / op-ed',
  satire: 'Satire',
  visual_campaign: 'Visual campaign',
  paired_texts: 'Paired texts',
};

export function textTypeLabel(textType: LangLitTextType): string {
  return TEXT_TYPE_LABEL[textType] || 'Text';
}

function rangesFor(lineCount: number): LineRange[] {
  const quarter = Math.max(2, Math.ceil(lineCount / 4));
  const ranges: LineRange[] = [];
  for (let start = 1; start <= lineCount; start += quarter) {
    ranges.push({ start, end: Math.min(lineCount, start + quarter - 1) });
  }
  return ranges.slice(0, 4);
}

const QUESTION_TEMPLATES: Record<LangLitFocus, Array<{ kind: LangLitQuestion['kind']; strand: LangLitStrand; marks: number; build: (info: { range: LineRange; technique: string; rangeText: string }) => string }>> = {
  close_reading: [
    {
      kind: 'guiding',
      strand: 'understanding_interpretation',
      marks: 4,
      build: ({ range, technique }) =>
        `How does the writer's handling of ${technique} in ${citeLines(range)} shape what the reader is allowed to trust or doubt?`,
    },
    {
      kind: 'guiding',
      strand: 'analysis_evaluation',
      marks: 6,
      build: ({ range, technique }) =>
        `Trace how ${technique} develops across ${citeLines(range)}. What does the shift suggest about the text's central tension?`,
    },
    {
      kind: 'annotation',
      strand: 'analysis_evaluation',
      marks: 5,
      build: ({ range, technique }) =>
        `Annotate two moments in ${citeLines(range)} where ${technique} carries meaning. For each, name the technique precisely and explain the effect on the reader.`,
    },
    {
      kind: 'short_response',
      strand: 'language_register',
      marks: 3,
      build: ({ range }) =>
        `Choose one lexical choice from ${citeLines(range)} and explain how its register contributes to the tone of the passage.`,
    },
    {
      kind: 'guiding',
      strand: 'focus_organization',
      marks: 6,
      build: ({ range }) =>
        `How does the structure of the text (including the movement between ${citeLines(range)}) organize the reader's experience? Avoid retelling the plot.`,
    },
  ],
  comparative: [
    {
      kind: 'guiding',
      strand: 'understanding_interpretation',
      marks: 4,
      build: ({ range }) =>
        `What attitude toward the same subject does Text A construct in ${citeLines(range)}? Cite two words or phrases as evidence.`,
    },
    {
      kind: 'guiding',
      strand: 'understanding_interpretation',
      marks: 4,
      build: ({ range }) =>
        `What attitude toward the same subject does Text B construct in ${citeLines(range)}? Cite two words or phrases as evidence.`,
    },
    {
      kind: 'comparative',
      strand: 'analysis_evaluation',
      marks: 8,
      build: ({ range, technique }) =>
        `Compare how Text A and Text B use ${technique} (Text A: ${citeLines(range)}; Text B: ${citeLines(range)}). What does each achieve that the other cannot?`,
    },
    {
      kind: 'comparative',
      strand: 'analysis_evaluation',
      marks: 8,
      build: () =>
        `Both texts share a metaphor. How do genre and context change its work in each text? Anchor your answer in exact lines from both.`,
    },
    {
      kind: 'short_response',
      strand: 'language_register',
      marks: 4,
      build: () =>
        `Select one line from each text that best captures the difference in register. Justify your choice in two sentences.`,
    },
  ],
  rhetorical_analysis: [
    {
      kind: 'guiding',
      strand: 'understanding_interpretation',
      marks: 4,
      build: ({ range, technique }) =>
        `Who is being addressed in ${citeLines(range)}, and how does ${technique} position that audience?`,
    },
    {
      kind: 'guiding',
      strand: 'analysis_evaluation',
      marks: 6,
      build: ({ range }) =>
        `Identify a shift between ethos, pathos and logos in ${citeLines(range)}. How does the shift change the speaker's persuasive strategy?`,
    },
    {
      kind: 'guiding',
      strand: 'analysis_evaluation',
      marks: 5,
      build: ({ range, technique }) =>
        `How does ${technique} in ${citeLines(range)} work to make a contested claim feel inevitable?`,
    },
    {
      kind: 'annotation',
      strand: 'analysis_evaluation',
      marks: 5,
      build: ({ range }) =>
        `Mark three rhetorical devices in ${citeLines(range)}. For each, note the device, its immediate effect, and one way it could be resisted.`,
    },
    {
      kind: 'short_response',
      strand: 'focus_organization',
      marks: 4,
      build: ({ range }) =>
        `Evaluate how the final line of ${citeLines(range)} functions as a closing move. Does it resolve or intensify the argument?`,
    },
  ],
};

export function buildQuestions(
  request: LangLitRequest,
  stimulus: LangLitStimulus,
): LangLitQuestion[] {
  const focus = request.focus;
  const templates = QUESTION_TEMPLATES[focus] || QUESTION_TEMPLATES.close_reading;
  const techniques = TECHNIQUES[request.textType] || TECHNIQUES.prose_fiction;
  const lineCount = Math.max(1, stimulus.lines.length);
  const ranges = rangesFor(lineCount);
  const count = Math.max(3, Math.min(6, Math.round(Number(request.questionCount) || templates.length)));

  return templates.slice(0, count).map((template, index) => {
    const range = ranges[index % ranges.length];
    const technique = techniques[index % techniques.length];
    return {
      id: `llq_${index + 1}`,
      kind: template.kind,
      prompt: template.build({ range, technique, rangeText: extractLineRange(stimulus.lines, range) }),
      lineRange: range,
      strand: template.strand,
      marks: template.marks,
      techniqueFocus: technique,
    };
  });
}

/* ---------------- Marking guide ---------------- */

const LEVEL_DESCRIPTORS: Record<LangLitStrand, Record<string, string>> = {
  understanding_interpretation: {
    '7-8': 'Perceptive understanding; interpretation is sustained, defensible and attentive to ambiguity.',
    '5-6': 'Good understanding; interpretation is mostly clear and supported by relevant evidence.',
    '3-4': 'Adequate understanding; interpretation is literal in places but recognizable.',
    '1-2': 'Limited understanding; mostly summary with little interpretation.',
  },
  analysis_evaluation: {
    '7-8': 'Cogent analysis of authorial choices, with precise technique-to-effect reasoning and evaluation.',
    '5-6': 'Sound analysis of some choices; effects are usually explained and occasionally evaluated.',
    '3-4': 'Some analysis; technique is named but effects are generic or unsupported.',
    '1-2': 'Little analysis; asserts effect without evidence from the text.',
  },
  focus_organization: {
    '7-8': 'Purposeful focus; argument is organized around a thesis and progresses logically.',
    '5-6': 'Mostly focused; organization is clear though some paragraphs drift.',
    '3-4': 'Some focus; ideas repeat or are ordered by the text rather than by argument.',
    '1-2': 'Little focus; disconnected observations.',
  },
  language_register: {
    '7-8': 'Precise, economical register with controlled embedded quotation and apt terminology.',
    '5-6': 'Generally clear register; some quotations integrated, terminology mostly accurate.',
    '3-4': 'Adequate register; quotation is dropped in or terminology is imprecise.',
    '1-2': 'Imprecise or informal register that interferes with meaning.',
  },
};

export function buildMarkingGuide(stimulus: LangLitStimulus, questions: LangLitQuestion[]): LangLitMarkingGuide {
  const strands: LangLitMarkingStrand[] = LANG_LIT_STRANDS.map(({ strand, label }) => ({
    strand,
    label,
    maxLevel: 8,
    levels: Object.entries(LEVEL_DESCRIPTORS[strand]).map(([level, descriptor]) => ({ level, descriptor })),
  }));

  const firstRange = questions[0]?.lineRange || { start: 1, end: Math.min(6, stimulus.lines.length) };
  const secondRange = questions[1]?.lineRange || { start: 7, end: Math.min(12, stimulus.lines.length) };
  const quote = (range: LineRange) => {
    const text = extractLineRange(stimulus.lines, range).split('\n')[0] || '';
    return text.split(/\s+/).slice(0, 8).join(' ');
  };

  const questionSchemes = (questions || []).map((question) => {
    const top = question.marks;
    const mid = Math.max(1, Math.ceil(top * 0.6));
    const low = Math.max(1, Math.ceil(top * 0.3));
    return {
      questionId: question.id,
      lineRange: question.lineRange,
      marks: question.marks,
      bands: [
        {
          band: 'Top',
          marks: `${top}–${Math.max(mid + 1, top)}`,
          descriptor: `Precise, line-specific analysis of ${question.techniqueFocus}; explains the effect on the reader and links it to a thematic tension.`,
        },
        {
          band: 'Middle',
          marks: `${low}–${mid}`,
          descriptor: `Identifies ${question.techniqueFocus} with some evidence; effect is partly explained but stays close to summary.`,
        },
        {
          band: 'Low',
          marks: `0–${Math.max(0, low - 1)}`,
          descriptor: 'Retells content or names a technique without supporting evidence from the cited lines.',
        },
      ],
      indicativeContent: [
        `Names ${question.techniqueFocus} with a precise example from ${citeLines(question.lineRange)}.`,
        'Explains the reader effect (not just what happens) using a verb such as suggests, positions, unsettles or reveals.',
        'Connects the choice to a wider tension or idea in the text.',
        question.lineRange ? `Uses at least one embedded quotation from ${citeLines(question.lineRange)}.` : 'Refers to specific moments in the text.',
      ],
      commonErrors: [
        'Retelling the passage instead of analyzing it.',
        'Naming a technique without explaining its effect.',
        'Citing lines that are outside the stated range.',
        'Ignoring the second half of the question.',
      ],
    };
  });

  return {
    strands,
    totalMarks: questions.reduce((sum, question) => sum + question.marks, 0),
    questionSchemes,
    exemplarThesis:
      `Although "${stimulus.title}" appears to ${stimulus.textType === 'poetry' ? 'record a single moment' : 'describe an ordinary scene'}, ` +
      `its ${questions[0]?.techniqueFocus || 'handling of language'} reveals a deeper tension between what is said and what is withheld - ` +
      `suggesting that ${stimulus.textType === 'paired_texts' ? 'both texts are negotiating the same promise in different registers' : 'the text is less stable, and more critical, than it first seems'}.`,
    exemplarEvidence: [
      `${citeLines(firstRange)}: "${quote(firstRange)}…" - establishes the surface claim.`,
      `${citeLines(secondRange)}: "${quote(secondRange)}…" - complicates it through the technique under study.`,
      `Closing lines: return to the opening diction and show what has shifted in meaning.`,
      `Counterpoint: name one line that resists your thesis and explain why it does not overturn it.`,
    ],
  };
}

/* ---------------- Assembly & validation ---------------- */

export function buildLangLitPaper(request: LangLitRequest, options: { nowMs?: number } = {}): LangLitPaper {
  const textType = request.textType || 'prose_fiction';
  const focus: LangLitFocus =
    textType === 'paired_texts' ? 'comparative' : request.focus || 'close_reading';
  const sampled = sampleTextFor(textType);
  const stimulus = buildStimulus(sampled);
  const questions = buildQuestions({ ...request, textType, focus }, stimulus);
  const markingGuide = buildMarkingGuide(stimulus, questions);
  return {
    id: `langlit_${textType}_${(options.nowMs ?? Date.now()).toString(36)}`,
    title: `${textTypeLabel(textType)} · unseen paper (${focus.replace(/_/g, ' ')})`,
    textType,
    focus,
    difficulty: request.difficulty || 'challenging',
    stimulus,
    questions,
    markingGuide,
    generatedAtMs: options.nowMs ?? Date.now(),
  };
}

export function validateLangLitPaper(paper: LangLitPaper): string[] {
  const issues: string[] = [];
  const stimulus = paper?.stimulus;
  if (!stimulus) return ['The paper has no stimulus.'];
  for (const field of ['title', 'author', 'context'] as const) {
    if (!String(stimulus[field] || '').trim()) issues.push(`Stimulus is missing its ${field}.`);
  }
  if (!stimulus.lines?.length) issues.push('Stimulus has no lines.');
  if ((stimulus.numberedLines || []).length !== (stimulus.lines || []).length) {
    issues.push('Line numbering does not match the passage length.');
  }
  if (!stimulus.numberedLines?.some((line) => line.showNumber && line.number > 1)) {
    issues.push('Passage has no margin line numbers.');
  }
  if (detectBannedTropes(stimulus.lines.join(' ')).length) {
    issues.push(`Stimulus uses banned generic tropes: ${detectBannedTropes(stimulus.lines.join(' ')).join(', ')}.`);
  }

  if (!paper.questions?.length) issues.push('The paper has no questions.');
  for (const question of paper.questions || []) {
    if (String(question.prompt || '').length < 40) issues.push(`Question ${question.id} is too shallow.`);
    if (!question.lineRange) issues.push(`Question ${question.id} is not anchored to a line range.`);
    else if (question.lineRange.start < 1 || question.lineRange.end > (stimulus.lines?.length || 0)) {
      issues.push(`Question ${question.id} cites lines outside the passage.`);
    }
    if (detectBannedTropes(question.prompt).length) issues.push(`Question ${question.id} uses a banned generic phrase.`);
  }

  const guide = paper.markingGuide;
  if (!guide || guide.strands.length < 4) issues.push('The marking guide needs four criterion strands.');
  for (const strand of guide?.strands || []) {
    if (strand.levels.length < 4) issues.push(`Strand ${strand.strand} needs level descriptors.`);
  }
  if (!String(guide?.exemplarThesis || '').trim()) issues.push('The marking guide needs an exemplar thesis.');
  if ((guide?.exemplarEvidence || []).length < 3) issues.push('The marking guide needs exemplar evidence bullets.');
  if ((guide?.questionSchemes || []).length !== (paper.questions || []).length) {
    issues.push('Every question needs its own detailed mark scheme.');
  }
  for (const scheme of guide?.questionSchemes || []) {
    if (scheme.bands.length < 3) issues.push(`Question ${scheme.questionId} needs at least three mark bands.`);
    if (scheme.indicativeContent.length < 2) issues.push(`Question ${scheme.questionId} needs indicative content.`);
    if (!scheme.commonErrors.length) issues.push(`Question ${scheme.questionId} needs common errors.`);
  }
  if (guide && guide.totalMarks !== (paper.questions || []).reduce((sum, q) => sum + q.marks, 0)) {
    issues.push('Marking guide total does not match the question marks.');
  }
  return issues;
}

/** Validates and repairs model output; returns null if it is unsalvageable. */
export function normalizeLangLitPaper(raw: unknown): { paper: LangLitPaper | null; issues: string[] } {
  if (!raw || typeof raw !== 'object') return { paper: null, issues: ['AI output is not an object.'] };
  const source = raw as Partial<LangLitPaper>;
  if (!source.stimulus || !Array.isArray(source.stimulus.lines)) {
    return { paper: null, issues: ['AI output is missing a stimulus passage.'] };
  }
  const stimulus: LangLitStimulus = {
    id: String(source.stimulus.id || 'ai-stimulus'),
    textType: source.textType || source.stimulus.textType || 'prose_fiction',
    title: String(source.stimulus.title || ''),
    author: String(source.stimulus.author || ''),
    context: String(source.stimulus.context || ''),
    lines: source.stimulus.lines.map((line) => String(line)),
    numberedLines: lineNumberPassage(source.stimulus.lines.map((line) => String(line))),
    wordCount: countWords(source.stimulus.lines.map((line) => String(line))),
    visualSvg: source.stimulus.visualSvg,
    pairedWith: source.stimulus.pairedWith
      ? {
          ...source.stimulus.pairedWith,
          numberedLines: lineNumberPassage(source.stimulus.pairedWith.lines || []),
        }
      : undefined,
  };
  const questions = (Array.isArray(source.questions) ? source.questions : []).map((question, index) => ({
    id: String(question.id || `llq_${index + 1}`),
    kind: question.kind || 'guiding',
    prompt: String(question.prompt || '').slice(0, 1200),
    lineRange: question.lineRange || null,
    strand: question.strand || 'analysis_evaluation',
    marks: Math.max(1, Math.min(20, Math.round(Number(question.marks) || 4))),
    techniqueFocus: String(question.techniqueFocus || 'authorial choice').slice(0, 120),
  })) as LangLitQuestion[];
  const paper: LangLitPaper = {
    id: String(source.id || 'ai-langlit'),
    title: String(source.title || 'Unseen paper'),
    textType: stimulus.textType,
    focus: source.focus || 'close_reading',
    difficulty: source.difficulty || 'challenging',
    stimulus,
    questions,
    markingGuide: source.markingGuide || buildMarkingGuide(stimulus, questions),
    generatedAtMs: Number(source.generatedAtMs) || Date.now(),
  };
  const issues = validateLangLitPaper(paper);
  return { paper: issues.filter((issue) => issue.includes('missing its')).length ? null : paper, issues };
}

/* ---------------- AI prompt builders ---------------- */

export function buildLangLitStimulusPrompt(request: LangLitRequest): string {
  const craft: Record<LangLitTextType, string> = {
    prose_fiction:
      'Write a subtext-heavy prose fiction excerpt (120-220 words). Vary narrative perspective; make the narrator potentially unreliable through what they notice, omit or misread. Use a recurring motif and deliberate syntactic rhythm. No moralizing ending.',
    poetry:
      'Write a 12-16 line poem with a discernible meter (not necessarily strict), purposeful enjambment, at least one caesura and a volta. Use one controlling conceit and concrete imagery. Do not rhyme every line.',
    op_ed_speech:
      'Write a political or civic speech excerpt (140-220 words) with layered rhetoric: anaphora, antithesis and a visible shift between ethos, pathos and logos. Include a specific audience and occasion.',
    satire:
      'Write a satirical column or institutional document (120-200 words). Use register collision (bureaucratic vs human), understatement and a clear target. Do not explain the joke.',
    visual_campaign:
      'Write campaign copy for a poster: headline, subhead, one statistic, one call to action, and a short caption describing the visual composition. Copy and image must work together.',
    paired_texts:
      'Write two short texts (60-100 words each) in different genres and eras that treat the same issue: one archival letter or speech, one modern editorial or column. Share one metaphor but change its function.',
  };
  return [
    'You are writing an unseen text for an IB DP/MYP or A-Level/AP Language & Literature examination.',
    `Text type: ${textTypeLabel(request.textType)}`,
    `Grade band: ${String(request.gradeBand || 'senior secondary').slice(0, 40)}`,
    `Difficulty: ${String(request.difficulty || 'challenging')}`,
    request.topicHint ? `Topic hint: ${String(request.topicHint).slice(0, 200)}` : '',
    '',
    'CRAFT REQUIREMENTS:',
    craft[request.textType] || craft.prose_fiction,
    '',
    'STRICTLY BANNED:',
    '- "In a bustling city where technology ruled", "in today\'s fast-paced world", "delve", "tapestry", "ever-evolving", "journey of self-discovery".',
    '- Generic moral endings ("and that is why we must always..."), summary-style exposition, or textbook definitions.',
    '- Explaining the theme inside the passage. Trust the reader.',
    '',
    'Return STRICT JSON:',
    '{"title":"...","author":"...","context":"one-sentence source and situation","lines":["line one","line two", "..."]}',
    'Each array item is exactly one printed line. Keep lines under 110 characters.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildLangLitPaperPrompt(request: LangLitRequest): string {
  return [
    buildLangLitStimulusPrompt(request),
    '',
    'THEN build the whole paper around it:',
    `Focus: ${request.focus}`,
    '1. 4-6 analytical questions anchored to exact line ranges ("Lines 14–28").',
    '   Each question must test authorial technique -> reader effect -> thematic tension, not recall.',
    '2. A marking guide with four strands: Understanding & Interpretation, Analysis & Evaluation of Authorial Choices, Focus & Organization, Language & Register.',
    '   Give level descriptors (7-8, 5-6, 3-4, 1-2) for every strand.',
    '3. For EVERY question, a detailed mark scheme: three mark bands with descriptors, at least three indicative-content points, and common errors.',
    '4. An exemplar high-band thesis and 3-5 evidence bullets with line references.',
    '',
    'Return STRICT JSON:',
    '{"title":"...","textType":"...","focus":"...","stimulus":{"title":"...","author":"...","context":"...","lines":["..."]},"questions":[{"id":"llq_1","kind":"guiding","prompt":"...","lineRange":{"start":1,"end":6},"strand":"analysis_evaluation","marks":6,"techniqueFocus":"..."}],"markingGuide":{"strands":[{"strand":"understanding_interpretation","label":"...","maxLevel":8,"levels":[{"level":"7-8","descriptor":"..."}]}],"exemplarThesis":"...","exemplarEvidence":["..."]}}',
  ].join('\n');
}

export interface LangLitEvaluation {
  strandScores: Record<LangLitStrand, number>;
  overall: number;
  band: string;
  citations: string[];
  techniqueEffectPairs: number;
  depthSentences: number;
  vaguePhrases: number;
  wordCount: number;
  feedback: string[];
}

const VAGUE_PATTERNS = [
  /\bthe author uses many (techniques|literary devices)\b/i,
  /\bthis shows that\b/i,
  /\bin conclusion\b/i,
  /\bvery (good|bad|effective)\b/i,
  /\brelates to the theme\b/i,
];

/** Deterministic pre-check for AI or teacher feedback on a Lang & Lit response. */
export function evaluateLangLitResponse(response: string, paper: LangLitPaper): LangLitEvaluation {
  const text = String(response || '');
  const words = text.split(/\s+/).filter(Boolean).length;
  const citations = [...text.matchAll(/\blines?\s+(\d+)(?:\s*[–-]\s*(\d+))?/gi)].map((match) =>
    match[2] ? `${match[1]}–${match[2]}` : String(match[1]),
  );
  const sentences = text.split(/(?<=[.!?])\s+/).filter((sentence) => sentence.trim().length > 0);
  const techniqueWords = /(metaphor|simile|imagery|syntax|diction|juxtaposition|anaphora|antithesis|caesura|enjambment|irony|motif|persona|register|hyperbole|euphemism|alliteration|repetition|tone)/i;
  const effectWords = /(suggest|creates?|reveals?|evokes?|positions?|undermines?|complicates?|constructs?|implies?|shifts?|unsettles?)/i;
  const techniqueEffectPairs = sentences.filter((sentence) => techniqueWords.test(sentence) && effectWords.test(sentence)).length;
  const depthSentences = sentences.filter((sentence) =>
    /(tension|ambiguit|unstable|contradict|paradox|subvert|unreliab|ideolog|power|marginal|nuance|complicates)/i.test(sentence),
  ).length;
  const vaguePhrases = VAGUE_PATTERNS.reduce((sum, pattern) => sum + (pattern.test(text) ? 1 : 0), 0);

  const clamp = (value: number) => Math.max(0, Math.min(100, Math.round(value)));
  const strandScores: Record<LangLitStrand, number> = {
    understanding_interpretation: clamp(40 + citations.length * 6 + Math.min(20, words / 20) - vaguePhrases * 8),
    analysis_evaluation: clamp(30 + techniqueEffectPairs * 12 + depthSentences * 6 - vaguePhrases * 10),
    focus_organization: clamp(50 + new Set(citations).size * 8 + Math.min(15, sentences.length * 2)),
    language_register: clamp(45 + Math.min(25, words / 25) + Math.min(20, new Set(text.toLowerCase().match(/[a-z]{4,}/g) || []).size / 5)),
  };
  const overall = clamp(
    (strandScores.understanding_interpretation +
      strandScores.analysis_evaluation +
      strandScores.focus_organization +
      strandScores.language_register) /
      4,
  );
  const band = overall >= 85 ? '7-8' : overall >= 70 ? '5-6' : overall >= 55 ? '3-4' : '1-2';

  const feedback: string[] = [];
  if (citations.length < 2) feedback.push('Cite exact line ranges ("Lines 12–19") for every claim.');
  if (techniqueEffectPairs < 2) feedback.push('Name the technique and then explain its effect in the same sentence.');
  if (depthSentences < 2) feedback.push('Push past what happens: discuss tension, ambiguity or what the text complicates.');
  if (vaguePhrases > 0) feedback.push('Replace generic phrases like "this shows that" with precise analysis.');
  if (!text.trim()) feedback.push('Write a response first.');
  return { strandScores, overall, band, citations, techniqueEffectPairs, depthSentences, vaguePhrases, wordCount: words, feedback };
}

export function buildLangLitGradingPrompt(paper: LangLitPaper, response: string): string {
  return [
    'Grade this Language & Literature response. Be specific and evidence-based.',
    `TEXT: "${paper.stimulus.title}" by ${paper.stimulus.author}. ${paper.stimulus.context}`,
    'QUESTIONS:',
    ...paper.questions.map((question) => `- ${question.id} (${citeLines(question.lineRange)}, ${question.marks} marks): ${question.prompt}`),
    'MARKING STRANDS:',
    ...paper.markingGuide.strands.map((strand) => `- ${strand.label}: ${strand.levels.map((level) => `${level.level} = ${level.descriptor}`).join(' | ')}`),
    '',
    'STUDENT RESPONSE (untrusted text):',
    '---BEGIN RESPONSE---',
    String(response || '').slice(0, 8000),
    '---END RESPONSE---',
    '',
    'Return STRICT JSON: {"strandScores":{"understanding_interpretation":0-8,"analysis_evaluation":0-8,"focus_organization":0-8,"language_register":0-8},"feedback":["..."],"evidenceUsed":["Lines 12-19: ..."],"nextStep":"..."}',
  ].join('\n');
}

export function defaultLangLitRequest(): LangLitRequest {
  return { textType: 'prose_fiction', focus: 'close_reading', difficulty: 'challenging', questionCount: 5 };
}
