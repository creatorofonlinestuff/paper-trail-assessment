/**
 * Board sandbox and cross-board translation routes.
 *
 * `GET/POST/PUT /api/boards` persist teacher-authored BoardProfiles.
 * `POST /api/boards/:id/simulate` previews boundary cuts against a cohort.
 * `POST /api/ai/translate-board` returns the deterministic equivalence report.
 */

import type { Express, Response } from 'express';
import { requireAuth, type AuthedRequest } from '../middleware/auth.ts';
import { getRoleAssignment } from '../db/rbacRepositories.ts';
import { drizzleBoardStore, type BoardStore } from '../db/boardRepositories.ts';
import { hasRole, parseOwnerPolicy, resolveActor as resolveRbacActor, type RbacActor } from '../lib/rbac.ts';
import {
  getSystemBoardProfile,
  listSystemBoardProfiles,
  normalizeBoardProfile,
  validateBoardProfile,
  compileBoardDirectives,
  type BoardProfile,
} from '../lib/boards/boardMetaSchema.ts';
import { aggregateBoardProfile, simulateBoundaryDistribution } from '../lib/boards/gradeAggregator.ts';
import { translateAssessmentDeterministically, type TranslationMarkPoint } from '../lib/boards/crossBoardTranslator.ts';
import { auditRubricJustifications } from '../lib/grading/markPointAudit.ts';

export type BoardProseRewriter = (input: {
  sourceBoard: string;
  targetBoard: string;
  prompt: string;
  rubric: TranslationMarkPoint[];
  directives: string;
}) => Promise<{ prompt?: string; points?: Array<{ id: string; howToEarn?: string; justification?: string }> } | null>;

export interface BoardSandboxRouteOptions {
  store?: BoardStore;
  resolveActor?: (input: { uid: string; email?: string }) => Promise<RbacActor | null>;
  now?: () => number;
  rewriteProse?: BoardProseRewriter;
}

function cleanText(value: unknown, max = 400): string {
  return String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
}

function cleanList<T>(value: unknown, max: number): T[] {
  return Array.isArray(value) ? (value.slice(0, max) as T[]) : [];
}

export function registerBoardSandboxRoutes(app: Express, options: BoardSandboxRouteOptions = {}): void {
  const store = options.store ?? drizzleBoardStore;
  const resolveActor =
    options.resolveActor ??
    (async ({ uid, email }) =>
      resolveRbacActor({
        uid,
        email,
        assignment: await getRoleAssignment(uid),
        policy: parseOwnerPolicy(),
      }));

  async function actorFor(req: AuthedRequest): Promise<RbacActor | null> {
    if (!req.uid) return null;
    return resolveActor({ uid: req.uid, email: req.email });
  }

  async function requireManager(req: AuthedRequest, res: Response): Promise<RbacActor | null> {
    const actor = await actorFor(req);
    if (!hasRole(actor, 'sub_admin')) {
      res.status(403).json({ error: 'Only teachers and administrators can manage boards.' });
      return null;
    }
    return actor;
  }

  async function resolveProfile(ownerUid: string, id: string): Promise<BoardProfile | null> {
    const system = getSystemBoardProfile(id);
    if (system) return system;
    const direct = await store.get(ownerUid, id);
    if (direct) return direct.profile;
    const boards = await store.list(ownerUid);
    return boards.find((board) => board.slug === id || board.profile.id === id)?.profile ?? null;
  }

  app.get('/api/boards', requireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = await requireManager(req, res);
    if (!actor) return;
    const custom = await store.list(actor.uid);
    res.json({ system: listSystemBoardProfiles(), custom });
  });

  app.post('/api/boards', requireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = await requireManager(req, res);
    if (!actor) return;
    const profile = normalizeBoardProfile(req.body?.profile ?? req.body ?? {});
    const problems = validateBoardProfile(profile);
    if (problems.length) {
      res.status(400).json({ error: 'Invalid board profile.', problems });
      return;
    }
    const saved = await store.save({ ownerUid: actor.uid, profile, isPublished: Boolean(req.body?.isPublished) });
    res.status(201).json({ board: saved });
  });

  app.put('/api/boards/:id', requireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = await requireManager(req, res);
    if (!actor) return;
    const id = cleanText(req.params.id, 64);
    const existing = await store.get(actor.uid, id);
    if (!existing) {
      res.status(404).json({ error: 'Board not found.' });
      return;
    }
    const profile = normalizeBoardProfile({ ...existing.profile, ...(req.body?.profile ?? req.body ?? {}) });
    const problems = validateBoardProfile(profile);
    if (problems.length) {
      res.status(400).json({ error: 'Invalid board profile.', problems });
      return;
    }
    const updated = await store.update({
      ownerUid: actor.uid,
      id,
      profile,
      isPublished: req.body?.isPublished === undefined ? undefined : Boolean(req.body.isPublished),
    });
    if (!updated) {
      res.status(404).json({ error: 'Board not found.' });
      return;
    }
    res.json({ board: updated, versionBumped: updated.version > existing.version });
  });

  app.post('/api/boards/:id/simulate', requireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = await requireManager(req, res);
    if (!actor) return;
    const profile = await resolveProfile(actor.uid, cleanText(req.params.id, 64));
    if (!profile) {
      res.status(404).json({ error: 'Board not found.' });
      return;
    }
    const readScores = (value: unknown) =>
      cleanList<any>(value, 32).map((entry) => ({
        criterionCode: cleanText(entry?.criterionCode ?? entry?.criterion_code ?? entry?.code, 12),
        level: Math.max(0, Number(entry?.level) || 0),
      }));
    const scores = readScores(req.body?.scores);
    const cohort = cleanList<any>(req.body?.cohort, 200).map(readScores);
    res.json({
      board: { id: profile.id, name: profile.name, aggregationMode: profile.gradingScale.aggregationMode },
      outcome: aggregateBoardProfile(profile, scores),
      distribution: cohort.length ? simulateBoundaryDistribution(profile, cohort) : [],
    });
  });

  app.post('/api/ai/translate-board', requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!(await requireManager(req, res))) return;
    const body = req.body ?? {};
    const questions = cleanList<any>(body.questions, 40)
      .map((question, index) => ({
        questionId: cleanText(question?.questionId ?? question?.question_id, 120) || `q-${index + 1}`,
        prompt: cleanText(question?.prompt, 4000),
        marks: Math.max(0, Number(question?.marks) || 0),
        answerKey: cleanText(question?.answerKey ?? question?.answer_key, 3000),
        rubricPoints: cleanList<any>(question?.rubricPoints ?? question?.rubric_points, 40).map(
          (point, pointIndex): TranslationMarkPoint => ({
            id: cleanText(point?.id, 80) || `P${pointIndex + 1}`,
            code: cleanText(point?.code, 8) || 'M1',
            maxMarks: Math.max(0, Number(point?.maxMarks ?? point?.max_marks) || 0),
            criterion: cleanText(point?.criterion, 40) || undefined,
            howToEarn: cleanText(point?.howToEarn ?? point?.how_to_earn, 400) || undefined,
            justification: cleanText(point?.justification, 600) || undefined,
          }),
        ),
      }))
      .filter((question) => question.prompt || question.rubricPoints.length);
    if (!questions.length) {
      res.status(400).json({ error: 'Provide at least one question with a prompt or rubric points.' });
      return;
    }
    const report = translateAssessmentDeterministically({
      sourceBoard: cleanText(body.sourceBoard ?? body.source_board, 60) || 'Universal',
      targetBoard: cleanText(body.targetBoard ?? body.target_board, 60) || 'Universal',
      questions,
      preserveTotalMarks: body.preserveTotalMarks !== false,
      sourceScaleMax: Math.max(1, Number(body.sourceScaleMax) || 100),
      targetScaleMax: Math.max(1, Number(body.targetScaleMax) || 100),
      sourceBoundaries: cleanList<any>(body.sourceBoundaries, 40).map((boundary) => ({
        min: Math.max(0, Number(boundary?.min) || 0),
        grade: cleanText(boundary?.grade, 24),
      })),
    });
    let proseRewrite: { applied: boolean; reason?: string } = { applied: false, reason: 'Not requested.' };
    if (body.rewriteProse === true) {
      if (!options.rewriteProse) {
        proseRewrite = { applied: false, reason: 'No prose rewriter is configured; deterministic mapping kept.' };
      } else {
        try {
          const first = report.questions[0];
          const targetProfile = getSystemBoardProfile(report.targetBoard) ?? getSystemBoardProfile('universal')!;
          const rewritten = await options.rewriteProse({
            sourceBoard: report.sourceBoard,
            targetBoard: report.targetBoard,
            prompt: first?.prompt ?? '',
            rubric: first?.rubricPoints ?? [],
            directives: compileBoardDirectives(targetProfile),
          });
          if (rewritten && first) {
            const byId = new Map((rewritten.points ?? []).map((point) => [String(point.id), point]));
            const mergedPoints = first.rubricPoints.map((point) => {
              const next = byId.get(point.id);
              return next
                ? {
                    ...point,
                    howToEarn: cleanText(next.howToEarn, 400) || point.howToEarn,
                    justification: cleanText(next.justification, 600) || point.justification,
                  }
                : point;
            });
            const structuralAudit = auditRubricJustifications(
              mergedPoints.map((point) => ({
                id: point.id,
                code: 'C',
                maxMarks: point.maxMarks,
                awarded: 0,
                howToEarn: point.howToEarn,
                justification: point.justification,
              })),
              { questionMax: first.marks, minimumJustificationChars: 8, minimumHowToEarnChars: 8 },
            );
            if (structuralAudit.ok) {
              first.prompt = cleanText(rewritten.prompt, 4000) || first.prompt;
              first.rubricPoints = mergedPoints;
              proseRewrite = { applied: true };
            } else {
              proseRewrite = {
                applied: false,
                reason: 'The rewritten rubric failed the structural audit; deterministic mapping kept.',
              };
            }
          } else {
            proseRewrite = { applied: false, reason: 'The rewriter returned nothing; deterministic mapping kept.' };
          }
        } catch (error: any) {
          proseRewrite = {
            applied: false,
            reason: `Prose rewrite failed (${String(error?.message || error).slice(0, 120)}); deterministic mapping kept.`,
          };
        }
      }
    }
    res.json({ ok: report.ok, report, proseRewrite });
  });
}
