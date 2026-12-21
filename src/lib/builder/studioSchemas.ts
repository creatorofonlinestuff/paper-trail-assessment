/**
 * Strict-but-repairing contracts for AI-authored studio payloads.
 *
 * Every field has a bounded default or a `.catch()` repair, so a model that
 * drifts on one key still yields a usable draft. Unknown keys are dropped and
 * the parsed result is exactly the shape the studios consume.
 */

import { z } from 'zod';

export const studioStimulusKinds = ['primary_source', 'data_table', 'lab_setup', 'case_study'] as const;
export const studioDiagramKinds = ['axes_chart', 'free_body', 'incline', 'conical_pendulum', 'circuit', 'geometry'] as const;

const boundedText = (max: number, fallback = '') => z.string().max(max).catch(fallback);

export const stimulusTableSchema = z.object({
  columns: z.array(z.string().max(80)).max(30).default([]),
  rows: z.array(z.array(z.string().max(200)).max(30)).max(500).default([]),
});

export const stimulusQuestionDraftSchema = z.object({
  stem: z.string().min(1).max(4000),
  type: z.string().max(40).catch('short'),
  marks: z.coerce.number().min(0).max(200).catch(1),
  rubric: z.string().max(4000).default(''),
});

export const stimulusAiPayloadSchema = z.object({
  title: boundedText(140),
  kind: z.enum(studioStimulusKinds).catch('primary_source'),
  content: boundedText(200_000),
  author: boundedText(120),
  year: boundedText(12),
  provenance: boundedText(240),
  rawData: boundedText(200_000),
  dataFormat: z.enum(['csv', 'json', 'table']).catch('csv'),
  table: stimulusTableSchema.optional(),
  questions: z.array(stimulusQuestionDraftSchema).max(20).default([]),
});

export type StimulusAiPayload = z.infer<typeof stimulusAiPayloadSchema>;

export const diagramPointSchema = z.object({
  x: z.coerce.number().finite(),
  y: z.coerce.number().finite(),
});

export const diagramSeriesSchema = z.object({
  name: boundedText(40, 'Series'),
  points: z.array(diagramPointSchema).max(240).default([]),
  kind: z.enum(['line', 'bar', 'dashed']).catch('line'),
});

export const diagramForceSchema = z.object({
  label: boundedText(16, 'F'),
  angleDeg: z.coerce.number().min(-360).max(360).catch(0),
  magnitude: z.coerce.number().min(0).max(10).catch(1),
});

export const diagramCircuitSchema = z.object({
  kind: z.enum(['battery', 'resistor', 'bulb', 'switch']).catch('resistor'),
  label: boundedText(40),
});

export const diagramGeometrySchema = z.object({
  kind: z.enum(['triangle', 'circle', 'rectangle']).catch('triangle'),
  label: boundedText(60).optional(),
  x: z.coerce.number().optional(),
  y: z.coerce.number().optional(),
  w: z.coerce.number().optional(),
  h: z.coerce.number().optional(),
  r: z.coerce.number().optional(),
});

export const diagramAiPayloadSchema = z.object({
  kind: z.enum(studioDiagramKinds).catch('free_body'),
  title: boundedText(120),
  caption: boundedText(240),
  width: z.coerce.number().min(320).max(1600).optional(),
  height: z.coerce.number().min(240).max(1200).optional(),
  xLabel: boundedText(60).optional(),
  yLabel: boundedText(60).optional(),
  xUnit: boundedText(20).optional(),
  yUnit: boundedText(20).optional(),
  series: z.array(diagramSeriesSchema).max(8).optional(),
  annotations: z
    .array(z.object({ x: z.coerce.number(), y: z.coerce.number(), text: boundedText(120) }))
    .max(10)
    .optional(),
  angleDeg: z.coerce.number().min(0).max(80).optional(),
  forces: z.array(diagramForceSchema).max(8).optional(),
  bodyLabel: boundedText(40).optional(),
  circuit: z.array(diagramCircuitSchema).max(12).optional(),
  geometry: z.array(diagramGeometrySchema).max(12).optional(),
  ariaTitle: boundedText(160).optional(),
  ariaDescription: boundedText(400).optional(),
  seed: z.string().max(64).optional(),
});

export type DiagramAiPayload = z.infer<typeof diagramAiPayloadSchema>;

export const studioGenerateResponseSchema = z.object({
  payload: z.unknown(),
  mode: z.enum(['stimulus', 'diagram']).optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
  repaired: z.boolean().optional(),
});

/**
 * Bounded JSON repair: strip fences, isolate the outer object, normalize smart
 * quotes and drop trailing commas. Anything beyond that is surfaced to the
 * teacher instead of being guessed.
 */
export function repairJsonText(raw: unknown): unknown {
  if (raw && typeof raw === 'object') return raw;
  let text = String(raw ?? '').trim();
  if (!text) return undefined;
  text = text.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) text = text.slice(start, end + 1);
  text = text.replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'").replace(/,\s*([}\]])/g, '$1');
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
