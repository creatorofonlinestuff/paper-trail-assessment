export interface CriterionOption {
  id: string;
  name: string;
  max_level?: number;
  descriptor?: string;
}

export interface QuestionCriterionLink {
  criterion_id: string;
  max_marks: number;
}

export interface ReferenceFileItem {
  name: string;
  mime: string;
  data_url: string;
  text_excerpt?: string;
}

export interface ParsedQuestion {
  id?: string;
  client_id?: string;
  parent_id?: string;
  subpart_style?: 'alpha' | 'roman';
  label: string;
  prompt: string;
  source: string;
  image_data_url?: string;
  media_caption?: string;
  video_data_url?: string;
  youtube_url?: string;
  youtube_start?: number;
  youtube_end?: number;
  geogebra_config?: string;
  graph_config?: string;
  split_stimulus?: boolean;
  proof_mode?: boolean;
  bloom_level?: string;
  reference_files?: ReferenceFileItem[];
  question_type:
    | 'section'
    | 'content'
    | 'long'
    | 'short'
    | 'fill_blank'
    | 'multiple_choice'
    | 'multiple_select'
    | 'true_false'
    | 'numeric'
    | 'geogebra_graph'
    | 'calculation_sci'
    | 'multimedia_response'
    | 'socratic_interrogation'
    | 'structured'
    | 'data_analysis'
    | 'compare_contrast'
    | 'extended'
    | 'proof';
  marks: number;
  options: string[];
  criteria: QuestionCriterionLink[];
  answer_key?: string;
  explanation?: string;
}

export function isGradableQuestion(
  question: { question_type?: string | null; questionType?: string | null } | string | null | undefined,
): boolean {
  const kind =
    typeof question === 'string'
      ? question
      : String(question?.question_type || question?.questionType || 'long');
  return kind !== 'section' && kind !== 'content';
}

/**
 * Canonical "counts as a question" predicate used by the exam header, question
 * pills and submission warnings. Standalone stimuli, context blocks and
 * zero-mark instruction rows are NOT questions.
 */
export function isAnswerableQuestion(question: any): boolean {
  if (!question || typeof question !== 'object') return false;
  if (!isGradableQuestion(question)) return false;
  if (question.is_stimulus === true || question.stimulus_only === true) return false;
  const kind = String(question.question_type || question.questionType || '').toLowerCase();
  if (['stimulus', 'context', 'resource', 'passage', 'instructions', 'heading', 'overview'].includes(kind)) {
    return false;
  }
  return Number(question.marks || 0) > 0;
}

export type PaletteId =
  | 'espresso-gold'
  | 'nordic-midnight'
  | 'oxford-ink'
  | 'botanical-archive'
  | 'burgundy-library'
  | 'graphite-studio'
  | 'emerald-charcoal'
  | 'linen-navy'
  | 'slate-amber'
  | 'cobalt-chalk'
  | 'velvet-moss-dark'
  | 'petrol-copper-dark'
  | 'prussian-jade-dark'
  | 'botanical-plum-dark'
  | 'atelier-slate-mix'
  | 'coastal-copper-mix'
  | 'nordic-sage-mix'
  | 'verdant-mulberry-mix'
  | 'terracotta-harbor-light'
  | 'editorial-ink';

export interface PaletteOption {
  id: PaletteId;
  name: string;
  subtitle: string;
  swatches: [string, string, string, string];
}

export const USER_PALETTES: PaletteOption[] = [
  {
    id: 'espresso-gold',
    name: 'Espresso & Gold (Dark)',
    subtitle: 'Roasted Espresso · Walnut · Burnished Gold · Parchment',
    swatches: ['#14100E', '#1F1815', '#E5A93C', '#FAF3E8'],
  },
  {
    id: 'oxford-ink',
    name: 'Oxford Ink & Ivory (Light)',
    subtitle: 'Archival Cotton · Deep Navy · Warm Brass',
    swatches: ['#F9F8F4', '#FFFFFF', '#162447', '#9A6B26'],
  },
  {
    id: 'botanical-archive',
    name: 'Botanical Archive (Light)',
    subtitle: 'Mineral Sage Paper · Deep Pine · Cedar',
    swatches: ['#F6F8F5', '#FFFFFF', '#2D6A4F', '#8B5E34'],
  },
  {
    id: 'burgundy-library',
    name: 'Burgundy Library (Light)',
    subtitle: 'Warm Folio · Wine Burgundy · Forest',
    swatches: ['#FBF7F5', '#FFFFFF', '#7C1D35', '#2F6F57'],
  },
  {
    id: 'nordic-midnight',
    name: 'Nordic Midnight (Dark)',
    subtitle: 'Deep Marine Slate · Harbor Sky · Frost',
    swatches: ['#0D131F', '#141D2E', '#5EB4E6', '#F0F6FC'],
  },
  {
    id: 'graphite-studio',
    name: 'Graphite & Champagne (Dark)',
    subtitle: 'Matte Graphite · Ash · Champagne Sand',
    swatches: ['#121316', '#1A1C21', '#D6B272', '#ECE9E2'],
  },
  {
    id: 'emerald-charcoal',
    name: 'Emerald Charcoal (Dark)',
    subtitle: 'Charcoal Moss · Pine · Celadon Mint',
    swatches: ['#0B1311', '#111D1A', '#22B582', '#ECFDF5'],
  },
  {
    id: 'linen-navy',
    name: 'Linen & Navy (Light)',
    subtitle: 'Warm Linen · Prussian Navy · Olive Brass',
    swatches: ['#FAF7F2', '#FFFFFF', '#101A47', '#9A8C4E'],
  },
  {
    id: 'terracotta-harbor-light',
    name: 'Travertine & Copper (Light)',
    subtitle: 'Warm Travertine · Burnished Copper · Harbor Teal',
    swatches: ['#FAF6F0', '#FFFFFF', '#9B5723', '#0C767D'],
  },
  {
    id: 'slate-amber',
    name: 'Slate & Amber (Light)',
    subtitle: 'Crisp Chalk · Deep Slate · Ochre Amber',
    swatches: ['#F8FAFC', '#FFFFFF', '#B45309', '#0F172A'],
  },
  {
    id: 'velvet-moss-dark',
    name: 'Velvet Moss & Sage (Dark)',
    subtitle: 'Pine Slate · Warm Sage · Muted Orchid',
    swatches: ['#121611', '#1B2118', '#B8C97E', '#F3F5EC'],
  },
  {
    id: 'petrol-copper-dark',
    name: 'Petrol & Copper (Dark)',
    subtitle: 'Deep Petrol · Burnished Copper · Harbor Blue',
    swatches: ['#091618', '#102326', '#D98C4E', '#68A3C0'],
  },
  {
    id: 'prussian-jade-dark',
    name: 'Prussian & Seafoam (Dark)',
    subtitle: 'Prussian Slate · Seafoam Jade · Soft Sage',
    swatches: ['#0F1723', '#182334', '#8FD9C2', '#F0F5F4'],
  },
  {
    id: 'botanical-plum-dark',
    name: 'Smoked Pine & Seafoam (Dark)',
    subtitle: 'Forest Darkroom · Seafoam · Muted Mulberry',
    swatches: ['#0E1410', '#161F19', '#60C3B4', '#C481AD'],
  },
  {
    id: 'atelier-slate-mix',
    name: 'Atelier Slate & Plum (Mixed)',
    subtitle: 'Charcoal Sidebar · Alabaster Canvas · Archival Plum',
    swatches: ['#262835', '#F4F2EC', '#712B85', '#1F222C'],
  },
  {
    id: 'coastal-copper-mix',
    name: 'Coastal Copper & Teal (Mixed)',
    subtitle: 'Petrol Sidebar · Warm Sandstone · Copper Accent',
    swatches: ['#0A2A2E', '#F6F2EC', '#0C6B72', '#BB7135'],
  },
  {
    id: 'nordic-sage-mix',
    name: 'Nordic Sage (Mixed)',
    subtitle: 'Prussian Sidebar · Mist Parchment · Pine',
    swatches: ['#1E2E45', '#F2F5F3', '#2F4565', '#3D6B4B'],
  },
  {
    id: 'verdant-mulberry-mix',
    name: 'Verdant & Mulberry (Mixed)',
    subtitle: 'Forest Sidebar · Gallery Stone · Mulberry',
    swatches: ['#16221A', '#F4F5F0', '#2D6E23', '#8E4474'],
  },
  {
    id: 'editorial-ink',
    name: 'Editorial Ink & Ivory (Light)',
    subtitle: 'Archival Ivory · Deep Cobalt · Royal Plum · Emerald',
    swatches: ['#FAF8F5', '#FFFFFF', '#1E3A8A', '#7C3AED'],
  },
];

export function safeLockdownUrl(value = ''): string {
  try {
    const url = new URL(value.trim());
    return ['https:', 'seb:', 'sebs:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

export const IB_EXAM_STAKES = [
  'Practice',
  'FA',
  'SA',
  'Term End',
  'Final Exam',
] as const;

export type IbExamStakes = (typeof IB_EXAM_STAKES)[number];

export const CURRICULUM_BOARDS = [
  'IB',
  'Cambridge',
  'CBSE',
  'Universal',
] as const;

export type CurriculumBoard = (typeof CURRICULUM_BOARDS)[number];

export const IB_PROGRAMMES = [
  'Kindergarten / Early Years',
  'IB PYP',
  'MYP 1–3',
  'MYP 4–5',
  'IB DP SL',
  'IB DP HL',
  'Cambridge IGCSE / O-Level',
  'Cambridge AS & A-Level',
  'CBSE Class 10 Board',
  'CBSE Class 12 Board',
  'Universal',
] as const;

export const IB_GLOBAL_CONTEXTS = [
  'Identities and relationships',
  'Orientation in space and time',
  'Personal and cultural expression',
  'Scientific and technical innovation',
  'Globalization and sustainability',
  'Fairness and development',
] as const;

export const ULTRA_STRICT_EXAMINER_PROMPT = `Grade at MAXIMUM CHIEF-EXAMINER STRICTNESS (zero grade inflation, zero benefit of the doubt, zero sympathy marks):
1. Strict Board Markscheme Gate: Only award marks for EXPLICIT, VERIFIABLE markscheme points written on the page. Implied, vague, or partially hinted ideas earn ZERO credit.
2. Command-Term & Method-Accuracy Enforcement:
   - IB (MYP/DP): Failure to execute the exact command term (e.g. writing a narrative/definition on an "Analyse", "Evaluate", "Compare and contrast", or "To what extent" question) caps marks rigidly in the lowest descriptor band (<= 25%).
   - Cambridge (IGCSE / AS / A-Level): Apply strict M1 (method), A1 (accuracy), B1 (independent), and E1 (explanation) separation. Correct answer with missing/wrong working loses M-marks; sign errors, premature rounding, wrong significant figures, or missing physical units lose A-marks immediately. State/Describe gets zero marks without exact scientific/technical keywords.
   - CBSE (Class 10 / 12): Apply strict Board Marking Scheme value-point rules and step-marking. Missing formula statement, wrong substitution, missing S.I. unit, or omitting mandatory NCERT key terms deducts exact step-marks immediately.
3. No "Buzzword Soup" Credit: Listing keywords without demonstrating causal mechanism, mathematical proof, or source data citation is capped at 0–1 marks. Repeating the question stem earns 0 marks.
4. Criterion-by-Criterion Justification & Board Alignment: Every mark awarded or withheld MUST include: (a) the exact criterion / value-point code (e.g. M1/A1, Criterion A Strand ii, TEKS/STAAR band, CBSE step), (b) a verbatim quote or omission from the student's response, and (c) an explicit reference to the current 2025–2026 board examiner requirement (e.g. Nature of Science uncertainty, TEA Zero Rule, analytical proof vs GDC output, competency application).
5. Research-Backed Improvement & Zero Generic Praise: Never write flattering filler ("Good effort", "Great start", "You tried"). Close each item with one concrete, evidence-based revision step naming the exact missing concept, formula, unit, or textual quotation needed to unlock the next mark band.`;

export const MARKING_LEDGER_PROTOCOL = `EVIDENCE-FIRST MARK LEDGER PROTOCOL (mandatory before emitting scores):
1. State the question maximum and exact command term first, then build a private mark ledger mapping every available mark to the official mark-scheme point, method step, unit, or criterion descriptor.
2. Credit only what is explicitly present in the student response. Quote a short exact phrase as evidence for every awarded mark; if no quote exists, award 0 for that point. Never infer unstated working, units, or intent.
3. Alternative valid methods earn equivalent credit when they satisfy the same mark-scheme requirement. Do not penalize a correct non-standard route merely because it differs from the model answer.
4. Arithmetic self-check: the awarded column in the feedback table MUST add up exactly to the final suggested mark, and no point or total may exceed its maximum. If the table and total disagree, correct both before output.
5. Blank, off-topic, or restated-question responses earn 0 immediately. Do not award participation, effort, spelling, or handwriting credit unless a board criterion explicitly assesses communication.
6. Use only the supplied answer_key and verified board rules. If the mark scheme is incomplete, mark against the closest official command-term demand and state the assumption explicitly.`;

export const STIMULUS_MEDIA_AUTHORING_DIRECTIVE = `STIMULUS, FIGURE, VIDEO & SOURCE AUTHORING STANDARD (examiner-grade, one-pass):
1. Stimulus-first design: Every stimulus (reading extract, dataset/table, case study, transcript, map, infographic, source quotation) must be self-contained and load-bearing — at least one question must be unanswerable without reading or viewing it. Never add decorative or unused media.
2. Placement semantics:
   - Sustained reading, data, or case stimuli: place the full text in \`source\` (or emit a \`content\` block with marks 0 when one stimulus spans several questions) and set \`split_stimulus: true\` so students see the stimulus pinned beside its questions.
   - Short quotations or definitions: concise \`source\` plus a one-line \`stimulus_text\` synopsis.
   - Figures/diagrams: set \`needs_diagram: true\`, write an exact \`diagram_topic\` (labels, axes, values, scale) and an accessible \`media_caption\` (alt text). Describe only what the figure must show; never depend on an unstated diagram.
   - Video/audio stimulus: emit \`youtube_search_query\` with precise educational keywords (topic + level + concept), a \`media_caption\` telling students what to watch or listen for, and \`media_placement\` ("question" or "section"). Fill \`youtube_url\` ONLY with a verified real link — never invent an ID or guess a URL; leave it blank otherwise. If timestamps are known, set \`youtube_start\` and \`youtube_end\` in seconds.
   - Teacher-supplied image/video: treat it as authoritative source material and build at least one question that genuinely requires interpreting its visible content; never contradict or ignore it.
3. Academic rigour: match board command terms (IB command terms, Cambridge M/A/B/E marks, CBSE value points, TEKS/STAAR stimulus formats). Data must be internally consistent and realistic; numbers in tables, graphs and the markscheme must agree.
4. Markscheme & explanation: every stimulus-based question gets a point-by-point analytic markscheme quoting the exact evidence from the stimulus (or figure/video) required for each mark, plus misconception traps and a concise model answer. Include units, significant figures and tolerance where numeric.
5. Accessibility & clarity: write captions that make the figure or clip meaningful in text form (alt-text), keep tables in clean Markdown (\`| ... |\`), and use \`$...$\` / \`$$...$$\` for mathematics.
6. Media budget: request figures/videos only where they genuinely raise assessment validity; prefer fewer high-value, fully-used stimuli over many superficial ones.`;

export const MEDIA_AWARE_GRADING_PROTOCOL = `STIMULUS & MEDIA-AWARE GRADING PROTOCOL:
1. Before grading each item, read its \`source\` / \`stimulus_text\`, \`media_caption\`, and any listed figure/video reference. Judge the command term against the stimulus actually provided.
2. Credit only evidence that references or correctly interprets the supplied stimulus, figure, or video where the mark scheme requires it. Answers that ignore the stimulus and write generic textbook prose earn zero for stimulus-dependent points.
3. Never penalise a student for missing media that was not delivered to them; if a question depends on media and no media or caption is present in the item, grade only the parts answerable from the text and flag the missing media in the feedback.
4. For data, graph, or table items, verify the student's values against the given data (not against an assumed dataset). Allow rounding or tolerance only where the mark scheme specifies it.
5. For language, listening, and viewing items, evaluate comprehension of the clip's content (themes, register, accent, attitude, vocabulary in context), not the student's prior knowledge of the topic.
6. Keep the mark ledger arithmetic exact and cite the exact stimulus phrase, table cell, or figure label used as evidence.`;

export const BRUTAL_IB_EXAMINER_PROMPT = `Grade as a senior IB Chief Examiner applying official IB markscheme & command-term discipline with zero fluff or unearned sympathy:
1. Command-term audit first: verify whether the student actually executed the command term ("Outline", "Explain", "Analyse", "Evaluate", "To what extent"). Giving only definitions or summary on an "Analyse" or "Evaluate" prompt caps the score in Band 1–2 or 3–4.
2. Evidence & precision: penalize vague generalizations, missing quantitative/source citations, and unsubstantiated assertions. Only award top-band marks (7–8 or full criterion marks) when explicit reasoning, counter-perspectives, and accurate terminology are demonstrated.
3. No filler praise: speak directly to this specific question and answer (never say "this assessment asks" when grading one question). Cite the exact gap preventing the next mark band and give one sharp concrete correction.`;

export const IB_LANG_LIT_STRICT_RUBRIC = `IB LANGUAGE & LITERATURE ZERO-LENIENCE CHIEF EXAMINER RUBRIC (Criterion A/B/C/D):
- Criterion A (Knowledge, understanding & interpretation — ZERO PLOT-SUMMARY INFLATION): Retelling plot or stating obvious surface themes earns MAX Band 1–2 (<= 25% of criterion). Award Band 5–6 ONLY with nuanced, non-obvious textual interpretation anchored by precise embedded quotations. Award Band 7–8 ONLY for perceptive, sustained conceptual insight into deeper implications.
- Criterion B (Analysis & evaluation — MANDATORY AUTHORIAL CHOICES): Naming literary devices ("uses imagery/metaphor") without analyzing HOW specific lexical, structural, syntactical, or visual/stylistic choices shape meaning/effect on the reader earns MAX Band 1–2. Band 5+ requires evaluative analysis of multiple distinct authorial techniques working together.
- Criterion C (Focus & organization): Rambling, unstructured paragraphs, missing thesis line-of-inquiry, or weak transitions cap Criterion C at Band 3–4.
- Criterion D (Language & register): Informal phrasing, imprecise literary metalanguage, or mechanical errors prevent Band 7–8. Command terms ("Analyse", "Evaluate", "Compare and contrast", "To what extent") MUST be executed from paragraph 1.`;

export function isIbLangLitContext(subject = '', programme = '', prompt = ''): boolean {
  const hay = `${subject} ${programme} ${prompt}`.toLowerCase();
  return (
    /\blang(uage)?\s*(&|and)?\s*lit(erature)?\b/.test(hay) ||
    /\benglish\s+(a|lit|lang)\b/.test(hay) ||
    /\b(criterion\s*[abcd]|stylistic|authorial\s+choice|literary\s+device|global\s+issue|unseen\s+text)\b/.test(hay)
  );
}

export const BOARD_SYLLABUS_UPDATES_2025_2026: Record<
  CurriculumBoard,
  {
    headline: string;
    pillars: string[];
    examinerTraps: string[];
  }
> = {
  IB: {
    headline: 'IB 2025–2026 Syllabus Updates & Examiner Calibration',
    pillars: [
      '2025 DP Sciences (Physics/Chem/Bio first assessment 2025): embed Nature of Science (NoS), experimental Tools/Inquiry techniques, and explicit uncertainty/error propagation alongside core theory.',
      'DP Mathematics AA & AI: distinguish analytical justification ("Show that" / algebraic proof) from GDC numerical output; Paper 3 requires sustained multi-part investigation and domain-boundary checks.',
      'MYP Criterion A–D & DP Command Terms: enforce strict ceiling caps when narrative or definitions replace "Analyse", "Evaluate", "Compare and contrast", or "To what extent".',
    ],
    examinerTraps: [
      'Listing definitions without causal mechanism or data/quote synthesis caps Criterion A/B at Band 1–2.',
      'DP Lang & Lit: naming literary/stylistic devices without analyzing reader effect or authorial purpose cannot reach Band 5+.',
      'Rounding intermediate values early or omitting units in HL/SL Sciences forfeits final accuracy marks.',
    ],
  },
  Cambridge: {
    headline: 'Cambridge Assessment (IGCSE / AS / A-Level 2025–2026) Examiner Discipline',
    pillars: [
      'Strict M1 (Method), A1 (Accuracy), B1 (Independent statement), and E1 (Explanation) mark separation.',
      'Numerical Precision: 3 significant figures final answers unless specified (retain >=4 s.f. during intermediate working); Paper 4/6 experimental planning requires controlled variables, apparatus, and percentage uncertainty.',
      'Exact CAIE Syllabus Terminology: zero credit for colloquial substitutes (e.g., "particles collide harder" vs "greater frequency of collisions with energy >= activation energy").',
    ],
    examinerTraps: [
      'Correct final number with missing explicit working/formula substitution earns ZERO M-marks.',
      'Premature rounding mid-calculation invalidates dependent A-marks.',
      'In "State and explain", giving only the state point without causal scientific linking earns 1/2 max.',
    ],
  },
  CBSE: {
    headline: 'CBSE NEP 2025–2026 Competency & Board Marking Scheme',
    pillars: [
      '50% Competency-Based Architecture: Assertion–Reason (verify both Truth of A/R AND whether R is the exact causal explanation of A), Case-Study 4-mark subparts, and multi-concept numericals.',
      'Official CBSE Step-Marking & NCERT Value Points: award explicit step credit only for written formula statement, clean substitution, arithmetic result, and mandatory S.I. unit.',
      'Mandatory NCERT Keywords & Labelled Diagrams: deduct 0.5–1 mark immediately when required units, arrow directions, conditions, or NCERT key terms are omitted.',
    ],
    examinerTraps: [
      'Choosing Assertion-Reason (A) when Reason is true factually but does NOT causally explain Assertion loses the full mark.',
      'Writing final value without explicit formula statement or S.I. unit deducts step marks under CBSE marking scheme.',
      'Missing conditions (catalyst/temperature/pressure) or unbalanced stoichiometry in Chemistry forfeits equation credit.',
    ],
  },
  Universal: {
    headline: 'Chief-Examiner Zero-Inflation Standard',
    pillars: [
      'Zero sympathy marks or benefit-of-the-doubt inflation for vague or hand-wavy prose.',
      'Require verifiable causal reasoning, quantitative working steps, and explicit domain precision.',
      'Diagnostic clarity: pinpoint exact missing markscheme requirement so weakest students can turn gaps into fast breakthroughs.',
    ],
    examinerTraps: [
      'Restating the question stem earns 0 marks.',
      'Listing vocabulary words without linking cause -> effect -> evidence caps score at minimal credit.',
    ],
  },
};

export function formatBoardSyllabusUpdatesContext(board: CurriculumBoard, programme = ''): string {
  const entry = BOARD_SYLLABUS_UPDATES_2025_2026[board] || BOARD_SYLLABUS_UPDATES_2025_2026.Universal;
  return [
    `${entry.headline}${programme ? ` (${programme})` : ''}:`,
    ...entry.pillars.map((p) => `- ${p}`),
    'EXAMINER TRAPS TO ENFORCE:',
    ...entry.examinerTraps.map((t) => `- ${t}`),
  ].join('\n');
}

export const BUILT_IN_GRADING_PRESETS: Array<{
  id: string;
  title: string;
  board?: CurriculumBoard;
  strictness?: 'ultra_strict' | 'brutal_ib' | 'balanced';
  prompt_text: string;
}> = [
  {
    id: '__preset_ultra_strict__',
    title: 'Zero-Mercy Chief Examiner (100% Strict — IB / Cambridge / CBSE)',
    board: 'Universal',
    strictness: 'ultra_strict',
    prompt_text: ULTRA_STRICT_EXAMINER_PROMPT,
  },
  {
    id: '__preset_ib_langlit_strict__',
    title: 'IB Language & Literature Chief Examiner (Zero-Lenience A/B/C/D)',
    board: 'IB',
    strictness: 'ultra_strict',
    prompt_text: IB_LANG_LIT_STRICT_RUBRIC,
  },
  {
    id: '__preset_brutal_ib__',
    title: 'IB Chief Examiner (Brutal Zero-Fluff)',
    board: 'IB',
    strictness: 'brutal_ib',
    prompt_text: BRUTAL_IB_EXAMINER_PROMPT,
  },
  {
    id: '__preset_cambridge_strict__',
    title: 'Cambridge IGCSE / A-Level Strict Marker (M1 / A1 / B1)',
    board: 'Cambridge',
    strictness: 'ultra_strict',
    prompt_text:
      'Mark strictly to Cambridge Assessment International Education (CAIE) IGCSE/AS/A-Level markscheme rules. Separate Method (M), Accuracy (A), and Independent (B) marks strictly. Penalize missing units, incorrect significant figures (must be 3 s.f. unless stated), wrong signs, or imprecise scientific terminology. Zero marks for vague everyday phrasing where exact Cambridge syllabus terms are required.',
  },
  {
    id: '__preset_cbse_strict__',
    title: 'CBSE Board Strict Step-Marker (Value Points & Units)',
    board: 'CBSE',
    strictness: 'ultra_strict',
    prompt_text:
      'Mark strictly to official CBSE Board Examination Marking Scheme value-points and step-marking rules. Deduct 0.5–1 mark for missing formula statement, wrong substitution, missing S.I. units, missing diagram/direction labels, or missing NCERT keyword definitions. Award full marks ONLY when every mandatory value point is explicitly stated.',
  },
  {
    id: '__preset_pyp_early__',
    title: 'Kindergarten & IB PYP Encourager (Age-Calibrated Rubric)',
    board: 'IB',
    strictness: 'balanced',
    prompt_text:
      'Assess at Kindergarten / IB PYP primary level: reward genuine conceptual understanding, curiosity, and clear reasoning without harsh deductions for adult spelling or academic jargon. Give warm, actionable 1-sentence tips and a clean table of what the child mastered vs. next step.',
  },
  {
    id: '__preset_diagnostic_ib__',
    title: 'Formative Diagnostic Coach (Structured Feedback)',
    board: 'IB',
    strictness: 'balanced',
    prompt_text:
      'Evaluate using clear criterion band descriptors. Credit valid conceptual understanding clearly, pinpoint the exact command-term or evidence omission holding the response back, and propose one concrete step to reach full marks.',
  },
];

export function resolveDefaultGradingPresetId(programme = '', subject = '', board = ''): string {
  const hay = `${programme} ${subject} ${board}`.toLowerCase();
  if (hay.includes('kindergarten') || hay.includes('early years') || hay.includes('pyp')) {
    return '__preset_pyp_early__';
  }
  if (isIbLangLitContext(subject, programme)) {
    return '__preset_ib_langlit_strict__';
  }
  if (hay.includes('cambridge') || hay.includes('igcse') || hay.includes('a-level') || hay.includes('o-level')) {
    return '__preset_cambridge_strict__';
  }
  if (hay.includes('cbse') || hay.includes('ncert')) {
    return '__preset_cbse_strict__';
  }
  if (hay.includes('dp ') || hay.includes('myp 4') || hay.includes('myp 5') || hay.includes('ib')) {
    return '__preset_brutal_ib__';
  }
  return '__preset_ultra_strict__';
}

export const TIMED_ALERT_THRESHOLDS = [600, 300, 120, 60] as const;

export function parseUrlAssessmentCode(search = ''): string {
  try {
    const params = new URLSearchParams(String(search || ''));
    const raw = params.get('code') || params.get('join') || '';
    return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
  } catch {
    return '';
  }
}

export interface ProctorLockState {
  locked: boolean;
  warningsRemaining: number;
  activeStrikes: number;
  severity: 'clear' | 'caution' | 'locked';
}

export function computeProctorLockState(params: {
  focusLockEnabled?: boolean;
  maxFocusWarnings?: number;
  focusLossCount?: number;
  focusLossPardoned?: number;
  proctorLocked?: boolean;
}): ProctorLockState {
  const focusLockEnabled = params.focusLockEnabled !== false;
  const maxWarnings = Math.max(1, Math.min(20, Number(params.maxFocusWarnings ?? 3)));
  const count = Math.max(0, Number(params.focusLossCount ?? 0));
  const pardoned = Math.max(0, Math.min(count, Number(params.focusLossPardoned ?? 0)));
  const activeStrikes = Math.max(0, count - pardoned);
  const locked = Boolean(params.proctorLocked) || (focusLockEnabled && activeStrikes >= maxWarnings);
  const warningsRemaining = Math.max(0, maxWarnings - activeStrikes);
  const severity: ProctorLockState['severity'] = locked
    ? 'locked'
    : activeStrikes > 0
      ? 'caution'
      : 'clear';
  return { locked, warningsRemaining, activeStrikes, severity };
}

export function makeCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => chars[byte % chars.length]).join('');
}

export function answerText(answer: unknown): string {
  if (answer == null || answer === '') return 'No response';
  if (Array.isArray(answer)) return answer.length ? answer.join(', ') : 'No response';
  if (typeof answer === 'object') return JSON.stringify(answer);
  return String(answer);
}

export function hasNonEmptyAnswer(answer: unknown): boolean {
  if (answer == null) return false;
  if (Array.isArray(answer)) return answer.length > 0;
  return String(answer).trim() !== '';
}

export function cleanSearchSnippet(value = ''): string {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parsePaper(text: string, criteria: CriterionOption[] = []): ParsedQuestion[] {
  const lines = text.replace(/\r/g, '').split('\n');
  const start = /^\s*((?:question\s*)?\d+(?:\.\d+)*(?:[.)])?|\([a-zivx]+\)|[a-zivx][.)])\s+(.+)$/i;
  const sectionHeading = /^\s*question\s+\d+(?:\.\d+)*\s*[—–:-]\s*(.+)$/i;
  const parsed: ParsedQuestion[] = [];
  const preamble: string[] = [];
  let current: ParsedQuestion | null = null;
  let pendingSection = '';

  const cleanPrompt = (value: string) =>
    value
      .replace(/^\s*[—–:-]\s*/, '')
      .replace(/^(?:criterion\s+[A-D](?:\s*[|,&]\s*criterion\s+[A-D])*\s*[—–:-]\s*)+/i, '')
      .trim();

  const detectedCriteria = (value: string) => {
    const labels = [...value.matchAll(/\bcriterion\s+([A-D])\b/gi)].map((match) => match[1].toLowerCase());
    return [...new Set(labels)]
      .map((label) => criteria.find((item) => item.name.toLowerCase().includes('criterion ' + label)))
      .filter((item): item is CriterionOption => Boolean(item));
  };

  const addMarks = (question: ParsedQuestion, value: string) => {
    const mark = value.match(
      /(?:\[(\d+(?:\.\d+)?)\s*(?:marks?|pts?)\]|\((\d+(?:\.\d+)?)\s*(?:marks?|pts?)\)|\/\s*(\d+(?:\.\d+)?)|\bout of\s+(\d+(?:\.\d+)?))/i,
    );
    if (!mark) return value;
    question.marks = Number(mark[1] || mark[2] || mark[3] || mark[4]);
    if (question.criteria.length === 1) question.criteria[0].max_marks = question.marks;
    return value.replace(mark[0], '').trim();
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const heading = line.match(sectionHeading);
    if (heading) {
      pendingSection = heading[1].trim();
      continue;
    }
    const found = line.match(start);
    const option = line.match(/^\s*([A-H])[.)]\s+(.+)$/i);
    if (found) {
      if (option && current && !/^\s*(?:question\s*)?\d/i.test(line)) {
        current.options.push(option[2]);
        current.question_type = 'multiple_choice';
        continue;
      }
      current = {
        label: found[1].replace(/^question\s*/i, ''),
        prompt: cleanPrompt(found[2]),
        source: pendingSection ? 'Section: ' + pendingSection : '',
        question_type: 'long',
        marks: 1,
        options: [],
        criteria: [],
      };
      const matchedCriteria = detectedCriteria(found[2]);
      if (matchedCriteria.length === 1) {
        current.criteria = [{ criterion_id: matchedCriteria[0].id, max_marks: current.marks }];
      }
      current.prompt = addMarks(current, current.prompt);
      pendingSection = '';
      parsed.push(current);
    } else if (current) {
      if (option) {
        current.options.push(option[2]);
        current.question_type = 'multiple_choice';
        continue;
      }
      current.prompt += (current.prompt ? '\n' : '') + line;
      current.prompt = addMarks(current, current.prompt);
    } else if (line.trim()) {
      preamble.push(line);
    }
  }

  if (!parsed.length) {
    const blocks = text
      .split(/\n\s*\n/)
      .map((part) => part.trim())
      .filter(Boolean);
    return blocks.map((prompt, index) => ({
      label: String(index + 1),
      prompt,
      source: '',
      question_type: 'long',
      marks: 1,
      options: [],
      criteria: [],
    }));
  }

  if (preamble.length) {
    parsed[0].source = [preamble.join('\n'), parsed[0].source].filter(Boolean).join('\n\n');
  }
  return parsed;
}

export function normalizeQuestionRowsForUpsert(
  assessmentId: string,
  questions: ParsedQuestion[],
  makeId: () => string = () => crypto.randomUUID(),
) {
  const idMap = new Map<string, string>();
  const allocated = questions.map((question) => {
    const resolvedId = question.id || makeId();
    if (question.id) idMap.set(String(question.id), resolvedId);
    if (question.client_id) idMap.set(String(question.client_id), resolvedId);
    return { question, resolvedId };
  });

  return allocated.map(({ question, resolvedId }, index) => {
    const gradable = isGradableQuestion(question);
    const defaultLabel =
      question.question_type === 'section'
        ? `Section ${index + 1}`
        : question.question_type === 'content'
          ? ''
          : String(index + 1);
    const rawParent = String(question.parent_id || '').trim();
    const resolvedParentId = rawParent ? idMap.get(rawParent) || rawParent : '';
    return {
      id: resolvedId,
      assessment_id: assessmentId,
      position: index,
      parent_id: resolvedParentId,
      subpart_style: question.subpart_style === 'roman' ? 'roman' : 'alpha',
      label: question.label !== undefined ? question.label : defaultLabel,
      prompt: question.prompt.trim(),
      source: question.source || '',
      image_data_url: question.image_data_url || '',
      media_caption: question.media_caption || '',
      video_data_url: question.video_data_url || '',
      youtube_url: question.youtube_url || '',
      youtube_start: Math.max(0, Number(question.youtube_start || 0) || 0),
      youtube_end: Math.max(0, Number(question.youtube_end || 0) || 0),
      geogebra_config: question.geogebra_config || '',
      graph_config: question.graph_config || '',
      split_stimulus: Boolean(question.split_stimulus),
      proof_mode: Boolean(question.proof_mode),
      bloom_level: String(question.bloom_level || ''),
      reference_files: Array.isArray(question.reference_files) ? question.reference_files : [],
      question_type: question.question_type || 'long',
      options: gradable ? question.options || [] : [],
      marks: gradable ? Number(question.marks || 0) : 0,
    };
  });
}

export function answerMatchesKey(question: {
  answer_key?: string | null;
  answer?: unknown;
  question_type?: string;
}): boolean | null {
  if (!question.answer_key?.trim()) return null;
  const answer = question.answer;
  const key = question.answer_key.trim();
  if (
    question.question_type === 'multiple_choice' ||
    question.question_type === 'true_false' ||
    question.question_type === 'fill_blank'
  ) {
    return String(answer ?? '').trim().toLocaleLowerCase() === key.toLocaleLowerCase();
  }
  if (question.question_type === 'numeric') {
    const actual = Number(answer);
    const expected = Number(key);
    return Number.isFinite(actual) && Number.isFinite(expected) && Math.abs(actual - expected) < 0.000001;
  }
  if (question.question_type === 'multiple_select') {
    const expected = key.startsWith('[')
      ? (() => {
          try {
            return JSON.parse(key);
          } catch {
            return [];
          }
        })()
      : key
          .split(/[;|]/)
          .map((item) => item.trim())
          .filter(Boolean);
    const actual = Array.isArray(answer) ? answer : [];
    return (
      expected.length > 0 &&
      expected.map(String).sort().join('\u0000').toLocaleLowerCase() ===
        actual.map(String).sort().join('\u0000').toLocaleLowerCase()
    );
  }
  return null;
}

export function buildAssessmentSavePayload(params: {
  ownerId: string;
  practiceOnly: boolean;
  form: Record<string, unknown>;
}) {
  const { ownerId, practiceOnly, form } = params;
  const multipleAttempts = practiceOnly ? true : Boolean(form.multiple_attempts);
  const attemptLimit = practiceOnly
    ? 0
    : multipleAttempts
      ? Number(form.attempt_limit ?? 0)
      : 1;

  return {
    owner_id: ownerId,
    subject_id: practiceOnly ? null : form.subject_id || null,
    sub_subject_id: practiceOnly ? null : form.sub_subject_id || null,
    topic_id: practiceOnly ? null : form.topic_id || null,
    subject_label: practiceOnly ? String(form.subject_label || '').trim() : '',
    title: String(form.title || '').trim(),
    topic: String(form.topic || ''),
    grade: String(form.grade || ''),
    instructions: String(form.instructions || ''),
    duration_minutes: (() => {
      if (form.is_untimed) return 0;
      const n = Number(form.duration_minutes);
      return Number.isFinite(n) && n >= 0 ? Math.min(600, Math.round(n)) : 60;
    })(),
    status: String(form.status || 'draft'),
    practice_only: practiceOnly,
    multiple_attempts: multipleAttempts,
    attempt_limit: attemptLimit,
    resume_allowed: practiceOnly ? true : Boolean(form.resume_allowed),
    auto_submit: Boolean(form.auto_submit),
    results_published: practiceOnly ? false : Boolean(form.results_published),
    reveal_responses: practiceOnly ? false : Boolean(form.reveal_responses),
    reveal_marks: practiceOnly ? false : Boolean(form.reveal_marks),
    reveal_feedback: practiceOnly ? false : Boolean(form.reveal_feedback),
    allow_peer_viewing: Boolean(form.allow_peer_viewing),
    allow_peer_grading: Boolean(form.allow_peer_grading),
    peer_anonymize: form.peer_anonymize === undefined ? true : Boolean(form.peer_anonymize),
    delivery_mode: practiceOnly ? 'browser' : String(form.delivery_mode || 'browser'),
    lockdown_url: practiceOnly ? null : safeLockdownUrl(String(form.lockdown_url || '')) || null,
    seb_browser_exam_key: practiceOnly ? '' : String(form.seb_browser_exam_key || '').trim(),
    seb_config_key_hash: practiceOnly ? '' : String(form.seb_config_key_hash || '').trim(),
    seb_require_hash: practiceOnly ? false : Boolean(form.seb_require_hash),
    seb_quit_password: practiceOnly ? '' : String(form.seb_quit_password || ''),
    seb_allow_browser: practiceOnly
      ? false
      : Boolean(form.seb_allow_browser ?? form.seb_allow_standard_browser),
    exam_stakes: String(form.exam_stakes || 'FA'),
    weight_percent: Math.max(0, Math.min(100, Number(form.weight_percent ?? 100))),
    scheduled_start_at: form.scheduled_start_at ? String(form.scheduled_start_at) : null,
    seal_until_start: practiceOnly ? false : Boolean(form.seal_until_start),
    reference_files: Array.isArray(form.reference_files) ? form.reference_files : [],
    global_context: String(form.global_context || '').trim(),
    ib_programme: String(form.ib_programme || 'MYP 4–5'),
    school_profile: String(form.school_profile || '').trim(),
    focus_lock_enabled: practiceOnly ? false : form.focus_lock_enabled === undefined ? true : Boolean(form.focus_lock_enabled),
    max_focus_warnings: Math.max(1, Math.min(20, Number(form.max_focus_warnings ?? 3))),
    block_clipboard: practiceOnly ? false : form.block_clipboard === undefined ? true : Boolean(form.block_clipboard),
  };
}

export type AttemptLifecycleState = 'joined' | 'in_progress' | 'paused' | 'time_up' | 'submitted';

export function computeAttemptLifecycleState(
  attempt: {
    status?: string | null;
    ends_at?: string | null;
    endsAt?: string | null;
    is_paused?: boolean | null;
    isPaused?: boolean | null;
    is_untimed?: boolean | null;
    isUntimed?: boolean | null;
    duration_minutes?: number | null;
  } | null | undefined,
  nowMs: number = Date.now(),
): AttemptLifecycleState {
  if (!attempt) return 'joined';
  if (attempt.status === 'submitted') return 'submitted';
  if (attempt.status === 'joined') return 'joined';
  if (Boolean(attempt.is_paused ?? attempt.isPaused)) return 'paused';
  if (Boolean(attempt.is_untimed ?? attempt.isUntimed) || attempt.duration_minutes === 0) {
    return 'in_progress';
  }
  const endsRaw = attempt.ends_at ?? attempt.endsAt ?? '';
  const endsMs = endsRaw ? new Date(endsRaw).getTime() : NaN;
  if (Number.isFinite(endsMs) && endsMs <= nowMs) {
    return 'time_up';
  }
  return 'in_progress';
}

export function computeExtendedDeadline(endsAt: string | Date, nowMs: number, extraMinutes: number): Date {
  const baseMs = Math.max(nowMs, new Date(endsAt).getTime() || 0);
  const clampedMins = Math.max(1, Math.min(120, Math.round(Number(extraMinutes) || 0)));
  return new Date(baseMs + clampedMins * 60000);
}

export function cleanSingleQuestionFeedback(text = ''): string {
  return String(text || '')
    .replace(/\b(this|the)\s+(whole\s+)?assessment\s+asks\b/gi, 'this question asks')
    .replace(/\bacross\s+this\s+assessment\b/gi, 'in this answer')
    .replace(/\bin\s+this\s+(test|paper)\s+overall\b/gi, 'in this response')
    .replace(/\b(Feed Up|Feed Back|Feed Forward)\s*:\s*/gi, '')
    .trim();
}

/* ---------- Horizontal Grading Matrix & Safe CSV Export ---------- */

export interface MatrixCell {
  questionId: string;
  label: string;
  maxMarks: number;
  marksAwarded: number | null;
  status: 'graded' | 'answered' | 'blank' | 'not_assigned';
  answer: unknown;
  feedback: string;
  flagged: boolean;
  criterionMarks: Record<string, number>;
  peerReviewCount?: number;
  peerAvgMarks?: number | null;
}

export interface MatrixRow {
  attemptId: string;
  studentId: string;
  studentName: string;
  status: string;
  startedAt: string;
  submittedAt: string | null;
  endsAt: string;
  extraTimeMinutes: number;
  isPublished: boolean;
  totalAwarded: number;
  maxMarks: number;
  percent: number;
  gradedCount: number;
  assignedCount: number;
  cells: MatrixCell[];
}

export function buildGradingMatrix(params: {
  assessment: { results_published?: boolean } | null | undefined;
  questions: Array<any>;
  attempts: Array<any>;
  responses: Array<any>;
  grades?: Array<any>;
  peerReviews?: Array<any>;
}): { questions: Array<any>; rows: MatrixRow[] } {
  const { assessment, questions, attempts, responses, grades = [], peerReviews = [] } = params;
  const sortedQuestions = [...questions]
    .filter((q) => isGradableQuestion(q))
    .sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));

  const rows: MatrixRow[] = attempts
    .filter((attempt) => attempt.status !== 'joined')
    .map((attempt) => {
    const assignedSet = Array.isArray(attempt.question_ids) ? new Set<string>(attempt.question_ids) : null;
    let totalAwarded = 0;
    let maxMarks = 0;
    let gradedCount = 0;
    let assignedCount = 0;

    const cells: MatrixCell[] = sortedQuestions.map((question, idx) => {
      const label = String(question.label || idx + 1);
      const qMax = Number(question.marks ?? 0);
      if (assignedSet && !assignedSet.has(question.id)) {
        return {
          questionId: question.id,
          label,
          maxMarks: qMax,
          marksAwarded: null,
          status: 'not_assigned',
          answer: null,
          feedback: '',
          flagged: false,
          criterionMarks: {},
          peerReviewCount: 0,
          peerAvgMarks: null,
        };
      }

      assignedCount += 1;
      maxMarks += qMax;

      const resp = responses.find((r) => r.attempt_id === attempt.id && r.question_id === question.id);
      const gradeRow = grades.find((g) => g.attempt_id === attempt.id && g.question_id === question.id);
      const cellPeers = peerReviews.filter((p) => p.attempt_id === attempt.id && p.question_id === question.id);

      const rawMarks =
        gradeRow?.marks_awarded != null
          ? Number(gradeRow.marks_awarded)
          : resp?.marks_awarded != null
            ? Number(resp.marks_awarded)
            : null;

      const criterionMarks = (gradeRow?.criterion_marks ?? resp?.criterion_marks ?? {}) as Record<string, number>;
      const feedback = String(gradeRow?.feedback ?? resp?.feedback ?? '');
      const answer = resp?.answer ?? null;
      const answered = hasNonEmptyAnswer(answer);
      const isGraded = rawMarks !== null && Number.isFinite(rawMarks);

      if (isGraded) {
        totalAwarded += rawMarks;
        gradedCount += 1;
      }

      const peerAvgMarks = cellPeers.length
        ? Number((cellPeers.reduce((s, p) => s + Number(p.marks_awarded || 0), 0) / cellPeers.length).toFixed(2))
        : null;

      const status: MatrixCell['status'] = isGraded ? 'graded' : answered ? 'answered' : 'blank';

      return {
        questionId: question.id,
        label,
        maxMarks: qMax,
        marksAwarded: isGraded ? rawMarks : null,
        status,
        answer,
        feedback,
        flagged: Boolean(resp?.flagged),
        criterionMarks,
        peerReviewCount: cellPeers.length,
        peerAvgMarks,
      };
    });

    const isPublished =
      attempt.result_visibility_override === 'published' ||
      (attempt.result_visibility_override !== 'hidden' && Boolean(assessment?.results_published));

    const percent = maxMarks > 0 ? Math.round((totalAwarded / maxMarks) * 100) : 0;

    return {
      attemptId: attempt.id,
      studentId: attempt.student_id,
      studentName: attempt.student?.display_name || 'Student',
      status: attempt.status || 'in_progress',
      startedAt: attempt.started_at || '',
      submittedAt: attempt.submitted_at || null,
      endsAt: attempt.ends_at || '',
      extraTimeMinutes: Number(attempt.extra_time_minutes ?? 0),
      isPublished,
      totalAwarded: Number(totalAwarded.toFixed(2)),
      maxMarks: Number(maxMarks.toFixed(2)),
      percent,
      gradedCount,
      assignedCount,
      cells,
    };
  });

  return { questions: sortedQuestions, rows };
}

export function sanitizeCsvCell(value: unknown): string {
  const raw = value == null ? '' : String(value);
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? "'" + raw : raw;
  return '"' + neutralized.replace(/"/g, '""') + '"';
}

export function buildResponsesCsv(params: {
  assessmentTitle: string;
  questions: Array<any>;
  attempts: Array<any>;
  responses: Array<any>;
  grades?: Array<any>;
  includeMarks?: boolean;
}): string {
  const { assessmentTitle, questions, attempts, responses, grades = [], includeMarks = true } = params;
  const sortedQuestions = [...questions]
    .filter((q) => isGradableQuestion(q))
    .sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));

  const header = [
    'Student',
    'Assessment',
    'Submitted at',
    'Question',
    'Question text',
    'Response',
    ...(includeMarks ? ['Marks awarded', 'Marks awarded (hundredths)', 'Maximum marks', 'Feedback', 'Audit overrides'] : []),
  ];

  const rows: unknown[][] = [header];

  for (const attempt of attempts) {
    if (attempt.status === 'joined') continue;
    const visibleQs = sortedQuestions.filter(
      (q) => !Array.isArray(attempt.question_ids) || attempt.question_ids.includes(q.id),
    );
    for (let idx = 0; idx < visibleQs.length; idx += 1) {
      const question = visibleQs[idx];
      const resp = responses.find((r) => r.attempt_id === attempt.id && r.question_id === question.id);
      const gradeRow = grades.find((g) => g.attempt_id === attempt.id && g.question_id === question.id);
      const marksAwarded =
        gradeRow?.marks_awarded != null
          ? gradeRow.marks_awarded
          : resp?.marks_awarded != null
            ? resp.marks_awarded
            : '';
      const feedback = gradeRow?.feedback ?? resp?.feedback ?? '';
      const overrides = resp?.audit_overrides ?? gradeRow?.audit_overrides ?? {};
      const overrideText =
        overrides && typeof overrides === 'object'
          ? Object.entries(overrides as Record<string, any>)
              .map(([criterionId, entry]) =>
                [
                  `${criterionId}=${entry?.awarded ?? ''}`,
                  entry?.justification ? String(entry.justification) : '',
                ]
                  .filter(Boolean)
                  .join(': '),
              )
              .join(' | ')
          : '';
      const marksHundredths =
        marksAwarded === '' || !Number.isFinite(Number(marksAwarded)) ? '' : Math.round(Number(marksAwarded) * 100);

      rows.push([
        attempt.student?.display_name || 'Student',
        assessmentTitle || '',
        attempt.submitted_at || '',
        question.label || String((question.position ?? idx) + 1),
        question.prompt || '',
        answerText(resp?.answer),
        ...(includeMarks ? [marksAwarded, marksHundredths, question.marks ?? 0, feedback, overrideText] : []),
      ]);
    }
  }

  return rows.map((row) => row.map(sanitizeCsvCell).join(',')).join('\r\n');
}

/* ---------- Zero-Trust Exam Helpers & Bulk Export ---------- */

export function sanitizeQuestionForStudent<T extends Record<string, any>>(question: T) {
  const {
    answer_key: _ak,
    answerKey: _akCamel,
    explanation: _exp,
    ...safe
  } = question;
  return safe;
}

export function gradeObjectiveResponse(params: {
  questionType?: string;
  answerKey?: string | null;
  answer: unknown;
  maxMarks: number;
}): { autoGraded: boolean; isCorrect: boolean | null; marksAwarded: number | null } {
  const maxMarks = Math.max(0, Number(params.maxMarks || 0));
  const outcome = answerMatchesKey({
    question_type: params.questionType,
    answer_key: params.answerKey,
    answer: params.answer,
  });
  if (outcome === null) {
    return { autoGraded: false, isCorrect: null, marksAwarded: null };
  }
  return {
    autoGraded: true,
    isCorrect: outcome,
    marksAwarded: outcome ? maxMarks : 0,
  };
}

export interface BulkExportPaperItem {
  paper: Record<string, any>;
  questions: Array<Record<string, any>>;
  totalMarks: number;
  questionCount: number;
}

export function prepareBulkExportPapers(
  items: Array<{ paper: Record<string, any>; questions: Array<Record<string, any>> }>,
): BulkExportPaperItem[] {
  return items.map(({ paper, questions }) => {
    const sorted = [...(questions || [])].sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));
    const gradables = sorted.filter((q) => isGradableQuestion(q));
    const totalMarks = gradables.reduce((sum, q) => sum + Number(q.marks || 0), 0);
    return {
      paper,
      questions: sorted,
      totalMarks: Number(totalMarks.toFixed(2)),
      questionCount: gradables.length,
    };
  });
}

/* ---------- Scheduled Start Redaction, Section Tabs, Connectivity & Debounce ---------- */

export function formatCountdownHms(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function shouldSealExamBundle(params: {
  sealUntilStart?: boolean;
  attemptStatus?: string | null;
}): boolean {
  return Boolean(params.sealUntilStart) && String(params.attemptStatus || '').toLowerCase() === 'joined';
}

export function redactPreviewForScheduledTest<T extends Record<string, any>>(
  preview: T,
  nowMs: number = Date.now(),
  opts: { sealed?: boolean } = {},
): T & {
  is_scheduled_locked: boolean;
  starts_in_seconds: number;
  questions_concealed: boolean;
  sealed: boolean;
  seal_until_start: boolean;
} {
  const rawStart = preview?.scheduled_start_at ?? preview?.scheduledStartAt ?? null;
  const startMs = rawStart ? new Date(rawStart).getTime() : NaN;
  const locked = Number.isFinite(startMs) && startMs > nowMs;
  const startsInSeconds = locked ? Math.max(0, Math.ceil((startMs - nowMs) / 1000)) : 0;
  const sealUntilStart = Boolean(preview?.seal_until_start ?? preview?.sealUntilStart);
  const sealed = Boolean(opts.sealed ?? sealUntilStart);

  if (!locked && !sealed) {
    return {
      ...preview,
      is_scheduled_locked: false,
      starts_in_seconds: 0,
      questions_concealed: false,
      sealed: false,
      seal_until_start: false,
    };
  }

  return {
    ...preview,
    question_count: null,
    total_marks: null,
    instructions: '',
    is_scheduled_locked: locked,
    starts_in_seconds: startsInSeconds,
    questions_concealed: true,
    sealed,
    seal_until_start: sealUntilStart,
  };
}

export interface PaperSectionTab {
  id: string;
  label: string;
  title: string;
  tba: string;
  sectionNumber: number;
  firstIndex: number;
  itemIndices: number[];
  gradableCount: number;
  totalMarks: number;
}

function toLowerRomanNumeral(num: number): string {
  const table: Array<[number, string]> = [
    [10, 'x'],
    [9, 'ix'],
    [5, 'v'],
    [4, 'iv'],
    [1, 'i'],
  ];
  let n = Math.max(1, Math.floor(num));
  let out = '';
  for (const [val, sym] of table) {
    while (n >= val) {
      out += sym;
      n -= val;
    }
  }
  return out;
}

function toAlphaSubLabel(num: number): string {
  const idx = Math.max(1, Math.floor(num)) - 1;
  if (idx < 26) return String.fromCharCode(97 + idx);
  return `z${idx - 25}`;
}

export function computeHierarchicalQuestionLabels<T extends Record<string, any>>(
  questions: Array<T>,
  options: { preserveCustomNonNumeric?: boolean } = {},
): Array<T & { label: string }> {
  const items = Array.isArray(questions) ? questions : [];
  const hasSections = items.some((q) => String(q?.question_type || q?.questionType) === 'section');

  let sectionIdx = 0;
  let qInSection = 0;
  let sawItemsBeforeSection = false;
  const parentBaseLabelByKey = new Map<string, string>();
  const subpartCountsByParent = new Map<string, number>();

  return items.map((q) => {
    const qType = String(q?.question_type || q?.questionType || 'long');
    const selfKeys = [q?.id, q?.client_id].map((v) => String(v || '').trim()).filter(Boolean);

    if (qType === 'section') {
      sectionIdx = sawItemsBeforeSection && sectionIdx === 0 ? 2 : sectionIdx + 1;
      qInSection = 0;
      const rawLabel = String(q?.label || '').trim();
      const label =
        options.preserveCustomNonNumeric && rawLabel && !/^section\s*\d+$/i.test(rawLabel)
          ? rawLabel
          : `Section ${sectionIdx}`;
      return { ...q, label };
    }
    if (qType === 'content') {
      if (sectionIdx === 0) sawItemsBeforeSection = true;
      const rawLabel = String(q?.label || '').trim();
      const label = rawLabel || (sectionIdx > 0 ? `${sectionIdx}.Info` : 'Source');
      return { ...q, label };
    }

    if (sectionIdx === 0) sawItemsBeforeSection = true;
    const parentKey = String(q?.parent_id || q?.parentId || '').trim();
    if (parentKey && parentBaseLabelByKey.has(parentKey)) {
      const parentBase = parentBaseLabelByKey.get(parentKey)!;
      const count = (subpartCountsByParent.get(parentKey) || 0) + 1;
      subpartCountsByParent.set(parentKey, count);
      const style = String(q?.subpart_style || q?.subpartStyle || 'alpha');
      const suffix = style === 'roman' ? `(${toLowerRomanNumeral(count)})` : toAlphaSubLabel(count);
      const nextLabel = `${parentBase}${suffix}`;
      for (const k of selfKeys) parentBaseLabelByKey.set(k, nextLabel);
      return { ...q, label: nextLabel };
    }

    qInSection += 1;
    const effectiveSection = sectionIdx > 0 ? sectionIdx : 1;
    const nextLabel = hasSections ? `${effectiveSection}.${qInSection}` : `${qInSection}`;
    for (const k of selfKeys) parentBaseLabelByKey.set(k, nextLabel);
    return { ...q, label: nextLabel };
  });
}

export function computeRolledUpQuestionMarks(questions: Array<Record<string, any>>, index: number): {
  ownMarks: number;
  rolledUpMarks: number;
  childCount: number;
} {
  const items = Array.isArray(questions) ? questions : [];
  const item = items[index];
  if (!item || !isGradableQuestion(item)) return { ownMarks: 0, rolledUpMarks: 0, childCount: 0 };
  const keys = new Set([item.id, item.client_id].map((v) => String(v || '').trim()).filter(Boolean));
  if (!keys.size) {
    const m = Math.max(0, Number(item.marks || 0));
    return { ownMarks: m, rolledUpMarks: m, childCount: 0 };
  }
  const children = items.filter((q) => {
    const pid = String(q?.parent_id || q?.parentId || '').trim();
    return pid && keys.has(pid) && isGradableQuestion(q);
  });
  const ownMarks = Math.max(0, Number(item.marks || 0));
  if (!children.length) {
    return { ownMarks, rolledUpMarks: ownMarks, childCount: 0 };
  }
  const childSum = children.reduce((sum, c) => sum + Math.max(0, Number(c.marks || 0)), 0);
  return {
    ownMarks,
    rolledUpMarks: Number((ownMarks + childSum).toFixed(2)),
    childCount: children.length,
  };
}

export function extractPaperSections(questions: Array<Record<string, any>>): PaperSectionTab[] {
  const items = Array.isArray(questions) ? questions : [];
  if (!items.length) return [];

  const hasSectionRow = items.some((q) => String(q?.question_type || q?.questionType) === 'section');
  if (!hasSectionRow) {
    return [
      {
        id: 'sec-all',
        label: 'Section 1',
        title: 'Main Paper',
        tba: '',
        sectionNumber: 1,
        firstIndex: 0,
        itemIndices: items.map((_, idx) => idx),
        gradableCount: items.filter((q) => isGradableQuestion(q)).length,
        totalMarks: items.reduce((s, q) => s + (isGradableQuestion(q) ? Number(q.marks || 0) : 0), 0),
      },
    ];
  }

  const tabs: PaperSectionTab[] = [];
  let current: PaperSectionTab | null = null;

  items.forEach((q, idx) => {
    const qType = String(q?.question_type || q?.questionType || 'long');
    if (qType === 'section') {
      const secNum = tabs.length + 1;
      const rawLabel = String(q.label || '').trim();
      const resolvedLabel = rawLabel && !/^section\s*\d+$/i.test(rawLabel) ? rawLabel : `Section ${secNum}`;
      current = {
        id: String(q.id || `sec-${idx}`),
        label: resolvedLabel,
        title: String(q.prompt || resolvedLabel).slice(0, 80),
        tba: String(q.source || '').trim(),
        sectionNumber: secNum,
        firstIndex: idx,
        itemIndices: [idx],
        gradableCount: 0,
        totalMarks: 0,
      };
      tabs.push(current);
      return;
    }

    if (!current) {
      current = {
        id: 'sec-intro',
        label: 'Section 1',
        title: 'Opening Questions',
        tba: '',
        sectionNumber: 1,
        firstIndex: idx,
        itemIndices: [],
        gradableCount: 0,
        totalMarks: 0,
      };
      tabs.push(current);
    }
    current.itemIndices.push(idx);
    if (isGradableQuestion({ question_type: qType })) {
      current.gradableCount += 1;
      current.totalMarks += Number(q.marks || 0);
    }
  });

  return tabs;
}

export interface PaperQuestionSubtab {
  index: number;
  id: string;
  label: string;
  shortLabel: string;
  sectionId: string;
  sectionNumber: number;
  questionNumber: number;
  questionType: string;
  marks: number;
  gradable: boolean;
}

export function computeSectionQuestionSubtabs(
  questions: Array<Record<string, any>>,
  activeSectionId?: string,
): {
  sections: PaperSectionTab[];
  activeSection: PaperSectionTab | null;
  subtabs: PaperQuestionSubtab[];
} {
  const items = Array.isArray(questions) ? questions : [];
  const sections = extractPaperSections(items);
  if (!sections.length) {
    return { sections: [], activeSection: null, subtabs: [] };
  }
  const activeSection =
    (activeSectionId && activeSectionId !== 'all'
      ? sections.find((s) => s.id === activeSectionId)
      : undefined) || sections[0];

  const subtabs: PaperQuestionSubtab[] = [];
  let qCounter = 0;
  let contentCounter = 0;

  for (const idx of activeSection.itemIndices) {
    const item = items[idx];
    if (!item) continue;
    const qType = String(item.question_type || item.questionType || 'long');
    if (qType === 'section') continue;
    const gradable = isGradableQuestion({ question_type: qType });
    if (gradable) {
      qCounter += 1;
      const code = `${activeSection.sectionNumber}.${qCounter}`;
      subtabs.push({
        index: idx,
        id: String(item.id || item.client_id || `idx-${idx}`),
        label: code,
        shortLabel: `Q ${code}`,
        sectionId: activeSection.id,
        sectionNumber: activeSection.sectionNumber,
        questionNumber: qCounter,
        questionType: qType,
        marks: Number(item.marks || 0),
        gradable: true,
      });
    } else {
      contentCounter += 1;
      const code = `${activeSection.sectionNumber}.Info${contentCounter > 1 ? contentCounter : ''}`;
      subtabs.push({
        index: idx,
        id: String(item.id || item.client_id || `idx-${idx}`),
        label: code,
        shortLabel: code,
        sectionId: activeSection.id,
        sectionNumber: activeSection.sectionNumber,
        questionNumber: 0,
        questionType: qType,
        marks: 0,
        gradable: false,
      });
    }
  }

  return { sections, activeSection, subtabs };
}

export type ExamConnectivityLabel = 'Online' | 'Offline' | 'Syncing';

export function computeExamConnectivityState(params: {
  online: boolean;
  saving: boolean;
  dirtyCount: number;
  isFrozen?: boolean;
}): { label: ExamConnectivityLabel; detail: string; statusClass: 'online' | 'offline' | 'syncing' } {
  if (!params.online) {
    return {
      label: 'Offline',
      detail: params.dirtyCount > 0 ? `${params.dirtyCount} change(s) queued locally` : 'Working offline — queued safely',
      statusClass: 'offline',
    };
  }
  if (params.saving || (params.dirtyCount > 0 && !params.isFrozen)) {
    return {
      label: 'Syncing',
      detail: params.saving ? 'Saving responses to cloud…' : 'Preparing auto-save…',
      statusClass: 'syncing',
    };
  }
  return {
    label: 'Online',
    detail: params.isFrozen ? 'All answers synced (time up)' : 'All changes synced',
    statusClass: 'online',
  };
}

export function computeWeightedPaperScore(params: {
  awarded: number;
  max: number;
  weightPercent?: number | null;
}): { rawPercent: number; weightedContribution: number; weightPercent: number } {
  const max = Math.max(0, Number(params.max || 0));
  const awarded = Math.max(0, Number(params.awarded || 0));
  const weightPercent = Math.max(0, Math.min(100, Number(params.weightPercent ?? 100)));
  const rawPercent = max > 0 ? Number(((awarded / max) * 100).toFixed(2)) : 0;
  const weightedContribution = Number(((rawPercent * weightPercent) / 100).toFixed(2));
  return { rawPercent, weightedContribution, weightPercent };
}

export function createDebouncedTask(fn: () => void | Promise<void>, delayMs = 1200) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    schedule() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void fn();
      }, delayMs);
    },
    flush() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      return fn();
    },
    cancel() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
    isPending() {
      return timer !== null;
    },
  };
}

export function composeMixedAccessCode(paperCode: string, studentCode: string): string {
  const p = String(paperCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const s = String(studentCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (!p) return s;
  if (!s) return p;
  return `${p}-${s}`;
}

export function parseMixedAccessCode(rawInput: string): {
  paperCode: string;
  studentCode: string;
  isMixed: boolean;
} {
  const cleaned = String(rawInput || '')
    .trim()
    .toUpperCase()
    .replace(/[\s_]+/g, '-')
    .replace(/--+/g, '--');
  if (!cleaned) return { paperCode: '', studentCode: '', isMixed: false };

  const parts = cleaned.split(/--|-/).filter(Boolean);
  if (parts.length >= 2) {
    const isStudentToken = (token: string) => /^S[A-Z0-9]{4,8}$/.test(token);
    if (isStudentToken(parts[0]) && !isStudentToken(parts[1])) {
      return { paperCode: parts[1], studentCode: parts[0], isMixed: true };
    }
    return { paperCode: parts[0], studentCode: parts[1], isMixed: true };
  }

  return { paperCode: parts[0] || '', studentCode: '', isMixed: false };
}

export interface RecentProgressPoint {
  attemptId: string;
  title: string;
  shortTitle: string;
  code: string;
  earnedMarks: number;
  totalMarks: number;
  percent: number;
  dateLabel: string;
  timestampMs: number;
}

export function buildRecentProgressPoints(
  attempts: Array<Record<string, any>>,
  maxPoints = 10,
): RecentProgressPoint[] {
  const rows = Array.isArray(attempts) ? attempts : [];
  const points: RecentProgressPoint[] = [];

  for (const att of rows) {
    if (!att || att.status !== 'submitted') continue;
    const assessment = att.assessment || {};
    const isPractice = Boolean(assessment.practice_only);
    const published =
      isPractice ||
      att.result_visibility_override === 'published' ||
      (att.result_visibility_override !== 'hidden' && Boolean(assessment.results_published));
    if (!published || att.scores_visible === false) continue;

    const totalMarks = Number(att.total_marks ?? 0);
    const earnedMarks = Number(att.earned_marks ?? 0);
    if (!Number.isFinite(totalMarks) || totalMarks <= 0) continue;

    const computedPercent =
      att.score_percent != null && Number.isFinite(Number(att.score_percent))
        ? Math.max(0, Math.min(100, Math.round(Number(att.score_percent))))
        : Math.max(0, Math.min(100, Math.round((Math.max(0, earnedMarks) / totalMarks) * 100)));

    const rawDate = att.submitted_at || att.ended_at || att.started_at || att.joined_at;
    const ts = rawDate ? new Date(rawDate).getTime() : 0;
    const title = String(assessment.title || 'Assessment').trim();
    const shortTitle = title.length > 14 ? `${title.slice(0, 12)}…` : title;
    const dateLabel = ts
      ? new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      : 'Recent';

    points.push({
      attemptId: String(att.id || ''),
      title,
      shortTitle,
      code: String(assessment.code || ''),
      earnedMarks: Math.round(Math.max(0, earnedMarks) * 10) / 10,
      totalMarks: Math.round(totalMarks * 10) / 10,
      percent: computedPercent,
      dateLabel,
      timestampMs: Number.isFinite(ts) ? ts : 0,
    });
  }

  points.sort((a, b) => a.timestampMs - b.timestampMs);
  return points.slice(-Math.max(1, maxPoints));
}

export function shouldShowStrictTimeUpScreen(params: {
  seconds: number;
  submitted: boolean;
  autoSubmit?: boolean;
}): boolean {
  return Number(params.seconds) <= 0 && !params.submitted && !params.autoSubmit;
}

export type AdaptiveDebateRigor = 'accessible' | 'balanced' | 'rigorous';

export function computeAdaptiveDebateState(
  roundScores: Array<{ claim?: number; evidence?: number; rebuttal?: number }>,
): {
  avgScore: number;
  rigor: AdaptiveDebateRigor;
  label: string;
} {
  const valid = (Array.isArray(roundScores) ? roundScores : []).filter(
    (r) =>
      r &&
      (Number.isFinite(Number(r.claim)) ||
        Number.isFinite(Number(r.evidence)) ||
        Number.isFinite(Number(r.rebuttal))),
  );
  if (!valid.length) {
    return { avgScore: 0, rigor: 'balanced', label: 'Balanced · Diagnostic Round' };
  }
  const latest = valid.slice(-3);
  const perRound = latest.map((r) => {
    const c = Math.max(0, Math.min(10, Number(r.claim ?? 5)));
    const e = Math.max(0, Math.min(10, Number(r.evidence ?? 5)));
    const reb = Math.max(0, Math.min(10, Number(r.rebuttal ?? 5)));
    return (c + e + reb) / 3;
  });
  const avgScore = Math.round((perRound.reduce((s, v) => s + v, 0) / perRound.length) * 10) / 10;

  if (avgScore >= 7.5) {
    return { avgScore, rigor: 'rigorous', label: 'Chief Examiner Counter · Band 7 Rigor' };
  }
  if (avgScore < 4.5) {
    return { avgScore, rigor: 'accessible', label: 'Scaffolded Coaching · Guided Counter' };
  }
  return { avgScore, rigor: 'balanced', label: 'Balanced Debate Sparring' };
}

/* ---------- Confidence Betting & Panic / Hesitation Heatmap ---------- */

export const CONFIDENCE_BET_TIERS = [10, 25, 50, 75, 100] as const;

export interface ConfidenceBetOutcome {
  wager: number;
  outcome: 'won' | 'partial' | 'lost' | 'pending' | 'none';
  netPoints: number;
  badgeText: string;
}

export function normalizeConfidenceWager(value: unknown): number | null {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.max(10, Math.min(100, Math.round(num)));
}

export function computeConfidenceBettingOutcome(params: {
  wager?: number | null;
  marksAwarded?: number | null;
  maxMarks?: number | null;
}): ConfidenceBetOutcome {
  const wager = normalizeConfidenceWager(params.wager);
  if (!wager) {
    return { wager: 0, outcome: 'none', netPoints: 0, badgeText: '' };
  }
  const max = Math.max(0, Number(params.maxMarks ?? 0));
  if (params.marksAwarded == null || !Number.isFinite(Number(params.marksAwarded)) || max <= 0) {
    return { wager, outcome: 'pending', netPoints: 0, badgeText: `Wagered ${wager} pts (Pending)` };
  }
  const awarded = Math.max(0, Number(params.marksAwarded));
  const ratio = awarded / max;
  if (ratio >= 0.75) {
    return { wager, outcome: 'won', netPoints: wager, badgeText: `+${wager} pts (2x Won)` };
  }
  if (ratio >= 0.5) {
    return { wager, outcome: 'partial', netPoints: 0, badgeText: `0 pts (Push · ${wager} returned)` };
  }
  return { wager, outcome: 'lost', netPoints: -wager, badgeText: `-${wager} pts (Wager Lost)` };
}

export function summarizeConfidenceBetting(
  items: Array<{ confidence_wager?: number | null; marks_awarded?: number | null; marks?: number | null }>,
) {
  let totalWagered = 0;
  let netPoints = 0;
  let wins = 0;
  let pushes = 0;
  let losses = 0;
  let pending = 0;

  for (const item of items || []) {
    const res = computeConfidenceBettingOutcome({
      wager: item?.confidence_wager,
      marksAwarded: item?.marks_awarded,
      maxMarks: item?.marks,
    });
    if (res.outcome === 'none') continue;
    totalWagered += res.wager;
    if (res.outcome === 'won') {
      wins += 1;
      netPoints += res.netPoints;
    } else if (res.outcome === 'partial') {
      pushes += 1;
    } else if (res.outcome === 'lost') {
      losses += 1;
      netPoints += res.netPoints;
    } else {
      pending += 1;
    }
  }

  return { totalWagered, netPoints, wins, pushes, losses, pending };
}

export interface QuestionTelemetry {
  hoverMs: number;
  focusMs: number;
  backspaces: number;
  edits: number;
}

export function normalizeQuestionTelemetry(raw: unknown): QuestionTelemetry {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const clampInt = (v: unknown, max: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.min(max, Math.round(n)) : 0;
  };
  return {
    hoverMs: clampInt(src.hoverMs ?? src.hover_ms, 86_400_000),
    focusMs: clampInt(src.focusMs ?? src.focus_ms, 86_400_000),
    backspaces: clampInt(src.backspaces, 50_000),
    edits: clampInt(src.edits, 50_000),
  };
}

export interface HesitationHeatmapItem {
  questionId: string;
  label: string;
  hoverSeconds: number;
  focusSeconds: number;
  backspaces: number;
  edits: number;
  panicScore: number;
  level: 'calm' | 'moderate' | 'high';
}

export function summarizeHesitationHeatmap(
  items: Array<{
    id?: string;
    question_id?: string;
    label?: string;
    question_type?: string;
    telemetry?: unknown;
  }>,
): {
  items: HesitationHeatmapItem[];
  hottest: HesitationHeatmapItem | null;
  totalBackspaces: number;
  totalFocusSeconds: number;
} {
  const gradables = (Array.isArray(items) ? items : []).filter((q) => isGradableQuestion(q));
  const rawList = gradables.map((q, idx) => {
    const tel = normalizeQuestionTelemetry(q.telemetry);
    const hoverSeconds = Math.round(tel.hoverMs / 1000);
    const focusSeconds = Math.round(tel.focusMs / 1000);
    const rawIndex = tel.backspaces * 2.4 + Math.min(120, hoverSeconds * 0.45) + Math.min(180, focusSeconds * 0.25);
    return {
      questionId: String(q.id || q.question_id || `q-${idx}`),
      label: String(q.label || idx + 1),
      hoverSeconds,
      focusSeconds,
      backspaces: tel.backspaces,
      edits: tel.edits,
      rawIndex,
    };
  });

  const maxRaw = Math.max(40, ...rawList.map((r) => r.rawIndex));
  const normalized: HesitationHeatmapItem[] = rawList.map((r) => {
    const panicScore = Math.min(100, Math.max(0, Math.round((r.rawIndex / maxRaw) * 100)));
    const level: HesitationHeatmapItem['level'] =
      panicScore >= 65 ? 'high' : panicScore >= 30 ? 'moderate' : 'calm';
    return {
      questionId: r.questionId,
      label: r.label,
      hoverSeconds: r.hoverSeconds,
      focusSeconds: r.focusSeconds,
      backspaces: r.backspaces,
      edits: r.edits,
      panicScore,
      level,
    };
  });

  const hottest = normalized.reduce<HesitationHeatmapItem | null>(
    (best, cur) => (!best || cur.panicScore > best.panicScore ? cur : best),
    null,
  );
  const totalBackspaces = normalized.reduce((s, r) => s + r.backspaces, 0);
  const totalFocusSeconds = normalized.reduce((s, r) => s + r.focusSeconds, 0);

  return {
    items: normalized,
    hottest: hottest && hottest.panicScore > 0 ? hottest : null,
    totalBackspaces,
    totalFocusSeconds,
  };
}

/* ---------- YouTube Nocookie Validation, Safe Desmos Expression Plotter & Rigor Radar ---------- */

export interface YouTubeEmbedSpec {
  id: string;
  embedUrl: string;
  watchUrl: string;
  start: number;
  end: number;
}

export function parseYouTubeEmbed(
  rawUrl = '',
  startSec = 0,
  endSec = 0,
): YouTubeEmbedSpec | null {
  const input = String(rawUrl || '').trim();
  if (!input) return null;

  let videoId = '';
  if (/^[A-Za-z0-9_-]{11}$/.test(input)) {
    videoId = input;
  } else {
    try {
      const url = new URL(input);
      const host = url.hostname.replace(/^www\./, '').toLowerCase();
      if (host === 'youtu.be') {
        videoId = url.pathname.replace(/^\//, '').split('/')[0] || '';
      } else if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
        if (url.pathname.startsWith('/embed/') || url.pathname.startsWith('/shorts/')) {
          videoId = url.pathname.split('/')[2] || '';
        } else {
          videoId = url.searchParams.get('v') || '';
        }
      }
    } catch {
      return null;
    }
  }

  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return null;
  const start = Math.max(0, Math.floor(Number(startSec || 0) || 0));
  const end = Math.max(0, Math.floor(Number(endSec || 0) || 0));

  const params = new URLSearchParams({ rel: '0', modestbranding: '1' });
  if (start > 0) params.set('start', String(start));
  if (end > start) params.set('end', String(end));

  return {
    id: videoId,
    embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?${params.toString()}`,
    watchUrl: `https://www.youtube.com/watch?v=${videoId}${start > 0 ? `&t=${start}s` : ''}`,
    start,
    end: end > start ? end : 0,
  };
}

export interface PlotCurveConfig {
  id: string;
  expr: string;
  color: string;
  label?: string;
}

export interface GraphPlotConfig {
  title?: string;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  expressions: PlotCurveConfig[];
}

const DEFAULT_CURVE_COLORS = ['#be0a4f', '#0d9488', '#2563eb', '#b45309', '#7c3aed'];

export function parseGraphConfig(raw = ''): GraphPlotConfig | null {
  const txt = String(raw || '').trim();
  if (!txt) return null;
  if (txt.startsWith('{')) {
    try {
      const parsed = JSON.parse(txt);
      const list = Array.isArray(parsed.expressions) ? parsed.expressions : [];
      const clean = list
        .map((item: any, idx: number) => ({
          id: String(item?.id || `c${idx + 1}`),
          expr: String(item?.expr || '').trim(),
          color: String(item?.color || DEFAULT_CURVE_COLORS[idx % DEFAULT_CURVE_COLORS.length]),
          label: item?.label ? String(item.label) : undefined,
        }))
        .filter((item: PlotCurveConfig) => item.expr.length > 0);
      if (!clean.length) return null;
      const xMin = Number.isFinite(Number(parsed.xMin)) ? Number(parsed.xMin) : -10;
      const xMax = Number.isFinite(Number(parsed.xMax)) ? Number(parsed.xMax) : 10;
      const yMin = Number.isFinite(Number(parsed.yMin)) ? Number(parsed.yMin) : -6;
      const yMax = Number.isFinite(Number(parsed.yMax)) ? Number(parsed.yMax) : 10;
      return {
        title: parsed.title ? String(parsed.title) : undefined,
        xMin: Math.min(xMin, xMax - 1),
        xMax: Math.max(xMax, xMin + 1),
        yMin: Math.min(yMin, yMax - 1),
        yMax: Math.max(yMax, yMin + 1),
        expressions: clean,
      };
    } catch {
      return null;
    }
  }
  // Support shorthand lines like "f(x)=x^2 - 2x; g(x)=sin(x)"
  const parts = txt
    .split(/[;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length) return null;
  return {
    xMin: -10,
    xMax: 10,
    yMin: -6,
    yMax: 10,
    expressions: parts.map((expr, idx) => ({
      id: `c${idx + 1}`,
      expr,
      color: DEFAULT_CURVE_COLORS[idx % DEFAULT_CURVE_COLORS.length],
    })),
  };
}

/**
 * Safe recursive-descent math expression evaluator for function plotting (NO eval/Function).
 */
export function evaluatePlotterExpression(rawExpr: string, xVal: number): number | null {
  let expr = String(rawExpr || '').trim();
  if (!expr) return null;
  // Strip optional "y =" or "f(x) =" prefix
  expr = expr.replace(/^(?:[a-zA-Z]\s*\(\s*x\s*\)|y)\s*=\s*/i, '');
  if (!expr) return null;

  type Tok =
    | { k: 'num'; v: number }
    | { k: 'id'; v: string }
    | { k: 'op'; v: string }
    | { k: 'lp' }
    | { k: 'rp' };

  const rawTokens: Tok[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let j = i;
      while (j < expr.length && ((expr[j] >= '0' && expr[j] <= '9') || expr[j] === '.')) j += 1;
      const n = Number(expr.slice(i, j));
      if (!Number.isFinite(n)) return null;
      rawTokens.push({ k: 'num', v: n });
      i = j;
      continue;
    }
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {
      let j = i;
      while (j < expr.length && ((expr[j] >= 'a' && expr[j] <= 'z') || (expr[j] >= 'A' && expr[j] <= 'Z'))) j += 1;
      rawTokens.push({ k: 'id', v: expr.slice(i, j).toLowerCase() });
      i = j;
      continue;
    }
    if (ch === 'π') {
      rawTokens.push({ k: 'id', v: 'pi' });
      i += 1;
      continue;
    }
    if (ch === '(') {
      rawTokens.push({ k: 'lp' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      rawTokens.push({ k: 'rp' });
      i += 1;
      continue;
    }
    if ('+-*/^'.includes(ch)) {
      rawTokens.push({ k: 'op', v: ch });
      i += 1;
      continue;
    }
    return null;
  }

  const FUNCS = new Set(['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sqrt', 'abs', 'ln', 'log', 'exp', 'floor', 'ceil']);
  // Insert implicit multiplication tokens (e.g. 2x, 2sin(x), (x+1)(x-1), x(x+1))
  const tokens: Tok[] = [];
  for (let idx = 0; idx < rawTokens.length; idx += 1) {
    const cur = rawTokens[idx];
    const prev = tokens[tokens.length - 1];
    if (prev) {
      const prevValueLike =
        prev.k === 'num' || prev.k === 'rp' || (prev.k === 'id' && !FUNCS.has(prev.v));
      const curStartLike = cur.k === 'id' || cur.k === 'lp' || cur.k === 'num';
      if (prevValueLike && curStartLike) {
        tokens.push({ k: 'op', v: '*' });
      }
    }
    tokens.push(cur);
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpr(): number {
    let left = parseTerm();
    while (peek()?.k === 'op' && (peek() as any).v !== undefined && ((peek() as any).v === '+' || (peek() as any).v === '-')) {
      const op = (consume() as any).v;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parsePower();
    while (peek()?.k === 'op' && ((peek() as any).v === '*' || (peek() as any).v === '/')) {
      const op = (consume() as any).v;
      const right = parsePower();
      left = op === '*' ? left * right : right === 0 ? NaN : left / right;
    }
    return left;
  }

  function parsePower(): number {
    const base = parseUnary();
    if (peek()?.k === 'op' && (peek() as any).v === '^') {
      consume();
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    if (peek()?.k === 'op' && (peek() as any).v === '-') {
      consume();
      return -parseUnary();
    }
    if (peek()?.k === 'op' && (peek() as any).v === '+') {
      consume();
      return parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const tok = peek();
    if (!tok) return NaN;
    if (tok.k === 'num') {
      consume();
      return tok.v;
    }
    if (tok.k === 'id') {
      consume();
      if (tok.v === 'x') return xVal;
      if (tok.v === 'pi') return Math.PI;
      if (tok.v === 'e') return Math.E;
      if (FUNCS.has(tok.v) && peek()?.k === 'lp') {
        consume();
        const arg = parseExpr();
        if (peek()?.k !== 'rp') return NaN;
        consume();
        switch (tok.v) {
          case 'sin': return Math.sin(arg);
          case 'cos': return Math.cos(arg);
          case 'tan': return Math.tan(arg);
          case 'asin': return Math.asin(arg);
          case 'acos': return Math.acos(arg);
          case 'atan': return Math.atan(arg);
          case 'sqrt': return arg < 0 ? NaN : Math.sqrt(arg);
          case 'abs': return Math.abs(arg);
          case 'ln': return arg <= 0 ? NaN : Math.log(arg);
          case 'log': return arg <= 0 ? NaN : Math.log10(arg);
          case 'exp': return Math.exp(arg);
          case 'floor': return Math.floor(arg);
          case 'ceil': return Math.ceil(arg);
        }
      }
      return NaN;
    }
    if (tok.k === 'lp') {
      consume();
      const val = parseExpr();
      if (peek()?.k !== 'rp') return NaN;
      consume();
      return val;
    }
    return NaN;
  }

  try {
    const result = parseExpr();
    if (pos !== tokens.length || !Number.isFinite(result)) return null;
    return result;
  } catch {
    return null;
  }
}

export interface PaperRigorRadar {
  estimatedMinutes: number;
  higherOrderPercent: number;
  recallPercent: number;
  wordCount: number;
  commandTerms: string[];
  summaryPill: string;
}

const HIGHER_ORDER_RE = /\b(analyse|analyze|evaluate|prove|show that|deduce|justify|compare|contrast|synthesize|to what extent|derive|discuss)\b/i;

export function computePaperRigorRadar(
  questions: Array<Record<string, any>>,
  instructions = '',
): PaperRigorRadar {
  const list = Array.isArray(questions) ? questions : [];
  const allText = [instructions, ...list.map((q) => `${q.prompt || ''} ${q.source || ''}`)].join(' ').trim();
  const wordCount = allText ? allText.split(/\s+/).length : 0;

  let solveMinutes = wordCount / 180;
  let higherMarks = 0;
  let totalGradableMarks = 0;
  const termSet = new Set<string>();

  for (const q of list) {
    if (!isGradableQuestion(q)) continue;
    const marks = Math.max(0.5, Number(q.marks || 1));
    totalGradableMarks += marks;
    const qt = String(q.question_type || 'long');
    const factor =
      qt === 'long' || qt === 'calculation_sci' || qt === 'geogebra_graph' || qt === 'socratic_interrogation'
        ? 1.5
        : qt === 'short' || qt === 'multimedia_response'
          ? 1.25
          : 0.75;
    solveMinutes += marks * factor;

    const match = String(q.prompt || '').match(HIGHER_ORDER_RE);
    const bloom = String(q.bloom_level || '').toLowerCase();
    const isHigher =
      Boolean(match) ||
      Boolean(q.proof_mode) ||
      qt === 'long' ||
      qt === 'geogebra_graph' ||
      qt === 'calculation_sci' ||
      qt === 'socratic_interrogation' ||
      /analys|evaluat|creat|synthes/i.test(bloom);
    if (match?.[1]) termSet.add(match[1].toLowerCase());
    if (isHigher) higherMarks += marks;
  }

  const estimatedMinutes = Math.max(2, Math.round(solveMinutes));
  const higherOrderPercent = totalGradableMarks > 0 ? Math.round((higherMarks / totalGradableMarks) * 100) : 0;
  const recallPercent = Math.max(0, 100 - higherOrderPercent);
  const summaryPill = `~${estimatedMinutes} mins · ${higherOrderPercent}% Higher-Order`;

  return {
    estimatedMinutes,
    higherOrderPercent,
    recallPercent,
    wordCount,
    commandTerms: Array.from(termSet).slice(0, 6),
    summaryPill,
  };
}

export type WorkspaceErrorKind = 'network_timeout' | 'schema_validation' | 'auth' | 'conflict' | 'server';

export function classifyWorkspaceError(error: unknown): {
  kind: WorkspaceErrorKind;
  retryable: boolean;
  userMessage: string;
  technicalHint: string;
} {
  const errObj: any = error || {};
  const status = Number(errObj?.status || errObj?.responseStatus || 0);
  const rawMessage = String(errObj?.message || error || 'Request failed.').trim();
  const lower = rawMessage.toLowerCase();

  if (
    status === 408 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    errObj?.name === 'AbortError' ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('connection') ||
    lower.includes('econnreset')
  ) {
    return {
      kind: 'network_timeout',
      retryable: true,
      userMessage: 'Connection timed out while saving to the cloud database. Your changes are still here—retry saving.',
      technicalHint: rawMessage,
    };
  }

  if (status === 401 || status === 403 || lower.includes('sign in') || lower.includes('unauthorized') || lower.includes('session expired')) {
    return {
      kind: 'auth',
      retryable: false,
      userMessage: 'Your session expired or lacks permission. Refresh or sign in again before saving.',
      technicalHint: rawMessage,
    };
  }

  if (status === 409 || lower.includes('unique') || lower.includes('already taken') || lower.includes('duplicate')) {
    return {
      kind: 'conflict',
      retryable: false,
      userMessage: rawMessage || 'This record conflicts with an existing code or identifier.',
      technicalHint: rawMessage,
    };
  }

  if (
    status === 400 ||
    status === 422 ||
    lower.includes('uuid') ||
    lower.includes('column') ||
    lower.includes('validation') ||
    lower.includes('invalid input syntax') ||
    lower.includes('foreign key') ||
    lower.includes('violates')
  ) {
    return {
      kind: 'schema_validation',
      retryable: false,
      userMessage: `Could not validate one of the fields while saving (${rawMessage}). Check invalid titles, marks, or linked criteria.`,
      technicalHint: rawMessage,
    };
  }

  return {
    kind: 'server',
    retryable: status >= 500 || status === 0,
    userMessage: rawMessage || 'Database operation failed. Please retry in a moment.',
    technicalHint: rawMessage,
  };
}

export interface QuestionHeatStat {
  questionId: string;
  label: string;
  gradedCount: number;
  avgPercent: number | null;
  status: 'mastered' | 'mixed' | 'struggle' | 'ungraded';
  badgeLabel: string;
}

export function computeQuestionHeatStats(
  questions: Array<Record<string, any>>,
  attempts: Array<Record<string, any>>,
  responses: Array<Record<string, any>>,
): Map<string, QuestionHeatStat> {
  const map = new Map<string, QuestionHeatStat>();
  const activeAttemptIds = new Set((attempts || []).filter((a) => a.status !== 'joined').map((a) => a.id));

  for (const q of questions || []) {
    if (!q?.id || !isGradableQuestion(q)) continue;
    const maxMarks = Math.max(0.1, Number(q.marks || 1));
    const qResps = (responses || []).filter(
      (r) =>
        r.question_id === q.id &&
        activeAttemptIds.has(r.attempt_id) &&
        r.marks_awarded != null &&
        Number.isFinite(Number(r.marks_awarded)),
    );
    if (!qResps.length) {
      map.set(q.id, {
        questionId: q.id,
        label: String(q.label || ''),
        gradedCount: 0,
        avgPercent: null,
        status: 'ungraded',
        badgeLabel: 'No grades yet',
      });
      continue;
    }
    const avg = qResps.reduce((s, r) => s + Number(r.marks_awarded || 0), 0) / qResps.length;
    const avgPercent = Math.max(0, Math.min(100, Math.round((avg / maxMarks) * 100)));
    const status: QuestionHeatStat['status'] =
      avgPercent >= 75 ? 'mastered' : avgPercent >= 45 ? 'mixed' : 'struggle';
    map.set(q.id, {
      questionId: q.id,
      label: String(q.label || ''),
      gradedCount: qResps.length,
      avgPercent,
      status,
      badgeLabel: `${avgPercent}% avg (${qResps.length})`,
    });
  }
  return map;
}

/* ---------- Section & Question Navigator (Section -> Q X.Y Subtabs) ---------- */

export interface NavigatorQuestion {
  id: string;
  sectionNumber: number;
  questionNumberInSection: number;
  codeLabel: string; // e.g. 'Q 1.1', 'Q 2.3'
  shortCode: string; // e.g. '1.1'
  flatIndex: number;
  marks: number;
  questionType: string;
  raw: Record<string, any>;
}

export interface NavigatorSection {
  id: string;
  sectionNumber: number;
  title: string;
  description: string;
  questions: NavigatorQuestion[];
  totalMarks: number;
}

export function buildNavigatorSections(items: Array<Record<string, any>>): {
  sections: NavigatorSection[];
  flatQuestions: NavigatorQuestion[];
} {
  const list = Array.isArray(items) ? items : [];
  const sections: NavigatorSection[] = [];
  const flatQuestions: NavigatorQuestion[] = [];
  let currentSection: NavigatorSection | null = null;
  let sectionSeq = 0;

  for (const raw of list) {
    if (!raw) continue;
    if (raw.question_type === 'section') {
      sectionSeq += 1;
      currentSection = {
        id: String(raw.id || `section-${sectionSeq}`),
        sectionNumber: sectionSeq,
        title: String(raw.prompt || raw.label || `Section ${sectionSeq}`).trim() || `Section ${sectionSeq}`,
        description: String(raw.source || '').trim(),
        questions: [],
        totalMarks: 0,
      };
      sections.push(currentSection);
      continue;
    }
    if (!isAnswerableQuestion(raw)) {
      continue;
    }

    if (!currentSection) {
      sectionSeq = 1;
      currentSection = {
        id: 'section-1',
        sectionNumber: 1,
        title: 'Section 1',
        description: '',
        questions: [],
        totalMarks: 0,
      };
      sections.push(currentSection);
    }

    const qInSection = currentSection.questions.length + 1;
    const shortCode = `${currentSection.sectionNumber}.${qInSection}`;
    const navQ: NavigatorQuestion = {
      id: String(raw.id || `q-${flatQuestions.length}`),
      sectionNumber: currentSection.sectionNumber,
      questionNumberInSection: qInSection,
      codeLabel: `Q ${shortCode}`,
      shortCode,
      flatIndex: flatQuestions.length,
      marks: Number(raw.marks || 0),
      questionType: String(raw.question_type || 'long'),
      raw,
    };
    currentSection.questions.push(navQ);
    currentSection.totalMarks += navQ.marks;
    flatQuestions.push(navQ);
  }

  return {
    sections: sections.filter((s) => s.questions.length > 0 || sections.length > 1),
    flatQuestions,
  };
}

/* ---------- 9-Step Assessment Studio Blueprint Planner & Validation ---------- */

export interface BlueprintSectionPlan {
  id: string;
  title: string;
  questionCount: number;
  targetMarks: number;
  allowedTypes: string[];
  difficultyMix: { foundational: number; standard: number; stretch: number };
  internalChoiceNote?: string;
}

export interface BlueprintCriterionTarget {
  criterionId: string;
  name: string;
  targetMarks: number;
  commandTerms: string[];
}

export interface AssessmentBlueprintPlan {
  curriculumBoard: string;
  programme: string;
  subjectName: string;
  subSubject: string;
  grade: string;
  durationMinutes: number;
  totalTargetMarks: number;
  calculatorPolicy: 'none' | 'scientific' | 'graphing' | 'cas';
  objectivesText: string;
  criteriaTargets: BlueprintCriterionTarget[];
  sections: BlueprintSectionPlan[];
  selectedResourceIds: string[];
  resourceInfluenceWeight: number;
}

export function validateBlueprintPlan(plan: AssessmentBlueprintPlan): {
  valid: boolean;
  errors: string[];
  warnings: string[];
  sectionMarksSum: number;
  criteriaMarksSum: number;
  totalQuestionsCount: number;
} {
  const errors: string[] = [];
  const warnings: string[] = [];
  const sections = Array.isArray(plan.sections) ? plan.sections : [];
  const criteriaTargets = Array.isArray(plan.criteriaTargets) ? plan.criteriaTargets : [];
  const sectionMarksSum = Number(
    sections.reduce((acc, s) => acc + Math.max(0, Number(s.targetMarks || 0)), 0).toFixed(2),
  );
  const criteriaMarksSum = Number(
    criteriaTargets.reduce((acc, c) => acc + Math.max(0, Number(c.targetMarks || 0)), 0).toFixed(2),
  );
  const totalQuestionsCount = sections.reduce((acc, s) => acc + Math.max(0, Number(s.questionCount || 0)), 0);
  const targetTotal = Number(plan.totalTargetMarks || 0);

  if (targetTotal <= 0) errors.push('Total assessment marks must be greater than 0.');
  if (sections.length === 0) errors.push('Configure at least 1 section in your paper structure.');
  if (totalQuestionsCount <= 0) errors.push('Include at least 1 question across your sections.');
  if (sections.length > 0 && Math.abs(sectionMarksSum - targetTotal) > 0.01) {
    errors.push(
      `Section mark targets sum to ${sectionMarksSum}, which must equal total assessment marks (${targetTotal}).`,
    );
  }
  for (const sec of sections) {
    if (Number(sec.questionCount || 0) <= 0) {
      errors.push(`"${sec.title || 'Section'}" needs at least 1 question.`);
    }
    if (Number(sec.targetMarks || 0) <= 0) {
      errors.push(`"${sec.title || 'Section'}" needs target marks > 0.`);
    }
  }
  if (criteriaTargets.length > 0 && Math.abs(criteriaMarksSum - targetTotal) > 0.01) {
    warnings.push(
      `Criterion point targets sum to ${criteriaMarksSum}, while paper total marks are ${targetTotal}.`,
    );
  }
  if (Number(plan.durationMinutes || 0) < 5) {
    errors.push('Exam duration must be at least 5 minutes.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    sectionMarksSum,
    criteriaMarksSum,
    totalQuestionsCount,
  };
}

/* ---------- Peer Review Lifecycle State Machine & Anti-Self-Review ---------- */

export type PeerReviewWorkflowStatus =
  | 'draft'
  | 'submitted_for_review'
  | 'under_review'
  | 'approved'
  | 'published'
  | 'archived';

const ALLOWED_PEER_TRANSITIONS: Record<PeerReviewWorkflowStatus, PeerReviewWorkflowStatus[]> = {
  draft: ['submitted_for_review', 'archived'],
  submitted_for_review: ['under_review', 'approved', 'draft', 'archived'],
  under_review: ['approved', 'draft', 'archived'],
  approved: ['published', 'under_review', 'archived'],
  published: ['archived', 'approved'],
  archived: ['draft'],
};

export function canTransitionPeerReviewStatus(
  fromStatus: string,
  toStatus: string,
  actorRole: 'teacher' | 'student',
): { allowed: boolean; reason?: string } {
  const from = (fromStatus || 'draft') as PeerReviewWorkflowStatus;
  const to = toStatus as PeerReviewWorkflowStatus;
  if (from === to) return { allowed: true };
  const validTargets = ALLOWED_PEER_TRANSITIONS[from] || [];
  if (!validTargets.includes(to)) {
    return { allowed: false, reason: `Cannot move peer review directly from "${from}" to "${to}".` };
  }
  if ((to === 'approved' || to === 'published' || to === 'archived') && actorRole !== 'teacher') {
    return { allowed: false, reason: 'Teacher moderation and approval is required before publishing peer reviews.' };
  }
  return { allowed: true };
}

export function canReviewAttempt(params: {
  reviewerUid: string;
  attemptStudentUid: string;
  allowSelfReview?: boolean;
}): { allowed: boolean; reason?: string } {
  if (!params.allowSelfReview && String(params.reviewerUid) === String(params.attemptStudentUid)) {
    return { allowed: false, reason: 'Self-review is blocked: students cannot peer-review their own paper.' };
  }
  return { allowed: true };
}

/* ---------- Examination Analytics Pure Aggregation ---------- */

export interface DistributionBucket {
  range: string;
  min: number;
  max: number;
  count: number;
}

export function computeScoreDistributionBuckets(percentages: number[]): DistributionBucket[] {
  const buckets: DistributionBucket[] = [
    { range: '0–39%', min: 0, max: 39, count: 0 },
    { range: '40–54%', min: 40, max: 54, count: 0 },
    { range: '55–69%', min: 55, max: 69, count: 0 },
    { range: '70–84%', min: 70, max: 84, count: 0 },
    { range: '85–100%', min: 85, max: 100, count: 0 },
  ];
  for (const raw of percentages) {
    const pct = Math.max(0, Math.min(100, Math.round(Number(raw) || 0)));
    const bucket = buckets.find((b) => pct >= b.min && pct <= b.max) || buckets[0];
    bucket.count += 1;
  }
  return buckets;
}

export function assessSampleConfidence(sampleSize: number): {
  level: 'empty' | 'very_small' | 'moderate' | 'strong';
  cautionNote: string;
} {
  if (sampleSize <= 0) {
    return { level: 'empty', cautionNote: 'No graded submissions yet.' };
  }
  if (sampleSize < 5) {
    return {
      level: 'very_small',
      cautionNote: `Small sample (n = ${sampleSize}): interpret cohort trends cautiously before drawing conclusions.`,
    };
  }
  if (sampleSize < 15) {
    return {
      level: 'moderate',
      cautionNote: `Moderate sample (n = ${sampleSize}): patterns are directional; confirm outliers individually.`,
    };
  }
  return { level: 'strong', cautionNote: `Cohort sample (n = ${sampleSize}).` };
}

/* ---------- Adaptive Comeback Coach & Breakthrough Mastery Roadmap ---------- */

export interface AdaptiveWeakSpot {
  questionId: string;
  label: string;
  promptPreview: string;
  marksAwarded: number;
  maxMarks: number;
  lostMarks: number;
  percent: number;
  misconceptionHint: string;
}

export interface AdaptiveCriterionGap {
  name: string;
  awarded: number;
  max: number;
  lostMarks: number;
  percent: number;
}

export interface AdaptiveMasteryRoadmap {
  totalAwarded: number;
  totalMax: number;
  overallPercent: number;
  marksLeftOnTable: number;
  tierLabel: 'Unstoppable Mastery' | 'Competitive Track' | 'High-Leverage Climb' | 'Breakthrough Launchpad';
  encouragementHeadline: string;
  nearestBreakthrough: {
    targetGainMarks: number;
    projectedPercent: number;
    focusLabel: string;
    actionableShift: string;
  } | null;
  weakestTargets: AdaptiveWeakSpot[];
  criterionGaps: AdaptiveCriterionGap[];
  recommendedRigor: 'crusher' | 'toughest' | 'rigorous';
}

export function computeAdaptiveMasteryRoadmap(
  items: Array<{
    id?: string;
    question_id?: string;
    label?: string;
    prompt?: string;
    question_type?: string;
    marks?: number;
    marks_awarded?: number | null;
    practice_correct?: boolean | null;
    feedback?: string;
    explanation?: string;
  }>,
  criterionTotals?: Record<string, { awarded: number; max: number }>,
): AdaptiveMasteryRoadmap {
  const gradables = (items || []).filter((q) => isGradableQuestion(q));
  let totalAwarded = 0;
  let totalMax = 0;
  const spots: AdaptiveWeakSpot[] = [];

  for (let idx = 0; idx < gradables.length; idx += 1) {
    const q = gradables[idx];
    const maxMarks = Math.max(0, Number(q.marks || 0));
    if (maxMarks <= 0) continue;
    const rawAwarded =
      q.marks_awarded != null && Number.isFinite(Number(q.marks_awarded))
        ? Number(q.marks_awarded)
        : q.practice_correct === true
          ? maxMarks
          : q.practice_correct === false
            ? 0
            : null;
    if (rawAwarded === null) continue;
    const awarded = Math.max(0, Math.min(maxMarks, rawAwarded));
    totalAwarded += awarded;
    totalMax += maxMarks;
    const lost = Number((maxMarks - awarded).toFixed(2));
    if (lost > 0) {
      const pct = Math.round((awarded / maxMarks) * 100);
      const rawNote = String(q.feedback || q.explanation || '').replace(/\s+/g, ' ').trim();
      const firstSentence = rawNote.split(/(?<=[.!?])\s+/)[0] || '';
      spots.push({
        questionId: String(q.id || q.question_id || `q-${idx}`),
        label: String(q.label || idx + 1),
        promptPreview: String(q.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 120),
        marksAwarded: awarded,
        maxMarks,
        lostMarks: lost,
        percent: pct,
        misconceptionHint: firstSentence.slice(0, 180) || 'Verify exact markscheme steps, units, and command-term depth.',
      });
    }
  }

  totalAwarded = Number(totalAwarded.toFixed(2));
  totalMax = Number(totalMax.toFixed(2));
  const overallPercent = totalMax > 0 ? Math.round((totalAwarded / totalMax) * 100) : 0;
  const marksLeftOnTable = Number(Math.max(0, totalMax - totalAwarded).toFixed(2));

  const weakestTargets = [...spots]
    .sort((a, b) => {
      if (b.lostMarks !== a.lostMarks) return b.lostMarks - a.lostMarks;
      return a.percent - b.percent;
    })
    .slice(0, 4);

  const criterionGaps: AdaptiveCriterionGap[] = Object.entries(criterionTotals || {})
    .map(([name, val]) => {
      const max = Math.max(0, Number(val?.max || 0));
      const awarded = Math.max(0, Math.min(max, Number(val?.awarded || 0)));
      return {
        name,
        awarded: Number(awarded.toFixed(2)),
        max: Number(max.toFixed(2)),
        lostMarks: Number((max - awarded).toFixed(2)),
        percent: max > 0 ? Math.round((awarded / max) * 100) : 0,
      };
    })
    .filter((c) => c.max > 0)
    .sort((a, b) => a.percent - b.percent || b.lostMarks - a.lostMarks);

  const tierLabel: AdaptiveMasteryRoadmap['tierLabel'] =
    overallPercent >= 88
      ? 'Unstoppable Mastery'
      : overallPercent >= 70
        ? 'Competitive Track'
        : overallPercent >= 45
          ? 'High-Leverage Climb'
          : 'Breakthrough Launchpad';

  const topTwoGain = Number(
    weakestTargets
      .slice(0, 2)
      .reduce((sum, item) => sum + item.lostMarks, 0)
      .toFixed(1),
  );
  const projectedPercent =
    totalMax > 0 ? Math.min(100, Math.round(((totalAwarded + topTwoGain) / totalMax) * 100)) : 0;

  const nearestBreakthrough =
    weakestTargets.length > 0 && topTwoGain > 0
      ? {
          targetGainMarks: topTwoGain,
          projectedPercent,
          focusLabel: weakestTargets
            .slice(0, 2)
            .map((w) => `Q${w.label}`)
            .join(' & '),
          actionableShift: weakestTargets[0].misconceptionHint,
        }
      : null;

  const encouragementHeadline =
    totalMax === 0
      ? 'Complete or review a marked paper to unlock your pinpoint comeback plan.'
      : marksLeftOnTable === 0
        ? 'Zero marks left behind — step up to Beyond-School Crusher mode so real school exams feel effortless.'
        : overallPercent < 50
          ? `Strict examiner score: ${overallPercent}%. You left ${marksLeftOnTable} recoverable marks on the table — fixing just ${weakestTargets.slice(0, 2).map((w) => `Q${w.label}`).join(' & ')} lifts you to ${projectedPercent}%.`
          : `Solid base (${overallPercent}%), with ${marksLeftOnTable} high-leverage marks ready to claim via sharper markscheme execution.`;

  const recommendedRigor: AdaptiveMasteryRoadmap['recommendedRigor'] =
    overallPercent >= 80 ? 'crusher' : overallPercent >= 55 ? 'crusher' : 'toughest';

  return {
    totalAwarded,
    totalMax,
    overallPercent,
    marksLeftOnTable,
    tierLabel,
    encouragementHeadline,
    nearestBreakthrough,
    weakestTargets,
    criterionGaps,
    recommendedRigor,
  };
}





