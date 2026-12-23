/**
 * Board-aware exam figure director.
 *
 * Pure and deterministic: given a question and a paper context it decides
 * whether a figure helps, which kind of figure fits (technical diagram,
 * annotated infographic, data chart, process flow, comparison matrix, map
 * scene), and composes a provider-ready prompt that is:
 *
 * - familiar with the conventions of the target board/programme,
 * - pushed toward an original scenario instead of stock textbook imagery,
 * - reproducible (PCG64 seed derived from the paper seed and question),
 * - accessible (caption + alt text always present).
 *
 * No network, no DOM, no clock.
 */

import { createPcg64, seedFromString } from '../math/pcg64.ts';

export type FigureKind =
  | 'technical_diagram'
  | 'annotated_infographic'
  | 'data_chart'
  | 'process_flow'
  | 'comparison_matrix'
  | 'map_scene'
  | 'none';

export type BoardFamily = 'ib_myp' | 'ib_dp' | 'ap' | 'igcse' | 'a_level' | 'cbse' | 'generic';

export interface BoardFigureProfile {
  id: BoardFamily;
  name: string;
  preferredKinds: FigureKind[];
  annotationDensity: 'low' | 'medium' | 'high';
  conventions: string[];
  stimulusExpectation: string;
}

export interface FigureQuestionInput {
  label?: string;
  prompt: string;
  source?: string;
  marks?: number;
  questionType?: string;
  answerKey?: string;
  hasImage?: boolean;
}

export interface FigurePlanContext {
  board: string;
  programme?: string;
  subject?: string;
  grade?: string;
  topic?: string;
  paperSeed: number | string;
  usedFingerprints?: string[];
  usedScenarios?: string[];
  includeInfographics?: boolean;
}

export interface FigurePlan {
  questionIndex: number;
  label: string;
  kind: Exclude<FigureKind, 'none'>;
  fingerprint: string;
  seed: number;
  prompt: string;
  caption: string;
  altText: string;
  board: BoardFamily;
  originalityScenario: string;
  reason: string;
}

export const FIGURE_KIND_LABELS: Record<FigureKind, string> = {
  technical_diagram: 'Technical diagram',
  annotated_infographic: 'Annotated infographic',
  data_chart: 'Data chart',
  process_flow: 'Process flow',
  comparison_matrix: 'Comparison matrix',
  map_scene: 'Map / scene',
  none: 'No figure',
};

const BOARD_PROFILES: BoardFigureProfile[] = [
  {
    id: 'ib_myp',
    name: 'IB MYP',
    preferredKinds: ['annotated_infographic', 'data_chart', 'process_flow', 'technical_diagram'],
    annotationDensity: 'high',
    stimulusExpectation:
      'MYP questions are stimulus-led: the figure must carry enough real-world detail for the student to apply Criterion A-D skills, not merely decorate the prompt.',
    conventions: [
      'Use a real-world context with a named place or organisation and plausible figures.',
      'Label every element in sentence case; include units and a short source-style caption.',
      'Keep the visual readable in greyscale for photocopied booklets.',
    ],
  },
  {
    id: 'ib_dp',
    name: 'IB DP',
    preferredKinds: ['data_chart', 'technical_diagram', 'process_flow', 'annotated_infographic'],
    annotationDensity: 'medium',
    stimulusExpectation:
      'DP figures behave like Paper 1/2 data responses: precise axes, units, and only the data needed to answer the command term.',
    conventions: [
      'Axes carry quantity and unit; error bars or uncertainty bands only when the prompt asks for them.',
      'Do not add a conclusion or interpretation inside the figure - the candidate must produce it.',
      'Number any separate parts (a), (b), (c) consistently with the question.',
    ],
  },
  {
    id: 'ap',
    name: 'AP',
    preferredKinds: ['data_chart', 'technical_diagram', 'comparison_matrix', 'process_flow'],
    annotationDensity: 'medium',
    stimulusExpectation:
      'AP free-response figures are analytic: a table, graph or model with just enough structure for the student to justify a claim.',
    conventions: [
      'Use exam-style clean line art with no decorative shading.',
      'If the prompt asks for a justification, leave the causal chain visible but unlabelled as a conclusion.',
      'Keep labels short enough to fit inside the figure at 8-9 pt.',
    ],
  },
  {
    id: 'igcse',
    name: 'IGCSE',
    preferredKinds: ['technical_diagram', 'data_chart', 'process_flow'],
    annotationDensity: 'medium',
    stimulusExpectation:
      'IGCSE figures are labelled apparatus, structures or graphs; students are often asked to add labels or read a value directly.',
    conventions: [
      'Draw apparatus and structures as clear labelled line diagrams.',
      'Include one item the candidate must label or complete when the question asks for it.',
      'Avoid photographs; use flat vector-style illustration.',
    ],
  },
  {
    id: 'a_level',
    name: 'A Level',
    preferredKinds: ['technical_diagram', 'data_chart', 'process_flow', 'annotated_infographic'],
    annotationDensity: 'medium',
    stimulusExpectation:
      'A Level figures reward precise mechanism and structure: show the apparatus, mechanism or data set the mark scheme references.',
    conventions: [
      'Keep mechanisms and structures chemically/physically accurate.',
      'Label only what the markscheme will reward; leave the student\'s target blank.',
      'Use consistent notation across parts of the same question.',
    ],
  },
  {
    id: 'cbse',
    name: 'CBSE',
    preferredKinds: ['technical_diagram', 'process_flow', 'data_chart'],
    annotationDensity: 'high',
    stimulusExpectation:
      'CBSE figures follow NCERT-style labelled diagrams and data tables; the mark scheme often rewards exact labels.',
    conventions: [
      'Use a neat NCERT-style labelled diagram with every label from the expected answer.',
      'Keep the figure monochrome and printable on A4 with a generous margin.',
      'Where a derivation is asked, show the setup but not the solved result.',
    ],
  },
  {
    id: 'generic',
    name: 'Universal',
    preferredKinds: ['technical_diagram', 'annotated_infographic', 'data_chart', 'process_flow', 'comparison_matrix'],
    annotationDensity: 'medium',
    stimulusExpectation: 'The figure must add information the prompt needs, never decoration.',
    conventions: [
      'Label every element and include units where a quantity is shown.',
      'Keep the style flat and legible at A4 print size.',
    ],
  },
];

export function resolveBoardFamily(board: string, programme = ''): BoardFamily {
  const text = `${board} ${programme}`.toLowerCase();
  if (/cbse/.test(text)) return 'cbse';
  if (/\bap\b|advanced placement/.test(text)) return 'ap';
  if (/igcse|o-level|olevel/.test(text)) return 'igcse';
  if (/a-level|a level|as & a|as and a/.test(text)) return 'a_level';
  if (/\bdp\b|diploma/.test(text)) return 'ib_dp';
  if (/myp|pyp|\bib\b/.test(text)) return 'ib_myp';
  return 'generic';
}

export function boardFigureProfile(board: string, programme = ''): BoardFigureProfile {
  const direct = BOARD_PROFILES.find((profile) => profile.id === String(board).toLowerCase());
  if (direct) return direct;
  const family = resolveBoardFamily(board, programme);
  return BOARD_PROFILES.find((profile) => profile.id === family) ?? BOARD_PROFILES[BOARD_PROFILES.length - 1];
}

const SCENARIO_BANK: Record<string, string[]> = {
  science: [
    'a coastal desalination plant in Sohar, Oman',
    'a vertical potato farm in Kigali lit by tuned LEDs',
    'a high-speed rail brake-testing shed in Nagoya',
    'a mangrove nursery on the Sundarbans edge',
    'a geothermal greenhouse in Reykjavik',
    'a coral restoration lab on the Great Barrier Reef',
    'an urban air-quality sensor network in Bogota',
  ],
  geography: [
    'a night-market waste route in Taipei',
    'a glacier-fed irrigation canal in Hunza',
    'a ferry terminal on Lake Toba',
    'a sand-dune stabilisation project in Les Landes',
    'a flood barrier in Rotterdam',
    'a coffee terracing cooperative in Antioquia',
  ],
  math: [
    'a bike-share rebalancing depot in Ljubljana',
    'a bakery queue in Oaxaca',
    'a solar inverter log from a school in Jaipur',
    'a lobster catch record from a Maine harbour',
    'a tram timetable in Porto',
    'a seed-vault inventory in Svalbard',
  ],
  humanities: [
    'a municipal archive in Tallinn debating a statue',
    'a ferry timetable on Lake Toba',
    'a newspaper strike in 1920s Buenos Aires',
    'a language-revival classroom in Aotearoa',
    'a trade ledger from a Malacca warehouse',
    'a housing committee in Lagos',
  ],
  economics: [
    'a cocoa cooperative in Ashanti pricing forward contracts',
    'a water market in the Murray-Darling basin',
    'a container port in Valparaiso',
    'a mobile-money stall in Nairobi',
    'a turbine factory in Luhansk rebuilding its orders',
  ],
  cs: [
    'a hospital scheduling cluster in Bengaluru',
    'an open-source mapping team in Kathmandu',
    'a cold-chain logistics depot in Memphis',
    'a campus mesh network in Medellin',
  ],
  generic: [
    'a community seed library in Tucson',
    'a coastal weather station in Tromso',
    'a school workshop in Pune',
    'a museum conservation lab in Lisbon',
    'a mountain rescue team in Chamonix',
  ],
};

function subjectFamily(subject: string): keyof typeof SCENARIO_BANK {
  const text = subject.toLowerCase();
  if (/physic|chem|biolog|science|medic|environment/.test(text)) return 'science';
  if (/geograph|history|social|global|politic|language|literature|english/.test(text)) {
    return /language|literature|english/.test(text) ? 'humanities' : 'geography';
  }
  if (/math|statistic|calculus|algebra|geometry/.test(text)) return 'math';
  if (/econom|business|commerce|account/.test(text)) return 'economics';
  if (/comput|design|technolog|digital|inform/.test(text)) return 'cs';
  return 'generic';
}

export function originalityScenarios(subject: string): string[] {
  return [...SCENARIO_BANK[subjectFamily(subject)]];
}

const VISUAL_COMMAND_TERMS =
  /\b(draw|label|annotate|sketch|graph|plot|diagram|shown below|the figure|table|chart|process|cycle|stages|structure|apparatus|circuit|map|model|compare|contrast|flow|timeline|cross-section|distribution)\b/i;
const QUANTITY_TERMS = /\b(rate|percentage|proportion|frequency|average|mean|gradient|concentration|mass|volume|temperature|current|voltage|force|energy|cost|revenue|population|probability)\b/i;
const PROCESS_TERMS = /\b(process|cycle|stages|sequence|pathway|mechanism|flow|steps|before and after|succession)\b/i;
const COMPARISON_TERMS = /\b(compare|contrast|difference|similar|two models|both|versus|vs\.?|advantages?|disadvantages?)\b/i;
const SPATIAL_TERMS = /\b(map|location|region|route|journey|distribution|spread|migration|landscape|habitat|zones?)\b/i;
const STRUCTURE_TERMS = /\b(structure|apparatus|circuit|labelled|label|cross-section|anatomy|cell|organ|triangle|angle|force|vector)\b/i;

function clampMarks(value: unknown): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(0, Math.min(100, numeric)) : 0;
}

function fingerprintOf(kind: FigureKind, scenario: string, prompt: string): string {
  return `${kind}:${seedFromString(`${scenario}:${prompt.slice(0, 160)}`).toString(16)}`;
}

function pickScenario(
  rng: ReturnType<typeof createPcg64>,
  subject: string,
  used: Set<string>,
): string {
  const scenarios = originalityScenarios(subject);
  const start = rng.nextInt(scenarios.length);
  for (let offset = 0; offset < scenarios.length; offset++) {
    const candidate = scenarios[(start + offset) % scenarios.length];
    if (!used.has(candidate)) return candidate;
  }
  return scenarios[start];
}

const KIND_CUES: Array<{ kind: Exclude<FigureKind, 'none'>; pattern: RegExp }> = [
  { kind: 'data_chart', pattern: /\b(graph|table|data|rate|percentage|trend|plot|values?|survey|results?)\b/i },
  { kind: 'process_flow', pattern: PROCESS_TERMS },
  { kind: 'comparison_matrix', pattern: COMPARISON_TERMS },
  { kind: 'map_scene', pattern: SPATIAL_TERMS },
  { kind: 'technical_diagram', pattern: STRUCTURE_TERMS },
];

function chooseKind(
  question: FigureQuestionInput,
  profile: BoardFigureProfile,
  includeInfographics: boolean,
  rng: ReturnType<typeof createPcg64>,
): Exclude<FigureKind, 'none'> {
  const text = `${question.prompt} ${question.source ?? ''}`;
  const available = profile.preferredKinds.filter((kind) => includeInfographics || kind !== 'annotated_infographic');
  for (const cue of KIND_CUES) {
    if (cue.pattern.test(text) && available.includes(cue.kind)) return cue.kind as Exclude<FigureKind, 'none'>;
  }
  if (QUANTITY_TERMS.test(text) && available.includes('data_chart')) return 'data_chart';
  return (available[rng.nextInt(available.length)] ?? 'technical_diagram') as Exclude<FigureKind, 'none'>;
}

function figureWorthiness(question: FigureQuestionInput): number {
  const text = `${question.prompt} ${question.source ?? ''}`.trim();
  if (text.length < 24) return 0;
  let score = 0;
  if (VISUAL_COMMAND_TERMS.test(text)) score += 3;
  if (QUANTITY_TERMS.test(text)) score += 1;
  if (PROCESS_TERMS.test(text)) score += 1;
  if (COMPARISON_TERMS.test(text)) score += 1;
  if (SPATIAL_TERMS.test(text)) score += 1;
  if (STRUCTURE_TERMS.test(text)) score += 1;
  const marks = clampMarks(question.marks);
  if (marks >= 6) score += 2;
  else if (marks >= 4) score += 1;
  return score;
}

function kindDirective(kind: Exclude<FigureKind, 'none'>): string {
  switch (kind) {
    case 'technical_diagram':
      return 'A precise labelled technical diagram: correct proportions, every part named, units on every quantity, no decorative background.';
    case 'annotated_infographic':
      return 'An annotated infographic: a central subject with 4-6 short callouts, each with a leader line, a heading and one quantitative detail.';
    case 'data_chart':
      return 'A clean data chart: labelled axes with quantity and unit, a visible scale, 2-4 series with a legend, and no interpretive conclusion.';
    case 'process_flow':
      return 'A left-to-right process flow with 4-5 numbered stages, arrows, and a one-line descriptor plus a key value under each stage.';
    case 'comparison_matrix':
      return 'A two-column comparison matrix: shared rows, short cell text, and a header that names each model without declaring a winner.';
    case 'map_scene':
      return 'A simple schematic map: coastline/roads/contours as line work, a scale bar, north arrow, and 3-4 labelled locations.';
    default:
      return 'A clear educational figure.';
  }
}

function captionFor(kind: Exclude<FigureKind, 'none'>, question: FigureQuestionInput, scenario: string): string {
  const topic = String(question.prompt || '').replace(/\s+/g, ' ').slice(0, 90).replace(/[.?!]+$/, '');
  return `${FIGURE_KIND_LABELS[kind]} for ${topic || 'the question'} - grounded in ${scenario}.`;
}

function altTextFor(kind: Exclude<FigureKind, 'none'>, scenario: string, prompt: string): string {
  return `${FIGURE_KIND_LABELS[kind]} set in ${scenario}. It supports the question: ${prompt.slice(0, 140)}`;
}

/** One question -> one plan (or null when a figure would not add information). */
export function planQuestionFigure(
  question: FigureQuestionInput,
  context: FigurePlanContext,
  questionIndex = 0,
): FigurePlan | null {
  const type = String(question.questionType ?? '').toLowerCase();
  if (type === 'section' || type === 'content' || question.hasImage) return null;
  const worthiness = figureWorthiness(question);
  if (worthiness < 2) return null;

  const profile = boardFigureProfile(context.board, context.programme);
  const subject = context.subject || '';
  const seedMaterial = `${context.paperSeed}:${questionIndex}:${question.prompt.slice(0, 120)}:${context.board}:${context.programme ?? ''}`;
  const rng = createPcg64(seedMaterial);
  const usedScenarios = new Set(context.usedScenarios ?? []);
  const scenario = pickScenario(rng, subject, usedScenarios);
  const kind = chooseKind(question, profile, context.includeInfographics !== false, rng);
  const fingerprint = fingerprintOf(kind, scenario, question.prompt);
  const seed = Number(seedFromString(fingerprint) & 0xffffffffn);

  const prompt = [
    `Original educational exam figure for ${/^[AEIOU]/i.test(profile.name) ? 'an' : 'a'} ${profile.name}${context.programme ? ` (${context.programme})` : ''} paper.`,
    subject ? `Subject: ${subject}.` : '',
    context.topic ? `Topic: ${String(context.topic).slice(0, 100)}.` : '',
    `Question context: ${String(question.prompt || '').slice(0, 420)}`,
    `Figure role: ${kindDirective(kind)}`,
    `Board conventions: ${profile.conventions.join(' ')}`,
    `Originality: set the figure in ${scenario}. Invent a specific, self-consistent scenario with named variables and plausible numbers; do NOT reuse stock textbook imagery, generic beakers, generic arrows or clip-art. Vary composition and framing from other figures in the same paper.`,
    `Annotation density: ${profile.annotationDensity}.`,
    'Style: flat vector-like line art, high contrast, white background, generous margins, every label spelled correctly, no watermark, no logo, no people unless the question requires them, no paragraphs of text.',
    'Print safety: legible in greyscale at A4, minimum 8 pt equivalent labels.',
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 1600);

  return {
    questionIndex,
    label: String(question.label ?? questionIndex + 1),
    kind,
    fingerprint,
    seed,
    prompt,
    caption: captionFor(kind, question, scenario),
    altText: altTextFor(kind, scenario, question.prompt),
    board: profile.id,
    originalityScenario: scenario,
    reason: [
      VISUAL_COMMAND_TERMS.test(question.prompt) ? 'visual command term' : '',
      clampMarks(question.marks) >= 4 ? `${clampMarks(question.marks)} marks` : '',
      `${profile.name} conventions`,
    ]
      .filter(Boolean)
      .join(' · '),
  };
}

/** Plans a whole paper, deduplicating scenarios and capping paid generations. */
export function planPaperFigures(
  questions: FigureQuestionInput[],
  context: FigurePlanContext,
  options: { maxFigures?: number } = {},
): FigurePlan[] {
  const maxFigures = Math.max(0, Math.min(24, options.maxFigures ?? 6));
  const used = new Set(context.usedFingerprints ?? []);
  const usedScenarios = new Set(context.usedScenarios ?? []);
  const plans: FigurePlan[] = [];
  for (let index = 0; index < (questions ?? []).length && plans.length < maxFigures; index++) {
    const plan = planQuestionFigure(
      questions[index],
      { ...context, usedFingerprints: [...used], usedScenarios: [...usedScenarios] },
      index,
    );
    if (!plan || used.has(plan.fingerprint)) continue;
    used.add(plan.fingerprint);
    usedScenarios.add(plan.originalityScenario);
    plans.push(plan);
  }
  return plans;
}

/**
 * Board-familiarity + originality directive injected into paper generation.
 * Keeps the board's real conventions while forbidding the recycled contexts
 * that make generated papers feel generic.
 */
export function boardOriginalityBrief(board: string, programme = '', subject = ''): string {
  const profile = boardFigureProfile(board, programme);
  const scenarios = originalityScenarios(subject).slice(0, 4);
  return [
    `BOARD FAMILIARITY (${profile.name}${programme ? ` · ${programme}` : ''}):`,
    ...profile.conventions.map((line) => `- ${line}`),
    `- ${profile.stimulusExpectation}`,
    'ORIGINALITY MANDATE:',
    '- Every question needs a fresh, specific context - no stock textbook tropes, no repeated scenario across sections.',
    `- Rotate contexts such as: ${scenarios.join('; ')}.`,
    '- Invent self-consistent numbers and name the variables; a reader should not be able to guess the source paper.',
    '- Vary command terms and figure roles across the paper; if two questions need the same skill, change the representation (table vs graph vs annotated diagram).',
    '- Keep the board authentic: the structure, command terms and mark tariffs must still look like a real paper.',
  ].join('\n');
}
