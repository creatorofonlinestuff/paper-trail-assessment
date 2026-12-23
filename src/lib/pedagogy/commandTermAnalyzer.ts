/**
 * IB command-term Rubric X-Ray (Schema v17).
 *
 * A deterministic discourse analyzer, not an AI grader: it maps the command
 * term in a prompt to the analytical moves a response should demonstrate, then
 * marks paragraphs that are missing them. The UI turns that into a quiet margin
 * dot with a one-sentence coaching tip.
 */

export type CommandTermFamily =
  | 'recall'
  | 'explain'
  | 'analyze'
  | 'evaluate'
  | 'synthesize'
  | 'justify'
  | 'compare'
  | 'discuss';

export type AnalyticalMove =
  | 'definition'
  | 'causal_evidence'
  | 'source_evidence'
  | 'counter_perspective'
  | 'judgment'
  | 'synthesis'
  | 'comparison'
  | 'quantification';

export interface CommandTermProfile {
  term: string;
  family: CommandTermFamily;
  requiredMoves: AnalyticalMove[];
}

export interface ParagraphXRay {
  index: number;
  text: string;
  presentMoves: AnalyticalMove[];
  missingMoves: AnalyticalMove[];
  cue: 'strong' | 'needs_attention' | 'neutral';
  tip: string;
}

export interface RubricXRayResult {
  commandTerm: CommandTermProfile;
  paragraphs: ParagraphXRay[];
  overallMissingMoves: AnalyticalMove[];
  totalWords: number;
}

const TERM_PROFILES: Array<{ term: string; family: CommandTermFamily; requiredMoves: AnalyticalMove[] }> = [
  { term: 'evaluate', family: 'evaluate', requiredMoves: ['source_evidence', 'counter_perspective', 'judgment'] },
  { term: 'justify', family: 'justify', requiredMoves: ['causal_evidence', 'source_evidence', 'judgment'] },
  { term: 'synthesize', family: 'synthesize', requiredMoves: ['synthesis', 'source_evidence'] },
  { term: 'analyse', family: 'analyze', requiredMoves: ['causal_evidence', 'source_evidence'] },
  { term: 'analyze', family: 'analyze', requiredMoves: ['causal_evidence', 'source_evidence'] },
  { term: 'discuss', family: 'discuss', requiredMoves: ['counter_perspective', 'judgment'] },
  { term: 'compare', family: 'compare', requiredMoves: ['comparison', 'source_evidence'] },
  { term: 'contrast', family: 'compare', requiredMoves: ['comparison', 'source_evidence'] },
  { term: 'explain', family: 'explain', requiredMoves: ['causal_evidence', 'source_evidence'] },
  { term: 'describe', family: 'explain', requiredMoves: ['definition', 'source_evidence'] },
  { term: 'outline', family: 'recall', requiredMoves: ['definition'] },
  { term: 'identify', family: 'recall', requiredMoves: [] },
  { term: 'calculate', family: 'recall', requiredMoves: ['quantification'] },
];

const MOVE_PATTERNS: Record<AnalyticalMove, RegExp> = {
  definition: /\b(is defined as|refers to|means that|is the process|can be described as|is a measure of)\b/i,
  causal_evidence:
    /\b(because|therefore|as a result|due to|leads to|results in|so that|consequently|which causes|hence|this means)\b/i,
  source_evidence:
    /\b(according to|table\s*\d|figure\s*\d|source\s*[a-z]|data|measured|shown in|graph|exhibit|observed)\b|\d+(\.\d+)?\s*(%|°c|kpa|mj|kj|kg|km|m\/s|mol|cm|mm)/i,
  counter_perspective:
    /\b(however|although|on the other hand|whereas|critics|in contrast|nevertheless|conversely|some argue|a limitation|alternatively)\b/i,
  judgment:
    /\b(overall|most important|i judge|in conclusion|the strongest|it is clear that|ultimately|weighing|best supported|therefore.*\b(best|stronger|weaker)\b)/i,
  synthesis: /\b(combining|together|integrating|both .* and|across these|taken together|synthesis|in sum)\b/i,
  comparison: /\b(compared with|unlike|both|whereas|similarly|differs from|more .* than|less .* than|in contrast to)\b/i,
  quantification: /\b\d+(\.\d+)?\s*(%|marks?|kj|kpa|km|kg|m\/s|mol|cm|mm|seconds?|minutes?)\b/i,
};

const MOVE_TIPS: Record<AnalyticalMove, string> = {
  definition: 'Define the key term before you use it.',
  causal_evidence: 'Explain the mechanism with a because/therefore link, not just the outcome.',
  source_evidence: 'Anchor this point in the source, data or a measured value.',
  counter_perspective: 'Add a counter-perspective or limitation before judging the claim.',
  judgment: 'Close with an explicit judgment that weighs the evidence.',
  synthesis: 'Combine the strands explicitly instead of listing them side by side.',
  comparison: 'State the comparison directly: what differs, and by how much.',
  quantification: 'Attach a number and a unit to the claim.',
};

const MOVE_ORDER: AnalyticalMove[] = [
  'definition',
  'causal_evidence',
  'source_evidence',
  'comparison',
  'quantification',
  'counter_perspective',
  'synthesis',
  'judgment',
];

const MAX_PARAGRAPHS = 40;
const MAX_PARAGRAPH_CHARS = 4_000;

export function detectCommandTerm(prompt: string): CommandTermProfile {
  const text = String(prompt ?? '').toLowerCase();
  for (const profile of TERM_PROFILES) {
    if (new RegExp(`\\b${profile.term}\\b`, 'i').test(text)) {
      return { term: profile.term, family: profile.family, requiredMoves: [...profile.requiredMoves] };
    }
  }
  return { term: 'respond', family: 'recall', requiredMoves: [] };
}

export function detectAnalyticalMoves(text: string): AnalyticalMove[] {
  const value = String(text ?? '');
  return MOVE_ORDER.filter((move) => MOVE_PATTERNS[move].test(value));
}

function splitParagraphs(draft: string): string[] {
  const raw = String(draft ?? '')
    .split(/\n{2,}/)
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (raw.length > 1) return raw.slice(0, MAX_PARAGRAPHS).map((part) => part.slice(0, MAX_PARAGRAPH_CHARS));
  const single = raw[0] ?? '';
  if (!single) return [];
  const sentences = single.match(/[^.!?]+[.!?]+/g) ?? [single];
  const grouped: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    current = current ? `${current} ${sentence.trim()}` : sentence.trim();
    if (wordCount(current) >= 60) {
      grouped.push(current);
      current = '';
    }
  }
  if (current) grouped.push(current);
  return grouped.slice(0, MAX_PARAGRAPHS).map((part) => part.slice(0, MAX_PARAGRAPH_CHARS));
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

export function analyzeRubricXRay(input: { prompt: string; draft: string }): RubricXRayResult {
  const commandTerm = detectCommandTerm(input.prompt);
  const paragraphs = splitParagraphs(input.draft);
  const seenMoves = new Set<AnalyticalMove>();

  const xrays: ParagraphXRay[] = paragraphs.map((text, index) => {
    const presentMoves = detectAnalyticalMoves(text);
    presentMoves.forEach((move) => seenMoves.add(move));
    const missingMoves = commandTerm.requiredMoves.filter((move) => !presentMoves.includes(move));
    const words = wordCount(text);
    const cue: ParagraphXRay['cue'] =
      missingMoves.length === 0 ? 'strong' : words >= 15 ? 'needs_attention' : 'neutral';
    const tip = cue === 'needs_attention' ? MOVE_TIPS[missingMoves[0]] : '';
    return { index, text, presentMoves, missingMoves, cue, tip };
  });

  return {
    commandTerm,
    paragraphs: xrays,
    overallMissingMoves: commandTerm.requiredMoves.filter((move) => !seenMoves.has(move)),
    totalWords: paragraphs.reduce((sum, paragraph) => sum + wordCount(paragraph), 0),
  };
}
