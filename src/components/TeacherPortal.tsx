import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Copy,
  FileDown,
  FilePlus2,
  GraduationCap,
    Layers,
    LayoutDashboard,
    Link2,
    Mic,
    Plus,
  Printer,
  Save,
  Search,
    Settings2,
    ShieldCheck,
    SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { SavedGradingPrompt, WorkspaceClient } from '../lib/cloudClient';
import { invokeLearningAI } from '../lib/geminiClient';
import {
  BUILT_IN_GRADING_PRESETS,
  CURRICULUM_BOARDS,
  CurriculumBoard,
  IB_PROGRAMMES,
  answerText,
  cleanSingleQuestionFeedback,
  computeHierarchicalQuestionLabels,
  isGradableQuestion,
} from '../lib/paperUtils';
import { messageOf } from '../lib/storageUtils';
import { downloadAssessmentOverviewMatrixPdf } from '../lib/matrixPdfExport';
import {
  DEFAULT_EXACT_TEMPLATE_ROWS,
  ExamGeneratorMode,
  ExactTemplateRow,
  IB_FAST_PAPER_GLOBAL_CONTEXTS,
  buildNuancedExamDirective,
  computeExactTemplateTotals,
} from '../lib/examBlueprint';
import { useTeacherAvatar } from './TeacherAvatarWidget';
import { TeachingAiConfigPanel } from './TeachingAiConfigPanel';
import { QuickStartGuideCard, SAMPLE_BIOLOGY_DRAFT } from './QuickStartGuideCard';
import {
  QuickStartTourModal,
  hasCompletedQuickStartTour,
} from './QuickStartTourModal';
import { ClassInsightEmpathyCard } from './ClassInsightEmpathyCard';
import { emitSyncStatus } from './SyncStatusIndicator';
import { AssessmentPhilosophyCard } from './AssessmentPhilosophyCard';
import { AnimatedCheckBadge } from './AnimatedCheckBadge';
import {
  TEACHER_NOTICED_TEMPLATES,
  checkFeedbackSpecificity,
  loadAssessmentPhilosophy,
  recordTeacherNoticedNote,
} from '../lib/growthCompanion';
import {
  gradeAssessmentOffline,
  gradeQuestionOffline,
  type OfflineAssessmentGradeReport,
} from '../lib/offlineGrader';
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
  filterResourcesByHierarchy,
  formatSubjectBreadcrumb,
  getSubSubjects,
  getTopLevelSubjects,
  getTopicsForParent,
  resizeCriterionTargets,
  resizeSectionDrafts,
  resizeSectionQuestions,
  syncQuestionTotalAcrossSections,
  updateCriterionTarget,
  updateDynamicQuestionSlot,
} from '../lib/subjectHierarchy';
import {
  Button,
  ConfirmDialog,
  Empty,
  Field,
  Notice,
  SchemaUpgradeBanner,
  Shell,
  Stat,
  StatusLabel,
} from './UI';
import { AnalyticsPanel } from './AnalyticsPanel';
import { Builder } from './Builder';
import { CopyPaperModal, type CopyPaperDraftPayload } from './CopyPaperModal';
import { GradingMatrix } from './GradingMatrix';
import { ErrorBoundary } from './ErrorBoundary';
import { MathText } from './MathText';
import { AccountSettings } from './AccountSettings';
import { BulkExportModal } from './BulkExportModal';
import { SubjectManager } from './SubjectManager';
import { CurriculumBoardStudio } from './CurriculumBoardStudio';
import { DebateStudio } from './DebateStudio';
import { LangLitStudio } from './LangLitStudio';
import { AdminWorkspace } from './AdminWorkspace';
import { ClassInvitePrivacyPanel } from './ClassInvitePrivacyPanel';
import { BlindModerationQueue } from './BlindModerationQueue';
import { BoardStudioPanel } from './BoardStudioPanel';
import { PeerReviewStudio } from './PeerReviewStudio';
import { AppealsModerationQueue } from './AppealsModerationQueue';
import { LiveExamCommandCenter } from './LiveExamCommandCenter';
import { AdaptiveIntelligenceHub } from './AdaptiveIntelligenceHub';
import { LivePaletteStudio } from './LivePaletteStudio';
import { LibraryImportCenter } from './LibraryImportCenter';
import { GradingDiscrepancyModal } from './GradingDiscrepancyModal';
import {
  applyGradingResolution,
  validateGradesAgainstMetadata,
  type GradingResolutionAction,
} from '../lib/gradingValidator';
import { runBoundedPool } from '../lib/runBoundedPool';
import { gradeObjectiveQuestion } from '../lib/objectiveGrading';
import { GRADING_EVIDENCE_CONTRACT, validateGradeResponse } from '../lib/gradingResponseSchema';
import { GradingAuditDisclosure } from './GradingAuditDisclosure';
import { AssessmentPdfExportModal } from './AssessmentPdfExportModal';
import { QuestionBankManager } from './QuestionBankManager';
import {
  CustomExamGeneratorModal,
  type CustomPaperGeneratorDraft,
} from './CustomExamGeneratorModal';
import {
  buildStudentAssessmentReportHtml,
  printStudentAssessmentReportHtml,
} from '../lib/studentReportPdfEngine';
import { saveTrainingRecord } from '../lib/trainingBankEngine';
import type { ReadyPaperPreset } from '../lib/readyMadePapers';

export function TeacherPortal({
  profile,
  workspace,
  demoMode,
  onSignOut,
  onPractice,
  onOpenChatbot,
  chatbotDraft = null,
  palette,
  onChangePalette,
}: {
  profile: { id: string; display_name: string; username?: string | null; palette?: string };
  workspace: WorkspaceClient;
  demoMode: boolean;
  onSignOut: () => void;
  onPractice: (assessment: any) => void;
  onOpenChatbot?: () => void;
  chatbotDraft?: { nonce: number; questions: any[] } | null;
  palette?: string;
  onChangePalette?: (paletteId: string) => void;
}) {
  const [tab, setTab] = useState('overview');
  const [assessments, setAssessments] = useState<any[]>([]);
  const [subjects, setSubjects] = useState<any[]>([]);
  const [criteria, setCriteria] = useState<any[]>([]);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState('');
  const [studioDraft, setStudioDraft] = useState<{ nonce: number; questions: any[] } | null>(null);
  const [noticeTone, setNoticeTone] = useState<'info' | 'success' | 'error'>('info');
  const [schemaNotice, setSchemaNotice] = useState('');
  const [tourOpen, setTourOpen] = useState<boolean>(() => !hasCompletedQuickStartTour());
  const [builder, setBuilder] = useState<any>(null);
  const [chosenAssessment, setChosenAssessment] = useState('');
  const [activeAttempt, setActiveAttempt] = useState<any>(null);
  const [quickMakerOpen, setQuickMakerOpen] = useState(false);
  const [quickMakerPreset, setQuickMakerPreset] = useState<ReadyPaperPreset | null>(null);
  const [customGenOpen, setCustomGenOpen] = useState(false);
  const [customGenBase, setCustomGenBase] = useState<any>(null);
  const [customGenMode, setCustomGenMode] = useState<'scratch' | 'variant' | 'weakness'>('scratch');
  const [trainingBanner, setTrainingBanner] = useState<{
    title: string;
    subject: string;
    board?: string;
    questions: any[];
  } | null>(null);
  const [copyPaperOpen, setCopyPaperOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<any>(null);
  const [deleting, setDeleting] = useState(false);
  const lastDraftNonceRef = useRef<number>(0);

  const showNotice = useCallback((text: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setNotice(text);
    setNoticeTone(tone);
  }, []);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const data = await workspace.listTeacherWorkspace();
      setSubjects(data.subjects || []);
      setCriteria(data.criteria || []);
      setAssessments(data.assessments || []);
    } catch (error) {
      showNotice(messageOf(error), 'error');
    } finally {
      setBusy(false);
    }
  }, [workspace, showNotice]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (chatbotDraft && chatbotDraft.nonce > lastDraftNonceRef.current) {
      lastDraftNonceRef.current = chatbotDraft.nonce;
      if (!builder) {
        setBuilder({ isNew: true });
      }
      setActiveAttempt(null);
    }
  }, [chatbotDraft, builder]);

  const openBuilder = (assessment: any) => {
    setBuilder(assessment || { isNew: true });
    setNotice('');
  };

  const current = assessments.find((item) => item.id === chosenAssessment);

  const toggleStatus = async (assessment: any) => {
    const next = assessment.status === 'open' ? 'closed' : 'open';
    try {
      await workspace.patchAssessment(assessment.id, { status: next });
      showNotice('Assessment is now ' + next + '.', 'success');
      load();
    } catch (error) {
      showNotice(messageOf(error), 'error');
    }
  };

  const togglePublish = async (assessment: any) => {
    const next = !assessment.results_published;
    const previous = assessments;
    // Optimistic: students see the published state immediately; roll back on failure.
    setAssessments((items) =>
      items.map((item) => (item.id === assessment.id ? { ...item, results_published: next } : item)),
    );
    showNotice(next ? 'Results published to students.' : 'Results hidden from students.', 'success');
    try {
      await workspace.patchAssessment(assessment.id, { results_published: next });
      load();
    } catch (error) {
      setAssessments(previous);
      showNotice(messageOf(error) || 'Could not update result visibility.', 'error');
    }
  };

  const confirmDeleteAssessment = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    const target = pendingDelete;
    try {
      await workspace.deleteAssessment(target.id);
      setAssessments((prev) => prev.filter((item) => item.id !== target.id));
      if (chosenAssessment === target.id) setChosenAssessment('');
      if (builder?.id === target.id) setBuilder(null);
      setPendingDelete(null);
      showNotice(`Deleted "${target.title}".`, 'success');
    } catch (error) {
      showNotice(messageOf(error) || 'Could not delete assessment.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleCopyPaperConfirm = (draft: CopyPaperDraftPayload) => {
    setCopyPaperOpen(false);
    setActiveAttempt(null);
    setBuilder({ isNew: true, initialDraft: draft });
    showNotice(`Structured "${draft.title}" into neat sections. Review and save when ready.`, 'success');
  };

  const handleCustomExamGenerated = (draft: CustomPaperGeneratorDraft) => {
    setCustomGenOpen(false);
    setActiveAttempt(null);
    setBuilder({ isNew: true, initialDraft: draft });
    showNotice(
      `Generated "${draft.title}" with sections, marks, and markscheme — open in editor for quick tweaks.`,
      'success',
    );
  };

  useEffect(() => {
    const onShortcut = (evt: Event) => {
      const action = (evt as CustomEvent<{ action?: string }>)?.detail?.action;
      if (action === 'open_ai_settings') {
        setBuilder(null);
        setActiveAttempt(null);
        setTab('ai_settings');
      } else if (action === 'open_ai_studio') {
        setBuilder(null);
        setActiveAttempt(null);
        setTab('studio');
      } else if (action === 'new_assessment') {
        setActiveAttempt(null);
        setBuilder({ isNew: true });
      }
    };
    window.addEventListener('papertrail:shortcut', onShortcut);
    return () => window.removeEventListener('papertrail:shortcut', onShortcut);
  }, []);

  const teacherLinks: Array<[string, string, React.ComponentType<{ size?: number }>]> = [
    ['overview', 'Overview', LayoutDashboard],
    ['assessments', 'Assessments', ClipboardList],
    ['question_bank', 'Question Bank', Layers],
    ['import', 'Import Center', Upload],
    ['studio', 'AI Studio', Sparkles],
    ['subjects', 'Subject Manager', BookOpen],
    ['curriculum', 'Curriculum Boards', GraduationCap],
    ['boards', 'Board Sandbox', Layers],
    ['debate', 'Debate Lab', Mic],
    ['langlit', 'Lang & Lit', BookOpen],
    ['admin_roles', 'Admin', ShieldCheck],
    ['classes', 'Classes & Invites', Users],
    ['submissions', 'Submissions', Users],
    ['analytics', 'Analytics', BarChart3],
    ['ai_settings', 'AI Settings', SlidersHorizontal],
    ['account', 'Account', Settings2],
  ];

  return (
    <Shell
      profile={profile}
      role="teacher"
      active={tab}
      setActive={(key) => {
        setTab(key);
        setBuilder(null);
        setActiveAttempt(null);
        setNotice('');
      }}
      onSignOut={onSignOut}
      demoMode={demoMode}
      dualMode
      onSwitchRole={() => onPractice(null)}
      onSwitchAdmin={() => {
        setBuilder(null);
        setActiveAttempt(null);
        setNotice('');
        setTab('admin_roles');
      }}
      adminActive={tab === 'admin_roles'}
      onExitAdmin={() => setTab('overview')}
      onOpenChatbot={onOpenChatbot}
      palette={palette}
      onChangePalette={onChangePalette}
      links={teacherLinks}
    >
      <SchemaUpgradeBanner message={schemaNotice} onDismiss={() => setSchemaNotice('')} />
      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}
      {trainingBanner && !builder && (
        <div className="training-optin-banner" role="region" aria-label="AI Training Bank contribution">
          <div>
            <strong>Train future custom papers with &ldquo;{trainingBanner.title}&rdquo;?</strong>
            <span>
              Allow Papertrail AI to use this test&apos;s vetted questions and markscheme to calibrate future custom exams.
            </span>
          </div>
          <div className="training-optin-actions">
            <Button
              type="button"
              variant="secondary"
              onClick={async () => {
                saveTrainingRecord({
                  title: trainingBanner.title,
                  subject: trainingBanner.subject,
                  board: trainingBanner.board,
                  questions: trainingBanner.questions,
                });
                const firstQ = trainingBanner.questions.find((q: any) => q?.prompt && q.question_type !== 'section');
                if (firstQ) {
                  await workspace
                    .createAiTrainingExample?.({
                      subject: trainingBanner.subject,
                      programme: trainingBanner.board || 'MYP 4–5',
                      question_prompt: String(firstQ.prompt || '').slice(0, 600),
                      markscheme: String(firstQ.answer_key || '').slice(0, 600),
                      student_sample: 'Vetted assessment reference item',
                      awarded_score: `${firstQ.marks || 4} / ${firstQ.marks || 4}`,
                      examiner_notes: `Added from saved assessment "${trainingBanner.title}"`,
                    })
                    .catch(() => {});
                }
                setTrainingBanner(null);
                showNotice('Saved to your AI Training Bank for future paper generation.', 'success');
              }}
            >
              <Check size={14} /> Yes, add to Training Bank
            </Button>
            <Button type="button" variant="quiet" onClick={() => setTrainingBanner(null)}>
              No thanks
            </Button>
          </div>
        </div>
      )}
      {builder ? (
        <Builder
          workspace={workspace}
          assessment={builder.isNew ? null : builder}
          initialDraft={builder.initialDraft || null}
          lockQuestions={Boolean(builder.lockQuestions)}
          subjects={subjects}
          criteria={criteria}
          teacherName={profile.display_name}
          injectedQuestions={
            studioDraft && (!chatbotDraft || studioDraft.nonce >= chatbotDraft.nonce)
              ? studioDraft
              : chatbotDraft
          }
          onCancel={() => setBuilder(null)}
          onOpenCopyPaper={() => setCopyPaperOpen(true)}
          onOpenGrader={(attempt, paper) => {
            setChosenAssessment(paper?.id || attempt.assessment_id);
            setBuilder(null);
            setActiveAttempt(attempt);
          }}
          onSaved={async (info) => {
            emitSyncStatus({ phase: 'syncing' });
            if (info?.keepOpen) {
              if (info.paper) {
                setBuilder((prev: any) => ({
                  ...prev,
                  ...info.paper,
                  isNew: false,
                  lockQuestions: prev?.lockQuestions,
                }));
              }
              await load();
            } else {
              setBuilder(null);
              await load();
              showNotice(info?.message || 'Assessment saved.', 'success');
            }
            if (info?.paper?.title) {
              setTrainingBanner({
                title: info.paper.title,
                subject: info.paper.subject_label || info.paper.topic || 'General',
                board: info.paper.ib_programme || 'IB MYP',
                questions: Array.isArray((info as any).questions) ? (info as any).questions : [],
              });
            }
            emitSyncStatus({
              phase: demoMode ? 'demo' : 'synced',
              lastSavedAt: Date.now(),
              label: info?.paper?.title ? `Saved "${info.paper.title}"` : 'Assessment saved.',
            });
            if (info?.schemaWarning) setSchemaNotice(info.schemaWarning);
          }}
        />
      ) : activeAttempt ? (
        <Grader
          workspace={workspace}
          attempt={activeAttempt}
          assessment={current}
          onBack={() => setActiveAttempt(null)}
          onNotice={(text) => showNotice(text, 'info')}
        />
      ) : (
        <>
          {tab === 'overview' && (
            <>
              <QuickStartGuideCard
                assessmentCount={assessments.length}
                onTrySampleQuiz={() => {
                  setBuilder({
                    isNew: true,
                    initialDraft: {
                      ...SAMPLE_BIOLOGY_DRAFT,
                      nonce: Date.now(),
                    },
                  });
                  showNotice(
                    'Loaded the 10-mark Sample Biology Quiz — edit, export JSON/PDF, or publish right away.',
                    'success',
                  );
                }}
                onOpenAiStudio={() => setTab('studio')}
                onOpenImport={() => setTab('import')}
                onOpenPaletteStudio={() => {
                  window.dispatchEvent(new CustomEvent('papertrail:open-palette-studio'));
                }}
                onStartTour={() => setTourOpen(true)}
                onLaunchReadyPaper={(preset) => {
                  setQuickMakerPreset(preset);
                  setQuickMakerOpen(true);
                }}
              />
              <TeacherOverview
                assessments={assessments}
                busy={busy}
                onCreate={() => openBuilder(null)}
                onGenerateCustom={() => {
                  setCustomGenBase(null);
                  setCustomGenMode('scratch');
                  setCustomGenOpen(true);
                }}
                onQuickCreate={() => setQuickMakerOpen(true)}
                onCopyPaper={() => setCopyPaperOpen(true)}
                onEdit={openBuilder}
                onDelete={(item) => setPendingDelete(item)}
                onNavigate={setTab}
              />
              <ClassInsightEmpathyCard
                assessments={assessments}
                onOpenAiStudio={() => setTab('studio')}
                onOpenAnalytics={() => setTab('analytics')}
              />
            </>
          )}
          <QuickStartTourModal
            open={tourOpen}
            onClose={() => setTourOpen(false)}
            onTrySampleQuiz={() => {
              setBuilder({
                isNew: true,
                initialDraft: {
                  ...SAMPLE_BIOLOGY_DRAFT,
                  nonce: Date.now(),
                },
              });
              showNotice(
                'Loaded the 10-mark Sample Biology Quiz — edit, export JSON/PDF, or publish right away.',
                'success',
              );
            }}
            onOpenAiStudio={() => {
              setBuilder(null);
              setTab('studio');
            }}
            onOpenSubmissions={() => {
              setBuilder(null);
              setTab('submissions');
            }}
            onOpenPaletteStudio={() => {
              window.dispatchEvent(new CustomEvent('papertrail:open-palette-studio'));
            }}
          />
          {tab === 'assessments' && (
            <AssessmentList
              workspace={workspace}
              assessments={assessments}
              busy={busy}
              onCreate={() => openBuilder(null)}
              onGenerateCustom={() => {
                setCustomGenBase(null);
                setCustomGenMode('scratch');
                setCustomGenOpen(true);
              }}
              onCreateVariant={(item) => {
                setCustomGenBase(item);
                setCustomGenMode('variant');
                setCustomGenOpen(true);
              }}
              onQuickCreate={() => setQuickMakerOpen(true)}
              onCopyPaper={() => setCopyPaperOpen(true)}
              onEdit={openBuilder}
              onDelete={(item) => setPendingDelete(item)}
              onToggleStatus={toggleStatus}
              onTogglePublish={togglePublish}
              onCopy={async (code) => {
                try {
                  await navigator.clipboard.writeText(code);
                  showNotice('Assessment code copied.', 'success');
                } catch {
                  showNotice('Share code: ' + code, 'info');
                }
              }}
              onCopyLink={async (code) => {
                const directUrl = `${window.location.origin}/?code=${encodeURIComponent(code)}`;
                try {
                  await navigator.clipboard.writeText(directUrl);
                  showNotice(`Copied student link for ${code}.`, 'success');
                } catch {
                  showNotice('Student link: ' + directUrl, 'info');
                }
              }}
              onPractice={onPractice}
              onSubmissions={(id) => {
                setChosenAssessment(id);
                setTab('submissions');
              }}
              onOpenImportCenter={() => setTab('import')}
              onRefresh={load}
              teacherName={profile.display_name}
              criteria={criteria}
            />
          )}
          {tab === 'question_bank' && (
            <QuestionBankManager
              workspace={workspace}
              onNotice={showNotice}
              onSendToBuilder={(questions, meta) => {
                if (!questions || !questions.length) return;
                setActiveAttempt(null);
                setStudioDraft({ nonce: Date.now(), questions });
                setBuilder({ isNew: true });
                showNotice(
                  `Loaded ${questions.length} TEA question${questions.length === 1 ? '' : 's'}${meta?.title ? ` from ${meta.title}` : ''} into Paper Builder.`,
                  'success',
                );
              }}
            />
          )}
          {tab === 'import' && (
            <LibraryImportCenter
              workspace={workspace}
              subjects={subjects}
              existingAssessments={assessments}
              actorName={profile.display_name}
              onImported={load}
              onOpenAiStudio={() => setTab('studio')}
            />
          )}
          {tab === 'studio' && (
            <>
              <LivePaletteStudio className="page-section" />
              <AdaptiveIntelligenceHub
              userId={profile.id}
              role="teacher"
              workspace={workspace}
              subjects={subjects}
              criteria={criteria}
              onInsertDraftQuestions={(questions, meta) => {
                if (!questions || !questions.length) return;
                setActiveAttempt(null);
                setStudioDraft({ nonce: Date.now(), questions });
                setBuilder({ isNew: true });
                showNotice(
                  `Loaded ${questions.length} generated question${questions.length === 1 ? '' : 's'}${meta?.title ? ` from "${meta.title}"` : ''} into Paper Builder.`,
                  'success',
                );
              }}
            />
            </>
          )}
          {tab === 'subjects' && (
            <SubjectManager
              workspace={workspace}
              subjects={subjects}
              criteria={criteria}
              onChanged={load}
              onOpenAiStudio={() => setTab('studio')}
            />
          )}
          {tab === 'curriculum' && <CurriculumBoardStudio />}
          {tab === 'boards' && <BoardStudioPanel />}
          {tab === 'debate' && <DebateStudio />}
          {tab === 'langlit' && <LangLitStudio />}
          {tab === 'admin_roles' && <AdminWorkspace workspace={workspace} />}
          {tab === 'classes' && (
            <div className="page-stack">
              <ClassInvitePrivacyPanel />
              <BlindModerationQueue
                criteria={(criteria || []).map((criterion: any) => ({
                  id: String(criterion?.id ?? criterion?.name ?? ''),
                  name: criterion?.name,
                }))}
              />
            </div>
          )}
          {tab === 'submissions' && (
            <SubmissionsPanel
              workspace={workspace}
              assessments={assessments}
              selectedId={chosenAssessment}
              onSelect={setChosenAssessment}
              onGrade={(attempt) => setActiveAttempt(attempt)}
              onNotice={showNotice}
              actorName={profile.display_name}
            />
          )}
          {tab === 'analytics' && (
            <AnalyticsPanel
              workspace={workspace}
              role="teacher"
              onOpenAssessment={(assessmentId) => {
                const match = assessments.find((a) => a.id === assessmentId);
                if (match) {
                  setChosenAssessment(match.id);
                  setTab('submissions');
                }
              }}
            />
          )}
          {tab === 'ai_settings' && (
            <div className="page-stack">
              <AssessmentPhilosophyCard />
              <TeachingAiConfigPanel />
            </div>
          )}
          {tab === 'account' && (
            <AccountSettings profile={profile} workspace={workspace} onPaletteChange={onChangePalette} />
          )}
        </>
      )}
      <QuickPaperModal
        open={quickMakerOpen}
        initialPreset={quickMakerPreset}
        onClose={() => {
          setQuickMakerOpen(false);
          setQuickMakerPreset(null);
        }}
        workspace={workspace}
        subjects={subjects}
        onCreated={async (newPaper) => {
          await load();
          if (newPaper) {
            setChosenAssessment(newPaper.id);
          }
        }}
        onNotice={showNotice}
      />
      <CopyPaperModal
        open={copyPaperOpen}
        subjects={subjects}
        criteria={criteria}
        onClose={() => setCopyPaperOpen(false)}
        onConfirmDraft={handleCopyPaperConfirm}
      />
      <CustomExamGeneratorModal
        open={customGenOpen}
        onClose={() => setCustomGenOpen(false)}
        workspace={workspace}
        assessments={assessments}
        subjects={subjects}
        criteria={criteria}
        initialBaseAssessment={customGenBase}
        initialMode={customGenMode}
        onGenerated={handleCustomExamGenerated}
      />
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete assessment?"
        message={
          pendingDelete
            ? `Are you sure you want to delete "${pendingDelete.title}"? This permanently removes the paper, its questions, and any associated student attempts.`
            : ''
        }
        confirmLabel={deleting ? 'Deleting…' : 'Delete assessment'}
        onConfirm={confirmDeleteAssessment}
        onCancel={() => {
          if (!deleting) setPendingDelete(null);
        }}
      />
    </Shell>
  );
}

function TeacherOverview({
  assessments,
  busy,
  onCreate,
  onGenerateCustom,
  onQuickCreate,
  onCopyPaper,
  onEdit,
  onDelete,
  onNavigate,
}: {
  assessments: any[];
  busy: boolean;
  onCreate: () => void;
  onGenerateCustom?: () => void;
  onQuickCreate?: () => void;
  onCopyPaper?: () => void;
  onEdit?: (item: any) => void;
  onDelete?: (item: any) => void;
  onNavigate: (tab: string) => void;
}) {
  const drafts = assessments.filter((item) => item.status === 'draft').length;
  const active = assessments.filter((item) => item.status === 'open').length;
  const submissions = assessments.reduce((sum, item) => sum + item.submission_count, 0);
  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">YOUR TEACHER SPACE</div>
          <h1>Your assessment workspace</h1>
          <p>Manage subjects, save drafts, open papers, and review student work question by question.</p>
        </div>
        <div className="ai-key-actions" style={{ marginTop: 0 }}>
          {onCopyPaper && (
            <Button variant="secondary" onClick={onCopyPaper}>
              <Upload size={15} /> Copy Paper
            </Button>
          )}
          {onQuickCreate && (
            <Button variant="secondary" onClick={onQuickCreate}>
              <FilePlus2 size={16} /> 1-Click Fast Paper
            </Button>
          )}
          {onGenerateCustom && (
            <Button variant="secondary" onClick={onGenerateCustom}>
              <Sparkles size={16} /> Generate Custom Paper
            </Button>
          )}
          <Button onClick={onCreate}>
            <Plus size={17} /> Create assessment
          </Button>
        </div>
      </div>
      <div className="stat-grid">
        <Stat label="Assessments" value={busy ? '—' : assessments.length} icon={ClipboardList} detail="Your paper library" />
        <Stat label="Open now" value={busy ? '—' : active} icon={Clock3} detail="Students can enter a code" />
        <Stat label="Drafts" value={busy ? '—' : drafts} icon={FilePlus2} detail="Still being prepared" />
        <Stat label="Submitted papers" value={busy ? '—' : submissions} icon={CheckCircle2} detail="Ready to review" />
      </div>
      <section className="section-card">
        <div className="section-heading">
          <div>
            <h2>Recent assessments</h2>
            <p>A quick view of your latest papers.</p>
          </div>
          <button type="button" className="text-button" onClick={() => onNavigate('assessments')}>
            View all <ArrowRight size={15} />
          </button>
        </div>
        {assessments.length ? (
          <div className="assessment-rows">
            {assessments.slice(0, 5).map((item) => (
              <AssessmentRow
                key={item.id}
                item={item}
                compact
                onEdit={onEdit ? () => onEdit({ ...item, lockQuestions: item.attempt_count > 0 }) : undefined}
                onDelete={onDelete ? () => onDelete(item) : undefined}
              />
            ))}
          </div>
        ) : (
          <Empty
            title="Your first paper starts here"
            text="Create a subject, write your questions, and share the code when you are ready."
            action={
              <Button onClick={onCreate}>
                <Plus size={16} /> Create assessment
              </Button>
            }
          />
        )}
      </section>
      <div className="tip-strip">
        <div className="tip-icon">
          <Upload size={18} />
        </div>
        <div>
          <strong>Already have a paper drafted?</strong>
          <span>Choose your subject &amp; criteria, paste the raw text, and automatically separate Instructions, Text, and Questions.</span>
        </div>
        <button type="button" className="text-button" onClick={onCopyPaper || onCreate}>
          Try it <ArrowRight size={15} />
        </button>
      </div>
    </div>
  );
}

function AssessmentRow({
  item,
  compact = false,
  onEdit,
  onDelete,
}: {
  item: any;
  compact?: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  return (
    <div className="assessment-row">
      <div className="paper-mark">
        <BookOpen size={17} />
      </div>
      <div className="assessment-copy">
        <strong>{item.title}</strong>
        <span>
          {item.topic || item.subject_name || item.grade || 'Assessment'}
          {item.question_count != null ? ' · ' + item.question_count + ' questions' : ''}
          {item.weight_percent != null && Number(item.weight_percent) !== 100 ? ` · Weight ${item.weight_percent}%` : ''}
          {item.scheduled_start_at && new Date(item.scheduled_start_at).getTime() > Date.now()
            ? ` · Starts ${new Date(item.scheduled_start_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`
            : ''}
        </span>
      </div>
      <StatusLabel status={item.status} />
      {!compact && <span className="row-metric">{item.total_marks || 0} marks</span>}
      {(onEdit || onDelete) && (
        <div className="assessment-row-actions">
          {onEdit && (
            <button
              type="button"
              className="icon-button"
              onClick={onEdit}
              title={`Edit ${item.title}`}
              aria-label={`Edit '${item.title}'`}
            >
              <Settings2 size={15} />
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              className="icon-button danger-ink"
              onClick={onDelete}
              title={`Delete ${item.title}`}
              aria-label={`Delete '${item.title}'`}
            >
              <Trash2 size={15} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function AssessmentList({
  workspace,
  assessments,
  busy,
  onCreate,
  onGenerateCustom,
  onCreateVariant,
  onQuickCreate,
  onCopyPaper,
  onEdit,
  onDelete,
  onToggleStatus,
  onTogglePublish,
  onCopy,
  onCopyLink,
  onPractice,
  onSubmissions,
  onOpenImportCenter,
  onRefresh,
  teacherName = '',
  criteria = [],
}: {
  workspace: WorkspaceClient;
  assessments: any[];
  busy: boolean;
  onCreate: () => void;
  onGenerateCustom?: () => void;
  onCreateVariant?: (item: any) => void;
  onQuickCreate?: () => void;
  onCopyPaper?: () => void;
  onEdit: (item: any) => void;
  onDelete?: (item: any) => void;
  onToggleStatus: (item: any) => void;
  onTogglePublish: (item: any) => void;
  onCopy: (code: string) => void;
  onCopyLink: (code: string) => void;
  onPractice: (item: any) => void;
  onSubmissions: (id: string) => void;
  onOpenImportCenter?: () => void;
  onRefresh: () => void;
  teacherName?: string;
  criteria?: any[];
}) {
  const teacherAvatar = useTeacherAvatar();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [exportOpen, setExportOpen] = useState(false);
  const [singlePdfTarget, setSinglePdfTarget] = useState<{ assessment: any; questions: any[] } | null>(null);
  const [singlePdfLoadingId, setSinglePdfLoadingId] = useState('');

  const openSinglePdfExport = async (item: any) => {
    setSinglePdfLoadingId(item.id);
    try {
      const bundle = await workspace.getAssessmentsForBulkExport([item.id]);
      const match = bundle?.[0];
      setSinglePdfTarget({
        assessment: match?.paper || item,
        questions: Array.isArray(match?.questions) ? match.questions : [],
      });
    } catch {
      setSinglePdfTarget({ assessment: item, questions: [] });
    } finally {
      setSinglePdfLoadingId('');
    }
  };
  const [exportLoading, setExportLoading] = useState(false);
  const [exportError, setExportError] = useState('');
  const [exportItems, setExportItems] = useState<Array<{ paper: any; questions: any[] }>>([]);
  const [matrixPdfBusy, setMatrixPdfBusy] = useState(false);
  const [matrixPdfNotice, setMatrixPdfNotice] = useState('');

  const visible = assessments.filter((item) => {
    const text = [item.title, item.topic, item.subject_name, item.grade].join(' ').toLowerCase();
    return text.includes(query.trim().toLowerCase()) && (statusFilter === 'all' || item.status === statusFilter);
  });
  const grouped = Array.from(
    visible
      .reduce<Map<string, any[]>>((map, item) => {
        const subject = item.subject_name || 'No subject';
        if (!map.has(subject)) map.set(subject, []);
        map.get(subject)!.push(item);
        return map;
      }, new Map<string, any[]>())
      .entries(),
  ).sort(([a], [b]) => a.localeCompare(b));

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const selectAllVisible = () => {
    const visibleIds = visible.map((item) => item.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedIds((prev) => [...new Set([...prev, ...visibleIds])]);
    }
  };

  const openBulkExport = async () => {
    if (!selectedIds.length) return;
    setExportOpen(true);
    setExportLoading(true);
    setExportError('');
    try {
      const items = await workspace.getAssessmentsForBulkExport(selectedIds);
      setExportItems(items);
    } catch (error) {
      setExportError(messageOf(error) || 'Could not load selected assessments for bulk export.');
    } finally {
      setExportLoading(false);
    }
  };

  const handleExportOverviewMatrixPdf = async () => {
    const targets =
      selectedIds.length > 0
        ? visible.filter((item) => selectedIds.includes(item.id))
        : visible;
    if (!targets.length || matrixPdfBusy) return;
    setMatrixPdfBusy(true);
    try {
      const filename = await downloadAssessmentOverviewMatrixPdf(targets, {
        heading: 'Assessment Overview Matrix',
        filterNote:
          selectedIds.length > 0
            ? `${targets.length} selected assessments`
            : statusFilter !== 'all'
              ? `Filtered by status: ${statusFilter} (${targets.length} papers)`
              : `All visible assessments (${targets.length} papers)`,
        teacherAvatar,
      });
      setMatrixPdfNotice(`Downloaded ${filename}`);
      window.setTimeout(() => setMatrixPdfNotice(''), 3200);
    } catch {
      setMatrixPdfNotice('Could not generate matrix PDF right now.');
      window.setTimeout(() => setMatrixPdfNotice(''), 3200);
    } finally {
      setMatrixPdfBusy(false);
    }
  };

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">PAPER LIBRARY</div>
          <h1>Assessments</h1>
          <p>
            Find a paper by title or subject, export a printable overview matrix PDF, or bundle selected papers.
            {matrixPdfNotice && (
              <span role="status" style={{ marginLeft: 10, color: 'var(--action)', fontWeight: 600 }}>
                · {matrixPdfNotice}
              </span>
            )}
          </p>
        </div>
        <div className="ai-key-actions" style={{ marginTop: 0, flexWrap: 'wrap' }}>
          {visible.length > 0 && (
            <Button
              type="button"
              variant="secondary"
              disabled={matrixPdfBusy}
              onClick={() => void handleExportOverviewMatrixPdf()}
              title="Generate a printable matrix-styled PDF overview of your assessments"
            >
              <FileDown size={15} />{' '}
              {matrixPdfBusy
                ? 'Building PDF…'
                : selectedIds.length > 0
                  ? `Export to PDF (${selectedIds.length})`
                  : 'Export to PDF'}
            </Button>
          )}
          {visible.length > 0 && (
            <Button type="button" variant="secondary" onClick={selectAllVisible}>
              {visible.every((item) => selectedIds.includes(item.id)) ? 'Deselect visible' : 'Select all visible'}
            </Button>
          )}
          {selectedIds.length > 0 && (
            <Button type="button" variant="secondary" onClick={openBulkExport}>
              <Printer size={16} /> Bulk export pack ({selectedIds.length})
            </Button>
          )}
          {onOpenImportCenter && (
            <Button type="button" variant="secondary" onClick={onOpenImportCenter}>
              <Upload size={15} /> Bulk Import (CSV / JSON)
            </Button>
          )}
          {onCopyPaper && (
            <Button type="button" variant="secondary" onClick={onCopyPaper}>
              <Upload size={15} /> Copy Paper
            </Button>
          )}
          {onQuickCreate && (
            <Button type="button" variant="secondary" onClick={onQuickCreate}>
              <FilePlus2 size={16} /> 1-Click Fast Paper
            </Button>
          )}
          {onGenerateCustom && (
            <Button type="button" variant="secondary" onClick={onGenerateCustom}>
              <Sparkles size={16} /> Generate Custom Paper
            </Button>
          )}
          <Button onClick={onCreate}>
            <Plus size={17} /> New paper
          </Button>
        </div>
      </div>
      <div className="library-controls">
        <label className="library-search">
          <Search size={16} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search papers or subjects"
            aria-label="Search papers or subjects"
          />
        </label>
        <select aria-label="Filter papers by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="all">All statuses</option>
          <option value="open">Open</option>
          <option value="draft">Draft</option>
          <option value="closed">Closed</option>
        </select>
        <span>
          {visible.length} {visible.length === 1 ? 'paper' : 'papers'}
          {selectedIds.length > 0 ? ` · ${selectedIds.length} selected` : ''}
        </span>
      </div>
      {busy ? (
        <div className="loading-inline">
          <span className="spinner" /> Loading your papers…
        </div>
      ) : assessments.length ? (
        visible.length ? (
          <div className="assessment-groups">
            {grouped.map(([subject, items]) => (
              <section className="assessment-group" key={subject}>
                <div className="assessment-group-title">
                  <span>{subject}</span>
                  <small>
                    {items.length} {items.length === 1 ? 'paper' : 'papers'}
                  </small>
                </div>
                <div className="assessment-list">
                  {items.map((item) => {
                    const checked = selectedIds.includes(item.id);
                    return (
                    <article className={'assessment-card ' + (checked ? 'selected-for-export' : '')} key={item.id}>
                      <div className="assessment-card-top">
                        <label className="bulk-select-check" title="Select for bulk PDF export">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelected(item.id)}
                            aria-label={`Select ${item.title} for bulk export`}
                          />
                        </label>
                        <div className="paper-mark">
                          <BookOpen size={18} />
                        </div>
                        <div className="assessment-copy">
                          <strong>{item.title}</strong>
                          <span>
                            {item.topic || 'No topic'}
                            {item.grade ? ' · ' + item.grade : ''} · {item.duration_minutes} min
                          </span>
                        </div>
                        <StatusLabel status={item.status} />
                      </div>
                      <div className="assessment-meta">
                        <span>{item.question_count} questions</span>
                        <span>{item.total_marks} marks</span>
                        {item.exam_stakes && <span>{item.exam_stakes}</span>}
                        {(item.difficulty || item.blueprint?.difficulty) && (
                          <span>{item.difficulty || item.blueprint?.difficulty}</span>
                        )}
                        {item.weight_percent != null && Number(item.weight_percent) !== 100 && (
                          <span>Weight: {item.weight_percent}%</span>
                        )}
                        {item.scheduled_start_at && new Date(item.scheduled_start_at).getTime() > Date.now() && (
                          <span>
                            Starts{' '}
                            {new Date(item.scheduled_start_at).toLocaleString([], {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        )}
                        <span>{item.submission_count} submitted</span>
                        {item.allow_peer_grading && (
                          <span className="published-mark">Peer grading enabled</span>
                        )}
                        {!item.allow_peer_grading && item.allow_peer_viewing && (
                          <span className="published-mark">Peer viewing enabled</span>
                        )}
                        {item.results_published && (
                          <span className="published-mark">
                            <Check size={13} /> Results published
                          </span>
                        )}
                      </div>
                      <div className="card-actions">
                        {item.code && (
                          <>
                            <button
                              type="button"
                              className="code-chip"
                              onClick={() => onCopy(item.code)}
                              title="Copy assessment code"
                            >
                              <span>CODE</span>
                              <strong>{item.code}</strong>
                              <Copy size={14} />
                            </button>
                            {item.status === 'open' && (
                              <Button
                                variant="quiet"
                                onClick={() => onCopyLink(item.code)}
                                title="Copy direct student exam link"
                              >
                                <Link2 size={14} /> Copy link
                              </Button>
                            )}
                          </>
                        )}
                        <div className="action-spacer" />
                        <Button
                          variant="secondary"
                          onClick={() => onPractice(item)}
                          disabled={item.status !== 'open' || !item.code}
                          title={
                            item.status === 'open' && item.code
                              ? 'Open this paper in student practice mode'
                              : 'Publish paper and create a share code before practicing'
                          }
                        >
                          <GraduationCap size={15} /> Practice
                        </Button>
                        {onCreateVariant && (
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => onCreateVariant(item)}
                            title="Generate a fresh parallel retake or targeted weakness variant from this test"
                          >
                            <Sparkles size={14} /> Create Custom Variant
                          </Button>
                        )}
                        <Button variant="secondary" onClick={() => onSubmissions(item.id)}>
                          <Users size={15} /> Submissions
                        </Button>
                        <Button
                          variant="secondary"
                          onClick={() => onEdit({ ...item, lockQuestions: item.attempt_count > 0 })}
                          title={
                            item.attempt_count
                              ? 'Question content is locked after a student starts; settings can still be changed.'
                              : 'Edit paper'
                          }
                        >
                          <Settings2 size={15} /> Edit
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={singlePdfLoadingId === item.id}
                          onClick={() => void openSinglePdfExport(item)}
                          title="Export formatted print-ready PDF (student copy, teacher mark scheme, results report, or grading matrix)"
                        >
                          <FileDown size={15} /> {singlePdfLoadingId === item.id ? 'Loading…' : 'Export PDF'}
                        </Button>
                        <Button variant={item.status === 'open' ? 'quiet' : 'secondary'} onClick={() => onToggleStatus(item)}>
                          {item.status === 'open' ? 'Pause access' : 'Publish paper'}
                        </Button>
                        <Button
                          variant={item.results_published ? 'quiet' : 'primary'}
                          onClick={() => onTogglePublish(item)}
                          disabled={!item.submission_count}
                        >
                          {item.results_published ? 'Unpublish results' : 'Release results'}
                        </Button>
                        {onDelete && (
                          <Button
                            type="button"
                            variant="quiet"
                            className="danger-ink"
                            onClick={() => onDelete(item)}
                            aria-label={`Delete '${item.title}'`}
                            title="Delete assessment"
                          >
                            <Trash2 size={14} /> Delete
                          </Button>
                        )}
                      </div>
                      {item.attempt_count > 0 && (
                        <div className="small-help">
                          Question content is locked after an attempt starts. You can still edit access and result
                          visibility settings.
                        </div>
                      )}
                    </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <Empty
            title="No papers match those filters"
            text="Try another title, subject, or status."
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setQuery('');
                  setStatusFilter('all');
                }}
              >
                Clear filters
              </Button>
            }
          />
        )
      ) : (
        <Empty
          title="No assessments yet"
          text="Create your first paper and decide when students can open it with a code."
          action={
            <Button onClick={onCreate}>
              <Plus size={16} /> Create assessment
            </Button>
          }
        />
      )}
      <div className="list-footer">
        <span>Assessment papers are stored in your workspace.</span>
        <button type="button" className="text-button" onClick={onRefresh}>
          Refresh
        </button>
      </div>
      <BulkExportModal
        open={exportOpen}
        items={exportItems}
        loading={exportLoading}
        error={exportError}
        onClose={() => setExportOpen(false)}
      />
      <AssessmentPdfExportModal
        open={Boolean(singlePdfTarget)}
        onClose={() => setSinglePdfTarget(null)}
        assessment={singlePdfTarget?.assessment || null}
        questions={singlePdfTarget?.questions || []}
        criteria={criteria}
        authorName={teacherName}
        institutionName={teacherAvatar?.institution || 'Papertrail Academic Studio'}
        onExported={(filename) => {
          setMatrixPdfNotice(`Downloaded ${filename}`);
          window.setTimeout(() => setMatrixPdfNotice(''), 3400);
          setSinglePdfTarget(null);
        }}
      />
    </div>
  );
}



function SubmissionsPanel({
  workspace,
  assessments,
  selectedId,
  onSelect,
  onGrade,
  onNotice,
  actorName,
}: {
  workspace: WorkspaceClient;
  assessments: any[];
  selectedId: string;
  onSelect: (id: string) => void;
  onGrade: (attempt: any) => void;
  onNotice: (text: string, tone?: 'info' | 'success' | 'error') => void;
  actorName: string;
}) {
  const [matrixData, setMatrixData] = useState<{
    assessment: any;
    questions: any[];
    criteria: any[];
    attempts: any[];
    responses: any[];
    peer_reviews?: any[];
    proctoring_events?: any[];
    warnings?: string[];
  } | null>(null);
  const [loading, setLoading] = useState(false);

  const loadMatrix = useCallback(async () => {
    if (!selectedId) {
      setMatrixData(null);
      return;
    }
    setLoading(true);
    try {
      const data = await workspace.getAssessmentMatrix(selectedId);
      setMatrixData(data);
    } catch (error: any) {
      const hint =
        error?.errorKind === 'schema_validation'
          ? ' The database schema may be behind the latest deployment - redeploy or run the schema upgrade.'
          : '';
      onNotice(`${messageOf(error)}${hint}`, 'error');
    } finally {
      setLoading(false);
    }
  }, [selectedId, workspace, onNotice]);

  useEffect(() => {
    loadMatrix();
  }, [loadMatrix]);

  const assessment = assessments.find((item) => item.id === selectedId) || matrixData?.assessment;

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">QUESTION-BY-QUESTION GRADING MATRIX</div>
          <h1>Submissions</h1>
          <p>
            Edit marks directly in any cell — changes auto-save automatically. Results stay private until you publish.
          </p>
        </div>
      </div>
      <div className="section-card submissions-card">
        <div className="section-heading">
          <div>
            <h2>Choose an assessment</h2>
            <p>Select a paper to open its question-by-question grading matrix, grant extra time, or export responses.</p>
          </div>
          <Field label="Assessment">
            <select value={selectedId} onChange={(e) => onSelect(e.target.value)}>
              <option value="">Select a paper</option>
              {assessments.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {loading ? (
          <div className="loading-inline">
            <span className="spinner" /> Loading grading matrix…
          </div>
        ) : !assessment ? (
          <Empty title="Select a paper" text="Submissions will appear here after students enter a code and submit." />
        ) : matrixData && matrixData.attempts.some((a: any) => a.status !== 'joined') ? (
          <>
            {(matrixData.warnings || []).length > 0 && (
              <Notice tone="info">
                Partial load: {(matrixData.warnings || []).join(' ')} Marks and grading are unaffected.
              </Notice>
            )}
            <ErrorBoundary scope="grading-matrix">
            <GradingMatrix
              workspace={workspace}
              assessment={matrixData.assessment || assessment}
              questions={matrixData.questions || []}
              criteria={matrixData.criteria || []}
              attempts={matrixData.attempts || []}
              responses={matrixData.responses || []}
              peerReviews={matrixData.peer_reviews || []}
              onOpenFullPaper={onGrade}
              onReload={loadMatrix}
              onNotice={onNotice}
            />
            </ErrorBoundary>
            <PeerReviewStudio
              assessment={matrixData.assessment || assessment}
              matrixData={matrixData}
              onNotice={onNotice}
            />
          </>
        ) : matrixData && matrixData.attempts.length ? (
          <Empty
            title="Waiting for students to start"
            text={`${matrixData.attempts.length} student${matrixData.attempts.length === 1 ? ' has' : 's have'} joined with the code and will appear in the matrix once they begin the assessment. Open Cell 3 inside the paper studio to chat with joined students.`}
          />
        ) : (
          <Empty
            title="No attempts yet"
            text="Share the assessment code when the paper is open. Student attempts will appear here."
          />
        )}
      </div>
      <LiveExamCommandCenter
        workspace={workspace}
        assessments={assessments}
        initialAssessmentId={selectedId}
        actorName={actorName}
      />
      <AppealsModerationQueue
        workspace={workspace}
        assessments={assessments}
        initialAssessmentId={selectedId}
        actorName={actorName}
        actorRole="teacher"
      />
    </div>
  );
}

function Grader({
  workspace,
  attempt,
  assessment,
  onBack,
  onNotice,
}: {
  workspace: WorkspaceClient;
  attempt: any;
  assessment: any;
  onBack: () => void;
  onNotice: (text: string) => void;
}) {
  const [questions, setQuestions] = useState<any[]>([]);
  const [responses, setResponses] = useState<any[]>([]);
  const [grades, setGrades] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState('Saved');
  const [printGrades, setPrintGrades] = useState(true);
  const [aiBusyId, setAiBusyId] = useState('');
  const [wholePaperBusy, setWholePaperBusy] = useState(false);
  const [gradingProgress, setGradingProgress] = useState<{
    done: number;
    total: number;
    label: string;
  } | null>(null);
  const [offlineGradeReport, setOfflineGradeReport] = useState<OfflineAssessmentGradeReport | null>(null);
  const [savedPrompts, setSavedPrompts] = useState<SavedGradingPrompt[]>([]);
  const [selectedPromptId, setSelectedPromptId] = useState('');
  const [customPromptText, setCustomPromptText] = useState('');
  const [curriculumBoard, setCurriculumBoard] = useState<CurriculumBoard>(() => {
    const prog = String(assessment?.ib_programme || '');
    if (/cambridge|igcse|a-level/i.test(prog)) return 'Cambridge';
    if (/cbse/i.test(prog)) return 'CBSE';
    return 'IB';
  });
  const [strictness, setStrictness] = useState<'ultra_strict' | 'brutal_ib' | 'balanced'>('ultra_strict');
  const [verifyBoardUpdates, setVerifyBoardUpdates] = useState(false);
  const [aiSuggestions, setAiSuggestions] = useState<Record<string, any>>({});
  const [schoolLetterhead, setSchoolLetterhead] = useState(() => assessment?.school_profile || 'Papertrail Academy');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    workspace
      .listGradingPrompts?.()
      .then((list) => {
        if (alive && Array.isArray(list)) setSavedPrompts(list);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [workspace]);

  useEffect(() => {
    let alive = true;
    workspace
      .getGraderBundle(attempt)
      .then((bundle) => {
        if (!alive) return;
        setQuestions(bundle.questions || []);
        setResponses(bundle.responses || []);
        setGrades(Object.fromEntries((bundle.grades || []).map((item: any) => [item.question_id, item])));
        setLoading(false);
      })
      .catch((error) => {
        if (alive) {
          onNotice(messageOf(error));
          setLoading(false);
        }
      });
    return () => {
      alive = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [attempt, workspace, onNotice]);

  const updateGrade = (question: any, patch: Record<string, any>) => {
    setGrades((current) => {
      const old = current[question.id] || {
        attempt_id: attempt.id,
        question_id: question.id,
        marks_awarded: 0,
        criterion_marks: {},
        feedback: '',
      };
      const next = { ...old, ...patch };
      if (question.criteria.length && patch.criterion_marks) {
        next.marks_awarded = Object.values(next.criterion_marks || {}).reduce(
          (sum: number, value: any) => sum + Number(value || 0),
          0,
        );
      }
      return { ...current, [question.id]: next };
    });
    setSaved('Unsaved changes');
  };

  const suggestFeedback = async (question: any, response: any) => {
    setAiBusyId(question.id);
    try {
      const gradableCount = questions.filter(isGradableQuestion).length;
      const data = await invokeLearningAI(workspace.rawSb, {
        task: 'grading_assist',
        question_label: `Question ${question.label || ''}`,
        total_questions: gradableCount || questions.length,
        paper_title: assessment?.title || '',
        subject: assessment?.subject_name || assessment?.subject_label || '',
        prompt: question.prompt,
        source: question.source || '',
        answer_key: question.answer_key || '',
        marks: Number(question.marks || 0),
        custom_prompt: [customPromptText.trim(), GRADING_EVIDENCE_CONTRACT].filter(Boolean).join('\n\n'),
        temperature: 0,
        strictness,
        board: curriculumBoard,
        ib_programme: assessment?.ib_programme || '',
        school_profile: assessment?.school_profile || '',
        verify_board_updates: verifyBoardUpdates,
        criteria: (question.criteria || []).map((link: any) => ({
          criterion_id: link.criterion_id,
          name: link.criterion?.name || 'Criterion',
          max_marks: Number(link.max_marks || 0),
        })),
        answer: answerText(response?.answer),
      });
      if (data?.suggestion) setAiSuggestions((current) => ({ ...current, [question.id]: data.suggestion }));
    } catch {
      const localItem = gradeQuestionOffline(
        {
          id: question.id,
          label: question.label || '',
          question_type: question.question_type,
          prompt: question.prompt,
          marks: Number(question.marks || 0),
          options: question.options,
          correct_option: question.correct_option,
          answer_key: question.answer_key || '',
          rubric: question.rubric || '',
        },
        response?.answer ?? answerText(response?.answer),
      );
      setAiSuggestions((current) => ({
        ...current,
        [question.id]: {
          suggested_marks: localItem.suggested_score,
          feedback: `[Local ${localItem.status_label} · ${localItem.confidence} confidence] ${localItem.feedback}`,
          offline: true,
        },
      }));
      onNotice('Smart grading is busy — generated a local suggestion for you to review (not saved automatically).');
    } finally {
      setAiBusyId('');
    }
  };

  const gradeEntirePaperOffline = async (autoTriggered = false) => {
    const gradables = questions.filter(isGradableQuestion);
    if (!gradables.length) return;
    const responseMap: Record<string, unknown> = {};
    for (const q of gradables) {
      const resp = responses.find((r) => r.question_id === q.id);
      responseMap[q.id] = resp?.answer ?? '';
    }
    const report = gradeAssessmentOffline(
      gradables.map((q) => ({
        id: q.id,
        label: q.label || '',
        question_type: q.question_type,
        prompt: q.prompt,
        marks: Number(q.marks || 0),
        options: q.options,
        correct_option: q.correct_option,
        answer_key: q.answer_key || '',
        rubric: q.rubric || '',
      })),
      responseMap,
    );
    setOfflineGradeReport(report);

    const nextMap: Record<string, any> = { ...grades };
    for (const item of report.items) {
      const q = gradables.find((x) => x.id === item.question_id);
      if (!q) continue;
      const existing = nextMap[q.id];
      const isPending = item.status === 'pending_review';
      const prefix =
        item.status === 'definitive'
          ? '[Local check · Definitive]'
          : item.status === 'insufficient_evidence'
            ? '[Local check · Blank/insufficient]'
            : item.status === 'pending_review'
              ? '[Pending teacher review]'
              : `[Provisional · ${item.confidence} confidence]`;
      nextMap[q.id] = {
        attempt_id: attempt.id,
        question_id: q.id,
        marks_awarded: isPending
          ? Number(existing?.marks_awarded ?? 0)
          : Math.max(0, Math.min(Number(q.marks || 0), Number(item.score ?? item.suggested_score ?? 0))),
        criterion_marks: existing?.criterion_marks || {},
        feedback: `${prefix} ${item.feedback}`.trim(),
      };
    }
    setGrades(nextMap);
    try {
      await workspace.saveGrades(
        attempt.id,
        Object.values(nextMap).map((item) => ({
          question_id: item.question_id,
          marks_awarded: Number(item.marks_awarded || 0),
          criterion_marks: item.criterion_marks || {},
          feedback: item.feedback || '',
        })),
      );
      setSaved(
        typeof navigator !== 'undefined' && !navigator.onLine
          ? 'Saved locally (offline)'
          : 'Draft saved — review provisional items',
      );
    } catch {
      setSaved('Draft kept locally — sync pending');
    }
    onNotice(
      autoTriggered
        ? 'Local draft generated for review — achievement levels require teacher confirmation.'
        : 'Local grading draft complete. Definitive and provisional raw points are separated; achievement levels require teacher confirmation.',
    );
  };

  const gradeEntirePaperWithGemini = async () => {
    const gradables = questions.filter(isGradableQuestion);
    if (!gradables.length || wholePaperBusy) return;
    setWholePaperBusy(true);
    setSaved('Grading whole paper…');
    try {
      const items = gradables.map((q) => {
        const resp = responses.find((r) => r.question_id === q.id);
        return {
          question_id: q.id,
          label: q.label || '',
          question_type: q.question_type || '',
          prompt: q.prompt,
          source: q.source || '',
          stimulus_text: (q as any).stimulus_text || '',
          media_caption: q.media_caption || '',
          youtube_url: q.youtube_url || '',
          youtube_start: Number(q.youtube_start || 0) || 0,
          youtube_end: Number((q as any).youtube_end || 0) || 0,
          marks: Number(q.marks || 0),
          options: q.options,
          correct_option: q.correct_option,
          answer_key: q.answer_key || '',
          criteria: (q.criteria || []).map((link: any) => ({
            criterion_id: link.criterion_id,
            name: link.criterion?.name || 'Criterion',
            max_marks: Number(link.max_marks || 0),
          })),
          student_answer: answerText(resp?.answer),
        };
      });

      // Objective items (MCQ, true/false, numeric, multi-select) are graded
      // deterministically in milliseconds; only open-ended work reaches the AI.
      const objectiveResults = new Map<string, ReturnType<typeof gradeObjectiveQuestion>>();
      const aiItems: typeof items = [];
      items.forEach((item, index) => {
        const question = gradables[index];
        const objective = gradeObjectiveQuestion(
          {
            question_type: question.question_type,
            options: question.options,
            correct_option: question.correct_option,
            answer_key: question.answer_key || '',
            marks: Number(question.marks || 0),
          },
          item.student_answer,
        );
        if (objective.gradable) objectiveResults.set(item.question_id, objective);
        else aiItems.push(item);
      });

      const gradingBatches: (typeof aiItems)[] = [];
      for (let batchStart = 0; batchStart < aiItems.length; batchStart += 5) {
        gradingBatches.push(aiItems.slice(batchStart, batchStart + 5));
      }
      let gradedCount = objectiveResults.size;
      setGradingProgress({
        done: objectiveResults.size,
        total: items.length,
        label: `AI Grading 0/${items.length} • Preparing rubric batches…`,
      });
      const settledBatches = aiItems.length > 0 ? await runBoundedPool(gradingBatches, async (batch) => {
        let lastError: Error | null = null;
        let critique = '';
        for (let aiAttempt = 1; aiAttempt <= 3; aiAttempt += 1) {
          try {
            const batchData = await invokeLearningAI(workspace.rawSb, {
        task: 'grade_whole_paper',
        paper_title: assessment?.title || '',
        student_name: attempt.student?.display_name || 'Student',
        custom_prompt: [customPromptText.trim(), GRADING_EVIDENCE_CONTRACT, critique].filter(Boolean).join('\n\n'),
        temperature: 0,
        strictness,
        board: curriculumBoard,
        ib_programme: assessment?.ib_programme || '',
        school_profile: assessment?.school_profile || '',
        verify_board_updates: verifyBoardUpdates,
        items: batch,
      });
            if (batchData?.pausedForTeacherReview) return batchData;
            const validation = validateGradeResponse(batchData?.grades, {
              expectedQuestionIds: batch.map((item) => item.question_id),
              maxMarksByQuestion: Object.fromEntries(
                batch.map((item) => [
                  item.question_id,
                  Number(gradables.find((q) => q.id === item.question_id)?.marks || 0),
                ]),
              ),
              maxMarksByCriterion: Object.fromEntries(
                batch.map((item) => [
                  item.question_id,
                  Object.fromEntries(
                    (gradables.find((q) => q.id === item.question_id)?.criteria || []).map(
                      (link: any) => [link.criterion_id, Number(link.max_marks || 0)],
                    ),
                  ),
                ]),
              ),
              requirePointReconciliation: true,
              requireRationale: true,
            });
            if (!validation.ok) {
              critique = `STRICT CRITIQUE of your previous grading JSON: ${validation.errors.join(' ')} Correct every point and return the complete corrected JSON.`;
              throw new Error(validation.errors.join(' '));
            }
            batchData.grades = validation.grades;
        gradedCount += batch.length;
        const completed = Math.min(gradedCount, items.length);
        setGradingProgress({
          done: completed,
          total: items.length,
          label: `AI Grading Q${completed}/${items.length} • Checking criterion rubrics…`,
        });
            return batchData;
          } catch (error) {
            lastError = error as Error;
            if (aiAttempt < 3) await new Promise((resolve) => setTimeout(resolve, 250 * aiAttempt));
          }
        }
        throw lastError || new Error('AI grading batch failed.');
      }, 4) : [];
      const fulfilledBatches = settledBatches
        .filter((result): result is PromiseFulfilledResult<any> => result.status === 'fulfilled')
        .map((result) => result.value);
      const data =
        fulfilledBatches.find((item) => item?.pausedForTeacherReview) ||
        fulfilledBatches.find((item) => Array.isArray(item?.grades) && item.grades.length) ||
        fulfilledBatches[0] ||
        {};
      if (data?.pausedForTeacherReview) {
        setSaved('Grading paused — unreviewed scores not saved');
        onNotice(
          String(
            data?.fallbackNotice ||
              "Smart grading is busy right now. Auto-grading is paused so unreviewed guesses aren't saved — you can mark manually or wait for auto-retry.",
          ),
        );
        return;
      }
      const aiGrades = fulfilledBatches.flatMap((item) =>
        Array.isArray(item?.grades) ? item.grades : [],
      );
      if (aiItems.length > 0 && !aiGrades.length) {
        throw new Error('Smart grading did not return marks for this script.');
      }
      const offlineReport = fulfilledBatches.find((item) => item?.offlineReport)?.offlineReport;
      if (offlineReport) {
        setOfflineGradeReport(offlineReport as OfflineAssessmentGradeReport);
      } else {
        setOfflineGradeReport(null);
      }
      const nextMap: Record<string, any> = { ...grades };
      for (const [questionId, objective] of objectiveResults) {
        nextMap[questionId] = {
          attempt_id: attempt.id,
          question_id: questionId,
          marks_awarded: objective.awarded,
          criterion_marks: {},
          feedback: `[Auto-checked • ${objective.verdict}] ${objective.reason}`,
        };
      }
      for (const q of gradables) {
        const match = aiGrades.find((g: any) => g.question_id === q.id);
        if (!match) continue;
        const maxQ = Number(q.marks || 0);
        const linked = Array.isArray(q.criteria) ? q.criteria : [];
        const critMarks: Record<string, number> = {};
        let awarded = Math.max(0, Math.min(maxQ, Number(match.marks_awarded || 0)));
        if (linked.length && Array.isArray(match.criterion_suggestions) && match.criterion_suggestions.length) {
          linked.forEach((link: any) => {
            const cSug = match.criterion_suggestions.find((c: any) => c.criterion_id === link.criterion_id);
            critMarks[link.criterion_id] = Math.max(
              0,
              Math.min(Number(link.max_marks || 0), Number(cSug?.suggested_marks || 0)),
            );
          });
          awarded = Object.values(critMarks).reduce((sum, val) => sum + Number(val || 0), 0);
        }
        nextMap[q.id] = {
          attempt_id: attempt.id,
          question_id: q.id,
          marks_awarded: awarded,
          criterion_marks: critMarks,
          feedback: cleanSingleQuestionFeedback(String(match.feedback || '')),
        };
      }
      // Batches that failed validation after retries fall back to the local
      // deterministic engine - never leave a question silently ungraded.
      settledBatches.forEach((settled, batchIndex) => {
        if (settled.status !== 'rejected') return;
        for (const item of gradingBatches[batchIndex]) {
          const q = gradables.find((x) => x.id === item.question_id);
          if (!q) continue;
          const resp = responses.find((r) => r.question_id === q.id);
          const localItem = gradeQuestionOffline(
            {
              id: q.id,
              label: q.label || '',
              question_type: q.question_type,
              prompt: q.prompt,
              marks: Number(q.marks || 0),
              options: q.options,
              correct_option: q.correct_option,
              answer_key: q.answer_key || '',
              rubric: q.rubric || '',
            },
            resp?.answer ?? answerText(resp?.answer),
          );
          nextMap[q.id] = {
            attempt_id: attempt.id,
            question_id: q.id,
            marks_awarded: Math.max(
              0,
              Math.min(Number(q.marks || 0), Number(localItem.suggested_score || 0)),
            ),
            criterion_marks: {},
            feedback: `[Local fallback • ${localItem.confidence} confidence] ${localItem.feedback}`,
          };
        }
      });
      setGrades(nextMap);
      await workspace.saveGrades(
        attempt.id,
        Object.values(nextMap).map((item) => ({
          question_id: item.question_id,
          marks_awarded: Number(item.marks_awarded || 0),
          criterion_marks: item.criterion_marks || {},
          feedback: item.feedback || '',
        })),
      );
      setSaved('All changes saved');
      onNotice('Smart grading drafted marks for the paper — review and confirm whenever ready.');
    } catch {
      setSaved('Grading paused — mark manually or retry');
      onNotice(
        "Smart grading is busy right now. Auto-grading is paused so unreviewed guesses aren't saved — you can mark manually or use the Offline draft button.",
      );
    } finally {
      setWholePaperBusy(false);
      setGradingProgress(null);
    }
  };

  const applySuggestion = (question: any, suggestion: any, includeMarks: boolean) => {
    const patch: Record<string, any> = { feedback: String(suggestion.feedback || '') };
    if (includeMarks) {
      if (
        question.criteria.length &&
        Array.isArray(suggestion.criterion_suggestions) &&
        suggestion.criterion_suggestions.length
      ) {
        const nextCriteria = { ...(grades[question.id]?.criterion_marks || {}) };
        suggestion.criterion_suggestions.forEach((item: any) => {
          const link = question.criteria.find((c: any) => c.criterion_id === item.criterion_id);
          if (link) {
            nextCriteria[link.criterion_id] = Math.max(
              0,
              Math.min(Number(link.max_marks || 0), Number(item.suggested_marks || 0)),
            );
          }
        });
        patch.criterion_marks = nextCriteria;
      } else if (suggestion.suggested_marks != null) {
        patch.marks_awarded = Math.max(
          0,
          Math.min(Number(question.marks || 0), Number(suggestion.suggested_marks || 0)),
        );
      }
    }
    updateGrade(question, patch);
    setAiSuggestions((current) => {
      const next = { ...current };
      delete next[question.id];
      return next;
    });
  };

  const [reconciledTotalOverride, setReconciledTotalOverride] = useState<number | null>(null);
  const [resolverOpen, setResolverOpen] = useState(false);

  const gradingReport = useMemo(() => {
    const gq = questions.filter(isGradableQuestion).map((q: any) => ({
      id: String(q.id),
      label: q.label || String(q.position || ''),
      marks: Number(q.marks || 0),
      criteria: (q.criteria || []).map((c: any) => ({
        criterion_id: String(c.criterion_id),
        name: c.criterion?.name,
        max_marks: Number(c.max_marks || 0),
      })),
    }));
    const declaredMeta =
      reconciledTotalOverride ??
      (assessment?.total_points != null && Number(assessment.total_points) > 0
        ? Number(assessment.total_points)
        : assessment?.total_marks != null && Number(assessment.total_marks) > 0
          ? Number(assessment.total_marks)
          : null);
    return validateGradesAgainstMetadata({
      metadata: {
        id: assessment?.id,
        title: assessment?.title,
        declaredTotalMarks: declaredMeta,
        allowFractionalMarks: true,
      },
      questions: gq,
      entries: Object.values(grades).map((item: any) => ({
        question_id: String(item.question_id),
        marks_awarded: Number(item.marks_awarded ?? 0),
        criterion_marks: item.criterion_marks || {},
        feedback: item.feedback || '',
      })),
    });
  }, [questions, grades, assessment?.id, assessment?.title, assessment?.total_points, assessment?.total_marks, reconciledTotalOverride]);

  const commitGradeEntries = useCallback(
    async (entriesToSave: Array<{ question_id: string; marks_awarded: number; criterion_marks: Record<string, number>; feedback: string }>) => {
      if (!entriesToSave.length) return;
      if (timer.current) clearTimeout(timer.current);
      setSaved('Saving…');
      try {
        await workspace.saveGrades(attempt.id, entriesToSave);
        setSaved('All changes saved');
      } catch (error) {
        setSaved('Save failed');
        onNotice(messageOf(error));
      }
    },
    [workspace, attempt.id, onNotice],
  );

  const persistGrades = useCallback(async () => {
    const entries = Object.values(grades);
    if (!entries.length) return;
    if (gradingReport.hasBlockingErrors) {
      setSaved('Needs discrepancy check');
      return;
    }
    await commitGradeEntries(
      entries.map((item: any) => ({
        question_id: item.question_id,
        marks_awarded: Number(item.marks_awarded || 0),
        criterion_marks: item.criterion_marks || {},
        feedback: item.feedback || '',
      })),
    );
  }, [grades, gradingReport.hasBlockingErrors, commitGradeEntries]);

  const handleApplyGradingResolution = async (action: GradingResolutionAction) => {
    const gq = questions.filter(isGradableQuestion).map((q: any) => ({
      id: String(q.id),
      label: q.label || String(q.position || ''),
      marks: Number(q.marks || 0),
    }));
    const currentList = Object.values(grades).map((item: any) => ({
      question_id: String(item.question_id),
      marks_awarded: Number(item.marks_awarded ?? 0),
      criterion_marks: item.criterion_marks || {},
      feedback: item.feedback || '',
    }));
    const result = applyGradingResolution({
      action,
      questions: gq,
      entries: currentList,
    });
    if (result.reconciledTotalMarks != null) {
      setReconciledTotalOverride(result.reconciledTotalMarks);
    }
    const nextMap: Record<string, any> = { ...grades };
    for (const e of result.entries) {
      nextMap[e.question_id] = {
        ...(nextMap[e.question_id] || { attempt_id: attempt.id, question_id: e.question_id }),
        marks_awarded: e.marks_awarded,
        criterion_marks: e.criterion_marks || {},
        feedback: e.feedback || '',
      };
    }
    setGrades(nextMap);
    setResolverOpen(false);
    await commitGradeEntries(
      result.entries.map((e) => ({
        question_id: e.question_id,
        marks_awarded: Number(e.marks_awarded || 0),
        criterion_marks: e.criterion_marks || {},
        feedback: e.feedback || '',
      })),
    );
    onNotice(`Resolved grading discrepancy (${action.label}) and saved validated scores.`);
  };

  useEffect(() => {
    if (loading || !Object.keys(grades).length) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(persistGrades, 650);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [grades, loading, persistGrades]);

  const gradableQuestions = questions.filter(isGradableQuestion);
  const maxMarks = gradableQuestions.reduce((sum, question) => sum + Number(question.marks || 0), 0);
  const awarded = Object.values(grades).reduce((sum, grade) => sum + Number(grade.marks_awarded || 0), 0);
  const gradedCount = gradableQuestions.filter((question) => grades[question.id]).length;
  const criterionTotals: Record<string, { name: string; max: number; awarded: number }> = {};
  gradableQuestions.forEach((question) =>
    (question.criteria || []).forEach((link: any) => {
      const key = link.criterion_id;
      if (!criterionTotals[key]) criterionTotals[key] = { name: link.criterion?.name || 'Criterion', max: 0, awarded: 0 };
      criterionTotals[key].max += Number(link.max_marks || 0);
      criterionTotals[key].awarded += Number(grades[question.id]?.criterion_marks?.[key] || 0);
    }),
  );

  return (
    <div className={'page-stack grader-page ' + (printGrades ? '' : 'print-no-grades student-print-mode')}>
      <div className="grader-heading">
        <button type="button" className="back-button" onClick={onBack}>
          <ArrowLeft size={17} /> Grading Matrix
        </button>
        <div className="grader-title">
          <div className="eyebrow">MARKING PAPER</div>
          <h1>{attempt.student?.display_name || 'Student'}</h1>
          <p>
            {assessment?.title} · submitted{' '}
            {attempt.submitted_at ? new Date(attempt.submitted_at).toLocaleString() : ''}
          </p>
        </div>
        <div className="grade-summary">
          <strong>
            {awarded} <span>/ {maxMarks}</span>
          </strong>
          <small>
            {gradedCount} of {gradableQuestions.length} graded · {saved}
          </small>
        </div>
      </div>

      {!loading && gradableQuestions.length > 0 && (
        <div
          className={
            'grader-validation-strip ' +
            (gradingReport.hasBlockingErrors
              ? 'error'
              : gradingReport.discrepancies.length > 0
                ? 'warn'
                : 'ok')
          }
        >
          <span>
            {gradingReport.discrepancies.length === 0 ? (
              <>
                <AnimatedCheckBadge variant="verified" label="Metadata verified:" size={15} />{' '}
                {gradingReport.questionMarksSum} / {gradingReport.declaredTotalMarks} marks · Raw{' '}
                {gradingReport.awardedRawSum} ({gradingReport.percentage}%) · Level: <strong>{gradingReport.achievementLevel}</strong>
              </>
            ) : (
              <>
                <strong>
                  {gradingReport.hasBlockingErrors ? 'Grading discrepancy blocked:' : 'Grading check notice:'}
                </strong>{' '}
                {gradingReport.discrepancies[0].title}
                {gradingReport.discrepancies.length > 1
                  ? ` (+${gradingReport.discrepancies.length - 1} more)`
                  : ''}
              </>
            )}
          </span>
          {gradingReport.discrepancies.length > 0 && (
            <Button type="button" variant="secondary" onClick={() => setResolverOpen(true)}>
              Resolve discrepancy ({gradingReport.discrepancies.length})
            </Button>
          )}
        </div>
      )}

      {resolverOpen && (
        <GradingDiscrepancyModal
          report={gradingReport}
          assessmentTitle={assessment?.title || 'Assessment'}
          onResolve={(action) => void handleApplyGradingResolution(action)}
          onProceedAnyway={
            !gradingReport.hasBlockingErrors
              ? () => {
                  setResolverOpen(false);
                  void commitGradeEntries(
                    Object.values(grades).map((item: any) => ({
                      question_id: item.question_id,
                      marks_awarded: Number(item.marks_awarded || 0),
                      criterion_marks: item.criterion_marks || {},
                      feedback: item.feedback || '',
                    })),
                  );
                }
              : undefined
          }
          onClose={() => setResolverOpen(false)}
        />
      )}

      {loading ? (
        <div className="loading-inline">
          <span className="spinner" /> Loading paper…
        </div>
      ) : (
        <>
          <div className="grading-prompts-bar">
            <div className="grading-prompts-head">
              <div className="grading-prompts-select-group">
                <label htmlFor="full-grader-prompt">Examiner preset / prompt</label>
                <select
                  id="full-grader-prompt"
                  value={selectedPromptId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedPromptId(id);
                    const builtIn = BUILT_IN_GRADING_PRESETS.find((p) => p.id === id);
                    if (builtIn) {
                      setCustomPromptText(builtIn.prompt_text);
                      if (builtIn.strictness) setStrictness(builtIn.strictness);
                      if (builtIn.board && builtIn.board !== 'Universal') setCurriculumBoard(builtIn.board);
                      return;
                    }
                    const found = savedPrompts.find((p) => p.id === id);
                    if (found) setCustomPromptText(found.prompt_text);
                  }}
                >
                  <option value="">Default examiner markscheme</option>
                  <optgroup label="Built-in Board Examiner Modes">
                    {BUILT_IN_GRADING_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </optgroup>
                  {savedPrompts.length > 0 && (
                    <optgroup label="Your Saved Prompts">
                      {savedPrompts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <select
                  aria-label="Curriculum Board"
                  value={curriculumBoard}
                  onChange={(e) => setCurriculumBoard(e.target.value as CurriculumBoard)}
                >
                  {CURRICULUM_BOARDS.map((b) => (
                    <option key={b} value={b}>
                      {b === 'IB'
                        ? 'IB (MYP / DP)'
                        : b === 'Cambridge'
                          ? 'Cambridge (IGCSE / A-Level)'
                          : b === 'CBSE'
                            ? 'CBSE (Class 10 / 12)'
                            : 'Universal Exam Board'}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Grading strictness"
                  value={strictness}
                  onChange={(e) => setStrictness(e.target.value as 'ultra_strict' | 'brutal_ib' | 'balanced')}
                >
                  <option value="ultra_strict">100% Zero-Mercy Chief Examiner</option>
                  <option value="brutal_ib">Brutal IB Chief Examiner</option>
                  <option value="balanced">Standard Marker</option>
                </select>
              </div>
              <div className="grader-ai-action-pair flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={wholePaperBusy || !gradableQuestions.length}
                  onClick={() => gradeEntirePaperOffline(false)}
                  title="Instant on-device check for objective items and provisional rubric feedback for short answers"
                >
                  <CheckCircle2 size={15} />
                  Grade offline (local)
                </Button>
                <Button
                  type="button"
                  disabled={wholePaperBusy || !gradableQuestions.length}
                  onClick={gradeEntirePaperWithGemini}
                >
                  <Sparkles size={15} />
                  {wholePaperBusy ? 'Grading entire paper…' : 'Gemini grade entire paper'}
                </Button>
              </div>
              {gradingProgress && (
                <div className="grading-progress" role="status" aria-live="polite">
                  <div className="grading-progress-track" aria-hidden="true">
                    <span
                      className="grading-progress-fill"
                      style={{
                        width: `${
                          gradingProgress.total
                            ? Math.round((gradingProgress.done / gradingProgress.total) * 100)
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                  <span className="grading-progress-label">{gradingProgress.label}</span>
                </div>
              )}
            </div>
            <textarea
              rows={2}
              value={customPromptText}
              onChange={(e) => setCustomPromptText(e.target.value)}
              placeholder="Optional AI marking instruction for this paper…"
              aria-label="Custom AI marking instruction"
            />
            <div className="board-verify-row">
              <label>
                <input
                  type="checkbox"
                  checked={verifyBoardUpdates}
                  onChange={(e) => setVerifyBoardUpdates(e.target.checked)}
                />
                <span>Verify latest 2025–2026 {curriculumBoard} syllabus updates &amp; examiner reports (Google Search)</span>
              </label>
              <span className="muted">Zero-inflation strict marking + breakthrough comeback guidance</span>
            </div>
            {offlineGradeReport && (
              <div className="offline-grade-banner" role="status" aria-live="polite">
                <div className="offline-grade-banner-head">
                  <strong>Local offline grading draft · Raw points only</strong>
                  <div className="offline-grade-pills">
                    <span className="og-pill is-def">
                      <AnimatedCheckBadge variant="verified" size={13} />
                      Definitive: {offlineGradeReport.definitive_count} ({offlineGradeReport.definitive_marks} pts)
                    </span>
                    <span className="og-pill is-prov">
                      Provisional: {offlineGradeReport.provisional_count} ({offlineGradeReport.provisional_marks} pts)
                    </span>
                    <span className="og-pill is-pend">
                      Pending review: {offlineGradeReport.pending_count}
                    </span>
                  </div>
                </div>
                <span className="muted">
                  Achievement level: {offlineGradeReport.achievement_level_status}.{' '}
                  {offlineGradeReport.reporting_note}
                </span>
              </div>
            )}
          </div>
          <div className="grading-layout">
            <div className="grading-questions">
            {questions.map((question, index) => {
              if (question.question_type === 'section') {
                return (
                  <div className="grade-section-divider" key={question.id}>
                    <div className="eyebrow">SECTION</div>
                    <h2>
                      <MathText text={question.label || question.prompt || 'Section'} />
                    </h2>
                    {question.prompt && question.label && question.prompt !== question.label && (
                      <MathText as="p" text={question.prompt} />
                    )}
                  </div>
                );
              }
              if (question.question_type === 'content') {
                return (
                  <div className="grade-content-card" key={question.id}>
                    {question.label && (
                      <strong>
                        <MathText text={question.label} />
                      </strong>
                    )}
                    {question.prompt && <MathText as="p" text={question.prompt} />}
                    {question.source && <MathText as="p" text={question.source} />}
                    {question.image_data_url && (
                      <div className="question-media-preview">
                        <img src={question.image_data_url} alt={question.label || 'Stimulus graphic'} />
                      </div>
                    )}
                  </div>
                );
              }
              const response = responses.find((item) => item.question_id === question.id);
              const grade = grades[question.id] || { marks_awarded: 0, criterion_marks: {}, feedback: '' };
              const suggestion = aiSuggestions[question.id];
              return (
                <article className="grade-question" key={question.id}>
                  <div className="grade-q-head">
                    <span className="question-index">{question.label || index + 1}</span>
                    <div>
                      <strong>Question {question.label || index + 1}</strong>
                      <small>{question.marks} marks</small>
                    </div>
                    <div className="grade-input">
                      <input
                        type="number"
                        min={0}
                        max={question.marks}
                        step={0.5}
                        value={grade.marks_awarded ?? 0}
                        disabled={question.criteria.length > 0}
                        onChange={(e) => updateGrade(question, { marks_awarded: Number(e.target.value) })}
                        aria-label={'Marks for question ' + (question.label || index + 1)}
                      />
                      <span>/ {question.marks}</span>
                    </div>
                  </div>
                  {question.source && (
                    <div className="source-block">
                      <MathText text={question.source} />
                    </div>
                  )}
                  {question.image_data_url && (
                    <div className="question-media-preview">
                      <img src={question.image_data_url} alt={`Diagram for question ${question.label || index + 1}`} />
                    </div>
                  )}
                  <div className="question-prompt">
                    <MathText text={question.prompt} />
                  </div>
                  <div className="student-answer">
                    <span>STUDENT RESPONSE</span>
                    <MathText as="p" text={answerText(response?.answer)} />
                  </div>
                  <div className="grader-ai-toolbar">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={aiBusyId === question.id}
                      onClick={() => suggestFeedback(question, response)}
                    >
                      <Sparkles size={14} />
                      {aiBusyId === question.id ? 'Drafting feedback…' : 'Draft strict feedback with Gemini'}
                    </Button>
                    <small className="muted">Advisory draft only — you decide all marks and comments.</small>
                  </div>
                  {suggestion && (
                    <div className="grader-ai-box">
                      <strong>Strict Examiner Draft</strong>
                      <MathText as="p" text={suggestion.feedback} />
                      {suggestion.comeback_reframe && (
                        <div className="comeback-breakthrough-chip">
                          Next breakthrough: {suggestion.comeback_reframe}
                        </div>
                      )}
                      {suggestion.suggested_marks != null && (
                        <small>
                          Suggested total: {suggestion.suggested_marks} / {question.marks}
                        </small>
                      )}
                      <div className="ai-key-actions">
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => applySuggestion(question, suggestion, false)}
                        >
                          Use feedback only
                        </Button>
                        <Button type="button" onClick={() => applySuggestion(question, suggestion, true)}>
                          Apply feedback &amp; marks
                        </Button>
                        <Button
                          type="button"
                          variant="quiet"
                          onClick={() =>
                            setAiSuggestions((current) => {
                              const next = { ...current };
                              delete next[question.id];
                              return next;
                            })
                          }
                        >
                          Dismiss
                        </Button>
                      </div>
                    </div>
                  )}
                  {question.criteria.length > 0 && (
                    <div className="criterion-grade-grid">
                      {question.criteria.map((link: any) => (
                        <Field
                          key={link.criterion_id}
                          label={(link.criterion?.name || 'Criterion') + ' · max ' + link.max_marks}
                        >
                          <input
                            type="number"
                            min={0}
                            max={link.max_marks}
                            step={0.5}
                            value={grade.criterion_marks?.[link.criterion_id] ?? 0}
                            onChange={(e) =>
                              updateGrade(question, {
                                criterion_marks: {
                                  ...(grade.criterion_marks || {}),
                                  [link.criterion_id]: Number(e.target.value),
                                },
                              })
                            }
                          />
                        </Field>
                      ))}
                    </div>
                  )}
                  <GradingAuditDisclosure
                    role="teacher"
                    criteria={(Array.isArray(question.criteria) ? question.criteria : []).map((link: any) => ({
                      id: link.criterion_id,
                      name: link.criterion?.name || 'Criterion',
                      max_marks: link.max_marks,
                    }))}
                    awardedByCriterion={grade.criterion_marks || {}}
                    feedback={grade.feedback}
                    studentAnswer={answerText(response?.answer)}
                    hasAiSuggestion={Boolean(suggestion)}
                  />
                  <div className="teacher-feedback-field">
                    <Field label="Teacher feedback">
                      <textarea
                        rows={2}
                        value={grade.feedback || ''}
                        onChange={(e) => updateGrade(question, { feedback: e.target.value })}
                        placeholder="Point to one specific strength or missing step (visible after you publish)."
                      />
                    </Field>
                    {loadAssessmentPhilosophy().feedbackSpecificityCheck &&
                      checkFeedbackSpecificity(grade.feedback || '').isVague && (
                        <div className="specificity-reminder" role="status">
                          {checkFeedbackSpecificity(grade.feedback || '').hint}
                        </div>
                      )}
                    <div className="teacher-noticed-bar">
                      <span>What I noticed (human note):</span>
                      <button
                        type="button"
                        className="chatbot-subtle-link"
                        onClick={() => {
                          const tmpl =
                            TEACHER_NOTICED_TEMPLATES[index % TEACHER_NOTICED_TEMPLATES.length];
                          const nextFb = grade.feedback
                            ? `${grade.feedback.trim()} ${tmpl}`
                            : tmpl;
                          updateGrade(question, { feedback: nextFb });
                          recordTeacherNoticedNote({
                            studentId: attempt?.student_id || attempt?.student?.id,
                            title: assessment?.title || `Question ${question.label || index + 1}`,
                            note: tmpl,
                          });
                          onNotice('Added human observation and shared to the student’s Trail.');
                        }}
                      >
                        + Notice effort / progress
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          <aside className="grade-side">
            <section className="section-card">
              <h2>Marking progress</h2>
              <div className="progress-line">
                <span style={{ width: (gradableQuestions.length ? (gradedCount / gradableQuestions.length) * 100 : 0) + '%' }} />
              </div>
              <p>
                {gradedCount} of {gradableQuestions.length} questions have a saved grade.
              </p>
              <div className="grade-total-row">
                <span>Total so far</span>
                <strong>
                  {awarded} / {maxMarks}
                </strong>
              </div>
              <div className="grade-total-row">
                <span>Percentage</span>
                <strong>{maxMarks ? Math.round((awarded / maxMarks) * 100) + '%' : '—'}</strong>
              </div>
              {Object.keys(criterionTotals).length > 0 && (
                <>
                  <div className="divider" />
                  <h2>Criterion totals</h2>
                  {Object.entries(criterionTotals).map(([key, item]) => (
                    <div className="grade-total-row" key={key}>
                      <span>{item.name}</span>
                      <strong>
                        {item.awarded} / {item.max}
                      </strong>
                    </div>
                  ))}
                </>
              )}
              <div className="divider" />
              <p>Publish results from the Matrix or Assessments page when you are ready.</p>
              <Field label="Official PDF letterhead">
                <input
                  value={schoolLetterhead}
                  onChange={(e) => setSchoolLetterhead(e.target.value)}
                  placeholder="School / Institution Name"
                />
              </Field>
              <label className="checkline print-controls">
                <input type="checkbox" checked={printGrades} onChange={(e) => setPrintGrades(e.target.checked)} /> Include
                marks &amp; feedback in print (uncheck for Student mode)
              </label>
              <Button variant="secondary" onClick={persistGrades}>
                <Save size={15} /> Save grades
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  const html = buildStudentAssessmentReportHtml({
                    studentName: attempt.student?.display_name || 'Student',
                    assessmentTitle: assessment?.title || 'Assessment Report',
                    subject: assessment?.subject_name || assessment?.subject_label || 'General',
                    schoolName: schoolLetterhead.trim() || 'Papertrail Academy',
                    submittedAt: attempt.submitted_at
                      ? new Date(attempt.submitted_at).toLocaleString()
                      : new Date().toLocaleString(),
                    totalScore: awarded,
                    maxScore: maxMarks,
                    percentage: maxMarks ? Math.round((awarded / maxMarks) * 100) : 0,
                    criterionSummary: Object.values(criterionTotals).map((c) => ({
                      criterion: c.name,
                      awarded: c.awarded,
                      max: c.max,
                    })),
                    items: gradableQuestions.map((q, idx) => {
                      const resp = responses.find((r) => r.question_id === q.id);
                      const gr = grades[q.id];
                      return {
                        label: q.label || String(idx + 1),
                        prompt: q.prompt || '',
                        studentAnswer: answerText(resp?.answer),
                        marksAwarded: Number(gr?.marks_awarded ?? 0),
                        maxMarks: Number(q.marks || 0),
                        teacherFeedback: gr?.feedback || '',
                      };
                    }),
                  });
                  const ok = printStudentAssessmentReportHtml(html);
                  if (ok) onNotice('Opened formatted letterhead PDF grade report.');
                }}
              >
                <FileDown size={15} /> Official PDF Report
              </Button>
              <Button variant="secondary" onClick={() => window.print()}>
                <Printer size={15} /> Print this paper
              </Button>
            </section>
          </aside>
        </div>
        </>
      )}
    </div>
  );
}

function QuickPaperModal({
  open,
  onClose,
  workspace,
  subjects,
  onCreated,
  onNotice,
  initialPreset = null,
}: {
  open: boolean;
  onClose: () => void;
  workspace: WorkspaceClient;
  subjects: any[];
  onCreated: (assessment: any) => void;
  onNotice: (text: string, tone?: 'info' | 'success' | 'error') => void;
  initialPreset?: ReadyPaperPreset | null;
}) {
  const topSubjects = useMemo(() => getTopLevelSubjects(subjects), [subjects]);
  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [selectedSubSubjectId, setSelectedSubSubjectId] = useState('');
  const [selectedTopicId, setSelectedTopicId] = useState('');
  const [customSubjectName, setCustomSubjectName] = useState('');
  const [topic, setTopic] = useState('Photosynthesis & Cellular Respiration');
  const [board, setBoard] = useState<CurriculumBoard>('IB');
  const [programme, setProgramme] = useState<string>('MYP 4–5');
  const [stakes, setStakes] = useState('SA');
  const [difficulty, setDifficulty] = useState('crusher');
  const [useOnlineData, setUseOnlineData] = useState(true);
  const [useCriteria, setUseCriteria] = useState(true);
  const [criteriaTargets, setCriteriaTargets] = useState<DynamicCriterionTarget[]>(() =>
    createDefaultCriterionTargets(4, 'IB'),
  );
  const [sections, setSections] = useState<DynamicSectionDraft[]>(() =>
    createInitialDynamicSections(2, 3),
  );
  const [generatorMode, setGeneratorMode] = useState<ExamGeneratorMode>('preset');
  const [globalContext, setGlobalContext] = useState<string>('Fairness and development');
  const [syllabusNotes, setSyllabusNotes] = useState<string>('');
  const [exactRows, setExactRows] = useState<ExactTemplateRow[]>(() =>
    DEFAULT_EXACT_TEMPLATE_ROWS.map((r) => ({ ...r, criteriaMarks: { ...r.criteriaMarks } })),
  );
  const [resources, setResources] = useState<any[]>([]);
  const [folders, setFolders] = useState<any[]>([]);
  const [selectedResourceIds, setSelectedResourceIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [errorNotice, setErrorNotice] = useState('');

  useEffect(() => {
    if (!open) return;
    if (!selectedSubjectId && topSubjects.length) {
      setSelectedSubjectId(topSubjects[0].id);
    }
    workspace
      .listResources()
      .then((res) => {
        setResources(res.resources || []);
        setFolders(res.folders || []);
      })
      .catch(() => {});
  }, [open, workspace, topSubjects, selectedSubjectId]);

  const subSubjectOptions = useMemo(
    () => (selectedSubjectId ? getSubSubjects(subjects, selectedSubjectId) : []),
    [subjects, selectedSubjectId],
  );
  const topicOptions = useMemo(
    () => (selectedSubSubjectId ? getTopicsForParent(subjects, selectedSubjectId, selectedSubSubjectId) : []),
    [subjects, selectedSubjectId, selectedSubSubjectId],
  );

  const filteredResources = useMemo(
    () =>
      filterResourcesByHierarchy(resources, folders, subjects, {
        subjectId: selectedSubjectId || undefined,
        subSubjectId: selectedSubSubjectId || undefined,
        topicId: selectedTopicId || undefined,
      }),
    [resources, folders, subjects, selectedSubjectId, selectedSubSubjectId, selectedTopicId],
  );

  const structureTotals = useMemo(() => computeDynamicStructureTotals(sections), [sections]);
  const criteriaTargetTotal = useMemo(() => computeCriteriaTargetTotal(criteriaTargets), [criteriaTargets]);

  const generateRef = useRef<(() => Promise<void>) | null>(null);
  const launchedPresetRef = useRef('');
  const [presetNonce, setPresetNonce] = useState(0);

  useEffect(() => {
    if (!open || !initialPreset) {
      launchedPresetRef.current = '';
      return;
    }
    if (launchedPresetRef.current === initialPreset.id) return;
    launchedPresetRef.current = initialPreset.id;
    setTopic(initialPreset.topic);
    const matched = topSubjects.find(
      (subject) => subject.name.toLowerCase() === initialPreset.subjectName.toLowerCase(),
    );
    setSelectedSubjectId(matched ? matched.id : '');
    setCustomSubjectName(matched ? '' : initialPreset.subjectName);
    setSelectedSubSubjectId('');
    setSelectedTopicId('');
    setBoard(initialPreset.board);
    setProgramme(initialPreset.programme);
    setStakes(initialPreset.stakes);
    setDifficulty(initialPreset.difficulty);
    const perSection = Math.max(1, Math.round(initialPreset.count / Math.max(1, initialPreset.sectionCount)));
    setSections(createInitialDynamicSections(initialPreset.sectionCount, perSection));
    setPresetNonce((nonce) => nonce + 1);
  }, [open, initialPreset, topSubjects]);

  useEffect(() => {
    if (!presetNonce) return;
    const timer = setTimeout(() => {
      void generateRef.current?.();
    }, 0);
    return () => clearTimeout(timer);
  }, [presetNonce]);

  if (!open) return null;

  const defaultProgrammeForBoard = (nextBoard: CurriculumBoard) => {
    if (nextBoard === 'Cambridge') return 'Cambridge IGCSE / O-Level';
    if (nextBoard === 'CBSE') return 'CBSE Class 10 Board';
    if (nextBoard === 'Universal') return 'Universal';
    return 'MYP 4–5';
  };

  const applyPreset = (preset: {
    topic: string;
    subjectName: string;
    board: CurriculumBoard;
    programme: string;
    stakes: string;
    difficulty: string;
    sectionCount: number;
    count: number;
  }) => {
    setTopic(preset.topic);
    const matched = topSubjects.find(
      (s) => s.name.toLowerCase() === preset.subjectName.toLowerCase(),
    );
    if (matched) {
      setSelectedSubjectId(matched.id);
      setCustomSubjectName('');
    } else {
      setSelectedSubjectId('');
      setCustomSubjectName(preset.subjectName);
    }
    setSelectedSubSubjectId('');
    setSelectedTopicId('');
    setBoard(preset.board);
    setProgramme(preset.programme);
    setStakes(preset.stakes);
    setDifficulty(preset.difficulty);
    const perSec = Math.max(1, Math.round(preset.count / Math.max(1, preset.sectionCount)));
    setSections(createInitialDynamicSections(preset.sectionCount, perSec));
  };

  const generateAndCreate = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const chosenSubject = subjects.find((s) => s.id === selectedSubjectId);
    const chosenSubSubject = subjects.find((s) => s.id === selectedSubSubjectId);
    const chosenTopicNode = subjects.find((s) => s.id === selectedTopicId);
    const effectiveTopic = topic.trim() || chosenTopicNode?.name || chosenSubSubject?.name || '';
    if (!effectiveTopic) {
      setErrorNotice('Please enter or select a topic or concept.');
      return;
    }
    setBusy(true);
    setErrorNotice('');
    try {
      const cleanSubj = (customSubjectName.trim() || chosenSubject?.name || '').trim();
      let subjectId = selectedSubjectId;

      if (!subjectId && cleanSubj) {
        const existing = subjects.find((s) => s.name.toLowerCase() === cleanSubj.toLowerCase());
        if (existing) {
          subjectId = existing.id;
        } else {
          try {
            const createdSubj = await workspace.createSubject({
              name: cleanSubj,
              node_level: 'subject',
              curriculum: `${board} ${programme}`.trim(),
            });
            subjectId = (createdSubj as any)?.subject?.id || (createdSubj as any)?.id || '';
          } catch {}
        }
      }

      const activeResources = selectedResourceIds.length
        ? resources.filter((r) => selectedResourceIds.includes(r.id))
        : filteredResources.slice(0, 6);

      const exactTotals = computeExactTemplateTotals(exactRows);
      const nuancedDirective = buildNuancedExamDirective({
        mode: generatorMode,
        globalContext,
        syllabusNotes,
        exactRows: generatorMode === 'exact_template' ? exactRows : undefined,
      });

      const resolvedSectionsSpec =
        generatorMode === 'exact_template'
          ? [
              {
                title: 'Custom Template Blueprint',
                description: `Follow exact per-question criterion marks (A=${exactTotals.criteria.A}, B=${exactTotals.criteria.B}, C=${exactTotals.criteria.C}, D=${exactTotals.criteria.D}).`,
                questions: exactRows.map((row) => {
                  const critSum =
                    Number(row.criteriaMarks.A || 0) +
                    Number(row.criteriaMarks.B || 0) +
                    Number(row.criteriaMarks.C || 0) +
                    Number(row.criteriaMarks.D || 0);
                  const critBreakdown = (['A', 'B', 'C', 'D'] as const)
                    .filter((k) => Number(row.criteriaMarks[k] || 0) > 0)
                    .map((k) => `Criterion ${k}: ${row.criteriaMarks[k]}m`)
                    .join(', ');
                  return {
                    label: row.label,
                    question_type: row.questionType === 'data_analysis' ? 'long' : row.questionType,
                    marks: critSum > 0 ? critSum : Math.max(1, Number(row.marks || 1)),
                    focus: [row.commandTerm, critBreakdown, row.focusNote].filter(Boolean).join(' · '),
                  };
                }),
              },
            ]
          : sections.map((sec) => ({
              title: sec.title,
              description: sec.instructions,
              questions: sec.questions.map((q) => ({
                label: q.label,
                question_type: q.question_type,
                marks: q.marks,
                focus: q.promptHint,
              })),
            }));

      const aiRes = await invokeLearningAI(workspace.rawSb, {
        task: 'paper',
        topic: effectiveTopic,
        global_context: globalContext || '',
        generator_mode: generatorMode,
        material: nuancedDirective,
        subject: cleanSubj,
        subject_id: subjectId || undefined,
        sub_subject_id: selectedSubSubjectId || undefined,
        topic_id: selectedTopicId || undefined,
        sub_subject_name: chosenSubSubject?.name || undefined,
        topic_name: chosenTopicNode?.name || effectiveTopic,
        selected_resource_ids: selectedResourceIds,
        resource_excerpts: activeResources.slice(0, 6).map((r) => ({
          title: r.title || r.filename,
          extracted_text: String(r.extracted_text || '').slice(0, 3500),
        })),
        board,
        ib_programme: programme,
        exam_stakes: stakes,
        difficulty,
        use_online_data: useOnlineData,
        use_criteria: useCriteria && criteriaTargets.length > 0,
        criteria_targets:
          generatorMode === 'exact_template'
            ? (['A', 'B', 'C', 'D'] as const)
                .filter((k) => exactTotals.criteria[k] > 0)
                .map((k) => ({
                  name: `Criterion ${k}`,
                  max_marks: exactTotals.criteria[k],
                  focus: `Exact template allocation (${exactTotals.criteria[k]} marks total)`,
                }))
            : useCriteria && criteriaTargets.length > 0
              ? criteriaTargets.map((c) => ({
                  name: c.name,
                  max_marks: c.maxMarks,
                  focus: c.focus,
                }))
              : [],
        criteria:
          generatorMode === 'exact_template'
            ? (['A', 'B', 'C', 'D'] as const)
                .filter((k) => exactTotals.criteria[k] > 0)
                .map((k) => ({
                  name: `Criterion ${k}`,
                  max_level: exactTotals.criteria[k],
                }))
            : useCriteria && criteriaTargets.length > 0
              ? criteriaTargets.map((c) => ({
                  name: c.name,
                  max_level: c.maxMarks,
                }))
              : [],
        count: generatorMode === 'exact_template' ? exactTotals.questionCount : structureTotals.totalQuestions,
        sections_spec: resolvedSectionsSpec,
        include_sections: true,
      });

      const paperData = aiRes?.paper || aiRes;
      const rawQuestions = aiRes?.questions || paperData?.questions || [];

      if (!rawQuestions.length) {
        throw new Error('AI could not generate questions. Try a different topic or board.');
      }

      const questionsData = computeHierarchicalQuestionLabels(rawQuestions, {
        preserveCustomNonNumeric: true,
      });

      const title = paperData.title || `${cleanSubj || board}: ${effectiveTopic}`;
      const duration =
        Number(paperData.duration_minutes) || Math.max(20, structureTotals.totalQuestions * 6);

      const saved = await workspace.saveAssessment({
        practiceOnly: false,
        lockQuestions: false,
        form: {
          title,
          topic: effectiveTopic,
          subject_id: subjectId || undefined,
          sub_subject_id: selectedSubSubjectId || undefined,
          topic_id: selectedTopicId || undefined,
          subject_label: cleanSubj || undefined,
          duration_minutes: duration,
          exam_stakes: stakes,
          ib_programme: programme,
          instructions: paperData.instructions || '',
          status: 'open',
          results_published: false,
        },
        questions: questionsData,
      });

      onNotice(
        `Generated ${programme} assessment "${title}" (${structureTotals.sectionCount} sections, ${questionsData.length} items). Share code: ${saved.paper?.code || 'ready'}.`,
        'success',
      );
      onCreated(saved.paper);
      onClose();
    } catch (err) {
      setErrorNotice(messageOf(err) || 'Failed to generate assessment. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  generateRef.current = generateAndCreate;

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div
        className="modal-dialog quick-paper-modal quick-paper-modal-wide"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <div className="eyebrow">1-CLICK GUIDED TEST MAKER · HIERARCHY &amp; DYNAMIC BLUEPRINT</div>
            <h2>Generate structured paper from scratch</h2>
            <p>
              Filter resources by Subject → Sub-subject → Topic and enter exact section counts, question counts, and marks per item.
            </p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="gen-mode-tabs" role="tablist" aria-label="Exam generator mode">
          <button
            type="button"
            role="tab"
            aria-selected={generatorMode === 'preset'}
            className={generatorMode === 'preset' ? 'active' : ''}
            onClick={() => setGeneratorMode('preset')}
          >
            <strong>1. Preset View</strong>
            <small>Quick curated blueprint</small>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={generatorMode === 'exact_template'}
            className={generatorMode === 'exact_template' ? 'active' : ''}
            onClick={() => setGeneratorMode('exact_template')}
          >
            <strong>2. Exact Custom Template</strong>
            <small>Exact marks per criterion per Q</small>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={generatorMode === 'syllabus_synthesis'}
            className={generatorMode === 'syllabus_synthesis' ? 'active' : ''}
            onClick={() => setGeneratorMode('syllabus_synthesis')}
          >
            <strong>3. Syllabus Deep Synthesis</strong>
            <small>Lengthy syllabus · original stimuli</small>
          </button>
        </div>

        <div className="quick-presets-strip">
          <small>Instant Presets (1-Click)</small>
          <div className="quick-presets-row">
            {[
              {
                label: 'Fairness & Development (IB)',
                topic: 'Resource Access, Climate Equity & Sustainable Development Trade-offs',
                subjectName: 'Individuals & Societies',
                board: 'IB' as CurriculumBoard,
                programme: 'MYP 4–5',
                stakes: 'SA',
                difficulty: 'rigorous',
                sectionCount: 2,
                count: 6,
                gc: 'Fairness and development',
              },
              {
                label: 'IB Geography Water Governance',
                topic: 'Transboundary River Basins & Desalination Trade-offs',
                subjectName: 'Individuals & Societies',
                board: 'IB' as CurriculumBoard,
                programme: 'MYP 4–5',
                stakes: 'SA',
                difficulty: 'rigorous',
                sectionCount: 2,
                count: 6,
                gc: 'Globalization and sustainability',
              },
              {
                label: 'Cambridge IGCSE Bio Paper 4',
                topic: 'Enzymes, Diffusion & Gas Exchange Mechanisms',
                subjectName: 'Sciences',
                board: 'Cambridge' as CurriculumBoard,
                programme: 'Cambridge IGCSE / O-Level',
                stakes: 'SA',
                difficulty: 'rigorous',
                sectionCount: 2,
                count: 8,
                gc: 'Scientific and technical innovation',
              },
              {
                label: 'CBSE Class 10 Math Competency',
                topic: 'Quadratic Equations & Arithmetic Progressions',
                subjectName: 'Mathematics',
                board: 'CBSE' as CurriculumBoard,
                programme: 'CBSE Class 10 Board',
                stakes: 'SA',
                difficulty: 'rigorous',
                sectionCount: 3,
                count: 9,
                gc: '',
              },
            ].map((preset, idx) => (
              <button
                key={idx}
                type="button"
                className="quick-preset-chip"
                onClick={() => {
                  applyPreset(preset);
                  if (preset.gc !== undefined) setGlobalContext(preset.gc);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        {errorNotice && <Notice tone="error">{errorNotice}</Notice>}

        <form onSubmit={generateAndCreate} className="stack-form">
          <Field
            label="IB Global Context (thread across stimuli & evaluation)"
            hint="Includes Fairness and development and all 6 official MYP/DP contexts."
          >
            <select
              aria-label="Global context"
              value={globalContext}
              disabled={busy}
              onChange={(e) => setGlobalContext(e.target.value)}
            >
              <option value="">None (subject-only focus)</option>
              {IB_FAST_PAPER_GLOBAL_CONTEXTS.map((gc) => (
                <option key={gc} value={gc}>
                  {gc}
                </option>
              ))}
            </select>
          </Field>

          <Field
            label={
              generatorMode === 'syllabus_synthesis'
                ? 'Full Topic / Unit Syllabus (up to 15,000 characters — required for deep synthesis)'
                : 'Extended Topic Syllabus, Subtopics & Originality Notes (optional, up to 15,000 chars)'
            }
            hint={`${syllabusNotes.length.toLocaleString()} / 15,000 chars · Paste full syllabus strands, learning objectives, case-study constraints, or formulas so questions are nuanced and never generic.`}
          >
            <textarea
              rows={generatorMode === 'syllabus_synthesis' ? 6 : 3}
              maxLength={15000}
              disabled={busy}
              value={syllabusNotes}
              onChange={(e) => setSyllabusNotes(e.target.value)}
              placeholder="Paste detailed syllabus bullets, command terms to target, regional case studies, formulas, or reading excerpts…"
            />
          </Field>

          {generatorMode === 'exact_template' && (() => {
            const totals = computeExactTemplateTotals(exactRows);
            return (
              <div className="exact-template-card">
                <div className="exact-template-head">
                  <div>
                    <strong>Exact Marks per Criterion per Question</strong>
                    <small className="tabular-nums">
                      {totals.questionCount} Qs · Total {totals.totalMarks} marks · Crit A: {totals.criteria.A} · B: {totals.criteria.B} · C: {totals.criteria.C} · D: {totals.criteria.D}
                    </small>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() =>
                      setExactRows((prev) => [
                        ...prev,
                        {
                          id: `row-${Date.now().toString(36)}`,
                          label: String(prev.length + 1),
                          questionType: 'short',
                          commandTerm: 'Explain',
                          marks: 4,
                          criteriaMarks: { A: 4, B: 0, C: 0, D: 0 },
                          focusNote: '',
                        },
                      ])
                    }
                  >
                    <Plus size={13} /> Add row
                  </Button>
                </div>
                <div className="exact-template-table-wrap">
                  <table className="exact-template-table">
                    <thead>
                      <tr>
                        <th style={{ width: 54 }}>Q#</th>
                        <th style={{ width: 112 }}>Type</th>
                        <th style={{ width: 130 }}>Command term</th>
                        <th style={{ width: 46 }}>A</th>
                        <th style={{ width: 46 }}>B</th>
                        <th style={{ width: 46 }}>C</th>
                        <th style={{ width: 46 }}>D</th>
                        <th style={{ width: 52 }}>Sum</th>
                        <th>Focus / Stimulus note</th>
                        <th style={{ width: 32 }} />
                      </tr>
                    </thead>
                    <tbody>
                      {exactRows.map((row, rIdx) => {
                        const sum =
                          Number(row.criteriaMarks.A || 0) +
                          Number(row.criteriaMarks.B || 0) +
                          Number(row.criteriaMarks.C || 0) +
                          Number(row.criteriaMarks.D || 0);
                        const updateRow = (patch: Partial<ExactTemplateRow>) =>
                          setExactRows((prev) =>
                            prev.map((item, i) => (i === rIdx ? { ...item, ...patch } : item)),
                          );
                        return (
                          <tr key={row.id}>
                            <td>
                              <input
                                value={row.label}
                                onChange={(e) => updateRow({ label: e.target.value })}
                                aria-label={`Row ${rIdx + 1} label`}
                              />
                            </td>
                            <td>
                              <select
                                value={row.questionType}
                                onChange={(e) =>
                                  updateRow({
                                    questionType: e.target.value as ExactTemplateRow['questionType'],
                                  })
                                }
                              >
                                <option value="short">Short</option>
                                <option value="long">Extended</option>
                                <option value="data_analysis">Data / Source</option>
                                <option value="multiple_choice">MCQ</option>
                              </select>
                            </td>
                            <td>
                              <input
                                value={row.commandTerm}
                                onChange={(e) => updateRow({ commandTerm: e.target.value })}
                                placeholder="Analyse / Evaluate"
                              />
                            </td>
                            {(['A', 'B', 'C', 'D'] as const).map((k) => (
                              <td key={k}>
                                <input
                                  type="number"
                                  min={0}
                                  max={24}
                                  value={row.criteriaMarks[k]}
                                  onChange={(e) =>
                                    updateRow({
                                      criteriaMarks: {
                                        ...row.criteriaMarks,
                                        [k]: Math.max(0, Math.min(24, Number(e.target.value) || 0)),
                                      },
                                    })
                                  }
                                  aria-label={`Row ${rIdx + 1} Criterion ${k} marks`}
                                />
                              </td>
                            ))}
                            <td className="tabular-nums exact-sum-cell">{sum || row.marks}</td>
                            <td>
                              <input
                                value={row.focusNote}
                                onChange={(e) => updateRow({ focusNote: e.target.value })}
                                placeholder="Specific subtopic or context…"
                              />
                            </td>
                            <td>
                              {exactRows.length > 1 && (
                                <button
                                  type="button"
                                  className="icon-button"
                                  aria-label={`Remove row ${row.label}`}
                                  onClick={() =>
                                    setExactRows((prev) => prev.filter((_, i) => i !== rIdx))
                                  }
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}

          <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
            <Field label="Subject">
              <select
                aria-label="Exam subject"
                value={selectedSubjectId}
                disabled={busy}
                onChange={(e) => {
                  setSelectedSubjectId(e.target.value);
                  setSelectedSubSubjectId('');
                  setSelectedTopicId('');
                  setSelectedResourceIds([]);
                }}
              >
                <option value="">Custom / Any Subject</option>
                {topSubjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Sub-subject">
              <select
                aria-label="Exam sub-subject"
                value={selectedSubSubjectId}
                disabled={busy || !selectedSubjectId || !subSubjectOptions.length}
                onChange={(e) => {
                  setSelectedSubSubjectId(e.target.value);
                  setSelectedTopicId('');
                  setSelectedResourceIds([]);
                }}
              >
                <option value="">All Sub-subjects</option>
                {subSubjectOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Topic">
              <select
                aria-label="Exam topic"
                value={selectedTopicId}
                disabled={busy || !selectedSubSubjectId || !topicOptions.length}
                onChange={(e) => {
                  const nextTopicId = e.target.value;
                  setSelectedTopicId(nextTopicId);
                  setSelectedResourceIds([]);
                  const tNode = topicOptions.find((t) => t.id === nextTopicId);
                  if (tNode) setTopic(tNode.name);
                }}
              >
                <option value="">All Topics</option>
                {topicOptions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <div className="form-grid" style={{ gridTemplateColumns: selectedSubjectId ? '1fr' : '1fr 1fr' }}>
            {!selectedSubjectId && (
              <Field label="Custom Subject Name">
                <input
                  value={customSubjectName}
                  onChange={(e) => setCustomSubjectName(e.target.value)}
                  placeholder="e.g. Economics, Physics"
                  maxLength={80}
                  disabled={busy}
                />
              </Field>
            )}
            <Field label="Assessment Topic / Inquiry Prompt">
              <input
                required
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="e.g. Plate Tectonics & Continental Drift"
                maxLength={140}
                disabled={busy}
              />
            </Field>
          </div>

          <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr 1fr' }}>
            <Field label="Board">
              <select
                aria-label="Curriculum board"
                value={board}
                onChange={(e) => {
                  const next = e.target.value as CurriculumBoard;
                  setBoard(next);
                  setProgramme(defaultProgrammeForBoard(next));
                }}
                disabled={busy}
              >
                <option value="IB">IB (PYP / MYP / DP)</option>
                <option value="Cambridge">Cambridge</option>
                <option value="CBSE">CBSE</option>
                <option value="Universal">Universal</option>
              </select>
            </Field>

            <Field label="Programme Level">
              <select
                aria-label="Programme level"
                value={programme}
                onChange={(e) => setProgramme(e.target.value)}
                disabled={busy}
              >
                {IB_PROGRAMMES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Stakes">
              <select aria-label="Assessment stakes" value={stakes} onChange={(e) => setStakes(e.target.value)} disabled={busy}>
                <option value="Practice">Practice</option>
                <option value="FA">Formative (FA)</option>
                <option value="SA">Summative (SA)</option>
                <option value="Final Exam">Final Exam</option>
                <option value="Term End">Term End Assessment</option>
              </select>
            </Field>

            <Field label="Target Rigor">
              <select aria-label="Target rigor" value={difficulty} onChange={(e) => setDifficulty(e.target.value)} disabled={busy}>
                <option value="crusher">School-Paper Crusher (Beyond-School Tough + Coach)</option>
                <option value="toughest">Toughest / Olympiad</option>
                <option value="rigorous">Rigorous</option>
                <option value="balanced">Balanced</option>
              </select>
            </Field>
          </div>
          <div className="board-verify-row">
            <label>
              <input
                type="checkbox"
                checked={useOnlineData}
                disabled={busy}
                onChange={(e) => setUseOnlineData(e.target.checked)}
              />
              <span>Train from live 2025–2026 {board} syllabus &amp; past-paper examiner traps (Google Search)</span>
            </label>
          </div>

          {/* Filtered Resource Context */}
          <div className="dyn-resource-context">
            <div className="dyn-resource-head">
              <strong>
                Resource Library Context ({filteredResources.length} matching
                {selectedTopicId || selectedSubSubjectId || selectedSubjectId
                  ? ` · ${formatSubjectBreadcrumb(subjects, {
                      subjectId: selectedSubjectId || undefined,
                      subSubjectId: selectedSubSubjectId || undefined,
                      topicId: selectedTopicId || undefined,
                    })}`
                  : ''}
                )
              </strong>
              <span>
                {selectedResourceIds.length
                  ? `${selectedResourceIds.length} pinned for AI`
                  : filteredResources.length
                    ? 'Auto-using top matching resources'
                    : 'No library files match this hierarchy filter yet'}
              </span>
            </div>
            {filteredResources.length > 0 && (
              <div className="dyn-resource-chips">
                {filteredResources.slice(0, 8).map((doc) => {
                  const checked = selectedResourceIds.includes(doc.id);
                  return (
                    <label key={doc.id} className={`dyn-resource-check ${checked ? 'checked' : ''}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={busy}
                        onChange={() =>
                          setSelectedResourceIds((prev) =>
                            prev.includes(doc.id) ? prev.filter((id) => id !== doc.id) : [...prev, doc.id],
                          )
                        }
                      />
                      <span>{doc.title || doc.filename}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* Flexible Rubric Criteria Allocation (Optional: Points-Only or Custom Points per Criterion) */}
          <div className="dyn-criteria-box">
            <div className="dyn-criteria-header">
              <label className="dyn-criteria-toggle">
                <input
                  type="checkbox"
                  checked={useCriteria}
                  disabled={busy}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setUseCriteria(checked);
                    if (checked && criteriaTargets.length === 0) {
                      setCriteriaTargets(createDefaultCriterionTargets(3, board));
                    }
                  }}
                />
                <span>
                  {useCriteria
                    ? 'Rubric Criteria Enabled (Custom points per criterion)'
                    : 'Points-Only Mode (No Criteria — grade by total marks only)'}
                </span>
              </label>
              {useCriteria && (
                <div className="dyn-criteria-controls">
                  <label className="dyn-inline-num">
                    <span>Criteria Count</span>
                    <input
                      type="number"
                      min={0}
                      max={MAX_CRITERION_TARGETS}
                      step={1}
                      disabled={busy}
                      aria-label="Number of criteria"
                      value={criteriaTargets.length}
                      onChange={(e) => {
                        const raw = Math.max(0, Math.min(MAX_CRITERION_TARGETS, Math.round(Number(e.target.value) || 0)));
                        setCriteriaTargets((prev) => resizeCriterionTargets(prev, raw, board));
                      }}
                    />
                  </label>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => setCriteriaTargets((prev) => resizeCriterionTargets(prev, prev.length + 1, board))}
                  >
                    <Plus size={13} /> Criterion
                  </Button>
                  <span className="dyn-sec-marks">Criteria sum: {criteriaTargetTotal} pts</span>
                </div>
              )}
            </div>
            {useCriteria && criteriaTargets.length > 0 && (
              <div className="dyn-criterion-rows">
                {criteriaTargets.map((crit, cIdx) => (
                  <div key={crit.slotId} className="dyn-criterion-row">
                    <span className="dyn-q-label">C{cIdx + 1}</span>
                    <input
                      className="crit-name-input"
                      aria-label={`Criterion ${cIdx + 1} name`}
                      value={crit.name}
                      disabled={busy}
                      onChange={(e) =>
                        setCriteriaTargets((prev) => updateCriterionTarget(prev, cIdx, { name: e.target.value }))
                      }
                      placeholder={`Criterion ${cIdx + 1}`}
                    />
                    <input
                      className="crit-focus-input"
                      aria-label={`Criterion ${cIdx + 1} focus`}
                      value={crit.focus}
                      disabled={busy}
                      onChange={(e) =>
                        setCriteriaTargets((prev) => updateCriterionTarget(prev, cIdx, { focus: e.target.value }))
                      }
                      placeholder="Optional skill / command term focus…"
                    />
                    <label className="dyn-marks-input">
                      <span>Pts</span>
                      <input
                        type="number"
                        min={0}
                        step={0.5}
                        disabled={busy}
                        aria-label={`Criterion ${cIdx + 1} points`}
                        value={crit.maxMarks}
                        onChange={(e) =>
                          setCriteriaTargets((prev) =>
                            updateCriterionTarget(prev, cIdx, { maxMarks: Number(e.target.value) || 0 }),
                          )
                        }
                      />
                    </label>
                    <button
                      type="button"
                      className="icon-button danger-ink"
                      aria-label={`Remove criterion ${crit.name || cIdx + 1}`}
                      disabled={busy}
                      onClick={() =>
                        setCriteriaTargets((prev) => prev.filter((_, idx) => idx !== cIdx))
                      }
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Raw Numeric Section, Question & Mark Structure Generator (No Artificial Ceilings) */}
          <div className="dyn-structure-box">
            <div className="dyn-structure-controls">
              <Field label="Section Count">
                <input
                  type="number"
                  min={1}
                  step={1}
                  disabled={busy}
                  aria-label="Number of sections"
                  value={structureTotals.sectionCount}
                  onChange={(e) => {
                    const nextCount = Math.max(
                      1,
                      Math.min(MAX_DYNAMIC_SECTIONS, Math.round(Number(e.target.value) || 1)),
                    );
                    setSections((prev) => resizeSectionDrafts(prev, nextCount, 4));
                  }}
                />
              </Field>
              <Field label="Total Questions">
                <input
                  type="number"
                  min={structureTotals.sectionCount}
                  step={1}
                  disabled={busy}
                  aria-label="Total question count"
                  value={structureTotals.totalQuestions}
                  onChange={(e) => {
                    const nextTotal = Math.max(
                      structureTotals.sectionCount,
                      Math.min(MAX_TOTAL_DYNAMIC_QUESTIONS, Math.round(Number(e.target.value) || structureTotals.sectionCount)),
                    );
                    setSections((prev) => syncQuestionTotalAcrossSections(prev, nextTotal));
                  }}
                />
              </Field>
              <div className="dyn-structure-summary" aria-live="polite">
                <span>Live Paper Blueprint</span>
                <strong>
                  {structureTotals.sectionCount} sections · {structureTotals.totalQuestions} questions ·{' '}
                  {structureTotals.totalMarks} marks
                </strong>
              </div>
            </div>

            <div className="dyn-sections-list">
              {sections.map((sec, sIdx) => {
                const sectionMarks = sec.questions.reduce((sum, q) => sum + Number(q.marks || 0), 0);
                return (
                  <div key={sec.sectionId} className="dyn-section-card">
                    <div className="dyn-section-header">
                      <span className="dyn-sec-badge">Section {sIdx + 1}</span>
                      <input
                        aria-label={`Section ${sIdx + 1} title`}
                        value={sec.title}
                        disabled={busy}
                        onChange={(e) =>
                          setSections((prev) =>
                            prev.map((item, idx) => (idx === sIdx ? { ...item, title: e.target.value } : item)),
                          )
                        }
                        placeholder={`Section ${sIdx + 1}`}
                      />
                      <input
                        aria-label={`Section ${sIdx + 1} instructions`}
                        value={sec.instructions}
                        disabled={busy}
                        onChange={(e) =>
                          setSections((prev) =>
                            prev.map((item, idx) =>
                              idx === sIdx ? { ...item, instructions: e.target.value } : item,
                            ),
                          )
                        }
                        placeholder="TBA / Section instructions"
                      />
                      <label className="dyn-inline-num">
                        <span>Questions</span>
                        <input
                          type="number"
                          min={1}
                          step={1}
                          disabled={busy}
                          aria-label={`Questions in Section ${sIdx + 1}`}
                          value={sec.questions.length}
                          onChange={(e) => {
                            const nextQCount = Math.max(
                              1,
                              Math.min(MAX_QUESTIONS_PER_SECTION, Math.round(Number(e.target.value) || 1)),
                            );
                            setSections((prev) => resizeSectionQuestions(prev, sIdx, nextQCount));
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
                            aria-label={`Question ${q.label} focus`}
                            value={q.promptHint}
                            disabled={busy}
                            onChange={(e) =>
                              setSections((prev) =>
                                updateDynamicQuestionSlot(prev, sIdx, qIdx, { promptHint: e.target.value }),
                              )
                            }
                            placeholder={`Optional focus or command term for ${q.label}…`}
                          />
                          <select
                            aria-label={`Question ${q.label} type`}
                            value={q.question_type}
                            disabled={busy}
                            onChange={(e) =>
                              setSections((prev) =>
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
                            <option value="true_false">True/False</option>
                          </select>
                          <label className="dyn-marks-input">
                            <span>Marks</span>
                            <input
                              type="number"
                              min={0.5}
                              max={200}
                              step={0.5}
                              disabled={busy}
                              aria-label={`Marks for question ${q.label}`}
                              value={q.marks}
                              onChange={(e) =>
                                setSections((prev) =>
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

          <div className="modal-actions" style={{ marginTop: '12px' }}>
            <Button type="button" variant="quiet" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !topic.trim()}>
              <Sparkles size={16} />
              {busy ? 'Synthesizing Full Paper with AI…' : '1-Click Synthesize & Publish Paper'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

