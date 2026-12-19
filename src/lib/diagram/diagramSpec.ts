import { z } from 'zod';

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a #RRGGBB colour.');

/**
 * Strict, bounded diagram specification. Everything is capped so a malicious
 * or buggy client cannot exhaust memory with "endless" questions.
 */
export const diagramSpecSchema = z
  .object({
    kind: z.enum(['bar_chart', 'line_chart', 'flowchart', 'geometry', 'venn', 'concept_map']),
    title: z.string().trim().max(160).optional(),
    description: z.string().trim().max(500).optional(),
    width: z.number().int().min(160).max(1600).default(480),
    height: z.number().int().min(120).max(1200).default(320),
    palette: z.array(hexColor).max(8).optional(),
    labels: z.array(z.string().trim().max(120)).max(40).optional(),
    values: z.array(z.number().finite().min(-1_000_000).max(1_000_000)).max(40).optional(),
    nodes: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(60),
            label: z.string().trim().max(120).default(''),
          })
          .strict(),
      )
      .max(60)
      .optional(),
    edges: z
      .array(
        z
          .object({
            from: z.string().trim().max(60),
            to: z.string().trim().max(60),
            label: z.string().trim().max(80).optional(),
          })
          .strict(),
      )
      .max(120)
      .optional(),
  })
  .strict();

export type DiagramSpec = z.infer<typeof diagramSpecSchema>;
export type DiagramKind = DiagramSpec['kind'];

export const DIAGRAM_KINDS: Array<{ value: DiagramKind; label: string; description: string }> = [
  { value: 'bar_chart', label: 'Bar chart', description: 'Values across labelled categories.' },
  { value: 'line_chart', label: 'Line chart', description: 'A trend over ordered labels.' },
  { value: 'flowchart', label: 'Flowchart', description: 'Process boxes linked by directed edges.' },
  { value: 'geometry', label: 'Geometry figure', description: 'Labelled triangle with an inscribed circle.' },
  { value: 'venn', label: 'Venn diagram', description: 'Two overlapping sets with counts.' },
  { value: 'concept_map', label: 'Concept map', description: 'Radial concepts with labelled links.' },
];

export const DEFAULT_DIAGRAM_PALETTE = ['#1F6F4F', '#3B78A8', '#C88A3B', '#B85C4F', '#6B5B95', '#4F8A6E'];

export const DIAGRAM_LIMITS = {
  maxBatchSize: 20,
  maxSvgBytes: 400_000,
  maxCacheEntries: 500,
  batchConcurrency: 4,
} as const;
