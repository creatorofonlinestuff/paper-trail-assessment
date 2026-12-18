/**
 * Multimodal resource inspection.
 *
 * The AI model is the primary inspector. This module owns the contract, a local
 * deterministic fallback, and the progress summary shown to teachers. It never
 * filters a resource out by subject: every uploaded file is inspected.
 */

export type StimulusKind = 'table' | 'passage' | 'diagram' | 'graph' | 'case_study' | 'data_set' | 'formula' | 'other';

export interface DetectedStimulus {
  id: string;
  kind: StimulusKind;
  title: string;
  content: string;
  page?: number;
  sourceResourceId: string;
}

export interface ResourceInspection {
  resourceId: string;
  title: string;
  mimeType: string;
  subject: string;
  subjectConfidence: number;
  level: string;
  levelConfidence: number;
  keyConcepts: string[];
  stimuli: DetectedStimulus[];
  readability: 'readable' | 'partial' | 'unreadable';
  warnings: string[];
  source: 'ai' | 'local';
}

export interface InspectableResource {
  id?: string;
  title?: string;
  filename?: string;
  mimeType?: string;
  mime_type?: string;
  extractedText?: string;
  extracted_text?: string;
  dataUrl?: string;
  data_url?: string;
}

export interface InspectionSummary {
  resourceCount: number;
  readableCount: number;
  subjects: string[];
  concepts: string[];
  stimuli: DetectedStimulus[];
  stimuliByKind: Record<string, number>;
  recommendedMarks: number;
  headline: string;
  warnings: string[];
}

const SUBJECT_HINTS: Array<[string, RegExp]> = [
  ['Mathematics', /\b(equation|theorem|algebra|geometry|calculus|probability|integer|triangle|graph of)\b/i],
  ['Physics', /\b(force|velocity|acceleration|circuit|voltage|energy|wave|momentum|mirror|lens)\b/i],
  ['Chemistry', /\b(molecule|reaction|bond|acid|alkali|mole|oxidation|periodic)\b/i],
  ['Biology', /\b(cell|enzyme|osmosis|dna|organism|photosynthesis|gene|tissue)\b/i],
  ['English', /\b(essay|poem|narrator|metaphor|paragraph|author|language)\b/i],
  ['History', /\b(century|revolution|treaty|empire|war|source [a-d])\b/i],
  ['Geography', /\b(climate|population|river|urban|sustainable|map|rainfall)\b/i],
  ['Economics', /\b(demand|supply|inflation|market|gdp|elasticity)\b/i],
  ['Computer Science', /\b(algorithm|variable|function|database|binary|code|python|java)\b/i],
  ['Psychology', /\b(behaviou?r|cognitive|experiment|participant|memory|conditioning)\b/i],
];

const LEVEL_HINTS: Array<[string, RegExp]> = [
  ['Early years / PYP', /\b(kindergarten|early years|pyp|grade [1-5]\b|class [1-5]\b)\b/i],
  ['MYP / Middle school', /\b(myp|middle school|grade [6-8]\b|class [6-8]\b)\b/i],
  ['IGCSE / Class 9-10', /\b(igcse|gcse|class (9|10)\b|grade (9|10)\b)\b/i],
  ['A-Level / DP / Class 11-12', /\b(a[- ]?level|\bdp\b|class (11|12)\b|grade (11|12)\b|jee|neet)\b/i],
];

function asText(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function slug(value: string, fallback: string): string {
  const out = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return out || fallback;
}

export function guessSubject(text: string): { subject: string; confidence: number } {
  const haystack = String(text || '');
  let best = { subject: 'Interdisciplinary', confidence: 0.2, hits: 0 };
  for (const [subject, pattern] of SUBJECT_HINTS) {
    const matches = haystack.match(new RegExp(pattern.source, 'gi'));
    const hits = matches ? matches.length : 0;
    if (hits > best.hits) best = { subject, confidence: Math.min(0.95, 0.45 + hits * 0.1), hits };
  }
  return { subject: best.subject, confidence: best.confidence };
}

export function guessLevel(text: string): { level: string; confidence: number } {
  const haystack = String(text || '');
  for (const [level, pattern] of LEVEL_HINTS) {
    if (pattern.test(haystack)) return { level, confidence: 0.8 };
  }
  return { level: 'Unspecified level', confidence: 0.2 };
}

function extractTables(text: string): Array<{ title: string; content: string }> {
  const lines = text.split(/\r?\n/);
  const out: Array<{ title: string; content: string }> = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!/\|/.test(lines[i]) || !/\|\s*:?-{3,}/.test(lines[i + 1] || '')) continue;
    const block: string[] = [];
    let cursor = i;
    while (cursor < lines.length && /\|/.test(lines[cursor])) {
      block.push(lines[cursor].trim());
      cursor += 1;
    }
    if (block.length >= 3) {
      const header = block[0].split('|').map((cell) => cell.trim()).filter(Boolean)[0] || 'Data table';
      out.push({ title: header, content: block.join('\n').slice(0, 1600) });
      i = cursor - 1;
    }
  }
  return out.slice(0, 4);
}

function extractFigureCaptions(text: string): Array<{ title: string; content: string }> {
  const out: Array<{ title: string; content: string }> = [];
  const pattern = /(?:^|\n)\s*((?:figure|fig\.?|table|graph|chart|diagram|map|source|extract)\s*\d*[^\n]{0,100})\n([\s\S]{0,500}?)(?=\n\s*\n|\n(?:figure|fig\.?|table|graph|chart|diagram|map|source|extract)\s*\d|\n#{1,3}\s|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) && out.length < 4) {
    const title = asText(match[1], 100);
    const content = asText(`${match[1]} ${match[2]}`, 1200);
    if (content.length >= 40) out.push({ title, content });
  }
  return out;
}

export function extractKeyConcepts(text: string, max = 8): string[] {
  const concepts: string[] = [];
  const seen = new Set<string>();
  const push = (value: string) => {
    const clean = asText(value, 80).replace(/[.;:,]$/, '');
    const key = clean.toLowerCase();
    if (clean.length < 3 || seen.has(key)) return;
    seen.add(key);
    concepts.push(clean);
  };
  const source = String(text || '');
  for (const line of source.split(/\r?\n/)) {
    if (concepts.length >= max) break;
    const trimmed = line.trim();
    if (/^#{1,4}\s+\S/.test(trimmed)) {
      push(trimmed.replace(/^#{1,4}\s+/, ''));
      continue;
    }
    const definition = trimmed.match(
      /^([A-Z][A-Za-z0-9 ()/-]{2,50}?)\s+(?:is|are|means|refers to|is defined as)\s+[^.]{10,160}\./,
    );
    if (definition) push(definition[1]);
  }
  for (const line of source.split(/\r?\n/)) {
    if (concepts.length >= max) break;
    const trimmed = line.trim();
    if (trimmed.length >= 8 && trimmed.length <= 70 && !/[.!?]$/.test(trimmed) && /^[A-Z0-9][\w\s&()/'-]+$/.test(trimmed)) {
      push(trimmed);
    }
  }
  return concepts.slice(0, max);
}

export function detectStimuliFromText(text: string, resourceId: string): DetectedStimulus[] {
  const stimuli: DetectedStimulus[] = [];
  const push = (kind: StimulusKind, title: string, content: string) => {
    if (!content || content.length < 30) return;
    stimuli.push({
      id: `stim-${slug(resourceId, 'res')}-${stimuli.length + 1}`,
      kind,
      title: asText(title, 100) || `${kind} ${stimuli.length + 1}`,
      content: content.slice(0, 1800),
      sourceResourceId: resourceId,
    });
  };
  for (const table of extractTables(text)) push('table', table.title, table.content);
  for (const figure of extractFigureCaptions(text)) {
    const kind: StimulusKind = /graph|chart/i.test(figure.title)
      ? 'graph'
      : /table/i.test(figure.title)
        ? 'table'
        : /case|source|extract/i.test(figure.title)
          ? 'case_study'
          : 'diagram';
    push(kind, figure.title, figure.content);
  }
  const paragraphs = String(text || '')
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 350 && !/\|/.test(part));
  if (paragraphs[0]) push('passage', 'Extended passage', paragraphs[0]);
  const numericLines = String(text || '')
    .split(/\r?\n/)
    .filter((line) => (line.match(/\d+(\.\d+)?/g) || []).length >= 3);
  if (numericLines.length >= 4) push('data_set', 'Numeric data set', numericLines.slice(0, 14).join('\n'));
  const formulaLines = String(text || '')
    .split(/\r?\n/)
    .filter((line) => /[A-Za-z]\s*=\s*[^=]/.test(line) && line.length < 160);
  if (formulaLines.length >= 2) push('formula', 'Formula sheet', formulaLines.slice(0, 10).join('\n'));
  return stimuli.slice(0, 8);
}

export function inspectResourceLocally(resource: InspectableResource, index = 0): ResourceInspection {
  const resourceId = String(resource.id || `resource-${index + 1}`);
  const title = String(resource.title || resource.filename || `Resource ${index + 1}`);
  const text = String(resource.extractedText ?? resource.extracted_text ?? '').trim();
  const hasBinary = Boolean(dataUrlToMediaPart(resource.dataUrl ?? resource.data_url));
  const subject = guessSubject(`${title} ${text}`);
  const level = guessLevel(`${title} ${text}`);
  const stimuli = text ? detectStimuliFromText(text, resourceId) : [];
  const readability: ResourceInspection['readability'] = !text
    ? hasBinary
      ? 'partial'
      : 'unreadable'
    : text.length < 120
      ? 'partial'
      : 'readable';
  return {
    resourceId,
    title,
    mimeType: String(resource.mimeType || resource.mime_type || 'application/octet-stream'),
    subject: subject.subject,
    subjectConfidence: subject.confidence,
    level: level.level,
    levelConfidence: level.confidence,
    keyConcepts: extractKeyConcepts(text),
    stimuli,
    readability,
    warnings: !text
      ? [
          hasBinary
            ? 'No extracted text. Binary file is forwarded to the multimodal model when supported.'
            : 'No extracted text or binary payload. Never invent its contents.',
        ]
      : [],
    source: 'local',
  };
}

export function dataUrlToMediaPart(value: unknown): { mimeType: string; base64: string } | null {
  const text = String(value || '').trim();
  const match = text.match(
    /^data:((?:image\/(?:png|jpeg|jpg|webp|gif))|application\/pdf);base64,([A-Za-z0-9+/=\s]+)$/i,
  );
  if (!match) return null;
  const base64 = match[2].replace(/\s+/g, '');
  if (!base64 || base64.length > 11_000_000) return null;
  const mimeType = match[1].toLowerCase();
  return { mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType, base64 };
}

const STIMULUS_KINDS = new Set<StimulusKind>([
  'table',
  'passage',
  'diagram',
  'graph',
  'case_study',
  'data_set',
  'formula',
  'other',
]);

export function parseResourceInspection(raw: any, fallback: ResourceInspection): ResourceInspection {
  if (!raw || typeof raw !== 'object') {
    return { ...fallback, warnings: [...fallback.warnings, 'AI inspection was empty; used local inspection.'] };
  }
  const concepts = Array.isArray(raw.keyConcepts)
    ? raw.keyConcepts.map((value: unknown) => asText(value, 80)).filter(Boolean).slice(0, 10)
    : fallback.keyConcepts;
  const stimuli = Array.isArray(raw.stimuli)
    ? raw.stimuli
        .map((item: any, i: number) => {
          const kind = String(item?.kind || '').toLowerCase() as StimulusKind;
          const content = asText(item?.content, 1800);
          if (!STIMULUS_KINDS.has(kind) || content.length < 20) return null;
          return {
            id: `stim-${slug(fallback.resourceId, 'res')}-ai-${i + 1}`,
            kind,
            title: asText(item?.title, 100) || `${kind} ${i + 1}`,
            content,
            page: Number.isFinite(Number(item?.page)) ? Number(item.page) : undefined,
            sourceResourceId: fallback.resourceId,
          } satisfies DetectedStimulus;
        })
        .filter((item: DetectedStimulus | null): item is DetectedStimulus => Boolean(item))
        .slice(0, 8)
    : fallback.stimuli;
  const confidence = (value: unknown, fb: number) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fb;
  };
  const readability = ['readable', 'partial', 'unreadable'].includes(String(raw.readability))
    ? (String(raw.readability) as ResourceInspection['readability'])
    : fallback.readability;
  return {
    resourceId: fallback.resourceId,
    title: fallback.title,
    mimeType: fallback.mimeType,
    subject: asText(raw.subject, 80) || fallback.subject,
    subjectConfidence: confidence(raw.subjectConfidence, fallback.subjectConfidence),
    level: asText(raw.level, 80) || fallback.level,
    levelConfidence: confidence(raw.levelConfidence, fallback.levelConfidence),
    keyConcepts: concepts,
    stimuli,
    readability,
    warnings: Array.isArray(raw.warnings)
      ? raw.warnings.map((value: unknown) => asText(value, 160)).filter(Boolean).slice(0, 6)
      : fallback.warnings,
    source: 'ai',
  };
}

export function summarizeInspections(inspections: ResourceInspection[]): InspectionSummary {
  const list = Array.isArray(inspections) ? inspections.filter(Boolean) : [];
  const concepts = Array.from(new Set(list.flatMap((item) => item.keyConcepts))).slice(0, 20);
  const stimuli = list.flatMap((item) => item.stimuli);
  const stimuliByKind: Record<string, number> = {};
  for (const stimulus of stimuli) stimuliByKind[stimulus.kind] = (stimuliByKind[stimulus.kind] || 0) + 1;
  const subjects = Array.from(new Set(list.map((item) => item.subject).filter(Boolean)));
  const recommendedMarks = Math.max(
    10,
    Math.min(100, Math.round((10 + stimuli.length * 5 + concepts.length * 2) / 5) * 5),
  );
  const readableCount = list.filter((item) => item.readability !== 'unreadable').length;
  const warnings = Array.from(new Set(list.flatMap((item) => item.warnings))).slice(0, 6);
  const kindSummary = Object.entries(stimuliByKind)
    .map(([kind, count]) => `${count} ${kind.replace('_', ' ')}`)
    .join(', ');
  return {
    resourceCount: list.length,
    readableCount,
    subjects,
    concepts,
    stimuli,
    stimuliByKind,
    recommendedMarks,
    headline: `Detected ${concepts.length} key concept(s)${
      stimuli.length ? ` + ${kindSummary}` : ''
    } → ready for a ${recommendedMarks}-mark paper`,
    warnings,
  };
}

export function buildBatchInspectionPrompt(resources: InspectableResource[]): string {
  const payload = (resources || []).slice(0, 12).map((resource, index) => ({
    resourceId: String(resource.id || `resource-${index + 1}`),
    title: String(resource.title || resource.filename || `Resource ${index + 1}`),
    mimeType: String(resource.mimeType || resource.mime_type || ''),
    hasAttachedFile: Boolean(resource.dataUrl || resource.data_url),
    text: String(resource.extractedText ?? resource.extracted_text ?? '').slice(0, 6000),
  }));
  return [
    'You are inspecting uploaded school resources for an exam generator. Read EVERY resource below. Do not skip a resource because its subject looks unrelated, and never filter by subject or tag.',
    'Image or PDF attachments may accompany this request. Inspect every attached file too, and match it to its resourceId using the order and mimeType in the list.',
    'For each resource return: resourceId, subject, subjectConfidence (0..1), level, levelConfidence, keyConcepts (max 8), stimuli (max 6, each {kind, title, content, page?}), readability ("readable" | "partial" | "unreadable"), warnings (max 4).',
    'Allowed stimulus kinds: table, passage, diagram, graph, case_study, data_set, formula, other.',
    'A stimulus must be copied or faithfully described from the resource, not invented. For a file with no text, return readability "unreadable" and a warning instead of guessing its contents.',
    'Return JSON only: {"inspections":[...]}.',
    `RESOURCES:\n${JSON.stringify(payload)}`,
  ].join('\n\n');
}
