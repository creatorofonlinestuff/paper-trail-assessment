import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  BookMarked,
  BookOpen,
  Brain,
  Calculator,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Coins,
  Copy,
  Download,
  ExternalLink,
  FilePlus2,
  FileText,
  Flag,
  FolderOpen,
  Heading2,
  HelpCircle,
  Hourglass,
  Keyboard,
  Languages,
  LayoutDashboard,
  Lightbulb,
  LineChart,
  Link2,
  Lock,
  Maximize,
  MessageSquare,
  Mic,
  Minimize,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Send,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  UserCheck,
  Users,
  Video,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
  Zap,
  ZoomIn,
} from 'lucide-react';
import { ExamMessageRecord, WorkspaceClient, getCloudHeaders } from '../lib/cloudClient';
import { invokeLearningAI, translateStudyText } from '../lib/geminiClient';
import { PROOF_JUSTIFICATIONS } from '../lib/mathFormat';
import {
  CONFIDENCE_BET_TIERS,
  CURRICULUM_BOARDS,
  CurriculumBoard,
  IB_PROGRAMMES,
  QuestionTelemetry,
  ReferenceFileItem,
  TIMED_ALERT_THRESHOLDS,
  USER_PALETTES,
  answerMatchesKey,
  answerText,
  buildNavigatorSections,
  buildRecentProgressPoints,
  canReviewAttempt,
  computeAdaptiveMasteryRoadmap,
  computeAttemptLifecycleState,
  computeConfidenceBettingOutcome,
  computeExamConnectivityState,
  computeHierarchicalQuestionLabels,
  computeProctorLockState,
  computeSectionQuestionSubtabs,
  extractPaperSections,
  formatCountdownHms,
  isGradableQuestion,
  isAnswerableQuestion,
  normalizeConfidenceWager,
  normalizeQuestionTelemetry,
  parseYouTubeEmbed,
  redactPreviewForScheduledTest,
  safeLockdownUrl,
  summarizeConfidenceBetting,
  summarizeHesitationHeatmap,
} from '../lib/paperUtils';
import {
  blockedLockdownShortcut,
  computeLockdownStatus,
  resolveLockdownPolicy,
} from '../lib/lockdownMode';
import { resolveReturnedRevision, type ReturnedRevisionInfo } from '../lib/attemptReturn';
import { useExamIntegrity } from '../hooks/useExamIntegrity';
import { useExamKeyRemap } from '../hooks/useExamKeyRemap';
import { KeyRemapperModal } from './KeyRemapperModal';
import { sanitizeBindings, type KeyRemapBinding } from '../lib/keyRemapEngine';
import { defaultExamDraftStore, type ExamDraft } from '../lib/storage/examDraftStore';
import { LockdownBar, LockdownOverlay } from './LockdownBar';
import { TimerChip } from './TimerChip';
import { AnimatedCheckBadge } from './AnimatedCheckBadge';
import { AppealStudio } from './AppealStudio';
import { DiagnosticStudyPlanCard } from './DiagnosticStudyPlanCard';
import {
  buildStudentCalmPaceHint,
  computeServerClockOffsetMs,
  detectTimerMilestone,
  isUntimedLimit,
  milestoneAnnouncementText,
  type TimerChipState,
} from '../lib/examTimingEngine';
import {
  TaskAiLevel,
  getTaskAiLevelMeta,
  loadAssessmentGuardrailMeta,
} from '../lib/rubricTemplates';
import {
  buildCriterionBreakdownBands,
  loadMistakeBank,
  removeMistakeBankEntry,
  saveMistakeBank,
  upsertMistakeBankEntry,
  type MistakeBankEntry,
} from '../lib/learningLoopEngine';
import {
  DynamicCriterionTarget,
  DynamicQuestionType,
  DynamicSectionDraft,
  MAX_CRITERION_TARGETS,
  MAX_DYNAMIC_SECTIONS,
  MAX_QUESTIONS_PER_SECTION,
  MAX_TOTAL_DYNAMIC_QUESTIONS,
  computeCriteriaTargetTotal,
  computeDynamicStructureTotals,
  createDefaultCriterionTargets,
  createInitialDynamicSections,
  resizeCriterionTargets,
  resizeSectionDrafts,
  resizeSectionQuestions,
  syncQuestionTotalAcrossSections,
  updateCriterionTarget,
  updateDynamicQuestionSlot,
} from '../lib/subjectHierarchy';
import { buildSebLaunchUrl, isRunningInSeb } from '../lib/sebUtils';
import { createLatestRequestGuard } from '../lib/latestRequestGuard';
import { SceneStimulus } from './SceneStimulus';
import { isStudentSurfaceActive } from '../lib/studentTabs';
import {
  SavedStudyPlan,
  buildAssessmentPlanKey,
  getSavedPlansForAssessment,
  removeSavedStudyPlan,
  saveStudyPlanVersion,
  toggleStudyPlanPin,
  toggleStudyPlanTopicCheck,
} from '../lib/studyPlans';
import { PapertrailLogo } from './PapertrailBrand';
import { SubjectTrendsWidget } from './SubjectTrendsWidget';
import { SebDiagnosticTable, SebDiagnosticPayload } from './SebDiagnosticTable';
import { FocusCheckInWidget } from './FocusCheckInWidget';
import { MyTrailPanel } from './MyTrailPanel';
import { CoachDigestCard } from './CoachDigestCard';
import { StudyVaultNudgeCard } from './StudyVaultNudgeCard';
import {
  type StudentSelfPrediction,
  buildReturnFlowModel,
  comparePredictionWithRatio,
  loadAssessmentPhilosophy,
} from '../lib/growthCompanion';
import { useSebViewport } from '../hooks/useSebViewport';
import {
  DISPLAY_DEFAULTS,
  activeAttemptKey,
  activeTabKey,
  attemptDraftKey,
  displayPreferencesKey,
  messageOf,
  normalizePalette,
  readLocalJson,
  removeLocalValue,
  saveDisplayPreferences,
  writeLocalJson,
} from '../lib/storageUtils';
import { extractFlashcardsFromAssessment } from '../lib/flashcardEngine';
import { saveTrainingRecord } from '../lib/trainingBankEngine';
import { useExamTimer } from '../hooks/useExamTimer';
import { clearExamStorage } from '../utils/resetSession';
import { ErrorBoundary } from './ErrorBoundary';
import { useExamFlightRecorder } from './exam/useExamFlightRecorder';
import { useVisualViewportInset } from '../lib/mobile/useVisualViewportInset';
import {
  Button,
  ConfirmDialog,
  Empty,
  MathGuideModal,
  MicTranscribeButton,
  Notice,
  Shell,
  SpeechButton,
  StatusLabel,
  Toggle,
} from './UI';
import { AnalyticsPanel } from './AnalyticsPanel';
import { DebateStudio } from './DebateStudio';
import { Builder } from './Builder';
import { FunctionPlotter } from './FunctionPlotter';
import { GeoGebraPanel } from './GeoGebraPanel';
import { GradingMatrix } from './GradingMatrix';
import { appendFormattedTable } from '../lib/richTableBlocks';
import { MathText, MathToolbar } from './MathText';
import {
  choiceAnswerValue,
  isChoiceSelected,
  missingOptionsMessage,
  normalizeOptionList,
  normalizeQuestionType,
  resolveQuestionOptions,
} from '../lib/questionOptions';
import { StimulusDocumentView } from './StimulusDocumentView';
import { GradingAuditDisclosure } from './GradingAuditDisclosure';
import { normalizeStimulusDocument } from '../lib/stimuli/stimulusDocument';
import { RichContentEditor } from './RichContentEditor';
import { ResourceLibrary } from './ResourceLibrary';
import { JoinClassCard } from './JoinClassCard';
import { PeerReviewAssignedDrawer } from './PeerReviewAssignedDrawer';
import { ScientificCalculator } from './ScientificCalculator';
import { SectionQuestionNavigator } from './SectionQuestionNavigator';
import { ExamHighlighter } from './ExamHighlighter';
import { StudyLibrary } from './StudyLab';
import { AccountSettings } from './AccountSettings';
import { AdaptivePracticeLauncher } from './AdaptivePracticeLauncher';

export function StudentPortal({
  profile,
  workspace,
  demoMode,
  onSignOut,
  teacherMode = false,
  sebKioskMode = false,
  autoStartSeb = false,
  onRequestSebQuit,
  initialAssessment = null,
  onReturnTeacher,
  onOpenChatbot,
  onRequestTutorHint,
  palette,
  onChangePalette,
  onQuotaExceeded,
}: {
  profile: {
    id: string;
    display_name: string;
    email?: string | null;
    username?: string | null;
    student_code?: string | null;
    palette?: string;
  };
  workspace: WorkspaceClient;
  demoMode: boolean;
  onSignOut: () => void;
  teacherMode?: boolean;
  sebKioskMode?: boolean;
  autoStartSeb?: boolean;
  onRequestSebQuit?: () => void;
  initialAssessment?: any;
  onReturnTeacher?: () => void;
  onOpenChatbot?: () => void;
  onRequestTutorHint?: (payload: {
    prompt: string;
    contextOverride: string;
    studentContext?: Record<string, unknown>;
  }) => void;
  palette?: string;
  onChangePalette?: (paletteId: string) => void;
  onQuotaExceeded?: () => void;
}) {
  const inSeb = Boolean(sebKioskMode) || isRunningInSeb();
  const sebViewport = useSebViewport();
  const allowedTabs = inSeb
    ? ['home']
    : ['home', 'enter', 'attempts', 'peer', 'resources', 'study', 'debate', 'analytics', 'account', ...(teacherMode ? [] : ['practice'])];
  const [tab, setTab] = useState(() => {
    const saved = readLocalJson(activeTabKey(profile.id));
    return allowedTabs.includes(saved) ? saved : 'home';
  });
  const [visitedTabs, setVisitedTabs] = useState<Set<string>>(() => {
    const saved = readLocalJson(activeTabKey(profile.id));
    return new Set([allowedTabs.includes(saved) ? saved : 'home']);
  });
  const [activeAttempt, setActiveAttempt] = useState<any>(null);
  const [attemptSubmitted, setAttemptSubmitted] = useState(false);
  const [returnedRevision, setReturnedRevision] = useState<ReturnedRevisionInfo | null>(null);
  const [examOpen, setExamOpen] = useState(false);
  const [resultsAttempt, setResultsAttempt] = useState<any>(null);
  const [restoring, setRestoring] = useState(true);
  const [attemptsVersion, setAttemptsVersion] = useState(0);
  const [studyPresetResourceIds, setStudyPresetResourceIds] = useState<string[]>([]);
  const [adaptiveDrillSeed, setAdaptiveDrillSeed] = useState<{
    subject: string;
    topic: string;
    board: CurriculumBoard;
    rigor: 'crusher' | 'toughest' | 'rigorous' | 'balanced';
    weakSpots: any[];
  } | null>(null);

  useEffect(() => {
    let alive = true;
    console.log('[StudentPortal] Mounting student portal for profile:', profile?.id);
    const restoreAttempt = async () => {
      try {
        const targetAssessmentKey = initialAssessment?.id || initialAssessment?.code || '';
        const scopedKey = targetAssessmentKey ? activeAttemptKey(profile.id, targetAssessmentKey) : '';
        const storedAttempt =
          (scopedKey ? readLocalJson(scopedKey) : null) ||
          (!targetAssessmentKey ? readLocalJson(activeAttemptKey(profile.id)) : null);
        const storedAttemptId = typeof storedAttempt === 'string' ? storedAttempt : storedAttempt?.id;
        if (!storedAttemptId) {
          if (alive) setRestoring(false);
          return;
        }
        // Prevent a paused/running test from hijacking an explicitly launched different SEB/test paper
        if (
          targetAssessmentKey &&
          storedAttempt?.assessment_id &&
          storedAttempt.assessment_id !== initialAssessment?.id &&
          storedAttempt.assessment_code !== initialAssessment?.code
        ) {
          if (alive) setRestoring(false);
          return;
        }
        console.log('[StudentPortal] Checking cached attempt:', storedAttemptId);
        const data = await workspace.getAttemptStatus(storedAttemptId);
        if (!alive) return;
        const lifecycle = computeAttemptLifecycleState(data);
        if (data?.status === 'in_progress' && (lifecycle === 'in_progress' || lifecycle === 'paused')) {
          setActiveAttempt(data);
          setExamOpen(true);
          setTab('attempts');
          setVisitedTabs((current) => new Set([...current, 'attempts']));
        } else if (data?.status === 'in_progress' && lifecycle === 'time_up' && !data.is_paused) {
          console.info('[StudentPortal] Cached attempt deadline has passed; auto-submitting and clearing stale cache:', storedAttemptId);
          await workspace
            .submitAttempt(storedAttemptId, false, Boolean(storedAttempt?.ownerPreview))
            .catch(() => {});
          removeLocalValue(attemptDraftKey(storedAttemptId));
          defaultExamDraftStore().clear(storedAttemptId);
          removeLocalValue(activeAttemptKey(profile.id, data?.assessment_id || targetAssessmentKey));
          if (!targetAssessmentKey) removeLocalValue(activeAttemptKey(profile.id));
          setAttemptsVersion((v) => v + 1);
        } else {
          console.info('[StudentPortal] Clearing completed/stale cached attempt:', storedAttemptId, data?.status);
          removeLocalValue(attemptDraftKey(storedAttemptId));
          defaultExamDraftStore().clear(storedAttemptId);
          removeLocalValue(activeAttemptKey(profile.id, data?.assessment_id || targetAssessmentKey));
          if (!targetAssessmentKey) removeLocalValue(activeAttemptKey(profile.id));
        }
      } catch (err) {
        console.error('[StudentPortal] Error restoring attempt cache, clearing stale storage:', err);
        clearExamStorage(profile.id);
      } finally {
        if (alive) setRestoring(false);
      }
    };
    restoreAttempt();
    return () => {
      alive = false;
    };
  }, [profile.id, workspace, initialAssessment?.id, initialAssessment?.code]);

  useEffect(() => {
    writeLocalJson(activeTabKey(profile.id), tab);
  }, [profile.id, tab]);

  // While a submitted paper is on screen, keep watching for a teacher return so
  // the custom revision timer appears without a page reload.
  useEffect(() => {
    if (!attemptSubmitted || !activeAttempt?.id) {
      setReturnedRevision(null);
      return;
    }
    let alive = true;
    const check = async () => {
      try {
        const data = await workspace.getAttemptStatus(activeAttempt.id);
        if (!alive || !data) return;
        const info = resolveReturnedRevision({
          attemptStatus: data.status,
          endsAt: data.ends_at,
          report: (data as any).ai_report || null,
        });
        setReturnedRevision(info.active ? info : null);
        if (info.active) {
          setActiveAttempt((prev: any) =>
            prev ? { ...prev, status: data.status, ends_at: data.ends_at, is_paused: data.is_paused } : prev,
          );
        }
      } catch {}
    };
    check();
    const watcherId = setInterval(check, 5000);
    return () => {
      alive = false;
      clearInterval(watcherId);
    };
  }, [attemptSubmitted, activeAttempt?.id, workspace]);

  const openAttempt = (attempt: any) => {
    const resumableAttempt = { ...attempt, student_id: attempt.student_id || profile.id };
    const scopedId = resumableAttempt.assessment_id || resumableAttempt.assessment?.id || resumableAttempt.id;
    setActiveAttempt(resumableAttempt);
    setAttemptSubmitted(false);
    setExamOpen(true);
    setResultsAttempt(null);
    setTab('attempts');
    setVisitedTabs((current) => new Set([...current, 'attempts']));
    writeLocalJson(activeAttemptKey(profile.id, scopedId), resumableAttempt);
    writeLocalJson(activeAttemptKey(profile.id), resumableAttempt);
  };

  const selectStudentTab = (key: string) => {
    const scopedId = activeAttempt?.assessment_id || activeAttempt?.assessment?.id;
    if (activeAttempt && !attemptSubmitted) {
      if (scopedId) writeLocalJson(activeAttemptKey(profile.id, scopedId), activeAttempt);
      writeLocalJson(activeAttemptKey(profile.id), activeAttempt);
      window.dispatchEvent(new CustomEvent('papertrail:flush-attempt'));
    } else if (attemptSubmitted) {
      if (scopedId) removeLocalValue(activeAttemptKey(profile.id, scopedId));
      removeLocalValue(activeAttemptKey(profile.id));
      setActiveAttempt(null);
      setAttemptSubmitted(false);
    }
    setVisitedTabs((current) => new Set([...current, key]));
    setTab(key);
    setExamOpen(false);
    setResultsAttempt(null);
  };

  const closeAttempt = () => {
    const scopedId = activeAttempt?.assessment_id || activeAttempt?.assessment?.id;
    if (scopedId) removeLocalValue(activeAttemptKey(profile.id, scopedId));
    removeLocalValue(activeAttemptKey(profile.id));
    setActiveAttempt(null);
    setAttemptSubmitted(false);
    setExamOpen(false);
    setAttemptsVersion((v) => v + 1);
    setTab('attempts');
    setVisitedTabs((current) => new Set([...current, 'attempts']));
  };

  const startPracticeCodeNow = async (paperCode: string) => {
    const clean = String(paperCode || '').trim().toUpperCase();
    if (!clean) return;
    try {
      const started = await workspace.startAttempt(clean, false);
      openAttempt(started);
      setAttemptsVersion((v) => v + 1);
    } catch {
      setTab('home');
      setVisitedTabs((current) => new Set([...current, 'home']));
      window.dispatchEvent(new CustomEvent('papertrail:open-code', { detail: { code: clean } }));
    }
  };

  const allLinks: Array<[string, string, React.ComponentType<{ size?: number }>]> = [
    ['home', 'My space', LayoutDashboard],
    ['enter', 'Enter a code', FilePlus2],
    ['attempts', 'My attempts', ClipboardList],
    ['peer', 'Peer review', UserCheck],
    ['resources', 'Resource Library', FolderOpen],
    ['study', 'Study lab', Brain],
    ['debate', 'Debate Lab', Mic],
    ['analytics', 'Analytics', BarChart3],
    ['practice', 'Peer practice', Users],
    ['account', 'Account', Settings2],
  ];
  const studentLinks = teacherMode
    ? allLinks.filter((link) => link[0] !== 'practice')
    : allLinks;

  // Dedicated TESTS-ONLY interface inside Safe Exam Browser (zero sidebar, zero past attempts)
  if (inSeb) {
    return (
      <div className="seb-exam-only-shell">
        {restoring ? (
          <div className="seb-only-center">
            <div className="loading-inline">
              <span className="spinner" /> Verifying locked examination session…
            </div>
          </div>
        ) : activeAttempt && examOpen && !attemptSubmitted ? (
          <div className="seb-only-runner">
            <ErrorBoundary scope="exam-attempt">
              <ExamAttempt
                key={activeAttempt.id}
                workspace={workspace}
                attempt={activeAttempt}
                studentId={profile.id}
                studentName={profile.display_name}
                isActive={true}
                teacherMode={false}
                autoStartExam
                onSubmitted={() => {
                  setAttemptSubmitted(true);
                  setExamOpen(false);
                  setAttemptsVersion((v) => v + 1);
                }}
                onExit={() => {
                  setExamOpen(false);
                  setActiveAttempt(null);
                }}
                onChangePalette={onChangePalette}
              />
            </ErrorBoundary>
          </div>
        ) : attemptSubmitted ? (
          <div className="seb-only-center">
            {returnedRevision && (
              <section className="resume-banner return-revision-banner" style={{ marginBottom: 16 }}>
                <div>
                  <strong>{returnedRevision.headline}</strong>
                  <span>{returnedRevision.detail}</span>
                </div>
                <Button
                  onClick={() => {
                    setReturnedRevision(null);
                    setAttemptSubmitted(false);
                    setExamOpen(true);
                  }}
                >
                  Resume revision <ArrowRight size={15} />
                </Button>
              </section>
            )}
            <section className="seb-receipt-card" aria-label="Examination submission receipt">
              <div className="seb-receipt-icon">
                <CheckCircle2 size={28} />
              </div>
              <div className="eyebrow">SUBMISSION RECORDED</div>
              <h1>Paper submitted securely</h1>
              <p>
                Your responses have been locked and recorded. Past attempts and grades are disabled inside Safe Exam Browser to maintain exam integrity — view results later in your standard browser once published.
              </p>
              <div className="seb-receipt-meta tabular-nums">
                <span>Candidate: {profile.display_name}</span>
                <span>·</span>
                <span>Ref: {String(activeAttempt?.id || 'CONFIRMED').slice(0, 12).toUpperCase()}</span>
                <span>·</span>
                <span>{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
              </div>
              <div className="seb-receipt-actions">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    const scopedId = activeAttempt?.assessment_id || activeAttempt?.assessment?.id;
                    if (scopedId) removeLocalValue(activeAttemptKey(profile.id, scopedId));
                    removeLocalValue(activeAttemptKey(profile.id));
                    setActiveAttempt(null);
                    setAttemptSubmitted(false);
                    setExamOpen(false);
                  }}
                >
                  Enter another Test Code
                </Button>
                {onRequestSebQuit && (
                  <Button type="button" onClick={onRequestSebQuit}>
                    Exit Safe Exam Browser
                  </Button>
                )}
              </div>
            </section>
          </div>
        ) : (
          <div
            className="seb-terminal-grid-wrap"
            data-seb-tier={sebViewport.tier}
            style={
              {
                '--seb-pad-x': `${sebViewport.paddingX}px`,
                '--seb-pad-y': `${sebViewport.paddingY}px`,
                '--seb-min-w': `${sebViewport.containerMinWidth}px`,
                '--seb-max-w': `${sebViewport.containerMaxWidth}px`,
              } as React.CSSProperties
            }
          >
            <div className="seb-only-terminal pt-animate-in">
              <div className="seb-only-terminal-head">
                <PapertrailLogo size={22} />
                <span>Tests-only kiosk · Past attempts, study tools, and AI are disabled</span>
              </div>
              {activeAttempt && !attemptSubmitted && (
                <section className="resume-banner" style={{ marginBottom: 16 }}>
                  <div>
                    <strong>Active examination in progress</strong>
                    <span>Your answers are saved. Resume immediately to continue.</span>
                  </div>
                  <Button onClick={() => setExamOpen(true)}>
                    Resume examination <ArrowRight size={15} />
                  </Button>
                </section>
              )}
              <StudentHome
                workspace={workspace}
                profileId={profile.id}
                studentName={profile.display_name}
                studentEmail={profile.email || ''}
                studentCode={profile.student_code || ''}
                onStart={openAttempt}
                onResults={() => {}}
                teacherMode={false}
                inSebKiosk
                autoStartSeb={autoStartSeb && !activeAttempt}
                initialAssessment={initialAssessment}
                refreshTrigger={attemptsVersion}
              />
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <Shell
      profile={profile}
      role="student"
      active={tab}
      setActive={selectStudentTab}
      onSignOut={onSignOut}
      demoMode={demoMode}
      dualMode={teacherMode}
      onSwitchRole={onReturnTeacher}
      onOpenChatbot={onOpenChatbot}
      palette={palette}
      onChangePalette={onChangePalette}
      links={studentLinks}
    >
      {restoring ? (
        <div className="loading-inline">
          <span className="spinner" /> Restoring your workspace…
        </div>
      ) : (
        <>
          {activeAttempt && !examOpen && !attemptSubmitted && (
            <section className="resume-banner">
              <div>
                <strong>Your paper is still in progress</strong>
                <span>Your current question and answers are saved as you work.</span>
              </div>
              <Button onClick={() => setExamOpen(true)}>
                Return to paper <ArrowRight size={15} />
              </Button>
            </section>
          )}
          {activeAttempt && (
            <div className="exam-mount" hidden={!examOpen}>
              <ErrorBoundary scope="exam-attempt" onSwitchTeacher={teacherMode ? onReturnTeacher : undefined}>
                <ExamAttempt
                  key={activeAttempt.id}
                  workspace={workspace}
                  attempt={activeAttempt}
                  studentId={profile.id}
                  studentName={profile.display_name}
                  isActive={examOpen}
                  teacherMode={teacherMode}
                  onReturnTeacher={onReturnTeacher}
                  onSubmitted={() => {
                    setAttemptSubmitted(true);
                    setAttemptsVersion((v) => v + 1);
                  }}
                  onExit={closeAttempt}
                  onChangePalette={onChangePalette}
                  onRequestTutorHint={inSeb ? undefined : onRequestTutorHint}
                  onPracticeConcept={
                    !inSeb
                      ? (seed) => {
                          closeAttempt();
                          setAdaptiveDrillSeed(seed);
                          setVisitedTabs((current) => new Set([...current, 'practice']));
                          setTab('practice');
                        }
                      : undefined
                  }
                />
              </ErrorBoundary>
            </div>
          )}
          {!examOpen && resultsAttempt && (
            <ErrorBoundary scope="published-results">
              {!resultsAttempt.id ? (
                <div className="page-stack">
                  <Empty
                    title="Results unavailable"
                    text="This attempt could not be loaded. Return to My attempts and try again."
                  />
                  <Button variant="secondary" onClick={() => setResultsAttempt(null)}>
                    Back to My attempts
                  </Button>
                </div>
              ) : (
              <PublishedResults
              workspace={workspace}
              attempt={resultsAttempt}
              onBack={() => setResultsAttempt(null)}
              onRetry={openAttempt}
              onLaunchAdaptiveDrill={
                !teacherMode
                  ? (seed) => {
                      setAdaptiveDrillSeed(seed);
                      setResultsAttempt(null);
                      setVisitedTabs((current) => new Set([...current, 'practice']));
                      setTab('practice');
                    }
                  : undefined
              }
              />
              )}
            </ErrorBoundary>
          )}
          {!resultsAttempt && (
            <>
              {visitedTabs.has('home') && (
                <div
                  className="student-kept-page"
                  data-testid="student-home"
                  hidden={!isStudentSurfaceActive(tab, 'command-center')}
                >
                  <JoinClassCard
                    studentEmail={profile.email || ''}
                    onOpenAttempts={() => {
                      setVisitedTabs((current) => new Set([...current, 'attempts']));
                      setTab('attempts');
                    }}
                  />
                  <StudentHome
                    workspace={workspace}
                    profileId={profile.id}
                    studentName={profile.display_name}
                    studentEmail={profile.email || ''}
                    studentCode={profile.student_code || ''}
                    onStart={openAttempt}
                    onResults={setResultsAttempt}
                    onRequestTutorHint={onRequestTutorHint}
                    onOpenPractice={
                      !teacherMode
                        ? () => {
                            setVisitedTabs((current) => new Set([...current, 'practice']));
                            setTab('practice');
                          }
                        : undefined
                    }
                    onPracticeConcept={
                      !teacherMode
                        ? (seed) => {
                            setAdaptiveDrillSeed(seed);
                            setVisitedTabs((current) => new Set([...current, 'practice']));
                            setTab('practice');
                          }
                        : undefined
                    }
                    teacherMode={teacherMode}
                    initialAssessment={initialAssessment}
                    refreshTrigger={attemptsVersion}
                    onOpenResources={() => {
                      setVisitedTabs((current) => new Set([...current, 'resources']));
                      setTab('resources');
                    }}
                    onOpenAttempts={() => {
                      setVisitedTabs((current) => new Set([...current, 'attempts']));
                      setTab('attempts');
                    }}
                  />
                </div>
              )}
              {visitedTabs.has('attempts') && (
                <div
                  className="student-kept-page"
                  data-testid="my-attempts"
                  hidden={!isStudentSurfaceActive(tab, 'attempt-history')}
                >
                  <MyAttempts
                    workspace={workspace}
                    onResume={openAttempt}
                    onResults={setResultsAttempt}
                    onOpenCode={(paperCode) => {
                      setTab('home');
                      setVisitedTabs((current) => new Set([...current, 'home']));
                      window.dispatchEvent(new CustomEvent('papertrail:open-code', { detail: { code: paperCode } }));
                    }}
                    onPracticeConcept={
                      !teacherMode
                        ? (seed) => {
                            setAdaptiveDrillSeed(seed);
                            setVisitedTabs((current) => new Set([...current, 'practice']));
                            setTab('practice');
                          }
                        : undefined
                    }
                    refreshTrigger={attemptsVersion}
                  />
                </div>
              )}
              {!teacherMode && visitedTabs.has('practice') && (
                <div className="student-kept-page" hidden={tab !== 'practice'}>
                  <StudentPracticePage
                    workspace={workspace}
                    initialAiSeed={adaptiveDrillSeed}
                    onClearAiSeed={() => setAdaptiveDrillSeed(null)}
                    onStartPracticeCode={startPracticeCodeNow}
                  />
                </div>
              )}
              {visitedTabs.has('peer') && (
                <div className="student-kept-page" hidden={tab !== 'peer'}>
                  <PeerReviewAssignedDrawer />
                  <PeerGradingPage workspace={workspace} currentUserId={profile.id} />
                </div>
              )}
              {visitedTabs.has('resources') && (
                <div className="student-kept-page" hidden={tab !== 'resources'}>
                  <ResourceLibrary
                    workspace={workspace}
                    role="student"
                    onSendToStudy={(ids) => {
                      setStudyPresetResourceIds(ids);
                      setVisitedTabs((current) => new Set([...current, 'study']));
                      setTab('study');
                    }}
                  />
                </div>
              )}
              {visitedTabs.has('study') && (
                <div className="student-kept-page" hidden={tab !== 'study'}>
                  <StudyLibrary
                    profile={profile}
                    workspace={workspace}
                    onQuotaExceeded={onQuotaExceeded}
                    presetResourceIds={studyPresetResourceIds}
                  />
                </div>
              )}
              {visitedTabs.has('analytics') && (
                <div className="student-kept-page" hidden={tab !== 'analytics'}>
                  <AnalyticsPanel workspace={workspace} role="student" />
                </div>
              )}
              {visitedTabs.has('debate') && (
                <div className="student-kept-page" hidden={tab !== 'debate'}>
                  <DebateStudio />
                </div>
              )}
              {visitedTabs.has('account') && (
                <div className="student-kept-page" hidden={tab !== 'account'}>
                  <AccountSettings profile={profile} workspace={workspace} onPaletteChange={onChangePalette} />
                </div>
              )}
            </>
          )}
        </>
      )}
    </Shell>
  );
}

function StudentPracticePage({
  workspace,
  initialAiSeed = null,
  onClearAiSeed,
  onStartPracticeCode,
}: {
  workspace: WorkspaceClient;
  initialAiSeed?: {
    subject: string;
    topic: string;
    board: CurriculumBoard;
    rigor: 'crusher' | 'toughest' | 'rigorous' | 'balanced';
    weakSpots: any[];
  } | null;
  onClearAiSeed?: () => void;
  onStartPracticeCode?: (code: string) => void;
}) {
  const [papers, setPapers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [builder, setBuilder] = useState<any>(null);
  const [inspectPaper, setInspectPaper] = useState<any>(null);
  const [inspectMatrix, setInspectMatrix] = useState<any>(null);
  const [inspectBusy, setInspectBusy] = useState(false);

  // Student AI School-Paper Crusher Generator state (flexible unlimited counts + optional custom criteria)
  const [aiOpen, setAiOpen] = useState(Boolean(initialAiSeed));
  const [aiSubject, setAiSubject] = useState(initialAiSeed?.subject || 'Mathematics AA');
  const [aiTopic, setAiTopic] = useState(initialAiSeed?.topic || '');
  const [aiBoard, setAiBoard] = useState<CurriculumBoard>(initialAiSeed?.board || 'IB');
  const [aiProgramme, setAiProgramme] = useState('MYP 4–5');
  const [aiRigor, setAiRigor] = useState<'crusher' | 'toughest' | 'rigorous' | 'balanced'>(
    initialAiSeed?.rigor || 'crusher',
  );
  const [aiAuthorMode, setAiAuthorMode] = useState('standard');
  const [aiUseOnline, setAiUseOnline] = useState(true);
  const [aiUseCriteria, setAiUseCriteria] = useState(true);
  const [aiCriteriaTargets, setAiCriteriaTargets] = useState<DynamicCriterionTarget[]>(() =>
    createDefaultCriterionTargets(2, 'IB'),
  );
  const [aiSections, setAiSections] = useState<DynamicSectionDraft[]>(() => createInitialDynamicSections(2, 3));
  const [aiNotes, setAiNotes] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState('');
  const [lastCreatedCode, setLastCreatedCode] = useState('');

  useEffect(() => {
    if (!initialAiSeed) return;
    setAiOpen(true);
    setAiSubject(initialAiSeed.subject || 'Subject Revision');
    setAiTopic(initialAiSeed.topic || '');
    setAiBoard(initialAiSeed.board || 'IB');
    setAiRigor(initialAiSeed.rigor || 'crusher');
    if (Array.isArray(initialAiSeed.weakSpots) && initialAiSeed.weakSpots.length) {
      const summary = initialAiSeed.weakSpots
        .map((w: any) => `Q${w.label} (${w.marksAwarded}/${w.maxMarks}): ${w.misconceptionHint}`)
        .join('\n');
      setAiNotes(`Target and conquer these exact weak areas:\n${summary}`);
    }
  }, [initialAiSeed]);

  const aiStructureTotals = computeDynamicStructureTotals(aiSections);
  const aiCriteriaTotal = computeCriteriaTargetTotal(aiCriteriaTargets);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await workspace.listPracticePapers();
      setPapers(list || []);
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setLoading(false);
    }
  }, [workspace]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const criterionSummary = aiCriteriaTargets.length
      ? `${aiCriteriaTargets[0]?.name || 'Criterion A'}${aiCriteriaTargets[0]?.focus ? ` (${aiCriteriaTargets[0].focus})` : ''}`
      : '';
    window.dispatchEvent(
      new CustomEvent('papertrail:student-ai-context', {
        detail: {
          subject: aiSubject.trim() || 'Core Study',
          grade: aiProgramme || '',
          topic: aiTopic.trim() || '',
          criterion: criterionSummary,
          draftExcerpt: aiNotes.trim().slice(0, 500),
          aiSupportLevel: 'coach',
        },
      }),
    );
  }, [aiSubject, aiProgramme, aiTopic, aiCriteriaTargets, aiNotes]);

  const handleGenerateStudentCrusherPaper = async (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveTopic = aiTopic.trim() || `${aiSubject.trim() || 'Core'} Breakthrough Drill`;
    setAiBusy(true);
    setAiError('');
    setLastCreatedCode('');
    try {
      const sectionsSpec = aiSections.map((sec, sIdx) => ({
        sectionNumber: sIdx + 1,
        title: sec.title.trim() || `Section ${sIdx + 1}`,
        instructions: sec.instructions.trim() || `TBA · Complete all ${sec.questions.length} items.`,
        questionCount: sec.questions.length,
        questions: sec.questions.map((q) => ({
          label: q.label,
          question_type: q.question_type,
          marks: q.marks,
          focus: q.promptHint.trim(),
        })),
      }));

      const res = await invokeLearningAI(workspace.rawSb, {
        task: 'paper',
        subject: aiSubject.trim() || 'General',
        topic: effectiveTopic,
        board: aiBoard,
        ib_programme: aiProgramme,
        exam_stakes: 'FA',
        difficulty: aiRigor,
        author_mode: aiAuthorMode,
        use_online_data: aiUseOnline,
        count: aiStructureTotals.totalQuestions,
        sections_spec: sectionsSpec,
        include_sections: true,
        use_criteria: aiUseCriteria,
        criteria_targets: aiUseCriteria ? aiCriteriaTargets : [],
        weak_spots: initialAiSeed?.weakSpots || [],
        material:
          aiNotes.trim() ||
          `Build an unseen ${aiBoard} ${aiProgramme} practice paper on "${effectiveTopic}" (${aiSubject.trim() || 'Subject'}) calibrated with School-Paper Crusher rigor and clear Breakthrough Coach tips.`,
      });

      const paperData = res.paper || res;
      const rawQuestions = (Array.isArray(paperData.questions) ? paperData.questions : []).map((q: any) => ({
        label: String(q.label || ''),
        prompt: String(q.prompt || ''),
        source: String(q.source || ''),
        question_type: q.question_type || 'short',
        options: Array.isArray(q.options) ? q.options : [],
        marks: q.question_type === 'section' || q.question_type === 'content' ? 0 : Math.max(0.5, Number(q.marks) || 1),
        answer_key: String(q.answer_key || ''),
        explanation: [
          q.coach_tip ? `Breakthrough Coach Tip: ${String(q.coach_tip).trim()}` : '',
          q.criterion_name ? `Target Criterion: ${String(q.criterion_name).trim()}` : '',
          String(q.explanation || '').trim(),
        ]
          .filter(Boolean)
          .join('\n\n'),
        bloom_level: String(q.bloom_level || ''),
        graph_config: String(q.graph_config || ''),
        proof_mode: Boolean(q.proof_mode),
        criteria: [],
      }));

      if (!rawQuestions.length) {
        throw new Error('AI could not generate questions for this configuration. Try refining the topic or section count.');
      }

      const questionsData = computeHierarchicalQuestionLabels(rawQuestions, { preserveCustomNonNumeric: true });
      const title = String(paperData.title || `${aiSubject || aiBoard}: ${effectiveTopic}`).trim();
      const duration = Math.max(15, aiStructureTotals.totalQuestions * 5);

      const saved = await workspace.saveAssessment({
        practiceOnly: true,
        lockQuestions: false,
        form: {
          title,
          topic: effectiveTopic,
          subject_label: aiSubject.trim() || undefined,
          duration_minutes: duration,
          ib_programme: aiProgramme,
          instructions:
            paperData.instructions ||
            'Answer all questions strictly showing working/steps. Reveal Breakthrough Coach Hints only if genuinely stuck.',
          status: 'open',
          results_published: false,
          reveal_responses: true,
          reveal_marks: true,
          reveal_feedback: true,
        },
        questions: questionsData,
      });

      onClearAiSeed?.();
      await load();
      const createdCode = String(saved?.paper?.code || '');
      setLastCreatedCode(createdCode);
      setNotice(`Generated Crusher Practice "${title}" (${aiStructureTotals.sectionCount} sections · ${aiStructureTotals.totalQuestions} questions).`);
    } catch (error) {
      setAiError(messageOf(error) || 'Failed to generate AI practice paper.');
    } finally {
      setAiBusy(false);
    }
  };

  const changeStatus = async (paper: any) => {
    try {
      await workspace.patchAssessment(paper.id, { status: paper.status === 'open' ? 'closed' : 'open' });
      setNotice(paper.status === 'open' ? 'Sharing paused.' : 'Paper opened for peer practice.');
      load();
    } catch (error) {
      setNotice(messageOf(error));
    }
  };

  const openSubmissions = async (paper: any) => {
    setInspectPaper(paper);
    setInspectBusy(true);
    setNotice('');
    try {
      const data = await workspace.getPeerReviewMatrix(paper.id);
      setInspectMatrix(data);
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setInspectBusy(false);
    }
  };

  if (builder) {
    return (
      <Builder
        workspace={workspace}
        assessment={builder.isNew ? null : builder}
        practiceOnly
        subjects={[]}
        criteria={[]}
        onCancel={() => setBuilder(null)}
        onSaved={async (info) => {
          if (info?.keepOpen) {
            if (info.paper) {
              setBuilder((prev: any) => ({ ...prev, ...info.paper, isNew: false }));
            }
            await load();
          } else {
            setBuilder(null);
            await load();
            setNotice(info?.schemaWarning || 'Practice paper saved. Share its code with a peer.');
          }
        }}
      />
    );
  }

  if (inspectPaper) {
    return (
      <div className="page-stack">
        <div className="builder-head">
          <button
            type="button"
            className="back-button"
            onClick={() => {
              setInspectPaper(null);
              setInspectMatrix(null);
            }}
          >
            <ArrowLeft size={17} /> Back to practice papers
          </button>
          <div>
            <div className="eyebrow">CREATOR SUBMISSION CHECK</div>
            <h1>{inspectPaper.title}</h1>
          </div>
        </div>
        {notice && <Notice onClose={() => setNotice('')}>{notice}</Notice>}
        {inspectBusy ? (
          <div className="loading-inline">
            <span className="spinner" /> Loading classmate submissions…
          </div>
        ) : inspectMatrix && inspectMatrix.attempts?.length ? (
          <section className="section-card">
            <GradingMatrix
              workspace={workspace}
              assessment={inspectMatrix.assessment}
              questions={inspectMatrix.questions || []}
              criteria={inspectMatrix.criteria || []}
              attempts={inspectMatrix.attempts || []}
              responses={inspectMatrix.responses || []}
              peerReviews={inspectMatrix.peer_reviews || []}
              hideExport
              hideRowControls
              onSaveAttemptGrades={(attemptId, grades) =>
                workspace.savePeerReviewGrades(inspectPaper.id, attemptId, grades)
              }
              onPublishPeerAttempt={(attemptId, publish) =>
                workspace.publishPeerReview(inspectPaper.id, attemptId, publish)
              }
              onReload={() => openSubmissions(inspectPaper)}
              onNotice={(text) => setNotice(text)}
            />
          </section>
        ) : (
          <Empty
            title="No submitted attempts yet"
            text="When classmates or peers submit attempts to your paper, you can check and auto-save feedback on every response here."
          />
        )}
      </div>
    );
  }

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">STUDENT LED LEARNING</div>
          <h1>Peer practice</h1>
          <p>Generate beyond-school Crusher practice papers, share codes, and turn weak spots into effortless school exam confidence.</p>
        </div>
        <div className="ai-key-actions">
          <Button type="button" variant={aiOpen ? 'primary' : 'secondary'} onClick={() => setAiOpen((v) => !v)}>
            <Zap size={15} /> {aiOpen ? 'Hide AI Crusher Maker' : 'AI Crusher Paper Maker'}
          </Button>
          <Button onClick={() => setBuilder({ isNew: true })}>
            <Plus size={16} /> Manual builder
          </Button>
        </div>
      </div>
      <AdaptivePracticeLauncher papers={papers} />
      {notice && (
        <Notice
          tone={
            notice.includes('saved') ||
            notice.includes('paused') ||
            notice.includes('opened') ||
            notice.includes('copied') ||
            notice.includes('Generated')
              ? 'success'
              : 'error'
          }
          onClose={() => setNotice('')}
        >
          {notice}
        </Notice>
      )}
      {aiOpen && (
        <section className="section-card student-ai-practice-card" aria-label="Student AI Crusher Paper Maker">
          <div className="section-heading">
            <div>
              <div className="eyebrow">
                <Zap size={12} /> SCHOOL-PAPER CRUSHER ENGINE · ANY STRUCTURE · OPTIONAL CRITERIA
              </div>
              <h2>Generate custom tough practice paper</h2>
              <p>
                Set any section count, question count, marks per item, and optional per-criterion point targets — calibrated harder than real school exams with built-in Breakthrough Coach hints.
              </p>
            </div>
            {lastCreatedCode && onStartPracticeCode && (
              <Button type="button" onClick={() => onStartPracticeCode(lastCreatedCode)}>
                Start {lastCreatedCode} now <ArrowRight size={14} />
              </Button>
            )}
          </div>
          {aiError && <Notice onClose={() => setAiError('')}>{aiError}</Notice>}
          <form onSubmit={handleGenerateStudentCrusherPaper} className="page-stack" style={{ gap: 14 }}>
            <div className="qp-row-3">
              <label className="field">
                <span>Subject</span>
                <input
                  value={aiSubject}
                  disabled={aiBusy}
                  onChange={(e) => setAiSubject(e.target.value)}
                  placeholder="e.g. Physics HL, Economics, Chemistry"
                />
              </label>
              <label className="field">
                <span>Weakest Topic / Focus</span>
                <input
                  value={aiTopic}
                  disabled={aiBusy}
                  onChange={(e) => setAiTopic(e.target.value)}
                  placeholder="e.g. Rotational Dynamics, Game Theory, Redox"
                />
              </label>
              <label className="field">
                <span>Curriculum Board</span>
                <select
                  value={aiBoard}
                  disabled={aiBusy}
                  onChange={(e) => {
                    const nextB = e.target.value as CurriculumBoard;
                    setAiBoard(nextB);
                    if (aiUseCriteria) {
                      setAiCriteriaTargets((prev) =>
                        createDefaultCriterionTargets(Math.max(1, prev.length), nextB),
                      );
                    }
                  }}
                >
                  {CURRICULUM_BOARDS.map((b) => (
                    <option key={b} value={b}>
                      {b === 'IB'
                        ? 'IB (PYP / MYP / DP)'
                        : b === 'Cambridge'
                          ? 'Cambridge (IGCSE / A-Level)'
                          : b === 'CBSE'
                            ? 'CBSE (Class 10 / 12)'
                            : 'Universal'}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="qp-row-3">
              <label className="field">
                <span>Programme Level</span>
                <select value={aiProgramme} disabled={aiBusy} onChange={(e) => setAiProgramme(e.target.value)}>
                  {IB_PROGRAMMES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Challenge Rigor</span>
                <select
                  value={aiRigor}
                  disabled={aiBusy}
                  onChange={(e) => setAiRigor(e.target.value as 'crusher' | 'toughest' | 'rigorous' | 'balanced')}
                >
                  <option value="crusher">School-Paper Crusher (Harder than school + Coach Tips)</option>
                  <option value="toughest">Toughest Unseen Olympiad / Paper 2</option>
                  <option value="rigorous">Rigorous Summative</option>
                  <option value="balanced">Balanced Step-Up</option>
                </select>
              </label>
              <label className="field">
                <span>Author Style</span>
                <select value={aiAuthorMode} disabled={aiBusy} onChange={(e) => setAiAuthorMode(e.target.value)}>
                  <option value="standard">Standard Board Setter</option>
                  <option value="trap_auditor">Trap &amp; Edge-Case Auditor</option>
                  <option value="apostol_proof">Rigorous Proof &amp; Derivation</option>
                  <option value="socratic_counterexample">Counterexample &amp; Repair</option>
                  <option value="ib_examiner">IB Criterion A–D Balance</option>
                </select>
              </label>
            </div>

            <div className="dyn-criteria-box">
              <div className="dyn-criteria-header">
                <label className="dyn-criteria-toggle">
                  <input
                    type="checkbox"
                    checked={aiUseCriteria}
                    disabled={aiBusy}
                    onChange={(e) => setAiUseCriteria(e.target.checked)}
                  />
                  <span>
                    {aiUseCriteria
                      ? 'Rubric Criteria Enabled (custom count & points per criterion)'
                      : 'Points-Only Mode (No rubric criteria required)'}
                  </span>
                </label>
                {aiUseCriteria && (
                  <div className="dyn-criteria-controls">
                    <label className="dyn-inline-num">
                      <span>Criteria Count</span>
                      <input
                        type="number"
                        min={0}
                        max={MAX_CRITERION_TARGETS}
                        step={1}
                        disabled={aiBusy}
                        aria-label="Practice criterion count"
                        value={aiCriteriaTargets.length}
                        onChange={(e) =>
                          setAiCriteriaTargets((prev) =>
                            resizeCriterionTargets(prev, Number(e.target.value) || 0, aiBoard),
                          )
                        }
                      />
                    </label>
                    <span className="dyn-sec-marks">Criteria sum: {aiCriteriaTotal} pts</span>
                  </div>
                )}
              </div>
              {aiUseCriteria && aiCriteriaTargets.length > 0 && (
                <div className="dyn-criterion-rows">
                  {aiCriteriaTargets.map((crit, cIdx) => (
                    <div key={crit.slotId} className="dyn-criterion-row">
                      <span className="dyn-q-label">C{cIdx + 1}</span>
                      <input
                        className="crit-name-input"
                        aria-label={`Practice criterion ${cIdx + 1} name`}
                        value={crit.name}
                        disabled={aiBusy}
                        onChange={(e) =>
                          setAiCriteriaTargets((prev) => updateCriterionTarget(prev, cIdx, { name: e.target.value }))
                        }
                      />
                      <input
                        className="crit-focus-input"
                        aria-label={`Practice criterion ${cIdx + 1} focus`}
                        value={crit.focus}
                        disabled={aiBusy}
                        onChange={(e) =>
                          setAiCriteriaTargets((prev) => updateCriterionTarget(prev, cIdx, { focus: e.target.value }))
                        }
                        placeholder="Optional skill focus…"
                      />
                      <label className="dyn-marks-input">
                        <span>Pts</span>
                        <input
                          type="number"
                          min={0}
                          step={0.5}
                          disabled={aiBusy}
                          aria-label={`Practice criterion ${cIdx + 1} points`}
                          value={crit.maxMarks}
                          onChange={(e) =>
                            setAiCriteriaTargets((prev) =>
                              updateCriterionTarget(prev, cIdx, { maxMarks: Number(e.target.value) || 0 }),
                            )
                          }
                        />
                      </label>
                      <button
                        type="button"
                        className="icon-button danger-ink"
                        aria-label={`Remove practice criterion ${crit.name || cIdx + 1}`}
                        disabled={aiBusy}
                        onClick={() => setAiCriteriaTargets((prev) => prev.filter((_, idx) => idx !== cIdx))}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="dyn-structure-box">
              <div className="dyn-structure-controls">
                <label className="field">
                  <span>Section Count</span>
                  <input
                    type="number"
                    min={1}
                    max={MAX_DYNAMIC_SECTIONS}
                    step={1}
                    disabled={aiBusy}
                    aria-label="Practice section count"
                    value={aiStructureTotals.sectionCount}
                    onChange={(e) => {
                      const nextCount = Math.max(
                        1,
                        Math.min(MAX_DYNAMIC_SECTIONS, Math.round(Number(e.target.value) || 1)),
                      );
                      setAiSections((prev) => resizeSectionDrafts(prev, nextCount, 3));
                    }}
                  />
                </label>
                <label className="field">
                  <span>Total Questions</span>
                  <input
                    type="number"
                    min={aiStructureTotals.sectionCount}
                    max={MAX_TOTAL_DYNAMIC_QUESTIONS}
                    step={1}
                    disabled={aiBusy}
                    aria-label="Practice total questions"
                    value={aiStructureTotals.totalQuestions}
                    onChange={(e) => {
                      const nextTotal = Math.max(
                        aiStructureTotals.sectionCount,
                        Math.min(
                          MAX_TOTAL_DYNAMIC_QUESTIONS,
                          Math.round(Number(e.target.value) || aiStructureTotals.sectionCount),
                        ),
                      );
                      setAiSections((prev) => syncQuestionTotalAcrossSections(prev, nextTotal));
                    }}
                  />
                </label>
                <div className="dyn-structure-summary">
                  <span>Practice Blueprint</span>
                  <strong>
                    {aiStructureTotals.sectionCount} sections · {aiStructureTotals.totalQuestions} questions ·{' '}
                    {aiStructureTotals.totalMarks} marks
                  </strong>
                </div>
              </div>

              <div className="dyn-sections-list">
                {aiSections.map((sec, sIdx) => {
                  const sectionMarks = sec.questions.reduce((sum, q) => sum + Number(q.marks || 0), 0);
                  return (
                    <div key={sec.sectionId} className="dyn-section-card">
                      <div className="dyn-section-header">
                        <span className="dyn-sec-badge">Section {sIdx + 1}</span>
                        <input
                          aria-label={`Practice section ${sIdx + 1} title`}
                          value={sec.title}
                          disabled={aiBusy}
                          onChange={(e) =>
                            setAiSections((prev) =>
                              prev.map((item, idx) => (idx === sIdx ? { ...item, title: e.target.value } : item)),
                            )
                          }
                        />
                        <label className="dyn-inline-num">
                          <span>Questions</span>
                          <input
                            type="number"
                            min={1}
                            max={MAX_QUESTIONS_PER_SECTION}
                            step={1}
                            disabled={aiBusy}
                            aria-label={`Questions in practice section ${sIdx + 1}`}
                            value={sec.questions.length}
                            onChange={(e) => {
                              const nextQCount = Math.max(
                                1,
                                Math.min(MAX_QUESTIONS_PER_SECTION, Math.round(Number(e.target.value) || 1)),
                              );
                              setAiSections((prev) => resizeSectionQuestions(prev, sIdx, nextQCount));
                            }}
                          />
                        </label>
                        <span className="dyn-sec-marks">{sectionMarks}m</span>
                      </div>
                      <div className="dyn-question-rows">
                        {sec.questions.map((q, qIdx) => (
                          <div key={q.slotId} className="dyn-question-row">
                            <span className="dyn-q-label">{q.label}</span>
                            <input
                              aria-label={`Practice question ${q.label} focus`}
                              value={q.promptHint}
                              disabled={aiBusy}
                              onChange={(e) =>
                                setAiSections((prev) =>
                                  updateDynamicQuestionSlot(prev, sIdx, qIdx, { promptHint: e.target.value }),
                                )
                              }
                              placeholder={`Skill / trap focus for Q${q.label}…`}
                            />
                            <select
                              aria-label={`Practice question ${q.label} type`}
                              value={q.question_type}
                              disabled={aiBusy}
                              onChange={(e) =>
                                setAiSections((prev) =>
                                  updateDynamicQuestionSlot(prev, sIdx, qIdx, {
                                    question_type: e.target.value as DynamicQuestionType,
                                  }),
                                )
                              }
                            >
                              <option value="short">Short</option>
                              <option value="long">Extended</option>
                              <option value="multiple_choice">MCQ</option>
                              <option value="numeric">Numeric</option>
                              <option value="calculation_sci">Sci Calc</option>
                              <option value="fill_blank">Fill Blank</option>
                            </select>
                            <label className="dyn-marks-input">
                              <span>Marks</span>
                              <input
                                type="number"
                                min={0.5}
                                max={200}
                                step={0.5}
                                disabled={aiBusy}
                                aria-label={`Marks for practice Q${q.label}`}
                                value={q.marks}
                                onChange={(e) =>
                                  setAiSections((prev) =>
                                    updateDynamicQuestionSlot(prev, sIdx, qIdx, {
                                      marks: Math.max(0.5, Number(e.target.value) || 0.5),
                                    }),
                                  )
                                }
                              />
                            </label>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <label className="field">
              <span>Specific syllabus notes or weak mistakes to attack</span>
              <textarea
                rows={2}
                value={aiNotes}
                disabled={aiBusy}
                onChange={(e) => setAiNotes(e.target.value)}
                placeholder="Paste your teacher's notes, lost marks from an old paper, or tricky sub-topics…"
              />
            </label>

            <div className="student-ai-practice-footer">
              <label className="board-verify-row">
                <input
                  type="checkbox"
                  checked={aiUseOnline}
                  disabled={aiBusy}
                  onChange={(e) => setAiUseOnline(e.target.checked)}
                />
                <span>Use live 2025–2026 board syllabus &amp; examiner report traps (Google Search)</span>
              </label>
              <div className="ai-key-actions">
                <Button type="button" variant="quiet" disabled={aiBusy} onClick={() => setAiOpen(false)}>
                  Collapse
                </Button>
                <Button type="submit" disabled={aiBusy}>
                  <Sparkles size={15} />
                  {aiBusy ? 'Forging Crusher Practice…' : 'Generate Crusher Practice Paper'}
                </Button>
              </div>
            </div>
          </form>
        </section>
      )}
      <section className="section-card peer-practice-note">
        <div className="privacy-icon">
          <Users size={18} />
        </div>
        <div>
          <strong>You control peer permissions</strong>
          <p>
            As a paper creator, you can inspect submissions to your own practice papers anytime, and optionally let
            peers view or grade each other’s work cleanly.
          </p>
        </div>
      </section>
      <section className="section-card feedback-guide">
        <div className="section-heading">
          <div>
            <div className="eyebrow">A SIMPLE PEER REVIEW</div>
            <h2>Help each other improve</h2>
            <p>Keep feedback specific, warm, and connected to the question prompt.</p>
          </div>
        </div>
        <div className="feedback-steps">
          <article>
            <span>01</span>
            <div>
              <strong>Agree on a focus</strong>
              <p>Choose one question or success criterion before you read.</p>
            </div>
          </article>
          <article>
            <span>02</span>
            <div>
              <strong>Name what works</strong>
              <p>Point to a clear idea, useful evidence, or a step that is easy to follow.</p>
            </div>
          </article>
          <article>
            <span>03</span>
            <div>
              <strong>Offer one next step</strong>
              <p>Ask a helpful question, then give the writer time to revise and try again.</p>
            </div>
          </article>
        </div>
      </section>
      <section className="section-card peer-paper-list">
        <div className="section-heading">
          <div>
            <h2>Your practice papers</h2>
            <p>Keep a set private as a draft, open it for peers, or check submitted responses.</p>
          </div>
          <Button variant="secondary" onClick={load}>
            Refresh
          </Button>
        </div>
        {loading ? (
          <div className="loading-inline">
            <span className="spinner" /> Loading practice papers…
          </div>
        ) : papers.length ? (
          <div className="submission-list">
            {papers.map((paper) => (
              <div className="submission-row peer-paper-row" key={paper.id}>
                <div className="paper-mark">
                  <BookOpen size={16} />
                </div>
                <div className="submission-copy">
                  <strong>{paper.title}</strong>
                  <span>
                    {paper.subject_label || 'Practice paper'} · {paper.question_count} questions · {paper.total_marks} marks
                    · {paper.submission_count ?? 0} submitted
                    {paper.allow_peer_grading ? ' · Peer grading on' : paper.allow_peer_viewing ? ' · Peer viewing on' : ''}
                  </span>
                </div>
                <StatusLabel status={paper.status} />
                {paper.code && (
                  <button
                    type="button"
                    className="code-chip"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(paper.code);
                        setNotice('Share code copied.');
                      } catch {
                        setNotice('Share code: ' + paper.code);
                      }
                    }}
                    title="Copy share code"
                  >
                    <Link2 size={14} />
                    <strong>{paper.code}</strong>
                    <Copy size={13} />
                  </button>
                )}
                <Button variant="secondary" onClick={() => openSubmissions(paper)}>
                  <UserCheck size={14} /> Check submissions ({paper.submission_count ?? 0})
                </Button>
                <Button variant="secondary" onClick={() => setBuilder(paper)}>
                  Edit
                </Button>
                <Button variant="secondary" onClick={() => changeStatus(paper)}>
                  {paper.status === 'open' ? 'Pause sharing' : 'Open for peers'}
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <Empty
            title="No practice papers yet"
            text="Create a set for a subject you are revising, then share its code with a peer."
            action={
              <Button onClick={() => setBuilder({ isNew: true })}>
                <Plus size={16} /> Create a practice paper
              </Button>
            }
          />
        )}
      </section>
    </div>
  );
}

function PeerGradingPage({ workspace, currentUserId }: { workspace: WorkspaceClient; currentUserId: string }) {
  const [papers, setPapers] = useState<any[]>([]);
  const [selected, setSelected] = useState<any>(null);
  const [matrix, setMatrix] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [matrixBusy, setMatrixBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const list = await workspace.listPeerReviewAssessments();
      setPapers(list || []);
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setLoading(false);
    }
  }, [workspace]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const openPaper = async (paper: any) => {
    setSelected(paper);
    setMatrixBusy(true);
    setNotice('');
    try {
      const data = await workspace.getPeerReviewMatrix(paper.id);
      setMatrix(data);
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setMatrixBusy(false);
    }
  };

  if (selected) {
    const canGrade = Boolean(matrix?.assessment?.is_creator || matrix?.assessment?.allow_peer_grading);
    const eligibleAttempts = (matrix?.attempts || []).filter(
      (a: any) => matrix?.assessment?.is_creator || canReviewAttempt({ reviewerUid: currentUserId, attemptStudentUid: a.student_id }).allowed,
    );
    return (
      <div className="page-stack">
        <div className="builder-head">
          <button
            type="button"
            className="back-button"
            onClick={() => {
              setSelected(null);
              setMatrix(null);
            }}
          >
            <ArrowLeft size={17} /> All peer review papers
          </button>
          <div>
            <div className="eyebrow">
              {selected.is_creator ? 'CREATOR INSPECTION' : canGrade ? 'TEACHER-ENABLED PEER GRADING · MODERATED' : 'PEER VIEWING'}
            </div>
            <h1>{selected.title}</h1>
          </div>
        </div>
        {notice && <Notice onClose={() => setNotice('')}>{notice}</Notice>}
        {!selected.is_creator && canGrade && (
          <Notice tone="info">
            Self-review is automatically disabled. Peer grades you submit enter &ldquo;Awaiting Teacher Approval&rdquo; before publication.
          </Notice>
        )}
        {matrixBusy ? (
          <div className="loading-inline">
            <span className="spinner" /> Loading scripts…
          </div>
        ) : matrix && eligibleAttempts.length ? (
          <section className="section-card">
            <GradingMatrix
              workspace={workspace}
              assessment={matrix.assessment}
              questions={matrix.questions || []}
              criteria={matrix.criteria || []}
              attempts={eligibleAttempts}
              responses={matrix.responses || []}
              peerReviews={matrix.peer_reviews || []}
              readOnly={!canGrade}
              hideExport
              hideRowControls
              onSaveAttemptGrades={(attemptId, grades) =>
                workspace.savePeerReviewGrades(selected.id, attemptId, grades, !selected.is_creator)
              }
              onPublishPeerAttempt={
                selected.is_creator
                  ? (attemptId, publish) => workspace.publishPeerReview(selected.id, attemptId, publish)
                  : undefined
              }
              onReload={() => openPaper(selected)}
              onNotice={(text) => setNotice(text)}
            />
          </section>
        ) : (
          <Empty
            title="No peer scripts to review yet"
            text="Submitted scripts from other examinees will appear here once peers submit."
          />
        )}
      </div>
    );
  }

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">PEER VIEWING &amp; TEACHER-ENABLED GRADING</div>
          <h1>Peer review</h1>
          <p>Check submissions to papers you created, or grade classmates’ responses when enabled by your teacher.</p>
        </div>
        <Button variant="secondary" onClick={loadList}>
          Refresh
        </Button>
      </div>
      {notice && <Notice onClose={() => setNotice('')}>{notice}</Notice>}
      <section className="section-card">
        {loading ? (
          <div className="loading-inline">
            <span className="spinner" /> Checking available peer review papers…
          </div>
        ) : papers.length ? (
          <div className="submission-list">
            {papers.map((paper) => (
              <div className="submission-row" key={paper.id}>
                <div className="paper-mark">
                  <UserCheck size={16} />
                </div>
                <div className="submission-copy">
                  <strong>{paper.title}</strong>
                  <span>
                    {paper.is_creator
                      ? 'Your paper (Creator inspection)'
                      : paper.allow_peer_grading
                        ? 'Teacher-enabled peer grading'
                        : 'Peer viewing enabled'}{' '}
                    · {paper.question_count} questions · {paper.submission_count ?? 0} scripts
                  </span>
                </div>
                <Button variant="secondary" onClick={() => openPaper(paper)}>
                  {paper.is_creator || paper.allow_peer_grading ? 'Check & grade' : 'View scripts'}
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <Empty
            title="No peer review papers yet"
            text="Create a practice paper or ask your teacher to enable peer grading on an assessment."
          />
        )}
      </section>
    </div>
  );
}

function RecentProgressCard({ attempts }: { attempts: any[] }) {
  const points = buildRecentProgressPoints(attempts, 10);

  if (!points.length) {
    return (
      <section className="section-card recent-progress-card" style={{ marginTop: 24 }}>
        <div className="section-heading">
          <div>
            <div className="eyebrow">PERFORMANCE ANALYTICS</div>
            <h2>Recent progress</h2>
            <p>Complete assessments and receive published grades to track your score trajectory over time.</p>
          </div>
        </div>
        <Empty
          title="No completed assessments yet"
          text="Your progress chart will appear here once your teacher publishes your grades on completed papers."
        />
      </section>
    );
  }

  const width = 520;
  const height = 190;
  const margin = { top: 24, right: 18, bottom: 38, left: 42 };
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;
  const slotWidth = innerWidth / Math.max(1, points.length);
  const barWidth = Math.min(44, Math.max(14, slotWidth * 0.58));

  return (
    <section className="section-card recent-progress-card" style={{ marginTop: 24 }}>
      <div className="section-heading">
        <div>
          <div className="eyebrow">PERFORMANCE ANALYTICS</div>
          <h2>Recent progress (% marks earned)</h2>
          <p>Visualizing your score percentages across recently completed and published assessments.</p>
        </div>
      </div>
      <div className="recent-progress-chart-wrap" style={{ width: '100%', overflowX: 'auto' }}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="Recent assessment progress chart"
          style={{ width: '100%', maxWidth: '540px', height: '190px', display: 'block', margin: '0 auto' }}
        >
          <g transform={`translate(${margin.left},${margin.top})`}>
            {[0, 25, 50, 75, 100].map((tick) => {
              const yPos = innerHeight - (tick / 100) * innerHeight;
              return (
                <g key={tick}>
                  <line
                    x1={0}
                    x2={innerWidth}
                    y1={yPos}
                    y2={yPos}
                    stroke="var(--line)"
                    strokeDasharray="3,3"
                    opacity={0.7}
                  />
                  {tick % 50 === 0 && (
                    <text
                      x={-8}
                      y={yPos + 4}
                      fill="var(--muted)"
                      fontSize="10"
                      textAnchor="end"
                      style={{ fontVariantNumeric: 'tabular-nums' }}
                    >
                      {tick}%
                    </text>
                  )}
                </g>
              );
            })}

            {points.map((pt, idx) => {
              const clampedPct = Math.max(0, Math.min(100, Number(pt.percent || 0)));
              const barH = Math.max(2, (clampedPct / 100) * innerHeight);
              const xCenter = idx * slotWidth + slotWidth / 2;
              const xBar = xCenter - barWidth / 2;
              const yBar = innerHeight - barH;
              return (
                <g key={`${pt.shortTitle}-${idx}`}>
                  <rect
                    className="progress-bar"
                    x={xBar}
                    y={yBar}
                    width={barWidth}
                    height={barH}
                    rx={4}
                    fill="var(--action)"
                  >
                    <title>{`${pt.shortTitle}: ${clampedPct}% (${pt.dateLabel})`}</title>
                  </rect>
                  <text
                    x={xCenter}
                    y={Math.max(-6, yBar - 5)}
                    fill="var(--ink)"
                    fontSize="10"
                    fontWeight="700"
                    textAnchor="middle"
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                  >
                    {clampedPct}%
                  </text>
                  <text
                    x={xCenter}
                    y={innerHeight + 18}
                    fill="var(--muted)"
                    fontSize="9.5"
                    textAnchor="middle"
                  >
                    {pt.dateLabel}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>
    </section>
  );
}

function AttemptDiagnosticsModal({
  workspace,
  attemptId,
  titleFallback,
  onClose,
  onPracticeConcept,
}: {
  workspace: WorkspaceClient;
  attemptId: string | null;
  titleFallback?: string;
  onClose: () => void;
  onPracticeConcept?: (seed: {
    subject: string;
    topic: string;
    board: CurriculumBoard;
    rigor: 'crusher' | 'toughest' | 'rigorous' | 'balanced';
    weakSpots: any[];
  }) => void;
}) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!attemptId) return;
    let alive = true;
    setLoading(true);
    setError('');
    setData(null);
    workspace
      .getAttemptDiagnostics(attemptId)
      .then((res) => {
        if (alive) {
          setData(res);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (alive) {
          setError(messageOf(err) || 'Could not load post-exam diagnostics.');
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [attemptId, workspace]);

  if (!attemptId) return null;
  const inferredBoard: CurriculumBoard = /cambridge|igcse|a-level/i.test(String(data?.assessment?.programme || ''))
    ? 'Cambridge'
    : /cbse|ncert/i.test(String(data?.assessment?.programme || ''))
      ? 'CBSE'
      : 'IB';

  return (
    <div className="diagnostics-modal-backdrop" role="dialog" aria-modal="true" aria-label="Post-Exam Concept Diagnostics">
      <section className="diagnostics-modal-card">
        <div className="diagnostics-modal-head">
          <div>
            <div className="eyebrow">NON-LEAKING POST-EXAM LEARNING LOOP</div>
            <h2>{data?.assessment?.title || titleFallback || 'Concept Diagnostics & Practice'}</h2>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
              Live paper questions and answer keys remain locked until your teacher publishes results. Review topic signals and practice similar concepts below.
            </p>
          </div>
          <Button type="button" variant="quiet" onClick={onClose} aria-label="Close diagnostics">
            <X size={16} />
          </Button>
        </div>

        {loading ? (
          <div className="loading-inline">
            <span className="spinner" /> Building topic diagnostics…
          </div>
        ) : error ? (
          <Notice tone="error">{error}</Notice>
        ) : data ? (
          <>
            <div className="diagnostics-summary-grid tabular-nums">
              <div className="diagnostics-stat-card">
                <span>Questions Answered</span>
                <strong>
                  {data.summary?.answered_count ?? 0} / {data.summary?.total_questions ?? 0}
                </strong>
              </div>
              <div className="diagnostics-stat-card">
                <span>Flagged to Revisit</span>
                <strong>{data.summary?.flagged_count ?? 0}</strong>
              </div>
              <div className="diagnostics-stat-card">
                <span>Topics Mapped</span>
                <strong>{(data.topic_signals || []).length}</strong>
              </div>
            </div>

            <div className="diagnostics-signal-list">
              {(data.topic_signals || []).map((sig: any, idx: number) => (
                <div key={idx} className="diagnostics-signal-row">
                  <div className="diagnostics-signal-copy">
                    <strong>
                      {sig.topic} · {sig.bloom_level}
                    </strong>
                    <small>
                      {sig.question_count} item{sig.question_count === 1 ? '' : 's'}
                      {sig.missed_count > 0 ? ` · ${sig.missed_count} flagged/gap signal` : ''}
                      {sig.dwell_seconds > 0 ? ` · ${sig.dwell_seconds}s active focus` : ''}
                      {' · '}
                      {sig.mastery_hint}
                    </small>
                  </div>
                  {onPracticeConcept && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        onClose();
                        onPracticeConcept({
                          subject: data.assessment?.subject || 'General',
                          topic: sig.topic || data.assessment?.topic || 'Core Concepts',
                          board: inferredBoard,
                          rigor: 'balanced',
                          weakSpots: [],
                        });
                      }}
                    >
                      <Sparkles size={14} /> Practice variant
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </>
        ) : (
          <Notice>Topic diagnostics will appear once responses are synced for this submitted attempt.</Notice>
        )}
      </section>
    </div>
  );
}

function StudentHome({
  workspace,
  profileId,
  studentName = 'Student',
  studentEmail = '',
  studentCode = '',
  onStart,
  onResults,
  onRequestTutorHint,
  onOpenPractice,
  onPracticeConcept,
  teacherMode = false,
  inSebKiosk = false,
  autoStartSeb = false,
  initialAssessment = null,
  refreshTrigger = 0,
  onOpenResources,
  onOpenAttempts,
}: {
  workspace: WorkspaceClient;
  profileId: string;
  studentName?: string;
  studentEmail?: string;
  studentCode?: string;
  onStart: (attempt: any) => void;
  onResults: (attempt: any) => void;
  onRequestTutorHint?: (payload: {
    prompt: string;
    contextOverride: string;
    studentContext?: Record<string, unknown>;
  }) => void;
  onOpenPractice?: () => void;
  onPracticeConcept?: (seed: {
    subject: string;
    topic: string;
    board: CurriculumBoard;
    rigor: 'crusher' | 'toughest' | 'rigorous' | 'balanced';
    weakSpots: any[];
  }) => void;
  teacherMode?: boolean;
  inSebKiosk?: boolean;
  autoStartSeb?: boolean;
  initialAssessment?: any;
  refreshTrigger?: number;
  onOpenResources?: () => void;
  onOpenAttempts?: () => void;
}) {
  const [code, setCode] = useState(initialAssessment?.code || '');
  const [preview, setPreview] = useState<any>(initialAssessment?.title ? initialAssessment : null);
  const [notice, setNotice] = useState('');
  const [diagnosticsTarget, setDiagnosticsTarget] = useState<{ id: string; title?: string } | null>(null);
  const [sebBlockedInfo, setSebBlockedInfo] = useState<{
    code: string;
    sebConfigUrl: string;
    reason?: string;
    debug?: SebDiagnosticPayload;
  } | null>(null);
  const [sebTestingBypass, setSebTestingBypass] = useState(false);
  const [sebTicketInfo, setSebTicketInfo] = useState<{
    testCode: string;
    studentCode: string;
    configPath: string;
    launchUrl: string;
    previewUrl: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sebLaunching, setSebLaunching] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [attempts, setAttempts] = useState<any[]>([]);
  const [attemptsError, setAttemptsError] = useState('');
  const [attemptsLoading, setAttemptsLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const attemptsGuardRef = useRef(createLatestRequestGuard());
  const unlockRefreshedRef = useRef<string>('');
  const sebAutoStartedRef = useRef<boolean>(false);

  const loadAttempts = useCallback(async () => {
    const guard = attemptsGuardRef.current;
    const requestId = guard.begin();
    setAttemptsLoading(true);
    setAttemptsError('');
    try {
      const list = await workspace.listStudentAttempts(15);
      if (!guard.isCurrent(requestId)) return;
      setAttempts(list || []);
    } catch (error) {
      if (!guard.isCurrent(requestId)) return;
      setAttemptsError(messageOf(error) || 'Could not load your attempts right now.');
    } finally {
      if (guard.isCurrent(requestId)) setAttemptsLoading(false);
    }
  }, [workspace]);

  useEffect(() => {
    loadAttempts();
  }, [loadAttempts, refreshTrigger]);

  const openCodeLobby = useCallback(
    async (rawCode: string) => {
      const incomingCode = String(rawCode || '').trim().toUpperCase();
      if (!incomingCode) return;
      setCode(incomingCode);
      setBusy(true);
      setNotice('');
      setSebBlockedInfo(null);
      setRulesOpen(false);
      try {
        const data = await workspace.lookupAssessment(incomingCode);
        setPreview(data);
        workspace.joinAttempt(incomingCode).then(() => loadAttempts()).catch(() => {});
      } catch (error) {
        setNotice(messageOf(error));
      } finally {
        setBusy(false);
      }
    },
    [workspace, loadAttempts],
  );

  useEffect(() => {
    const onOpenCode = (event: Event) => {
      const detail = (event as CustomEvent)?.detail;
      if (detail?.code) openCodeLobby(detail.code);
    };
    window.addEventListener('papertrail:open-code', onOpenCode);
    return () => window.removeEventListener('papertrail:open-code', onOpenCode);
  }, [openCodeLobby]);

  useEffect(() => {
    if (!initialAssessment?.code) return;
    const incomingCode = String(initialAssessment.code).trim().toUpperCase();
    setCode(incomingCode);
    if (!initialAssessment.title) {
      openCodeLobby(incomingCode);
    } else {
      setPreview(initialAssessment);
      workspace.joinAttempt(incomingCode).then(() => loadAttempts()).catch(() => {});
    }
  }, [initialAssessment, workspace, openCodeLobby, loadAttempts]);

  const hasScheduledTimer = Boolean(
    preview?.scheduled_start_at ||
      attempts.some((a) => a.assessment?.scheduled_start_at && new Date(a.assessment.scheduled_start_at).getTime() > nowMs),
  );

  useEffect(() => {
    if (!hasScheduledTimer) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [hasScheduledTimer]);

  const displayPreview = preview ? redactPreviewForScheduledTest(preview, nowMs) : null;
  const activeCode = (displayPreview?.code || code || '').trim().toUpperCase();

  useEffect(() => {
    if (!preview?.scheduled_start_at || !activeCode) return;
    const locked = new Date(preview.scheduled_start_at).getTime() > nowMs;
    if (!locked && preview.questions_concealed && unlockRefreshedRef.current !== activeCode) {
      unlockRefreshedRef.current = activeCode;
      workspace
        .lookupAssessment(activeCode)
        .then((fresh) => {
          setPreview(fresh);
          loadAttempts();
        })
        .catch(() => {});
    }
  }, [preview, nowMs, activeCode, workspace, loadAttempts]);

  const lookup = async (event: React.FormEvent) => {
    event.preventDefault();
    unlockRefreshedRef.current = '';
    setBusy(true);
    setNotice('');
    setSebBlockedInfo(null);
    setPreview(null);
    setRulesOpen(false);
    try {
      const data = await workspace.lookupAssessment(code);
      setPreview(data);
      workspace.joinAttempt(code).then(() => loadAttempts()).catch(() => {});
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  const start = async (ownerPreview = false) => {
    setBusy(true);
    setNotice('');
    setSebBlockedInfo(null);
    try {
      const data = await workspace.startAttempt(activeCode || code, ownerPreview);
      onStart({ ...data, ownerPreview });
      loadAttempts();
    } catch (error: any) {
      if (error?.status === 403 || error?.sebConfigUrl || String(error?.code || '').includes('SEB')) {
        const cleanCode = activeCode || (code || '').trim().toUpperCase();
        setSebBlockedInfo({
          code: cleanCode,
          sebConfigUrl: error?.sebConfigUrl || `/api/seb/config/${encodeURIComponent(cleanCode)}`,
          reason: messageOf(error),
          debug: error?.sebDebug,
        });
      }
      setNotice(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!autoStartSeb || !inSebKiosk || sebAutoStartedRef.current) return;
    const targetCode = String(preview?.code || initialAssessment?.code || code || '').trim().toUpperCase();
    if (!targetCode) return;
    sebAutoStartedRef.current = true;
    void start(false);
  }, [autoStartSeb, inSebKiosk, preview?.code, initialAssessment?.code, code]);

  const launchInSeb = async () => {
    if (!activeCode) return;
    const insideSebBrowser =
      inSebKiosk ||
      isRunningInSeb() ||
      (typeof navigator !== 'undefined' && /SEB/i.test(navigator.userAgent));
    if (workspace.isDemo || insideSebBrowser) {
      await start(false);
      return;
    }
    setSebLaunching(true);
    setNotice('');
    try {
      // Save student identity + studentCode + testCode on the backend first so SEB opens directly into the exam
      const ticketResp = await fetch('/api/seb/launch-ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: activeCode,
          studentCode: studentCode || '',
          uid: profileId,
          email: studentEmail || '',
          displayName: studentName || 'Student',
          title: preview?.title || initialAssessment?.title || '',
          origin: typeof window !== 'undefined' ? window.location.origin : '',
          autoStart: true,
        }),
      });
      const ticketData = await ticketResp.json().catch(() => ({}));
      if (ticketResp.ok && ticketData?.configPath) {
        setSebBlockedInfo({ code: activeCode, sebConfigUrl: ticketData.configPath });
        window.location.href = ticketData.launchUrl || buildSebLaunchUrl(`${window.location.origin}${ticketData.configPath}`);
        return;
      }
      // Fallback to signed config path
      const sebPath = await workspace.createSebLaunchUrl(activeCode);
      const fullConfigUrl = `${window.location.origin}${sebPath}`;
      setSebBlockedInfo({ code: activeCode, sebConfigUrl: sebPath });
      window.location.href = buildSebLaunchUrl(fullConfigUrl);
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setSebLaunching(false);
    }
  };

  const sebConfigPath =
    sebTicketInfo && sebTicketInfo.testCode === activeCode
      ? sebTicketInfo.configPath
      : activeCode
        ? `/api/seb/config/${encodeURIComponent(activeCode)}`
        : '';

  const insideSebSession = Boolean(inSebKiosk) || isRunningInSeb();

  // Check if teacher enabled "Allow Standard Browser (Testing Mode)" for this code
  useEffect(() => {
    const mode = String(displayPreview?.delivery_mode || '').toLowerCase();
    if (!activeCode || mode !== 'seb' || workspace.isDemo) {
      setSebTestingBypass(false);
      return;
    }
    let cancelled = false;
    fetch(`/api/seb/status/${encodeURIComponent(activeCode)}`)
      .then((r) => r.json().catch(() => ({})))
      .then((data) => {
        if (!cancelled) setSebTestingBypass(Boolean(data?.allowStandardBrowser));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeCode, displayPreview?.delivery_mode, workspace.isDemo]);

  // Pre-mint and auto-save the student's Student Code + Test Code on the backend as soon as a SEB preview opens
  useEffect(() => {
    const mode = String(displayPreview?.delivery_mode || '').toLowerCase();
    if (insideSebSession || workspace.isDemo || mode !== 'seb' || !activeCode) {
      return;
    }
    let cancelled = false;
    fetch('/api/seb/launch-ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: activeCode,
        studentCode: studentCode || '',
        uid: profileId,
        email: studentEmail || '',
        displayName: studentName || 'Student',
        title: displayPreview?.title || '',
        origin: typeof window !== 'undefined' ? window.location.origin : '',
        autoStart: true,
      }),
    })
      .then((r) => r.json().catch(() => ({})))
      .then((data) => {
        if (cancelled || !data?.ok || !data?.configPath) return;
        setSebTicketInfo({
          testCode: data.testCode || activeCode,
          studentCode: data.studentCode || studentCode || '',
          configPath: data.configPath,
          launchUrl: data.launchUrl || buildSebLaunchUrl(`${window.location.origin}${data.configPath}`),
          previewUrl: data.previewUrl || `${window.location.origin}/?seb=1&code=${encodeURIComponent(activeCode)}`,
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    inSebKiosk,
    workspace.isDemo,
    displayPreview?.delivery_mode,
    displayPreview?.title,
    activeCode,
    studentCode,
    profileId,
    studentEmail,
    studentName,
  ]);
  const isVerifiedOwner = teacherMode && (!displayPreview?.owner_uid || displayPreview?.owner_uid === profileId);

  const scheduledOrJoinedAttempts = attempts.filter(
    (a) => a.status === 'joined' || a.status === 'in_progress',
  );
  const completedAttempts = attempts.filter((a) => a.status === 'submitted');

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">{teacherMode ? 'PRACTICE MODE' : 'YOUR STUDENT SPACE'}</div>
          <h1>{teacherMode ? 'Practice a paper' : 'What are you working on?'}</h1>
          <p>
            {teacherMode
              ? 'Choose one of your open papers or use a code shared by a peer.'
              : 'Open a joined assessment, watch scheduled countdowns, enter a code, or visit Study Lab.'}
          </p>
        </div>
      </div>
      {attemptsError && (
        <Notice tone="error" onClose={() => setAttemptsError('')}>
          <span>{attemptsError}</span>
          <Button type="button" variant="secondary" onClick={loadAttempts}>
            <RefreshCw size={14} /> Retry
          </Button>
        </Notice>
      )}
      {attemptsLoading && attempts.length === 0 && (
        <section className="section-card attempt-skeleton-card" aria-hidden="true">
          {[0, 1, 2].map((index) => (
            <div className="attempt-skeleton-row" key={index}>
              <span className="skeleton-dot" />
              <div className="skeleton-lines">
                <span className="skeleton-line is-wide" />
                <span className="skeleton-line" />
              </div>
            </div>
          ))}
        </section>
      )}
      {!inSebKiosk && (
        <CoachDigestCard
          profileId={profileId}
          attempts={attempts}
          onStartAttempt={onStart}
          onResultsAttempt={onResults}
          onPracticeTopic={
            onPracticeConcept
              ? (subject, topic) => {
                  const rawBoard = String(
                    attempts.find((attempt) => attempt?.assessment?.board)?.assessment?.board || '',
                  );
                  const board = (['IB', 'Cambridge', 'CBSE', 'Universal'].includes(rawBoard)
                    ? rawBoard
                    : 'Universal') as CurriculumBoard;
                  onPracticeConcept({ subject, topic, board, rigor: 'balanced', weakSpots: [] });
                }
              : undefined
          }
        />
      )}
      {!inSebKiosk && (
        <StudyVaultNudgeCard
          workspace={workspace}
          onOpenResources={onOpenResources}
          refreshTrigger={refreshTrigger}
        />
      )}
      {!inSebKiosk && (
        <MyTrailPanel
          studentId={profileId}
          attempts={attempts}
          onOpenCodeLobby={openCodeLobby}
          onResumeAttempt={onStart}
          onOpenResults={onResults}
          onOpenPractice={onOpenPractice}
          onTriggerTutorPrompt={onRequestTutorHint}
        />
      )}
      <div className="student-home-grid">
        <section className={'section-card code-entry-card ' + (teacherMode ? 'practice-entry-card' : '')}>
          {!displayPreview ? (
            <>
              <div className="code-entry-icon">
                <FilePlus2 size={20} />
              </div>
              <div className="eyebrow">{teacherMode ? 'PRACTISE A PAPER' : 'JOIN AN ASSESSMENT'}</div>
              <h2>{teacherMode ? 'Use a paper code' : 'Have a code?'}</h2>
              <p>
                {teacherMode
                  ? 'Choose Practice on one of your open papers, or enter a peer’s code here.'
                  : 'Enter your assessment code once (try TEA2026 in demo mode) to add it to your tests and view live timing.'}
              </p>
              <form className="code-form" onSubmit={lookup}>
                <input
                  className="code-input"
                  maxLength={12}
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value.toUpperCase());
                    setPreview(null);
                    setSebBlockedInfo(null);
                  }}
                  placeholder="ENTER CODE"
                  aria-label="Assessment code"
                />
                <Button disabled={busy || !code.trim()}>
                  {busy ? 'Checking…' : 'Continue'} <ArrowRight size={16} />
                </Button>
              </form>
              {notice && <Notice onClose={() => setNotice('')}>{notice}</Notice>}
            </>
          ) : (
            <div className="test-joined-lobby" data-testid="test-joined-lobby">
              <div className="test-joined-hourglass" aria-hidden="true">
                <Hourglass size={22} />
              </div>
              <h2>Test joined</h2>
              <p className="test-joined-subtitle">
                {displayPreview.delivery_mode === 'seb' && !insideSebSession && !workspace.isDemo
                  ? sebTestingBypass
                    ? 'Testing Mode is enabled by your teacher — you can start directly in this browser or launch Safe Exam Browser.'
                    : "This is a lockdown test. Click Start in SEB when you're ready."
                  : displayPreview.delivery_mode === 'seb' && insideSebSession
                    ? "Safe Exam Browser session verified. Click Begin assessment when you're ready."
                    : displayPreview.delivery_mode === 'focus'
                      ? 'Papertrail Lockdown will start in full screen. Leaving the window is logged and counts toward your exit limit.'
                      : displayPreview.sealed
                        ? 'This paper is sealed by your teacher. Questions, marks and instructions unlock only after you click Begin assessment.'
                        : displayPreview.is_scheduled_locked
                      ? 'This scheduled assessment is locked until the start time reaches 00:00:00.'
                      : "Your assessment is ready. Click Begin assessment when you're ready."}
              </p>

              <div className="test-joined-card">
                <span className="test-joined-eyebrow">ASSESSMENT DETAILS</span>
                <h3 className="test-joined-title">{displayPreview.title}</h3>
                <div className="test-joined-submeta">
                  {[
                    displayPreview.code,
                    displayPreview.ib_programme || 'Assessment',
                    displayPreview.exam_stakes,
                    Number(displayPreview.weight_percent ?? 100) !== 100
                      ? `Term weight ${displayPreview.weight_percent}%`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>

                <dl className="test-joined-table">
                  <div>
                    <dt>Name</dt>
                    <dd>{studentName || 'Student'}</dd>
                  </div>
                  <div>
                    <dt>Subject</dt>
                    <dd>{displayPreview.subject || displayPreview.subject_name || 'General'}</dd>
                  </div>
                  <div>
                    <dt>Grade</dt>
                    <dd>{displayPreview.grade || displayPreview.ib_programme || 'Standard'}</dd>
                  </div>
                  <div>
                    <dt>Duration</dt>
                    <dd>
                      {Number(displayPreview.duration_minutes) === 0
                        ? 'No time limit'
                        : `${displayPreview.duration_minutes}m`}
                    </dd>
                  </div>
                  {displayPreview.scheduled_start_at && (
                    <div>
                      <dt>Time</dt>
                      <dd>
                        {displayPreview.is_scheduled_locked ? (
                          <span className="test-joined-countdown" data-testid="scheduled-countdown">
                            Starts in {formatCountdownHms(displayPreview.starts_in_seconds)}
                          </span>
                        ) : (
                          <span className="test-joined-countdown open">Open now</span>
                        )}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt>Questions</dt>
                    <dd>
                      {displayPreview.questions_concealed ? (
                        <span className="muted">Hidden until start</span>
                      ) : (
                        `${displayPreview.question_count ?? 0} Qs`
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Points</dt>
                    <dd>
                      {displayPreview.questions_concealed ? (
                        <span className="muted">Hidden until start</span>
                      ) : (
                        `${displayPreview.total_marks ?? 0} pts`
                      )}
                    </dd>
                  </div>
                </dl>

                {!displayPreview.questions_concealed && displayPreview.instructions && (
                  <div className="test-joined-instructions">
                    <strong>Instructions</strong>
                    <p>{displayPreview.instructions}</p>
                  </div>
                )}
              </div>

              {notice && !sebBlockedInfo && <Notice onClose={() => setNotice('')}>{notice}</Notice>}

              {sebBlockedInfo && (
                <div className="seb-recovery-card pt-animate-in" role="alert">
                  {sebBlockedInfo.reason || sebBlockedInfo.debug ? (
                    <SebDiagnosticTable
                      assessmentCode={sebBlockedInfo.code}
                      reason={sebBlockedInfo.reason}
                      configPath={sebBlockedInfo.sebConfigUrl}
                      debug={sebBlockedInfo.debug}
                      canEnableTestingBypass={Boolean(teacherMode)}
                      onEnableTestingBypass={async () => {
                        let headers: Record<string, string> = { 'Content-Type': 'application/json' };
                        try {
                          headers = await getCloudHeaders();
                        } catch {}
                        const resp = await fetch('/api/seb/testing-bypass', {
                          method: 'POST',
                          headers,
                          body: JSON.stringify({ code: sebBlockedInfo.code, enabled: true }),
                        });
                        if (!resp.ok) {
                          const err = await resp.json().catch(() => ({}));
                          setNotice(err?.error || 'Could not enable Teacher Bypass. Toggle it from Teacher Settings.');
                          return;
                        }
                        setSebTestingBypass(true);
                        setSebBlockedInfo(null);
                        setNotice('');
                        await start(false);
                      }}
                    />
                  ) : (
                    <>
                      <div className="eyebrow">
                        <ShieldAlert size={13} /> SAFE EXAM BROWSER LAUNCH
                      </div>
                      <p>
                        Launching Safe Exam Browser with auto-saved student &amp; test codes. If SEB did not open
                        automatically, download the exam <code>.seb</code> file below and open it.
                      </p>
                    </>
                  )}
                  {!insideSebSession && (
                    <div className="seb-actions">
                      <a
                        className="button primary"
                        href={buildSebLaunchUrl(`${window.location.origin}${sebBlockedInfo.sebConfigUrl}`)}
                      >
                        <ShieldCheck size={14} /> Open in SEB
                      </a>
                      <a
                        className="button secondary"
                        href={`${sebBlockedInfo.sebConfigUrl}${sebBlockedInfo.sebConfigUrl.includes('?') ? '&' : '?'}origin=${encodeURIComponent(window.location.origin)}`}
                        download={`Papertrail_${sebBlockedInfo.code}.seb`}
                      >
                        <Download size={14} /> Download .seb file
                      </a>
                    </div>
                  )}
                </div>
              )}

              <div className="test-joined-actions">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setPreview(null);
                    setSebBlockedInfo(null);
                    setNotice('');
                    setRulesOpen(false);
                  }}
                >
                  <ArrowLeft size={14} /> Back to Home
                </Button>
                {displayPreview.delivery_mode === 'seb' && !workspace.isDemo && !insideSebSession && !sebTestingBypass ? (
                  sebTicketInfo && sebTicketInfo.testCode === activeCode && !displayPreview.is_scheduled_locked ? (
                    <a
                      className="button primary"
                      href={sebTicketInfo.launchUrl}
                      onClick={() => {
                        setSebBlockedInfo({ code: activeCode, sebConfigUrl: sebTicketInfo.configPath });
                        workspace.joinAttempt(activeCode).catch(() => {});
                      }}
                    >
                      <ShieldCheck size={15} /> Start in SEB
                    </a>
                  ) : (
                    <Button
                      type="button"
                      disabled={busy || sebLaunching || displayPreview.is_scheduled_locked}
                      onClick={launchInSeb}
                    >
                      {displayPreview.is_scheduled_locked
                        ? 'Locked until start'
                        : sebLaunching
                          ? 'Preparing SEB…'
                          : 'Start in SEB'}
                    </Button>
                  )
                ) : (
                  <Button
                    type="button"
                    disabled={busy || displayPreview.is_scheduled_locked}
                    onClick={() => start(false)}
                  >
                    {displayPreview.is_scheduled_locked
                      ? 'Locked until start'
                      : sebTestingBypass && !insideSebSession
                        ? 'Begin (Testing mode)'
                        : 'Begin assessment'}{' '}
                    <ArrowRight size={15} />
                  </Button>
                )}
                <button
                  type="button"
                  className={'test-joined-help-btn ' + (rulesOpen ? 'active' : '')}
                  aria-label="Exam integrity rules and options"
                  aria-expanded={rulesOpen}
                  onClick={() => setRulesOpen((open) => !open)}
                >
                  <HelpCircle size={17} />
                </button>
              </div>

              {displayPreview.delivery_mode === 'seb' &&
                !workspace.isDemo &&
                !insideSebSession &&
                sebTicketInfo &&
                sebTicketInfo.testCode === activeCode && (
                  <p className="muted seb-ticket-ready-note" style={{ margin: '8px 0 0', fontSize: 12 }}>
                    <ShieldCheck size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />
                    Auto-saved on backend · Student <strong>{sebTicketInfo.studentCode}</strong> · Test{' '}
                    <strong>{sebTicketInfo.testCode}</strong> ·{' '}
                    <a
                      href={`${sebTicketInfo.configPath}${sebTicketInfo.configPath.includes('?') ? '&' : '?'}origin=${encodeURIComponent(window.location.origin)}`}
                      download={`Papertrail_${sebTicketInfo.testCode}.seb`}
                    >
                      Download .seb fallback
                    </a>
                  </p>
                )}

              {isVerifiedOwner && (
                <Button
                  type="button"
                  variant="secondary"
                  className="full-width"
                  style={{ marginTop: 8 }}
                  onClick={() => start(true)}
                  disabled={busy}
                >
                  <ShieldCheck size={15} /> Owner Chrome Preview (Test as Paper Author)
                </Button>
              )}

              {rulesOpen && (
                <div className="honor-briefing-box" style={{ textAlign: 'left', marginTop: 10 }}>
                  <strong>Exam Window &amp; Integrity Rules</strong>
                  <span>
                    {displayPreview.focus_lock_enabled !== false
                      ? `Leaving the exam window is recorded and locks after ${displayPreview.max_focus_warnings ?? 3} exits until unlocked by your teacher.`
                      : 'Focus activity is monitored during your session.'}{' '}
                    {displayPreview.block_clipboard !== false ? 'Copy/paste and developer shortcuts are disabled.' : ''}
                  </span>
                  {displayPreview.delivery_mode === 'seb' && !workspace.isDemo && sebConfigPath && (
                    <div className="seb-actions" style={{ marginTop: 6 }}>
                      <a className="button secondary small" href={sebConfigPath} download={`${activeCode || 'exam'}.seb`}>
                        <Download size={13} /> Download .seb config
                      </a>
                    </div>
                  )}
                  {displayPreview.delivery_mode === 'external' && safeLockdownUrl(displayPreview.lockdown_url || '') && (
                    <a
                      className="lockdown-launch-link"
                      href={safeLockdownUrl(displayPreview.lockdown_url)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <ExternalLink size={14} /> Open in lockdown app
                    </a>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
        <section className="section-card student-privacy-card">
          <div className="privacy-icon">
            <ShieldCheck size={20} />
          </div>
          <h2>{teacherMode ? 'Practice, then mark' : 'Your answers stay private'}</h2>
          <p>
            {teacherMode
              ? 'Submit your attempt, switch back to the teacher workspace, and grade it question by question. Your student view only shows published results.'
              : 'Your responses stay hidden after submitting until your teacher reviews and publishes results.'}
          </p>
          <div className="privacy-steps">
            <span>
              <i>1</i> Join once &amp; review timing
            </span>
            <span>
              <i>2</i> Attempt with auto-save
            </span>
            <span>
              <i>3</i> {teacherMode ? 'Return and grade' : 'Check results when published'}
            </span>
          </div>
        </section>
      </div>

      {scheduledOrJoinedAttempts.length > 0 && (
        <section className="section-card recent-attempts" data-testid="student-joined-tests">
          <div className="section-heading">
            <div>
              <h2>Your Tests &amp; Scheduled Assessments</h2>
              <p>Tests you have joined appear here naturally — click Open Lobby to watch countdowns or launch.</p>
            </div>
          </div>
          <div className="submission-list">
            {scheduledOrJoinedAttempts.map((attempt) => {
              const paper = attempt.assessment || {};
              const startAtMs = paper.scheduled_start_at ? new Date(paper.scheduled_start_at).getTime() : NaN;
              const isFutureScheduled = Number.isFinite(startAtMs) && startAtMs > nowMs;
              const secsToStart = isFutureScheduled ? Math.ceil((startAtMs - nowMs) / 1000) : 0;
              const lifecycle = computeAttemptLifecycleState(attempt, nowMs);
              return (
                <div className="submission-row" key={attempt.id}>
                  <div className="paper-mark">
                    <BookOpen size={16} />
                  </div>
                  <div className="submission-copy">
                    <strong>{paper.title || 'Assessment'}</strong>
                    <span>
                      {paper.code ? `${paper.code} · ` : ''}
                      {paper.duration_minutes ? `${paper.duration_minutes}m · ` : ''}
                      {isFutureScheduled
                        ? `Starts in ${formatCountdownHms(secsToStart)}`
                        : attempt.status === 'joined'
                          ? 'Joined — ready in lobby'
                          : 'Started ' + new Date(attempt.started_at).toLocaleString()}
                    </span>
                  </div>
                  <StatusLabel status={lifecycle} />
                  {attempt.status === 'joined' && paper.code ? (
                    <Button variant="secondary" onClick={() => openCodeLobby(paper.code)}>
                      Open Lobby <ArrowRight size={14} />
                    </Button>
                  ) : attempt.status === 'in_progress' && paper.resume_allowed !== false ? (
                    <Button variant="secondary" onClick={() => onStart(attempt)}>
                      {lifecycle === 'time_up' ? 'View frozen paper' : 'Resume'}
                    </Button>
                  ) : (
                    <span className="muted small-note">Resume disabled by teacher</span>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="section-card student-readiness-card" data-testid="student-readiness-summary">
        <div className="section-heading">
          <div>
            <h2>Readiness snapshot</h2>
            <p>My space keeps the highlights; full history and graded reviews live in My attempts.</p>
          </div>
          <Button variant="secondary" onClick={() => onOpenAttempts?.()}>
            Open My attempts <ArrowRight size={14} />
          </Button>
        </div>
        <div className="readiness-metrics">
          <div className="readiness-metric is-live">
            <strong>{scheduledOrJoinedAttempts.filter((a) => a.status === 'in_progress').length}</strong>
            <span>In progress</span>
          </div>
          <div className="readiness-metric">
            <strong>{scheduledOrJoinedAttempts.filter((a) => a.status === 'joined').length}</strong>
            <span>Joined lobbies</span>
          </div>
          <div className="readiness-metric">
            <strong>{completedAttempts.length}</strong>
            <span>Submitted</span>
          </div>
          <div className="readiness-metric">
            <strong>{completedAttempts.filter((a) => a.scores_visible && a.score_percent != null).length}</strong>
            <span>Graded reviews</span>
          </div>
        </div>
      </section>

      {!inSebKiosk && (
        <FocusCheckInWidget
          studentId={profileId}
          onTriggerAiPrompt={
            onRequestTutorHint
              ? (prompt, contextOverride) => onRequestTutorHint({ prompt, contextOverride })
              : undefined
          }
        />
      )}

      {!inSebKiosk && <SubjectTrendsWidget attempts={attempts} studentId={profileId} />}

      <AttemptDiagnosticsModal
        workspace={workspace}
        attemptId={diagnosticsTarget?.id || null}
        titleFallback={diagnosticsTarget?.title}
        onClose={() => setDiagnosticsTarget(null)}
        onPracticeConcept={onPracticeConcept}
      />
    </div>
  );
}

function MyAttempts({
  workspace,
  onResume,
  onResults,
  onOpenCode,
  onPracticeConcept,
  refreshTrigger = 0,
}: {
  workspace: WorkspaceClient;
  onResume: (attempt: any) => void;
  onResults: (attempt: any) => void;
  onOpenCode?: (code: string) => void;
  onPracticeConcept?: (seed: {
    subject: string;
    topic: string;
    board: CurriculumBoard;
    rigor: 'crusher' | 'toughest' | 'rigorous' | 'balanced';
    weakSpots: any[];
  }) => void;
  refreshTrigger?: number;
}) {
  const [attempts, setAttempts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'in_progress' | 'joined' | 'submitted'>('in_progress');
  const [search, setSearch] = useState('');
  const [diagnosticsTarget, setDiagnosticsTarget] = useState<{ id: string; title?: string } | null>(null);
  const guardRef = useRef(createLatestRequestGuard());

  const load = useCallback(async () => {
    const guard = guardRef.current;
    const requestId = guard.begin();
    setLoading(true);
    setError('');
    try {
      const data = await workspace.listStudentAttempts();
      if (!guard.isCurrent(requestId)) return;
      setAttempts(data || []);
    } catch (err) {
      if (!guard.isCurrent(requestId)) return;
      setError(messageOf(err) || 'Could not load your attempts right now.');
    } finally {
      if (guard.isCurrent(requestId)) setLoading(false);
    }
  }, [workspace]);

  useEffect(() => {
    load();
  }, [load, refreshTrigger]);

  const visible = attempts.filter(
    (attempt) =>
      attempt.status === filter && (attempt.assessment?.title || '').toLowerCase().includes(search.trim().toLowerCase()),
  );

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">YOUR HISTORY</div>
          <h1>My attempts</h1>
          <p>Find a paper you are working on, open a joined lobby, or review one you submitted.</p>
        </div>
        <Button variant="secondary" onClick={load}>
          Refresh
        </Button>
      </div>
      {notice && <Notice onClose={() => setNotice('')}>{notice}</Notice>}
      {error && (
        <Notice tone="error" onClose={() => setError('')}>
          <span>{error}</span>
          <Button type="button" variant="secondary" onClick={load}>
            <RefreshCw size={14} /> Retry
          </Button>
        </Notice>
      )}
      <section className="section-card attempts-library">
        <div className="library-controls">
          <div className="library-search">
            <Search size={16} />
            <input
              aria-label="Search attempts"
              placeholder="Search papers"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div className="review-filters" role="group" aria-label="Filter attempts">
            <button
              type="button"
              className={filter === 'in_progress' ? 'selected' : ''}
              onClick={() => setFilter('in_progress')}
            >
              In progress <span>({attempts.filter((item) => item.status === 'in_progress').length})</span>
            </button>
            <button
              type="button"
              className={filter === 'joined' ? 'selected' : ''}
              onClick={() => setFilter('joined')}
            >
              Joined <span>({attempts.filter((item) => item.status === 'joined').length})</span>
            </button>
            <button
              type="button"
              className={filter === 'submitted' ? 'selected' : ''}
              onClick={() => setFilter('submitted')}
            >
              Submitted <span>({attempts.filter((item) => item.status === 'submitted').length})</span>
            </button>
          </div>
        </div>
        {loading ? (
          <div className="attempt-skeleton-card" aria-hidden="true">
            {[0, 1, 2, 3].map((index) => (
              <div className="attempt-skeleton-row" key={index}>
                <span className="skeleton-dot" />
                <div className="skeleton-lines">
                  <span className="skeleton-line is-wide" />
                  <span className="skeleton-line" />
                </div>
              </div>
            ))}
          </div>
        ) : visible.length ? (
          <div className="submission-list">
            {visible.map((attempt) => {
              const published =
                attempt.result_visibility_override === 'published' ||
                (attempt.result_visibility_override !== 'hidden' && attempt.assessment?.results_published);
              const canOpenResults = published || Boolean(attempt.peer_review_published);
              return (
                <div className="submission-row" key={attempt.id}>
                  <div className={'paper-mark ' + (attempt.status === 'submitted' ? 'is-completed' : '')}>
                    {attempt.status === 'submitted' ? (
                      <AnimatedCheckBadge variant="confirmed" size={18} />
                    ) : (
                      <BookOpen size={16} />
                    )}
                  </div>
                  <div className="submission-copy">
                    <strong>{attempt.assessment?.title || 'Assessment'}</strong>
                    <span>
                      {attempt.assessment?.topic ||
                        attempt.assessment?.grade ||
                        (attempt.assessment?.delivery_mode === 'external' ? 'Lockdown app available' : 'Practice paper')}{' '}
                      ·{' '}
                      {attempt.submitted_at
                        ? 'Submitted ' + new Date(attempt.submitted_at).toLocaleString()
                        : attempt.status === 'joined'
                          ? 'Joined lobby'
                          : 'Started ' + new Date(attempt.started_at).toLocaleString()}
                    </span>
                    {attempt.status === 'submitted' && attempt.scores_visible && attempt.score_percent != null && (
                      <span className="attempt-score-chip">
                        {Math.round(Number(attempt.score_percent))}%
                        {attempt.earned_marks != null && attempt.total_marks != null
                          ? ` · ${attempt.earned_marks}/${attempt.total_marks} marks`
                          : ''}
                      </span>
                    )}
                    {attempt.status === 'submitted' && (
                      <span
                        className={`return-visibility-chip ${
                          attempt.assessment?.results_published ? 'is-released' : 'is-held'
                        }`}
                      >
                        {attempt.assessment?.results_published
                          ? 'Results released'
                          : 'Results pending teacher release'}
                      </span>
                    )}
                  </div>
                  <StatusLabel status={computeAttemptLifecycleState(attempt)} />
                  {attempt.status === 'joined' && attempt.assessment?.code ? (
                    <Button variant="secondary" onClick={() => onOpenCode?.(attempt.assessment.code)}>
                      Open lobby
                    </Button>
                  ) : attempt.status === 'in_progress' && attempt.assessment?.resume_allowed !== false ? (
                    <Button variant="secondary" onClick={() => onResume(attempt)}>
                      {computeAttemptLifecycleState(attempt) === 'time_up' ? 'View frozen paper' : 'Resume'}
                    </Button>
                  ) : attempt.status === 'in_progress' ? (
                    <span className="muted small-note">Resume disabled by teacher</span>
                  ) : canOpenResults ? (
                    <Button variant="secondary" onClick={() => onResults(attempt)}>
                      {published ? 'Review graded paper' : 'View peer feedback'}
                    </Button>
                  ) : (
                    <div className="submission-row-actions">
                      <span className="muted small-note">Hidden until published</span>
                      <Button
                        variant="secondary"
                        onClick={() =>
                          setDiagnosticsTarget({ id: attempt.id, title: attempt.assessment?.title })
                        }
                      >
                        <Target size={14} /> Concept Diagnostics
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <Empty
            title={
              search
                ? 'No matching papers'
                : filter === 'in_progress'
                  ? 'No papers in progress'
                  : filter === 'joined'
                    ? 'No joined papers waiting'
                    : 'No submitted papers yet'
            }
            text={
              search
                ? 'Try another title or clear the search.'
                : filter === 'in_progress'
                  ? 'Enter a code from a teacher or peer to begin a paper.'
                  : filter === 'joined'
                    ? 'Join a scheduled or upcoming paper using its code to keep it ready here.'
                    : 'Submitted papers and published results will appear here.'
            }
          />
        )}
      </section>

      <AttemptDiagnosticsModal
        workspace={workspace}
        attemptId={diagnosticsTarget?.id || null}
        titleFallback={diagnosticsTarget?.title}
        onClose={() => setDiagnosticsTarget(null)}
        onPracticeConcept={onPracticeConcept}
      />
    </div>
  );
}

function ExamAttempt({
  workspace,
  attempt,
  studentId,
  studentName,
  isActive,
  teacherMode = false,
  onReturnTeacher,
  onSubmitted,
  onExit,
  onChangePalette,
  onRequestTutorHint,
  onPracticeConcept,
  autoStartExam = false,
}: {
  workspace: WorkspaceClient;
  attempt: any;
  studentId: string;
  studentName?: string;
  isActive: boolean;
  teacherMode?: boolean;
  autoStartExam?: boolean;
  onReturnTeacher?: () => void;
  onSubmitted?: () => void;
  onExit: () => void;
  onChangePalette?: (paletteId: string) => void;
  onRequestTutorHint?: (payload: {
    prompt: string;
    contextOverride: string;
    studentContext?: Record<string, unknown>;
  }) => void;
  onPracticeConcept?: (seed: {
    subject: string;
    topic: string;
    board: CurriculumBoard;
    rigor: 'crusher' | 'toughest' | 'rigorous' | 'balanced';
    weakSpots: any[];
  }) => void;
}) {
  const ownerPreview = Boolean(attempt.ownerPreview);
  const [assessment, setAssessment] = useState<any>(null);
  const [questions, setQuestions] = useState<any[]>([]);
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const {
    integrity: flightIntegrity,
    recordAnswerChange: recordFlightAnswer,
    recordPaste: recordFlightPaste,
    recordQuestionViewed: recordFlightQuestionView,
    recordSubmit: recordFlightSubmit,
    syncChain: syncFlightChain,
  } = useExamFlightRecorder({ sessionId: String(attempt?.id || '') });
  const keyboardInset = useVisualViewportInset();

  useEffect(() => {
    if (keyboardInset <= 0) return;
    const active = document.activeElement as HTMLElement | null;
    if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) {
      active.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [keyboardInset]);

  const [current, setCurrent] = useState(0);

  useEffect(() => {
    const active = questions[current];
    if (active?.id) recordFlightQuestionView(active.id);
  }, [current, questions, recordFlightQuestionView]);
  const [busy, setBusy] = useState(true);
  const [sebRecoveryUrl, setSebRecoveryUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [syncState, setSyncState] = useState('saved');
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [calcOpen, setCalcOpen] = useState(false);
  const [geoOpen, setGeoOpen] = useState(false);
  const [tutorMode, setTutorMode] = useState(false);
  const [hintCountByQ, setHintCountByQ] = useState<Record<string, number>>({});
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [displayOpen, setDisplayOpen] = useState(false);
  const keyRemapStorageKey = `papertrail.keyremap.${attempt.id}`;
  const keyAssistStorageKey = `papertrail.keyassist.${attempt.id}`;
  const [keyRemaps, setKeyRemaps] = useState<KeyRemapBinding[]>(() =>
    sanitizeBindings(readLocalJson(keyRemapStorageKey)),
  );
  const [keyAssistEnabled, setKeyAssistEnabled] = useState<boolean>(
    () => readLocalJson<boolean>(keyAssistStorageKey) !== false,
  );
  const [keyRemapperOpen, setKeyRemapperOpen] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [timeUpModalOpen, setTimeUpModalOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<ExamMessageRecord[]>([]);
  const [lastSeenChatCount, setLastSeenChatCount] = useState(0);
  const [chatInput, setChatInput] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [chatError, setChatError] = useState('');
  const [soundMuted, setSoundMuted] = useState(false);
  const [timedAlert, setTimedAlert] = useState<string>('');
  const [focusLossCount, setFocusLossCount] = useState(Number(attempt.focus_loss_count || 0));
  const [focusLossPardoned, setFocusLossPardoned] = useState(Number(attempt.focus_loss_pardoned || 0));
  const [awaySeconds, setAwaySeconds] = useState(Number(attempt.focus_away_seconds || 0));
  const [proctorLocked, setProctorLocked] = useState(Boolean(attempt.proctor_locked));
  const [unlockChecking, setUnlockChecking] = useState(false);
  const [interruptionOverlay, setInterruptionOverlay] = useState<{
    lastAwaySeconds: number;
    totalExits: number;
    locked: boolean;
  } | null>(null);
  const [displayPrefs, setDisplayPrefs] = useState(() => {
    const local = readLocalJson<any>(displayPreferencesKey(studentId || attempt.student_id)) || {};
    return {
      ...DISPLAY_DEFAULTS,
      ...local,
      palette: normalizePalette(local.palette),
    };
  });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [fullscreenUnsupported, setFullscreenUnsupported] = useState(false);
  const [lockdownDismissed, setLockdownDismissed] = useState(false);
  const wasFullscreenRef = useRef(false);
  const lockdownPolicy = useMemo(
    () =>
      resolveLockdownPolicy(assessment?.delivery_mode, {
        blockClipboard: assessment?.block_clipboard !== false,
        resumeAllowed: assessment?.resume_allowed !== false,
      }),
    [assessment?.delivery_mode, assessment?.block_clipboard, assessment?.resume_allowed],
  );
  const lockdownStatus = computeLockdownStatus({
    policy: lockdownPolicy,
    fullscreen: isFullscreen,
    activeStrikes: Math.max(0, focusLossCount - focusLossPardoned),
    maxStrikes: assessment?.max_focus_warnings ?? 3,
    submitted,
  });
  const [examStarted, setExamStarted] = useState(Boolean(autoStartExam));
  const [postSubmitDiagnosticsOpen, setPostSubmitDiagnosticsOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [endsAt, setEndsAt] = useState(attempt.ends_at);
  const [isPaused, setIsPaused] = useState(Boolean(attempt.is_paused));
  const [pausedRemainingSeconds, setPausedRemainingSeconds] = useState<number | null>(
    attempt.paused_remaining_seconds != null ? Number(attempt.paused_remaining_seconds) : null,
  );
  const [extraTime, setExtraTime] = useState(Number(attempt.extra_time_minutes || 0));
  const [serverOffsetMs, setServerOffsetMs] = useState<number>(0);
  const {
    summary: integritySummary,
    recordAnswerSnapshot,
    recordInputSample,
    recordPaste,
    noteRemappedKeystroke,
    flushIntegrityReport,
  } = useExamIntegrity({ attemptId: attempt.id, workspace, enabled: !ownerPreview });
  const keyRemap = useExamKeyRemap({
    remaps: keyRemaps,
    enabled: !submitted,
    assistEnabled: keyAssistEnabled && !submitted,
    onRemap: noteRemappedKeystroke,
    onOpenRemapper: () => setKeyRemapperOpen((open) => !open),
  });
  useEffect(() => {
    writeLocalJson(keyRemapStorageKey, keyRemaps);
  }, [keyRemapStorageKey, keyRemaps]);
  useEffect(() => {
    writeLocalJson(keyAssistStorageKey, keyAssistEnabled);
  }, [keyAssistStorageKey, keyAssistEnabled]);
  const [milestoneAnnouncement, setMilestoneAnnouncement] = useState<string>('');
  const prevTimerChipStateRef = useRef<TimerChipState | null>(null);
  const prevExtraTimeRef = useRef<number>(Number(attempt.extra_time_minutes || 0));
  const [lightboxMedia, setLightboxMedia] = useState<{ src: string; caption?: string } | null>(null);
  const [splitLayoutMode, setSplitLayoutMode] = useState<'auto' | 'split' | 'stack'>('auto');
  const [splitRatio, setSplitRatio] = useState(46);
  const splitDraggingRef = useRef(false);
  const splitShellRef = useRef<HTMLDivElement | null>(null);
  const [translateLang, setTranslateLang] = useState('es');
  const [translatedByQid, setTranslatedByQid] = useState<
    Record<string, { lang: string; text: string; busy?: boolean; error?: string }>
  >({});
  const [mathGuideOpen, setMathGuideOpen] = useState(false);
  const [coachHintsOpen, setCoachHintsOpen] = useState<Record<string, boolean>>({});
  const [flashcardsOpen, setFlashcardsOpen] = useState(false);
  const [flashcardsIdx, setFlashcardsIdx] = useState(0);
  const [flashcardFlipped, setFlashcardFlipped] = useState(false);
  const [flashcardsFilterPractice, setFlashcardsFilterPractice] = useState(false);
  const [practiceCardIds, setPracticeCardIds] = useState<Set<string>>(() => new Set());
  const [studentTrainingChoice, setStudentTrainingChoice] = useState<'pending' | 'saved' | 'dismissed'>('pending');

  const answersRef = useRef<Record<string, any>>({});
  const telemetryRef = useRef<Record<string, QuestionTelemetry>>({});
  const telemetryDirtyRef = useRef<Set<string>>(new Set());
  const hoverStartRef = useRef<Record<string, number>>({});
  const dirty = useRef<Set<string>>(new Set());
  const dirtyVersions = useRef<Record<string, number>>({});
  const versionCounter = useRef(0);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const savePromise = useRef<Promise<boolean> | null>(null);
  const saveDirtyRef = useRef<(() => Promise<boolean>) | null>(null);
  const persistDraftRef = useRef<((qId?: string) => void) | null>(null);
  const examScreenRef = useRef<HTMLDivElement | null>(null);
  const examDraftStoreRef = useRef(defaultExamDraftStore());
  const initialSavedDraftRef = useRef<ExamDraft | null>(examDraftStoreRef.current.read(attempt.id));
  const scrollTopRef = useRef(Number(initialSavedDraftRef.current?.scrollTop || 0));
  const loaded = useRef(false);
  const timeUpShownRef = useRef(false);
  const firedAlertsRef = useRef<Set<number>>(new Set());
  const awayStartedAtRef = useRef<number | null>(null);
  const lastClipboardLogRef = useRef<number>(0);

  useEffect(() => {
    const goOnline = () => {
      setIsOnline(true);
      if (dirty.current.size) saveDirtyRef.current?.();
    };
    const goOffline = () => {
      setIsOnline(false);
      if (dirty.current.size) setSyncState('offline');
    };
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    workspace
      .getExamBundle(attempt.id, attempt, ownerPreview)
      .then((bundle) => {
        if (!alive) return;
        const savedDraft = initialSavedDraftRef.current;
        setAssessment(bundle.assessment);
        const attemptQuestions = bundle.questions || [];
        setQuestions(attemptQuestions);
        const nextAnswers: Record<string, any> = {};
        const nextTelemetry: Record<string, QuestionTelemetry> = {};
        (bundle.responses || []).forEach((row: any) => {
          nextAnswers[row.question_id] = {
            answer: row.answer,
            flagged: row.flagged,
            confidence_wager: normalizeConfidenceWager(row.confidence_wager),
          };
          nextTelemetry[row.question_id] = normalizeQuestionTelemetry(row.telemetry);
        });
        const pendingIds = Array.isArray(savedDraft?.pendingQuestionIds) ? savedDraft.pendingQuestionIds : [];
        pendingIds.forEach((questionId: string) => {
          if (savedDraft?.answers?.[questionId]) nextAnswers[questionId] = savedDraft.answers[questionId];
        });
        answersRef.current = nextAnswers;
        telemetryRef.current = nextTelemetry;
        dirty.current = new Set(pendingIds);
        pendingIds.forEach((questionId: string) => {
          dirtyVersions.current[questionId] = versionCounter.current;
        });
        setAnswers(nextAnswers);
        const savedQuestion = attemptQuestions.findIndex((question: any) => question.id === savedDraft?.currentQuestionId);
        setCurrent(Math.max(0, savedQuestion));
        scrollTopRef.current = Number(savedDraft?.scrollTop || 0);
        const currentEnd = bundle.attempt?.ends_at || attempt.ends_at;
        setEndsAt(currentEnd);
        if ((bundle as any).server_now) {
          setServerOffsetMs(computeServerClockOffsetMs((bundle as any).server_now, Date.now()));
        }
        setIsPaused(Boolean(bundle.attempt?.is_paused));
        setPausedRemainingSeconds(
          bundle.attempt?.paused_remaining_seconds != null
            ? Number(bundle.attempt.paused_remaining_seconds)
            : null,
        );
        const initExtra = Number(bundle.attempt?.extra_time_minutes || attempt.extra_time_minutes || 0);
        setExtraTime(initExtra);
        prevExtraTimeRef.current = initExtra;
        const initFocusCount = Number(bundle.attempt?.focus_loss_count || 0);
        const initFocusPardoned = Number(bundle.attempt?.focus_loss_pardoned || 0);
        setFocusLossCount(initFocusCount);
        setFocusLossPardoned(initFocusPardoned);
        setAwaySeconds(Number(bundle.attempt?.focus_away_seconds || 0));
        const isLockedFromServer = computeProctorLockState({
          focusLockEnabled: bundle.assessment?.focus_lock_enabled !== false,
          maxFocusWarnings: bundle.assessment?.max_focus_warnings ?? 3,
          focusLossCount: initFocusCount,
          focusLossPardoned: initFocusPardoned,
          proctorLocked: Boolean(bundle.attempt?.proctor_locked),
        }).locked;
        setProctorLocked(isLockedFromServer);
        if (isLockedFromServer) {
          setInterruptionOverlay({
            lastAwaySeconds: 0,
            totalExits: initFocusCount,
            locked: true,
          });
        }
        setSubmitted(bundle.attempt?.status === 'submitted' || attempt.status === 'submitted');
        examDraftStoreRef.current.write(attempt.id, {
          currentQuestionId: savedDraft?.currentQuestionId || attemptQuestions[0]?.id || null,
          answers: nextAnswers,
          pendingQuestionIds: pendingIds,
          scrollTop: Number(savedDraft?.scrollTop || 0),
          updatedAt: new Date().toISOString(),
        });
        if (savedDraft?.currentQuestionId || pendingIds.length) {
          setNotice('Your last question and any unsent answers were restored on this device.');
        }
        if (pendingIds.length) setSyncState(navigator.onLine ? 'queued' : 'offline');
        loaded.current = true;
        setBusy(false);
      })
      .catch((error: any) => {
        if (alive) {
          if (error?.status === 403 || error?.sebConfigUrl) {
            setSebRecoveryUrl(error.sebConfigUrl || '');
          }
          setNotice(messageOf(error));
          setBusy(false);
        }
      });

    return () => {
      alive = false;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (scrollTimer.current) clearTimeout(scrollTimer.current);
      if (loaded.current && dirty.current.size) saveDirtyRef.current?.();
    };
  }, [attempt, workspace, ownerPreview]);

  const persistDraft = (currentQuestionId = questions[current]?.id) => {
    const stored = examDraftStoreRef.current.write(attempt.id, {
      currentQuestionId: currentQuestionId || null,
      answers: answersRef.current,
      pendingQuestionIds: Array.from(dirty.current),
      scrollTop: scrollTopRef.current,
      updatedAt: new Date().toISOString(),
    });
    if (!stored.ok) setNotice('This browser could not store a local recovery copy. Keep this page open while you work.');
  };
  persistDraftRef.current = persistDraft;

  const saveDirty = async (): Promise<boolean> => {
    if (savePromise.current) return savePromise.current;
    const ids = Array.from(dirty.current);
    if (!ids.length) return true;
    if (!navigator.onLine) {
      setSyncState('offline');
      return false;
    }
    const versions = Object.fromEntries(ids.map((questionId) => [questionId, dirtyVersions.current[questionId]]));
    const rows = ids.map((questionId) => ({
      question_id: questionId,
      answer: answersRef.current[questionId]?.answer ?? '',
      flagged: Boolean(answersRef.current[questionId]?.flagged),
      confidence_wager: normalizeConfidenceWager(answersRef.current[questionId]?.confidence_wager),
      telemetry: normalizeQuestionTelemetry(telemetryRef.current[questionId]),
    }));
    setSaving(true);
    setSyncState('saving');
    const task = (async () => {
      let saved = false;
      try {
        await workspace.saveExamResponses(attempt.id, rows, assessment?.delivery_mode === 'seb', ownerPreview);
        ids.forEach((questionId) => {
          if (dirtyVersions.current[questionId] === versions[questionId]) {
            dirty.current.delete(questionId);
            delete dirtyVersions.current[questionId];
          }
          telemetryDirtyRef.current.delete(questionId);
        });
        saved = true;
        setNotice('');
        setSyncState(dirty.current.size ? 'queued' : 'saved');
        persistDraftRef.current?.();
        return dirty.current.size === 0;
      } catch (error) {
        setNotice(
          'Autosave paused: ' +
            messageOf(error) +
            '. Your latest changes are stored on this device and will retry when the connection is available.',
        );
        setSyncState(navigator.onLine ? 'queued' : 'offline');
        persistDraftRef.current?.();
        return false;
      } finally {
        setSaving(false);
        savePromise.current = null;
        if (saved && dirty.current.size && !submitted) {
          saveTimer.current = setTimeout(() => saveDirtyRef.current?.(), 200);
        }
      }
    })();
    savePromise.current = task;
    return task;
  };
  saveDirtyRef.current = saveDirty;

  useEffect(() => {
    if (!loaded.current || submitted || dirty.current.size === 0) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => saveDirtyRef.current?.(), 1000);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [answers, submitted]);

  const lastIntegritySnapshotRef = useRef<string | null>(null);
  useEffect(() => {
    if (!loaded.current || submitted) return;
    const serialized = JSON.stringify(answersRef.current);
    const previous = lastIntegritySnapshotRef.current;
    if (previous != null) {
      const delta = serialized.length - previous.length;
      if (delta !== 0) recordInputSample(Math.max(0, delta), Math.max(0, -delta));
    }
    lastIntegritySnapshotRef.current = serialized;
    recordAnswerSnapshot(serialized);
  }, [answers, submitted, recordAnswerSnapshot, recordInputSample]);

  const flushTelemetryDirty = () => {
    telemetryDirtyRef.current.forEach((qId) => {
      if (!dirty.current.has(qId)) {
        versionCounter.current += 1;
        dirtyVersions.current[qId] = versionCounter.current;
        dirty.current.add(qId);
      }
    });
  };

  const executeSubmit = useCallback(
    async (automatic: boolean) => {
      if (submitted) return;
      setConfirmSubmitOpen(false);
      recordFlightSubmit();
      syncFlightChain();
      if (saveTimer.current) clearTimeout(saveTimer.current);
      // Commit active hover duration before submitting
      const activeQ = questions[current];
      if (activeQ && hoverStartRef.current[activeQ.id]) {
        const elapsed = Date.now() - hoverStartRef.current[activeQ.id];
        hoverStartRef.current[activeQ.id] = Date.now();
        if (elapsed > 0) {
          const prevTel = normalizeQuestionTelemetry(telemetryRef.current[activeQ.id]);
          telemetryRef.current[activeQ.id] = { ...prevTel, hoverMs: prevTel.hoverMs + elapsed };
          telemetryDirtyRef.current.add(activeQ.id);
        }
      }
      flushTelemetryDirty();
      const pendingItems = Array.from(dirty.current).map((questionId) => ({
        question_id: questionId,
        answer: answersRef.current[questionId]?.answer ?? '',
        flagged: Boolean(answersRef.current[questionId]?.flagged),
        confidence_wager: normalizeConfidenceWager(answersRef.current[questionId]?.confidence_wager),
        telemetry: normalizeQuestionTelemetry(telemetryRef.current[questionId]),
      }));
      await saveDirtyRef.current?.();
      await flushIntegrityReport();
      try {
        await workspace.submitAttempt(attempt.id, assessment?.delivery_mode === 'seb', ownerPreview, pendingItems);
        setSubmitted(true);
        onSubmitted?.();
        dirty.current.clear();
        telemetryDirtyRef.current.clear();
        removeLocalValue(attemptDraftKey(attempt.id));
        examDraftStoreRef.current.clear(attempt.id);
        const scopedAssessmentId = assessment?.id || attempt.assessment_id;
        if (scopedAssessmentId) {
          removeLocalValue(activeAttemptKey(studentId || attempt.student_id, scopedAssessmentId));
        }
        removeLocalValue(activeAttemptKey(studentId || attempt.student_id));
        setSyncState('saved');
        setNotice('Your paper was submitted successfully. Your responses will stay hidden until your teacher publishes results.');
      } catch (error) {
        setNotice(messageOf(error));
      }
    },
    [
      submitted,
      workspace,
      attempt.id,
      attempt.student_id,
      studentId,
      onSubmitted,
      assessment?.delivery_mode,
      ownerPreview,
      questions,
      current,
      recordFlightSubmit,
      syncFlightChain,
    ],
  );

  const isUntimed = isUntimedLimit(assessment?.duration_minutes, assessment?.is_untimed);

  const { seconds, timerState } = useExamTimer({
    endsAt,
    startedAt: attempt.started_at,
    limitMinutes: assessment?.duration_minutes ?? 60,
    isUntimed,
    extraTimeMinutes: extraTime,
    serverOffsetMs,
    isPaused,
    pausedRemainingSeconds,
    submitted,
    busy,
    onTimeExpire: () => {
      console.info('[ExamAttempt] Timer reached zero — forcing submission of current answers & Socratic threads.');
      void executeSubmit(true);
    },
  });

  useEffect(() => {
    if (busy || submitted) return;
    const prevState = prevTimerChipStateRef.current;
    const prevExtra = prevExtraTimeRef.current;
    const milestone = detectTimerMilestone(prevState, timerState.state, prevExtra, extraTime);
    prevTimerChipStateRef.current = timerState.state;
    prevExtraTimeRef.current = extraTime;
    if (milestone) {
      const text = milestoneAnnouncementText(milestone, Math.max(0, extraTime - prevExtra));
      setMilestoneAnnouncement(text);
      if (milestone === 'extended' && text) {
        setTimedAlert(text);
      }
    }
  }, [timerState.state, extraTime, busy, submitted]);

  useEffect(() => {
    if (busy) return;
    const intervalMs = submitted ? 6000 : proctorLocked || isPaused ? 2000 : 4000;
    const pollId = setInterval(async () => {
      try {
        const data = await workspace.getAttemptStatus(attempt.id);
        if (data) {
          if (submitted) {
            if (data.status === 'in_progress') {
              const info = resolveReturnedRevision({
                attemptStatus: data.status,
                endsAt: data.ends_at,
                report: (data as any).ai_report || null,
              });
              setEndsAt(data.ends_at);
              setIsPaused(Boolean(data.is_paused));
              setPausedRemainingSeconds(
                data.paused_remaining_seconds != null ? Number(data.paused_remaining_seconds) : null,
              );
              setTimeUpModalOpen(false);
              timeUpShownRef.current = false;
              firedAlertsRef.current.clear();
              setNotice(
                info.detail
                  ? `Your teacher returned this paper for revision: ${info.detail}`
                  : 'Your teacher returned this paper for revision. Your revision timer is running.',
              );
              setSubmitted(false);
            }
            return;
          }
          if (data.server_now) {
            setServerOffsetMs(computeServerClockOffsetMs(data.server_now, Date.now()));
          }
          const nextEndMs = new Date(data.ends_at).getTime();
          const wasTimeUp = timeUpShownRef.current;
          setEndsAt(data.ends_at);
          setIsPaused(Boolean(data.is_paused));
          setPausedRemainingSeconds(
            data.paused_remaining_seconds != null ? Number(data.paused_remaining_seconds) : null,
          );
          setExtraTime(Number(data.extra_time_minutes || 0));
          const serverCount = typeof data.focus_loss_count === 'number' ? Number(data.focus_loss_count) : focusLossCount;
          const serverPardoned =
            typeof data.focus_loss_pardoned === 'number' ? Number(data.focus_loss_pardoned) : focusLossPardoned;
          if (typeof data.focus_loss_count === 'number') setFocusLossCount(serverCount);
          if (typeof data.focus_loss_pardoned === 'number') setFocusLossPardoned(serverPardoned);
          if (typeof data.focus_away_seconds === 'number') setAwaySeconds(Number(data.focus_away_seconds));

          const serverLockState = computeProctorLockState({
            focusLockEnabled: assessment?.focus_lock_enabled !== false,
            maxFocusWarnings: assessment?.max_focus_warnings ?? 3,
            focusLossCount: serverCount,
            focusLossPardoned: serverPardoned,
            proctorLocked: Boolean(data.proctor_locked),
          });
          setProctorLocked(serverLockState.locked);
          if (!serverLockState.locked) {
            setInterruptionOverlay((prev) => (prev?.locked ? null : prev));
          } else {
            setInterruptionOverlay((prev) => ({
              lastAwaySeconds: prev?.lastAwaySeconds ?? 0,
              totalExits: serverCount,
              locked: true,
            }));
          }
          if (nextEndMs > Date.now() && !data.is_paused) {
            if (wasTimeUp) {
              timeUpShownRef.current = false;
              setTimeUpModalOpen(false);
              setNotice('Your teacher added extra time! Your paper is unfrozen.');
            }
          }
          if (data.status === 'submitted') setSubmitted(true);
        }
      } catch {}
    }, intervalMs);
    return () => clearInterval(pollId);
  }, [attempt.id, submitted, busy, proctorLocked, isPaused, assessment, focusLossCount, focusLossPardoned, workspace]);

  useEffect(() => {
    if (submitted || busy || !assessment) return;
    let alive = true;
    const isSeb = assessment.delivery_mode === 'seb';
    const loadMessages = async () => {
      try {
        const list = await workspace.listAttemptMessages(attempt.id, isSeb);
        if (alive) setChatMessages(list || []);
      } catch {}
    };
    loadMessages();
    const chatPollId = setInterval(loadMessages, 4000);
    return () => {
      alive = false;
      clearInterval(chatPollId);
    };
  }, [attempt.id, assessment, submitted, busy, workspace]);

  const sendExamMessage = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = chatInput.trim();
    if (!text || chatSending) return;
    setChatSending(true);
    setChatError('');
    try {
      const msg = await workspace.sendAttemptMessage(
        attempt.id,
        text,
        assessment?.delivery_mode === 'seb',
        'student',
        studentName || 'Student',
      );
      setChatMessages((prev) => [...prev, msg]);
      setChatInput('');
    } catch (error) {
      setChatError(messageOf(error) || 'Could not send message.');
    } finally {
      setChatSending(false);
    }
  };

  // Play subtle Web Audio chime on timed alert thresholds (10m, 5m, 2m, 60s)
  const playTimedAlertChime = useCallback(() => {
    if (soundMuted) return;
    try {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.36);
    } catch {}
  }, [soundMuted]);

  useEffect(() => {
    if (busy || submitted || isUntimed || seconds <= 0) return;
    for (const threshold of TIMED_ALERT_THRESHOLDS) {
      if (seconds <= threshold && !firedAlertsRef.current.has(threshold)) {
        firedAlertsRef.current.add(threshold);
        const label =
          threshold >= 60
            ? `${Math.round(threshold / 60)} minute${threshold === 60 ? '' : 's'} remaining`
            : `${threshold} seconds remaining`;
        setTimedAlert(label);
        playTimedAlertChime();
        break;
      }
    }
  }, [seconds, busy, submitted, playTimedAlertChime]);

  useEffect(() => {
    if (chatOpen) setLastSeenChatCount(chatMessages.length);
  }, [chatOpen, chatMessages.length]);

  // Real Focus-Loss Proctoring & Anti-Cheat Clipboard Guard
  useEffect(() => {
    if (busy || submitted || !loaded.current || ownerPreview || !assessment) return;

    const recordFocusExit = async (reason: string) => {
      const awaySec = awayStartedAtRef.current
        ? Math.max(1, Math.round((Date.now() - awayStartedAtRef.current) / 1000))
        : 1;
      awayStartedAtRef.current = null;
      try {
        const res = await workspace.logProctorEvent(attempt.id, {
          event_type: 'focus_lost',
          duration_seconds: awaySec,
          detail: reason,
        });
        const nextCount = Number(res?.attempt?.focus_loss_count ?? 1);
        const nextPardoned = Number(res?.attempt?.focus_loss_pardoned ?? focusLossPardoned);
        const nextAway = Number(res?.attempt?.focus_away_seconds ?? awaySec);
        const lockCalc = computeProctorLockState({
          focusLockEnabled: assessment.focus_lock_enabled !== false,
          maxFocusWarnings: assessment.max_focus_warnings ?? 3,
          focusLossCount: nextCount,
          focusLossPardoned: nextPardoned,
          proctorLocked: Boolean(res?.locked || res?.attempt?.proctor_locked),
        });
        setFocusLossCount((prev) => Math.max(prev + 1, nextCount));
        setFocusLossPardoned(nextPardoned);
        setAwaySeconds((prev) => Math.max(prev + awaySec, nextAway));
        setProctorLocked(lockCalc.locked);
        setInterruptionOverlay({
          lastAwaySeconds: awaySec,
          totalExits: nextCount,
          locked: lockCalc.locked,
        });
      } catch {
        setFocusLossCount((prev) => {
          const nextCount = prev + 1;
          const lockCalc = computeProctorLockState({
            focusLockEnabled: assessment.focus_lock_enabled !== false,
            maxFocusWarnings: assessment.max_focus_warnings ?? 3,
            focusLossCount: nextCount,
            focusLossPardoned,
            proctorLocked: false,
          });
          setProctorLocked(lockCalc.locked);
          setInterruptionOverlay({
            lastAwaySeconds: awaySec,
            totalExits: nextCount,
            locked: lockCalc.locked,
          });
          return nextCount;
        });
        setAwaySeconds((prev) => prev + awaySec);
      }
    };

    const flush = () => {
      if (dirty.current.size) saveDirtyRef.current?.();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (!awayStartedAtRef.current) awayStartedAtRef.current = Date.now();
        persistDraftRef.current?.();
        flush();
      } else {
        if (awayStartedAtRef.current) {
          recordFocusExit('Tab switched or window hidden');
        }
        if (navigator.onLine) flush();
      }
    };
    const onWindowBlur = () => {
      if (!awayStartedAtRef.current) awayStartedAtRef.current = Date.now();
    };
    const onWindowFocus = () => {
      if (awayStartedAtRef.current && document.visibilityState === 'visible') {
        recordFocusExit('Browser window lost focus');
      }
    };
    const onOnline = () => flush();
    const onOffline = () => {
      if (dirty.current.size) setSyncState('offline');
    };
    const onManualFlush = () => {
      persistDraftRef.current?.();
      flush();
    };

    const clipboardBlocked = assessment.block_clipboard !== false;
    const logClipboardBlock = (type: string, detail: string) => {
      const now = Date.now();
      if (now - lastClipboardLogRef.current < 5000) return;
      lastClipboardLogRef.current = now;
      workspace.logProctorEvent(attempt.id, { event_type: type, duration_seconds: 0, detail }).catch(() => {});
    };
    const onClipboardEvent = (e: ClipboardEvent) => {
      const pastedChars = e.type === 'paste' ? String(e.clipboardData?.getData('text') || '').length : 0;
      if (pastedChars > 0) recordPaste(pastedChars);
      if (!clipboardBlocked) return;
      e.preventDefault();
      setNotice('Copy, cut, and paste are disabled during this proctored exam.');
      logClipboardBlock('clipboard_blocked', `Blocked ${e.type} action`);
    };
    const onContextMenu = (e: MouseEvent) => {
      if (!clipboardBlocked) return;
      e.preventDefault();
    };
    const onDevtoolsKey = (e: KeyboardEvent) => {
      if (!clipboardBlocked) return;
      const key = e.key.toLowerCase();
      if (
        e.key === 'F12' ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && ['i', 'j', 'c'].includes(key)) ||
        ((e.ctrlKey || e.metaKey) && key === 'u')
      ) {
        e.preventDefault();
        logClipboardBlock('devtools_shortcut_blocked', `Blocked shortcut ${e.key}`);
      }
    };
    const onLockdownKey = (e: KeyboardEvent) => {
      const reason = blockedLockdownShortcut(e, lockdownPolicy);
      if (!reason) return;
      e.preventDefault();
      setNotice(reason);
      logClipboardBlock('lockdown_shortcut_blocked', `Blocked ${e.key}`);
    };
    const onLockdownFullscreenExit = (event: Event) => {
      const reason =
        (event as CustomEvent<{ reason?: string }>)?.detail?.reason ||
        'Exited full screen during lockdown';
      recordFocusExit(reason);
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('pagehide', onManualFlush);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('papertrail:flush-attempt', onManualFlush);
    document.addEventListener('copy', onClipboardEvent);
    document.addEventListener('cut', onClipboardEvent);
    document.addEventListener('paste', onClipboardEvent);
    document.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('keydown', onDevtoolsKey);
    window.addEventListener('keydown', onLockdownKey);
    window.addEventListener('papertrail:lockdown-focus-exit', onLockdownFullscreenExit);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('pagehide', onManualFlush);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('papertrail:flush-attempt', onManualFlush);
      document.removeEventListener('copy', onClipboardEvent);
      document.removeEventListener('cut', onClipboardEvent);
      document.removeEventListener('paste', onClipboardEvent);
      document.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onDevtoolsKey);
      window.removeEventListener('keydown', onLockdownKey);
      window.removeEventListener('papertrail:lockdown-focus-exit', onLockdownFullscreenExit);
    };
  }, [busy, submitted, isActive, ownerPreview, assessment, attempt.id, workspace, lockdownPolicy]);

  useEffect(() => {
    if (!busy && examScreenRef.current) examScreenRef.current.scrollTop = scrollTopRef.current;
  }, [busy]);

  useEffect(() => {
    if (busy || submitted || !dirty.current.size || !navigator.onLine) return;
    const retryId = setInterval(() => saveDirtyRef.current?.(), 1000);
    return () => clearInterval(retryId);
  }, [answers, busy, submitted, syncState]);

  useEffect(() => {
    saveDisplayPreferences(studentId || attempt.student_id, displayPrefs);
  }, [displayPrefs, studentId, attempt.student_id]);

  useEffect(() => {
    const onFullscreenChange = () => {
      const next = Boolean(document.fullscreenElement);
      setIsFullscreen(next);
      if (next) {
        wasFullscreenRef.current = true;
        setLockdownDismissed(false);
        setFullscreenUnsupported(false);
        return;
      }
      if (wasFullscreenRef.current) {
        wasFullscreenRef.current = false;
        if (lockdownPolicy.enabled && !submitted) {
          setLockdownDismissed(false);
          window.dispatchEvent(
            new CustomEvent('papertrail:lockdown-focus-exit', {
              detail: { reason: 'Exited full screen during lockdown' },
            }),
          );
        }
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, [lockdownPolicy.enabled, submitted]);

  useEffect(() => {
    if (!lockdownPolicy.guardUnload || submitted) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [lockdownPolicy.guardUnload, submitted]);

  const enterLockdownFullscreen = async () => {
    try {
      await examScreenRef.current?.requestFullscreen?.();
      setFullscreenUnsupported(false);
      setLockdownDismissed(false);
    } catch {
      setFullscreenUnsupported(true);
      setNotice('Full screen was blocked. Continue in focused mode or ask your invigilator.');
    }
  };

  const toggleFullscreen = async () => {
    try {
      if (lockdownPolicy.enabled) {
        if (!document.fullscreenElement) await enterLockdownFullscreen();
        return;
      }
      if (document.fullscreenElement) await document.exitFullscreen();
      else await examScreenRef.current?.requestFullscreen?.();
    } catch {
      setNotice('Full screen is unavailable in this browser. You can keep using the focused exam page.');
    }
  };

  const setCurrentQuestion = (index: number) => {
    const prevQ = questions[current];
    if (prevQ && hoverStartRef.current[prevQ.id]) {
      const elapsed = Date.now() - hoverStartRef.current[prevQ.id];
      delete hoverStartRef.current[prevQ.id];
      if (elapsed > 0) {
        const prevTel = normalizeQuestionTelemetry(telemetryRef.current[prevQ.id]);
        telemetryRef.current[prevQ.id] = { ...prevTel, hoverMs: prevTel.hoverMs + elapsed };
        telemetryDirtyRef.current.add(prevQ.id);
      }
    }
    flushTelemetryDirty();
    const safeIndex = Math.max(0, Math.min(questions.length - 1, index));
    setCurrent(safeIndex);
    scrollTopRef.current = 0;
    if (examScreenRef.current) examScreenRef.current.scrollTop = 0;
    persistDraftRef.current?.(questions[safeIndex]?.id);
    if (dirty.current.size) saveDirtyRef.current?.();
  };

  const hasPreviousQuestion = questions.slice(0, current).some(isAnswerableQuestion);
  const hasNextQuestion = questions.slice(current + 1).some(isAnswerableQuestion);
  const stepQuestion = (direction: 1 | -1) => {
    let index = current + direction;
    while (index >= 0 && index < questions.length && !isAnswerableQuestion(questions[index])) {
      index += direction;
    }
    if (index >= 0 && index < questions.length) setCurrentQuestion(index);
  };

  useEffect(() => {
    if (!questions.length || isAnswerableQuestion(questions[current])) return;
    const forward = questions.findIndex((q, index) => index > current && isAnswerableQuestion(q));
    const first = questions.findIndex(isAnswerableQuestion);
    const target = forward >= 0 ? forward : first;
    if (target >= 0 && target !== current) setCurrentQuestion(target);
  }, [questions, current]);

  const isProctorBlocked =
    !ownerPreview &&
    (proctorLocked ||
      computeProctorLockState({
        focusLockEnabled: assessment?.focus_lock_enabled !== false,
        maxFocusWarnings: assessment?.max_focus_warnings ?? 3,
        focusLossCount,
        focusLossPardoned,
        proctorLocked,
      }).locked);

  const isFrozen = isPaused || (!isUntimed && seconds <= 0 && !submitted) || isProctorBlocked;

  // Panic & Hesitation telemetry: track active dwell seconds per gradable question without forcing re-renders
  useEffect(() => {
    if (busy || submitted || isFrozen || !isActive) return;
    const activeQ = questions[current];
    if (!activeQ || !isGradableQuestion(activeQ)) return;
    const tickId = setInterval(() => {
      const prevTel = normalizeQuestionTelemetry(telemetryRef.current[activeQ.id]);
      telemetryRef.current[activeQ.id] = { ...prevTel, focusMs: prevTel.focusMs + 1000 };
      telemetryDirtyRef.current.add(activeQ.id);
    }, 1000);
    return () => clearInterval(tickId);
  }, [busy, submitted, isFrozen, isActive, current, questions]);

  const recordBackspace = (questionId: string) => {
    if (isFrozen) return;
    const prevTel = normalizeQuestionTelemetry(telemetryRef.current[questionId]);
    telemetryRef.current[questionId] = { ...prevTel, backspaces: prevTel.backspaces + 1 };
    telemetryDirtyRef.current.add(questionId);
  };

  const handleQuestionHoverEnter = (questionId: string) => {
    if (isFrozen) return;
    hoverStartRef.current[questionId] = Date.now();
  };

  const handleQuestionHoverLeave = (questionId: string) => {
    const start = hoverStartRef.current[questionId];
    if (!start) return;
    delete hoverStartRef.current[questionId];
    const elapsed = Date.now() - start;
    if (elapsed > 0) {
      const prevTel = normalizeQuestionTelemetry(telemetryRef.current[questionId]);
      telemetryRef.current[questionId] = { ...prevTel, hoverMs: prevTel.hoverMs + elapsed };
      telemetryDirtyRef.current.add(questionId);
    }
  };

  const setAnswer = (questionId: string, answer: any) => {
    if (isFrozen) return;
    recordFlightAnswer({
      questionId,
      previousAnswer: answersRef.current[questionId]?.answer ?? '',
      nextAnswer: answer,
    });
    const prevTel = normalizeQuestionTelemetry(telemetryRef.current[questionId]);
    telemetryRef.current[questionId] = { ...prevTel, edits: prevTel.edits + 1 };
    telemetryDirtyRef.current.add(questionId);
    versionCounter.current += 1;
    dirtyVersions.current[questionId] = versionCounter.current;
    dirty.current.add(questionId);
    const nextAnswers = { ...answersRef.current, [questionId]: { ...(answersRef.current[questionId] || {}), answer } };
    answersRef.current = nextAnswers;
    setAnswers(nextAnswers);
    setSyncState(navigator.onLine ? 'queued' : 'offline');
    persistDraftRef.current?.();
  };

  const setConfidenceWager = (questionId: string, wager: number | null) => {
    if (isFrozen) return;
    versionCounter.current += 1;
    dirtyVersions.current[questionId] = versionCounter.current;
    dirty.current.add(questionId);
    const normalized = normalizeConfidenceWager(wager);
    const nextAnswers = {
      ...answersRef.current,
      [questionId]: { ...(answersRef.current[questionId] || {}), confidence_wager: normalized },
    };
    answersRef.current = nextAnswers;
    setAnswers(nextAnswers);
    setSyncState(navigator.onLine ? 'queued' : 'offline');
    persistDraftRef.current?.();
    saveDirtyRef.current?.();
  };

  const setFlag = (questionId: string) => {
    if (isFrozen) return;
    versionCounter.current += 1;
    dirtyVersions.current[questionId] = versionCounter.current;
    dirty.current.add(questionId);
    const nextAnswers = {
      ...answersRef.current,
      [questionId]: { ...(answersRef.current[questionId] || {}), flagged: !answersRef.current[questionId]?.flagged },
    };
    answersRef.current = nextAnswers;
    setAnswers(nextAnswers);
    setSyncState(navigator.onLine ? 'queued' : 'offline');
    persistDraftRef.current?.();
    saveDirtyRef.current?.();
  };

  const handleExamScroll = (event: React.UIEvent<HTMLDivElement>) => {
    scrollTopRef.current = event.currentTarget.scrollTop;
    if (scrollTimer.current) clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(() => persistDraftRef.current?.(), 180);
  };

  useEffect(() => {
    if (busy || submitted) return;
    const isTyping = (target: EventTarget | null) =>
      target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    const onKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === 'enter') {
        event.preventDefault();
        setConfirmSubmitOpen(true);
        return;
      }
      if (isTyping(event.target)) return;
      if (key === '?') {
        event.preventDefault();
        setShortcutsOpen((open) => !open);
        return;
      }
      if (key === 'escape' && shortcutsOpen) {
        setShortcutsOpen(false);
        return;
      }
      if (key === 'arrowleft' && hasPreviousQuestion) {
        event.preventDefault();
        stepQuestion(-1);
        return;
      }
      if (key === 'arrowright' && hasNextQuestion) {
        event.preventDefault();
        stepQuestion(1);
        return;
      }
      if (isFrozen) return;
      const question = questions[current];
      if (!question || !isGradableQuestion(question)) return;
      if (key === 'f') {
        event.preventDefault();
        setFlag(question.id);
        return;
      }
      if (normalizeQuestionType(question.question_type) === 'multiple_choice') {
        const optionIndex = /^[1-9]$/.test(key)
          ? Number(key) - 1
          : /^[a-h]$/.test(key)
            ? key.charCodeAt(0) - 97
            : -1;
        const choices = resolveQuestionOptions(question);
        if (optionIndex >= 0 && optionIndex < choices.length) {
          event.preventDefault();
          setAnswer(question.id, choiceAnswerValue(choices[optionIndex]));
        }
      } else if (normalizeQuestionType(question.question_type) === 'true_false' && key === ' ') {
        event.preventDefault();
        setAnswer(question.id, answersRef.current[question.id]?.answer === 'True' ? 'False' : 'True');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, submitted, isActive, current, questions, shortcutsOpen, isFrozen]);

  const flashcardDeck = useMemo(
    () =>
      extractFlashcardsFromAssessment({
        title: assessment?.title,
        subject: assessment?.subject_name || assessment?.subject_label || assessment?.title || 'Assessment Concepts',
        questions: questions
          .filter(isGradableQuestion)
          .map((q) => ({
            id: q.id,
            prompt: q.prompt,
            answer_key: q.answer_key,
            explanation: q.explanation,
            display_label: q.label,
          })),
      }),
    [assessment?.id, assessment?.title, assessment?.subject_name, assessment?.subject_label, questions],
  );

  const visibleFlashcards = useMemo(() => {
    if (!flashcardsFilterPractice) return flashcardDeck;
    const filtered = flashcardDeck.filter((card) => practiceCardIds.has(card.id));
    return filtered.length ? filtered : flashcardDeck;
  }, [flashcardDeck, flashcardsFilterPractice, practiceCardIds]);

  useEffect(() => {
    const onOpenFlashcards = () => {
      setFlashcardsIdx(0);
      setFlashcardFlipped(false);
      setFlashcardsOpen(true);
    };
    window.addEventListener('papertrail:open-flashcards', onOpenFlashcards);
    return () => window.removeEventListener('papertrail:open-flashcards', onOpenFlashcards);
  }, []);

  useEffect(() => {
    if (!flashcardsOpen) return;
    const onFlashcardKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setFlashcardsOpen(false);
      } else if (event.key === ' ') {
        event.preventDefault();
        setFlashcardFlipped((f) => !f);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setFlashcardFlipped(false);
        setFlashcardsIdx((idx) => (visibleFlashcards.length ? (idx + 1) % visibleFlashcards.length : 0));
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setFlashcardFlipped(false);
        setFlashcardsIdx((idx) =>
          visibleFlashcards.length ? (idx - 1 + visibleFlashcards.length) % visibleFlashcards.length : 0,
        );
      }
    };
    window.addEventListener('keydown', onFlashcardKey);
    return () => window.removeEventListener('keydown', onFlashcardKey);
  }, [flashcardsOpen, visibleFlashcards.length]);

  useEffect(() => {
    if (!isActive || !assessment) return;
    const activeQ = questions[current];
    const gMeta = loadAssessmentGuardrailMeta([assessment?.id, assessment?.code]);
    const activeLvl =
      (assessment?.ai_support_level as TaskAiLevel) || gMeta?.aiSupportLevel || 'hints_only';
    const rawDraft = activeQ ? answerText(answers[activeQ.id]).trim() : '';
    window.dispatchEvent(
      new CustomEvent('papertrail:student-ai-context', {
        detail: {
          attemptId: attempt.id,
          assessmentId: assessment?.id || '',
          examTitle: assessment?.title || '',
          subject: assessment?.subject_name || assessment?.subject_label || assessment?.title || '',
          grade: assessment?.ib_programme || '',
          topic: assessment?.topic || '',
          difficulty: assessment?.difficulty || assessment?.blueprint?.difficulty || '',
          criterion: gMeta?.rubricTitle || activeQ?.criteria?.[0]?.name || '',
          questionLabel: activeQ?.label || String(current + 1),
          draftExcerpt: rawDraft.slice(0, 500),
          questionPrompt: String(activeQ?.prompt || '').slice(0, 420),
          aiSupportLevel: activeLvl,
        },
      }),
    );
  }, [isActive, assessment, questions, current, answers]);

  const timeText = Math.floor(seconds / 60).toString().padStart(2, '0') + ':' + (seconds % 60).toString().padStart(2, '0');
  if (busy) {
    return (
      <div className="loading-inline">
        <span className="spinner" /> Opening your paper…
      </div>
    );
  }
  if (!assessment) {
    return (
      <div className="submit-confirm">
        <div className="seb-recovery-card" style={{ maxWidth: 520, textAlign: 'left' }}>
          <div className="eyebrow">
            <ShieldAlert size={14} /> {sebRecoveryUrl ? 'EXAM ACCESS LOCKED' : 'PAPER RECOVERY'}
          </div>
          <h2>{sebRecoveryUrl ? 'Safe Exam Browser Verification Required' : 'Unable to load paper'}</h2>
          <p>{notice || 'This assessment could not be loaded. Return to your attempts or clear local exam state if needed.'}</p>
          <div className="seb-actions">
            {sebRecoveryUrl && (
              <>
                <a className="button primary" href={buildSebLaunchUrl(`${window.location.origin}${sebRecoveryUrl}`)}>
                  <ShieldCheck size={14} /> Launch in Safe Exam Browser
                </a>
                <a className="button secondary" href={sebRecoveryUrl} download="papertrail-exam.seb">
                  <Download size={14} /> Download .seb file
                </a>
              </>
            )}
            <Button variant="secondary" onClick={onExit}>
              <ArrowLeft size={14} /> Back
            </Button>
            {teacherMode && onReturnTeacher && (
              <Button type="button" onClick={onReturnTeacher}>
                Switch to Teacher view
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }
  if (submitted) {
    const canOptInTraining = Boolean(assessment?.practice_only || ownerPreview);
    const handleStudentTrainingOptIn = async () => {
      const sampleQs = questions.filter(isGradableQuestion).slice(0, 6).map((q) => ({
        prompt: String(q.prompt || ''),
        marks: Number(q.marks || 0),
        answer_key: String(q.answer_key || ''),
        sample_response: answerText(answers[q.id]).slice(0, 600),
      }));
      saveTrainingRecord({
        title: `${assessment?.title || 'Practice Assessment'} · Student Sample`,
        subject: assessment?.subject_name || assessment?.subject_label || 'General',
        board: assessment?.ib_programme || 'Custom',
        questions: sampleQs,
      });
      try {
        const firstSample = sampleQs[0];
        if (firstSample && workspace.createAiTrainingExample) {
          await workspace.createAiTrainingExample({
            subject: assessment?.subject_name || assessment?.subject_label || 'General',
            programme: assessment?.ib_programme || 'Custom',
            question_prompt: String(firstSample.prompt || '').slice(0, 600),
            markscheme: String(firstSample.answer_key || '').slice(0, 600),
            student_sample: String(firstSample.sample_response || 'Practice submission').slice(0, 600),
            awarded_score: `${firstSample.marks || 4} / ${firstSample.marks || 4}`,
            examiner_notes: `Student practice opt-in from "${assessment?.title || 'Practice Assessment'}"`,
          });
        }
      } catch {}
      setStudentTrainingChoice('saved');
    };
    return (
      <div className="submit-confirm">
        <div className="success-mark">
          <AnimatedCheckBadge variant="confirmed" size={29} />
        </div>
        <div className="eyebrow">PAPER SUBMITTED</div>
        <h1>That’s all for now.</h1>
        <p>
          Your work has been saved. You will not see your answers, marks or feedback until your teacher publishes results.
        </p>
        {canOptInTraining && studentTrainingChoice !== 'dismissed' && (
          <div className="training-optin-banner" style={{ maxWidth: 640, margin: '12px auto', textAlign: 'left' }}>
            <div>
              <strong>
                {studentTrainingChoice === 'saved'
                  ? 'Added to your practice training bank'
                  : 'Use this practice paper to train Study Coach?'}
              </strong>
              <span>
                {studentTrainingChoice === 'saved'
                  ? 'Future custom practice variants can now calibrate to this topic and rigor.'
                  : 'Opt in to contribute your anonymized practice items and worked steps for smarter future practice.'}
              </span>
            </div>
            {studentTrainingChoice === 'pending' && (
              <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                <Button type="button" className="small" variant="secondary" onClick={() => setStudentTrainingChoice('dismissed')}>
                  No thanks
                </Button>
                <Button type="button" className="small" onClick={handleStudentTrainingOptIn}>
                  Approve for Training
                </Button>
              </div>
            )}
          </div>
        )}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
          {onPracticeConcept && !ownerPreview && (
            <Button type="button" variant="secondary" onClick={() => setPostSubmitDiagnosticsOpen(true)}>
              <Target size={15} /> Concept Diagnostics &amp; Practice
            </Button>
          )}
          <Button onClick={onExit}>Back to my space</Button>
          {teacherMode && onReturnTeacher && (
            <Button variant="secondary" onClick={onReturnTeacher}>
              Teacher view
            </Button>
          )}
        </div>
        {postSubmitDiagnosticsOpen && (
          <AttemptDiagnosticsModal
            workspace={workspace}
            attemptId={attempt.id}
            titleFallback={assessment?.title}
            onClose={() => setPostSubmitDiagnosticsOpen(false)}
            onPracticeConcept={onPracticeConcept}
          />
        )}
      </div>
    );
  }

  const question = questions[current];
  const gradableQuestions = questions.filter(isAnswerableQuestion);
  const incompleteSocraticQuestions = gradableQuestions.filter((item) => {
    if (item.question_type !== 'socratic_interrogation') return false;
    const ans = answers[item.id]?.answer;
    return !(ans && typeof ans === 'object' && String(ans.finalAssessment || '').trim());
  });
  const submitLockedBySocratic = incompleteSocraticQuestions.length > 0 && (isUntimed || seconds > 0) && !isPaused;
  const completed = gradableQuestions.filter((item) => {
    const answer = answers[item.id]?.answer;
    if (item.question_type === 'socratic_interrogation') {
      return Boolean(answer && typeof answer === 'object' && answer.finalAssessment);
    }
    return Array.isArray(answer) ? answer.length > 0 : answer != null && String(answer).trim() !== '';
  }).length;
  const flaggedCount = gradableQuestions.filter((item) => answers[item.id]?.flagged).length;
  const remainingCount = Math.max(0, gradableQuestions.length - completed);
  const textScale =
    displayPrefs.textSize === 'extra-large'
      ? 2
      : displayPrefs.textSize === 'large'
        ? 1.5
        : displayPrefs.textSize === 'slightly-large'
          ? 1.2
          : 1;
  const lineHeight = displayPrefs.lineSpacing === 'wide' ? 2 : displayPrefs.lineSpacing === 'relaxed' ? 1.75 : 1.5;

  const connectivity = computeExamConnectivityState({
    online: isOnline,
    saving,
    dirtyCount: dirty.current.size,
    isFrozen,
  });

  const { sections: navSections, flatQuestions: navFlatQuestions } = buildNavigatorSections(questions);
  const currentQuestionId = String(question?.id || navFlatQuestions[0]?.id || '');
  const navActiveSectionIdx = Math.max(
    0,
    navSections.findIndex((sec) => sec.questions.some((nq) => nq.id === currentQuestionId)),
  );
  const currentNavFlatIdx = navFlatQuestions.findIndex((nq) => nq.id === currentQuestionId);
  const examTotalMarks = gradableQuestions.reduce((sum, q) => sum + Number(q.marks || 0), 0);
  const examFiles: ReferenceFileItem[] = Array.isArray(assessment?.reference_files)
    ? assessment.reference_files
    : [];
  const guardrailMeta = loadAssessmentGuardrailMeta([assessment?.id, assessment?.code]);
  const taskAiLevel: TaskAiLevel =
    (assessment?.ai_support_level as TaskAiLevel) || guardrailMeta?.aiSupportLevel || 'hints_only';
  const taskAiMeta = getTaskAiLevelMeta(taskAiLevel);
  const isAiOffTask = taskAiLevel === 'ai_off';

  const ttsRate = Number(displayPrefs.ttsRate || 0.95);

  const handleTranslateQuestion = async (q: any) => {
    if (!q?.id) return;
    const combined = [q.source, q.prompt].filter(Boolean).join('\n\n').trim();
    if (!combined) return;
    setTranslatedByQid((prev) => ({ ...prev, [q.id]: { lang: translateLang, text: '', busy: true } }));
    try {
      const res = await translateStudyText({ text: combined, targetLanguage: translateLang });
      setTranslatedByQid((prev) => ({
        ...prev,
        [q.id]: { lang: translateLang, text: res.translated, busy: false },
      }));
    } catch (err) {
      setTranslatedByQid((prev) => ({
        ...prev,
        [q.id]: { lang: translateLang, text: '', busy: false, error: messageOf(err) },
      }));
    }
  };

  return (
    <div
      className={
        'exam-screen student-print-mode print-no-grades ' +
        (displayPrefs.contrast === 'high' ? 'high-contrast ' : '') +
        (displayPrefs.typeface === 'serif' ? 'exam-serif ' : displayPrefs.typeface === 'dyslexic' ? 'exam-dyslexic ' : '') +
        (isFrozen ? 'exam-frozen ' : '')
      }
      style={
        {
          '--exam-text-scale': textScale,
          '--exam-line-height': lineHeight,
          '--keyboard-inset': `${keyboardInset}px`,
        } as React.CSSProperties
      }
      ref={examScreenRef}
      onScroll={handleExamScroll}
    >
      <div className="exam-header-container">
        <LockdownBar
          policy={lockdownPolicy}
          status={lockdownStatus}
          fullscreen={isFullscreen}
          onEnterFullscreen={enterLockdownFullscreen}
        />
        <header className="exam-topbar slim-unified-topbar">
          <div className="exam-topbar-left">
            <div className="brand">
              <div className="brand-icon">
                <BookOpen size={16} />
              </div>
              <span className="brand-name">papertrail</span>
            </div>
            <strong className="exam-topbar-title">
              {assessment?.title || 'Assessment'}
              {ownerPreview ? ' · Preview' : ''}
            </strong>
          </div>
          <div className="exam-topbar-center">
            <TimerChip
              timerState={timerState}
              calmTimer={Boolean(displayPrefs.calmTimer)}
              extraTimeMinutes={extraTime}
              milestoneAnnouncement={milestoneAnnouncement}
            />
            <div className="exam-topbar-sync-status" title={syncState === 'saved' ? 'All responses backed up' : 'Syncing changes…'}>
              <span className={'sync-dot ' + (syncState === 'saved' ? 'is-saved' : 'is-syncing')} />
              <span>{syncState === 'saved' ? 'Saved' : 'Syncing'}</span>
            </div>
            <div
              className="exam-topbar-integrity"
              title="A private edit history that is checked for tampering, computed on your device"
            >
              <ShieldCheck size={12} />
              <span>
                {integritySummary.engine === 'rust-wasm' ? 'Rust/Wasm' : 'TS'} integrity · {integritySummary.snapshots}
              </span>
            </div>
            <div
              className="exam-topbar-integrity"
              title="A tamper-evident on-device record of this attempt"
            >
              <ShieldCheck size={12} />
              <span>
                Attempt log · {flightIntegrity.eventCount}
                {flightIntegrity.verified ? ' verified' : ' needs review'}
                {flightIntegrity.pasteBurstCount > 0 ? ` · ${flightIntegrity.pasteBurstCount} paste` : ''}
              </span>
            </div>
            <div
              className="exam-progress-strip"
              role="group"
              aria-label={`${completed} answered, ${flaggedCount} flagged, ${remainingCount} remaining`}
            >
              <span className="exam-progress-seg is-answered">
                <strong>{completed}</strong>
                <span>Answered</span>
              </span>
              <span className="exam-progress-seg is-flagged">
                <strong>{flaggedCount}</strong>
                <span>Flagged</span>
              </span>
              <span className="exam-progress-seg is-remaining">
                <strong>{remainingCount}</strong>
                <span>Remaining</span>
              </span>
            </div>
          </div>
          <div className="exam-topbar-right">
            <Button
              type="button"
              className={'exam-tool-trigger ' + (keyRemapperOpen ? 'active' : '')}
              variant="secondary"
              onClick={() => setKeyRemapperOpen((open) => !open)}
              title="Emergency key remapper · Ctrl+Alt+K"
              aria-haspopup="dialog"
            >
              <Keyboard size={14} /> Keys
            </Button>
            <Button
              type="button"
              className={'exam-tool-trigger ' + (calcOpen ? 'active' : '')}
              variant="secondary"
              onClick={() => {
                setCalcOpen((o) => !o);
                setGeoOpen(false);
              }}
              title="Open scientific calculator"
            >
              <Calculator size={14} /> Calc
            </Button>
            <Button
              type="button"
              className={'exam-tool-trigger ' + (geoOpen ? 'active' : '')}
              variant="secondary"
              onClick={() => {
                setGeoOpen((o) => !o);
                setCalcOpen(false);
              }}
              title="Open GeoGebra graph workspace"
            >
              <LineChart size={14} /> GeoGebra
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => window.dispatchEvent(new CustomEvent('papertrail:open-flashcards'))}
              title="Interactive flashcards for key assessment terms"
            >
              <BookMarked size={14} /> Flashcards
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setDisplayOpen((open) => !open)}
              title="Display preferences & reading ruler"
            >
              <Settings2 size={14} /> Display
            </Button>
            <div className="exam-topbar-overflow-wrap">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setShortcutsOpen((open) => !open)}
                title="More menu & shortcuts"
              >
                <span>More</span>
              </Button>
            </div>
            <Button
              variant="primary"
              disabled={submitLockedBySocratic}
              title={
                submitLockedBySocratic
                  ? 'Complete Socratic Interrogation dialogue first.'
                  : 'Submit completed assessment'
              }
              onClick={() => setConfirmSubmitOpen(true)}
            >
              {submitLockedBySocratic ? 'Socratic required' : 'Submit paper'}
            </Button>
          </div>
        </header>
        {shortcutsOpen && (
          <div className="shortcut-popover" role="dialog" aria-label="Paper tools and shortcuts">
            <div className="shortcut-popover-head">
              <strong>Tools &amp; shortcuts</strong>
              <button type="button" className="icon-button" aria-label="Close menu" onClick={() => setShortcutsOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="shortcut-popover-actions">
              <Button
                type="button"
                variant="secondary"
                className="small"
                onClick={() => {
                  setShortcutsOpen(false);
                  setChatOpen(true);
                }}
              >
                <MessageSquare size={13} /> Proctor chat
              </Button>
              <Button
                type="button"
                variant="secondary"
                className="small"
                onClick={() => {
                  setShortcutsOpen(false);
                  if (lockdownPolicy.enabled && !document.fullscreenElement) void enterLockdownFullscreen();
                  else if (!lockdownPolicy.enabled) void toggleFullscreen();
                }}
              >
                {lockdownPolicy.enabled ? (
                  <Maximize size={13} />
                ) : isFullscreen ? (
                  <Minimize size={13} />
                ) : (
                  <Maximize size={13} />
                )}{' '}
                {lockdownPolicy.enabled
                  ? isFullscreen
                    ? 'Full screen secured'
                    : 'Enter full screen'
                  : isFullscreen
                    ? 'Exit full screen'
                    : 'Full screen'}
              </Button>
              <Button
                type="button"
                variant="secondary"
                className="small"
                onClick={() => {
                  setShortcutsOpen(false);
                  persistDraftRef.current?.();
                  saveDirtyRef.current?.();
                  onExit();
                }}
              >
                Save &amp; pause
              </Button>
              {teacherMode && onReturnTeacher && (
                <Button
                  type="button"
                  variant="secondary"
                  className="small"
                  onClick={() => {
                    setShortcutsOpen(false);
                    onReturnTeacher();
                  }}
                >
                  Teacher view
                </Button>
              )}
            </div>
            <div>
              <kbd>←</kbd>
              <kbd>→</kbd>
              <span>Move between questions (Alt + ← / → works too)</span>
            </div>
            <div>
              <kbd>F</kbd>
              <span>Flag this question</span>
            </div>
            <div>
              <kbd>1–9</kbd>
              <kbd>A–H</kbd>
              <span>Choose an option</span>
            </div>
            <div>
              <kbd>Space</kbd>
              <span>Choose True or False</span>
            </div>
            <div>
              <kbd>Ctrl</kbd>
              <kbd>Enter</kbd>
              <span>Submit paper</span>
            </div>
            <div>
              <kbd>Ctrl</kbd>
              <kbd>Alt</kbd>
              <kbd>K</kbd>
              <span>Emergency key remapper</span>
            </div>
          </div>
        )}
        {displayOpen && (
          <div className="display-popover" role="dialog" aria-label="Display options">
            <div className="shortcut-popover-head">
              <strong>Display options</strong>
              <button type="button" className="icon-button" aria-label="Close display options" onClick={() => setDisplayOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <label className="display-setting">
              Color palette
              <select
                value={displayPrefs.palette || 'espresso-gold'}
                onChange={(event) => {
                  const nextPal = normalizePalette(event.target.value);
                  setDisplayPrefs({ ...displayPrefs, palette: nextPal });
                  onChangePalette?.(nextPal);
                }}
              >
                {USER_PALETTES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="display-setting">
              Text size
              <select
                value={displayPrefs.textSize}
                onChange={(event) => setDisplayPrefs({ ...displayPrefs, textSize: event.target.value })}
              >
                <option value="regular">Regular</option>
                <option value="slightly-large">Slightly larger</option>
                <option value="large">Large</option>
                <option value="extra-large">Extra large (200%)</option>
              </select>
            </label>
            <label className="display-setting">
              Line spacing
              <select
                value={displayPrefs.lineSpacing}
                onChange={(event) => setDisplayPrefs({ ...displayPrefs, lineSpacing: event.target.value })}
              >
                <option value="comfortable">Comfortable</option>
                <option value="relaxed">Relaxed</option>
                <option value="wide">Wide</option>
              </select>
            </label>
            <label className="display-setting">
              Typeface
              <select
                value={displayPrefs.typeface}
                onChange={(event) => setDisplayPrefs({ ...displayPrefs, typeface: event.target.value })}
              >
                <option value="sans">Plus Jakarta Sans</option>
                <option value="serif">Lora Serif</option>
                <option value="dyslexic">Dyslexia-Friendly Spacing</option>
              </select>
            </label>
            <label className="display-setting">
              Read-Aloud Speech Speed
              <select
                value={String(displayPrefs.ttsRate || 0.95)}
                onChange={(event) => setDisplayPrefs({ ...displayPrefs, ttsRate: Number(event.target.value) })}
              >
                <option value="0.75">0.75× Slower (clear)</option>
                <option value="0.95">0.95× Natural</option>
                <option value="1.2">1.2× Faster</option>
              </select>
            </label>
            <Toggle
              label="Calm timer (disable ticking seconds alert pulse)"
              checked={Boolean(displayPrefs.calmTimer)}
              onChange={(value) => setDisplayPrefs({ ...displayPrefs, calmTimer: value })}
            />
            <Toggle
              label="Gentle pace hint (shows progress vs time left)"
              checked={Boolean(displayPrefs.paceHint)}
              onChange={(value) => setDisplayPrefs({ ...displayPrefs, paceHint: value })}
            />
            <Toggle
              label="Reading ruler band (follows pointer)"
              checked={Boolean(displayPrefs.readingRuler)}
              onChange={(value) => setDisplayPrefs({ ...displayPrefs, readingRuler: value })}
            />
            <Toggle
              label="High contrast"
              checked={displayPrefs.contrast === 'high'}
              onChange={(value) => setDisplayPrefs({ ...displayPrefs, contrast: value ? 'high' : 'standard' })}
            />
            <small>These options apply to the question and your saved display preferences.</small>
          </div>
        )}
        <div
          className="exam-hairline-progress"
          role="progressbar"
          aria-label="Assessment completion progress"
          aria-valuenow={completed}
          aria-valuemin={0}
          aria-valuemax={Math.max(1, gradableQuestions.length)}
        >
          <span
            style={{
              width: `${gradableQuestions.length ? Math.min(100, Math.round((completed / gradableQuestions.length) * 100)) : 0}%`,
            }}
          />
        </div>
      </div>
      {timedAlert && (
        <div className="timed-alert-banner" role="status" aria-live="polite">
          <span>
            <Clock3 size={15} /> <strong>Timed Reminder:</strong> {timedAlert}. Save or review flagged items.
          </span>
          <button type="button" className="icon-button" aria-label="Dismiss timed alert" onClick={() => setTimedAlert('')}>
            <X size={14} />
          </button>
        </div>
      )}
      {notice && (
        <Notice
          tone={notice.startsWith('Your paper') || notice.startsWith('Your last question') ? 'success' : 'error'}
          onClose={() => setNotice('')}
        >
          {notice}
        </Notice>
      )}
      {!isUntimed && seconds <= 0 && !timeUpModalOpen && !assessment?.auto_submit && (
        <div className="frozen-banner">
          <span>
            <Lock size={15} /> Time is up — this paper is frozen and read-only.
          </span>
          <div className="frozen-banner-actions">
            <Button variant="secondary" onClick={() => setTimeUpModalOpen(true)}>
              Time&apos;s up screen
            </Button>
            <Button variant="secondary" onClick={() => setChatOpen(true)}>
              <MessageSquare size={14} /> Chat teacher
            </Button>
            <Button onClick={() => executeSubmit(true)}>Submit paper</Button>
          </div>
        </div>
      )}
      {!examStarted && !submitted ? (
        <div className="exam-waiting-room pt-animate-in">
          <div className="exam-waiting-icon" aria-hidden="true" style={{ marginBottom: 16, color: 'var(--action)' }}>
            <Clock3 size={36} />
          </div>
          <div className="exam-waiting-eyebrow">
            {assessment?.subject || 'Papertrail Assessment'}
            <span>·</span>
            {assessment?.grade || 'Standard'}
            <span>·</span>
            {assessment?.duration_minutes ? `${assessment.duration_minutes} minutes` : 'Untimed'}
          </div>
          <h1>{assessment?.title || 'Assessment Waiting Room'}</h1>
          <p className="muted exam-waiting-meta">
            {questions.length} questions &middot; {examTotalMarks} marks &middot;{' '}
            {assessment?.code ? `Paper ${assessment.code}` : 'Papertrail Assessment'}
          </p>
          {assessment?.instructions && (
            <div className="test-joined-instructions" style={{ marginBottom: 20, textAlign: 'left' }}>
              <strong>Candidate Instructions</strong>
              <p>{assessment.instructions}</p>
            </div>
          )}
          <div className="rules-box">
            <strong>Exam Rules &amp; Integrity Checklist</strong>
            <ul>
              <li>
                <Lock size={14} /> Do not switch browser tabs or minimize the window during the exam.
              </li>
              <li>
                <CheckCircle2 size={14} /> All responses are automatically saved in real-time as you type.
              </li>
              <li>
                <Clock3 size={14} /> The countdown timer is already running; Start Exam opens the questions.
              </li>
              <li>
                <ClipboardList size={14} /> Click Submit Exam when you have completed all questions.
              </li>
            </ul>
          </div>
          <div className="lockdown-status-row" style={{ justifyContent: 'center' }}>
            <span className="lockdown-status-badge tone-info">
              {assessment?.delivery_mode === 'seb'
                ? 'SEB lockdown'
                : ['focus', 'lockdown', 'sealed'].includes(String(assessment?.delivery_mode || ''))
                  ? 'Papertrail lockdown'
                  : assessment?.delivery_mode === 'external'
                    ? 'Custom lockdown app'
                    : 'Browser mode · activity checks on'}
            </span>
            {!workspace.isDemo && (
              <span className="lockdown-status-badge tone-success">
                <ShieldCheck size={12} /> Sealed delivery · AES-256-GCM
              </span>
            )}
          </div>
          <div style={{ display: 'flex', gap: 12, justifyContent: 'center', marginTop: 24 }}>
            <Button variant="secondary" onClick={() => onExit()}>
              <ArrowLeft size={14} /> Back to Dashboard
            </Button>
            <Button onClick={() => setExamStarted(true)}>
              Start Exam <ArrowRight size={15} />
            </Button>
          </div>
        </div>
      ) : (
        <div className="exam-layout-sidebar pt-animate-in">
          <aside className="exam-left-sidebar">
            <div className={`exam-sidebar-timer ${seconds > 0 && seconds <= 120 ? 'timer-pulse-warning' : ''}`}>
              <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', color: 'var(--muted)', marginBottom: 2 }}>
                REMAINING TIME
              </div>
              <div style={{ fontSize: 20, fontWeight: 700, fontFamily: 'var(--mono-font)' }}>
                {formatCountdownHms(seconds)}
              </div>
            </div>
            <div className="exam-rail-legend" aria-hidden="true">
              <span>
                <i className="rail-dot is-current" /> Current
              </span>
              <span>
                <i className="rail-dot is-answered" /> Answered
              </span>
              <span>
                <i className="rail-dot is-flagged" /> Flagged
              </span>
            </div>
            <div className="exam-sidebar-nav-list" aria-label="Question Navigator">
              {navFlatQuestions.map((navQ) => {
                const idx = questions.findIndex((item) => String(item.id) === String(navQ.id));
                const safeIdx = idx >= 0 ? idx : navQ.flatIndex;
                const q = questions[safeIdx] || navQ.raw;
                const isCurrent = safeIdx === current;
                const ans = answers[q.id];
                const hasAnswer = ans && answerText(ans.answer).trim().length > 0;
                const isFlagged = ans?.flagged;
                const statusClass = isCurrent
                  ? 'current'
                  : isFlagged
                    ? 'flagged'
                    : hasAnswer
                      ? 'answered'
                      : 'unanswered';
                return (
                  <button
                    key={q.id || safeIdx}
                    type="button"
                    className={`exam-sidebar-q-pill ${statusClass}`}
                    onClick={() => setCurrentQuestion(safeIdx)}
                  >
                    <span>Q {navQ.shortCode}</span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      {isFlagged && <Flag size={12} style={{ color: 'var(--warning)' }} />}
                      {hasAnswer && <CheckCircle2 size={12} style={{ color: 'var(--green)' }} />}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="exam-sidebar-submit-pin">
              <Button variant="secondary" style={{ width: '100%', borderColor: 'var(--danger)', color: 'var(--danger)' }} onClick={() => setConfirmSubmitOpen(true)}>
                Submit Exam
              </Button>
            </div>
          </aside>

          <div className="exam-right-main" role="region" aria-label="Question area">
            <section className="exam-question-area" style={{ width: '100%', maxWidth: 1180, margin: '0 auto' }}>

          <SectionQuestionNavigator
            sections={navSections}
            activeSectionIdx={navActiveSectionIdx}
            activeQuestionId={currentQuestionId}
            responses={answers}
            totalMarks={examTotalMarks}
            canPrev={hasPreviousQuestion}
            canNext={hasNextQuestion}
            onPrev={() => stepQuestion(-1)}
            onNext={() => stepQuestion(1)}
            onSelectSection={(secIdx) => {
              const targetSec = navSections[secIdx];
              const firstQ = targetSec?.questions?.[0];
              if (firstQ) {
                const idx = questions.findIndex((q) => q.id === firstQ.id);
                if (idx >= 0) setCurrentQuestion(idx);
              }
            }}
            onSelectQuestion={(qId) => {
              const idx = questions.findIndex((q) => q.id === qId);
              if (idx >= 0) setCurrentQuestion(idx);
            }}
          />
          {examFiles.length > 0 && (
            <div className="ref-files-list" aria-label="Assessment reference files">
              <strong>
                <FileText size={14} /> Shared Reference Files:
              </strong>
              {examFiles.map((rf, rfIdx) => (
                <a key={rfIdx} href={rf.data_url} download={rf.name} className="ref-file-chip">
                  <Download size={12} /> {rf.name}
                </a>
              ))}
            </div>
          )}
          {question ? (
            question.question_type === 'section' ? (
              <>
                <div className="exam-section-card">
                  <div className="eyebrow">
                    <Heading2 size={14} /> SECTION
                  </div>
                  <h1>
                    <MathText text={question.label || question.prompt || 'Section'} />
                  </h1>
                  {question.prompt && question.label && question.prompt !== question.label && (
                    <MathText as="p" text={question.prompt} />
                  )}
                  {question.source && <MathText as="p" text={question.source} />}
                  {question.image_data_url && (
                    <div className="question-media-preview">
                      <img src={question.image_data_url} alt={question.label || 'Section graphic'} />
                    </div>
                  )}
                  {question.video_data_url && (
                    <div className="question-media-preview">
                      <video controls className="exam-video-player" src={question.video_data_url} />
                    </div>
                  )}
                  {Array.isArray(question.reference_files) && question.reference_files.length > 0 && (
                    <div className="ref-files-list">
                      <strong>Section Files:</strong>
                      {question.reference_files.map((rf: ReferenceFileItem, rfIdx: number) => (
                        <a key={rfIdx} href={rf.data_url} download={rf.name} className="ref-file-chip">
                          <Download size={12} /> {rf.name}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
                <div className="exam-footer">
                  <Button variant="secondary" disabled={!hasPreviousQuestion} onClick={() => stepQuestion(-1)}>
                    <ArrowLeft size={15} /> Previous
                  </Button>
                  <span>
                    Item {current + 1} of {questions.length}
                  </span>
                  <Button onClick={() => stepQuestion(1)} disabled={!hasNextQuestion}>
                    Next <ArrowRight size={15} />
                  </Button>
                </div>
              </>
            ) : question.question_type === 'content' ? (
              <>
                <div className="exam-content-card">
                  {question.label && (
                    <h2>
                      <MathText text={question.label} />
                    </h2>
                  )}
                  {question.prompt && (
                    <div className="exam-content-body">
                      <MathText text={question.prompt} />
                    </div>
                  )}
                  {question.source && (
                    <div className="exam-content-body">
                      <MathText text={question.source} />
                    </div>
                  )}
                  {question.image_data_url && (
                    <div className="question-media-preview">
                      <img src={question.image_data_url} alt={question.label || 'Content graphic'} />
                    </div>
                  )}
                  {question.video_data_url && (
                    <div className="question-media-preview">
                      <video controls className="exam-video-player" src={question.video_data_url} />
                    </div>
                  )}
                  {Array.isArray(question.reference_files) && question.reference_files.length > 0 && (
                    <div className="ref-files-list">
                      <strong>Attached Resources:</strong>
                      {question.reference_files.map((rf: ReferenceFileItem, rfIdx: number) => (
                        <a key={rfIdx} href={rf.data_url} download={rf.name} className="ref-file-chip">
                          <Download size={12} /> {rf.name}
                        </a>
                      ))}
                    </div>
                  )}
                  <SpeechButton
                    text={[question.label, question.prompt, question.source].filter(Boolean).join('. ')}
                    rate={ttsRate}
                  />
                </div>
                <div className="exam-footer">
                  <Button variant="secondary" disabled={!hasPreviousQuestion} onClick={() => stepQuestion(-1)}>
                    <ArrowLeft size={15} /> Previous
                  </Button>
                  <span>
                    Item {current + 1} of {questions.length}
                  </span>
                  <Button onClick={() => stepQuestion(1)} disabled={!hasNextQuestion}>
                    Next <ArrowRight size={15} />
                  </Button>
                </div>
              </>
            ) : (() => {
              // Inherit section or pinned content stimulus when the current question belongs to that section
              let sectionIdx = -1;
              for (let i = current - 1; i >= 0; i -= 1) {
                if (questions[i]?.question_type === 'section') {
                  sectionIdx = i;
                  break;
                }
              }
              const enclosingSection = sectionIdx >= 0 ? questions[sectionIdx] : null;
              const precedingContents: any[] = [];
              for (let i = Math.max(0, sectionIdx + 1); i < current; i += 1) {
                if (questions[i]?.question_type === 'content') {
                  precedingContents.push(questions[i]);
                }
              }
              const pinnedContent = [...precedingContents]
                .reverse()
                .find((item) => Boolean(item?.split_stimulus));
              const pinnedSection =
                enclosingSection &&
                Boolean(
                  enclosingSection.split_stimulus ||
                    enclosingSection.youtube_url ||
                    enclosingSection.image_data_url ||
                    enclosingSection.graph_config ||
                    (Array.isArray(enclosingSection.reference_files) && enclosingSection.reference_files.length > 0),
                )
                  ? enclosingSection
                  : null;
              const inheritedCarrier = pinnedContent || pinnedSection;
              const stripSectionHeading = (raw: string) =>
                String(raw || '')
                  .replace(/^#{1,4}\s*SECTION[^\n]*\n*/gim, '')
                  .replace(/^\*\*SECTION[^\n]*\n*/gim, '')
                  .trim();

              const effectiveSource = question.source?.trim()
                ? question.source
                : inheritedCarrier
                  ? stripSectionHeading(inheritedCarrier.source || inheritedCarrier.prompt || '')
                  : '';
              const effectiveYoutubeUrl = question.youtube_url || inheritedCarrier?.youtube_url || '';
              const effectiveYoutubeStart = question.youtube_url
                ? question.youtube_start || 0
                : inheritedCarrier?.youtube_start || 0;
              const effectiveYoutubeEnd = question.youtube_url
                ? question.youtube_end || 0
                : inheritedCarrier?.youtube_end || 0;
              const effectiveImageDataUrl = question.image_data_url || inheritedCarrier?.image_data_url || '';
              const effectiveMediaCaption = question.media_caption || inheritedCarrier?.media_caption || '';
              const effectiveVideoDataUrl = question.video_data_url || inheritedCarrier?.video_data_url || '';
              const effectiveGraphConfig = question.graph_config || inheritedCarrier?.graph_config || null;
              const effectiveRefFiles: ReferenceFileItem[] =
                Array.isArray(question.reference_files) && question.reference_files.length > 0
                  ? question.reference_files
                  : Array.isArray(inheritedCarrier?.reference_files)
                    ? inheritedCarrier.reference_files
                    : [];

              const structuredStimulus = (() => {
                const raw = question.stimulus_document ?? effectiveSource;
                if (!raw) return null;
                if (typeof raw === 'string' && !/^\s*[[{]/.test(raw)) return null;
                const parsed = normalizeStimulusDocument(raw);
                return parsed.document.blocks.length > 0 && parsed.errors.length === 0 ? parsed.document : null;
              })();

              const youtubeSpec = parseYouTubeEmbed(
                effectiveYoutubeUrl,
                effectiveYoutubeStart,
                effectiveYoutubeEnd,
              );
              const hasStimulus = Boolean(
                structuredStimulus ||
                  effectiveSource?.trim() ||
                  effectiveImageDataUrl ||
                  effectiveVideoDataUrl ||
                  youtubeSpec ||
                  effectiveGraphConfig ||
                  effectiveRefFiles.length > 0,
              );
              const defaultSplit = Boolean(
                question.split_stimulus ||
                  inheritedCarrier?.split_stimulus ||
                  (effectiveSource && String(effectiveSource).length >= 80) ||
                  youtubeSpec ||
                  effectiveGraphConfig,
              );
              const useSplit =
                hasStimulus &&
                (splitLayoutMode === 'split' || (splitLayoutMode === 'auto' && defaultSplit));
              const translationEntry = translatedByQid[question.id];
              const isSubpart = Boolean(question.parent_id);

              const stimulusBlock = hasStimulus ? (
                <div className="exam-stimulus-stack">
                  {!question.source?.trim() && inheritedCarrier && (
                    <div className="eyebrow">SHARED SECTION STIMULUS</div>
                  )}
                  {structuredStimulus ? (
                    <div className="exam-source exam-source-structured">
                      <StimulusDocumentView document={structuredStimulus} className="exam-stimulus-document" />
                    </div>
                  ) : (
                    effectiveSource && (
                      <div className="exam-source">
                        <MathText as="p" text={effectiveSource} />
                      </div>
                    )
                  )}
                  {effectiveGraphConfig && (
                    <div className="exam-stimulus-graph">
                      <FunctionPlotter graphConfig={effectiveGraphConfig} height={240} />
                    </div>
                  )}
                  {effectiveImageDataUrl && (
                    <div className="question-media-preview exam-diagram-zoomable">
                      <button
                        type="button"
                        className="diagram-zoom-trigger"
                        onClick={() =>
                          setLightboxMedia({
                            src: effectiveImageDataUrl,
                            caption: effectiveMediaCaption || `Diagram for Question ${question.label || current + 1}`,
                          })
                        }
                        title="Click to inspect diagram full size"
                      >
                        <img
                          src={effectiveImageDataUrl}
                          alt={effectiveMediaCaption || `Diagram for question ${question.label || current + 1}`}
                        />
                        <span className="diagram-zoom-pill">
                          <ZoomIn size={13} /> Zoom
                        </span>
                      </button>
                      {effectiveMediaCaption && (
                        <small className="media-figure-caption">{effectiveMediaCaption}</small>
                      )}
                    </div>
                  )}
                  {youtubeSpec && (
                    <div className="exam-youtube-card">
                      <div className="eyebrow">VIDEO STIMULUS</div>
                      <div className="exam-youtube-frame-wrap">
                        <iframe
                          src={youtubeSpec.embedUrl}
                          title={`Video stimulus for Q${question.label || current + 1}`}
                          allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                          allowFullScreen
                          referrerPolicy="strict-origin-when-cross-origin"
                        />
                      </div>
                    </div>
                  )}
                  {effectiveVideoDataUrl && (
                    <div className="question-media-preview">
                      <video controls className="exam-video-player" src={effectiveVideoDataUrl} />
                    </div>
                  )}
                  {effectiveRefFiles.length > 0 && (
                    <div className="ref-files-list">
                      <strong>{question.reference_files?.length ? 'Question Files:' : 'Shared Stimulus Files:'}</strong>
                      {effectiveRefFiles.map((rf: ReferenceFileItem, rfIdx: number) => (
                        <a key={rfIdx} href={rf.data_url} download={rf.name} className="ref-file-chip">
                          <Download size={12} /> {rf.name}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              ) : null;

              const highlightStorageKey = `${attempt.id}:${question.id}`;
              const highlightableStimulus = stimulusBlock ? (
                <ExamHighlighter storageKey={highlightStorageKey}>{stimulusBlock}</ExamHighlighter>
              ) : null;

              const currentAnswerText = answerText(answers[question.id]?.answer);
              const currentWordCount = currentAnswerText.trim()
                ? currentAnswerText.trim().split(/\s+/).length
                : 0;

              const answerWorkspaceBlock = (
                <div className="exam-response-column">
                  <div className="exam-prompt-heading">
                    <h1>
                      <ExamHighlighter storageKey={highlightStorageKey}>
                        <MathText text={question.prompt} />
                      </ExamHighlighter>
                    </h1>
                    {translationEntry?.text && (
                      <div className="translated-prompt-box" role="region" aria-label="Translated question">
                        <div className="translated-prompt-head">
                          <Languages size={13} />
                          <strong>Translated ({translationEntry.lang.toUpperCase()})</strong>
                          <SpeechButton text={translationEntry.text} rate={ttsRate} />
                        </div>
                        <MathText as="p" text={translationEntry.text} />
                      </div>
                    )}
                    {translationEntry?.error && (
                      <small className="inline-error">{translationEntry.error}</small>
                    )}
                  </div>
                  <div className="confidence-bet-bar" role="group" aria-label="Confidence wager points">
                    <div className="confidence-bet-head">
                      <Coins size={14} />
                      <strong>Confidence Bet</strong>
                      <span>Wager points before results: ≥75% score doubles (+Wager) · 50–74% push · &lt;50% loses −Wager</span>
                    </div>
                    <div className="confidence-bet-options">
                      <button
                        type="button"
                        disabled={isFrozen}
                        className={'confidence-bet-chip ' + (!answers[question.id]?.confidence_wager ? 'selected' : '')}
                        onClick={() => setConfidenceWager(question.id, null)}
                      >
                        Off
                      </button>
                      {CONFIDENCE_BET_TIERS.map((tier) => (
                        <button
                          key={tier}
                          type="button"
                          disabled={isFrozen}
                          className={
                            'confidence-bet-chip ' +
                            (answers[question.id]?.confidence_wager === tier ? 'selected' : '')
                          }
                          onClick={() => setConfidenceWager(question.id, tier)}
                        >
                          {tier} pts
                        </button>
                      ))}
                    </div>
                  </div>
                  <div
                    className="answer-area"
                    onMouseEnter={() => handleQuestionHoverEnter(question.id)}
                    onMouseLeave={() => handleQuestionHoverLeave(question.id)}
                    onKeyDown={(event) => {
                      if (!isFrozen && (event.key === 'Backspace' || event.key === 'Delete')) {
                        recordBackspace(question.id);
                      }
                    }}
                    onPaste={(event) => {
                      const text = event.clipboardData?.getData('text') ?? '';
                      if (text) recordFlightPaste({ questionId: question.id, chars: text.length, windowMs: 250 });
                    }}
                    onBlur={(event) => {
                      if (!isFrozen && !event.currentTarget.contains(event.relatedTarget as Node)) {
                        flushTelemetryDirty();
                        saveDirtyRef.current?.();
                      }
                    }}
                  >
                    <ExamAnswer
                      workspace={workspace}
                      question={question}
                      value={answers[question.id]?.answer}
                      disabled={isFrozen}
                      canSelfCheckProof={ownerPreview || Boolean(assessment?.practice_only)}
                      onOpenMathGuide={() => setMathGuideOpen(true)}
                      onChange={(value) => setAnswer(question.id, value)}
                    />
                  </div>
                  <div className="writing-sheet-status">
                    <span className="writing-sheet-count">
                      {currentWordCount} {currentWordCount === 1 ? 'word' : 'words'} · {currentAnswerText.length}{' '}
                      {currentAnswerText.length === 1 ? 'character' : 'characters'}
                    </span>
                    <span
                      className={
                        'writing-sheet-save ' + (syncState === 'saved' ? 'is-saved' : 'is-saving')
                      }
                      title={
                        syncState === 'saved'
                          ? 'Your response is stored on this device and synced to Papertrail'
                          : 'Saving your response…'
                      }
                    >
                      <span className="sync-dot" />
                      {syncState === 'saved' ? 'Saved locally · Synced' : 'Saving…'}
                    </span>
                  </div>
                  <div className="exam-question-actions-row" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
                    <button
                      type="button"
                      disabled={isFrozen}
                      className={'flag-button ' + (answers[question.id]?.flagged ? 'selected' : '')}
                      onClick={() => setFlag(question.id)}
                    >
                      <Flag size={15} fill={answers[question.id]?.flagged ? 'currentColor' : 'none'} />
                      {answers[question.id]?.flagged ? 'Flagged to revisit' : 'Flag for review'}
                    </button>
                    {(assessment?.practice_only || ownerPreview) && question.explanation && (
                      <button
                        type="button"
                        className="button secondary small"
                        onClick={() =>
                          setCoachHintsOpen((prev) => ({ ...prev, [question.id]: !prev[question.id] }))
                        }
                      >
                        <Sparkles size={13} />
                        {coachHintsOpen[question.id] ? 'Hide Coach Hint' : 'Stuck? Reveal Breakthrough Coach Hint'}
                      </button>
                    )}
                  </div>
                  {(assessment?.practice_only || ownerPreview) && question.explanation && coachHintsOpen[question.id] && (
                    <div className="crusher-scaffold-box">
                      <strong>
                        <Zap size={13} /> Breakthrough Coach Strategy (Practice Only)
                      </strong>
                      <MathText as="p" text={question.explanation} />
                    </div>
                  )}
                </div>
              );

              return (
                <>
                  <div className="exam-question-meta">
                    <span>
                      {isSubpart ? 'SUBPART' : 'QUESTION'} {question.label || current + 1}
                    </span>
                    <span>{question.marks} marks</span>
                    <details className="rubric-scoring-details">
                      <summary>
                        <HelpCircle size={13} /> How this is calculated
                      </summary>
                      <div className="rubric-scoring-popover">
                        <strong>
                          {question.marks} mark{Number(question.marks) === 1 ? '' : 's'} available
                        </strong>
                        {Array.isArray(question.criteria) && question.criteria.length > 0 ? (
                          <ul>
                            {question.criteria.map((criterion: any, criterionIdx: number) => (
                              <li key={criterionIdx}>
                                <span>
                                  {criterion?.name ||
                                    criterion?.criterion ||
                                    criterion?.title ||
                                    `Criterion ${criterionIdx + 1}`}
                                </span>
                                <em>
                                  {criterion?.max_points ??
                                    criterion?.points ??
                                    criterion?.maxMarks ??
                                    ''}
                                </em>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p>
                            Marks follow the examiner&apos;s marking scheme: method, accuracy and
                            communication. Partial credit is awarded for correct working even when
                            the final answer is wrong.
                          </p>
                        )}
                      </div>
                    </details>
                    <SpeechButton
                      text={[effectiveSource, question.prompt].filter(Boolean).join('. ')}
                      rate={ttsRate}
                    />
                    <div className="exam-translate-inline">
                      <select
                        aria-label="Translation language"
                        value={translateLang}
                        onChange={(e) => setTranslateLang(e.target.value)}
                      >
                        <option value="es">Spanish</option>
                        <option value="fr">French</option>
                        <option value="hi">Hindi</option>
                        <option value="zh">Chinese</option>
                        <option value="ar">Arabic</option>
                        <option value="de">German</option>
                        <option value="ja">Japanese</option>
                        <option value="pt">Portuguese</option>
                      </select>
                      <button
                        type="button"
                        className="button secondary small"
                        disabled={Boolean(translationEntry?.busy)}
                        onClick={() => handleTranslateQuestion(question)}
                      >
                        <Languages size={13} />
                        {translationEntry?.busy ? 'Translating…' : 'Translate'}
                      </button>
                    </div>
                    {hasStimulus && (
                      <button
                        type="button"
                        className="button secondary small"
                        onClick={() =>
                          setSplitLayoutMode(useSplit ? 'stack' : 'split')
                        }
                        title="Switch between side-by-side split view and stacked view"
                      >
                        {useSplit ? 'Stacked View' : 'Split Stimulus View'}
                      </button>
                    )}
                  </div>

                  {useSplit ? (
                    <div
                      ref={splitShellRef}
                      className="split-exam-shell"
                      style={{ '--split-left': `${splitRatio}%` } as React.CSSProperties}
                      onPointerMove={(e) => {
                        if (!splitDraggingRef.current || !splitShellRef.current) return;
                        const rect = splitShellRef.current.getBoundingClientRect();
                        if (rect.width <= 0) return;
                        const pct = Math.max(30, Math.min(68, ((e.clientX - rect.left) / rect.width) * 100));
                        setSplitRatio(Math.round(pct));
                      }}
                      onPointerUp={() => {
                        splitDraggingRef.current = false;
                      }}
                    >
                      <aside className="split-stimulus-pane">
                        <div className="split-pane-label">SOURCE MATERIAL</div>
                        {highlightableStimulus}
                      </aside>
                      <div
                        className="split-divider-handle"
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="Resize stimulus and answer panes"
                        onPointerDown={(e) => {
                          (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
                          splitDraggingRef.current = true;
                        }}
                      />
                      <div className="split-answer-pane">
                        <div className="split-pane-label">YOUR ANSWER</div>
                        {answerWorkspaceBlock}
                      </div>
                    </div>
                  ) : (
                    <>
                      {highlightableStimulus}
                      {answerWorkspaceBlock}
                    </>
                  )}

                  {!isRunningInSeb() &&
                    assessment?.delivery_mode !== 'seb' &&
                    isAiOffTask &&
                    question &&
                    isGradableQuestion(question) && (
                      <div className="exam-ai-rule-strip tone-neutral" role="note" data-testid="student-ai-rule-banner">
                        <ShieldCheck size={14} />
                        <span>
                          <strong>{taskAiMeta.label}:</strong> {taskAiMeta.studentBanner}
                        </span>
                      </div>
                    )}

                  {tutorMode &&
                    !isAiOffTask &&
                    onRequestTutorHint &&
                    !isRunningInSeb() &&
                    assessment?.delivery_mode !== 'seb' &&
                    question &&
                    isGradableQuestion(question) && (
                    <div className="tutor-hint-bar" role="region" aria-label="Assistant guardrail guidance" data-testid="student-ai-rule-banner">
                      <div className="tutor-hint-bar-copy">
                        <Lightbulb size={15} />
                        <div>
                          <strong>{taskAiMeta.label}</strong>
                          <span>{taskAiMeta.studentBanner}</span>
                        </div>
                      </div>
                      <div className="tutor-hint-actions">
                        {(
                          taskAiLevel === 'coach'
                            ? [
                                { id: 'concept', label: 'Clarify the prompt' },
                                { id: 'check', label: 'Review my draft' },
                                { id: 'verify', label: 'Verification check' },
                              ]
                            : [
                                { id: 'concept', label: 'Conceptual hint' },
                                { id: 'next_step', label: 'Next step' },
                                { id: 'check', label: 'Check my draft' },
                              ]
                        ).map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            className="button secondary small"
                            onClick={() => {
                              const qKey = String(question.id || question.label || current);
                              const nextLevel = (hintCountByQ[qKey] || 0) + 1;
                              setHintCountByQ((prev) => ({ ...prev, [qKey]: nextLevel }));
                              const draft = answerText(answers[question.id]).trim();
                              const instruction =
                                item.id === 'concept'
                                  ? `Give me a concise conceptual nudge (Step #${nextLevel}) to unpack what this question asks.`
                                  : item.id === 'next_step'
                                    ? taskAiLevel === 'open'
                                      ? `Walk me through the next logical step with a parallel example (Step #${nextLevel}).`
                                      : `Guide me toward just the next logical step (Hint #${nextLevel}) without completing the full solution.`
                                    : item.id === 'verify'
                                      ? `Ask me 1 verification question so I can check my own reasoning against the standard.`
                                      : draft
                                        ? `Review my draft direction and point out one strength and one gap to fix before I submit — do NOT write the final answer for me.`
                                        : `I haven't started writing yet. Ask me 2 guiding questions to help me structure my first step.`;
                              const guardrailPolicy =
                                taskAiLevel === 'coach'
                                  ? 'COACH GUARDRAIL: Ask clarifying questions, highlight unclear reasoning, and review the student draft without authoring paragraphs or giving the final answer.'
                                  : taskAiLevel === 'open'
                                    ? 'OPEN EXPLORATION MODE: Explain underlying concepts clearly with a parallel worked example, and end with one short check-your-work question.'
                                    : 'STRICT HINTS-ONLY GUARDRAIL: Never reveal the complete final answer, solved numerical result, or copy-pasteable essay. Give brief, Socratic hints matched to the marks.';
                              onRequestTutorHint({
                                prompt: `[${taskAiMeta.shortLabel} · Q${question.label || current + 1}] ${instruction}`,
                                contextOverride: [
                                  guardrailPolicy,
                                  `Assessment: ${assessment?.title || 'Practice paper'} (${assessment?.subject_name || assessment?.subject_label || 'TEA'})`,
                                  `Question ${question.label || current + 1} (${question.marks ?? 1} marks): ${String(question.prompt || '').slice(0, 1200)}`,
                                  draft ? `Student current draft: ${draft.slice(0, 1000)}` : 'Student current draft: (blank)',
                                ].join('\n'),
                                studentContext: {
                                  subject: assessment?.subject_name || assessment?.subject_label || assessment?.title || '',
                                  grade: assessment?.ib_programme || '',
                                  topic: assessment?.topic || '',
                                  criterion: guardrailMeta?.rubricTitle || question?.criteria?.[0]?.name || '',
                                  draftExcerpt: draft.slice(0, 500),
                                  questionPrompt: String(question.prompt || '').slice(0, 420),
                                  aiSupportLevel: taskAiLevel,
                                },
                              });
                            }}
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="exam-footer">
                  <Button variant="secondary" disabled={!hasPreviousQuestion} onClick={() => stepQuestion(-1)}>
                      <ArrowLeft size={15} /> Previous
                    </Button>
                    <span>
                      Item {current + 1} of {questions.length}
                    </span>
                  <Button onClick={() => stepQuestion(1)} disabled={!hasNextQuestion}>
                      Next <ArrowRight size={15} />
                    </Button>
                  </div>
                </>
              );
            })()
          ) : (
            <Empty title="This paper has no questions" text="Let your teacher know that the assessment needs questions." />
          )}
            </section>
          </div>
        </div>
      )}

      {!isUntimed && seconds <= 0 && timeUpModalOpen && !assessment?.auto_submit && (
        <div className="frozen-timeup-overlay" role="dialog" aria-modal="true" aria-label="Time is up">
          <div className="frozen-timeup-card">
            <div className="frozen-timeup-icon">
              <Lock size={28} />
            </div>
            <div className="eyebrow">TIME&apos;S UP · PAPER FROZEN</div>
            <h1>Your test time has ended</h1>
            <p>
              All answer inputs are now frozen in read-only mode and your responses are safely saved. You can review your
              frozen paper, message your teacher if you need extra time, or submit your paper now.
            </p>
            <div className="frozen-timeup-actions">
              <Button variant="secondary" onClick={() => setTimeUpModalOpen(false)}>
                <ArrowLeft size={15} /> Back to test (view frozen paper)
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setTimeUpModalOpen(false);
                  setChatOpen(true);
                }}
              >
                <MessageSquare size={15} /> Chat with teacher
              </Button>
              <Button onClick={() => executeSubmit(true)}>Submit paper</Button>
            </div>
          </div>
        </div>
      )}

      {isPaused && !submitted && (
        <div className="proctor-lock-overlay" role="dialog" aria-modal="true" aria-label="Assessment paused by teacher">
          <div className="frozen-timeup-card">
            <div className="frozen-timeup-icon">
              <Hourglass size={28} />
            </div>
            <div className="eyebrow">SESSION PAUSED BY TEACHER</div>
            <h2>Your assessment clock is paused</h2>
            <p>
              Your remaining time ({timeText}) and all saved answers are preserved. Wait for your teacher to resume the
              assessment or send them a message below.
            </p>
            <div className="frozen-timeup-actions">
              <Button variant="secondary" onClick={() => setChatOpen(true)}>
                <MessageSquare size={15} /> Message teacher
              </Button>
              {teacherMode && onReturnTeacher && (
                <Button onClick={onReturnTeacher}>Switch to Teacher view</Button>
              )}
            </div>
          </div>
        </div>
      )}

      <LockdownOverlay
        open={lockdownPolicy.enabled && !submitted && !lockdownDismissed}
        status={lockdownStatus}
        fullscreen={isFullscreen}
        unsupported={fullscreenUnsupported}
        onEnterFullscreen={enterLockdownFullscreen}
        onContinueUnsecured={() => setLockdownDismissed(true)}
      />

      {(interruptionOverlay || isProctorBlocked) &&
        !submitted &&
        !(lockdownPolicy.enabled && !isFullscreen && !lockdownDismissed) && (
        <div className="proctor-lock-overlay" role="dialog" aria-modal="true" aria-label="Exam window focus alert">
          <div className="frozen-timeup-card">
            <div className="frozen-timeup-icon">
              {isProctorBlocked ? <Lock size={28} /> : <AlertTriangle size={28} />}
            </div>
            <div className="eyebrow">
              {isProctorBlocked ? 'EXAM WINDOW LOCKED · PROCTOR GATE' : 'FOCUS INTERRUPTION RECORDED'}
            </div>
            <h2>
              {isProctorBlocked
                ? 'Waiting for teacher authorization'
                : 'Return to the exam window immediately'}
            </h2>
            <p>
              {isProctorBlocked
                ? `You exceeded the maximum allowed window exits (${focusLossCount} of ${assessment?.max_focus_warnings ?? 3}). Your teacher has been alerted and must unlock this session from their dashboard before you can continue.`
                : `You left the exam screen for ${interruptionOverlay?.lastAwaySeconds ?? 1}s. Exit ${focusLossCount} of ${assessment?.max_focus_warnings ?? 3} has been logged to your teacher’s live telemetry.`}
            </p>
            <div className="frozen-timeup-actions">
              {!isProctorBlocked ? (
                <Button
                  onClick={() => {
                    setInterruptionOverlay(null);
                    if (assessment?.delivery_mode === 'focus' && !document.fullscreenElement) {
                      examScreenRef.current?.requestFullscreen?.().catch(() => {});
                    }
                  }}
                >
                  Return to exam window
                </Button>
              ) : (
                <Button
                  disabled={unlockChecking}
                  onClick={async () => {
                    setUnlockChecking(true);
                    try {
                      const data = await workspace.getAttemptStatus(attempt.id);
                      if (data) {
                        const sCount = Number(data.focus_loss_count ?? focusLossCount);
                        const sPardoned = Number(data.focus_loss_pardoned ?? focusLossPardoned);
                        setFocusLossCount(sCount);
                        setFocusLossPardoned(sPardoned);
                        const calc = computeProctorLockState({
                          focusLockEnabled: assessment?.focus_lock_enabled !== false,
                          maxFocusWarnings: assessment?.max_focus_warnings ?? 3,
                          focusLossCount: sCount,
                          focusLossPardoned: sPardoned,
                          proctorLocked: Boolean(data.proctor_locked),
                        });
                        setProctorLocked(calc.locked);
                        if (!calc.locked) {
                          setInterruptionOverlay(null);
                          setNotice('Your teacher unlocked your exam session. You may continue.');
                        } else {
                          setNotice('Still awaiting teacher unlock. Please ask your invigilator or wait a moment.');
                        }
                      }
                    } catch (err) {
                      setNotice(messageOf(err));
                    } finally {
                      setUnlockChecking(false);
                    }
                  }}
                >
                  <RefreshCw size={15} /> {unlockChecking ? 'Checking…' : 'Check unlock status'}
                </Button>
              )}
              <Button
                variant="secondary"
                onClick={() => {
                  setChatOpen(true);
                }}
              >
                <MessageSquare size={15} /> Message teacher
              </Button>
              {teacherMode && onReturnTeacher && (
                <Button variant="secondary" onClick={onReturnTeacher}>
                  Switch to Teacher view
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {chatOpen && (
        <aside className="exam-chat-drawer" role="dialog" aria-label="Direct proctor channel">
          <div className="exam-chat-head">
            <div>
              <strong>Proctor Channel · Teacher Only</strong>
              <small>Direct 1-to-1 communication with your exam invigilator</small>
            </div>
            <button type="button" className="icon-button" aria-label="Close chat" onClick={() => setChatOpen(false)}>
              <X size={16} />
            </button>
          </div>
          <div className="exam-chat-messages">
            {chatMessages.length ? (
              chatMessages.map((msg) => (
                <div key={msg.id} className={'exam-chat-bubble ' + msg.sender_role}>
                  <small>
                    {msg.sender_role === 'teacher' ? `${msg.sender_name || 'Teacher'} (Teacher)` : 'You'} ·{' '}
                    {new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </small>
                  <p>{msg.content}</p>
                </div>
              ))
            ) : (
              <div className="simple-empty">Ask a clarifying question or notify your teacher directly here.</div>
            )}
          </div>
          {chatError && <div className="exam-chat-error">{chatError}</div>}
          <form className="exam-chat-form" onSubmit={sendExamMessage}>
            <input
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Message your teacher…"
              aria-label="Message your teacher"
            />
            <Button type="submit" disabled={chatSending || !chatInput.trim()}>
              <Send size={14} /> Send
            </Button>
          </form>
        </aside>
      )}

      {calcOpen && (
        <aside className="exam-tool-drawer" role="dialog" aria-label="Scientific Calculator">
          <ScientificCalculator onClose={() => setCalcOpen(false)} />
        </aside>
      )}
      {geoOpen && (
        <aside className="exam-tool-drawer wide" role="dialog" aria-label="GeoGebra Graphing Workspace">
          <GeoGebraPanel onClose={() => setGeoOpen(false)} />
        </aside>
      )}

      <ConfirmDialog
        open={confirmSubmitOpen}
        title="Submit this assessment?"
        message="You will not be able to change your answers afterwards."
        confirmLabel="Submit paper"
        onCancel={() => setConfirmSubmitOpen(false)}
        onConfirm={() => executeSubmit(false)}
      />

      <MathGuideModal open={mathGuideOpen} onClose={() => setMathGuideOpen(false)} />

      {lightboxMedia && (
        <div
          className="modal-backdrop diagram-lightbox-backdrop"
          onClick={() => setLightboxMedia(null)}
        >
          <div
            className="diagram-lightbox-card"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Full size diagram viewer"
          >
            <div className="diagram-lightbox-head">
              <strong>{lightboxMedia.caption || 'Diagram inspection'}</strong>
              <button
                type="button"
                className="icon-button"
                aria-label="Close diagram viewer"
                onClick={() => setLightboxMedia(null)}
              >
                <X size={18} />
              </button>
            </div>
            <img src={lightboxMedia.src} alt={lightboxMedia.caption || 'Enlarged diagram'} />
          </div>
        </div>
      )}

      {flashcardsOpen && (
        <div
          className="modal-backdrop"
          onClick={() => setFlashcardsOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Interactive Flashcard Review"
        >
          <div className="modal-dialog pt-flashcard-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <div className="eyebrow">KEY TERMS &amp; CONCEPTS</div>
                <h2>Flashcard Review · {assessment?.title || 'Assessment'}</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Close flashcards"
                onClick={() => setFlashcardsOpen(false)}
              >
                <X size={17} />
              </button>
            </div>
            <div className="pt-flashcard-toolbar">
              <span>
                Card {visibleFlashcards.length ? (flashcardsIdx % visibleFlashcards.length) + 1 : 0} of{' '}
                {visibleFlashcards.length}
              </span>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <button
                  type="button"
                  className={'button secondary small ' + (flashcardsFilterPractice ? 'active' : '')}
                  onClick={() => {
                    setFlashcardsFilterPractice((prev) => !prev);
                    setFlashcardsIdx(0);
                    setFlashcardFlipped(false);
                  }}
                >
                  Only Need Practice ({practiceCardIds.size})
                </button>
              </div>
            </div>
            {(() => {
              const card = visibleFlashcards[flashcardsIdx % Math.max(1, visibleFlashcards.length)];
              if (!card) return <p>No flashcards available for this paper.</p>;
              const needsPractice = practiceCardIds.has(card.id);
              return (
                <>
                  <div
                    className={'pt-flashcard-stage ' + (flashcardFlipped ? 'is-flipped' : '')}
                    role="button"
                    tabIndex={0}
                    aria-label="Click or press Space to flip flashcard"
                    onClick={() => setFlashcardFlipped((f) => !f)}
                  >
                    <div className="pt-flashcard-inner">
                      <div className="pt-flashcard-face pt-flashcard-front">
                        <span className="eyebrow">
                          {card.questionRef} · {card.subject}
                        </span>
                        <h3>
                          <MathText text={card.term} />
                        </h3>
                        <small>Click or press Space to reveal explanation</small>
                      </div>
                      <div className="pt-flashcard-face pt-flashcard-back">
                        <span className="eyebrow">DEFINITION &amp; RUBRIC TARGET</span>
                        <div className="pt-flashcard-def">
                          <MathText text={card.definition} />
                        </div>
                        <small>Click or press Space to flip back</small>
                      </div>
                    </div>
                  </div>
                  <div className="pt-flashcard-footer">
                    <Button
                      type="button"
                      variant="secondary"
                      className="small"
                      onClick={() => {
                        setFlashcardFlipped(false);
                        setFlashcardsIdx((idx) => (idx - 1 + visibleFlashcards.length) % visibleFlashcards.length);
                      }}
                    >
                      <ArrowLeft size={14} /> Prev
                    </Button>
                    <Button
                      type="button"
                      variant={needsPractice ? 'primary' : 'secondary'}
                      className="small"
                      onClick={() => {
                        setPracticeCardIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(card.id)) next.delete(card.id);
                          else next.add(card.id);
                          return next;
                        });
                      }}
                    >
                      {needsPractice ? 'Marked: Need Practice' : 'Need More Practice'}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="small"
                      onClick={() => setFlashcardFlipped((f) => !f)}
                    >
                      <RefreshCw size={14} /> Flip (Space)
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="small"
                      onClick={() => {
                        setFlashcardFlipped(false);
                        setFlashcardsIdx((idx) => (idx + 1) % visibleFlashcards.length);
                      }}
                    >
                      Next <ArrowRight size={14} />
                    </Button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {keyRemap.suggestion && keyAssistEnabled && (
        <div
          className="missing-key-assist"
          role="status"
          aria-live="polite"
          style={{
            left: Math.max(
              12,
              Math.min(
                keyRemap.anchor?.left ?? 20,
                (typeof window !== 'undefined' ? window.innerWidth : 1280) - 330,
              ),
            ),
            top: keyRemap.anchor ? Math.max(12, keyRemap.anchor.top - 48) : undefined,
          }}
        >
          <span>
            Missing letter? <strong>{keyRemap.suggestion.word}</strong> →{' '}
            <strong>{keyRemap.suggestion.suggestion}</strong>
          </span>
          <button
            type="button"
            className="missing-key-assist-accept"
            onClick={() => keyRemap.acceptSuggestion()}
          >
            Tab
          </button>
        </div>
      )}

      <KeyRemapperModal
        open={keyRemapperOpen}
        remaps={keyRemaps}
        assistEnabled={keyAssistEnabled}
        onChange={setKeyRemaps}
        onToggleAssist={setKeyAssistEnabled}
        onVirtualKey={keyRemap.insertFromVirtualPad}
        onClose={() => setKeyRemapperOpen(false)}
      />
    </div>
  );
}

interface ProofStepItem {
  id: string;
  statement: string;
  justification: string;
}

function parseProofSteps(raw: unknown): ProofStepItem[] {
  const txt = typeof raw === 'string' ? raw : raw == null ? '' : String(raw);
  if (!txt.trim()) {
    return [{ id: 's-1', statement: '', justification: PROOF_JUSTIFICATIONS[0] }];
  }
  if (txt.trim().startsWith('[')) {
    try {
      const arr = JSON.parse(txt);
      if (Array.isArray(arr) && arr.length) {
        return arr.map((it, idx) => ({
          id: `s-${idx + 1}`,
          statement: String(it?.statement || ''),
          justification: String(it?.justification || PROOF_JUSTIFICATIONS[0]),
        }));
      }
    } catch {}
  }
  const lines = txt.split('\n').map((l) => l.trim()).filter(Boolean);
  const parsedSteps = lines.map((line, idx) => {
    const match = line.match(/^Step\s+\d+\s*:\s*(.+?)(?:\s+—\s+\[([^\]]+)\])?$/i);
    if (match) {
      return {
        id: `s-${idx + 1}`,
        statement: match[1].trim(),
        justification: (match[2] || PROOF_JUSTIFICATIONS[0]).trim(),
      };
    }
    return {
      id: `s-${idx + 1}`,
      statement: line,
      justification: PROOF_JUSTIFICATIONS[0],
    };
  });
  return parsedSteps.length ? parsedSteps : [{ id: 's-1', statement: '', justification: PROOF_JUSTIFICATIONS[0] }];
}

function serializeProofSteps(steps: ProofStepItem[]): string {
  return steps
    .map((s, idx) => `Step ${idx + 1}: ${s.statement.trim()} — [${s.justification || 'Given'}]`)
    .join('\n');
}

function SocraticInterrogationInput({
  workspace,
  question,
  value,
  disabled = false,
  onChange,
}: {
  workspace?: WorkspaceClient;
  question: any;
  value: any;
  disabled?: boolean;
  onChange: (value: any) => void;
}) {
  const thread =
    typeof value === 'object' && value !== null && Array.isArray(value.turns)
      ? value
      : {
          turns: [
            {
              role: 'ai',
              text:
                question.prompt ||
                'Welcome to Socratic Interrogation. Share your opening claim and reasoning so we can examine it step by step.',
            },
          ],
          finalAssessment: '',
        };
  const [socraticInput, setSocraticInput] = useState('');
  const [socraticBusy, setSocraticBusy] = useState(false);

  useEffect(() => {
    setSocraticInput('');
    setSocraticBusy(false);
  }, [question.id]);

  const handleSendTurn = async () => {
    const text = socraticInput.trim();
    if (!text || socraticBusy || disabled) return;
    setSocraticBusy(true);
    const nextTurns = [...(thread.turns || []), { role: 'student', text }];
    setSocraticInput('');
    try {
      const aiRes = await invokeLearningAI(workspace?.rawSb || null, {
        task: 'socratic_turn',
        prompt: question.prompt || '',
        turns: nextTurns,
      });
      const reply = String(
        aiRes?.reply ||
          aiRes?.text ||
          'That is a thoughtful angle. What concrete evidence or formal step proves that premise holds?',
      );
      const studentTurnsCount = nextTurns.filter((t: any) => t.role === 'student').length;
      const isConcluding = Boolean(aiRes?.concluding || studentTurnsCount >= 3);
      const finalAssessment = isConcluding
        ? String(
            aiRes?.assessment ||
              aiRes?.reply ||
              'Socratic dialogue completed. Your reasoning thread has been locked for grading.',
          )
        : '';
      onChange({
        turns: [...nextTurns, { role: 'ai', text: reply }],
        finalAssessment,
      });
    } catch {
      const studentTurnsCount = nextTurns.filter((t: any) => t.role === 'student').length;
      const isConcluding = studentTurnsCount >= 3;
      onChange({
        turns: [
          ...nextTurns,
          {
            role: 'ai',
            text: isConcluding
              ? 'Thank you for defending your reasoning across these turns. Your final interrogation thread is now recorded.'
              : 'Could you justify why that premise holds under counter-examples or boundary conditions?',
          },
        ],
        finalAssessment: isConcluding
          ? 'Socratic dialogue completed across 3 student reasoning turns and recorded for examiner grading.'
          : '',
      });
    } finally {
      setSocraticBusy(false);
    }
  };

  const hasFinal = Boolean(thread.finalAssessment);

  return (
    <div className="socratic-exam-container">
      <div className="focus-mode-note">
        <Brain size={15} /> Socratic Interrogation: Engage in back-and-forth dialogue with the AI examiner. Submitting is
        unlocked once the AI issues its final assessment thread (or if exam time expires, your thread saves automatically).
      </div>
      <div className="socratic-chat-thread">
        {(thread.turns || []).map((t: any, idx: number) => (
          <div key={idx} className={`socratic-message ${t.role}`}>
            <strong>{t.role === 'ai' ? 'AI Examiner' : 'You'}</strong>
            <MathText as="p" text={String(t.text || '')} />
          </div>
        ))}
        {socraticBusy && (
          <div className="socratic-message ai loading">
            <span className="spinner" /> AI Examiner is formulating a challenge…
          </div>
        )}
      </div>
      {hasFinal ? (
        <div className="socratic-final-box">
          <strong>Final Assessment &amp; Grading Thread</strong>
          <MathText as="p" text={String(thread.finalAssessment)} />
          <span className="badge success">Socratic thread completed &amp; ready to submit</span>
        </div>
      ) : (
        !disabled && (
          <div className="socratic-input-bar">
            <textarea
              rows={3}
              value={socraticInput}
              onChange={(e) => setSocraticInput(e.target.value)}
              placeholder="Reply to the AI examiner's challenge or question…"
            />
            <div className="socratic-actions">
              <Button type="button" disabled={socraticBusy || !socraticInput.trim()} onClick={handleSendTurn}>
                <Send size={14} /> Send to AI Examiner
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={socraticBusy || (thread.turns || []).filter((t: any) => t.role === 'student').length < 1}
                onClick={() => {
                  onChange({
                    ...thread,
                    finalAssessment:
                      'Student concluded Socratic dialogue session after defending reasoning turns.',
                  });
                }}
              >
                Conclude &amp; Lock Thread
              </Button>
            </div>
          </div>
        )
      )}
      {!hasFinal && (
        <div className="notice warning">
          <AlertTriangle size={14} /> <strong>Submit locked:</strong> Continue the Socratic dialogue until the AI
          examiner provides its final assessment thread before manually submitting.
        </div>
      )}
    </div>
  );
}

function ExamAnswer({
  workspace,
  question,
  value,
  disabled = false,
  canSelfCheckProof = false,
  onOpenMathGuide,
  onChange,
}: {
  workspace?: WorkspaceClient;
  question: any;
  value: any;
  disabled?: boolean;
  canSelfCheckProof?: boolean;
  onOpenMathGuide?: () => void;
  onChange: (value: any) => void;
}) {
  const [showMathPad, setShowMathPad] = useState(false);
  const [proofModeActive, setProofModeActive] = useState(Boolean(question.proof_mode));
  const [proofSteps, setProofSteps] = useState<ProofStepItem[]>(() => parseProofSteps(value));
  const [proofCheckBusy, setProofCheckBusy] = useState(false);
  const [proofCheckResult, setProofCheckResult] = useState<string>('');
  const questionType = normalizeQuestionType(question.question_type);
  const choiceOptions = resolveQuestionOptions(question);

  useEffect(() => {
    setProofModeActive(Boolean(question.proof_mode));
    if (question.proof_mode) {
      setProofSteps(parseProofSteps(value));
    }
    setProofCheckResult('');
  }, [question.id, question.proof_mode]);

  const updateProofSteps = (next: ProofStepItem[]) => {
    setProofSteps(next);
    onChange(serializeProofSteps(next));
  };

  const handleCheckProofSteps = async () => {
    setProofCheckBusy(true);
    setProofCheckResult('');
    try {
      const res = await invokeLearningAI(workspace?.rawSb ?? null, {
        task: 'proof_step_check',
        prompt: question.prompt || '',
        steps: proofSteps.map((s, i) => ({ step: i + 1, statement: s.statement, justification: s.justification })),
      });
      setProofCheckResult(
        String(res?.feedback || res?.text || 'Every step looks coherent so far. Double-check boundary cases.'),
      );
    } catch (err) {
      setProofCheckResult(messageOf(err) || 'Logical step check is unavailable right now.');
    } finally {
      setProofCheckBusy(false);
    }
  };

  if (proofModeActive) {
    return (
      <div className="proof-scratchpad">
        <div className="proof-scratchpad-head">
          <div>
            <strong>Step-by-Step Proof Scratchpad</strong>
            <small>Write one mathematical line per step using $LaTeX$ and pick the rule that justifies it.</small>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {onOpenMathGuide && (
              <Button type="button" variant="quiet" onClick={onOpenMathGuide}>
                <HelpCircle size={13} /> Math Guide
              </Button>
            )}
            {canSelfCheckProof && !disabled && (
              <Button
                type="button"
                variant="secondary"
                disabled={proofCheckBusy}
                onClick={handleCheckProofSteps}
              >
                <Sparkles size={13} /> {proofCheckBusy ? 'Checking…' : 'Check Logical Step'}
              </Button>
            )}
            {!question.proof_mode && (
              <Button type="button" variant="quiet" onClick={() => setProofModeActive(false)}>
                Plain Editor
              </Button>
            )}
          </div>
        </div>

        <div className="proof-quick-logic">
          {[
            ['∀', '$\\forall$'],
            ['∃', '$\\exists$'],
            ['⇒', '$\\implies$'],
            ['⇔', '$\\iff$'],
            ['∈', '$\\in$'],
            ['∴', '$\\therefore$'],
            ['√x', '$\\sqrt{x}$'],
            ['a/b', '$\\frac{a}{b}$'],
          ].map(([sym, latex]) => (
            <button
              key={sym}
              type="button"
              disabled={disabled}
              className="math-toolbar-btn"
              onClick={() => {
                const lastIdx = Math.max(0, proofSteps.length - 1);
                const next = proofSteps.map((st, idx) =>
                  idx === lastIdx ? { ...st, statement: st.statement ? `${st.statement} ${latex}` : latex } : st,
                );
                updateProofSteps(next);
              }}
            >
              {sym}
            </button>
          ))}
        </div>

        <div className="proof-step-list">
          {proofSteps.map((step, sIdx) => (
            <div key={step.id} className="proof-step-row">
              <span className="proof-step-num">{sIdx + 1}</span>
              <div className="proof-step-main">
                <input
                  disabled={disabled}
                  value={step.statement}
                  onChange={(e) => {
                    const next = proofSteps.map((it, idx) =>
                      idx === sIdx ? { ...it, statement: e.target.value } : it,
                    );
                    updateProofSteps(next);
                  }}
                  placeholder={`Step ${sIdx + 1} statement (e.g. $\\forall x \\in \\mathbb{R}, x^2 \\ge 0$)`}
                />
                {step.statement.trim() && (
                  <div className="proof-step-preview">
                    <MathText text={step.statement} />
                  </div>
                )}
              </div>
              <select
                aria-label={`Justification for step ${sIdx + 1}`}
                disabled={disabled}
                value={step.justification}
                onChange={(e) => {
                  const next = proofSteps.map((it, idx) =>
                    idx === sIdx ? { ...it, justification: e.target.value } : it,
                  );
                  updateProofSteps(next);
                }}
              >
                {PROOF_JUSTIFICATIONS.map((j) => (
                  <option key={j} value={j}>
                    {j}
                  </option>
                ))}
              </select>
              {!disabled && proofSteps.length > 1 && (
                <button
                  type="button"
                  className="icon-button danger-ink"
                  aria-label={`Remove step ${sIdx + 1}`}
                  onClick={() => updateProofSteps(proofSteps.filter((_, idx) => idx !== sIdx))}
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>

        {!disabled && (
          <div className="proof-scratchpad-foot">
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                updateProofSteps([
                  ...proofSteps,
                  {
                    id: `s-${Date.now()}`,
                    statement: '',
                    justification: 'Algebraic simplification',
                  },
                ])
              }
            >
              <Plus size={14} /> Add Proof Step
            </Button>
          </div>
        )}

        {proofCheckResult && (
          <div className="proof-check-feedback">
            <strong>Socratic Proof Check</strong>
            <MathText as="p" text={proofCheckResult} />
          </div>
        )}
      </div>
    );
  }

  if (question.question_type === 'socratic_interrogation') {
    return (
      <SocraticInterrogationInput
        workspace={workspace}
        question={question}
        value={value}
        disabled={disabled}
        onChange={onChange}
      />
    );
  }

  if (questionType === 'multiple_choice') {
    return (
      <div className="choice-list">
        {choiceOptions.length === 0 && (
          <p className="choice-empty-note" role="note">{missingOptionsMessage(question.question_type)}</p>
        )}
        {choiceOptions.map((option) => (
          <label className={'choice-option ' + (isChoiceSelected(value, option) ? 'chosen' : '')} key={option.value + option.label}>
            <input
              type="radio"
              name={'question-' + question.id}
              checked={isChoiceSelected(value, option)}
              disabled={disabled}
              onChange={() => onChange(choiceAnswerValue(option))}
            />
            <span>
              {option.key ? <em className="choice-key">{option.key}</em> : null}
              <MathText text={option.label} />
            </span>
          </label>
        ))}
      </div>
    );
  }
  if (questionType === 'multiple_select') {
    const selected = Array.isArray(value) ? value : [];
    return (
      <div className="choice-list">
        {choiceOptions.length === 0 && (
          <p className="choice-empty-note" role="note">{missingOptionsMessage(question.question_type)}</p>
        )}
        {choiceOptions.map((option) => (
          <label className={'choice-option ' + (isChoiceSelected(selected, option) ? 'chosen' : '')} key={option.value + option.label}>
            <input
              type="checkbox"
              checked={isChoiceSelected(selected, option)}
              disabled={disabled}
              onChange={() => {
                const next = isChoiceSelected(selected, option)
                  ? selected.filter((entry) => !isChoiceSelected(entry, option))
                  : [...selected, choiceAnswerValue(option)];
                onChange(next);
              }}
            />
            <span>
              {option.key ? <em className="choice-key">{option.key}</em> : null}
              <MathText text={option.label} />
            </span>
          </label>
        ))}
      </div>
    );
  }
  if (questionType === 'true_false') {
    const choices = choiceOptions.length ? choiceOptions : normalizeOptionList(['True', 'False']);
    return (
      <div className="choice-list horizontal-choices">
        {choices.map((option) => (
          <label className={'choice-option ' + (isChoiceSelected(value, option) ? 'chosen' : '')} key={option.value + option.label}>
            <input
              type="radio"
              name={'question-' + question.id}
              checked={isChoiceSelected(value, option)}
              disabled={disabled}
              onChange={() => onChange(choiceAnswerValue(option))}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    );
  }
  if (question.question_type === 'numeric') {
    return (
      <input
        type="number"
        step="any"
        value={value ?? ''}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Enter a number…"
      />
    );
  }
  if (question.question_type === 'fill_blank') {
    return (
      <input
        type="text"
        value={value || ''}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Type your answer…"
      />
    );
  }
  if (question.question_type === 'calculation_sci') {
    return (
      <div className="exam-text-answer-wrap">
        {!disabled && (
          <ScientificCalculator
            inline
            onInsertResult={(resultText) =>
              onChange((value ? String(value).trimEnd() + '\n' : '') + resultText)
            }
          />
        )}
        <textarea
          rows={5}
          value={value || ''}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Show your working and final numeric value with units (click Insert into Answer on the calculator above)…"
        />
        {typeof value === 'string' && /[$\\]/.test(value) && (
          <div className="math-live-preview">
            <span>Formatted Math Preview</span>
            <MathText as="div" text={value} />
          </div>
        )}
      </div>
    );
  }
  if (question.question_type === 'geogebra_graph') {
    return (
      <div className="exam-text-answer-wrap">
        <GeoGebraPanel inline configNote={question.geogebra_config || ''} />
        {!disabled && (
          <div className="exam-dictate-bar">
            <button
              type="button"
              className={'button secondary math-pad-toggle ' + (showMathPad ? 'active' : '')}
              onClick={() => setShowMathPad((s) => !s)}
            >
              {showMathPad ? 'Hide Math Keys' : 'Insert Math (√, x², a/b)'}
            </button>
          </div>
        )}
        {!disabled && showMathPad && (
          <MathToolbar
            compact
            label="Math Keys"
            onInsert={(snippet) => onChange((value ? String(value) + ' ' : '') + snippet + ' ')}
          />
        )}
        <textarea
          rows={5}
          value={value || ''}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Write down coordinates, equations, intersections, and geometric reasoning from your GeoGebra exploration…"
        />
      </div>
    );
  }
  const hasMath = typeof value === 'string' && /[$\\]/.test(value);
  return (
    <div className="exam-text-answer-wrap">
      {question.question_type === 'multimedia_response' && (
        <div className="focus-mode-note">
          <Video size={14} /> Review the attached video or reference file above, then respond clearly below.
        </div>
      )}
      {!disabled && (
        <div className="exam-dictate-bar">
          <MicTranscribeButton
            label="Dictate answer"
            onTranscript={(transcript) => onChange((value ? String(value).trim() + ' ' : '') + transcript)}
          />
          <button
            type="button"
            className={'button secondary math-pad-toggle ' + (showMathPad ? 'active' : '')}
            onClick={() => setShowMathPad((s) => !s)}
          >
            {showMathPad ? 'Hide Math Keys' : 'Insert Math (√, x², a/b)'}
          </button>
          <button
            type="button"
            className="button secondary math-pad-toggle"
            onClick={() => onChange(appendFormattedTable(String(value || ''), 2, 3))}
            title="Insert a directly editable formatted table"
          >
            + Insert Table
          </button>
          <button
            type="button"
            className="button secondary math-pad-toggle"
            onClick={() => {
              setProofModeActive(true);
              setProofSteps(parseProofSteps(value));
            }}
          >
            Proof Steps Mode
          </button>
          {onOpenMathGuide && (
            <button type="button" className="button secondary math-pad-toggle" onClick={onOpenMathGuide}>
              <HelpCircle size={13} /> Math &amp; Table Help
            </button>
          )}
        </div>
      )}
      {!disabled && showMathPad && (
        <MathToolbar
          compact={false}
          label="Math Keys"
          onInsert={(snippet) => onChange((value ? String(value) + ' ' : '') + snippet + ' ')}
        />
      )}
      <RichContentEditor
        rows={question.question_type === 'short' ? 3 : 8}
        value={String(value || '')}
        disabled={disabled}
        onChange={(next) => onChange(next)}
        placeholder={
          question.question_type === 'short'
            ? 'Write your answer… (use + Insert Table for formatted tables or $LaTeX$ for math)'
            : 'Write your response here… (click + Insert Table for live formatted tables or Insert Math for equations)'
        }
      />
    </div>
  );
}

function PublishedResults({
  workspace,
  attempt,
  onBack,
  onRetry,
  onLaunchAdaptiveDrill,
}: {
  workspace: WorkspaceClient;
  attempt: any;
  onBack: () => void;
  onRetry: (attempt: any) => void;
  onLaunchAdaptiveDrill?: (seed: {
    subject: string;
    topic: string;
    board: CurriculumBoard;
    rigor: 'crusher' | 'toughest' | 'rigorous' | 'balanced';
    weakSpots: any[];
  }) => void;
}) {
  const [results, setResults] = useState<any>(null);
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'error' | 'success'>('error');
  const [loading, setLoading] = useState(true);
  const [questionFilter, setQuestionFilter] = useState<'all' | 'review'>('all');
  const [retrying, setRetrying] = useState(false);
  const [planBusy, setPlanBusy] = useState(false);
  const [savedPlans, setSavedPlans] = useState<SavedStudyPlan[]>([]);
  const [activePlanId, setActivePlanId] = useState<string>('');
  const [cardsSaved, setCardsSaved] = useState(false);
  const [cleanStudentPrint, setCleanStudentPrint] = useState(true);
  const [philosophy] = useState(() => loadAssessmentPhilosophy());
  const [gradeRevealed, setGradeRevealed] = useState(
    () => loadAssessmentPhilosophy().gradeRevealMode === 'immediate',
  );
  const [selfPrediction, setSelfPrediction] = useState<StudentSelfPrediction | null>(null);
  const [mistakeBank, setMistakeBank] = useState<MistakeBankEntry[]>(() =>
    loadMistakeBank(String(attempt?.student_id || 'local')),
  );

  const studyPlan = useMemo(
    () => savedPlans.find((p) => p.id === activePlanId) || savedPlans[0] || null,
    [savedPlans, activePlanId],
  );
  const planOwnerId = String(attempt?.student_id || 'local');

  useEffect(() => {
    let alive = true;
    workspace
      .getPublishedResults(attempt.id)
      .then((data) => {
        if (!alive) return;
        setResults(data);
        const key = buildAssessmentPlanKey(data?.assessment?.id || attempt?.assessment_id, data?.assessment?.title);
        const existing = getSavedPlansForAssessment(planOwnerId, key);
        setSavedPlans(existing);
        if (existing.length > 0) setActivePlanId(existing[0].id);
        setLoading(false);
      })
      .catch((error) => {
        if (alive) {
          setNoticeTone('error');
          setNotice(messageOf(error));
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [attempt.id, attempt?.assessment_id, planOwnerId, workspace]);

  if (loading) {
    return (
      <div className="loading-inline">
        <span className="spinner" /> Loading published results…
      </div>
    );
  }
  if (!results) {
    return (
      <div className="page-stack">
        <Button variant="secondary" onClick={onBack}>
          <ArrowLeft size={15} /> Back
        </Button>
        <Notice tone={noticeTone}>{notice}</Notice>
      </div>
    );
  }

  const practiceReview = Boolean(results.assessment.practice_review);
  const allItems = (results.questions || []).map((question: any) => ({
    ...question,
    practice_correct: practiceReview && isGradableQuestion(question) ? answerMatchesKey(question) : null,
  }));
  const gradableItems = allItems.filter(isGradableQuestion);
  const reviewQuestions = practiceReview
    ? gradableItems.filter((question: any) => question.practice_correct === false)
    : gradableItems.filter(
        (question: any) => question.marks_awarded != null && Number(question.marks_awarded) < Number(question.marks),
      );
  const visibleQuestions = questionFilter === 'review' ? reviewQuestions : allItems;
  const total = gradableItems.reduce((sum: number, question: any) => sum + Number(question.marks_awarded || 0), 0);
  const max = gradableItems.reduce((sum: number, question: any) => sum + Number(question.marks || 0), 0);
  const autoMarked = gradableItems.filter((question: any) => question.practice_correct !== null);
  const autoScore = autoMarked.reduce(
    (sum: number, question: any) => sum + (question.practice_correct ? Number(question.marks || 0) : 0),
    0,
  );
  const autoMaximum = autoMarked.reduce((sum: number, question: any) => sum + Number(question.marks || 0), 0);
  const criterionTotals: Record<string, { awarded: number; max: number }> = {};
  gradableItems.forEach((question: any) =>
    (question.criteria || []).forEach((item: any) => {
      if (!criterionTotals[item.name]) criterionTotals[item.name] = { awarded: 0, max: 0 };
      criterionTotals[item.name].awarded += Number(item.marks_awarded || 0);
      criterionTotals[item.name].max += Number(item.max_marks || 0);
    }),
  );

  const retryReviewQuestions = async () => {
    setRetrying(true);
    setNotice('');
    try {
      const data = await workspace.startTargetedRetry(
        attempt.id,
        reviewQuestions.map((question: any) => question.id),
      );
      onRetry(data);
    } catch (error) {
      setNoticeTone('error');
      setNotice(messageOf(error));
    } finally {
      setRetrying(false);
    }
  };

  const buildStudyPlan = async () => {
    setPlanBusy(true);
    setNotice('');
    setCardsSaved(false);
    try {
      const sourceList = reviewQuestions.length ? reviewQuestions : gradableItems;
      const data = await invokeLearningAI(workspace.rawSb, {
        task: 'study_guide',
        title: results.assessment.title,
        subject: results.assessment.subject || 'General',
        items: sourceList.map((question: any) => ({
          label: question.label,
          prompt: question.prompt,
          marks: question.marks,
          marks_awarded: question.marks_awarded ?? (question.practice_correct ? question.marks : 0),
          feedback: question.feedback || question.explanation || '',
          answer_key: question.answer_key || '',
        })),
      });
      const rawPlan = data.plan || data;
      const assessmentKey = buildAssessmentPlanKey(
        results?.assessment?.id || attempt?.assessment_id,
        results?.assessment?.title,
      );
      const scoreSnap = practiceReview ? `${autoScore}/${autoMaximum}` : `${total}/${max}`;
      const { saved, allForAssessment } = saveStudyPlanVersion(planOwnerId, {
        assessmentKey,
        assessmentId: results?.assessment?.id || attempt?.assessment_id,
        assessmentTitle: results?.assessment?.title || 'Assessment',
        subject: results?.assessment?.subject || 'General',
        scoreSnapshot: scoreSnap,
        plan: rawPlan,
      });
      setSavedPlans(allForAssessment);
      setActivePlanId(saved.id);
      setNoticeTone('success');
      setNotice(`Saved Study Plan v${saved.version} for this test. Previous versions remain viewable.`);
    } catch (error) {
      setNoticeTone('error');
      setNotice(messageOf(error) || 'Could not generate a study plan right now.');
    } finally {
      setPlanBusy(false);
    }
  };

  const savePlanCards = async () => {
    const cards = (studyPlan?.flashcards || []).filter((item: any) => item.front && item.back);
    if (!cards.length) return;
    try {
      const rows = cards.map((card: any) => ({
        subject: results.assessment.subject || results.assessment.title,
        front: String(card.front).slice(0, 800),
        back: String(card.back).slice(0, 1800),
      }));
      await workspace.insertStudyCards(rows);
      setCardsSaved(true);
      setNoticeTone('success');
      setNotice(rows.length + ' flashcards added to Study Lab.');
    } catch (error) {
      setNoticeTone('error');
      setNotice(messageOf(error));
    }
  };

  const betSummary = summarizeConfidenceBetting(gradableItems);
  const heatmap = summarizeHesitationHeatmap(gradableItems);
  const peerPublishedOnly = Boolean(results.assessment.peer_published_only);
  const comebackRoadmap = computeAdaptiveMasteryRoadmap(gradableItems, criterionTotals);
  const inferredBoard: CurriculumBoard = /cambridge|igcse|a-level/i.test(String(results.assessment.ib_programme || ''))
    ? 'Cambridge'
    : /cbse|ncert/i.test(String(results.assessment.ib_programme || ''))
      ? 'CBSE'
      : 'IB';
  const displayedTotal = practiceReview ? autoScore : total;
  const displayedMax = practiceReview ? autoMaximum : max;
  const returnFlow = buildReturnFlowModel({
    total: displayedTotal,
    max: displayedMax,
    items: gradableItems,
    criterionTotals,
  });
  const scoreShown =
    gradeRevealed ||
    practiceReview ||
    philosophy.gradeRevealMode === 'immediate' ||
    !results.assessment.reveal_marks;
  const scoreRatio = displayedMax > 0 ? displayedTotal / displayedMax : 0;

  return (
    <div className={'page-stack results-page ' + (cleanStudentPrint ? 'student-print-mode print-no-grades' : '')}>
      <button type="button" className="back-button" onClick={onBack}>
        <ArrowLeft size={16} /> My attempts
      </button>
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            {practiceReview
              ? 'PRACTICE REVIEW'
              : peerPublishedOnly
                ? 'PEER REVIEW FEEDBACK'
                : scoreShown
                  ? 'FEEDBACK & RESULTS'
                  : 'FEEDBACK READY'}
          </div>
          <h1>{results.assessment.title}</h1>
          <p>
            {results.assessment.subject || 'Assessment'} · submitted{' '}
            {new Date(results.attempt.submitted_at).toLocaleString()}
          </p>
        </div>
        {practiceReview ? (
          autoMaximum > 0 ? (
            <div className="result-score practice-auto-score">
              <strong>
                {autoScore} / {autoMaximum}
              </strong>
              <span>auto-checkable marks</span>
            </div>
          ) : null
        ) : (
          !peerPublishedOnly &&
          results.assessment.reveal_marks &&
          (scoreShown ? (
            <div className="result-score">
              <strong>
                {total} / {max}
              </strong>
              <span>{max ? Math.round((total / max) * 100) : 0}%</span>
            </div>
          ) : (
            <Button type="button" variant="secondary" onClick={() => setGradeRevealed(true)}>
              See score <ArrowRight size={14} />
            </Button>
          ))
        )}
      </div>

      {/* Feedback-first sequence card: strengths & 1 next step before the number */}
      {!practiceReview && !peerPublishedOnly && results.assessment.reveal_marks && (
        <section className="section-card feedback-first-card" aria-label="Feedback before score">
          <div className="feedback-first-grid">
            <div>
              <div className="eyebrow">WHAT WORKED</div>
              <ul className="feedback-first-list">
                {returnFlow.observations.map((obs, idx) => (
                  <li key={idx}>{obs}</li>
                ))}
              </ul>
            </div>
            <div>
              <div className="eyebrow">ONE NEXT STEP</div>
              <p className="feedback-first-next">{returnFlow.oneNextStep}</p>
              {philosophy.selfAssessmentPrompt !== 'off' && (
                <div className="predict-compare-strip">
                  <span>Optional check — before or alongside score, how did this attempt feel?</span>
                  <div className="predict-btn-row" role="group" aria-label="Self-read estimate">
                    {(
                      [
                        ['met_standard', 'Met standard'],
                        ['close', 'Close'],
                        ['still_building', 'Still building'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className={`button small ${selfPrediction === id ? 'primary' : 'secondary'}`}
                        onClick={() => setSelfPrediction(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {selfPrediction && scoreShown && (
                    <small className="muted" style={{ display: 'block', marginTop: 6 }}>
                      {comparePredictionWithRatio(selfPrediction, scoreRatio)}
                    </small>
                  )}
                </div>
              )}
            </div>
          </div>

          {scoreShown ? (
            <div className="what-grade-means-box">
              <div className="what-grade-means-copy">
                <strong>What this grade means:</strong>{' '}
                <span>{returnFlow.whatThisGradeMeans}</span>
                {returnFlow.highestLeverageCriterion && (
                  <span className="muted" style={{ display: 'block', marginTop: 4, fontSize: 12.5 }}>
                    Highest-leverage area: <strong>{returnFlow.highestLeverageCriterion.name}</strong> ({returnFlow.highestLeverageCriterion.statusText} — {returnFlow.highestLeverageCriterion.awarded}/{returnFlow.highestLeverageCriterion.max}).
                  </span>
                )}
                {returnFlow.stopHereNote && (
                  <span className="trail-standard-met" style={{ display: 'block', marginTop: 4, fontSize: 12.5 }}>
                    {returnFlow.stopHereNote}
                  </span>
                )}
              </div>
              <Button type="button" variant="quiet" onClick={onBack}>
                Done for now
              </Button>
            </div>
          ) : (
            <div className="feedback-reveal-footer">
              <span className="muted">
                Read the notes above first if helpful — or view your score anytime.
              </span>
              <Button type="button" onClick={() => setGradeRevealed(true)}>
                See score ({max} pts max) <ArrowRight size={14} />
              </Button>
            </div>
          )}
        </section>
      )}

      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}
      {scoreShown && comebackRoadmap.totalMax > 0 && (practiceReview || results.assessment.reveal_marks) && (
        <section className="section-card comeback-coach-card" aria-label="Adaptive Comeback Coach">
          <div className="section-heading">
            <div>
              <div className="eyebrow">
                <TrendingUp size={13} /> ADAPTIVE COMEBACK COACH · {comebackRoadmap.tierLabel.toUpperCase()}
              </div>
              <h2>Turn lost marks into school-exam dominance</h2>
              <p>{comebackRoadmap.encouragementHeadline}</p>
            </div>
            {onLaunchAdaptiveDrill && (
              <Button
                type="button"
                onClick={() =>
                  onLaunchAdaptiveDrill({
                    subject: results.assessment.subject || results.assessment.title || 'Subject Mastery',
                    topic:
                      comebackRoadmap.weakestTargets[0]?.promptPreview.slice(0, 60) ||
                      results.assessment.topic ||
                      results.assessment.title ||
                      'Weakest Topics',
                    board: inferredBoard,
                    rigor: comebackRoadmap.recommendedRigor,
                    weakSpots: comebackRoadmap.weakestTargets,
                  })
                }
              >
                <Zap size={15} /> Forge Adaptive Crusher Drill
              </Button>
            )}
          </div>
          <div className="comeback-coach-grid">
            <div className="comeback-stat-box">
              <span>Marks Recoverable</span>
              <strong>+{comebackRoadmap.marksLeftOnTable} pts</strong>
              <small>Current strict base: {comebackRoadmap.overallPercent}%</small>
            </div>
            {comebackRoadmap.nearestBreakthrough && (
              <div className="comeback-stat-box">
                <span>Nearest Score Jump ({comebackRoadmap.nearestBreakthrough.focusLabel})</span>
                <strong>{comebackRoadmap.nearestBreakthrough.projectedPercent}% projected</strong>
                <small>+{comebackRoadmap.nearestBreakthrough.targetGainMarks} marks immediately in reach</small>
              </div>
            )}
            {comebackRoadmap.criterionGaps[0] && (
              <div className="comeback-stat-box">
                <span>Priority Criterion</span>
                <strong>{comebackRoadmap.criterionGaps[0].name}</strong>
                <small>
                  {comebackRoadmap.criterionGaps[0].awarded}/{comebackRoadmap.criterionGaps[0].max} (
                  {comebackRoadmap.criterionGaps[0].percent}%)
                </small>
              </div>
            )}
          </div>
          {comebackRoadmap.weakestTargets.length > 0 && (
            <div className="comeback-breakthrough-chip">
              <Target size={14} />
              <span>
                <strong>Top Pinpoint Shifts:</strong>{' '}
                {comebackRoadmap.weakestTargets
                  .slice(0, 3)
                  .map((w) => `Q${w.label} (−${w.lostMarks}m: ${w.misconceptionHint})`)
                  .join(' · ')}
              </span>
            </div>
          )}
        </section>
      )}
      {(practiceReview || results.assessment.reveal_marks || gradableItems.length > 0) && (
        <div className="review-toolbar">
          <div className="review-filters" role="group" aria-label="Filter questions">
            <button
              type="button"
              className={questionFilter === 'all' ? 'selected' : ''}
              onClick={() => setQuestionFilter('all')}
            >
              All questions <span>({gradableItems.length})</span>
            </button>
            <button
              type="button"
              className={questionFilter === 'review' ? 'selected' : ''}
              onClick={() => setQuestionFilter('review')}
            >
              {practiceReview ? 'Missed on auto-check' : 'Review needed'} <span>({reviewQuestions.length})</span>
            </button>
          </div>
          <div className="ai-key-actions">
            <label className="checkline print-controls" style={{ fontSize: 12 }}>
              <input
                type="checkbox"
                checked={cleanStudentPrint}
                onChange={(e) => setCleanStudentPrint(e.target.checked)}
              />
              Student mode print (hide grading)
            </label>
            <Button type="button" variant="secondary" onClick={() => window.print()}>
              <Printer size={15} /> Print / PDF
            </Button>
            <Button type="button" variant="secondary" onClick={buildStudyPlan} disabled={planBusy}>
              <BookMarked size={15} />
              {planBusy
                ? 'Building plan…'
                : savedPlans.length > 0
                  ? `New study plan (v${savedPlans[0].version + 1})`
                  : 'Create & save study plan'}
            </Button>
            {reviewQuestions.length > 0 && (
              <Button onClick={retryReviewQuestions} disabled={retrying}>
                <ArrowRight size={15} />
                {retrying ? 'Starting retry…' : 'Retry ' + reviewQuestions.length + ' questions'}
              </Button>
            )}
          </div>
        </div>
      )}
      {studyPlan && (() => {
        const assessmentKey = buildAssessmentPlanKey(
          results?.assessment?.id || attempt?.assessment_id,
          results?.assessment?.title,
        );
        const totalAreas = (studyPlan.focus_areas || []).length;
        const doneAreas = (studyPlan.focus_areas || []).filter((_: unknown, i: number) =>
          (studyPlan.checkedTopics || []).includes(`area-${i}`),
        ).length;
        return (
          <section className="section-card study-plan-card">
            <div className="section-heading">
              <div>
                <div className="eyebrow">
                  SAVED STUDY PLAN · V{studyPlan.version}
                  {studyPlan.pinned ? ' · PINNED' : ''}
                  {studyPlan.scoreSnapshot ? ` · SCORE ${studyPlan.scoreSnapshot}` : ''}
                </div>
                <h2>Focus areas from this paper</h2>
                <p>{studyPlan.summary}</p>
                <small className="muted tabular-nums">
                  Saved {new Date(studyPlan.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                  {totalAreas > 0 ? ` · ${doneAreas} of ${totalAreas} completed` : ''}
                </small>
              </div>
              <div className="study-plan-head-actions">
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    toggleStudyPlanPin(planOwnerId, studyPlan.id);
                    setSavedPlans(getSavedPlansForAssessment(planOwnerId, assessmentKey));
                  }}
                >
                  {studyPlan.pinned ? 'Unpin' : 'Pin version'}
                </button>
                <button
                  type="button"
                  className="text-button danger"
                  onClick={() => {
                    removeSavedStudyPlan(planOwnerId, studyPlan.id);
                    const next = getSavedPlansForAssessment(planOwnerId, assessmentKey);
                    setSavedPlans(next);
                    setActivePlanId(next[0]?.id || '');
                  }}
                >
                  Delete
                </button>
                {studyPlan.flashcards?.length > 0 && (
                  <Button
                    type="button"
                    variant={cardsSaved ? 'secondary' : 'primary'}
                    disabled={cardsSaved}
                    onClick={savePlanCards}
                  >
                    <BookMarked size={15} />
                    {cardsSaved ? 'Saved to Study Lab' : 'Save ' + studyPlan.flashcards.length + ' flashcards'}
                  </Button>
                )}
              </div>
            </div>

            {savedPlans.length > 1 && (
              <div className="study-plan-versions" role="tablist" aria-label="Saved study plan versions">
                <span>Saved versions ({savedPlans.length}):</span>
                {savedPlans.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    role="tab"
                    aria-selected={p.id === studyPlan.id}
                    className={'study-plan-ver-btn ' + (p.id === studyPlan.id ? 'active' : '')}
                    onClick={() => {
                      setActivePlanId(p.id);
                      setCardsSaved(false);
                    }}
                  >
                    v{p.version}
                    {p.pinned ? ' ★' : ''} · {new Date(p.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                  </button>
                ))}
              </div>
            )}

            <div className="study-plan-areas">
              {(studyPlan.focus_areas || []).map((area: any, idx: number) => {
                const key = `area-${idx}`;
                const checked = (studyPlan.checkedTopics || []).includes(key);
                return (
                  <article key={idx} className={checked ? 'is-done' : ''}>
                    <label className="study-plan-check-row">
                      <input
                        type="checkbox"
                        className="pt-study-native-checkbox"
                        checked={checked}
                        onChange={() => {
                          toggleStudyPlanTopicCheck(planOwnerId, studyPlan.id, key);
                          setSavedPlans(getSavedPlansForAssessment(planOwnerId, assessmentKey));
                        }}
                      />
                      <span
                        className={`pt-study-check ${checked ? 'is-checked' : ''}`}
                        key={`study-check-${key}-${checked ? 'on' : 'off'}`}
                        aria-hidden="true"
                      >
                        <svg viewBox="0 0 16 16" fill="none">
                          <path
                            className="pt-check-path"
                            d="M3.5 8.5L6.5 11.5L12.5 5"
                            stroke="currentColor"
                            strokeWidth="2.1"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </span>
                      <strong>{area.topic}</strong>
                    </label>
                    <p>{area.why}</p>
                    <small>Next step: {area.action}</small>
                  </article>
                );
              })}
            </div>
          </section>
        );
      })()}
      {betSummary.totalWagered > 0 && (
        <section className="section-card confidence-bet-scorecard">
          <div className="section-heading">
            <div>
              <div className="eyebrow">
                <Coins size={13} /> CONFIDENCE BETTING SCORECARD
              </div>
              <h2>Wager outcomes</h2>
              <p>
                Total wagered: <strong>{betSummary.totalWagered} pts</strong> · {betSummary.wins} won ·{' '}
                {betSummary.pushes} push · {betSummary.losses} lost
                {betSummary.pending ? ` · ${betSummary.pending} awaiting grading` : ''}
              </p>
            </div>
            <div className={'confidence-net-pill ' + (betSummary.netPoints > 0 ? 'won' : betSummary.netPoints < 0 ? 'lost' : 'push')}>
              <strong>
                {betSummary.netPoints > 0 ? `+${betSummary.netPoints}` : betSummary.netPoints} pts
              </strong>
              <span>net multiplier score</span>
            </div>
          </div>
        </section>
      )}
      {heatmap.items.length > 0 &&
        (heatmap.totalFocusSeconds > 0 ||
          heatmap.totalBackspaces > 0 ||
          heatmap.items.some((item) => item.hoverSeconds > 0)) && (
          <section className="section-card hesitation-heatmap-card">
            <div className="section-heading">
              <div>
                <div className="eyebrow">
                  <Activity size={13} /> PANIC &amp; HESITATION HEATMAP
                </div>
                <h2>Where you hesitated most</h2>
                <p>
                  Tracks cursor hover duration, backspaces, and active focus time per question.
                  {heatmap.hottest
                    ? ` Highest friction on Q${heatmap.hottest.label} (${heatmap.hottest.panicScore}% index · ${heatmap.hottest.backspaces} backspaces · ${heatmap.hottest.focusSeconds}s).`
                    : ''}
                </p>
              </div>
              <div className="hesitation-totals">
                <span>{heatmap.totalFocusSeconds}s focus</span>
                <span>{heatmap.totalBackspaces} backspaces</span>
              </div>
            </div>
            <div className="hesitation-heatmap-grid">
              {heatmap.items.map((cell) => (
                <div key={cell.questionId} className={'hesitation-tile heat-' + cell.level}>
                  <div className="hesitation-tile-top">
                    <strong>Q{cell.label}</strong>
                    <span>{cell.panicScore}%</span>
                  </div>
                  <div className="hesitation-tile-meta">
                    <span>Focus {cell.focusSeconds}s</span>
                    <span>Hover {cell.hoverSeconds}s</span>
                    <span>{cell.backspaces} del</span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      {results.assessment.reveal_marks && Object.keys(criterionTotals).length > 0 && (
        <section className="section-card result-criteria">
          <h2>Criterion totals</h2>
          {Object.entries(criterionTotals).map(([name, item]) => (
            <div className="grade-total-row" key={name}>
              <span>{name}</span>
              <strong>
                {item.awarded} / {item.max}
              </strong>
            </div>
          ))}
        </section>
      )}
      {gradableItems.length > 0 && (
        <DiagnosticStudyPlanCard
          questions={gradableItems}
          subject={results.assessment.subject || 'General'}
          studentId={planOwnerId}
          submittedAtMs={results.attempt?.submitted_at ? Date.parse(results.attempt.submitted_at) : undefined}
        />
      )}
      {!practiceReview && !peerPublishedOnly && results.assessment.reveal_marks && gradableItems.length > 0 && (
        <AppealStudio
          workspace={workspace}
          attempt={attempt}
          assessment={results.assessment}
          questions={gradableItems}
          studentId={planOwnerId}
          studentName={String(
            results.attempt?.student_name || attempt?.student?.display_name || attempt?.student_name || 'Student',
          )}
        />
      )}
      {questionFilter === 'review' && visibleQuestions.length === 0 && (
        <Empty title="Nothing to retry here" text="Every marked question earned its full marks." />
      )}
      {visibleQuestions.map((question: any, index: number) => {
        if (question.question_type === 'section') {
          return (
            <div className="grade-section-divider" key={question.id}>
              <div className="eyebrow">SECTION</div>
              <h2>{question.label || question.prompt || 'Section'}</h2>
              {question.prompt && question.label && question.prompt !== question.label && <p>{question.prompt}</p>}
            </div>
          );
        }
        if (question.question_type === 'content') {
          return (
            <div className="grade-content-card" key={question.id}>
              {question.label && <strong>{question.label}</strong>}
              {question.prompt && <p>{question.prompt}</p>}
              {question.source && <p>{question.source}</p>}
              {question.image_data_url && (
                <div className="question-media-preview">
                  <img src={question.image_data_url} alt={question.label || 'Stimulus graphic'} />
                </div>
              )}
            </div>
          );
        }
        const betOutcome = computeConfidenceBettingOutcome({
          wager: question.confidence_wager,
          marksAwarded:
            practiceReview && question.practice_correct !== null
              ? question.practice_correct
                ? question.marks
                : 0
              : results.assessment.reveal_marks
                ? question.marks_awarded
                : null,
          maxMarks: question.marks,
        });
        return (
        <article className="result-question" key={question.id}>
          <div className="result-q-title">
            <strong>Question {question.label || index + 1}</strong>
            <div className="result-q-badges">
              {betOutcome.wager > 0 && (
                <span className={'confidence-outcome-pill outcome-' + betOutcome.outcome}>
                  <Coins size={12} /> {betOutcome.badgeText}
                </span>
              )}
              {practiceReview ? (
                question.practice_correct === null ? (
                  <span>Self-check</span>
                ) : (
                  <span
                    className={`pt-verify-pill ${question.practice_correct ? 'is-verified' : 'is-revisit'}`}
                  >
                    <AnimatedCheckBadge
                      variant={question.practice_correct ? 'verified' : 'revisit'}
                      size={14}
                      label={`${question.practice_correct ? 'Matched' : 'Revisit'} · ${
                        question.practice_correct ? question.marks : 0
                      }/${question.marks}`}
                    />
                  </span>
                )
              ) : (
                !peerPublishedOnly &&
                results.assessment.reveal_marks && (
                  <span
                    className={`pt-verify-pill ${
                      question.marks_awarded != null && Number(question.marks_awarded) >= Number(question.marks)
                        ? 'is-verified'
                        : ''
                    }`}
                  >
                    {question.marks_awarded != null && (
                      <AnimatedCheckBadge
                        variant={Number(question.marks_awarded) >= Number(question.marks) ? 'verified' : 'completion'}
                        size={13}
                      />
                    )}
                    {question.marks_awarded ?? '—'} / {question.marks}
                  </span>
                )
              )}
            </div>
          </div>
          {question.source && (
            <div className="exam-source result-source">
              <MathText as="p" text={question.source} />
              <SpeechButton text={question.source} />
            </div>
          )}
          {question.graph_config && (
            <div style={{ margin: '10px 0' }}>
              <FunctionPlotter graphConfig={question.graph_config} height={210} compact />
            </div>
          )}
          {question.scene_json && (
            <SceneStimulus scene={question.scene_json} caption={question.media_caption} />
          )}
          {question.image_data_url && (
            <div className="question-media-preview">
              <img src={question.image_data_url} alt={question.media_caption || `Diagram for question ${question.label || index + 1}`} />
              {question.media_caption && <small className="media-figure-caption">{question.media_caption}</small>}
            </div>
          )}
          <MathText as="p" text={question.prompt} />
          {practiceReview && question.practice_correct !== null && (
            <div className={'practice-answer-status ' + (question.practice_correct ? 'correct' : 'missed')}>
              <div className="practice-answer-status-head">
                <AnimatedCheckBadge
                  variant={question.practice_correct ? 'verified' : 'revisit'}
                  size={15}
                />
                <strong>{question.practice_correct ? 'You matched the answer guide.' : 'Use this one for another try.'}</strong>
              </div>
              {question.answer_key && (
                <>
                  <p>
                    <span>ANSWER GUIDE</span>
                    <MathText text={question.answer_key} />
                  </p>
                  <SpeechButton text={question.answer_key} />
                </>
              )}
            </div>
          )}
          {results.assessment.reveal_marks && !practiceReview && question.criteria?.length > 0 && (() => {
            const bands = buildCriterionBreakdownBands(question.criteria);
            return (
              <div className="rubric-breakdown-panel" aria-label="Analytic Rubric Breakdown">
                <div className="rubric-breakdown-head">
                  <span>Analytic Rubric Breakdown</span>
                  <span className="muted tabular-nums">{bands.length} {bands.length === 1 ? 'criterion' : 'criteria'}</span>
                </div>
                {bands.map((band, criterionIndex) => (
                  <div className="rubric-band-row" key={criterionIndex}>
                    <div className="rubric-band-top">
                      <strong>{band.name}</strong>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <span className={`rubric-band-label tone-${band.bandTone}`}>{band.bandLabel}</span>
                        <span className="tabular-nums">
                          {band.awarded ?? '—'} / {band.maxMarks}
                        </span>
                      </div>
                    </div>
                    <div className="rubric-band-bar">
                      <div
                        className={`rubric-band-bar-fill tone-${band.bandTone}`}
                        style={{ width: `${band.percent ?? 0}%` }}
                      />
                    </div>
                    <small className="muted">{band.gapNote}</small>
                  </div>
                ))}
              </div>
            );
          })()}
          {results.assessment.reveal_responses && (
            <div className="result-response">
              <span>YOUR RESPONSE</span>
              <MathText as="p" text={answerText(question.answer)} />
              <SpeechButton text={answerText(question.answer)} />
            </div>
          )}
          {practiceReview && question.explanation && (
            <div className="feedback-box">
              <strong>Why this answer works</strong>
              <MathText as="p" text={question.explanation} />
              <SpeechButton text={question.explanation} />
            </div>
          )}
          {results.assessment.reveal_feedback && !practiceReview && question.feedback && (
            <div className="feedback-box">
              <strong>Teacher feedback</strong>
              <MathText as="p" text={question.feedback} />
              <SpeechButton text={question.feedback} />
            </div>
          )}
          {results.assessment.reveal_marks && !practiceReview && (
            <GradingAuditDisclosure
              role="student"
              criteria={(Array.isArray(question.criteria) ? question.criteria : []).map((criterion: any) => ({
                id: criterion.id ?? criterion.criterion_id,
                name: criterion.name,
                max_marks: criterion.max_marks,
                marks_awarded: criterion.marks_awarded,
              }))}
              feedback={question.feedback}
              studentAnswer={answerText(question.answer)}
              objective={['multiple_choice', 'true_false', 'numeric'].includes(
                normalizeQuestionType(question.question_type),
              )}
              hasAiSuggestion={Boolean(question.feedback)}
            />
          )}
          {Array.isArray(question.peer_reviews) && question.peer_reviews.length > 0 && (
            <div className="peer-reviews-inspector">
              <div className="eyebrow">PEER FEEDBACK</div>
              <div className="peer-review-cards">
                {question.peer_reviews.map((pr: any, pIdx: number) => (
                  <article key={pIdx} className="peer-review-card">
                    <div>
                      <strong>{pr.reviewer_name || `Peer Reviewer ${pIdx + 1}`}</strong>
                      <span>
                        {pr.marks_awarded} / {question.marks} marks
                        {pr.published_at ? ` · Published ${new Date(pr.published_at).toLocaleDateString()}` : ''}
                      </span>
                    </div>
                    {pr.feedback && <MathText as="p" text={pr.feedback} />}
                  </article>
                ))}
              </div>
            </div>
          )}
          {!peerPublishedOnly && (() => {
            const mistakeId = `${attempt.id}:${question.id}`;
            const savedToBank = mistakeBank.some((m) => m.id === mistakeId);
            const lostNote = practiceReview
              ? question.practice_correct
                ? 'Matched guide'
                : `0/${question.marks} auto-check`
              : `${question.marks_awarded ?? '—'}/${question.marks} marks`;
            return (
              <div className="result-question-learn-actions">
                {onLaunchAdaptiveDrill && (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() =>
                      onLaunchAdaptiveDrill({
                        subject: results.assessment.subject || 'General',
                        topic: String(question.prompt || results.assessment.title || '').slice(0, 72),
                        board: inferredBoard,
                        rigor: comebackRoadmap.recommendedRigor,
                        weakSpots: [
                          {
                            label: question.label || String(index + 1),
                            promptPreview: String(question.prompt || '').slice(0, 140),
                            lostMarks: Math.max(
                              0,
                              Number(question.marks || 0) - Number(question.marks_awarded ?? (question.practice_correct ? question.marks : 0)),
                            ),
                            misconceptionHint: question.feedback || question.explanation || 'Targeted variant practice',
                          },
                        ],
                      })
                    }
                  >
                    <RefreshCw size={13} /> Retry similar question
                  </Button>
                )}
                <Button
                  type="button"
                  variant={savedToBank ? 'secondary' : 'quiet'}
                  onClick={() => {
                    const next = savedToBank
                      ? removeMistakeBankEntry(mistakeBank, mistakeId)
                      : upsertMistakeBankEntry(mistakeBank, {
                          id: mistakeId,
                          subject: results.assessment.subject || 'General',
                          assessmentTitle: results.assessment.title || 'Assessment',
                          label: question.label || String(index + 1),
                          topicOrStandard: question.bloom_level || results.assessment.subject || 'Review',
                          promptPreview: String(question.prompt || '').slice(0, 160),
                          lostMarksNote: lostNote,
                        });
                    setMistakeBank(next);
                    saveMistakeBank(planOwnerId, next);
                    window.dispatchEvent(
                      new CustomEvent('papertrail:mistake-bank-changed', { detail: { studentId: planOwnerId } }),
                    );
                    setNoticeTone('success');
                    setNotice(
                      savedToBank
                        ? `Removed Q${question.label || index + 1} from Mistake Bank.`
                        : `Saved Q${question.label || index + 1} to your Mistake Bank on Home.`,
                    );
                  }}
                >
                  <BookMarked size={13} />
                  {savedToBank ? 'Saved in Mistake Bank' : 'Save to Mistake Bank'}
                </Button>
              </div>
            );
          })()}
        </article>
        );
      })}
    </div>
  );
}
