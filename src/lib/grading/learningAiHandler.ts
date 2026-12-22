/**
 * Deterministic handler for the `/api/ai-learning` grading tasks.
 *
 * The route injects the real AI gateway; tests inject a fake one. In both
 * cases the rules live here: temperature is always 0, the model's JSON is
 * validated against the markscheme, a failed response is retried exactly once
 * with an explicit critique, and a final failure degrades honestly to the
 * offline engine instead of saving unreviewed marks.
 */

import {
  buildGradingAssistPrompt,
  buildWholePaperGradingPrompt,
  parseGradingAssistResponse,
  parseWholePaperGradingResponse,
  type GradingAssistRequest,
} from './learningAiContract.ts';

export interface LearningGatewayRequest {
  task: 'grading_evaluation';
  prompt: string;
  temperature: number;
  maxTokens: number;
}

export interface LearningGatewayResult {
  data: unknown;
  provider?: string;
  model?: string;
}

export type LearningGateway = (request: LearningGatewayRequest) => Promise<LearningGatewayResult>;

export interface LearningAiResult {
  status: number;
  payload: Record<string, unknown>;
}

const MAX_ATTEMPTS = 2;

function offline(reason: string, extra: Record<string, unknown> = {}): LearningAiResult {
  return {
    status: 200,
    payload: {
      offlineFallback: true,
      provider: 'local',
      fallbackNotice: reason,
      ...extra,
    },
  };
}

export async function handleLearningAiRequest(
  body: Record<string, unknown>,
  gateway: LearningGateway,
): Promise<LearningAiResult> {
  const task = String(body?.task || '').trim();
  if (task !== 'grading_assist' && task !== 'grade_whole_paper') {
    return {
      status: 404,
      payload: { error: 'This learning task is not handled by the local deterministic gateway.', task },
    };
  }

  try {
    if (task === 'grading_assist') {
      const request: GradingAssistRequest = {
        ...body,
        marks: Math.max(0, Number(body?.marks) || 0),
        criteria: Array.isArray(body?.criteria) ? body.criteria : [],
      };
      let critique = '';
      let lastErrors: string[] = [];
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
        const result = await gateway({
          task: 'grading_evaluation',
          prompt: [buildGradingAssistPrompt(request), critique].filter(Boolean).join('\n\n'),
          temperature: 0,
          maxTokens: 1800,
        });
        const parsed = parseGradingAssistResponse(result.data, {
          maxMarks: request.marks ?? 0,
          criteria: request.criteria,
        });
        if (parsed.ok) {
          return {
            status: 200,
            payload: { ok: true, provider: result.provider, model: result.model, suggestion: parsed.suggestion },
          };
        }
        lastErrors = parsed.errors;
        critique = `STRICT CRITIQUE of your previous JSON: ${parsed.errors.join(' ')} Return corrected JSON only.`;
      }
      return offline('The grading model could not produce a reconciled point-by-point response.', {
        errors: lastErrors,
      });
    }

    const items = Array.isArray(body?.items) ? body.items.slice(0, 40) : [];
    if (!items.length) return { status: 400, payload: { error: 'At least one item is required.' } };
    const expectedQuestionIds = items.map((item: any) => String(item?.question_id || '')).filter(Boolean);
    const maxMarksByQuestion = Object.fromEntries(
      items.map((item: any) => [String(item?.question_id || ''), Number(item?.marks) || 0]),
    );
    const maxMarksByCriterion = Object.fromEntries(
      items.map((item: any) => [
        String(item?.question_id || ''),
        Object.fromEntries(
          (Array.isArray(item?.criteria) ? item.criteria : []).map((criterion: any) => [
            String(criterion?.criterion_id || ''),
            Number(criterion?.max_marks) || 0,
          ]),
        ),
      ]),
    );
    let critique = '';
    let lastErrors: string[] = [];
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const result = await gateway({
        task: 'grading_evaluation',
        prompt: [
          buildWholePaperGradingPrompt({
            paper_title: body?.paper_title as string | undefined,
            student_name: body?.student_name as string | undefined,
            items,
            custom_prompt: body?.custom_prompt as string | undefined,
            board: body?.board as string | undefined,
            ib_programme: body?.ib_programme as string | undefined,
          }),
          critique,
        ]
          .filter(Boolean)
          .join('\n\n'),
        temperature: 0,
        maxTokens: 6000,
      });
      const parsed = parseWholePaperGradingResponse(result.data, {
        expectedQuestionIds,
        maxMarksByQuestion,
        maxMarksByCriterion,
      });
      if (parsed.ok) {
        return {
          status: 200,
          payload: { ok: true, provider: result.provider, model: result.model, grades: parsed.grades },
        };
      }
      lastErrors = parsed.errors;
      critique = `STRICT CRITIQUE of your previous JSON: ${parsed.errors.join(' ')} Correct every point and return the complete JSON.`;
    }
    return offline('Smart grading could not produce a reconciled point-by-point response.', {
      errors: lastErrors,
    });
  } catch (error: any) {
    return offline(String(error?.message || 'The grading gateway is unavailable right now.'));
  }
}
