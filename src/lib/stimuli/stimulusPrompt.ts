/**
 * Prompt compiler for the canonical stimulus document contract.
 *
 * The AI is instructed to answer with one `stimulus-document.v1` JSON object:
 * typed blocks, structured tables, inline diagram specs and mark-calibrated
 * questions. Nothing here embeds secrets or provider-specific settings.
 */

import {
  STIMULUS_DIAGRAM_KINDS,
  STIMULUS_DOCUMENT_VERSION,
  STIMULUS_LIMITS,
} from './stimulusDocument.ts';
import { mypScopeContract } from '../curriculum/mypSyllabusGuard.ts';

export interface StimulusDocumentPromptInput {
  subject: string;
  curriculum: string;
  topic: string;
  kind: 'primary_source' | 'data_table' | 'lab_setup' | 'case_study';
  marks: number;
  questionCount: number;
  level?: string;
  includeVideo?: boolean;
  teacherNotes?: string;
}

export const STIMULUS_BLOCK_CONTRACT = `Block objects (all fields are strings unless noted):
- {"type":"heading","level":2|3|4,"text":string}
- {"type":"paragraph","text":string,"lead":boolean?}
- {"type":"quote","text":string,"attribution":string?}
- {"type":"list","ordered":boolean,"items":string[]}
- {"type":"table","caption":string?,"columns":string[],"rows":string[][],"align":("left"|"center"|"right")[]}
- {"type":"math","latex":string,"display":boolean}
- {"type":"code","language":string?,"code":string,"caption":string?}
- {"type":"diagram","spec":DiagramSpec}
- {"type":"figure","src":string,"alt":string,"caption":string?}   // only for real HTTPS URLs supplied by the teacher
- {"type":"callout","tone":"info"|"success"|"warning"|"danger","title":string?,"text":string}
- {"type":"source","citation":string,"url":string?,"retrievedAt":string?,"verified":boolean?,"live":boolean?,"provider":string?}

DiagramSpec (prefer a diagram over an image for EVERY visual):
- kind is one of: ${STIMULUS_DIAGRAM_KINDS.join(', ')}.
- axes_chart: {kind,title?,caption?,xLabel?,yLabel?,xUnit?,yUnit?,series:[{name,kind?:"line"|"bar"|"dashed",points:[{x:number,y:number}]}],annotations?:[{x,y,text}]}
- free_body: {kind,title?,bodyLabel?,forces:[{label,angleDeg,magnitude}]}
- incline: {kind,title?,angleDeg:number,bodyLabel?}
- conical_pendulum: {kind,title?,angleDeg:number}
- circuit: {kind,title?,circuit:[{kind:"battery"|"resistor"|"bulb"|"switch",label}]}
- geometry: {kind,title?,geometry:[{kind:"triangle"|"circle"|"rectangle",label?,x?,y?,w?,h?,r?}]}`;

export const STIMULUS_DOCUMENT_CONTRACT = `You are Papertrail's assessment stimulus author. Return exactly ONE JSON object and NOTHING else: no markdown fences, no commentary.
{
  "version": "${STIMULUS_DOCUMENT_VERSION}",
  "title": string,
  "subject": string,
  "curriculum": string,
  "kind": "primary_source"|"data_table"|"lab_setup"|"case_study",
  "provenance": {"author": string?, "year": string?, "source": string?},
  "blocks": Block[],
  "questions": [{"label": string, "marks": integer, "commandTerm": string?, "prompt": string?}]
}

${STIMULUS_BLOCK_CONTRACT}

HARD RULES
1. Valid JSON only. No HTML, no markdown, no comments, no trailing commas, no prose outside the object.
2. The document must be self-contained: a student can answer every question from the blocks alone.
3. Organize neatly: a short heading or lead paragraph, then the passage/data, then tables or diagrams adjacent to the text that references them, then a source line. Never dump one giant paragraph.
4. Every visual is a "diagram" block with a valid spec. NEVER invent image URLs. A "figure" block is allowed only when the teacher supplied a real HTTPS URL. A broken image is a failure.
5. Tables MUST be "table" blocks with columns and rectangular rows; put units in the column headers. Never paste a markdown pipe table.
6. Maths goes in "math" blocks or inline LaTeX inside paragraph text; a math block's latex has no $ delimiters.
7. Use "source" for provenance and "callout" only for a genuine safety/context note.
8. Keep within ${STIMULUS_LIMITS.blocks} blocks, ${STIMULUS_LIMITS.tableColumns} table columns, ${STIMULUS_LIMITS.tableRows} table rows and ${STIMULUS_LIMITS.questions} questions.
9. For a Criterion B investigation, scaffold Stage 1 -> Stage 2 -> Stage 3 -> complete table -> next term -> pattern in words -> general algebraic rule -> verify -> justify/prove, and include a diagram block showing the geometric stages.

MARK CALIBRATION (strict)
- The linked questions must total exactly the requested marks.
- 1 mark: one recall fact or one single step.
- 2 marks: two steps, or a claim plus a reason.
- 3 marks: apply a procedure and justify, with three explicit scoring points.
- 4 marks: analyse/compare with genuine evidence; a compare & contrast item splits 2 listening + 2 reading when both are present.
- 6+ marks: extended evaluation with a criterion structure, not six trivial recall points.
- Never write a 1-mark question that needs a six-step proof, and never a 6-mark question solvable in one step.
- Label subparts exactly as they will print: "1(a)", "1(b)(i)", "1(b)(ii)".`;

function exampleMark(): number {
  return 4;
}

export const STIMULUS_DOCUMENT_EXAMPLE = JSON.stringify(
  {
    version: STIMULUS_DOCUMENT_VERSION,
    title: 'Enzyme activity under temperature stress',
    subject: 'Biology',
    curriculum: 'IB DP',
    kind: 'data_table',
    provenance: { author: 'Papertrail original', year: '2026' },
    blocks: [
      {
        type: 'paragraph',
        lead: true,
        text: 'A student measures the rate of catalase activity in liver tissue at five temperatures. Each trial uses $2.0\\text{ g}$ of tissue and $10\\text{ cm}^3$ of $1.0\\text{ mol dm}^{-3}$ hydrogen peroxide.',
      },
      {
        type: 'table',
        caption: 'Mean gas volume evolved in 60 seconds',
        columns: ['Temperature (°C)', 'Trial 1 (cm³)', 'Trial 2 (cm³)', 'Mean rate (cm³ min⁻¹)'],
        rows: [
          ['10', '8.1', '7.9', '8.0'],
          ['25', '27.2', '26.8', '27.0'],
          ['40', '38.4', '39.0', '38.7'],
          ['55', '21.5', '20.9', '21.2'],
          ['70', '3.2', '2.8', '3.0'],
        ],
        align: ['left', 'right', 'right', 'right'],
      },
      {
        type: 'diagram',
        spec: {
          kind: 'axes_chart',
          title: 'Rate against temperature',
          xLabel: 'Temperature',
          xUnit: '°C',
          yLabel: 'Mean rate',
          yUnit: 'cm³ min⁻¹',
          series: [
            {
              name: 'Mean rate',
              points: [
                { x: 10, y: 8 },
                { x: 25, y: 27 },
                { x: 40, y: 38.7 },
                { x: 55, y: 21.2 },
                { x: 70, y: 3 },
              ],
            },
          ],
        },
      },
      { type: 'callout', tone: 'warning', title: 'Safety', text: 'Hydrogen peroxide is an irritant; wear goggles and rinse spills immediately.' },
      { type: 'source', citation: 'Adapted from an original Papertrail laboratory scenario.' },
    ],
    questions: [
      { label: '1(a)', marks: 2, commandTerm: 'State', prompt: 'State the optimum temperature shown by the data.' },
      { label: '1(b)', marks: exampleMark(), commandTerm: 'Compare', prompt: 'Compare the rates at 25 °C and 55 °C, giving a reason for the difference.' },
    ],
  },
  null,
  2,
);

export function buildStimulusDocumentPrompt(input: StimulusDocumentPromptInput): {
  system: string;
  user: string;
} {
  const kindDirective =
    input.kind === 'primary_source'
      ? 'Author one authentic primary source or literary passage (150-350 words) with author, year, provenance and numbered-line-friendly paragraphs.'
      : input.kind === 'data_table'
        ? 'Author one realistic dataset (4-8 columns, 8-15 rows) with units in the headers and a caption; make at least one question require reading a specific cell.'
        : input.kind === 'lab_setup'
          ? 'Author one laboratory setup: apparatus, variables, safety, expected observations and a plausible data table.'
          : 'Author one case-study dossier: context, 2-3 sources, stakeholders and tensions suitable for extended analysis.';
  const marks = Math.max(1, Math.round(input.marks));
  const questionCount = Math.max(1, Math.round(input.questionCount));
  const isMyp4 = /myp\s*4/i.test(`${input.curriculum} ${input.level ?? ''}`);
  const user = [
    `Create one stimulus document for ${input.subject} (${input.curriculum}${input.level ? `, ${input.level}` : ''}) on "${input.topic}".`,
    kindDirective,
    isMyp4 ? mypScopeContract('IB_MYP4') : '',
    `Link exactly ${questionCount} question${questionCount === 1 ? '' : 's'} worth exactly ${marks} marks in total.`,
    input.includeVideo
      ? 'A video may be referenced only by a real YouTube URL supplied in the source block; do not invent one.'
      : 'Do not include video or external media.',
    input.teacherNotes ? `Teacher notes: ${input.teacherNotes}` : '',
    'Prefer inline SVG diagram blocks over any image. Return the JSON object only.',
  ]
    .filter(Boolean)
    .join('\n');
  return { system: STIMULUS_DOCUMENT_CONTRACT, user };
}
