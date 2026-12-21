/**
 * Development-only visual harness for the next-tier workspaces. Reachable at
 * /?preview=next-tier while running `npm run dev`; never rendered in a
 * production build (guarded by import.meta.env.DEV in App).
 */

import React, { useMemo, useState } from 'react';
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
import { StimulusStudio } from './StimulusStudio';
import { DiagramStudio } from './DiagramStudio';
import { QuestionStudioPanel } from './QuestionStudioPanel';
import { VersionHistoryDrawer } from './VersionHistoryDrawer';
import { StudentMasteryPortal } from './StudentMasteryPortal';
import { TeacherCohortTelemetry } from './TeacherCohortTelemetry';
import { AdaptiveExamRunner } from './exam/AdaptiveExamRunner';
import { BoardInteropPanel } from './BoardInteropPanel';
import type { TestVersionHistory } from '../lib/versions/testVersionHistory';
import { createQuestionStudioState, type QuestionStudioState } from '../lib/builder/studioState';
import { Tabs } from './ui/pt-ui';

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

export function NextTierPreview() {
  const workspace = useMemo(buildStubWorkspace, []);
  const [view, setView] = useState<
    'appeals' | 'plan' | 'command' | 'moderation' | 'budget' | 'stimulus' | 'diagram' | 'versions' | 'studio' | 'mastery' | 'telemetry' | 'exam' | 'boards'
  >('studio');
  const [studioState, setStudioState] = useState<QuestionStudioState>(() => createQuestionStudioState(studioQuestion, 0));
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
          { id: 'exam', label: 'Adaptive exam' },
          { id: 'boards', label: 'Boards & interop' },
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
      {view === 'mastery' && <StudentMasteryPortal studentName="Avery Chen" />}
      {view === 'telemetry' && <TeacherCohortTelemetry databaseMode="degraded" outboxDepth={3} />}
      {view === 'exam' && <AdaptiveExamRunner />}
      {view === 'boards' && <BoardInteropPanel />}
    </div>
  );
}
