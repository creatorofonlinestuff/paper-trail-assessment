/**
 * Universal board synthesis + adaptive personalization directives.
 *
 * The goal: ONE paper-generation prompt that behaves like the authentic exam
 * for whatever board/level the teacher names, and that adapts to the learner's
 * evidence instead of emitting a standardized template.
 */

export type BoardFamily =
  | 'IB'
  | 'Cambridge'
  | 'CBSE'
  | 'AP'
  | 'A-Level'
  | 'Common-Core'
  | 'TEKS'
  | 'Australian'
  | 'Ontario'
  | 'Universal';

export interface BoardSynthesisProfile {
  family: BoardFamily;
  label: string;
  commandTerms: string;
  architecture: string;
  marking: string;
  stimulus: string;
  avoid: string;
}

function normalize(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9+\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveBoardProfile(programme = '', explicitBoard = ''): BoardSynthesisProfile {
  const haystack = normalize(`${explicitBoard} ${programme}`);

  const has = (...terms: string[]) => terms.some((t) => haystack.includes(t));

  if (has('ib ', 'ib-', 'myp', 'pyp', 'diploma programme', ' dp ', 'ibo', 'international baccalaureate') || haystack === 'ib') {
    return {
      family: 'IB',
      label: 'International Baccalaureate (PYP / MYP / DP)',
      commandTerms:
        'Use official IB command terms exactly (State, Outline, Describe, Explain, Analyse, Compare, Contrast, Discuss, Evaluate, Justify, To what extent) and match the mark tariff to the command term.',
      architecture:
        'Criterion-referenced design (MYP A–D / DP Paper 1–3 style), inquiry-driven stimulus, global context where authentic, and multi-part structure with clean sub-labels.',
      marking: 'IB style: level descriptors or markbands plus point marks; reward valid alternative approaches; cap responses that ignore the command term.',
      stimulus: 'Use authentic, unfamiliar IB-style contexts (data, text, infographic, diagram) and ask students to transfer concepts, not recall definitions.',
      avoid: 'Do not label questions as "easy/hard"; do not use US-style A/B/C/D-only recall chains; do not exceed the command-term demand.',
    };
  }

  if (has('a-level', 'a level', 'as-level', 'as level', 'edexcel', 'aqa', 'ocr', 'wjec', 'ial', 'uk key stage')) {
    return {
      family: 'A-Level',
      label: 'UK A-Level / AS-Level',
      commandTerms:
        'Use UK command words precisely (State, Give, Describe, Explain, Calculate, Determine, Deduce, Show that, Suggest, Evaluate, Discuss) and reward them with strict mark tariffs.',
      architecture:
        'Structured multi-part questions with rising demand, data-response sections, extended-response with level-of-response markbands, and synoptic links between topics.',
      marking: 'A-Level style: M1/A1/B1/C1 method-accuracy marks, level-of-response descriptors for extended answers, and clear indicative content.',
      stimulus: 'Include data sets, graphs, source extracts and unfamiliar application contexts; require analysis and evaluation, not just recall.',
      avoid: 'Do not dumb down to one-line recall; do not omit the "suggest" style transfer items; do not ignore synopticity.',
    };
  }

  if (has('cambridge', 'igcse', 'caie', 'o level', 'o-level', 'checkpoint')) {
    return {
      family: 'Cambridge',
      label: 'Cambridge Assessment International Education',
      commandTerms:
        'Use Cambridge command words (State, Give, Name, Describe, Explain, Calculate, Deduce, Determine, Show that, Suggest, Evaluate) exactly as they are used in CAIE papers.',
      architecture:
        'Tiered parts (a), (b)(i), (b)(ii), structured data-response, practical-skills style items, with precise numeric formats (units, 3 s.f., significant figures).',
      marking: 'Cambridge style: strict M1/A1/B1 separation; no accuracy marks without valid method; units and significant figures enforced.',
      stimulus: 'Use clean tables, graphs, and brief real-world extracts; questions must be answerable strictly from the printed stimulus.',
      avoid: 'Do not use vague essay prompts where a structured part is expected; do not award marks for unsupported final answers.',
    };
  }

  if (has('cbse', 'ncert', 'icse', 'isc', 'cbsc', 'indian board')) {
    return {
      family: 'CBSE',
      label: 'CBSE / Indian Board (NCERT-aligned)',
      commandTerms:
        'Use CBSE wording (Define, State, Differentiate, Explain, Derive, Calculate, Justify, Justify with reasons, Evaluate) and mirror NCERT terminology.',
      architecture:
        'Competency-based, Assertion-Reason, Case-Study/Source-based, Very Short/Short/Long Answer sections with internal choice where authentic.',
      marking: 'CBSE style: official value-point marking scheme, step marks, mandatory formula statements, S.I. units, and labeled diagrams.',
      stimulus: 'Use current-context case studies and data snippets, but keep facts grade-appropriate and always solvable from the prompt.',
      avoid: 'Do not skip value points; do not use unexplained jargon outside the NCERT syllabus; do not make case studies decorative.',
    };
  }

  if (has('advanced placement', ' ap ', 'ap-', 'college board ap')) {
    return {
      family: 'AP',
      label: 'Advanced Placement (AP)',
      commandTerms:
        'Use AP task verbs (Identify, Describe, Explain, Calculate, Justify, Compare, Evaluate, Propose) and align to the AP CED skill categories.',
      architecture:
        'Section I multiple-choice with stimulus sets, Section II free-response with AP-style scoring guidelines, and scientific/data reasoning where applicable.',
      marking: 'AP style: analytic scoring guidelines with explicit point-giving statements, units, and no double jeopardy.',
      stimulus: 'Use authentic primary sources, data tables, graphs, images and short articles; require interpretation and argument, not recall.',
      avoid: 'Do not use non-AP question formats; do not exceed the CED scope; do not reward unsupported answers.',
    };
  }

  if (has('teks', 'texas', 'staar')) {
    return {
      family: 'TEKS',
      label: 'Texas TEKS / STAAR',
      commandTerms:
        'Use TEKS-aligned verbs (Identify, Analyze, Evaluate, Synthesize, Apply, Infer) mapped to the exact student expectation.',
      architecture:
        'STAAR-style item sets with stimulus-driven clusters, multi-select, short constructed response, and extended constructed response.',
      marking:
        'TEKS style: rubric-based constructed responses (evidence, idea development, conventions) plus objective keys with aligned rationales.',
      stimulus: 'Use Texas-relevant sources and cross-curricular texts; every item must cite its TEKS expectation in the answer key.',
      avoid: 'Do not drift outside the grade-level TEKS; do not use recall-only items where a stimulus is required.',
    };
  }

  if (has('australian', 'acara', 'hsc', 'vce', 'qcaa', 'atar')) {
    return {
      family: 'Australian',
      label: 'Australian Curriculum / State Certificate',
      commandTerms:
        'Use Australian syllabus verbs (Identify, Describe, Explain, Analyse, Evaluate, Justify, Calculate, Demonstrate) mapped to syllabus dot-points.',
      architecture:
        'Structured sections with short and extended responses, data-response, and a final extended task; mirror the state paper layout.',
      marking: 'Australian style: marking guidelines with criteria, sample answers and clear allocation bands.',
      stimulus: 'Use Australian and global contexts, stimulus sources and data; require application and evaluation.',
      avoid: 'Do not ignore syllabus dot-point coverage; do not use overlong essays where short response is expected.',
    };
  }

  if (has('ontario', 'ossd', 'o level canada', 'quebec', 'alberta')) {
    return {
      family: 'Ontario',
      label: 'Canadian Provincial Curriculum',
      commandTerms:
        'Use provincial verbs (Identify, Describe, Explain, Analyze, Evaluate, Apply, Communicate) aligned to overall and specific expectations.',
      architecture:
        'Knowledge/Understanding, Thinking, Communication and Application sections with rubric levels 1–4.',
      marking: 'Provincial style: achievement-chart rubric levels with descriptors and example indicators.',
      stimulus: 'Use relevant Canadian and global contexts, source analysis and data; balance knowledge with thinking skills.',
      avoid: 'Do not omit the four achievement categories; do not make every item recall-based.',
    };
  }

  if (has('common core', 'ccss', 'sat', 'act', 'ngss', 'us history', 'regents', 'map growth')) {
    return {
      family: 'Common-Core',
      label: 'US Common Core / SAT / State Standards',
      commandTerms:
        'Use Common Core-style task verbs (Cite, Determine, Analyze, Explain, Justify, Evaluate, Model) and anchor them to the relevant standard.',
      architecture:
        'Evidence-based selected response, multi-part items with text-dependent questions, constructed response, and NGSS three-dimensional items for science.',
      marking:
        'US standards style: answer keys with standard alignment, exemplar responses, and rubric for constructed response (claim, evidence, reasoning).',
      stimulus: 'Pair texts or datasets and require evidence citation; include quantitative reasoning and cross-text synthesis.',
      avoid: 'Do not test trivia; do not ask questions that can be answered without the stimulus; do not exceed the grade band.',
    };
  }

  return {
    family: 'Universal',
    label: 'Universal / Multi-Board',
    commandTerms:
      'Use a consistent, explicit command-term ladder (identify → describe → explain → analyse → evaluate → justify) and state what each term requires.',
    architecture:
      'Balanced sections: objective anchors, structured application, data/source response, and one extended synthesis task.',
    marking: 'Provide point-by-point markschemes with accepted alternatives, partial credit rules and level descriptors for extended answers.',
    stimulus: 'Use self-contained stimulus material (text, table, graph, figure) and make every item answerable from it.',
    avoid: 'Do not default to a generic worksheet; do not use filler or ambiguous wording; do not leak answers.',
  };
}

export function buildUniversalBoardDirective(profile: BoardSynthesisProfile): string {
  return (
    `UNIVERSAL BOARD SYNTHESIS (ADAPT AUTHENTICALLY TO ${profile.label}):\n` +
    `- Command terms: ${profile.commandTerms}\n` +
    `- Paper architecture: ${profile.architecture}\n` +
    `- Marking discipline: ${profile.marking}\n` +
    `- Stimulus & case studies: ${profile.stimulus}\n` +
    `- Avoid: ${profile.avoid}\n` +
    '- Do NOT standardize into a generic template. Infer this board\'s authentic conventions from the programme/board names and match paper structure, wording, mark tariffs and markscheme style. If the board is unknown, use the Universal profile but still name the assumptions you made.'
  );
}

export interface AdaptiveSynthesisProfile {
  learnerBand: string;
  targetGrade: string;
  weakSpots: Array<{ label: string; detail: string; severity: string }>;
  strengths: string[];
  interests: string[];
  accommodations: string[];
  hasEvidence: boolean;
}

function toWeakSpot(entry: any, index: number): { label: string; detail: string; severity: string } {
  if (entry && typeof entry === 'object') {
    return {
      label: String(entry.label || entry.topic || entry.concept || entry.name || `Weak spot ${index + 1}`).slice(0, 120),
      detail: String(entry.detail || entry.evidence || entry.reason || entry.description || '').slice(0, 300),
      severity: String(entry.severity || entry.risk || '').slice(0, 40),
    };
  }
  return { label: String(entry || `Weak spot ${index + 1}`).slice(0, 120), detail: '', severity: '' };
}

export function buildAdaptiveSynthesisProfile(input: Record<string, any>): AdaptiveSynthesisProfile {
  const weakRaw = Array.isArray(input?.weak_spots)
    ? input.weak_spots
    : Array.isArray(input?.adaptive_weak_spots)
      ? input.adaptive_weak_spots
      : [];
  const weakSpots = weakRaw
    .slice(0, 10)
    .map(toWeakSpot)
    .filter((w) => w.label.trim().length > 0);

  const asStrings = (value: any, max = 8): string[] =>
    Array.isArray(value)
      ? value
          .map((v) => (typeof v === 'string' ? v : v?.label || v?.name || v?.topic || ''))
          .map((s) => String(s || '').trim())
          .filter(Boolean)
          .slice(0, max)
      : [];

  const mastery = String(input?.mastery || input?.topic_mastery || input?.mastery_level || '').trim();
  const targetGrade = String(input?.target_grade || input?.target_band || input?.predicted_grade || '').trim();

  return {
    learnerBand: mastery || (weakSpots.length ? 'targeted-support' : 'balanced-cohort'),
    targetGrade,
    weakSpots,
    strengths: asStrings(input?.strengths),
    interests: asStrings(input?.interests || input?.student_profile?.interests),
    accommodations: asStrings(input?.accommodations || input?.support_profile),
    hasEvidence: weakSpots.length > 0 || Boolean(mastery) || Boolean(targetGrade),
  };
}

export function buildAdaptiveSynthesisDirective(profile: AdaptiveSynthesisProfile): string {
  if (!profile.hasEvidence) {
    return (
      'ADAPTIVE SYNTHESIS: No learner evidence was supplied, so build a balanced paper with a clear difficulty ladder, ' +
      'one confidence anchor, core application, and a transfer synthesis item. Do not pretend to personalize.'
    );
  }
  const weak = profile.weakSpots
    .map((w) => `${w.label}${w.detail ? ` (${w.detail})` : ''}${w.severity ? ` [${w.severity}]` : ''}`)
    .join('; ');
  return (
    'ADAPTIVE SYNTHESIS (personalize from evidence, never standardize):\n' +
    `- Learner band: ${profile.learnerBand}${profile.targetGrade ? `; target grade/band: ${profile.targetGrade}` : ''}.\n` +
    (weak ? `- Diagnosed weak spots to convert into strengths: ${weak}.\n` : '') +
    (profile.strengths.length ? `- Leverage strengths: ${profile.strengths.join('; ')}.\n` : '') +
    (profile.interests.length
      ? `- Use these interests for authentic scenario context (without weakening the concept): ${profile.interests.join('; ')}.\n`
      : '') +
    (profile.accommodations.length
      ? `- Access arrangements to respect without lowering demand: ${profile.accommodations.join('; ')}.\n`
      : '') +
    '- For every weak spot, include an escalating drill with diagnostic distractors, a bridge scaffold, and a markscheme that explains the misconception being repaired.\n' +
    '- Keep the command-term ceiling intact: scaffold the ROUTE, not the target skill.\n' +
    '- Sequence deliberately: anchor → targeted drill → integrated transfer → one synthesis item that combines at least two skills.\n' +
    '- Across the paper, vary representation (text, table, graph, figure) and avoid near-duplicate items.'
  );
}

export interface NewsSeed {
  title: string;
  source?: string;
  publishedAt?: string;
  url?: string;
  snippet?: string;
}

export function buildNewsCaseStudyBriefing(items: NewsSeed[]): string {
  const clean = (Array.isArray(items) ? items : [])
    .filter((i) => i && i.title)
    .slice(0, 8)
    .map((i) => ({
      headline: String(i.title).slice(0, 180),
      source: String(i.source || 'News').slice(0, 60),
      published: String(i.publishedAt || '').slice(0, 40),
      snippet: String(i.snippet || '').slice(0, 320),
    }));
  if (!clean.length) return '';
  return (
    'CURRENT AFFAIRS & NEWS SEEDS (for clever, contemporary case studies):\n' +
    JSON.stringify(clean, null, 1) +
    '\nHow to use: SYNTHESIZE ORIGINAL case studies inspired by these themes. Paraphrase fully; do not copy headlines or paragraphs. ' +
    'Keep only facts you are confident are stable, anchor case studies with a date/source where you state a fact, and never invent statistics, names or quotes. ' +
    'A case study must carry an answerable analytical task (interpret, infer, evaluate, recommend), not just decorative context. ' +
    'If a seed is too recent or unverifiable, use the theme without asserting its specifics.'
  );
}
