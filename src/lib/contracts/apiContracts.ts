/**
 * Strict, compact JSON contracts for every AI-facing request.
 *
 * Goals:
 *  - payloads stay small enough for serverless/edge limits (bounded strings/arrays)
 *  - unknown fields are rejected so prompts cannot smuggle bloat or secrets
 *  - validation never throws: callers get a structured result they can return
 *    as a 4xx instead of crashing
 */

import { z } from 'zod';

export const AI_PAYLOAD_LIMITS = {
  maxPromptChars: 20_000,
  maxStudentResponseChars: 20_000,
  maxRubricChars: 12_000,
  maxContextChars: 8_000,
  maxArrayItems: 60,
} as const;

const shortText = (max: number) => z.string().trim().min(1).max(max);
const optionalShortText = (max: number) => z.string().trim().max(max).optional();
const providerModelId = z
  .string()
  .regex(/^(gemini|anthropic|openai|mistral|openrouter|groq|deepseek)[:/][A-Za-z0-9][A-Za-z0-9._:-]{1,100}$/, 'Use provider:model-id');

export const aiContextMetadataSchema = z
  .object({
    sourceApp: shortText(80).default('papertrail'),
    task: shortText(80),
    requestId: optionalShortText(120),
    locale: optionalShortText(20),
    subjectRole: z.enum(['student', 'teacher', 'system', 'guardian']).default('system'),
    consent: z.boolean().default(false),
    assessmentId: optionalShortText(120),
    attemptId: optionalShortText(120),
    retentionDays: z.number().int().min(1).max(365).optional(),
  })
  .strict();

export const rubricCriterionSchema = z
  .object({
    code: shortText(50),
    title: shortText(200),
    maxMarks: z.number().min(0).max(1000),
    descriptors: z.record(z.string().max(40), z.string().max(2000)).optional(),
    weight: z.number().min(0).max(100).optional(),
  })
  .strict();

export const rubricPayloadSchema = z
  .object({
    framework: shortText(150),
    totalMarks: z.number().min(0).max(10_000),
    criteria: z.array(rubricCriterionSchema).min(1).max(AI_PAYLOAD_LIMITS.maxArrayItems),
    commandTerms: z.array(shortText(60)).max(30).optional(),
  })
  .strict();

/** The generic "everything given to an API" envelope. */
export const aiRequestEnvelopeSchema = z
  .object({
    purpose: z.enum([
      'grading',
      'feedback',
      'question_generation',
      'translation',
      'coaching',
      'summarization',
      'classification',
      'safety_review',
      'analytics',
    ]),
    prompt: shortText(AI_PAYLOAD_LIMITS.maxPromptChars),
    studentResponse: z.string().max(AI_PAYLOAD_LIMITS.maxStudentResponseChars).optional(),
    rubric: rubricPayloadSchema.optional(),
    context: aiContextMetadataSchema.optional(),
  })
  .strict();

/* ---------------- Test generation ---------------- */

export const testGenerationRequestSchema = z
  .object({
    assessmentTitle: shortText(200),
    subject: shortText(120),
    gradeBand: optionalShortText(40),
    durationMinutes: z.number().int().min(0).max(600),
    questionMix: z
      .array(
        z
          .object({
            type: shortText(40),
            count: z.number().int().min(1).max(50),
            marksPerQuestion: z.number().min(0).max(100).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(20),
    constraints: z
      .object({
        commandTerms: z.array(shortText(60)).max(20).optional(),
        difficulty: z.enum(['easy', 'standard', 'challenging', 'adaptive']).optional(),
        stimulusRequired: z.boolean().optional(),
        language: optionalShortText(20),
      })
      .strict()
      .optional(),
    frameworkContext: z
      .object({
        frameworkName: optionalShortText(150),
        competencyCodes: z.array(shortText(50)).max(50).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const generatedQuestionSchema = z
  .object({
    id: shortText(120),
    type: shortText(40),
    prompt: shortText(8000),
    marks: z.number().min(0).max(100),
    options: z.array(shortText(2000)).max(12).optional(),
    answerKey: z.string().max(8000).optional(),
    competencyCodes: z.array(shortText(50)).max(12).optional(),
    stimulus: z.string().max(12_000).optional(),
  })
  .strict();

export const testGenerationResponseSchema = z
  .object({
    assessmentTitle: shortText(200),
    questions: z.array(generatedQuestionSchema).min(1).max(200),
    totalMarks: z.number().min(0).max(10_000),
    warnings: z.array(shortText(300)).max(30),
    teacherApprovalRequired: z.literal(true),
  })
  .strict();

/* ---------------- Returnable grading ---------------- */

export const returnPolicySchema = z
  .object({
    allowRevision: z.boolean(),
    maxReturnMinutes: z.number().int().min(1).max(240).default(15),
    showMarks: z.boolean().default(false),
    showCorrectAnswers: z.boolean().default(false),
    showRubric: z.boolean().default(true),
  })
  .strict();

export const returnableGradingRequestSchema = z
  .object({
    attemptId: shortText(120),
    assessmentId: shortText(120),
    returnPolicy: returnPolicySchema,
    responses: z
      .array(
        z
          .object({
            questionId: shortText(120),
            answer: z.string().max(AI_PAYLOAD_LIMITS.maxStudentResponseChars),
            marksAwarded: z.number().min(0).max(1000).optional(),
            feedback: z.string().max(4000).optional(),
          })
          .strict(),
      )
      .max(200),
    rubric: rubricPayloadSchema.optional(),
  })
  .strict();

export const returnableGradingResponseSchema = z
  .object({
    attemptId: shortText(120),
    totalMarks: z.number().min(0),
    earnedMarks: z.number().min(0),
    results: z
      .array(
        z
          .object({
            questionId: shortText(120),
            marksAwarded: z.number().min(0),
            maxMarks: z.number().min(0),
            feedback: z.string().max(4000),
            criterionMarks: z.record(z.string().max(50), z.number()).optional(),
          })
          .strict(),
      )
      .max(200),
    returnState: z
      .object({
        canReturn: z.boolean(),
        timerMinutes: z.number().int().min(1).max(240),
        returnedAt: z.string().max(40).optional(),
      })
      .strict(),
    teacherOverridesAllowed: z.literal(true),
  })
  .strict();

/* ---------------- Debate reasoning ---------------- */

export const debateArgumentSchema = z
  .object({
    id: shortText(80),
    side: z.enum(['proposition', 'opposition']),
    kind: z.enum(['claim', 'warrant', 'impact', 'rebuttal', 'weigh', 'response']),
    text: shortText(8000),
    targets: z.array(shortText(80)).max(20).optional(),
  })
  .strict();

export const debateGradingRequestSchema = z
  .object({
    roundId: shortText(120),
    format: z.enum(['wsdc', 'bp', 'public_forum', 'wsc', 'mun', 'indian-parliament', 'custom']),
    motion: shortText(2000),
    studentSide: z.enum(['proposition', 'opposition']),
    arguments: z.array(debateArgumentSchema).min(1).max(120),
    transcript: z.string().max(40_000).optional(),
    rubric: z
      .object({
        matterMax: z.number().min(0).max(100).default(40),
        mannerMax: z.number().min(0).max(100).default(40),
        methodMax: z.number().min(0).max(100).default(20),
      })
      .strict()
      .optional(),
    context: aiContextMetadataSchema.optional(),
    reasoningModels: z.array(providerModelId).max(8).optional(),
    /** What the grader may see of the paper. The backend itself always sees it. */
    paperAccess: z.enum(['none', 'objectives_only', 'full']).default('objectives_only'),
  })
  .strict();

export const debateCriterionSchema = z.enum([
  'matter',
  'manner',
  'method',
  'cwi',
  'counter_engagement',
  'fallacies',
  'steelman',
  'weighing',
]);

export const debateGradingResponseSchema = z
  .object({
    roundId: shortText(120),
    overall: z
      .object({
        matter: z.number().min(0).max(100),
        manner: z.number().min(0).max(100),
        method: z.number().min(0).max(100),
        speakerPoints: z.number().min(0).max(100),
        band: shortText(40),
      })
      .strict(),
    criteria: z
      .array(
        z
          .object({
            criterion: debateCriterionSchema,
            score: z.number().min(0).max(100),
            rationale: shortText(4000),
            evidenceQuotes: z.array(shortText(500)).max(10).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(20),
    argumentAudit: z
      .array(
        z
          .object({
            argumentId: shortText(80),
            cwiComplete: z.boolean(),
            counterEngaged: z.boolean(),
            steelmanned: z.boolean(),
            weighing: z.enum(['probability', 'magnitude', 'none']),
            fallacies: z.array(shortText(80)).max(10),
            rationale: shortText(2000),
          })
          .strict(),
      )
      .max(120),
    chairSummary: shortText(6000),
    teacherReviewRequired: z.literal(true),
    modelRouting: z.array(shortText(140)).max(8),
  })
  .strict();

/* ---------------- Safe validation ---------------- */

export interface ContractIssue {
  path: string;
  message: string;
}

export type ContractResult<T> =
  | { ok: true; data: T; issues: [] }
  | { ok: false; data: null; issues: ContractIssue[] };

/**
 * Validates without ever throwing. Always returns a JSON-serializable result so
 * a route can answer 400 instead of crashing.
 */
export function validateContract<S extends z.ZodType>(
  schema: S,
  value: unknown,
): ContractResult<z.infer<S>> {
  const parsed = schema.safeParse(value);
  if (parsed.success) {
    return { ok: true, data: parsed.data, issues: [] };
  }
  return {
    ok: false,
    data: null,
    issues: parsed.error.issues.slice(0, 20).map((issue) => ({
      path: issue.path.map(String).join('.') || '(root)',
      message: issue.message,
    })),
  };
}

/** Rough byte budget check before a payload is pushed to a model API. */
export function payloadByteSize(value: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(value ?? null)).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

export function fitsApiBudget(value: unknown, maxBytes = 64_000): boolean {
  return payloadByteSize(value) <= maxBytes;
}

export type AiRequestEnvelope = z.infer<typeof aiRequestEnvelopeSchema>;
export type TestGenerationRequest = z.infer<typeof testGenerationRequestSchema>;
export type TestGenerationResponse = z.infer<typeof testGenerationResponseSchema>;
export type ReturnableGradingRequest = z.infer<typeof returnableGradingRequestSchema>;
export type ReturnableGradingResponse = z.infer<typeof returnableGradingResponseSchema>;
export type DebateGradingRequest = z.infer<typeof debateGradingRequestSchema>;
export type DebateGradingResponse = z.infer<typeof debateGradingResponseSchema>;
