# Papertrail API Contracts

Source of truth: `src/lib/contracts/apiContracts.ts` (Zod, strict objects,
bounded strings and arrays). All examples below validate in tests.

## Conventions

- JSON only, UTF-8, `Content-Type: application/json`.
- Unknown fields are rejected. Every string and array is length-limited so a
  payload cannot silently grow past serverless limits.
- Error shape (never a stack trace):

```json
{
  "error": "Invalid debate grading payload.",
  "issues": [
    { "path": "arguments", "message": "Too small: expected array to have >=1 items" }
  ]
}
```

- `validateContract()` never throws; it returns `{ ok, data, issues }`.
- AI-marked responses carry `teacherReviewRequired: true`.

## 1. Generic AI envelope

The compact "everything given to an API" shape:

```json
{
  "purpose": "grading",
  "prompt": "Grade this response against the rubric.",
  "studentResponse": "Osmosis moves water across a partially permeable membrane.",
  "rubric": {
    "framework": "IB MYP",
    "totalMarks": 8,
    "criteria": [
      { "code": "CRIT-A", "title": "Knowing and understanding", "maxMarks": 8,
        "descriptors": { "7-8": "Explains mechanisms precisely." } }
    ],
    "commandTerms": ["Describe", "Explain"]
  },
  "context": {
    "sourceApp": "papertrail",
    "task": "grading",
    "subjectRole": "teacher",
    "consent": true,
    "assessmentId": "assessment_123",
    "attemptId": "attempt_456",
    "retentionDays": 30
  }
}
```

Limits: prompt 20,000 chars · studentResponse 20,000 · 60 rubric criteria max.

## 2. Test generation

Request (`testGenerationRequestSchema`):

```json
{
  "assessmentTitle": "Cells and transport",
  "subject": "Biology",
  "gradeBand": "MYP 4-5",
  "durationMinutes": 45,
  "questionMix": [
    { "type": "multiple_choice", "count": 10 },
    { "type": "long", "count": 2, "marksPerQuestion": 6 }
  ],
  "constraints": {
    "commandTerms": ["Describe", "Explain"],
    "difficulty": "adaptive",
    "stimulusRequired": true
  },
  "frameworkContext": { "frameworkName": "IB MYP", "competencyCodes": ["CRIT-A", "CRIT-B"] }
}
```

Response (`testGenerationResponseSchema`):

```json
{
  "assessmentTitle": "Cells and transport",
  "questions": [
    {
      "id": "q1",
      "type": "long",
      "prompt": "Describe how water enters a root hair cell.",
      "marks": 6,
      "options": [],
      "answerKey": "Osmosis through a partially permeable membrane.",
      "competencyCodes": ["CRIT-A"],
      "stimulus": "A diagram of a root hair cell."
    }
  ],
  "totalMarks": 6,
  "warnings": [],
  "teacherApprovalRequired": true
}
```

`answerKey` and `stimulus` are backend-only fields and are stripped before any
student or coach context (see `aiPaperAccessPolicy.ts`).

## 3. Returnable grading

Request (`returnableGradingRequestSchema`):

```json
{
  "attemptId": "attempt_456",
  "assessmentId": "assessment_123",
  "returnPolicy": {
    "allowRevision": true,
    "maxReturnMinutes": 15,
    "showMarks": false,
    "showCorrectAnswers": false,
    "showRubric": true
  },
  "responses": [
    { "questionId": "q1", "answer": "My answer", "marksAwarded": 4, "feedback": "Good mechanism." }
  ],
  "rubric": { "framework": "IB MYP", "totalMarks": 8, "criteria": [ { "code": "CRIT-A", "title": "Knowing", "maxMarks": 8 } ] }
}
```

Response (`returnableGradingResponseSchema`):

```json
{
  "attemptId": "attempt_456",
  "totalMarks": 8,
  "earnedMarks": 4,
  "results": [
    { "questionId": "q1", "marksAwarded": 4, "maxMarks": 6, "feedback": "Good mechanism.",
      "criterionMarks": { "CRIT-A": 4 } }
  ],
  "returnState": { "canReturn": true, "timerMinutes": 15, "returnedAt": "2026-12-19T10:00:00Z" },
  "teacherOverridesAllowed": true
}
```

The server-side return flow (`POST /api/cloud/attempts/:id/return-with-timer`)
snapshots answers, reopens the attempt with `endsAt = now + minutes` (1-240) and
records the return in `ai_report`. Resubmission diffs the pre-return snapshot and
regrades objective items that changed.

## 4. Debate reasoning

Request (`debateGradingRequestSchema`):

```json
{
  "roundId": "round_1",
  "format": "bp",
  "motion": "This house would regulate frontier AI.",
  "studentSide": "proposition",
  "arguments": [
    { "id": "a1", "side": "proposition", "kind": "claim", "text": "Regulation protects students because..." },
    { "id": "a2", "side": "proposition", "kind": "rebuttal", "text": "Even assuming their strongest case...", "targets": ["o1"] },
    { "id": "o1", "side": "opposition", "kind": "claim", "text": "Regulators are too slow." }
  ],
  "transcript": "Optional spoken transcript.",
  "rubric": { "matterMax": 40, "mannerMax": 40, "methodMax": 20 },
  "reasoningModels": ["openai:o4-mini", "anthropic:claude-sonnet-5", "deepseek:deepseek-r2"],
  "paperAccess": "objectives_only"
}
```

`reasoningModels` defaults from `DEBATE_REASONING_MODELS`, then the catalog's
deep/advanced models. `paperAccess` controls what the grader sees of the paper;
the backend itself always has full access.

Response (`debateGradingResponseSchema`), also served by
`POST /api/ai/debate-grade`:

```json
{
  "roundId": "round_1",
  "overall": { "matter": 60, "manner": 60, "method": 54, "speakerPoints": 83, "band": "solid" },
  "criteria": [
    { "criterion": "cwi", "score": 50, "rationale": "1/2 arguments have complete CWI." },
    { "criterion": "counter_engagement", "score": 100, "rationale": "Direct rebuttals target 1 of 1 opponent claims." }
  ],
  "argumentAudit": [
    {
      "argumentId": "a2",
      "cwiComplete": true,
      "counterEngaged": true,
      "steelmanned": true,
      "weighing": "magnitude",
      "fallacies": [],
      "rationale": "Complete CWI with magnitude weighing."
    }
  ],
  "chairSummary": "2 student argument(s) audited... Rubric: Matter 60 · Manner 60 · Method 54 · Speaker points 83 (solid).",
  "teacherReviewRequired": true,
  "modelRouting": ["openai:o4-mini", "anthropic:claude-sonnet-5"]
}
```

Criteria covered: `matter`, `manner`, `method`, `cwi`, `counter_engagement`,
`fallacies`, `steelman`, `weighing`.

## 5. Paper access policy (teacher-controlled)

```json
{
  "coachAccess": "objectives_only",
  "allowAnswerKeyToCoach": false,
  "allowStimuliToCoach": true,
  "allowRubricDescriptorsToCoach": true
}
```

- `coachAccess`: `full` | `objectives_only` (default) | `none`.
- The backend always sees the full paper; this policy only gates the coach.
- `none` forces every AI flag off.
- Other students' responses and teacher-private notes are never included.

## 6. Resilience health

`GET /api/platform/resilience`:

```json
{
  "ok": true,
  "authTiers": ["primary_provider", "cached_jwks", "offline_session"],
  "databaseTiers": ["primary_postgres", "encrypted_local_snapshot"],
  "aiPipeline": ["strict_contract", "ethical_review", "reasoning_router", "teacher_review"],
  "backendPaperAccess": "full",
  "coachPaperAccess": "teacher_controlled"
}
```

## 7. Python AI backend

`POST /api/ai_integrations?action=requests` (see `python/ai_backend/README.md`)
accepts the ethical-review envelope, returns an encrypted-record receipt, and
exposes `?action=best-fit` for band-based best-fit computation.
