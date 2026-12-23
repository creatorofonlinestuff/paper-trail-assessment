/**
 * Embedded paper-figure service.
 *
 * One call plans every figure for a generated paper (board-aware, deduplicated,
 * capped) and resolves each plan through the hosted image generator with a
 * deterministic SVG fallback. Generation is bounded-concurrency and never
 * rejects the batch: a provider failure becomes a fallback figure with a notice.
 */

import { runBoundedPool } from '../lib/runBoundedPool.ts';
import {
  planPaperFigures,
  type FigurePlan,
  type FigurePlanContext,
  type FigureQuestionInput,
} from '../lib/figures/boardFigureDirector.ts';
import { renderFallbackFigureDataUrl } from '../lib/figures/fallbackFigure.ts';
import {
  generateAssessmentImage,
  type GenerateAssessmentImageInput,
  type GenerateAssessmentImageResult,
} from './imageGenerationService.ts';

export interface PaperFigureGenerationInput {
  questions: FigureQuestionInput[];
  context: FigurePlanContext;
  maxFigures?: number;
  concurrency?: number;
  preferredProvider?: GenerateAssessmentImageInput['preferredProvider'];
  timeoutMs?: number;
  /** Injectable for tests; defaults to the real multi-provider service. */
  generator?: (input: GenerateAssessmentImageInput) => Promise<GenerateAssessmentImageResult>;
}

export interface GeneratedPaperFigure {
  questionIndex: number;
  label: string;
  kind: FigurePlan['kind'];
  imageDataUrl: string;
  provider: string;
  model: string;
  fallbackUsed: boolean;
  caption: string;
  altText: string;
  seed: number;
  originalityScenario: string;
  notice?: string;
}

export interface PaperFigureGenerationResult {
  figures: GeneratedPaperFigure[];
  planned: number;
  generated: number;
  hosted: number;
  fallback: number;
}

function aspectForKind(kind: FigurePlan['kind']): GenerateAssessmentImageInput['aspect'] {
  if (kind === 'annotated_infographic') return 'square';
  if (kind === 'map_scene') return 'landscape';
  return 'landscape';
}

function fallbackFor(plan: FigurePlan, notice?: string): GeneratedPaperFigure {
  return {
    questionIndex: plan.questionIndex,
    label: plan.label,
    kind: plan.kind,
    imageDataUrl: renderFallbackFigureDataUrl({
      kind: plan.kind,
      title: plan.caption,
      subtitle: plan.altText,
      seed: plan.seed,
      labels: [plan.originalityScenario, plan.board],
    }),
    provider: 'svg',
    model: 'papertrail-fallback-figure',
    fallbackUsed: true,
    caption: plan.caption,
    altText: plan.altText,
    seed: plan.seed,
    originalityScenario: plan.originalityScenario,
    notice,
  };
}

export async function generatePaperFigures(
  input: PaperFigureGenerationInput,
): Promise<PaperFigureGenerationResult> {
  const plans = planPaperFigures(input.questions ?? [], input.context, { maxFigures: input.maxFigures ?? 6 });
  const generator = input.generator ?? generateAssessmentImage;
  const results = await runBoundedPool(
    plans,
    async (plan) => {
      try {
        const generated = await generator({
          prompt: plan.prompt,
          subject: input.context.subject,
          gradeLevel: input.context.grade || input.context.programme,
          caption: plan.caption,
          aspect: aspectForKind(plan.kind),
          seed: plan.seed,
          preferredProvider: input.preferredProvider ?? 'auto',
          timeoutMs: input.timeoutMs ?? 18_000,
        });
        if (!generated?.imageDataUrl) return fallbackFor(plan, 'The image provider returned no figure.');
        return {
          questionIndex: plan.questionIndex,
          label: plan.label,
          kind: plan.kind,
          imageDataUrl: generated.imageDataUrl,
          provider: generated.provider,
          model: generated.model,
          fallbackUsed: generated.fallbackUsed,
          caption: plan.caption,
          altText: plan.altText,
          seed: plan.seed,
          originalityScenario: plan.originalityScenario,
          notice: generated.notice,
        } satisfies GeneratedPaperFigure;
      } catch (error: any) {
        return fallbackFor(plan, String(error?.message || 'Image generation failed.').slice(0, 200));
      }
    },
    { concurrency: Math.max(1, Math.min(4, input.concurrency ?? 3)) },
  );

  const figures = results
    .filter((entry): entry is PromiseFulfilledResult<GeneratedPaperFigure> => entry.status === 'fulfilled')
    .map((entry) => entry.value)
    .sort((left, right) => left.questionIndex - right.questionIndex);

  return {
    figures,
    planned: plans.length,
    generated: figures.length,
    hosted: figures.filter((figure) => !figure.fallbackUsed && figure.provider !== 'svg').length,
    fallback: figures.filter((figure) => figure.fallbackUsed || figure.provider === 'svg').length,
  };
}
