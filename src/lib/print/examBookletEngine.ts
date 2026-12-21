/**
 * Deterministic printable exam booklet and OMR bubble sheet.
 *
 * One PCG64 seed drives everything the print run needs:
 *   - question order inside each section,
 *   - multiple-choice option order (the correct index follows its option),
 *   - the OMR sheet geometry (same seed, same bubbles, same coordinates).
 *
 * The output is a JSON-safe `BookletModel` plus a self-contained HTML string
 * with print CSS. The answer key stays in the model for the teacher and is
 * never rendered into the student booklet.
 */

import { createPcg64, seedFromString, seedToHex } from '../math/pcg64.ts';
import { renderDiagramSvg, type DiagramSpec } from '../diagrams/technicalDiagram.ts';

export const BOOKLET_SCHEMA_VERSION = 1 as const;
export const OMR_WIDTH = 1000;
export const OMR_HEIGHT = 1414;
export const OMR_CHOICE_LABELS = ['A', 'B', 'C', 'D', 'E'] as const;

export type BookletQuestionType = 'multiple_choice' | 'short_answer' | 'extended' | 'numeric';

export interface BookletQuestionInput {
  id: string;
  label?: string;
  prompt: string;
  marks: number;
  type?: BookletQuestionType;
  options?: string[];
  correctOptionIndex?: number;
  stimulus?: string;
  diagram?: DiagramSpec;
  workingSpaceLines?: number;
}

export interface BookletSectionInput {
  id: string;
  title: string;
  instructions?: string;
  questions: BookletQuestionInput[];
}

export interface BookletInput {
  assessmentId: string;
  title: string;
  subject?: string;
  code?: string;
  durationMinutes?: number;
  instructions?: string[];
  sections: BookletSectionInput[];
  seed?: string | number;
  shuffleQuestions?: boolean;
  shuffleOptions?: boolean;
  omr?: { questionCount?: number; choiceCount?: number; studentIdDigits?: number };
  nowMs?: number;
}

export interface BookletQuestion extends BookletQuestionInput {
  number: number;
  options: string[];
  correctOptionIndex?: number;
  diagramSvg?: string;
}

export interface BookletSection {
  id: string;
  title: string;
  instructions?: string;
  questions: BookletQuestion[];
  marks: number;
}

export interface OmrBubbleSpec {
  id: string;
  kind: 'answer' | 'student_id';
  block: string;
  label: string;
  cx: number;
  cy: number;
  r: number;
  row: number;
  col: number;
}

export interface OmrSheetModel {
  width: number;
  height: number;
  fiducials: Array<{ id: 'tl' | 'tr' | 'bl' | 'br'; x: number; y: number; size: number }>;
  bubbles: OmrBubbleSpec[];
  questionIds: string[];
  choiceLabels: string[];
  studentIdDigits: number;
  studentIdChoices: string[];
}

export interface BookletModel {
  schemaVersion: typeof BOOKLET_SCHEMA_VERSION;
  assessmentId: string;
  title: string;
  subject: string;
  code: string;
  durationMinutes: number;
  seed: string;
  versionLabel: string;
  generatedAtMs: number;
  sections: BookletSection[];
  totalMarks: number;
  questionCount: number;
  answerKey: Record<string, { correctOptionIndex?: number; correctOption?: string }>;
  omr: OmrSheetModel;
  pages: Array<{ kind: 'cover' | 'section' | 'omr'; title: string; questionNumbers?: number[] }>;
  warnings: string[];
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = Math.trunc(Number(value));
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function choiceLabels(count: number): string[] {
  const total = clampInt(count, 2, OMR_CHOICE_LABELS.length, 4);
  return OMR_CHOICE_LABELS.slice(0, total).map(String);
}

function defaultLines(question: BookletQuestion): number {
  if (question.workingSpaceLines != null) return clampInt(question.workingSpaceLines, 0, 20, 0);
  const type = question.type || (question.options?.length ? 'multiple_choice' : 'short_answer');
  if (type === 'multiple_choice') return 0;
  if (type === 'numeric') return 2;
  if (type === 'extended') return Math.min(20, Math.max(6, question.marks * 2));
  return Math.min(12, Math.max(2, question.marks));
}

/** OMR layout: four corner fiducials, a student-id grid and two answer columns. */
export function buildOmrSheet(input: {
  questionIds: string[];
  choiceCount?: number;
  studentIdDigits?: number;
  title?: string;
}): OmrSheetModel {
  const questionIds = (input.questionIds || []).map(String);
  const labels = choiceLabels(input.choiceCount ?? 4);
  const studentIdDigits = clampInt(input.studentIdDigits, 4, 10, 7);
  const bubbles: OmrBubbleSpec[] = [];

  for (let digit = 0; digit < studentIdDigits; digit += 1) {
    for (let value = 0; value < 10; value += 1) {
      bubbles.push({
        id: `student:${digit}:${value}`,
        kind: 'student_id',
        block: `student:${digit}`,
        label: String(value),
        cx: 150 + value * 32,
        cy: 200 + digit * 28,
        r: 9,
        row: digit,
        col: value,
      });
    }
  }

  const perColumn = Math.ceil(Math.max(1, questionIds.length) / 2);
  questionIds.forEach((questionId, index) => {
    const column = index < perColumn ? 0 : 1;
    const row = index < perColumn ? index : index - perColumn;
    labels.forEach((label, choice) => {
      bubbles.push({
        id: `${questionId}:${label}`,
        kind: 'answer',
        block: questionId,
        label,
        cx: 130 + column * 470 + choice * 24,
        cy: 420 + row * 26,
        r: 8,
        row,
        col: choice,
      });
    });
  });

  return {
    width: OMR_WIDTH,
    height: OMR_HEIGHT,
    fiducials: [
      { id: 'tl', x: 45, y: 45, size: 30 },
      { id: 'tr', x: OMR_WIDTH - 45, y: 45, size: 30 },
      { id: 'bl', x: 45, y: OMR_HEIGHT - 45, size: 30 },
      { id: 'br', x: OMR_WIDTH - 45, y: OMR_HEIGHT - 45, size: 30 },
    ],
    bubbles,
    questionIds,
    choiceLabels: labels,
    studentIdDigits,
    studentIdChoices: Array.from({ length: 10 }, (_, index) => String(index)),
  };
}

export function buildExamBooklet(input: BookletInput): BookletModel {
  const assessmentId = String(input?.assessmentId || '').trim();
  if (!assessmentId) throw new Error('An assessment id is required to build a booklet.');
  const seedText = String(input.seed ?? `${assessmentId}:${input.title || 'paper'}`);
  const seed = seedToHex(seedFromString(seedText));
  const generator = createPcg64(seedText);
  const warnings: string[] = [];
  let number = 0;

  const sections: BookletSection[] = (input.sections || []).map((section) => {
    const questions: BookletQuestion[] = (section.questions || []).map((question) => {
      const sourceOptions = Array.isArray(question.options) ? question.options.map(String) : [];
      const originalCorrect = question.correctOptionIndex;
      let options = [...sourceOptions];
      let correctOptionIndex = originalCorrect;
      if ((input.shuffleOptions ?? true) && options.length > 1) {
        const indexed = options.map((option, index) => ({ option, index }));
        const shuffled = generator.shuffle(indexed);
        options = shuffled.map((entry) => entry.option);
        correctOptionIndex = originalCorrect == null ? undefined : shuffled.findIndex((entry) => entry.index === originalCorrect);
      }
      const diagram = question.diagram ? renderDiagramSvg(question.diagram) : null;
      if (diagram && !diagram.ok) warnings.push(`${question.id}: ${diagram.issues.join(' ')}`);
      number += 1;
      return {
        ...question,
        number,
        marks: Math.max(0, Math.trunc(Number(question.marks) || 0)),
        options,
        correctOptionIndex,
        diagramSvg: diagram?.ok ? diagram.svg : undefined,
      };
    });
    return {
      id: String(section.id || `section-${number}`),
      title: String(section.title || 'Section'),
      instructions: section.instructions,
      questions: (input.shuffleQuestions ?? false) ? generator.shuffle(questions) : questions,
      marks: questions.reduce((sum, question) => sum + question.marks, 0),
    };
  });

  // Renumber after the optional per-section shuffle so print order is 1..n.
  let ordered = 0;
  for (const section of sections) {
    for (const question of section.questions) {
      ordered += 1;
      question.number = ordered;
    }
  }

  const allQuestions = sections.flatMap((section) => section.questions);
  const totalMarks = allQuestions.reduce((sum, question) => sum + question.marks, 0);
  const answerKey: BookletModel['answerKey'] = {};
  for (const question of allQuestions) {
    if (question.options.length) {
      answerKey[question.id] = {
        correctOptionIndex: question.correctOptionIndex,
        correctOption:
          question.correctOptionIndex == null ? undefined : question.options[question.correctOptionIndex],
      };
    }
  }

  const requestedOmr = clampInt(input.omr?.questionCount, 0, 200, allQuestions.length);
  const omrQuestionIds = allQuestions.slice(0, requestedOmr).map((question) => question.id);
  if (requestedOmr < allQuestions.length) warnings.push(`The OMR sheet covers the first ${requestedOmr} of ${allQuestions.length} questions.`);
  const omr = buildOmrSheet({
    questionIds: omrQuestionIds,
    choiceCount: input.omr?.choiceCount ?? Math.max(2, ...allQuestions.map((question) => question.options.length || 0)),
    studentIdDigits: input.omr?.studentIdDigits,
    title: input.title,
  });

  return {
    schemaVersion: BOOKLET_SCHEMA_VERSION,
    assessmentId,
    title: String(input.title || 'Assessment'),
    subject: String(input.subject || 'General'),
    code: String(input.code || ''),
    durationMinutes: clampInt(input.durationMinutes, 1, 600, 60),
    seed,
    versionLabel: `V-${seed.slice(0, 4).toUpperCase()}`,
    generatedAtMs: Number(input.nowMs) || 0,
    sections,
    totalMarks,
    questionCount: allQuestions.length,
    answerKey,
    omr,
    pages: [
      { kind: 'cover', title: String(input.title || 'Assessment') },
      ...sections.map((section) => ({
        kind: 'section' as const,
        title: section.title,
        questionNumbers: section.questions.map((question) => question.number),
      })),
      { kind: 'omr', title: 'Multiple-choice answer sheet' },
    ],
    warnings,
  };
}

/* --------------------------------- OMR SVG --------------------------------- */

export function renderOmrSheetSvg(sheet: OmrSheetModel, options: { title?: string } = {}): string {
  const fiducials = sheet.fiducials
    .map(
      (fiducial) =>
        `<rect x="${fiducial.x - fiducial.size / 2}" y="${fiducial.y - fiducial.size / 2}" width="${fiducial.size}" height="${fiducial.size}" fill="#111" />`,
    )
    .join('');
  const bubbles = sheet.bubbles
    .map(
      (bubble) =>
        `<circle cx="${bubble.cx}" cy="${bubble.cy}" r="${bubble.r}" fill="none" stroke="#333" stroke-width="1.1" />` +
        `<text x="${bubble.cx}" y="${bubble.cy + 3}" text-anchor="middle" font-size="8" fill="#333">${escapeHtml(bubble.label)}</text>`,
    )
    .join('');
  const questionLabels = sheet.questionIds
    .map((questionId, index) => {
      const bubble = sheet.bubbles.find((entry) => entry.kind === 'answer' && entry.block === questionId);
      if (!bubble) return '';
      const column = index < Math.ceil(sheet.questionIds.length / 2) ? 0 : 1;
      return `<text x="${100 + column * 470}" y="${bubble.cy + 4}" font-size="11" font-weight="700" fill="#111">${index + 1}</text>`;
    })
    .join('');
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sheet.width} ${sheet.height}" width="100%" role="img" aria-label="OMR answer sheet">`,
    `<title>OMR answer sheet</title>`,
    `<rect width="${sheet.width}" height="${sheet.height}" fill="#fff" />`,
    fiducials,
    `<text x="${sheet.width / 2}" y="90" text-anchor="middle" font-size="20" font-weight="700" fill="#111">${escapeHtml(options.title || 'Papertrail answer sheet')}</text>`,
    `<text x="${sheet.width / 2}" y="118" text-anchor="middle" font-size="11" fill="#444">Fill each bubble completely with a dark pencil. Do not fold or staple this page.</text>`,
    `<text x="90" y="170" font-size="12" font-weight="700" fill="#111">STUDENT ID</text>`,
    `<text x="90" y="400" font-size="12" font-weight="700" fill="#111">ANSWERS</text>`,
    `<text x="560" y="400" font-size="12" font-weight="700" fill="#111">ANSWERS (CONTINUED)</text>`,
    questionLabels,
    bubbles,
    `</svg>`,
  ].join('');
}

/* ------------------------------- booklet HTML ------------------------------- */

const PRINT_CSS = `
@page { size: A4; margin: 13mm 12mm; }
* { box-sizing: border-box; }
body { margin: 0; color: #171310; background: #fff; font-family: Georgia, 'Times New Roman', serif; font-size: 11pt; line-height: 1.45; }
.page { page-break-after: always; break-after: page; padding: 4mm 0; }
.page:last-child { page-break-after: auto; }
.cover { display: flex; flex-direction: column; min-height: 250mm; justify-content: center; text-align: center; }
.cover h1 { font-size: 26pt; margin: 0 0 6mm; letter-spacing: 0.02em; }
.cover .meta { display: flex; justify-content: center; gap: 8mm; flex-wrap: wrap; font-size: 11pt; margin-bottom: 10mm; }
.cover .fields { display: grid; gap: 4mm; width: 75%; margin: 10mm auto 0; text-align: left; }
.cover .field { border-bottom: 1px solid #333; padding: 2mm 0; }
.instructions { border: 1px solid #999; padding: 4mm 5mm; margin: 0 0 8mm; font-size: 10pt; }
.instructions h2 { margin: 0 0 2mm; font-size: 12pt; }
.section-head { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #171310; padding-bottom: 2mm; margin-bottom: 5mm; }
.section-head h2 { margin: 0; font-size: 15pt; }
.question { margin: 0 0 6mm; page-break-inside: avoid; }
.question-head { display: flex; justify-content: space-between; gap: 4mm; font-weight: bold; }
.question-prompt { margin: 1.5mm 0 2.5mm; }
.marks { white-space: nowrap; font-size: 9.5pt; }
.stimulus { border-left: 3px solid #999; padding: 2mm 4mm; margin: 2mm 0 3mm; background: #faf8f5; font-size: 10pt; }
.diagram { margin: 3mm 0; }
.diagram svg { max-width: 100%; height: auto; }
.options { display: grid; gap: 1.5mm; margin: 2mm 0; }
.option { display: flex; gap: 3mm; }
.option .letter { border: 1px solid #333; width: 6mm; height: 6mm; display: inline-flex; align-items: center; justify-content: center; font-size: 9pt; flex: 0 0 auto; }
.lines { margin-top: 2mm; }
.line { border-bottom: 1px solid #bbb; height: 7mm; }
.omr-page svg { width: 100%; height: auto; }
.footer { margin-top: 4mm; font-size: 8.5pt; color: #666; display: flex; justify-content: space-between; }
`;

function answerLines(count: number): string {
  if (count <= 0) return '';
  return `<div class="lines">${Array.from({ length: count }, () => '<div class="line"></div>').join('')}</div>`;
}

function renderQuestion(question: BookletQuestion): string {
  const options = question.options.length
    ? `<div class="options">${question.options
        .map(
          (option, index) =>
            `<div class="option"><span class="letter">${OMR_CHOICE_LABELS[index] || index + 1}</span><span>${escapeHtml(option)}</span></div>`,
        )
        .join('')}</div>`
    : '';
  return [
    `<article class="question" id="q-${escapeHtml(question.id)}">`,
    `<div class="question-head"><span>${question.number}.</span><span class="marks">[${question.marks} mark${question.marks === 1 ? '' : 's'}]</span></div>`,
    question.stimulus ? `<div class="stimulus">${escapeHtml(question.stimulus)}</div>` : '',
    `<div class="question-prompt">${escapeHtml(question.prompt)}</div>`,
    question.diagramSvg ? `<div class="diagram">${question.diagramSvg}</div>` : '',
    options,
    answerLines(defaultLines(question)),
    `</article>`,
  ].join('');
}

export function renderBookletHtml(model: BookletModel): string {
  const instructions = [
    'Write your name and student id on this booklet and on the answer sheet.',
    'Answer multiple-choice questions on the OMR sheet; answer written questions in the spaces provided.',
    'The marks for each question are shown in brackets.',
    'Calculators are permitted unless the invigilator says otherwise.',
  ];
  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8" />',
    `<title>${escapeHtml(model.title)} · ${escapeHtml(model.versionLabel)}</title>`,
    `<style>${PRINT_CSS}</style>`,
    '</head><body>',
    '<section class="page cover">',
    `<div class="meta"><span>${escapeHtml(model.subject)}</span><span>${model.durationMinutes} minutes</span><span>${model.totalMarks} marks</span></div>`,
    `<h1>${escapeHtml(model.title)}</h1>`,
    `<div class="meta"><span>Code: ${escapeHtml(model.code || model.assessmentId)}</span><span>Version ${escapeHtml(model.versionLabel)}</span><span>Seed ${escapeHtml(model.seed.slice(0, 8))}</span></div>`,
    '<div class="fields"><div class="field">Name</div><div class="field">Student ID</div><div class="field">Class / Teacher</div></div>',
    '</section>',
    '<section class="page"><div class="instructions"><h2>Instructions</h2><ol>',
    instructions.map((line) => `<li>${escapeHtml(line)}</li>`).join(''),
    '</ol></div></section>',
    ...model.sections.map(
      (section) =>
        `<section class="page"><div class="section-head"><h2>${escapeHtml(section.title)}</h2><span>${section.marks} marks</span></div>` +
        (section.instructions ? `<div class="instructions">${escapeHtml(section.instructions)}</div>` : '') +
        section.questions.map(renderQuestion).join('') +
        `<div class="footer"><span>${escapeHtml(model.title)}</span><span>${escapeHtml(section.title)}</span></div></section>`,
    ),
    `<section class="page omr-page">${renderOmrSheetSvg(model.omr, { title: `${model.title} · ${model.versionLabel}` })}</section>`,
    '</body></html>',
  ].join('\n');
}
