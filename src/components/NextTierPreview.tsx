/**
 * Development-only visual harness for the next-tier workspaces. Reachable at
 * /?preview=next-tier while running `npm run dev`; never rendered in a
 * production build (guarded by import.meta.env.DEV in App).
 */

import React, { useEffect, useMemo, useState } from 'react';
import type { WorkspaceClient } from '../lib/cloudClient';
import {
  createAppealRequest,
  encodeAppealDecisionMessage,
  encodeAppealMessage,
  type RubricAppealRequest,
} from '../lib/appeals/rubricAppeal';
import { AppealStudio } from './AppealStudio';
import { AppealsModerationQueue } from './AppealsModerationQueue';
import { DiagnosticStudyPlanCard } from './DiagnosticStudyPlanCard';
import { LiveExamCommandCenter } from './LiveExamCommandCenter';
import { MarkBudgetPanel } from './MarkBudgetPanel';
import { QuestionBankTrainingPanel, type QuestionBankTrainingSettings } from './QuestionBankTrainingPanel';
import { StimulusStudio } from './StimulusStudio';
import { DiagramStudio } from './DiagramStudio';
import { QuestionStudioPanel } from './QuestionStudioPanel';
import { VersionHistoryDrawer } from './VersionHistoryDrawer';
import { StudentMasteryPortal } from './StudentMasteryPortal';
import { TeacherCohortTelemetry } from './TeacherCohortTelemetry';
import { PsychometricsLab } from './PsychometricsLab';
import { StimulusDocumentView } from './StimulusDocumentView';
import { EyeComfortThemePanel } from './EyeComfortThemePanel';
import { MarkschemeAuditTable } from './MarkschemeAuditTable';
import { GradingAuditDisclosure } from './GradingAuditDisclosure';
import { RealWorldDataPanel } from './RealWorldDataPanel';
import { ClassInvitePrivacyPanel } from './ClassInvitePrivacyPanel';
import { GradingMatrix } from './GradingMatrix';
import { LockedExportDialog } from './LockedExportDialog';
import { gradeDeterministicQuestion } from '../lib/grading/deterministicGrading';
import { normalizeStimulusDocument } from '../lib/stimuli/stimulusDocument';
import { buildStimulusDocumentPrompt } from '../lib/stimuli/stimulusPrompt';
import { AdaptiveExamRunner } from './exam/AdaptiveExamRunner';
import { BoardInteropPanel } from './BoardInteropPanel';
import {
  TeacherLiveSessionDrawer,
  readLiveSyncSnapshot,
  type LiveAttemptRow,
  type LiveExportPayload,
  type LiveFreeResponseAlert,
  type LiveSyncSnapshot,
} from './TeacherLiveSessionDrawer';
import { LiveProctoringConsole } from './LiveProctoringConsole';
import { LearningRecoveryConsole } from './LearningRecoveryConsole';
import { Badge, Progress, StatTile, Tabs } from './ui/pt-ui';
import { WorkspaceShell, type WorkspaceUser } from './shell/WorkspaceShell';
import type { StoredNotificationItem } from './shell/SmartSuggestionsBar';
import { ItDiagnosticsPanel, type ExtensionTokenSummary, type SystemHealthSnapshot } from './it/ItDiagnosticsPanel';
import { CurriculumTermPlanner } from './CurriculumTermPlanner';
import { ProtectedLinkPanel } from './ProtectedLinkPanel';
import { RootCauseRemediation } from './RootCauseRemediation';
import { PairwiseModerationStudio } from './PairwiseModerationStudio';
import { RubricXRayMargin } from './RubricXRayMargin';
import { FlightRecorderLab } from './FlightRecorderLab';
import type {
  MintedProtectedLink,
  ProtectedLinkSummary,
  ProtectedLinkTarget,
} from '../lib/capabilityLinkClient';
import { resolveInitialPortalTab, resolveWorkspaceCapabilities, type PortalTabId } from '../lib/workspaceAccess';
import { IdbTransport } from '../lib/sync/idbTransport';
import { FirebaseBridge, type FirestoreLike } from '../lib/sync/firebaseBridge';
import type { SafeStorage } from '../lib/storage/safeLocalStore';
import type { QtiAssessment } from '../lib/interop/qti';
import {
  applyTeacherOverride,
  gradeFreeResponse,
  mypRubric,
  type FreeResponseGrade,
} from '../lib/exam/freeResponseGrader';
import type { TestVersionHistory } from '../lib/versions/testVersionHistory';
import { createQuestionStudioState, type QuestionStudioState } from '../lib/builder/studioState';

const NOW = Date.now();
const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

const assessment = { id: 'preview_assessment', title: 'Biology Paper 2 · Cells & Transport', subject: 'Biology', duration_minutes: 90 };

const questions = [
  { id: 'q1', label: '1', prompt: 'Describe the role of the water potential gradient in osmosis.', marks: 4, marks_awarded: 2, bloom_level: 'describe', criteria: [{ name: 'Knowledge & Understanding', marks_awarded: 2, max_marks: 4 }] },
  { id: 'q2', label: '2', prompt: 'Explain why net movement stops at equilibrium.', marks: 6, marks_awarded: 3, bloom_level: 'explain', criteria: [{ name: 'Analysis & Evidence', marks_awarded: 3, max_marks: 6 }] },
  { id: 'q3', label: '3', prompt: 'Calculate the solute potential of the cell.', marks: 3, marks_awarded: 3, bloom_level: 'calculate', criteria: [{ name: 'Application', marks_awarded: 3, max_marks: 3 }] },
  { id: 'q4', label: '4', prompt: 'Evaluate the reliability of the data in Table 2.', marks: 8, marks_awarded: 4, bloom_level: 'evaluate', criteria: [{ name: 'Analysis & Evidence', marks_awarded: 4, max_marks: 8 }] },
  { id: 'q5', label: '5', prompt: 'Justify the use of a control in this investigation.', marks: 5, marks_awarded: 2, bloom_level: 'justify', criteria: [{ name: 'Experimental Design', marks_awarded: 2, max_marks: 5 }] },
  { id: 'q6', label: '6', prompt: 'Suggest one improvement and explain its effect.', marks: 4, marks_awarded: 1, bloom_level: 'suggest', criteria: [{ name: 'Analysis & Evidence', marks_awarded: 1, max_marks: 4 }] },
];

const students = ['Avery Chen', 'Bilal Osman', 'Cora Diaz', 'Dev Patel', 'Elena Rossi', 'Farah Khan'];

const matrix = {
  assessment,
  questions: questions.map((question) => ({ ...question, question_type: 'short' })),
  attempts: students.map((name, index) => ({
    id: `att_${index + 1}`,
    student: { id: `stu_${index + 1}`, display_name: name },
    status: index === 5 ? 'submitted' : 'in_progress',
    started_at: iso(-(35 + index * 4) * 60_000),
    submitted_at: index === 5 ? iso(-5 * 60_000) : undefined,
    updated_at: iso(-(index + 1) * 45_000),
    ends_at: iso((40 - index * 3) * 60_000),
    extra_time_minutes: index === 2 ? 5 : 0,
    proctor_locked: index === 3,
    focus_loss_count: index === 0 ? 6 : index === 3 ? 2 : 0,
  })),
  responses: students.flatMap((_, studentIndex) =>
    questions.slice(0, Math.max(1, 6 - studentIndex)).map((question, questionIndex) => ({
      attempt_id: `att_${studentIndex + 1}`,
      question_id: question.id,
      answer: questionIndex === 5 && studentIndex > 2 ? '' : 'Sample response text with reasoning.',
      marks_awarded: questionIndex === 5 && studentIndex % 2 === 0 ? 0 : Math.max(0, question.marks - (questionIndex % 3)),
      seconds_spent: 40 + questionIndex * 25 + studentIndex * 10,
      updated_at: iso(-(studentIndex + 1) * 60_000),
    })),
  ),
  proctoring_events: [
    { attempt_id: 'att_1', event_type: 'focus_loss', created_at: iso(-9 * 60_000) },
    { attempt_id: 'att_1', event_type: 'focus_loss', created_at: iso(-9 * 60_000 + 50) },
    { attempt_id: 'att_1', event_type: 'focus_loss', created_at: iso(-9 * 60_000 + 100) },
    { attempt_id: 'att_1', event_type: 'focus_loss', created_at: iso(-9 * 60_000 + 150) },
    { attempt_id: 'att_1', event_type: 'focus_loss', created_at: iso(-9 * 60_000 + 200) },
  ],
};

const appealSeed: RubricAppealRequest = createAppealRequest(
  {
    attemptId: 'att_2',
    assessmentId: assessment.id,
    assessmentTitle: assessment.title,
    questionId: 'q4',
    questionLabel: '4',
    questionPrompt: questions[3].prompt,
    criterionId: 'crit_analysis',
    criterionName: 'Analysis & Evidence',
    awarded: 4,
    maxMarks: 8,
    claimedBandLabel: 'Band 3',
    claimedBandMinMarks: 6,
    evidence: [
      { kind: 'quote', quote: 'The sample size is small, so the mean is sensitive to one outlier.' },
      { kind: 'timestamp', timestampSeconds: 128 },
    ],
    studentStatement:
      'I identified the small sample and explained how one outlier shifts the mean. I believe that meets the Band 3 descriptor for relevant evidence, even if my wording was brief.',
    studentId: 'stu_2',
    studentName: 'Bilal Osman',
  },
  { nowMs: NOW - 3 * 3_600_000, id: 'preview_appeal_1' },
).request!;

const decidedSeed: RubricAppealRequest = {
  ...appealSeed,
  id: 'preview_appeal_2',
  studentId: 'stu_3',
  studentName: 'Cora Diaz',
  questionId: 'q2',
  questionLabel: '2',
  criterionName: 'Analysis & Evidence',
  awarded: 3,
  maxMarks: 6,
  claimedBandLabel: 'Band 3',
  claimedBandMinMarks: 4,
  status: 'adjusted',
  updatedAtMs: NOW - 45 * 60_000,
  decision: {
    outcome: 'adjusted',
    adjustedMarks: 4,
    explanation: 'The second sentence does explain equilibrium, so the criterion moved to Band 3. The final mark stays below the band ceiling because the mechanism is not fully developed.',
    decidedBy: 'Ms. Rao',
    decidedByRole: 'teacher',
    decidedAtMs: NOW - 45 * 60_000,
    adminFinal: false,
    merkleHash: '9f2c4a7d1b8e3c5a6d0f2b4e8a1c3d5f7b9e0a2c4d6f8b1e3a5c7d9f0b2e4a6c',
  },
};

function buildStubWorkspace(): WorkspaceClient {
  const messages = [
    { id: 'm1', assessment_id: assessment.id, attempt_id: 'att_2', sender_id: 'stu_2', sender_name: 'Bilal Osman', sender_role: 'student', content: encodeAppealMessage(appealSeed), created_at: iso(-3 * 3_600_000) },
    { id: 'm2', assessment_id: assessment.id, attempt_id: 'att_3', sender_id: 'stu_3', sender_name: 'Cora Diaz', sender_role: 'student', content: encodeAppealMessage(decidedSeed), created_at: iso(-2 * 3_600_000) },
    { id: 'm3', assessment_id: assessment.id, attempt_id: 'att_3', sender_id: 'teacher', sender_name: 'Ms. Rao', sender_role: 'teacher', content: encodeAppealDecisionMessage(decidedSeed), created_at: iso(-45 * 60_000) },
  ];
  const stub = {
    getAssessmentMatrix: async () => matrix,
    listAttemptMessages: async () => [],
    listAssessmentMessages: async () => messages,
    sendAttemptMessage: async () => ({ id: 'preview', content: '', created_at: iso(0) }),
    addExtraTime: async () => ({}),
    listTeacherWorkspace: async () => ({ subjects: [], criteria: [], assessments: [assessment] }),
  };
  return stub as unknown as WorkspaceClient;
}

const studioQuestion = {
  id: 'preview_q1',
  label: '1',
  prompt: 'A 2 kg block rests on a 30° incline. Draw and label the forces acting on the block.',
  source:
    'A 2 kg block is held at rest on a frictionless incline of 30°. The surface is smooth and the block is released from the top of a 1.2 m ramp.',
  marks: 4,
  question_type: 'structured',
  bloom_level: 'Apply',
  criteria: [{ descriptor: 'Weight resolved into components' }, { descriptor: 'Normal reaction perpendicular to the plane' }],
  answer_key: 'N perpendicular to the plane; mg vertically down; components mg sin θ and mg cos θ.',
};

/* ------------------------- live session + FR grading ------------------------- */

const liveAttempts: LiveAttemptRow[] = [
  {
    attemptId: 'att_1',
    studentId: 'stu_1',
    studentName: 'Avery Chen',
    answered: 7,
    totalQuestions: 10,
    progress: 70,
    status: 'in_progress',
    secondsRemaining: 22 * 60,
    focusLosses: 6,
    lastSeenAtMs: NOW - 45_000,
  },
  {
    attemptId: 'att_2',
    studentId: 'stu_2',
    studentName: 'Bilal Osman',
    answered: 9,
    totalQuestions: 10,
    progress: 90,
    status: 'flagged',
    secondsRemaining: 11 * 60,
    focusLosses: 2,
    lastSeenAtMs: NOW - 12_000,
    extraMinutes: 5,
  },
  {
    attemptId: 'att_3',
    studentId: 'stu_3',
    studentName: 'Cora Diaz',
    answered: 4,
    totalQuestions: 10,
    progress: 40,
    status: 'in_progress',
    secondsRemaining: 31 * 60,
    lastSeenAtMs: NOW - 80_000,
  },
  {
    attemptId: 'att_4',
    studentId: 'stu_4',
    studentName: 'Dev Patel',
    answered: 10,
    totalQuestions: 10,
    progress: 100,
    status: 'submitted',
    secondsRemaining: 0,
    lastSeenAtMs: NOW - 5 * 60_000,
  },
  {
    attemptId: 'att_5',
    studentId: 'stu_5',
    studentName: 'Elena Rossi',
    answered: 2,
    totalQuestions: 10,
    progress: 20,
    status: 'paused',
    secondsRemaining: 28 * 60,
    lastSeenAtMs: NOW - 3 * 60_000,
  },
];

const liveAlerts: LiveFreeResponseAlert[] = [
  {
    id: 'alert_1',
    attemptId: 'att_2',
    studentName: 'Bilal Osman',
    questionLabel: 'Q4',
    criterionName: 'Criterion D · Critical thinking',
    awarded: 3,
    maxMarks: 8,
    confidence: 0.38,
    kind: 'low_confidence',
  },
  {
    id: 'alert_2',
    attemptId: 'att_3',
    studentName: 'Cora Diaz',
    questionLabel: 'Q6',
    criterionName: 'Criterion C · Communicating',
    awarded: 5,
    maxMarks: 8,
    confidence: 0.62,
    kind: 'collusion',
  },
  {
    id: 'alert_3',
    attemptId: 'att_1',
    studentName: 'Avery Chen',
    questionLabel: 'Q2',
    criterionName: 'Criterion A · Knowing and understanding',
    awarded: 4,
    maxMarks: 8,
    confidence: 0.51,
    kind: 'plagiarism',
  },
];

const qtiPayload: QtiAssessment = {
  id: assessment.id,
  title: assessment.title,
  metadata: { subject: 'Biology', board: 'IB MYP' },
  items: questions.map((question) => ({
    id: question.id,
    title: `Question ${question.label}`,
    prompt: question.prompt,
    questionType: 'short_answer',
    marks: question.marks,
    options: [],
    correctAnswer: 'Teacher-marked free response',
    rubric: question.criteria.map((criterion) => ({ criterion: criterion.name, maxMarks: criterion.max_marks })),
    metadata: { bloom: question.bloom_level },
  })),
};

const ltiPayload = {
  userId: 'stu_1',
  scoreGiven: 28,
  scoreMaximum: 40,
  comment: 'Biology Paper 2 · live grade passback',
};

const fallbackSync: LiveSyncSnapshot = {
  bridge: {
    namespace: 'preview',
    deviceId: 'preview-laptop',
    pendingDeltas: 2,
    lastHydratedAtMs: NOW - 30_000,
    lastError: null,
  },
  pglite: { engine: 'embedded-postgres', backend: 'filesystem', label: 'live (embedded-postgres)', outboxDepth: 2 },
  capturedAtMs: NOW,
};

function memoryStorage(): SafeStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

async function buildPreviewSync(): Promise<LiveSyncSnapshot> {
  const transport = await IdbTransport.open({ indexedDB: null, storage: memoryStorage() });
  const firestore: FirestoreLike = {
    get: async () => null,
    set: async () => undefined,
    query: async () => [],
  };
  const bridge = new FirebaseBridge({
    firestore,
    transport,
    namespace: 'preview',
    deviceId: 'preview-laptop',
    nowMs: () => NOW,
  });
  await bridge.mirrorDeltas('preview_assessment', [
    {
      id: 'delta-a',
      assessmentId: 'preview_assessment',
      baseHash: 'base-a',
      targetHash: 'target-a',
      deviceId: 'preview-laptop',
      createdAtMs: NOW - 60_000,
      ops: [],
    },
    {
      id: 'delta-b',
      assessmentId: 'preview_assessment',
      baseHash: 'base-b',
      targetHash: 'target-b',
      deviceId: 'preview-laptop',
      createdAtMs: NOW - 20_000,
      ops: [],
    },
  ]);
  await bridge.hydrate('preview_assessment');
  return readLiveSyncSnapshot({
    bridge,
    assessmentId: 'preview_assessment',
    pglite: { engine: 'embedded-postgres', backend: 'filesystem', label: 'live (embedded-postgres)', outboxDepth: 2 },
    nowMs: NOW,
  });
}

function downloadTextFile(filename: string, text: string): void {
  if (typeof document === 'undefined') return;
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

const gradingRubric = mypRubric();
const GRADED_TEXT =
  'Diffusion is the net movement of particles from a region of higher concentration to a lower concentration, down the gradient. Osmosis is a special case: water moves across a partially permeable membrane from higher water potential to lower water potential. The rate increases with temperature and surface area because the particles have more kinetic energy and more collisions happen.';
const PEER_TEXT =
  'Diffusion is the net movement of particles from high concentration to low concentration. Osmosis is water moving across a partially permeable membrane from high water potential to low water potential. Temperature and surface area increase the rate because particles have more kinetic energy.';
const baseGrade: FreeResponseGrade = gradeFreeResponse(
  {
    responseId: 'fr_preview',
    studentId: 'stu_1',
    text: GRADED_TEXT,
    rubric: gradingRubric,
    peerResponses: [{ responseId: 'fr_peer', studentId: 'stu_2', text: PEER_TEXT }],
  },
  { nowMs: NOW },
);

const STIMULUS_DOCUMENT_SAMPLE = normalizeStimulusDocument({
  version: 'stimulus-document.v1',
  title: 'Catalase activity under temperature stress',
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
    {
      type: 'callout',
      tone: 'warning',
      title: 'Safety',
      text: 'Hydrogen peroxide is an irritant; wear goggles and rinse spills immediately.',
    },
    { type: 'source', citation: 'Adapted from an original Papertrail laboratory scenario.' },
  ],
  questions: [
    { label: '1(a)', marks: 2, commandTerm: 'State', prompt: 'State the optimum temperature shown by the data.' },
    { label: '1(b)', marks: 4, commandTerm: 'Compare', prompt: 'Compare the rates at 25 °C and 55 °C, giving a reason for the difference.' },
  ],
});

const STIMULUS_PROMPT = buildStimulusDocumentPrompt({
  subject: 'Biology',
  curriculum: 'IB DP',
  topic: 'enzyme kinetics',
  kind: 'data_table',
  marks: 6,
  questionCount: 2,
});

const GRADER_AUDIT_SAMPLES = [
  {
    title: 'Bald answer on a 4-mark show-that',
    note: 'A correct final number earns the accuracy point but no method or reasoning marks - no leniency for an answer with no working.',
    result: gradeDeterministicQuestion({
      id: 'audit-bald',
      maxMarks: 4,
      prompt: 'Show that the expression equals 4.',
      studentAnswer: '4',
      rubricPoints: [
        { id: 'M1', code: 'M', maxMarks: 1, kind: 'method', keywords: ['substitute'], requiresWorking: true, howToEarn: 'Show the substitution.' },
        { id: 'M2', code: 'M', maxMarks: 1, kind: 'method', keywords: ['simplify'], requiresWorking: true, howToEarn: 'Simplify explicitly.' },
        { id: 'A1', code: 'A', maxMarks: 1, kind: 'accuracy', expectedAnswer: '4', howToEarn: 'Reach exactly 4.' },
        { id: 'R1', code: 'R', maxMarks: 1, kind: 'reasoning', keywords: ['conclusion'], howToEarn: 'State the conclusion.' },
      ],
    }),
  },
  {
    title: 'ECF continuation after a method slip',
    note: 'The earlier method point is lost, but the correct continuation with the carried value is not punished twice.',
    result: gradeDeterministicQuestion({
      id: 'audit-ecf',
      maxMarks: 2,
      prompt: 'Factorise and solve.',
      studentAnswer: 'Using the earlier value x = 5, 2x = 10, so the answer is 10.',
      carryForward: { fromQuestionId: 'q0', methodCorrect: true, value: '10' },
      rubricPoints: [
        { id: 'M1', code: 'M', maxMarks: 1, kind: 'method', keywords: ['factorise'], requiresWorking: true, howToEarn: 'Factorise first.' },
        { id: 'E1', code: 'ECF', maxMarks: 1, kind: 'ecf', dependsOn: ['M1'], howToEarn: 'Continue correctly after the slip.' },
      ],
    }),
  },
  {
    title: 'Keyword soup on Criterion C',
    note: 'Rubric vocabulary without a causal link is capped at one mark instead of collecting every keyword point.',
    result: gradeDeterministicQuestion({
      id: 'audit-soup',
      maxMarks: 8,
      prompt: 'Explain the effect on the cell.',
      studentAnswer:
        'Photosynthesis respiration osmosis diffusion gradient evidence equilibrium enzyme substrate concentration mitochondria chloroplast membrane activation catalyst potential.',
      rubricPoints: [
        { id: 'A1', code: 'A', maxMarks: 1, kind: 'accuracy', keywords: ['osmosis'], howToEarn: 'Name the process.' },
        { id: 'R1', code: 'R', maxMarks: 1, kind: 'reasoning', keywords: ['gradient'], howToEarn: 'Explain the gradient.' },
        { id: 'B1', code: 'B', maxMarks: 1, kind: 'band', keywords: ['evidence'], howToEarn: 'Cite evidence.' },
      ],
    }),
  },
  {
    title: 'Genuine explanation with evidence',
    note: 'The same rubric with a real causal explanation earns the reasoning and band points.',
    result: gradeDeterministicQuestion({
      id: 'audit-genuine',
      maxMarks: 8,
      prompt: 'Explain the effect on the cell.',
      studentAnswer:
        'Osmosis moves water across the membrane because the concentration gradient drives net flow, so the evidence is a lower water potential on the salt side.',
      rubricPoints: [
        { id: 'A1', code: 'A', maxMarks: 1, kind: 'accuracy', keywords: ['osmosis'], howToEarn: 'Name the process.' },
        { id: 'R1', code: 'R', maxMarks: 1, kind: 'reasoning', keywords: ['gradient'], howToEarn: 'Explain the gradient.' },
        { id: 'B1', code: 'B', maxMarks: 1, kind: 'band', keywords: ['evidence'], howToEarn: 'Cite evidence.' },
      ],
    }),
  },
];

const PREVIEW_WORKSPACE_USER: WorkspaceUser = {
  userId: 'preview-user',
  displayName: 'Ms. Rao',
  role: 'teacher',
  isAdmin: true,
  isItStaff: true,
};

const PREVIEW_NOTIFICATIONS: StoredNotificationItem[] = [
  {
    id: 'pn-1',
    recipientUserId: 'preview-user',
    portalTarget: 'teacher',
    category: 'grading_queue',
    title: '4 scripts ready for moderation',
    body: 'Term 2 Mechanics is waiting for rater-bias moderation before criterion levels publish.',
    actionHref: '/teacher/submissions',
    dedupeKey: 'preview_mod_queue',
    isRead: false,
    createdAtIso: iso(-25 * 60_000),
  },
  {
    id: 'pn-2',
    recipientUserId: 'preview-user',
    portalTarget: 'student',
    category: 'adaptive_nudge',
    title: 'Boost Waves (Term 2 · Mechanics)',
    body: 'Current mastery is 31%. Complete a 5-question adaptive drill tailored to your level.',
    actionHref: '/student/study',
    dedupeKey: 'preview_adaptive_weak',
    isRead: false,
    createdAtIso: iso(-80 * 60_000),
  },
  {
    id: 'pn-3',
    recipientUserId: 'preview-user',
    portalTarget: 'student',
    category: 'portfolio_feedback',
    title: 'New teacher feedback on your Term portfolio',
    body: 'Osmosis lab evidence has a comment about uncertainty in the balance readings.',
    actionHref: '/student/portfolio',
    dedupeKey: 'preview_portfolio_feedback',
    isRead: true,
    createdAtIso: iso(-3 * 3_600_000),
  },
];

const PREVIEW_HEALTH: SystemHealthSnapshot = {
  ok: true,
  database: 'ready',
  engine: 'embedded-postgres',
  schemaVersion: 15,
  activeProviders: ['gemini', 'openrouter'],
  calibrationQueueDepth: 7,
  lastCheckedIso: new Date(NOW).toISOString(),
};

const PREVIEW_TOKENS: ExtensionTokenSummary[] = [
  {
    id: 'tok-preview-1',
    label: 'Chrome MV3 Companion',
    tokenPrefix: 'pt_ext_preview',
    scopes: ['clip:write', 'notifications:read', 'drill:read'],
    lastUsedAtIso: iso(-42 * 60_000),
    createdAtIso: iso(-2 * 86_400_000),
  },
];

export function NextTierPreview() {
  const workspace = useMemo(buildStubWorkspace, []);
  const [view, setView] = useState<
    | 'appeals'
    | 'plan'
    | 'command'
    | 'moderation'
    | 'budget'
    | 'stimulus'
    | 'diagram'
    | 'versions'
    | 'studio'
    | 'mastery'
    | 'telemetry'
    | 'exam'
    | 'boards'
    | 'live'
    | 'grading'
    | 'proctor'
    | 'recovery'
    | 'psychometrics'
    | 'stimulus-doc'
    | 'theme'
    | 'grading-audit'
    | 'real-world'
    | 'class-privacy'
    | 'grading-export'
    | 'workspace'
    | 'curriculum'
    | 'it-console'
    | 'root-cause'
    | 'pairwise'
    | 'xray'
    | 'flight-lab'
  >('studio');
  const [studioState, setStudioState] = useState<QuestionStudioState>(() => createQuestionStudioState(studioQuestion, 0));
  const [liveOpen, setLiveOpen] = useState(true);
  const [liveSync, setLiveSync] = useState<LiveSyncSnapshot>(fallbackSync);
  const [grade, setGrade] = useState<FreeResponseGrade>(baseGrade);
  const [trainingSettings, setTrainingSettings] = useState<QuestionBankTrainingSettings>({ enabled: false });
  const [activePortal, setActivePortal] = useState<PortalTabId>(() => {
    const params = new URLSearchParams(window.location.search);
    return resolveInitialPortalTab({
      capabilities: resolveWorkspaceCapabilities(PREVIEW_WORKSPACE_USER),
      requested: params.get('as'),
      sandbox: params.get('sandbox') === '1',
    });
  });
  const [previewNotifications, setPreviewNotifications] = useState<StoredNotificationItem[]>(PREVIEW_NOTIFICATIONS);
  const [itTokens, setItTokens] = useState<ExtensionTokenSummary[]>(PREVIEW_TOKENS);
  const [protectedLinks, setProtectedLinks] = useState<ProtectedLinkSummary[]>([]);

  const mintPreviewToken = async (label: string) => {
    const rawToken = `pt_ext_preview_${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    const record: ExtensionTokenSummary = {
      id: `tok-${Date.now()}`,
      label,
      tokenPrefix: rawToken.slice(0, 13),
      scopes: ['clip:write', 'notifications:read', 'drill:read'],
      lastUsedAtIso: null,
      createdAtIso: new Date(NOW).toISOString(),
    };
    setItTokens((current) => [record, ...current]);
    return { rawToken, record };
  };

  const revokePreviewToken = async (tokenId: string) => {
    setItTokens((current) => current.filter((token) => token.id !== tokenId));
  };

  const mintPreviewProtectedLink = async (request: {
    target: ProtectedLinkTarget;
    expiresInMinutes: number;
    boundUserId?: string;
    allowGuestSeat?: boolean;
  }): Promise<MintedProtectedLink> => {
    const id = `protected-${globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)}`;
    const expiresAtIso = new Date(NOW + request.expiresInMinutes * 60_000).toISOString();
    const path = `/c/quiet/river-${(Date.now() % 89) + 1}/ptl_preview_${id}/notes`;
    const boundUserId = request.boundUserId ?? request.target.studentId ?? null;
    setProtectedLinks((current) => [
      {
        id,
        nonce: id,
        targetKind: request.target.paperId ? 'exam' : 'workspace',
        target: request.target,
        boundUserId,
        seatLocked: false,
        guestSeatAllowed: Boolean(request.allowGuestSeat),
        seatClaimedAtIso: request.allowGuestSeat ? new Date(NOW).toISOString() : null,
        seatLabel: request.allowGuestSeat ? 'Preview Chromebook' : null,
        status: 'active',
        notBeforeIso: new Date(NOW).toISOString(),
        expiresAtIso,
        revokedAtIso: null,
        createdAtIso: new Date(NOW).toISOString(),
      },
      ...current,
    ]);
    return {
      id,
      path,
      url: path,
      nonce: id,
      expiresAtIso,
      boundUserId,
      seatLocked: false,
      guestSeatAllowed: Boolean(request.allowGuestSeat),
    };
  };

  const revokePreviewProtectedLink = async (linkId: string) => {
    setProtectedLinks((current) => current.filter((link) => link.id !== linkId));
  };

  const resetPreviewProtectedSeat = async (linkId: string) => {
    setProtectedLinks((current) =>
      current.map((link) =>
        link.id === linkId ? { ...link, seatClaimedAtIso: null, seatLabel: null } : link,
      ),
    );
  };

  useEffect(() => {
    let alive = true;
    buildPreviewSync()
      .then((snapshot) => {
        if (alive) setLiveSync(snapshot);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  const previewHistory: TestVersionHistory = {
    assessmentId: assessment.id,
    head: 'ver_3',
    updatedAtMs: NOW - 10 * 60_000,
    versions: [
      { id: 'ver_3', assessmentId: assessment.id, version: 3, createdAtMs: NOW - 10 * 60_000, author: 'Ms. Rao', label: 'Added Q6 rubric + stimulus', content: '{"q":6}', contentHash: 'c'.repeat(64), parentHash: 'b'.repeat(64), merkleRoot: '3'.repeat(64), chunks: [{ hash: 'a1', bytes: 420 }, { hash: 'a2', bytes: 380 }], bytes: 800 },
      { id: 'ver_2', assessmentId: assessment.id, version: 2, createdAtMs: NOW - 42 * 60_000, author: 'Ms. Rao', label: 'Rebalanced marks 2/3/4', content: '{"q":5}', contentHash: 'b'.repeat(64), parentHash: 'a'.repeat(64), merkleRoot: '2'.repeat(64), chunks: [{ hash: 'a1', bytes: 420 }, { hash: 'b2', bytes: 310 }], bytes: 730 },
      { id: 'ver_1', assessmentId: assessment.id, version: 1, createdAtMs: NOW - 3 * 3_600_000, author: 'Ms. Rao', label: 'First draft from blueprint', content: '{"q":4}', contentHash: 'a'.repeat(64), parentHash: '', merkleRoot: '1'.repeat(64), chunks: [{ hash: 'a0', bytes: 500 }], bytes: 500 },
    ],
  };
  const budgetQuestions = [
    { client_id: 'b1', label: '1', question_type: 'long', marks: 2, bloom_level: 'explain', prompt: 'Explain the mechanism in 200 words.' },
    {
      client_id: 'b2',
      label: '2',
      question_type: 'compare_contrast',
      marks: 4,
      bloom_level: 'compare',
      prompt: 'Compare the two sources.',
      criteria: [
        { name: 'Listening evidence', max_marks: 1 },
        { name: 'Reading evidence', max_marks: 3 },
      ],
    },
    { client_id: 'b3', label: '3', question_type: 'true_false', marks: 1, bloom_level: 'identify', prompt: 'True or false?', criteria: [] },
    { client_id: 'b4', label: '4', question_type: 'extended', marks: 4, bloom_level: 'evaluate', prompt: 'Criterion-graded response.', criteria: [] },
    { client_id: 'b5', label: '5', question_type: 'short', marks: 2, bloom_level: 'identify', prompt: 'Name the structure.', criteria: [] },
  ];
  return (
    <div className="page-stack" style={{ padding: 18, maxWidth: 1440, margin: '0 auto' }}>
      <header className="page-heading">
        <div>
          <div className="eyebrow">DEVELOPMENT PREVIEW</div>
          <h1>Next-tier workspaces</h1>
          <p>Visual harness for the appeal studio, command center, diagnostic plan and moderation queue.</p>
        </div>
      </header>
      <Tabs
        ariaLabel="Preview view"
        value={view}
        onChange={setView}
        items={[
          { id: 'studio', label: 'Question studio' },
          { id: 'versions', label: 'Version history' },
          { id: 'diagram', label: 'Diagram studio' },
          { id: 'stimulus', label: 'Stimulus studio' },
          { id: 'budget', label: 'Mark budget' },
          { id: 'appeals', label: 'Appeal studio' },
          { id: 'plan', label: 'Diagnostic plan' },
          { id: 'command', label: 'Command center' },
          { id: 'moderation', label: 'Moderation queue' },
          { id: 'mastery', label: 'Student mastery' },
          { id: 'telemetry', label: 'Cohort telemetry' },
          { id: 'live', label: 'Live session' },
          { id: 'grading', label: 'FR grading' },
          { id: 'proctor', label: 'Proctoring & DIF' },
          { id: 'recovery', label: 'BKT & Print/OMR' },
          { id: 'psychometrics', label: 'Adaptive & mastery lab' },
          { id: 'stimulus-doc', label: 'Stimulus document' },
          { id: 'theme', label: 'Eye-comfort theme' },
          { id: 'grading-audit', label: 'Grading audit' },
          { id: 'real-world', label: 'Real-world data' },
          { id: 'exam', label: 'Adaptive exam' },
          { id: 'boards', label: 'Boards & interop' },
          { id: 'class-privacy', label: 'Class privacy' },
          { id: 'grading-export', label: 'Grading & export' },
          { id: 'workspace', label: 'Dual portal' },
          { id: 'curriculum', label: 'Curriculum terms' },
          { id: 'it-console', label: 'IT technicalities' },
          { id: 'root-cause', label: 'Root cause' },
          { id: 'pairwise', label: 'Pairwise moderation' },
          { id: 'xray', label: 'Rubric X-Ray' },
          { id: 'flight-lab', label: 'Flight recorder' },
        ]}
      />
      {view === 'studio' && (
        <div className="section-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">BUILDER QUESTION CARD</div>
              <h2>Prompt · Stimulus · Diagram</h2>
              <p>Development harness for the three-layer studio and its Merkle-DAG history.</p>
            </div>
          </div>
          <QuestionStudioPanel
            question={studioQuestion}
            index={0}
            subject="Physics"
            curriculum="IB DP"
            state={studioState}
            onStateChange={setStudioState}
            onQuestionPatch={() => {}}
            onGenerate={async () => {
              throw new Error('AI generation needs the live server and an API key.');
            }}
            onVersionFlush={() => {}}
          />
          <VersionHistoryDrawer
            assessmentId={assessment.id}
            content={JSON.stringify(studioState)}
            authorName="Ms. Rao"
            autoRecord={false}
            historyOverride={previewHistory}
            onRestore={() => {}}
          />
        </div>
      )}
      {view === 'budget' && (
        <div className="section-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">MARK-ALLOCATION PROPORTIONALITY</div>
              <h2>Pre-render calibration linter</h2>
              <p>Contradictory marks and word targets are flagged before a test renders; nothing changes without a click.</p>
            </div>
          </div>
          <MarkBudgetPanel questions={budgetQuestions} onApply={() => {}} />
          <QuestionBankTrainingPanel
            assessmentId={assessment.id}
            subject="Physics"
            curriculum="IB DP"
            questions={budgetQuestions}
            settings={trainingSettings}
            onChange={setTrainingSettings}
            onApplyDraft={() => {}}
          />
        </div>
      )}
      {view === 'versions' && (
        <div className="section-card">
          <VersionHistoryDrawer
            assessmentId={assessment.id}
            content={'{"q":6,"marks":42}'}
            authorName="Ms. Rao"
            autoRecord={false}
            historyOverride={previewHistory}
            initialOpen
            onRestore={() => {}}
          />
        </div>
      )}
      {view === 'diagram' && (
        <div className="section-card">
          <DiagramStudio onInsert={() => {}} />
        </div>
      )}
      {view === 'stimulus' && (
        <div className="section-card">
          <StimulusStudio subject="Biology" curriculum="IB DP" />
        </div>
      )}
      {view === 'stimulus-doc' && (
        <div className="page-stack">
          <StimulusDocumentView document={STIMULUS_DOCUMENT_SAMPLE.document} />
          {STIMULUS_DOCUMENT_SAMPLE.warnings.length ? (
            <p className="muted small-note">Parser notes: {STIMULUS_DOCUMENT_SAMPLE.warnings.join(' · ')}</p>
          ) : null}
          <div className="section-card">
            <div className="section-heading">
              <div>
                <div className="eyebrow">AI OUTPUT CONTRACT</div>
                <h2>What the model is told to emit</h2>
                <p>
                  One typed JSON document: structured tables, inline SVG diagram specs, LaTeX math and
                  mark-calibrated questions. No loose prose, no invented image URLs.
                </p>
              </div>
            </div>
            <pre className="stimulus-document-prompt-preview">{STIMULUS_PROMPT.system}</pre>
          </div>
        </div>
      )}
      {view === 'appeals' && (
        <AppealStudio workspace={workspace} attempt={{ id: 'att_2' }} assessment={assessment} questions={questions} studentId="stu_2" studentName="Bilal Osman" />
      )}
      {view === 'plan' && <DiagnosticStudyPlanCard questions={questions} subject="Biology" studentId="stu_2" submittedAtMs={NOW - 26 * 3_600_000} />}
      {view === 'command' && (
        <LiveExamCommandCenter workspace={workspace} assessments={[assessment]} initialAssessmentId={assessment.id} actorName="Ms. Rao" />
      )}
      {view === 'moderation' && (
        <AppealsModerationQueue workspace={workspace} assessments={[assessment]} initialAssessmentId={assessment.id} actorName="Ms. Rao" actorRole="teacher" />
      )}
      {view === 'real-world' && <RealWorldDataPanel />}
      {view === 'theme' && <EyeComfortThemePanel />}
      {view === 'grading-audit' && (
        <div className="page-stack">
          {GRADER_AUDIT_SAMPLES.map((sample) => (
            <div className="section-card" key={sample.title}>
              <div className="section-heading">
                <div>
                  <div className="eyebrow">CONSISTENT GRADING REVIEW</div>
                  <h2>{sample.title}</h2>
                  <p>{sample.note}</p>
                </div>
                <span className={`pt-badge ${sample.result.awarded === sample.result.maxMarks ? 'success' : 'warning'}`}>
                  {sample.result.awarded} / {sample.result.maxMarks}
                </span>
              </div>
              <MarkschemeAuditTable rows={sample.result.rows} caption={`${sample.title} · point-by-point audit`} />
              <p className="muted small-note">
                Flags: {sample.result.flags.length ? sample.result.flags.join(', ') : 'none'} · final answer read as
                “{sample.result.finalAnswer}” · variance across repeated runs: 0
              </p>
            </div>
          ))}
          <div className="section-card">
            <div className="section-heading">
              <div>
                <div className="eyebrow">LIVE RESULT SURFACE</div>
                <h2>Progressive-disclosure audit with an honest certainty flag</h2>
                <p>
                  The same disclosure renders in the Teacher Grader and the Student Result screen. Ambiguous evidence
                  is flagged for a human instead of pretending the AI is certain.
                </p>
              </div>
            </div>
            <GradingAuditDisclosure
              role="teacher"
              defaultOpen
              criteria={[
                { id: 'crit-a', name: 'Criterion A · Knowing and understanding', max_marks: 4 },
                { id: 'crit-b', name: 'Criterion B · Investigating patterns', max_marks: 4 },
                { id: 'crit-c', name: 'Criterion C · Communicating', max_marks: 2 },
                { id: 'crit-d', name: 'Criterion D · Applying mathematics', max_marks: 2 },
              ]}
              awardedByCriterion={{ 'crit-a': 4, 'crit-b': 2, 'crit-c': 1, 'crit-d': 0 }}
              feedback="Diagram interpretation was partial and the rounding is borderline."
              studentAnswer="The gradient is 3 because the line rises 3 for every 1 across; the diagram shows the intercept at 2."
              hasAiSuggestion
            />
          </div>
        </div>
      )}
      {view === 'mastery' && <StudentMasteryPortal studentName="Avery Chen" />}
      {view === 'psychometrics' && <PsychometricsLab />}
      {view === 'telemetry' && <TeacherCohortTelemetry databaseMode="degraded" outboxDepth={3} />}
      {view === 'live' && (
        <div className="section-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">TEACHER LIVE SESSION</div>
              <h2>Attempts, dual-sync and FR confidence</h2>
              <p>pt-ui drawer fed by FirebaseBridge.health(), the PGlite descriptor and the free-response grader.</p>
            </div>
          </div>
          <button type="button" className="text-button" onClick={() => setLiveOpen(true)}>
            Open live-session drawer
          </button>
          <TeacherLiveSessionDrawer
            open={liveOpen}
            onClose={() => setLiveOpen(false)}
            assessmentTitle={assessment.title}
            attempts={liveAttempts}
            alerts={liveAlerts}
            sync={liveSync}
            session={{ displayName: 'Ms. Rao', role: 'teacher', tier: 'offline_session', degraded: true }}
            qti={qtiPayload}
            lti={ltiPayload}
            onExport={(result: LiveExportPayload) => {
              downloadTextFile(
                result.kind === 'qti' ? `${assessment.id}-qti21.json` : `${assessment.id}-ags-score.json`,
                JSON.stringify(result.payload, null, 2),
              );
            }}
            onRefreshSync={buildPreviewSync}
            onGrantTime={() => undefined}
            onReviewAlert={() => setView('grading')}
            actorName="Ms. Rao"
          />
        </div>
      )}
      {view === 'grading' && (
        <div className="section-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">PQ + 64-BIT SIMHASH AUTO-GRADER</div>
              <h2>Free-response review</h2>
              <p>
                Rubric centroids are PQ-encoded, confidence is a Wilson interval, and near-duplicate responses raise
                collusion flags. The teacher keeps the final mark.
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Badge tone="accent">IB MYP A–D</Badge>
              <Badge tone={grade.needsTeacherReview ? 'warning' : 'success'}>
                {grade.needsTeacherReview ? 'Teacher review' : 'Cleared'}
              </Badge>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8 }}>
            <StatTile label="Awarded" value={`${grade.totalAwarded}/${grade.totalMax}`} tone="accent" />
            <StatTile label="Percentage" value={`${grade.percentage}%`} />
            <StatTile label="SimHash" value={<span style={{ fontSize: 11, fontFamily: 'monospace' }}>{grade.simhash}</span>} />
            <StatTile label="Integrity flags" value={grade.integrity.length} tone={grade.integrity.length ? 'danger' : 'success'} />
          </div>
          {grade.integrity.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
              {grade.integrity.map((match) => (
                <Badge key={match.referenceId} tone="danger">
                  {match.kind} · {Math.round(match.similarity * 100)}% · {match.severity}
                </Badge>
              ))}
            </div>
          )}
          <div style={{ display: 'grid', gap: 12, marginTop: 14 }}>
            {grade.criteria.map((criterion) => (
              <div key={criterion.criterionId} className="section-card" style={{ margin: 0, padding: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 13 }}>{criterion.criterionName}</strong>
                  <Badge tone={criterion.needsReview ? 'warning' : 'success'}>
                    {criterion.awarded}/{criterion.maxMarks} · {criterion.bandLabel}
                  </Badge>
                </div>
                <Progress
                  value={Math.round(criterion.similarity * 100)}
                  tone={criterion.confidence >= 0.6 ? 'success' : 'warning'}
                  label={`${criterion.criterionName} similarity`}
                />
                <small className="muted">
                  Similarity {Math.round(criterion.similarity * 100)}% · 95% CI{' '}
                  {Math.round(criterion.confidenceLow * 100)}–{Math.round(criterion.confidenceHigh * 100)}% · confidence{' '}
                  {Math.round(criterion.confidence * 100)}%
                </small>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                  {criterion.topBands.map((band) => (
                    <Badge key={`${band.label}-${band.marks}`} tone="outline">
                      {band.label} · {Math.round(band.similarity * 100)}%
                    </Badge>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() =>
                      setGrade((current) =>
                        applyTeacherOverride(current, {
                          criterionId: criterion.criterionId,
                          marks: Math.min(criterion.maxMarks, criterion.awarded + 1),
                          teacherId: 'Ms. Rao',
                          note: 'Preview override after reviewing the evidence.',
                          atMs: NOW,
                        }),
                      )
                    }
                  >
                    +1 mark override
                  </button>
                  {criterion.override && <Badge tone="accent">overridden by {criterion.override.teacherId}</Badge>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {view === 'exam' && <AdaptiveExamRunner />}
      {view === 'proctor' && <LiveProctoringConsole />}
      {view === 'recovery' && <LearningRecoveryConsole />}
      {view === 'boards' && <BoardInteropPanel />}
      {view === 'class-privacy' && <ClassInvitePrivacyPanel />}
      {view === 'grading-export' && (
        <div className="section-card" style={{ display: 'grid', gap: 18 }}>
          <div className="section-heading">
            <div>
              <div className="eyebrow">MARKING DESK</div>
              <h2>Grade a batch and lock an export</h2>
              <p>
                The real marking matrix with two submitted scripts, followed by the password-locked export.
                This harness runs the same components the teacher workspace uses.
              </p>
            </div>
          </div>
          <GradingMatrix
            workspace={workspace}
            assessment={{ id: 'preview_grading', title: 'Biology Paper 2', subject_name: 'Biology', ib_programme: 'MYP', results_published: false }}
            questions={[
              { id: 'pg1', label: '1', prompt: 'Explain how osmosis moves water across a membrane.', marks: 4, question_type: 'long', position: 1, answer_key: 'Water moves from high to low water potential (1), through a partially permeable membrane (1), until equilibrium (1), with one piece of evidence (1).', criteria: [] },
              { id: 'pg2', label: '2', prompt: 'Calculate the solute potential of the cell.', marks: 3, question_type: 'short', position: 2, answer_key: 'psi = -iCRT (1), correct substitution (1), units (1).', criteria: [] },
            ]}
            criteria={[]}
            attempts={[
              { id: 'patt1', status: 'submitted', student_id: 'ps1', student: { display_name: 'Amara O.' }, student_name: 'Amara O.', started_at: '2026-12-20T09:00:00Z', submitted_at: '2026-12-20T09:40:00Z', question_ids: ['pg1', 'pg2'] },
              { id: 'patt2', status: 'submitted', student_id: 'ps2', student: { display_name: 'Bilal K.' }, student_name: 'Bilal K.', started_at: '2026-12-20T09:05:00Z', submitted_at: '2026-12-20T09:44:00Z', question_ids: ['pg1', 'pg2'] },
            ]}
            responses={[
              { id: 'pr1', attempt_id: 'patt1', question_id: 'pg1', answer: 'Water moves down the water potential gradient through a partially permeable membrane until equilibrium is reached.', marks_awarded: null, criterion_marks: {}, feedback: '' },
              { id: 'pr2', attempt_id: 'patt1', question_id: 'pg2', answer: 'psi = -iCRT = -(2)(0.5)(8.31)(298) = -2476 kPa.', marks_awarded: null, criterion_marks: {}, feedback: '' },
              { id: 'pr3', attempt_id: 'patt2', question_id: 'pg1', answer: 'Osmosis is the movement of water from high to low concentration across a membrane.', marks_awarded: null, criterion_marks: {}, feedback: '' },
              { id: 'pr4', attempt_id: 'patt2', question_id: 'pg2', answer: 'Using psi = -iCRT gives a negative value in kPa.', marks_awarded: null, criterion_marks: {}, feedback: '' },
            ]}
            peerReviews={[
              { id: 'prv1', attempt_id: 'patt1', question_id: 'pg1', reviewer_uid: 'ps2', reviewer_alias: '2451', marks_awarded: 3, max_marks: 4 },
              { id: 'prv2', attempt_id: 'patt1', question_id: 'pg1', reviewer_uid: 'ps3', reviewer_alias: '7310', marks_awarded: 1, max_marks: 4 },
              { id: 'prv3', attempt_id: 'patt1', question_id: 'pg2', reviewer_uid: 'ps2', reviewer_alias: '2451', marks_awarded: 3, max_marks: 3 },
              { id: 'prv4', attempt_id: 'patt1', question_id: 'pg2', reviewer_uid: 'ps3', reviewer_alias: '7310', marks_awarded: 1, max_marks: 3 },
              { id: 'prv5', attempt_id: 'patt2', question_id: 'pg1', reviewer_uid: 'ps1', reviewer_alias: '1882', marks_awarded: 2, max_marks: 4 },
              { id: 'prv6', attempt_id: 'patt2', question_id: 'pg2', reviewer_uid: 'ps1', reviewer_alias: '1882', marks_awarded: 2, max_marks: 3 },
            ]}
            onSaveAttemptGrades={async () => ({ ok: true })}
            onReload={async () => {}}
            onNotice={() => {}}
          />
          <div style={{ padding: 12, border: '1px dashed var(--line)', borderRadius: 12 }}>
            <LockedExportDialog
              testId="preview-locked-export"
              title="Biology Paper 2"
              subject="Biology"
              board="IB MYP"
              grade="MYP 4"
              durationMinutes={25}
              instructions="Answer every question."
              questions={[
                { id: 'pg1', label: '1', prompt: 'Explain how osmosis moves water across a membrane.', marks: 4, answerKey: 'Water potential gradient; partially permeable membrane; equilibrium.', rubric: 'A1 names the gradient, R1 explains the membrane.' },
                { id: 'pg2', label: '2', prompt: 'Calculate the solute potential of the cell.', marks: 3, answerKey: 'psi = -iCRT with units.', rubric: 'M1 formula, A1 answer, A1 units.' },
              ]}
              markscheme="Award one mark per correct step."
              teacherNotes="Check the units question again."
            />
          </div>
        </div>
      )}
      {view === 'workspace' && (
        <WorkspaceShell
          user={PREVIEW_WORKSPACE_USER}
          activePortal={activePortal}
          onChangePortal={setActivePortal}
          notifications={previewNotifications}
          onMarkAllNotificationsRead={() =>
            setPreviewNotifications((current) => current.map((item) => ({ ...item, isRead: true })))
          }
          onNavigateNotification={(item) => setActivePortal(item.portalTarget)}
          sandbox
        >
          <div className="section-card">
            <div className="section-heading">
              <div>
                <div className="eyebrow">{activePortal.toUpperCase()} PORTAL</div>
                <h2>Universal dual-portal access</h2>
                <p>
                  Every signed-in user can switch between Student and Teacher. Admin and IT remain reserved by
                  capability, with sandbox overrides for repeatable demos.
                </p>
              </div>
              <Badge tone="accent">{activePortal}</Badge>
            </div>
            {activePortal === 'student' && (
              <p>Join classes, sit exams, build a term portfolio and launch adaptive practice.</p>
            )}
            {activePortal === 'teacher' && (
              <p>Create subjects and terms, author unit plans, grade criterion entries and moderate scripts.</p>
            )}
            {activePortal === 'admin' && (
              <p>Institution governance: user role grants and school-wide term calendar locks.</p>
            )}
            {activePortal === 'it' && (
              <p>Database health, calibration jobs, SIS/webhook logs and Chrome extension token management.</p>
            )}
          </div>
        </WorkspaceShell>
      )}
      {view === 'curriculum' && <CurriculumTermPlanner />}
      {view === 'it-console' && (
        <ItDiagnosticsPanel
          health={PREVIEW_HEALTH}
          tokens={itTokens}
          onRefreshHealth={() => {}}
          onMintExtensionToken={mintPreviewToken}
          onRevokeExtensionToken={revokePreviewToken}
          onExportDiagnosticsJson={() => {
            const bundle = JSON.stringify({ health: PREVIEW_HEALTH, tokens: itTokens }, null, 2);
            if (typeof navigator !== 'undefined' && navigator.clipboard) {
              void navigator.clipboard.writeText(bundle);
            }
          }}
          protectedLinks={
            <ProtectedLinkPanel
              title="Protected workspace links"
              links={protectedLinks}
              onMint={mintPreviewProtectedLink}
              onRevoke={revokePreviewProtectedLink}
              onResetSeat={resetPreviewProtectedSeat}
            />
          }
        />
      )}
      {view === 'root-cause' && <RootCauseRemediation />}
      {view === 'pairwise' && (
        <PairwiseModerationStudio
          integrity={{
            attemptId: 'preview-attempt',
            status: 'VERIFIED',
            eventCount: 42,
            pasteBurstCount: 2,
            blurCount: 1,
            headHash: 'a'.repeat(64),
            verifiedAtIso: new Date(NOW).toISOString(),
          }}
        />
      )}
      {view === 'xray' && <RubricXRayMargin />}
      {view === 'flight-lab' && <FlightRecorderLab />}
    </div>
  );
}
