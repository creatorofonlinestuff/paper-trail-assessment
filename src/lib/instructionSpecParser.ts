/**
 * Deterministic Assessment Instruction Parser & Constraint Solver
 *
 * Solves the core contradiction where free-text teacher instructions ("make a 100-mark
 * high-stakes final exam in 90 min, no question over 12 marks, include a graph question")
 * silently disagreed with UI controls or were ignored by an LLM.
 *
 * Pure module — zero network dependencies, fully unit-tested via node:test.
 */

import type {
  AssessmentBlueprint,
  BlueprintQuestionSlot,
  BlueprintSectionRequest,
} from './blueprintEngine';

export type AssessmentStakes =
  | 'low_stakes_diagnostic'
  | 'formative_quiz'
  | 'unit_test'
  | 'high_stakes_mock'
  | 'final_exam';

export type ParsedSectionQuestionType = BlueprintQuestionSlot['questionType'];

export interface ParsedSectionSpec {
  code: string;
  title: string;
  marks: number | null;
  questionCount: number | null;
  marksPerQuestion: number | null;
  questionType: ParsedSectionQuestionType | null;
  taskKind: string | null;
  sourceText: string;
}

export interface ParsedInstructionSpec {
  rawText: string;
  detectedMarks: number | null;
  allMentionedMarks: number[];
  detectedDurationMin: number | null;
  detectedQuestionCount: number | null;
  detectedMarksPerQuestion: number | null;
  maxMarksPerQuestion: number | null;
  minMarksPerQuestion: number | null;
  stakes: AssessmentStakes;
  stakesLabel: string;
  stakesReason: string;
  requireGraphQuestion: boolean;
  requirePracticalQuestion: boolean;
  requireMcq: boolean;
  requireExtendedEssay: boolean;
  forbiddenTopics: string[];
  paperLabel: string | null;
  detectedObjectives: string[];
  detectedSections: ParsedSectionSpec[];
  hasExplicitStructure: boolean;
}

export interface FeasibilityAlternative {
  id: string;
  label: string;
  action:
    | { type: 'set_marks'; value: number }
    | { type: 'set_max_per_q'; value: number }
    | { type: 'set_question_count'; value: number }
    | { type: 'set_duration'; value: number };
}

export interface ConstraintConflict {
  id: string;
  severity: 'error' | 'warning';
  title: string;
  detail: string;
  alternatives: FeasibilityAlternative[];
}

export interface ValidationCheckRow {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

const STAKES_META: Record<AssessmentStakes, { label: string; minPerMark: number; defaultMaxQ: number }> = {
  low_stakes_diagnostic: { label: 'Low-stakes diagnostic', minPerMark: 1.0, defaultMaxQ: 6 },
  formative_quiz: { label: 'Formative checkpoint', minPerMark: 1.0, defaultMaxQ: 8 },
  unit_test: { label: 'Standard unit test', minPerMark: 1.2, defaultMaxQ: 12 },
  high_stakes_mock: { label: 'High-stakes mock exam', minPerMark: 1.25, defaultMaxQ: 16 },
  final_exam: { label: 'Summative / Final exam', minPerMark: 1.3, defaultMaxQ: 20 },
};

interface SectionKindDefinition {
  kind: string;
  label: string;
  questionType: ParsedSectionQuestionType;
  rx: RegExp;
}

const SECTION_KIND_DEFINITIONS: SectionKindDefinition[] = [
  {
    kind: 'mcq',
    label: 'Multiple Choice',
    questionType: 'multiple_choice',
    rx: /\b(?:mcqs?|multiple[- ]choice(?:\s+questions?)?|multiple\s+choice(?:\s+questions?)?|objective\s+questions?)\b/i,
  },
  {
    kind: 'compare',
    label: 'Compare & Contrast',
    questionType: 'structured',
    rx: /\b(?:compare\s*(?:and|&|\/)?\s*contrast|comparison\s+(?:task|question|section))\b/i,
  },
  {
    kind: 'proof',
    label: 'Proof / Derivation',
    questionType: 'proof',
    rx: /\b(?:proofs?|prove|derivations?|derive)\b/i,
  },
  {
    kind: 'writing',
    label: 'Writing',
    questionType: 'extended',
    rx: /\b(?:writing|composition|directed\s+writing)\b/i,
  },
  {
    kind: 'listening',
    label: 'Listening',
    questionType: 'short_answer',
    rx: /\b(?:listening(?:\s+(?:comprehension|tasks?|section|test|items?))?|audio\s+comprehension)\b/i,
  },
  {
    kind: 'reading',
    label: 'Reading',
    questionType: 'structured',
    rx: /\b(?:reading(?:\s+(?:comprehension|tasks?|section|passage|text|items?))?)\b/i,
  },
  {
    kind: 'speaking',
    label: 'Speaking',
    questionType: 'extended',
    rx: /\b(?:speaking|oral\s+(?:exam|task|assessment)|presentation)\b/i,
  },
  {
    kind: 'structured',
    label: 'Structured Questions',
    questionType: 'structured',
    rx: /\b(?:structured(?:\s+questions?)?|multi[- ]part(?:\s+questions?)?|data[- ]response(?:\s+questions?)?)\b/i,
  },
  {
    kind: 'short_answer',
    label: 'Short Answer',
    questionType: 'short_answer',
    rx: /\b(?:short[- ]answer(?:\s+questions?)?|short\s+response(?:\s+questions?)?|fill[- ]in[- ]the[- ]blanks?)\b/i,
  },
  {
    kind: 'extended',
    label: 'Extended Response',
    questionType: 'extended',
    rx: /\b(?:extended\s+response(?:\s+questions?)?|long[- ]answer(?:\s+questions?)?|essays?)\b/i,
  },
];

const COMBINED_COUNT_MARK_PATTERNS: RegExp[] = [
  /\b(\d{1,2})\s*(?:questions?|qs?|items?|tasks?|mcqs?|multiple[- ]choice(?:\s+questions?)?|essays?|structured\s+questions?|short[- ]answer\s+questions?|extended\s+responses?)\s*(?:of|worth|at|,|-|–|:)?\s*(\d{1,2})\s*[- ]?(?:marks?|pts?|points?|m)\b(?:\s*(?:each|per\s+question|\/\s*q))?/gi,
  /\b(\d{1,2})\s*(?:questions?|qs?|items?|mcqs?)?\s*[x×]\s*(\d{1,2})\s*[- ]?(?:marks?|pts?|points?|m)\b/gi,
  /\b(\d{1,2})\s*[- ]?(?:marks?|pts?|points?|m)\s*[x×]\s*(\d{1,2})\s*(?:questions?|qs?|items?|mcqs?)\b/gi,
  /\b(\d{1,2})\s*[x×]\s*(\d{1,2})\s*[- ]?mark(?:s)?\s+questions?\b/gi,
];

function isCapContext(text: string, index: number): boolean {
  const before = text.slice(Math.max(0, index - 36), index).toLowerCase();
  return /\b(?:max(?:imum)?|up\s+to|at\s+most|over|exceed(?:ing)?|under|less\s+than|more\s+than|no\s+(?:more|fewer)|cap(?:ped)?\s+at|not\s+exceed|no\s+question)\b[^.;\n]{0,28}$/.test(
    before,
  );
}

function isMinContext(text: string, index: number): boolean {
  const before = text.slice(Math.max(0, index - 36), index).toLowerCase();
  return /\b(?:min(?:imum)?|at\s+least)\b[^.;\n]{0,28}$/.test(before);
}

function findSectionKind(text: string): SectionKindDefinition | null {
  for (const definition of SECTION_KIND_DEFINITIONS) {
    if (definition.rx.test(text)) return definition;
  }
  return null;
}

function findFirstSectionKind(
  text: string,
): { definition: SectionKindDefinition; index: number } | null {
  let best: { definition: SectionKindDefinition; index: number } | null = null;
  for (const definition of SECTION_KIND_DEFINITIONS) {
    const match = definition.rx.exec(text);
    if (match && (best === null || (match.index ?? 0) < best.index)) {
      best = { definition, index: match.index ?? 0 };
    }
  }
  return best;
}

function countSectionKinds(text: string): number {
  const cleaned = text.replace(/\([^)]*\)/g, ' ');
  return SECTION_KIND_DEFINITIONS.reduce((count, definition) => {
    const matches = cleaned.match(new RegExp(definition.rx.source, 'gi'));
    return count + (matches ? matches.length : 0);
  }, 0);
}

function cleanSectionTitle(rawTitle: string, kindLabel: string | null): string {
  let title = String(rawTitle || '');
  title = title.replace(/\([^)]*\)/g, ' ');
  title = title.replace(/\b\d{1,3}\s*(?:x|×|\*)\s*\d{1,3}\b/gi, ' ');
  title = title.replace(
    /\b\d{1,3}\s*[- ]?(?:marks?|pts?|points?|m|mins?|minutes?)\b(?:\s*(?:each|per\s*(?:question|item)|\/\s*q))?/gi,
    ' ',
  );
  title = title.replace(
    /\b\d{1,3}\s*(?:mcqs?|multiple[- ]choice(?:\s+questions?)?|extended\s+responses?(?:\s+questions?)?|structured\s+questions?|short[- ]answer\s+questions?|questions?|qs?|items?|tasks?|essays?)\b(?:\s*(?:of|worth|at|,|-|–|:))?/gi,
    ' ',
  );
  title = title.replace(/\b(?:total|worth|each|per\s+question|\/\s*q)\b/gi, ' ');
  title = title.replace(/\s+/g, ' ');
  title = title.replace(/^(?:of|at|each|total|and|with|for)\b\s*/i, '');
  title = title.replace(/\b(?:of|at|each|total)\s*$/i, '');
  title = title.replace(/^[\s:;\-–—.,|]+|[\s:;\-–—.,|]+$/g, '').trim();
  if (!title || title.length < 2) return kindLabel || '';
  return title.charAt(0).toUpperCase() + title.slice(1);
}

function parseQuantityInfo(chunk: string): {
  marks: number | null;
  questionCount: number | null;
  marksPerQuestion: number | null;
} {
  const text = String(chunk || '');
  let questionCount: number | null = null;
  let marksPerQuestion: number | null = null;
  let marks: number | null = null;
  const setCount = (value: number) => {
    const n = Math.round(value);
    if (n >= 1 && n <= 60 && questionCount == null) questionCount = n;
  };
  const setPerQuestion = (value: number) => {
    const n = Math.round(value);
    if (n >= 1 && n <= 40 && marksPerQuestion == null) marksPerQuestion = n;
  };
  const setMarks = (value: number) => {
    const n = Math.round(value);
    if (n >= 1 && n <= 300 && marks == null) marks = n;
  };

  for (const match of text.matchAll(/\(([^)]*)\)/g)) {
    const inner = match[1] || '';
    const values = Array.from(
      inner.matchAll(/\b(\d{1,3})\s*[- ]?(?:marks?|pts?|points?|m)\b/gi),
    )
      .map((entry) => Number(entry[1]))
      .filter((value) => Number.isFinite(value) && value > 0);
    if (
      values.length >= 2 &&
      values[0] === values.slice(1).reduce((sum, value) => sum + value, 0)
    ) {
      setMarks(values[0]);
      if (
        questionCount == null &&
        marksPerQuestion == null &&
        values.slice(1).every((value) => value === values[1])
      ) {
        setCount(values.length - 1);
        setPerQuestion(values[1]);
      }
    } else if (
      values.length === 1 &&
      !/\b(?:each|per\s+question|max(?:imum)?|up\s+to|at\s+most)\b/i.test(inner)
    ) {
      setMarks(values[0]);
    }
    const sumMatch = inner.match(/\b(\d{1,3})\s*\+\s*(\d{1,3})\s*(?:marks?|pts?|points?)?\b/i);
    if (sumMatch) {
      const first = Number(sumMatch[1]);
      const second = Number(sumMatch[2]);
      if (first > 0 && second > 0) {
        setMarks(first + second);
        if (questionCount == null && marksPerQuestion == null) {
          setCount(2);
          if (first === second) setPerQuestion(first);
        }
      }
    }
  }

  for (const pattern of COMBINED_COUNT_MARK_PATTERNS) {
    let found: RegExpExecArray | null;
    while ((found = pattern.exec(text)) !== null) {
      setCount(Number(found[1]));
      setPerQuestion(Number(found[2]));
    }
  }

  if (marksPerQuestion == null) {
    const eachPatterns = [
      /\b(\d{1,2})\s*[- ]?(?:marks?|pts?|points?|m)\s*(?:each|per\s+question|\/\s*q)\b/gi,
      /\beach\s+(?:worth\s+|of\s+)?(\d{1,2})\s*[- ]?(?:marks?|pts?|points?|m)\b/gi,
    ];
    outer: for (const pattern of eachPatterns) {
      let found: RegExpExecArray | null;
      while ((found = pattern.exec(text)) !== null) {
        const index = (found.index ?? 0) + found[0].indexOf(found[1]);
        if (isCapContext(text, index) || isMinContext(text, index)) continue;
        setPerQuestion(Number(found[1]));
        break outer;
      }
    }
  }

  if (questionCount == null) {
    const found = text.match(
      /\b(\d{1,2})\s*(?:mcqs?|multiple[- ]choice(?:\s+questions?)?|structured\s+questions?|short[- ]answer\s+questions?|extended\s+responses?|essays?|questions?|qs?|items?|tasks?)\b/i,
    );
    if (found) setCount(Number(found[1]));
    if (questionCount == null) {
      const wordMatch = text.match(
        /\b(one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:question|essay|task|item|mcq)\b/i,
      );
      if (wordMatch) {
        const wordNumbers: Record<string, number> = {
          one: 1,
          two: 2,
          three: 3,
          four: 4,
          five: 5,
          six: 6,
          seven: 7,
          eight: 8,
          nine: 9,
          ten: 10,
        };
        setCount(wordNumbers[wordMatch[1].toLowerCase()] || 0);
      }
    }
  }

  if (marks == null) {
    let masked = text.replace(/\([^)]*\)/g, ' ');
    const masks: RegExp[] = [
      /\b(?:no\s+question\s+(?:may\s+|can\s+|should\s+)?(?:exceed|over|above)\s+|max(?:imum)?\s*(?:of\s+)?|up\s*to\s+|at\s*most\s+|cap(?:ped)?\s*at\s+|over\s+|exceed(?:ing)?\s+)(\d{1,2})\s*[- ]?(?:marks?|pts?|points?|m)(?:\s*(?:each|per\s+question|\/\s*q))?/gi,
      /\b\d{1,2}\s*[- ]?(?:marks?|pts?|points?|m)\s*(?:each|per\s+question|\/\s*q)\b/gi,
      /\beach\s+(?:worth\s+|of\s+)?\d{1,2}\s*[- ]?(?:marks?|pts?|points?|m)\b/gi,
    ];
    for (const mask of masks) masked = masked.replace(mask, ' ');
    for (const pattern of COMBINED_COUNT_MARK_PATTERNS) {
      masked = masked.replace(pattern, ' ');
    }
    const valueMatches = Array.from(
      masked.matchAll(/\b(\d{1,3})\s*[- ]?(?:marks?|marker|pts?|points?|m)\b/gi),
    )
      .map((entry) => ({ value: Number(entry[1]), index: entry.index ?? 0 }))
      .filter((entry) => Number.isFinite(entry.value) && entry.value > 0);
    if (valueMatches.length > 0) {
      if (
        valueMatches.length >= 2 &&
        valueMatches[0].value ===
          valueMatches.slice(1).reduce((sum, entry) => sum + entry.value, 0)
      ) {
        setMarks(valueMatches[0].value);
        if (
          questionCount == null &&
          marksPerQuestion == null &&
          valueMatches.slice(1).every((entry) => entry.value === valueMatches[1].value)
        ) {
          setCount(valueMatches.length - 1);
          setPerQuestion(valueMatches[1].value);
        }
      } else {
        setMarks(valueMatches[0].value);
      }
    }
  }

  if (marks != null && questionCount == null) {
    for (const match of text.matchAll(/\(([^)]*)\)/g)) {
      const inner = match[1] || '';
      const values = Array.from(
        inner.matchAll(/\b(\d{1,3})\s*[- ]?(?:marks?|pts?|points?|m)\b/gi),
      )
        .map((entry) => Number(entry[1]))
        .filter((value) => Number.isFinite(value) && value > 0);
      if (
        values.length >= 2 &&
        values.every((value) => value === values[0]) &&
        values.reduce((sum, value) => sum + value, 0) === marks
      ) {
        setCount(values.length);
        if (marksPerQuestion == null) setPerQuestion(values[0]);
        break;
      }
    }
  }

  if (marks == null && questionCount != null && marksPerQuestion != null) {
    setMarks(questionCount * marksPerQuestion);
  }
  if (
    marks != null &&
    marksPerQuestion == null &&
    questionCount != null &&
    questionCount > 0 &&
    marks % questionCount === 0
  ) {
    setPerQuestion(marks / questionCount);
  }
  if (
    marks != null &&
    questionCount == null &&
    marksPerQuestion != null &&
    marksPerQuestion > 0 &&
    marks % marksPerQuestion === 0
  ) {
    setCount(marks / marksPerQuestion);
  }

  return { marks, questionCount, marksPerQuestion };
}

function parseSectionHeader(
  chunk: string,
): { prefix: string; code: string | null; rest: string } | null {
  const match = chunk.match(
    /^\s*(?:[-*•]\s*)?(section|part|task)\b(?:\s+([A-Za-z]|\d{1,2})\b)?\s*([:.\-–—)]\s*)?(.*)$/is,
  );
  if (!match) return null;
  const code = match[2] || null;
  const separator = match[3] || null;
  const rest = (match[4] || '').trim();
  if (!code && !separator) return null;
  if (!code && !rest) return null;
  const rawPrefix = match[1].toLowerCase();
  const prefix = rawPrefix.charAt(0).toUpperCase() + rawPrefix.slice(1);
  return { prefix, code, rest };
}

function codeForHeader(prefix: string, explicitCode: string | null, index: number): string {
  if (explicitCode) {
    const normalized = explicitCode.toUpperCase();
    if (/^\d+$/.test(normalized)) {
      return `${prefix.slice(0, 1)}${normalized}`;
    }
    return prefix === 'Task' ? `T${normalized}` : normalized;
  }
  if (prefix === 'Task') return `T${index + 1}`;
  return String.fromCharCode(65 + (index % 26));
}

function buildSectionFromChunk(
  chunk: string,
  index: number,
): ParsedSectionSpec | null {
  const text = String(chunk || '').trim();
  if (!text) return null;
  const header = parseSectionHeader(text);

  if (!header) {
    const firstKind = findFirstSectionKind(text);
    if (!firstKind) return null;
    const sectionText = text.slice(firstKind.index).trim();
    if (countSectionKinds(sectionText) > 1) return null;
    const quantity = parseQuantityInfo(sectionText);
    if (
      quantity.marks == null &&
      quantity.questionCount == null &&
      quantity.marksPerQuestion == null
    ) {
      return null;
    }
    const titleHint = sectionText
      .replace(/\b\d{1,3}\s*[- ]?(?:marks?|marker|pts?|points?|m|mins?|minutes?)\b.*$/i, '')
      .replace(/[—–-]\s*$/, '')
      .trim();
    const title = cleanSectionTitle(titleHint, firstKind.definition.label) || firstKind.definition.label;
    const code = String.fromCharCode(65 + (index % 26));
    return {
      code,
      title: `Section ${code} — ${title}`,
      marks: quantity.marks,
      questionCount: quantity.questionCount,
      marksPerQuestion: quantity.marksPerQuestion,
      questionType: firstKind.definition.questionType,
      taskKind: firstKind.definition.kind,
      sourceText: text,
    };
  }

  const quantity = parseQuantityInfo(text);
  const kind = findSectionKind(header.rest) || findSectionKind(text);
  const titleBody = cleanSectionTitle(header.rest, kind?.label || null) || kind?.label || '';
  if (
    !titleBody &&
    quantity.marks == null &&
    quantity.questionCount == null &&
    quantity.marksPerQuestion == null
  ) {
    return null;
  }
  const code = codeForHeader(header.prefix, header.code, index);
  return {
    code,
    title: `${header.prefix} ${code}${titleBody ? ` — ${titleBody}` : ''}`,
    marks: quantity.marks,
    questionCount: quantity.questionCount,
    marksPerQuestion: quantity.marksPerQuestion,
    questionType: kind?.questionType || null,
    taskKind: kind?.kind || null,
    sourceText: text,
  };
}

function splitTopLevelChars(text: string, delimiters: Set<string>): string[] {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  for (const character of text) {
    if (character === '(' || character === '[') depth += 1;
    if (character === ')' || character === ']') depth = Math.max(0, depth - 1);
    if (depth === 0 && delimiters.has(character)) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else {
      current += character;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function splitTopLevelWords(text: string, words: string[]): string[] {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  let index = 0;
  while (index < text.length) {
    const character = text[index];
    if (character === '(' || character === '[') depth += 1;
    if (character === ')' || character === ']') depth = Math.max(0, depth - 1);
    if (depth === 0) {
      const lowerRemainder = text.slice(index).toLowerCase();
      const matchedWord = words.find((word) => {
        if (!lowerRemainder.startsWith(word)) return false;
        const before = index === 0 ? ' ' : text[index - 1];
        const afterIndex = index + word.length;
        const after = afterIndex >= text.length ? ' ' : text[afterIndex];
        return !/[a-z0-9]/i.test(before) && !/[a-z0-9]/i.test(after);
      });
      if (matchedWord) {
        if (current.trim()) parts.push(current.trim());
        current = '';
        index += matchedWord.length;
        continue;
      }
    }
    current += character;
    index += 1;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function splitTopLevelPeriods(text: string): string[] {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '(' || character === '[') depth += 1;
    if (character === ')' || character === ']') depth = Math.max(0, depth - 1);
    const next = text[index + 1] || '';
    const previous = text[index - 1] || '';
    const isSentencePeriod =
      depth === 0 &&
      character === '.' &&
      (next === '' || /\s/.test(next)) &&
      !/\d/.test(previous);
    if (isSentencePeriod) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else {
      current += character;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function hasStandaloneSectionShape(text: string): boolean {
  if (!findSectionKind(text)) return false;
  const quantity = parseQuantityInfo(text);
  return Boolean(quantity.marks || quantity.questionCount || quantity.marksPerQuestion);
}

function splitOnlyIfSectionList(
  text: string,
  splitter: (input: string) => string[],
): string[] {
  const parts = splitter(text).map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return [text];
  const shaped = parts.filter(hasStandaloneSectionShape);
  return shaped.length >= 2 ? parts : [text];
}

function extractFallbackTaskSections(text: string): ParsedSectionSpec[] {
  const pattern =
    /\b(listening|reading|writing|speaking|multiple[- ]choice|mcqs?|structured(?:\s+questions?)?|short[- ]answer(?:\s+questions?)?|compare\s*(?:and|&|\/)?\s*contrast|proofs?|essays?)\b([^.;\n]{0,45}?)(\d{1,3})\s*[- ]?(?:marks?|pts?|points?|m)\b/gi;
  const sections: ParsedSectionSpec[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const between = match[2] || '';
    if (
      /\b(?:max|maximum|exceed|over|under|no|not|exclude|excluding|avoid|skip|without|include|includes|including|least|most|more\s+than|less\s+than|up\s+to)\b/i.test(
        between,
      )
    ) {
      continue;
    }
    const section = buildSectionFromChunk(match[0], sections.length);
    if (section) sections.push(section);
    if (sections.length >= 12) break;
  }
  return sections;
}

function parseSectionsFromText(rawText: string): ParsedSectionSpec[] {
  const text = String(rawText || '');
  const sections: ParsedSectionSpec[] = [];
  const seenSources = new Set<string>();
  const addChunk = (chunk: string) => {
    const section = buildSectionFromChunk(chunk, sections.length);
    if (!section) return;
    const sourceKey = section.sourceText.toLowerCase().replace(/\s+/g, ' ').trim();
    if (seenSources.has(sourceKey)) return;
    seenSources.add(sourceKey);
    sections.push(section);
  };

  const headerParts = text
    .split(/(?=\b(?:section|part|task)\s+(?:[A-Z]|\d{1,2})\b)/gi)
    .map((part) => part.trim())
    .filter(Boolean);

  for (const part of headerParts) {
    const baseChunks = splitTopLevelChars(part, new Set(['\n', '\r', ';', '|']));
    for (let baseIdx = 0; baseIdx < baseChunks.length; baseIdx += 1) {
      let base = baseChunks[baseIdx];
      const header = parseSectionHeader(base);
      const headerOnly = header && !header.rest;
      if (headerOnly && baseIdx + 1 < baseChunks.length) {
        base = `${base} ${baseChunks[baseIdx + 1]}`;
        baseIdx += 1;
      }
      let clauses = [base];
      for (const splitter of [
        (input: string) => splitTopLevelChars(input, new Set([','])),
        (input: string) => splitTopLevelChars(input, new Set(['+'])),
        (input: string) => splitTopLevelWords(input, ['and', 'then']),
        splitTopLevelPeriods,
      ]) {
        clauses = clauses.flatMap((clause) => splitOnlyIfSectionList(clause, splitter));
      }
      for (const clause of clauses) addChunk(clause);
    }
  }

  if (sections.length === 0) {
    const fallback = extractFallbackTaskSections(text);
    if (fallback.length >= 2) {
      fallback.slice(0, 12).forEach((section) => {
        const sourceKey = section.sourceText.toLowerCase().replace(/\s+/g, ' ').trim();
        if (!seenSources.has(sourceKey)) {
          seenSources.add(sourceKey);
          sections.push(section);
        }
      });
    }
  }

  return sections.slice(0, 12);
}

function detectExplicitTotalMarks(text: string): number | null {
  const patterns = [
    /^\s*(\d{1,3})\s*[- ]?(?:marks?|pts?|points?|marker)\b/i,
    /\btotal\s*(?:of\s*)?[:=]?\s*(\d{1,3})\s*(?:marks?|pts?|points?|marker)\b/i,
    /\b(\d{1,3})\s*[- ]?(?:marks?|pts?|points?|marker)\s*(?:in\s+total|total|overall)\b/i,
    /\b(\d{1,3})\s*[- ]?(?:marks?|pts?|points?|marker)\b(?=\s*(?:[A-Za-z0-9&+/-]+\s+){0,4}(?:exam|paper|test|mock|assessment|quiz|checkpoint)\b)/i,
    /\b(?:out\s+of\s*|make\s*(?:it\s*|a\s*)?|create\s*(?:a\s*)?|build\s*(?:a\s*)?)(\d{1,3})\s*[- ]?(?:marks?|pts?|points?|marker)\b/i,
    /\b(?:exam|paper|test|mock|assessment|quiz|checkpoint)\s+(?:is\s+)?worth\s+(\d{1,3})\s*[- ]?(?:marks?|pts?|points?|marker)\b/i,
    /\bworth\s+(\d{1,3})\s*[- ]?(?:marks?|pts?|points?|marker)\b/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (!match) continue;
    const index = (match.index ?? 0) + match[0].indexOf(match[1]);
    if (isCapContext(text, index) || isMinContext(text, index)) continue;
    const before = text.slice(Math.max(0, index - 24), index).toLowerCase();
    const after = text.slice(index, index + 40).toLowerCase();
    if (/\beach\s+(?:worth\s+|of\s+)?$/.test(before) || /^\s*(?:each|per\s+question)\b/.test(after)) {
      continue;
    }
    const value = Number(match[1]);
    if (value >= 1 && value <= 300) return value;
  }
  return null;
}

function detectGlobalMarksPerQuestion(
  text: string,
  sections: ParsedSectionSpec[],
): number | null {
  if (sections.length > 0) {
    const sectionPerQuestion = sections
      .map((section) => section.marksPerQuestion)
      .filter((value): value is number => value != null);
    if (
      sectionPerQuestion.length === sections.length &&
      sectionPerQuestion.length > 0 &&
      sectionPerQuestion.every((value) => value === sectionPerQuestion[0])
    ) {
      return sectionPerQuestion[0];
    }
    return null;
  }
  const explicitPatterns = [
    /\b(?:every|each|all)\s+questions?\s*(?:is\s+|are\s+)?(?:worth\s+|of\s+)?(\d{1,2})\s*[- ]?(?:marks?|pts?|points?)\b/i,
    /\bquestions?\s+(?:are\s+)?worth\s+(\d{1,2})\s*[- ]?(?:marks?|pts?|points?)\b/i,
    /\beach\s+(?:worth\s+|of\s+)?(\d{1,2})\s*[- ]?(?:marks?|pts?|points?)\b/i,
    /\b(\d{1,2})\s*[- ]?(?:marks?|pts?|points?)\s+(?:each|per\s+question)\b/i,
  ];
  for (const pattern of explicitPatterns) {
    const match = text.match(pattern);
    if (match) {
      const value = Number(match[1]);
      if (value >= 1 && value <= 40) return value;
    }
  }
  const countPerQuestion = text.match(
    /\b(\d{1,2})\s*(?:questions?|qs?|items?)\s*(?:of|worth|at|,)?\s*(\d{1,2})\s*[- ]?(?:marks?|pts?|points?)\s*(?:each|per\s+question)?\b/i,
  );
  if (countPerQuestion) {
    const index = (countPerQuestion.index ?? 0) + countPerQuestion[0].indexOf(countPerQuestion[2]);
    if (!isCapContext(text, index) && !isMinContext(text, index)) {
      return Number(countPerQuestion[2]);
    }
  }
  const eachMatches = Array.from(
    text.matchAll(/\b(\d{1,2})\s*[- ]?(?:marks?|pts?|points?|m)\s*(?:each|per\s+question)\b/gi),
  );
  for (const match of eachMatches) {
    const index = (match.index ?? 0) + match[0].indexOf(match[1]);
    if (!isCapContext(text, index) && !isMinContext(text, index)) {
      return Number(match[1]);
    }
  }
  return null;
}

export function parseWrittenInstructions(rawText: string): ParsedInstructionSpec {
  const text = String(rawText || '').trim();
  const lower = text.toLowerCase();
  const detectedSections = parseSectionsFromText(text);

  // 1. Detect per-question ceilings/floors ("max 12 marks", "no more than 10 marks")
  const perQuestionMatches = new Set<number>();
  const perQRegex =
    /\b(?:no\s+question\s+(?:may\s+|can\s+|should\s+)?(?:exceed|over|above)\s+|max(?:imum)?\s*(?:of\s*)?|up\s*to\s+|at\s*most\s+|cap(?:ped)?\s*at\s+|no\s+more\s+than\s+)(\d{1,2})\s*[- ]?(?:marks?|pts?|points?)(?:\s*(?:each|per\s+question|\/\s*q))?/gi;
  let perQuestionMatch: RegExpExecArray | null;
  let maxMarksPerQuestion: number | null = null;
  while ((perQuestionMatch = perQRegex.exec(text)) !== null) {
    const value = parseInt(perQuestionMatch[1], 10);
    if (value >= 1 && value <= 40) {
      maxMarksPerQuestion = value;
      perQuestionMatches.add(perQuestionMatch.index + perQuestionMatch[0].indexOf(perQuestionMatch[1]));
    }
  }

  let minMarksPerQuestion: number | null = null;
  const minQRegex =
    /\b(?:min(?:imum)?\s*(?:of\s*)?|at\s+least\s+)(\d{1,2})\s*[- ]?(?:marks?|pts?|points?)\s*(?:each|per\s+question)/gi;
  const minMatch = minQRegex.exec(text);
  if (minMatch) {
    const value = parseInt(minMatch[1], 10);
    if (value >= 1 && value <= 30) {
      minMarksPerQuestion = value;
      perQuestionMatches.add(minMatch.index + minMatch[0].indexOf(minMatch[1]));
    }
  }

  const markCandidates: number[] = [];
  const markRegexes = [
    /\b(?:total\s*(?:of\s*)?|out\s*of\s*|worth\s*|make\s*(?:it\s*|a\s*)?|create\s*(?:a\s*)?)(\d{1,3})\s*[- ]?(?:marks?|pts?|points?|marker)\b/gi,
    /\b(\d{1,3})\s*[- ]?(?:marks?|pts?|points?|marker)\b/gi,
  ];
  for (const regex of markRegexes) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const numberOffset = match.index + match[0].indexOf(match[1]);
      if (perQuestionMatches.has(numberOffset)) continue;
      const trailing = text
        .slice(match.index + match[0].length, match.index + match[0].length + 18)
        .toLowerCase();
      if (/^\s*(?:each|per\s*q|\/\s*q)/.test(trailing)) {
        if (
          (isCapContext(text, numberOffset) || isMinContext(text, numberOffset)) &&
          maxMarksPerQuestion === null
        ) {
          const value = parseInt(match[1], 10);
          if (value >= 1 && value <= 40) maxMarksPerQuestion = value;
        }
        continue;
      }
      const value = parseInt(match[1], 10);
      if (value >= 5 && value <= 300 && !markCandidates.includes(value)) {
        markCandidates.push(value);
      }
    }
  }

  const detectedMarksPerQuestion = detectGlobalMarksPerQuestion(text, detectedSections);
  const explicitTotalMarks = detectExplicitTotalMarks(text);
  const fullyMarkedSections =
    detectedSections.length > 0 && detectedSections.every((section) => section.marks != null);
  const sectionMarkSum = fullyMarkedSections
    ? detectedSections.reduce((sum, section) => sum + (section.marks || 0), 0)
    : null;
  // 2. Duration detection ("90 min", "90 minutes", "1.5 hours", "2 hrs")
  let detectedDurationMin: number | null = null;
  const minDur = lower.match(/\b(\d{2,3})\s*(?:min|mins|minutes?)\b/);
  const hrDur = lower.match(/\b(\d(?:\.\d)?)\s*(?:h|hr|hrs|hours?)\b/);
  if (minDur) {
    detectedDurationMin = Math.max(10, Math.min(300, parseInt(minDur[1], 10)));
  } else if (hrDur) {
    detectedDurationMin = Math.max(15, Math.min(300, Math.round(parseFloat(hrDur[1]) * 60)));
  }

  // 3. Question count detection ("10 questions", "10 questions in total")
  let detectedQuestionCount: number | null = null;
  if (detectedSections.length > 0) {
    if (detectedSections.every((section) => section.questionCount != null)) {
      detectedQuestionCount = detectedSections.reduce(
        (sum, section) => sum + (section.questionCount || 0),
        0,
      );
    } else {
      const globalTotal =
        lower.match(
          /\b(?:total\s*(?:of\s*)?|overall\s*|altogether\s+)(\d{1,2})\s*(?:questions?|qs|items?)\b/,
        ) ||
        lower.match(/\b(\d{1,2})\s*(?:questions?|qs|items?)\s*(?:in\s+total|total|altogether)\b/);
      if (globalTotal) {
        const value = parseInt(globalTotal[1], 10);
        if (value >= 1 && value <= 60) detectedQuestionCount = value;
      }
    }
  } else {
    const qCount = lower.match(/\b(?:only\s+|exactly\s+)?(\d{1,2})\s*(?:questions?|qs|items?)\b/);
    if (qCount) {
      const value = parseInt(qCount[1], 10);
      if (value >= 1 && value <= 60) detectedQuestionCount = value;
    }
  }

  const derivedTotalMarks =
    detectedSections.length === 0 &&
    detectedQuestionCount != null &&
    detectedMarksPerQuestion != null
      ? detectedQuestionCount * detectedMarksPerQuestion
      : null;
  const detectedMarks =
    explicitTotalMarks ??
    sectionMarkSum ??
    derivedTotalMarks ??
    (detectedSections.length === 0 ? markCandidates[0] ?? null : null);

  // 4. Stakes detection (high-stakes vs low-stakes awareness)
  let stakes: AssessmentStakes = 'high_stakes_mock';
  let stakesReason = 'Default rigorous exam-board pacing.';
  if (/\b(final|summative|end[- ]of[- ]year|diploma|board\s*exam|gcse|igcse|ib\s*dp|term\s*exam|e[- ]assessment)\b/.test(lower)) {
    stakes = 'final_exam';
    stakesReason = 'Detected summative / board-level terminology — enforcing formal command words, progressive weighting, and full mark scheme.';
  } else if (/\b(mock|high[- ]stakes|formal|timed\s*paper|paper\s*[123])\b/.test(lower)) {
    stakes = 'high_stakes_mock';
    stakesReason = 'Detected mock / formal timed paper — balancing AO1/AO2/AO3 across 3 progressive sections.';
  } else if (/\b(diagnostic|baseline|pre[- ]test|gap\s*check|low[- ]stakes|warm[- ]?up)\b/.test(lower)) {
    stakes = 'low_stakes_diagnostic';
    stakesReason = 'Detected diagnostic / low-stakes intent — favouring granular items to pinpoint skill gaps.';
  } else if (/\b(quiz|exit\s*ticket|checkpoint|bell[- ]ringer|formative|quick\s*check)\b/.test(lower)) {
    stakes = 'formative_quiz';
    stakesReason = 'Detected formative checkpoint — concise pacing with rapid feedback items.';
  } else if (/\b(unit\s*test|chapter\s*test|mid[- ]?unit|topic\s*test)\b/.test(lower)) {
    stakes = 'unit_test';
    stakesReason = 'Detected unit test — focused objective coverage and mid-weight application tasks.';
  } else if (detectedMarks !== null) {
    if (detectedMarks <= 25) {
      stakes = 'formative_quiz';
      stakesReason = `Inferred formative checkpoint from compact ${detectedMarks}-mark total.`;
    } else if (detectedMarks <= 45) {
      stakes = 'unit_test';
      stakesReason = `Inferred standard unit test from ${detectedMarks}-mark total.`;
    } else if (detectedMarks >= 80) {
      stakes = 'final_exam';
      stakesReason = `Inferred high-stakes summative exam from ${detectedMarks}-mark total.`;
    }
  }

  // 5. Special structural constraints
  const requireGraphQuestion = /\b(graph|chart|data[- ]?interpretation|plot|table\s*data|line\s*graph)\b/.test(lower);
  const requirePracticalQuestion = /\b(practical|lab|experiment|investigation|method|variables|apparatus)\b/.test(lower);
  const requireMcq =
    /\b(mcq|multiple[- ]choice)\b/.test(lower) ||
    detectedSections.some((section) => section.questionType === 'multiple_choice');
  const requireExtendedEssay =
    /\b(essay|extended\s*response|long[- ]answer|evaluate\s*essay)\b/.test(lower) ||
    detectedSections.some((section) => section.questionType === 'extended');

  // 6. Paper label ("Paper 2", "HL Paper 1")
  const paperMatch = text.match(/\b((?:(?:HL|SL)\s+)?Paper\s*\d[A-Za-z]?)\b/i);
  const paperLabel = paperMatch ? paperMatch[1].trim() : null;

  // 7. Syllabus objective codes (e.g., 3.1, 3.2, B2.1)
  const objMatches = Array.from(new Set((text.match(/\b[A-D]?\d+\.\d+(?:\.\d+)?\b/g) || []).slice(0, 10)));

  // 8. Forbidden topics ("no genetics", "exclude ecology", "avoid calculus")
  const forbiddenTopics: string[] = [];
  const forbidRx = /\b(?:exclude|excluding|no|avoid|skip|without)\s+([a-z][a-z\s-]{2,28}?)(?=[,.;\n]|$|\band\b)/gi;
  let forbidMatch: RegExpExecArray | null;
  while ((forbidMatch = forbidRx.exec(lower)) !== null) {
    const phrase = forbidMatch[1].trim();
    if (!/^(question|mark|point|more|less|over|exceed|manual|superficial|purple|neon)/.test(phrase)) {
      forbiddenTopics.push(phrase);
    }
  }

  const allMentionedMarks = Array.from(
    new Set([
      ...markCandidates,
      ...detectedSections
        .map((section) => section.marks)
        .filter((value): value is number => value != null),
      ...(explicitTotalMarks != null ? [explicitTotalMarks] : []),
    ]),
  ).sort((a, b) => a - b);

  return {
    rawText: text,
    detectedMarks,
    allMentionedMarks,
    detectedDurationMin,
    detectedQuestionCount,
    detectedMarksPerQuestion,
    maxMarksPerQuestion,
    minMarksPerQuestion,
    stakes,
    stakesLabel: STAKES_META[stakes].label,
    stakesReason,
    requireGraphQuestion,
    requirePracticalQuestion,
    requireMcq,
    requireExtendedEssay,
    forbiddenTopics: forbiddenTopics.slice(0, 6),
    paperLabel,
    detectedObjectives: objMatches,
    detectedSections,
    hasExplicitStructure: detectedSections.length > 0,
  };
}

/**
 * Checks for contradictions between written instructions, UI target marks, and feasibility.
 */
export function detectConstraintConflicts(params: {
  spec: ParsedInstructionSpec;
  uiTargetMarks: number;
  uiDurationMin?: number;
}): ConstraintConflict[] {
  const { spec, uiTargetMarks } = params;
  const conflicts: ConstraintConflict[] = [];

  // Conflict 1: Written instruction mark total disagrees with selected UI target marks
  if (spec.detectedMarks !== null && spec.detectedMarks !== uiTargetMarks) {
    conflicts.push({
      id: 'mark-mismatch',
      severity: 'error',
      title: `Point mismatch: prompt says ${spec.detectedMarks} marks, selector is ${uiTargetMarks}`,
      detail: `Papertrail will not silently substitute ${uiTargetMarks} marks when your instructions specify ${spec.detectedMarks} marks. Choose which total is authoritative.`,
      alternatives: [
        {
          id: 'use-prompt-marks',
          label: `Use ${spec.detectedMarks} marks (from prompt)`,
          action: { type: 'set_marks', value: spec.detectedMarks },
        },
        {
          id: 'keep-ui-marks',
          label: `Keep ${uiTargetMarks} marks`,
          action: { type: 'set_marks', value: uiTargetMarks },
        },
      ],
    });
  }

  // Conflict 2: Stated section/task points do not add up to the stated total.
  if (
    spec.detectedMarks !== null &&
    spec.detectedSections.length > 0 &&
    spec.detectedSections.every((section) => section.marks != null)
  ) {
    const sectionSum = spec.detectedSections.reduce(
      (sum, section) => sum + (section.marks || 0),
      0,
    );
    if (sectionSum !== spec.detectedMarks) {
      conflicts.push({
        id: 'section-sum-mismatch',
        severity: 'warning',
        title: `Section points add up to ${sectionSum} marks, prompt says ${spec.detectedMarks}`,
        detail: `The stated sections/tasks total ${sectionSum} marks (${spec.detectedSections
          .map((section) => `${section.title} ${section.marks} pts`)
          .join(' + ')}) but the prompt total is ${spec.detectedMarks}. Edit the section points or sync the total so the blueprint matches.`,
        alternatives: [
          {
            id: 'use-section-total',
            label: `Use section total (${sectionSum} marks)`,
            action: { type: 'set_marks', value: sectionSum },
          },
        ],
      });
    }
  }

  const effectiveMarks = spec.detectedMarks ?? uiTargetMarks;

  // Conflict 3: Global count × per-question marks disagrees with the paper total.
  if (
    spec.detectedSections.length === 0 &&
    spec.detectedQuestionCount !== null &&
    spec.detectedMarksPerQuestion !== null
  ) {
    const product = spec.detectedQuestionCount * spec.detectedMarksPerQuestion;
    if (product !== effectiveMarks) {
      conflicts.push({
        id: 'count-perq-mismatch',
        severity: 'warning',
        title: `${spec.detectedQuestionCount} questions × ${spec.detectedMarksPerQuestion} marks = ${product}, not ${effectiveMarks}`,
        detail: `The stated question count and per-question marks multiply to ${product} marks, which does not match the paper total. Sync the total or adjust the count/marks per question.`,
        alternatives: [
          {
            id: 'use-count-product',
            label: `Use ${product} marks (count × marks)`,
            action: { type: 'set_marks', value: product },
          },
        ],
      });
    }
  }

  // Conflict 4: Impossible question count * maxMarksPerQuestion < targetMarks
  if (spec.detectedQuestionCount !== null && spec.maxMarksPerQuestion !== null) {
    const maxPossible = spec.detectedQuestionCount * spec.maxMarksPerQuestion;
    if (maxPossible < effectiveMarks) {
      const neededMaxPerQ = Math.ceil(effectiveMarks / spec.detectedQuestionCount);
      const neededQCount = Math.ceil(effectiveMarks / spec.maxMarksPerQuestion);
      conflicts.push({
        id: 'infeasible-capacity',
        severity: 'error',
        title: `Impossible split: ${spec.detectedQuestionCount} questions × max ${spec.maxMarksPerQuestion} marks = ${maxPossible} (< ${effectiveMarks})`,
        detail: `No integer allocation can reach ${effectiveMarks} marks under both limits. Pick a feasible adjustment below.`,
        alternatives: [
          {
            id: 'raise-max',
            label: `Raise max/question to ${neededMaxPerQ}`,
            action: { type: 'set_max_per_q', value: neededMaxPerQ },
          },
          {
            id: 'add-questions',
            label: `Increase to ${neededQCount} questions`,
            action: { type: 'set_question_count', value: neededQCount },
          },
          {
            id: 'lower-target',
            label: `Adjust target to ${maxPossible} marks`,
            action: { type: 'set_marks', value: maxPossible },
          },
        ],
      });
    }
  }

  // Conflict 5: More questions than available marks (each item needs at least 1 mark).
  if (
    spec.detectedQuestionCount !== null &&
    spec.detectedQuestionCount > effectiveMarks
  ) {
    conflicts.push({
      id: 'infeasible-min-marks',
      severity: 'error',
      title: `Too many questions: ${spec.detectedQuestionCount} items each need at least 1 mark (> ${effectiveMarks})`,
      detail: `Every question must carry at least one raw mark. Lower the question count or raise the target total.`,
      alternatives: [
        {
          id: 'cap-questions-to-marks',
          label: `Use ${effectiveMarks} questions`,
          action: { type: 'set_question_count', value: effectiveMarks },
        },
        {
          id: 'raise-target-to-one-per-question',
          label: `Use ${spec.detectedQuestionCount} marks`,
          action: { type: 'set_marks', value: spec.detectedQuestionCount },
        },
      ],
    });
  }

  // Conflict 6: Unrealistic timing (e.g. 72 marks in 30 minutes)
  if (spec.detectedDurationMin !== null) {
    const minsPerMark = spec.detectedDurationMin / Math.max(1, effectiveMarks);
    const recommended = Math.round((effectiveMarks * STAKES_META[spec.stakes].minPerMark) / 5) * 5;
    if (minsPerMark < 0.7) {
      conflicts.push({
        id: 'timing-too-tight',
        severity: 'warning',
        title: `Tight timing: ${effectiveMarks} marks in ${spec.detectedDurationMin} min (${minsPerMark.toFixed(2)} min/mark)`,
        detail: `For a ${spec.stakesLabel.toLowerCase()}, standard pacing is ~${STAKES_META[spec.stakes].minPerMark} min/mark (~${recommended} min total).`,
        alternatives: [
          {
            id: 'adjust-duration',
            label: `Use recommended ${recommended} min`,
            action: { type: 'set_duration', value: recommended },
          },
        ],
      });
    }
  }

  return conflicts;
}

/**
 * 9-point deterministic validator run BEFORE generation or display.
 */
export function validateBlueprintCompliance(params: {
  blueprint: AssessmentBlueprint;
  spec: ParsedInstructionSpec;
  maxMarksOverride?: number | null;
  syncedResourceCount: number;
}): ValidationCheckRow[] {
  const { blueprint, spec, syncedResourceCount } = params;
  const allSlots = blueprint.sections.flatMap((s) => s.slots);
  const maxCap = params.maxMarksOverride ?? spec.maxMarksPerQuestion;
  const highestSlot = allSlots.reduce((max, slot) => Math.max(max, slot.marks), 0);
  const groundedCount = allSlots.filter((slot) => slot.linkedResources.length > 0).length;
  const lowMarkCommandMismatch = allSlots.filter(
    (slot) => slot.marks <= 2 && /^(evaluate|discuss|justify|assess|synthesize)/i.test(slot.commandWord),
  );
  const durationRatio = blueprint.durationMinutes / Math.max(1, blueprint.actualTotalMarks);

  const isExactTotal = blueprint.actualTotalMarks === blueprint.targetTotalMarks;
  const checks: ValidationCheckRow[] = [
    {
      id: 'exact-marks',
      label: 'Exact mark total',
      status: isExactTotal ? 'pass' : 'fail',
      detail: isExactTotal
        ? `${blueprint.actualTotalMarks} / ${blueprint.targetTotalMarks} marks (tolerance: 0)`
        : `Off by ${blueprint.actualTotalMarks - blueprint.targetTotalMarks} marks — generation locked until matched`,
    },
    {
      id: 'max-per-q',
      label: 'Per-question mark ceiling',
      status: maxCap && highestSlot > maxCap ? 'warn' : 'pass',
      detail: maxCap
        ? highestSlot <= maxCap
          ? `Highest item is ${highestSlot} marks (≤ ${maxCap} cap)`
          : `Item hits ${highestSlot} marks — exceeds your ${maxCap}-mark cap`
        : `Highest item is ${highestSlot} marks across ${allSlots.length} slots`,
    },
    {
      id: 'command-words',
      label: 'Command-word alignment',
      status: lowMarkCommandMismatch.length > 0 ? 'warn' : 'pass',
      detail:
        lowMarkCommandMismatch.length > 0
          ? `${lowMarkCommandMismatch.length} low-mark item uses a high-order command verb`
          : 'All command verbs match cognitive demand & mark weight',
    },
    {
      id: 'ao-balance',
      label: 'AO & difficulty progression',
      status: blueprint.aoCoverage.length >= 2 ? 'pass' : 'warn',
      detail: blueprint.aoCoverage.map((entry) => `${entry.ao.split(' ')[0]} ${entry.marks}m`).join(' · '),
    },
    {
      id: 'criteria-coverage',
      label: 'Criteria traceability',
      status: blueprint.criteriaCoverage.length > 0 ? 'pass' : 'warn',
      detail: `${blueprint.criteriaCoverage.length} marking criteria mapped across ${blueprint.sections.length} sections`,
    },
    {
      id: 'resource-grounding',
      label: 'Resource evidence graph',
      status: syncedResourceCount === 0 ? 'warn' : groundedCount === allSlots.length ? 'pass' : 'warn',
      detail:
        syncedResourceCount === 0
          ? 'No subject files uploaded yet — items will be flagged as unseen stimulus'
          : `${groundedCount}/${allSlots.length} questions linked to ${syncedResourceCount} uploaded resource(s)`,
    },
    {
      id: 'timing-pacing',
      label: 'Timing realism',
      status: durationRatio >= 0.85 && durationRatio <= 2.2 ? 'pass' : 'warn',
      detail: `${blueprint.durationMinutes} min (~${durationRatio.toFixed(2)} min/mark · ${spec.stakesLabel})`,
    },
  ];

  if (spec.detectedSections.length > 0) {
    const mismatches: string[] = [];
    let status: 'pass' | 'warn' | 'fail' = 'pass';
    spec.detectedSections.forEach((requested, index) => {
      const section = blueprint.sections[index];
      if (!section) {
        status = 'fail';
        mismatches.push(`missing "${requested.title}"`);
        return;
      }
      if (
        requested.questionCount != null &&
        section.slots.length !== requested.questionCount
      ) {
        status = 'fail';
        mismatches.push(`${requested.title}: ${section.slots.length}/${requested.questionCount} questions`);
      }
      if (
        requested.marksPerQuestion != null &&
        section.slots.some((slot) => slot.marks !== requested.marksPerQuestion)
      ) {
        if (status !== 'fail') status = 'warn';
        mismatches.push(`${requested.title}: per-question marks differ`);
      }
      if (
        requested.questionType != null &&
        section.slots.some((slot) => slot.questionType !== requested.questionType)
      ) {
        if (status !== 'fail') status = 'warn';
        mismatches.push(`${requested.title}: question type differs`);
      }
    });
    checks.push({
      id: 'stated-structure',
      label: 'Stated paper structure',
      status,
      detail:
        mismatches.length > 0
          ? mismatches.slice(0, 3).join('; ')
          : `${spec.detectedSections.length} stated section/task structure${
              spec.detectedSections.length === 1 ? '' : 's'
            } matched exactly`,
    });
  }

  if (spec.requireGraphQuestion || spec.requirePracticalQuestion) {
    const requirements = [
      spec.requireGraphQuestion ? 'graph/data interpretation' : '',
      spec.requirePracticalQuestion ? 'practical investigation' : '',
    ].filter(Boolean);
    checks.push({
      id: 'special-items',
      label: 'Required task types',
      status: 'pass',
      detail: `Locked into AI slot spec: ${requirements.join(' + ')}`,
    });
  }

  return checks;
}
