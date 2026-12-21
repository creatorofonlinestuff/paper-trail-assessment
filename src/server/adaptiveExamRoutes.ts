/**
 * Live adaptive exam routes.
 *
 * The answer key never leaves the server: the client receives only item
 * prompts, PCG64-permuted options, stimulus blocks and rendered SVG diagrams.
 * Each response is graded server-side, which refits theta and Glicko-2 before
 * the next item is chosen. The session (PCG64 stream, served SVGs, posterior)
 * is checkpointed to the embedded Postgres after every response, so a reload
 * resumes the exact same state and timer.
 *
 * On submit, the sealed grading envelope is opened by the grading pipeline
 * inside one SQL transaction, producing DINA, Kalman, Markov and FSRS updates.
 */

import type { Express, Request, Response } from 'express';
import {
  createAdaptiveSession,
  recordResponse,
  serveNextItem,
  suggestScaffold,
  tickSession,
  type AdaptiveBankItem,
  type AdaptiveSessionState,
} from '../lib/exam/adaptiveSession.ts';
import { sealExamEnvelope } from '../lib/security/examEnvelope.ts';
import {
  createSqlGradingTransaction,
  gradeAttempt,
  type GradingResponse,
  type SealedGradingMaterial,
} from '../lib/security/gradingPipeline.ts';
import { createPool } from '../db/index.ts';
import type { PomdpModel } from '../lib/math/pomdpKnapsack.ts';
import { testCharacteristicCurve } from '../lib/math/mirtAdaptive.ts';

const MAX_ITEMS = 6;
const TIME_LIMIT_SECONDS = 900;

const SCAFFOLD_MODEL: PomdpModel = {
  states: ['struggling', 'developing', 'secure'],
  actions: ['probe', 'hint', 'verify'],
  transition: {
    probe: [
      [0.8, 0.2, 0],
      [0.1, 0.8, 0.1],
      [0, 0.2, 0.8],
    ],
    hint: [
      [0.6, 0.4, 0],
      [0.05, 0.75, 0.2],
      [0, 0.1, 0.9],
    ],
    verify: [
      [0.5, 0.5, 0],
      [0.1, 0.6, 0.3],
      [0, 0.1, 0.9],
    ],
  },
  observation: {
    probe: [
      [0.85, 0.15, 0],
      [0.1, 0.8, 0.1],
      [0, 0.2, 0.8],
    ],
    hint: [
      [0.6, 0.4, 0],
      [0.2, 0.6, 0.2],
      [0, 0.4, 0.6],
    ],
    verify: [
      [0.7, 0.3, 0],
      [0.1, 0.7, 0.2],
      [0, 0.2, 0.8],
    ],
  },
};

export const DEMO_EXAM_BANK: AdaptiveBankItem[] = [
  {
    id: 'demo-cell-1',
    a: 1.2,
    b: -0.8,
    c: 0.1,
    marks: 2,
    prompt: 'Which process moves water across a membrane down its potential gradient?',
    options: ['Active transport', 'Osmosis', 'Endocytosis', 'Phagocytosis'],
    correctOptionIndex: 1,
    answerKey: 'Osmosis',
    skills: [1, 0, 0, 0],
    stimulus: { title: 'Membrane transport', blocks: [{ hash: 'h1', text: 'A root hair cell sits in soil with a higher water potential than its vacuole.' }] },
  },
  {
    id: 'demo-cell-2',
    a: 1.5,
    b: 0.2,
    c: 0.08,
    marks: 3,
    prompt: 'A cell loses water and shrinks. What is the surrounding solution?',
    options: ['Hypotonic', 'Hypertonic', 'Isotonic', 'Colloidal'],
    correctOptionIndex: 1,
    answerKey: 'Hypertonic',
    skills: [1, 1, 0, 0],
  },
  {
    id: 'demo-cell-3',
    a: 1.1,
    b: 0.9,
    c: 0.12,
    marks: 2,
    prompt: 'Which organelle supplies most of the ATP for active transport?',
    options: ['Ribosome', 'Mitochondrion', 'Lysosome', 'Nucleolus'],
    correctOptionIndex: 1,
    answerKey: 'Mitochondrion',
    skills: [0, 0, 0, 1],
  },
  {
    id: 'demo-cell-4',
    a: 1.4,
    b: -0.4,
    c: 0.05,
    marks: 4,
    prompt: 'Explain why a large surface-area-to-volume ratio makes diffusion more efficient.',
    options: ['More membrane per unit volume', 'Less membrane per unit volume', 'It changes the temperature', 'It blocks water'],
    correctOptionIndex: 0,
    answerKey: 'More membrane per unit volume',
    skills: [0, 0, 1, 0],
  },
  {
    id: 'demo-cell-5',
    a: 1.6,
    b: 1.1,
    c: 0.2,
    marks: 3,
    prompt: 'A 2 kg block rests on a 30° incline. Which force acts perpendicular to the surface?',
    options: ['Weight', 'Normal reaction', 'Friction', 'Tension'],
    correctOptionIndex: 1,
    answerKey: 'Normal reaction',
    skills: [0, 1, 1, 0],
    diagram: { kind: 'incline', angleDeg: 30, bodyLabel: 'm = 2 kg', title: 'Block on an incline', caption: 'Resolve weight along and perpendicular to the plane.' },
  },
  {
    id: 'demo-cell-6',
    a: 1.3,
    b: 0.5,
    c: 0.1,
    marks: 2,
    prompt: 'What is the SI unit of water potential?',
    options: ['Pascal', 'Joule', 'Mol', 'Newton'],
    correctOptionIndex: 0,
    answerKey: 'Pascal',
    skills: [1, 0, 0, 1],
  },
  {
    id: 'demo-cell-7',
    a: 1.0,
    b: -1.2,
    c: 0.1,
    marks: 2,
    prompt: 'Which statement about facilitated diffusion is correct?',
    options: ['It needs ATP', 'It uses membrane proteins', 'It moves against the gradient', 'It only moves ions'],
    correctOptionIndex: 1,
    answerKey: 'It uses membrane proteins',
    skills: [1, 1, 1, 0],
  },
  {
    id: 'demo-cell-8',
    a: 1.7,
    b: 1.4,
    c: 0.25,
    marks: 4,
    prompt: 'A student claims ATP is not needed for osmosis. Evaluate the claim.',
    options: ['Fully correct', 'Correct for osmosis only', 'Incorrect: active transport needs ATP', 'Cannot be assessed'],
    correctOptionIndex: 2,
    answerKey: 'Incorrect: active transport needs ATP',
    skills: [0, 0, 0, 1],
  },
  {
    id: 'demo-cell-9',
    a: 1.2,
    b: 0.0,
    c: 0.1,
    marks: 3,
    prompt: 'Which graph shape best represents enzyme activity rising then denaturing with temperature?',
    options: ['Straight line', 'Peak then fall', 'Flat line', 'Exponential only'],
    correctOptionIndex: 1,
    answerKey: 'Peak then fall',
    skills: [0, 1, 0, 0],
    diagram: {
      kind: 'axes_chart',
      title: 'Enzyme activity vs temperature',
      xLabel: 'Temperature',
      yLabel: 'Rate',
      xUnit: '°C',
      yUnit: 'a.u.',
      series: [{ name: 'Rate', points: [{ x: 0, y: 2 }, { x: 20, y: 8 }, { x: 40, y: 12 }, { x: 60, y: 5 }, { x: 80, y: 1 }] }],
    },
  },
  {
    id: 'demo-cell-10',
    a: 1.4,
    b: 0.7,
    c: 0.15,
    marks: 4,
    prompt: 'Why does the rate of photosynthesis plateau at high light intensity?',
    options: ['Light becomes limiting', 'Another factor becomes limiting', 'Chlorophyll breaks down', 'Temperature falls'],
    correctOptionIndex: 1,
    answerKey: 'Another factor becomes limiting',
    skills: [1, 1, 1, 1],
  },
];

interface ServerSession {
  attemptId: string;
  studentId: string;
  bank: AdaptiveBankItem[];
  state: AdaptiveSessionState;
  responses: GradingResponse[];
  envelope: string;
  nonce: string;
  secret: string;
  submitted: boolean;
  result?: unknown;
}

const sessions = new Map<string, ServerSession>();
const SESSION_PREFIX = 'adaptive-session:';

function attemptIdFor(studentId: string, nonce: string): string {
  return `attempt_${studentId}_${nonce}`;
}

async function persistSession(session: ServerSession): Promise<void> {
  try {
    const pool = createPool();
    await pool.query(
      `CREATE TABLE IF NOT EXISTS adaptive_sessions (attempt_id TEXT PRIMARY KEY, payload_json JSONB NOT NULL, updated_at TIMESTAMP NOT NULL DEFAULT NOW());`,
    );
    await pool.query(
      `INSERT INTO adaptive_sessions (attempt_id, payload_json, updated_at) VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (attempt_id) DO UPDATE SET payload_json = EXCLUDED.payload_json, updated_at = NOW()`,
      [session.attemptId, JSON.stringify(publicSnapshot(session))],
    );
  } catch {
    // The in-memory session remains authoritative for this process.
  }
}

async function loadSession(attemptId: string): Promise<ServerSession | null> {
  const inMemory = sessions.get(attemptId);
  if (inMemory) return inMemory;
  try {
    const pool = createPool();
    const row = await pool.query('SELECT payload_json FROM adaptive_sessions WHERE attempt_id = $1 LIMIT 1', [attemptId]);
    const payload = row.rows[0]?.payload_json;
    if (!payload?.state) return null;
    const restored: ServerSession = {
      attemptId,
      studentId: String(payload.studentId),
      bank: DEMO_EXAM_BANK,
      state: payload.state,
      responses: Array.isArray(payload.responses) ? payload.responses : [],
      envelope: String(payload.envelope || ''),
      nonce: String(payload.nonce || ''),
      secret: String(payload.secret || process.env.SESSION_SECRET || 'papertrail-dev-secret'),
      submitted: Boolean(payload.submitted),
      result: payload.result,
    };
    sessions.set(attemptId, restored);
    return restored;
  } catch {
    return null;
  }
}

function publicItem(session: ServerSession, itemId: string) {
  const served = session.state.served.find((entry) => entry.id === itemId);
  if (!served) return null;
  const source = session.bank.find((entry) => entry.id === itemId);
  return {
    id: served.id,
    order: served.order,
    prompt: source?.prompt || '',
    marks: served.marks,
    options: served.optionOrder.map((originalIndex) => ({ text: source?.options?.[originalIndex] || '', originalIndex })),
    stimulus: served.stimulus,
    diagram: served.diagramSvg ? { svg: served.diagramSvg, seed: served.diagramSeed } : null,
    seed: served.seedHex,
  };
}

function publicSnapshot(session: ServerSession) {
  const current = session.state.served[session.state.served.length - 1];
  return {
    attemptId: session.attemptId,
    studentId: session.studentId,
    state: session.state,
    responses: session.responses,
    envelope: session.envelope,
    nonce: session.nonce,
    secret: '',
    submitted: session.submitted,
    result: session.result,
    currentItem: current ? publicItem(session, current.id) : null,
  };
}

function publicView(session: ServerSession) {
  const current = session.state.served[session.state.served.length - 1];
  const scaffold = suggestScaffold(session.state, SCAFFOLD_MODEL);
  return {
    attemptId: session.attemptId,
    item: current ? publicItem(session, current.id) : null,
    theta: Number(session.state.theta.toFixed(4)),
    glicko: session.state.glicko,
    remainingSeconds: session.state.remainingSeconds,
    servedCount: session.state.served.length,
    maxItems: session.state.maxItems,
    status: session.state.status,
    scaffold: { action: scaffold.action, entropy: scaffold.entropy },
    submitted: session.submitted,
  };
}

function summarize(session: ServerSession) {
  const result = session.result as any;
  if (!result) return null;
  return {
    percent: result.percent,
    awardedMarks: result.awardedMarks,
    totalMarks: result.totalMarks,
    theta: result.theta,
    glicko: result.glicko,
    dina: result.dina,
    fsrs: result.fsrs,
    markov: result.markov,
    merkleRoot: result.merkleRoot,
    auditLength: Array.isArray(result.audit) ? result.audit.length : 0,
  };
}

export function registerAdaptiveExamRoutes(app: Express): void {
  app.post('/api/exam/adaptive/start', async (req: Request, res: Response) => {
    try {
      const studentId = String(req.body?.student_id || 'student-demo').slice(0, 80);
      const seed = String(req.body?.seed || `${studentId}:${Date.now()}`);
      const nonce = String(req.body?.nonce || `nonce-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      const attemptId = attemptIdFor(studentId, nonce);
      const secret = String(process.env.SESSION_SECRET || 'papertrail-dev-secret');
      const material: SealedGradingMaterial = {
        version: 1,
        answerKeys: Object.fromEntries(
          DEMO_EXAM_BANK.map((item) => [
            item.id,
            { correctOptionIndex: item.correctOptionIndex, marks: item.marks, answerKey: item.answerKey },
          ]),
        ),
      };
      const sealed = await sealExamEnvelope({ attemptId, secret, gradingPayload: material, examPayload: null });
      let state = createAdaptiveSession({
        assessmentId: 'demo-adaptive-paper',
        studentId,
        seed,
        items: DEMO_EXAM_BANK,
        maxItems: MAX_ITEMS,
        timeLimitSeconds: TIME_LIMIT_SECONDS,
        subject: String(req.body?.subject || 'Biology').slice(0, 80),
        nowMs: Date.now(),
      });
      state = serveNextItem(state, DEMO_EXAM_BANK, Date.now()).state;
      const session: ServerSession = { attemptId, studentId, bank: DEMO_EXAM_BANK, state, responses: [], envelope: sealed.wire, nonce, secret, submitted: false };
      sessions.set(attemptId, session);
      await persistSession(session);
      res.json({ ok: true, ...publicView(session) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Could not start the adaptive exam.' });
    }
  });

  app.post('/api/exam/adaptive/respond', async (req: Request, res: Response) => {
    try {
      const attemptId = String(req.body?.attempt_id || '');
      const itemId = String(req.body?.item_id || '');
      const selectedOption = Number(req.body?.selected_option);
      const session = await loadSession(attemptId);
      if (!session) {
        res.status(404).json({ error: 'Session not found. Start a new exam.' });
        return;
      }
      if (session.submitted) {
        res.status(409).json({ error: 'This attempt was already submitted.' });
        return;
      }
      const item = session.bank.find((entry) => entry.id === itemId);
      const served = session.state.served.find((entry) => entry.id === itemId);
      if (!item || !served) {
        res.status(400).json({ error: 'That item was not served in this attempt.' });
        return;
      }
      session.state = tickSession(session.state, Date.now());
      const correct = Number.isFinite(selectedOption) && selectedOption === item.correctOptionIndex;
      const recorded = recordResponse(session.state, session.bank, itemId, { correct, score: correct ? 1 : 0, nowMs: Date.now() });
      if (!recorded.accepted) {
        res.status(409).json({ error: recorded.reason || 'Response rejected.' });
        return;
      }
      session.state = recorded.state;
      session.responses.push({ itemId, selectedOption, respondedAtMs: Date.now() });

      if (session.state.served.length < session.state.maxItems && session.state.status === 'active') {
        session.state = serveNextItem(session.state, session.bank, Date.now()).state;
      }
      await persistSession(session);
      res.json({ ok: true, correct, ...publicView(session) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Could not record the response.' });
    }
  });

  app.get('/api/exam/adaptive/session/:attemptId', async (req: Request, res: Response) => {
    const session = await loadSession(String(req.params.attemptId || ''));
    if (!session) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    session.state = tickSession(session.state, Date.now());
    res.json({ ok: true, ...publicView(session), summary: summarize(session) });
  });

  app.post('/api/exam/adaptive/submit', async (req: Request, res: Response) => {
    try {
      const attemptId = String(req.body?.attempt_id || '');
      const session = await loadSession(attemptId);
      if (!session) {
        res.status(404).json({ error: 'Session not found.' });
        return;
      }
      if (session.submitted) {
        res.json({ ok: true, ...publicView(session), summary: summarize(session) });
        return;
      }
      const pool = createPool();
      const transaction = createSqlGradingTransaction((text, params) => pool.query(text, params));
      const result = await gradeAttempt(
        {
          attemptId,
          studentUid: session.studentId,
          nonce: session.nonce,
          secret: session.secret,
          envelope: session.envelope,
          responses: session.responses,
          items: session.bank,
          nowMs: Date.now(),
        },
        transaction,
      );
      session.submitted = true;
      session.result = result;
      session.state = { ...session.state, status: 'submitted', submittedAtMs: Date.now() };
      await persistSession(session);
      res.json({ ok: true, ...publicView(session), summary: summarize(session) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not grade this attempt.' });
    }
  });

  app.get('/api/exam/adaptive/demo-bank', (_req: Request, res: Response) => {
    // Public metadata only: no answer key, no correct option index.
    res.json({
      items: DEMO_EXAM_BANK.map((item) => ({
        id: item.id,
        marks: item.marks,
        a: item.a,
        b: item.b,
        c: item.c,
        skills: item.skills,
        prompt: item.prompt,
        options: item.options,
        stimulus: item.stimulus,
      })),
    });
  });

  app.get('/api/exam/adaptive/measurement-curve', (_req: Request, res: Response) => {
    // TCC + SEM across the ability range, for admin fairness/difficulty audits.
    const items = DEMO_EXAM_BANK.map((item) => {
      const a = Number(item.a) || 1;
      return { id: item.id, a: [a], d: -a * (Number(item.b) || 0), c: Number(item.c) || 0 };
    });
    const grid = [-3, -2.5, -2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 2.5, 3];
    res.json({
      ok: true,
      itemCount: items.length,
      curve: testCharacteristicCurve(items, grid),
      note: 'Expected true score and conditional SEM from the demo bank item parameters.',
    });
  });
}
