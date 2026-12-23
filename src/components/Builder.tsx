import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookMarked,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Command,
  Copy,
  FileCode2,
  FilePlus2,
  FileText,
  Globe2,
  Heading2,
  HelpCircle,
  Hourglass,
  ImagePlus,
  KeyRound,
  Layers,
  LineChart,
  Link2,
  Lock,
  MessageSquare,
  Pause,
  Play,
  Plus,
  Printer,
  RefreshCw,
  Save,
  ScanEye,
  Search,
  Send,
  Settings2,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sigma,
  Sparkles,
  Table2,
  Text,
  Trash2,
  Unlock,
  Upload,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  AiTrainingExampleRecord,
  ExamMessageRecord,
  IntegrityAuditResult,
  ProctorEventRecord,
  WorkspaceClient,
} from '../lib/cloudClient';
import {
  analyzeQuestionDiagram,
  analyzeWorkspaceFile,
  generateStudyDiagram,
  invokeLearningAI,
  runGeminiDecision,
  scribeExamText,
} from '../lib/geminiClient';
import { computePaperRigorReport } from '../lib/adaptiveEffortEngine';
import { type SessionModelChoice } from '../lib/modelCatalog';
import { SessionModelPicker } from './SessionModelPicker';
import { SebPreflightCard } from './SebPreflightCard';
import { AssessmentConfigExportModal } from './AssessmentConfigExportModal';
import { hasMathNotation, MARKDOWN_TABLE_TEMPLATES } from '../lib/mathFormat';
import {
  CURRICULUM_BOARDS,
  CurriculumBoard,
  IB_EXAM_STAKES,
  IB_GLOBAL_CONTEXTS,
  IB_PROGRAMMES,
  ReferenceFileItem,
  WorkspaceErrorKind,
  classifyWorkspaceError,
  computeAttemptLifecycleState,
  computeHierarchicalQuestionLabels,
  computePaperRigorRadar,
  computeProctorLockState,
  computeQuestionHeatStats,
  computeRolledUpQuestionMarks,
  computeSectionQuestionSubtabs,
  extractPaperSections,
  isGradableQuestion,
  parsePaper,
  parseYouTubeEmbed,
  safeLockdownUrl,
} from '../lib/paperUtils';
import { buildNuancedExamDirective } from '../lib/examBlueprint';
import { boardOriginalityBrief } from '../lib/figures/boardFigureDirector';
import { MARKS_JUSTIFIED_RUBRIC_DIRECTIVE } from '../lib/promptNuance';
import { PacingStrip } from './PacingStrip';
import { buildAssessmentBlueprint } from '../lib/blueprintEngine';
import { normalizeReturnPolicy } from '../lib/reviewPolicy/reviewPolicy';
import { normalizeExamAiAccess } from '../lib/examAiAccess';
import { SubjectManager } from './SubjectManager';
import { parseWrittenInstructions } from '../lib/instructionSpecParser';
import { blueprintToDynamicSections } from '../lib/structureInference';
import { generateSebConfigXml, parseSebConfigXml } from '../lib/sebUtils';
import { compressImageToDataUrl, extractStudyFileText, initials, messageOf } from '../lib/storageUtils';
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
  materializeDynamicStructureQuestions,
  resizeCriterionTargets,
  resizeSectionDrafts,
  resizeSectionQuestions,
  syncQuestionTotalAcrossSections,
  updateCriterionTarget,
  updateDynamicQuestionSlot,
} from '../lib/subjectHierarchy';
import { CommandTermToolbar } from './CommandTermToolbar';
import { DiagramAnalyzerPanel } from './DiagramAnalyzerPanel';
import { AutoAnalyzeDiagramCard } from './AutoAnalyzeDiagramCard';
import { DiagramPreferencesModal } from './DiagramPreferencesModal';
import { FunctionPlotter } from './FunctionPlotter';
import { GradingMatrix } from './GradingMatrix';
import { appendFormattedTable } from '../lib/richTableBlocks';
import {
  DiagramAnalyzerPreferences,
  StructuredDiagramAnalysis,
  loadDiagramPreferences,
  saveDiagramPreferences,
} from '../lib/diagramBlocks';
import {
  buildQuestionTagMap,
  hydrateQuestionTagMeta,
} from '../lib/learningLoopEngine';
import {
  RubricTemplate,
  RUBRIC_TEMPLATES,
  TaskAiLevel,
  formatRubricAsMarkdownTable,
  formatRubricForAnswerKey,
  getRecommendedAiLevelForTemplate,
  getRubricFrameworks,
  isBuilderQuestionComplete,
  loadAssessmentGuardrailMeta,
  loadCustomRubricTemplates,
  loadRubricTagOverrides,
  mergeRubricTemplatesWithCustom,
  saveAssessmentGuardrailMeta,
  templateToCriteriaTargets,
} from '../lib/rubricTemplates';

const SEB_PUBLIC_ORIGIN_KEY = 'papertrail:seb-public-origin:v1';

function getSavedSebPublicOrigin(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = String(window.localStorage.getItem(SEB_PUBLIC_ORIGIN_KEY) || '').trim();
    if (!raw) return '';
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (u.protocol === 'https:' || u.hostname === 'localhost' || u.hostname === '127.0.0.1') {
      return u.origin;
    }
  } catch {}
  return '';
}
import { MathText, MathToolbar } from './MathText';
import { defaultsForTypeSwitch, profileForQuestionType } from '../lib/questionTypeProfiles';
import { autoRebalanceMarks, detectCommandTerm, markAwareGenerationBrief, validateMarkBudget, type QuestionBudgetInput } from '../lib/markBudgetValidator';
import { MarkBudgetPanel } from './MarkBudgetPanel';
import { QuestionBankTrainingPanel, type QuestionBankTrainingSettings } from './QuestionBankTrainingPanel';
import { VersionHistoryDrawer } from './VersionHistoryDrawer';
import { LockedExportDialog } from './LockedExportDialog';
import { MarginCoPilot } from './MarginCoPilot';
import { loadMarginThreads, persistMarginThreads, type MarginThreadState } from '../lib/comments/marginComments';
import { QuestionStudioPanel } from './QuestionStudioPanel';
import { canonicalize } from '../lib/versions/testVersionHistory';
import {
  createQuestionStudioState,
  normalizeStudioStateMap,
  promptSpecFromQuestion,
  questionStudioKey,
  type QuestionStudioState,
  type StudioStateMap,
} from '../lib/builder/studioState';
import { generateStudioPayload } from '../lib/builder/studioAiClient';
import { diagramAiPayloadSchema, stimulusAiPayloadSchema } from '../lib/builder/studioSchemas';
import { defaultSafeStorage, readSafeJson, writeSafeJson } from '../lib/storage/safeLocalStore';
import {
  MediaStimulusUploader,
  mediaLooksLikeImageLink,
  mediaLooksLikeVideoLink,
} from './MediaStimulusUploader';
import { RichContentEditor } from './RichContentEditor';
import { RubricTemplatesModal } from './RubricTemplatesModal';
import { TeaRubricPresetSelector } from './TeaRubricPresetSelector';
import { TeksAlignmentChecker, type TeksAlignmentBlueprintState } from './TeksAlignmentChecker';
import { type CopyPaperDraftPayload } from './CopyPaperModal';
import { QuickTimerPicker, type UndoTimingSnapshot } from './QuickTimerPicker';
import { YouTubeMediaPicker } from './YouTubeMediaPicker';
import { SecurityVaultDrawer } from './SecurityVaultDrawer';
import { generateSvgDiagramSvg } from '../lib/customExamGeneratorEngine';
import { type ResponseDiffItem } from '../lib/diffAuditEngine';
import {
  appendTimingChangeLog,
  computeClassPaceSummary,
  loadStudentAccommodations,
  loadTimingChangeLog,
  saveStudentAccommodation,
  type ActiveAttemptTimingSample,
  type TimingChangeRecord,
  type TimingTargetScope,
  type TimingUpdateMode,
} from '../lib/examTimingEngine';
import {
  Button,
  ConfirmDialog,
  Empty,
  Field,
  MathGuideModal,
  MicTranscribeButton,
  Notice,
  PreviewModal,
  SchemaUpgradeBanner,
  StatusLabel,
  Toggle,
} from './UI';

type StudioCell = 'questions' | 'settings' | 'students' | 'grading';

export function Builder({
  workspace,
  assessment,
  initialDraft = null,
  lockQuestions = false,
  subjects,
  criteria,
  teacherName = 'Teacher',
  onCancel,
  onSaved,
  onOpenGrader,
  onOpenCopyPaper,
  practiceOnly = false,
  injectedQuestions = null,
}: {
  workspace: WorkspaceClient;
  assessment: any;
  initialDraft?: CopyPaperDraftPayload | null;
  lockQuestions?: boolean;
  subjects: any[];
  criteria: any[];
  teacherName?: string;
  onCancel: () => void;
  onSaved: (info?: {
    message?: string;
    schemaWarning?: string;
    paper?: any;
    keepOpen?: boolean;
  }) => Promise<void> | void;
  onOpenGrader?: (attempt: any, paper: any) => void;
  onOpenCopyPaper?: () => void;
  practiceOnly?: boolean;
  injectedQuestions?: { nonce: number; questions: any[] } | null;
}) {
  const [activeCell, setActiveCell] = useState<StudioCell>('questions');
  const [form, setForm] = useState<Record<string, any>>({
    title: '',
    subject_id: '',
    sub_subject_id: '',
    topic_id: '',
    subject_label: '',
    topic: '',
    grade: '',
    instructions: '',
    duration_minutes: 60,
    is_untimed: false,
    status: practiceOnly ? 'open' : 'draft',
    multiple_attempts: true,
    attempt_limit: 0,
    resume_allowed: true,
    auto_submit: false,
    delivery_mode: 'browser',
    lockdown_url: '',
    seb_browser_exam_key: '',
    seb_config_key_hash: '',
    seb_require_hash: false,
    seb_allow_browser: false,
    seb_quit_password: '',
    exam_stakes: 'FA',
    weight_percent: 100,
    scheduled_start_at: '',
    seal_until_start: false,
    reference_files: [] as ReferenceFileItem[],
    global_context: '',
    ib_programme: 'MYP 4–5',
    school_profile: '',
    focus_lock_enabled: true,
    max_focus_warnings: 3,
    block_clipboard: true,
    results_published: false,
    reveal_responses: false,
    reveal_marks: true,
    reveal_feedback: true,
    allow_peer_viewing: false,
    allow_peer_grading: false,
    peer_anonymize: true,
    ai_support_level: 'hints_only' as TaskAiLevel,
    tea_rubric_preset_id: 'tea-staar-rla-scr',
    difficulty: 'Standard',
    blueprint: null as Record<string, any> | null,
  });
  const [quickInsertSyncMarks, setQuickInsertSyncMarks] = useState(true);
  const [justQuickInsertedTarget, setJustQuickInsertedTarget] = useState<string | null>(null);
  const quickInsertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [undoTiming, setUndoTiming] = useState<UndoTimingSnapshot | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [selectedAttemptIds, setSelectedAttemptIds] = useState<string[]>([]);
  const [accommodationsByStudent, setAccommodationsByStudent] = useState<Record<string, number>>(() =>
    loadStudentAccommodations(),
  );
  const [timingLog, setTimingLog] = useState<TimingChangeRecord[]>([]);
  const [pacePromptDismissedSig, setPacePromptDismissedSig] = useState<string>('');
  const [aiLevelManuallyPinned, setAiLevelManuallyPinned] = useState(false);
  const [questions, setQuestions] = useState<any[]>([
    {
      client_id: 'q-init-1',
      parent_id: null,
      subpart_style: 'alpha',
      label: '1',
      prompt: '',
      source: '',
      image_data_url: '',
      media_caption: '',
      youtube_url: '',
      youtube_start: 0,
      youtube_end: 0,
      graph_config: '',
      split_stimulus: false,
      proof_mode: false,
      bloom_level: 'Apply',
      video_data_url: '',
      geogebra_config: '',
      reference_files: [] as ReferenceFileItem[],
      question_type: 'long',
      options: [],
      marks: 1,
      criteria: [],
    },
  ]);
  const [openQuestion, setOpenQuestion] = useState(0);
  const studioStorageKey = `papertrail:builder-studio:${String(assessment?.id || 'draft')}`;
  const [studioStates, setStudioStates] = useState<StudioStateMap>(() =>
    normalizeStudioStateMap(
      readSafeJson<StudioStateMap>(defaultSafeStorage(), studioStorageKey, { schemaVersion: 1, fallback: {} }).data,
    ),
  );
  const studioStatesRef = useRef<StudioStateMap>(studioStates);
  const [studioRevision, setStudioRevision] = useState(0);
  const [sectionFilterId, setSectionFilterId] = useState<string>('all');
  const [addItemMenuOpen, setAddItemMenuOpen] = useState(false);
  const [pendingDeleteItem, setPendingDeleteItem] = useState<{
    index: number;
    isSection: boolean;
    label: string;
    childIndices: number[];
  } | null>(null);
  const [diagramAnalyzeBusyIdx, setDiagramAnalyzeBusyIdx] = useState<number | null>(null);
  const [diagramAnalyzerEnabled, setDiagramAnalyzerEnabled] = useState<Record<number, boolean>>({});
  const [diagramAnalysisResults, setDiagramAnalysisResults] = useState<Record<number, StructuredDiagramAnalysis>>({});
  const [diagramAnalysisPrefSig, setDiagramAnalysisPrefSig] = useState<Record<number, string>>({});
  const [diagramPrefs, setDiagramPrefs] = useState<DiagramAnalyzerPreferences>(() => loadDiagramPreferences());
  const [diagramPrefsOpen, setDiagramPrefsOpen] = useState(false);
  const [rubricLibraryOpen, setRubricLibraryOpen] = useState(false);
  const [rubricTargetIdx, setRubricTargetIdx] = useState<number | null>(null);
  const [aiRubricGenerating, setAiRubricGenerating] = useState(false);
  const [importText, setImportText] = useState('');
  const [fileName, setFileName] = useState('');
  const [scriberOpen, setScriberOpen] = useState(false);
  const [statementOfInquiry, setStatementOfInquiry] = useState('');
  const [includeSectionsInAi, setIncludeSectionsInAi] = useState(true);
  const [board, setBoard] = useState<CurriculumBoard>('IB');
  const [difficulty, setDifficulty] = useState<'balanced' | 'rigorous' | 'toughest' | 'crusher'>('crusher');
  const [useCriteriaInAi, setUseCriteriaInAi] = useState(!practiceOnly);
  const [criteriaTargets, setCriteriaTargets] = useState<DynamicCriterionTarget[]>(() =>
    createDefaultCriterionTargets(3, 'IB'),
  );
  const [authorMode, setAuthorMode] = useState<
    'standard' | 'apostol_proof' | 'ib_examiner' | 'socratic_counter' | 'trap_auditor'
  >('standard');
  const [sessionModel, setSessionModel] = useState<SessionModelChoice>({
    kind: 'preset',
    preset: 'recommended',
  });
  const [dynSections, setDynSections] = useState<DynamicSectionDraft[]>(() =>
    createInitialDynamicSections(2, 3),
  );
  const [libraryResources, setLibraryResources] = useState<any[]>([]);
  const [libraryFolders, setLibraryFolders] = useState<any[]>([]);
  const [selectedResourceIds, setSelectedResourceIds] = useState<string[]>([]);
  const [autoDiagramImport, setAutoDiagramImport] = useState(true);
  const [fileAnalyzerBusy, setFileAnalyzerBusy] = useState(false);
  const [decisionByIndex, setDecisionByIndex] = useState<
    Record<number, { busy?: boolean; answer?: string; explanation?: string; error?: string }>
  >({});
  const [useOnlineData, setUseOnlineData] = useState(true);
  const [includeGeneratedMedia, setIncludeGeneratedMedia] = useState(true);
  const [aiStimulusImage, setAiStimulusImage] = useState('');
  const [aiStimulusVideo, setAiStimulusVideo] = useState('');
  const [aiStimulusCaption, setAiStimulusCaption] = useState('');
  const [aiStimulusSize, setAiStimulusSize] = useState<'compact' | 'standard' | 'full'>('standard');
  const [aiStimulusPinned, setAiStimulusPinned] = useState(false);
  const [aiWebSources, setAiWebSources] = useState<Array<{ title: string; uri: string }>>([]);
  const [aiBusy, setAiBusy] = useState(false);
  const [diagramBusyIdx, setDiagramBusyIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [graphEditorOpen, setGraphEditorOpen] = useState<Record<number, boolean>>({});
  const [blankRescueDismissed, setBlankRescueDismissed] = useState(false);
  const [blankRescueVisible, setBlankRescueVisible] = useState(false);
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'info' | 'success' | 'error'>('info');
  const [lastSaveError, setLastSaveError] = useState<{
    kind: WorkspaceErrorKind;
    retryable: boolean;
    userMessage: string;
    technicalHint: string;
    retryAction: 'save' | 'publish';
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [accessCode, setAccessCode] = useState('');
  const [publishBannerOpen, setPublishBannerOpen] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [exportConfigOpen, setExportConfigOpen] = useState(false);
  const marginAssessmentId = String(assessment?.id || (form as any)?.id || 'draft');
  const [marginThreads, setMarginThreads] = useState<MarginThreadState>(() => loadMarginThreads(marginAssessmentId));
  useEffect(() => {
    setMarginThreads(loadMarginThreads(marginAssessmentId));
  }, [marginAssessmentId]);
  useEffect(() => {
    persistMarginThreads(marginThreads);
  }, [marginThreads]);

  useEffect(() => {
    const onShortcut = (evt: Event) => {
      const action = (evt as CustomEvent<{ action?: string }>)?.detail?.action;
      if (action === 'export_config') setExportConfigOpen(true);
    };
    window.addEventListener('papertrail:shortcut', onShortcut);
    return () => window.removeEventListener('papertrail:shortcut', onShortcut);
  }, []);
  const [mathGuideOpen, setMathGuideOpen] = useState(false);
  const [quickGuideOpen, setQuickGuideOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [xrayView, setXrayView] = useState(false);
  const [mathToolsOpen, setMathToolsOpen] = useState<Record<number, boolean>>({});
  const [sebStatus, setSebStatus] = useState<{ configured: boolean } | null>(null);
  const [sebSyncState, setSebSyncState] = useState<{
    status: 'idle' | 'syncing' | 'synced' | 'error';
    code?: string;
    syncedAt?: string;
    configUrl?: string;
    launchUrl?: string;
    previewUrl?: string;
    quitUrl?: string;
    error?: string;
  }>({ status: 'idle' });
  const [sebDraftCode] = useState<string>(() =>
    `PT-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
  );
  const [sebFileSummary, setSebFileSummary] = useState('');
  const [sebFilePassword, setSebFilePassword] = useState('');
  const [pendingSebFile, setPendingSebFile] = useState<{ name: string; base64: string } | null>(null);
  const [sebInspectBusy, setSebInspectBusy] = useState(false);
  const importTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const effectiveSebCode = String(assessment?.code || form.code || sebDraftCode || '')
    .trim()
    .toUpperCase();

  const customLockdownConfig = (form.blueprint?.custom_lockdown || {}) as Record<string, any>;
  const lockdownUiMode =
    form.delivery_mode === 'external' && form.blueprint?.custom_lockdown
      ? 'custom'
      : String(form.delivery_mode || 'browser');
  const updateCustomLockdown = (patch: Record<string, any>) =>
    setForm((prev) => ({
      ...prev,
      blueprint: {
        ...(prev.blueprint || {}),
        custom_lockdown: {
          ...(prev.blueprint?.custom_lockdown || {}),
          ...patch,
        },
      },
    }));

  const returnPolicy = normalizeReturnPolicy(form.blueprint?.return_policy);
  const updateReturnPolicy = (patch: Record<string, any>) =>
    setForm((prev) => ({
      ...prev,
      blueprint: {
        ...(prev.blueprint || {}),
        return_policy: {
          ...normalizeReturnPolicy(prev.blueprint?.return_policy),
          ...patch,
        },
      },
    }));
  const updateReturnFeature = (key: string, value: boolean) =>
    updateReturnPolicy({
      returnFeatures: { ...returnPolicy.returnFeatures, [key]: value },
    });
  const examAiAccess = normalizeExamAiAccess(form.blueprint?.exam_ai_access);
  const updateExamAiAccess = (patch: Record<string, boolean>) =>
    setForm((prev) => ({
      ...prev,
      blueprint: {
        ...(prev.blueprint || {}),
        exam_ai_access: {
          ...normalizeExamAiAccess(prev.blueprint?.exam_ai_access),
          ...patch,
        },
      },
    }));
  const [subjectCreatorOpen, setSubjectCreatorOpen] = useState(false);
  const [creatorSubjects, setCreatorSubjects] = useState<any[]>([]);
  const [creatorCriteria, setCreatorCriteria] = useState<any[]>([]);
  const refreshCreatorData = useCallback(async () => {
    try {
      const data = await workspace.listSubjectsAndCriteria();
      setCreatorSubjects(Array.isArray(data?.subjects) ? data.subjects : []);
      setCreatorCriteria(Array.isArray(data?.criteria) ? data.criteria : []);
    } catch {}
  }, [workspace]);
  useEffect(() => {
    if (subjectCreatorOpen) void refreshCreatorData();
  }, [subjectCreatorOpen, refreshCreatorData]);
  const mergedCreatorSubjects = useMemo(() => {
    const byId = new Map<string, any>();
    for (const item of subjects || []) byId.set(item.id, item);
    for (const item of creatorSubjects) byId.set(item.id, item);
    return Array.from(byId.values());
  }, [subjects, creatorSubjects]);
  const mergedCreatorCriteria = useMemo(() => {
    const byId = new Map<string, any>();
    for (const item of criteria || []) byId.set(item.id, item);
    for (const item of creatorCriteria) byId.set(item.id, item);
    return Array.from(byId.values());
  }, [criteria, creatorCriteria]);

  const isoToLocalInput = (iso: string | null) => {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  };

  useEffect(() => {
    if (practiceOnly || form.delivery_mode !== 'seb' || effectiveSebCode.length < 3) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      if (cancelled) return;
      setSebSyncState((prev) => ({ ...prev, status: 'syncing', code: effectiveSebCode, error: undefined }));
      try {
        const subjectName =
          subjects.find((s) => s.id === form.subject_id)?.name || form.subject_label || '';
        const resp = await fetch('/api/seb/sync-config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code: effectiveSebCode,
            title: form.title || `Papertrail ${effectiveSebCode}`,
            subject: subjectName,
            deliveryMode: 'seb',
            quitPassword: form.seb_quit_password || '',
            isUntimed: Boolean(form.is_untimed || Number(form.duration_minutes) === 0),
            allowResume: Boolean(form.resume_allowed),
            allowStandardBrowser: Boolean(form.seb_allow_browser),
            lockdownUrl: form.lockdown_url || '',
            origin: typeof window !== 'undefined' ? window.location.origin : '',
            publicOrigin: getSavedSebPublicOrigin() || undefined,
          }),
        });
        const data = await resp.json().catch(() => ({}));
        if (cancelled) return;
        if (!resp.ok || !data?.synced) {
          setSebSyncState({
            status: 'error',
            code: effectiveSebCode,
            error: data?.error || 'Could not auto-sync SEB configuration.',
          });
          return;
        }
        setSebSyncState({
          status: 'synced',
          code: data.code || effectiveSebCode,
          syncedAt: data.syncedAt,
          configUrl: data.configUrl,
          launchUrl: data.launchUrl,
          previewUrl: data.previewUrl,
          quitUrl: data.quitUrl,
        });
      } catch (err: any) {
        if (!cancelled) {
          setSebSyncState({
            status: 'error',
            code: effectiveSebCode,
            error: err?.message || 'Network error while syncing SEB config.',
          });
        }
      }
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    practiceOnly,
    form.delivery_mode,
    form.title,
    form.subject_id,
    form.subject_label,
    form.seb_quit_password,
    form.is_untimed,
    form.duration_minutes,
    form.resume_allowed,
    form.seb_allow_browser,
    form.lockdown_url,
    effectiveSebCode,
    subjects,
  ]);

  // Cell 3 & Cell 4 Live Matrix, Proctoring, AI Training & Chat State
  const [matrixData, setMatrixData] = useState<{
    assessment: any;
    questions: any[];
    criteria: any[];
    attempts: any[];
    responses: any[];
    peer_reviews?: any[];
    proctoring_events?: ProctorEventRecord[];
  } | null>(null);
  const [proctoringEvents, setProctoringEvents] = useState<ProctorEventRecord[]>([]);
  const [auditByAttempt, setAuditByAttempt] = useState<Record<string, IntegrityAuditResult>>({});
  const [auditBusyId, setAuditBusyId] = useState('');
  const [unlockBusyId, setUnlockBusyId] = useState('');
  const [pauseBusyId, setPauseBusyId] = useState('');
  const [matrixLoading, setMatrixLoading] = useState(false);
  const [studentFilter, setStudentFilter] = useState<'all' | 'joined' | 'in_progress' | 'paused' | 'time_up' | 'submitted'>('all');
  const [messages, setMessages] = useState<ExamMessageRecord[]>([]);
  const [chatAttemptId, setChatAttemptId] = useState('');
  const [chatDraft, setChatDraft] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [returnModalAttempt, setReturnModalAttempt] = useState<any | null>(null);
  const [returnMinutes, setReturnMinutes] = useState(15);
  const [returnNote, setReturnNote] = useState('');
  const [returnBusy, setReturnBusy] = useState(false);
  const [diffBusyId, setDiffBusyId] = useState('');
  const [diffModalData, setDiffModalData] = useState<{
    attempt_id: string;
    student_name: string;
    returned_at: string | null;
    returned_minutes: number;
    return_note: string;
    was_revised_after_return: boolean;
    diffs: ResponseDiffItem[];
  } | null>(null);

  // Cell 4 IB Examiner AI Training Exemplars
  const [trainingOpen, setTrainingOpen] = useState(false);
  const [trainingExamples, setTrainingExamples] = useState<AiTrainingExampleRecord[]>([]);
  const [trainingBusy, setTrainingBusy] = useState(false);
  const [trainingForm, setTrainingForm] = useState({
    subject: '',
    programme: 'MYP 4–5',
    command_term: 'Evaluate',
    question_prompt: '',
    markscheme: '',
    student_sample: '',
    awarded_score: '',
    examiner_notes: '',
  });

  const skipNextLoadRef = useRef(false);
  const appliedInjectNonceRef = useRef<number>(0);
  const editId: string | null = assessment?.id || pendingId;

  const showToast = useCallback((text: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setNotice(text);
    setNoticeTone(tone);
  }, []);

  useEffect(() => {
    let alive = true;
    workspace.getSebStatus?.().then((res) => {
      if (alive) setSebStatus(res);
    });
    return () => {
      alive = false;
    };
  }, [workspace]);

  useEffect(() => {
    if (practiceOnly) return;
    let alive = true;
    workspace
      .listAiTrainingExamples?.()
      .then((list) => {
        if (alive && Array.isArray(list)) setTrainingExamples(list);
      })
      .catch(() => {});
    workspace
      .listResources?.()
      .then((res) => {
        if (!alive) return;
        if (Array.isArray(res?.resources)) setLibraryResources(res.resources);
        if (Array.isArray(res?.folders)) setLibraryFolders(res.folders);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [practiceOnly, workspace]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
        setPaletteQuery('');
      } else if (e.key === 'Escape' && paletteOpen) {
        setPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen]);

  useEffect(() => {
    if (!editId) return;
    if (skipNextLoadRef.current) {
      skipNextLoadRef.current = false;
      return;
    }
    let alive = true;
    workspace
      .getAssessmentForEdit(editId)
      .then(({ paper, questions: loadedQs }) => {
        if (!alive) return;
        const savedGuardrail = loadAssessmentGuardrailMeta([paper.id, paper.code]);
        setForm({
          delivery_mode: 'browser',
          lockdown_url: '',
          seb_browser_exam_key: '',
          seb_config_key_hash: '',
          seb_require_hash: false,
          seb_allow_browser: Boolean(paper.seb_allow_browser ?? paper.seb_allow_standard_browser),
          seb_quit_password: '',
          exam_stakes: 'FA',
          global_context: '',
          ib_programme: 'MYP 4–5',
          school_profile: '',
          focus_lock_enabled: true,
          max_focus_warnings: 3,
          block_clipboard: true,
          ...paper,
          is_untimed: Number(paper.duration_minutes) === 0,
          weight_percent: paper.weight_percent ?? 100,
          scheduled_start_at: paper.scheduled_start_at || '',
          seal_until_start: Boolean(paper.seal_until_start),
          reference_files: Array.isArray(paper.reference_files) ? paper.reference_files : [],
          ai_support_level:
            (paper.ai_support_level as TaskAiLevel) || savedGuardrail?.aiSupportLevel || 'hints_only',
          tea_rubric_preset_id:
            paper.tea_rubric_preset_id || savedGuardrail?.rubricTemplateId || 'tea-staar-rla-scr',
          difficulty: paper.difficulty || paper.blueprint?.difficulty || 'Standard',
          blueprint: paper.blueprint && typeof paper.blueprint === 'object' ? paper.blueprint : null,
        });
        setTimingLog(loadTimingChangeLog(paper.id));
        const tagMap =
          paper.blueprint && typeof paper.blueprint === 'object'
            ? (paper.blueprint as Record<string, any>).question_meta_tags
            : undefined;
        setQuestions(
          (loadedQs || []).map((q: any, qIdx: number) => {
            const hydratedTags = hydrateQuestionTagMeta(q, qIdx, tagMap);
            return {
              image_data_url: '',
              video_data_url: '',
              geogebra_config: '',
              ...q,
              standard_code: hydratedTags.standard_code,
              estimated_minutes: hydratedTags.estimated_minutes,
              reference_files: Array.isArray(q.reference_files) ? q.reference_files : [],
            };
          }),
        );
        setOpenQuestion(0);
        const storedStudio = normalizeStudioStateMap(
          readSafeJson<StudioStateMap>(defaultSafeStorage(), `papertrail:builder-studio:${paper.id}`, {
            schemaVersion: 1,
            fallback: {},
          }).data,
        );
        studioStatesRef.current = storedStudio;
        setStudioStates(storedStudio);
        setAccessCode(paper.code || '');
        const p = String(paper.ib_programme || '').toLowerCase();
        if (p.includes('cambridge') || p.includes('igcse') || p.includes('a-level')) setBoard('Cambridge');
        else if (p.includes('cbse')) setBoard('CBSE');
        else if (p.includes('ib') || p.includes('myp') || p.includes('pyp')) setBoard('IB');
      })
      .catch((error) => {
        if (alive) showToast(messageOf(error), 'error');
      });
    return () => {
      alive = false;
    };
  }, [editId, workspace, showToast]);

  const isUntouchedBlankPaper =
    !lockQuestions &&
    !editId &&
    !String(form.title || '').trim() &&
    questions.length === 1 &&
    !String(questions[0]?.prompt || '').trim() &&
    !aiBusy &&
    !importText.trim();

  useEffect(() => {
    if (!isUntouchedBlankPaper || blankRescueDismissed) {
      setBlankRescueVisible(false);
      return;
    }
    const rescueTimer = setTimeout(() => setBlankRescueVisible(true), 12000);
    return () => clearTimeout(rescueTimer);
  }, [isUntouchedBlankPaper, blankRescueDismissed]);

  const applyStarterTemplate = () => {
    setForm((prev) => ({
      ...prev,
      title: prev.title || 'Sample Assessment Paper',
      topic: prev.topic || 'Core Analysis & Problem Solving',
      instructions:
        prev.instructions ||
        'Read each item carefully. Use the scientific calculator or math symbols toolbar when showing numerical work.',
    }));
    setQuestions(
      computeHierarchicalQuestionLabels(
        [
          {
            label: 'Section 1',
            prompt: 'Short & Analytical Items',
            source: 'TBA: Complete all questions in Section 1 (~20 min, 12 marks) before moving on.',
            image_data_url: '',
            video_data_url: '',
            geogebra_config: '',
            reference_files: [],
            question_type: 'section',
            options: [],
            marks: 0,
            criteria: [],
          },
          {
            label: '1.1',
            prompt: '**Explain** two factors that shift market equilibrium under supply shocks.',
            source: '',
            image_data_url: '',
            video_data_url: '',
            geogebra_config: '',
            reference_files: [],
            question_type: 'short',
            options: [],
            marks: 4,
            criteria: [],
            answer_key: '1) Rising input costs shift supply left; 2) Reduced output raises equilibrium price.',
          },
          {
            label: '1.2',
            prompt: '**Evaluate** the effectiveness of carbon taxes compared with direct clean-energy subsidies.',
            source: '',
            image_data_url: '',
            video_data_url: '',
            geogebra_config: '',
            reference_files: [],
            question_type: 'long',
            options: [],
            marks: 8,
            criteria: [],
            answer_key: 'Compare price elasticity, regressive incidence, and long-run innovation incentives.',
          },
        ],
        { preserveCustomNonNumeric: true },
      ),
    );
    setOpenQuestion(1);
    setBlankRescueVisible(false);
    setBlankRescueDismissed(true);
    showToast('Starter template loaded with Section TBA & 1.1/1.2 numbering.', 'success');
  };

  const loadLiveMonitoring = useCallback(
    async (silent = false) => {
      if (!editId || practiceOnly) return;
      if (!silent) setMatrixLoading(true);
      try {
        const [mData, msgList] = await Promise.all([
          workspace.getAssessmentMatrix(editId),
          workspace.listAssessmentMessages(editId).catch(() => []),
        ]);
        setMatrixData(mData);
        setProctoringEvents(mData?.proctoring_events || []);
        setMessages(msgList || []);
        if (!chatAttemptId && mData?.attempts?.length) {
          setChatAttemptId(mData.attempts[0].id);
        }
      } catch (err) {
        if (!silent) showToast(messageOf(err), 'error');
      } finally {
        if (!silent) setMatrixLoading(false);
      }
    },
    [editId, practiceOnly, workspace, chatAttemptId, showToast],
  );

  useEffect(() => {
    if (!editId || practiceOnly) return;
    if (activeCell === 'students' || activeCell === 'grading') {
      loadLiveMonitoring(Boolean(matrixData));
    }
  }, [activeCell, editId, practiceOnly, loadLiveMonitoring]);

  useEffect(() => {
    if (!editId || practiceOnly || (activeCell !== 'students' && activeCell !== 'grading')) return;
    const poll = setInterval(() => {
      loadLiveMonitoring(true);
    }, 5000);
    return () => clearInterval(poll);
  }, [editId, practiceOnly, activeCell, loadLiveMonitoring]);

  useEffect(() => {
    if (!injectedQuestions || injectedQuestions.nonce <= appliedInjectNonceRef.current) return;
    if (!Array.isArray(injectedQuestions.questions) || !injectedQuestions.questions.length || lockQuestions) return;
    appliedInjectNonceRef.current = injectedQuestions.nonce;
    const mapped = injectedQuestions.questions.map((q: any, idx: number) => ({
      label: String(q.label || idx + 1),
      prompt: String(q.prompt || ''),
      source: String(q.source || ''),
      image_data_url: '',
      video_data_url: '',
      geogebra_config: '',
      reference_files: [] as ReferenceFileItem[],
      question_type: [
        'section',
        'content',
        'long',
        'short',
        'fill_blank',
        'multiple_choice',
        'multiple_select',
        'true_false',
        'numeric',
        'geogebra_graph',
        'calculation_sci',
        'multimedia_response',
      ].includes(q.question_type)
        ? q.question_type
        : 'short',
      options: Array.isArray(q.options) ? q.options.map(String) : [],
      marks: q.question_type === 'section' || q.question_type === 'content' ? 0 : Math.max(0.5, Number(q.marks) || 2),
      criteria: [],
      answer_key: String(q.answer_key || ''),
      explanation: String(q.explanation || ''),
    }));

    setQuestions((current) => {
      const onlyBlank = current.length === 1 && !String(current[0]?.prompt || '').trim();
      const base = onlyBlank ? [] : current;
      const merged = [
        ...base,
        ...mapped.map((item, idx) => ({ ...item, label: item.label || String(base.length + idx + 1) })),
      ];
      setOpenQuestion(base.length);
      return merged;
    });
    setActiveCell('questions');
    showToast(`${mapped.length} items inserted from Papertrail AI. Review marks and save paper.`, 'success');
  }, [injectedQuestions, lockQuestions, showToast]);

  const topSubjects = useMemo(() => getTopLevelSubjects(subjects), [subjects]);
  const subSubjectOptions = useMemo(
    () => (form.subject_id ? getSubSubjects(subjects, String(form.subject_id)) : []),
    [subjects, form.subject_id],
  );
  const topicOptions = useMemo(
    () =>
      form.sub_subject_id
        ? getTopicsForParent(subjects, form.subject_id ? String(form.subject_id) : undefined, String(form.sub_subject_id))
        : [],
    [subjects, form.subject_id, form.sub_subject_id],
  );
  const filteredResources = useMemo(
    () =>
      filterResourcesByHierarchy(libraryResources, libraryFolders, subjects, {
        subjectId: form.subject_id ? String(form.subject_id) : undefined,
        subSubjectId: form.sub_subject_id ? String(form.sub_subject_id) : undefined,
        topicId: form.topic_id ? String(form.topic_id) : undefined,
      }),
    [libraryResources, libraryFolders, subjects, form.subject_id, form.sub_subject_id, form.topic_id],
  );
  const dynTotals = useMemo(() => computeDynamicStructureTotals(dynSections), [dynSections]);
  const criteriaTargetTotal = useMemo(() => computeCriteriaTargetTotal(criteriaTargets), [criteriaTargets]);

  const selectedCriteria = criteria.filter((item) => item.subject_id === form.subject_id);
  const criteriaAutoSyncSigRef = useRef<string>('');
  useEffect(() => {
    if (assessment) return;
    const subjectId = String(form.subject_id || '');
    if (!subjectId) return;
    const subjectCriteria = criteria.filter((item) => String(item.subject_id) === subjectId);
    if (!subjectCriteria.length) return;
    const signature = `${subjectId}:${subjectCriteria
      .map((c) => `${c.id}:${c.name}:${c.max_level}`)
      .join('|')}`;
    if (criteriaAutoSyncSigRef.current === signature) return;
    criteriaAutoSyncSigRef.current = signature;
    setCriteriaTargets(
      subjectCriteria.map((sc, idx) => ({
        slotId: `subcrit-${sc.id}-${idx}`,
        criterionId: sc.id,
        name: sc.name,
        maxMarks: Number(sc.max_level || 8),
        focus: String(sc.descriptor || ''),
      })),
    );
    setUseCriteriaInAi(true);
  }, [assessment, form.subject_id, criteria]);
  const gradableQuestions = questions.filter((q) => isGradableQuestion(q));
  const sectionCount = questions.filter((q) => q.question_type === 'section').length;
  const contentCount = questions.filter((q) => q.question_type === 'content').length;
  const totalMarks = gradableQuestions.reduce((sum, item) => sum + Number(item.marks || 0), 0);
  const rigorRadar = useMemo(
    () => computePaperRigorRadar(questions, form.instructions || ''),
    [questions, form.instructions],
  );
  const xrayHeatMap = useMemo(
    () => computeQuestionHeatStats(questions, matrixData?.attempts || [], matrixData?.responses || []),
    [questions, matrixData],
  );

  const updateQuestion = (index: number, change: Record<string, any>) =>
    setQuestions((list) => list.map((item, i) => (i === index ? { ...item, ...change } : item)));

  const studioStateFor = (question: any, index: number): QuestionStudioState => {
    const key = questionStudioKey(question, index);
    const existing = studioStates[key];
    if (!existing) return createQuestionStudioState(question, index);
    const derivedPrompt = promptSpecFromQuestion(question);
    return { ...existing, prompt: { ...derivedPrompt, difficultySeed: existing.prompt?.difficultySeed || derivedPrompt.difficultySeed } };
  };

  const commitStudioState = (key: string, next: QuestionStudioState) => {
    const merged = { ...studioStatesRef.current, [key]: next };
    studioStatesRef.current = merged;
    setStudioStates(merged);
    writeSafeJson(defaultSafeStorage(), studioStorageKey, merged, 1);
    setStudioRevision((revision) => revision + 1);
  };

  const handleStudioGenerate = async (request: {
    mode: 'stimulus' | 'diagram';
    system: string;
    user: string;
    signal: AbortSignal;
  }): Promise<unknown> => {
    if (request.mode === 'stimulus') {
      const result = await generateStudioPayload({
        schema: stimulusAiPayloadSchema,
        mode: request.mode,
        system: request.system,
        user: request.user,
        signal: request.signal,
      });
      return result.data;
    }
    const result = await generateStudioPayload({
      schema: diagramAiPayloadSchema,
      mode: request.mode,
      system: request.system,
      user: request.user,
      signal: request.signal,
    });
    return result.data;
  };

  const toggleCriterion = (index: number, criterion: any) => {
    const current = questions[index].criteria || [];
    const exists = current.some((c: any) => c.criterion_id === criterion.id);
    const next = exists
      ? current.filter((c: any) => c.criterion_id !== criterion.id)
      : [...current, { criterion_id: criterion.id, max_marks: Math.min(Number(criterion.max_level || 4), 2) }];
    const nextMarks = next.length
      ? next.reduce((sum: number, item: any) => sum + Number(item.max_marks || 0), 0)
      : Number(questions[index].marks || 1);
    updateQuestion(index, { criteria: next, marks: nextMarks });
  };

  const updateAllocation = (index: number, criterionId: string, value: string) => {
    const next = (questions[index].criteria || []).map((item: any) =>
      item.criterion_id === criterionId ? { ...item, max_marks: Math.max(0, Number(value || 0)) } : item,
    );
    updateQuestion(index, {
      criteria: next,
      marks: next.reduce((sum: number, item: any) => sum + Number(item.max_marks || 0), 0),
    });
  };

  const uploadImageFileToQuestion = async (index: number, file: File) => {
    try {
      const dataUrl = await compressImageToDataUrl(file);
      updateQuestion(index, { image_data_url: dataUrl });
      showToast(`Attached "${file.name}" to item.`, 'success');
      if (diagramAnalyzerEnabled[index] && diagramPrefs.autoAnalyzeOnUpload) {
        void analyzeDiagramAt(index, dataUrl);
      }
    } catch (error) {
      showToast(messageOf(error) || 'Could not attach image.', 'error');
    }
  };

  const handleQuestionImageUpload = async (index: number, event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    await uploadImageFileToQuestion(index, file);
  };

  const handleQuestionDrop = async (index: number, event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOverIdx(null);
    if (lockQuestions) return;
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Drop an image file (PNG, JPG, WebP, SVG) for instant diagram attachment.', 'info');
      return;
    }
    await uploadImageFileToQuestion(index, file);
  };

  const handleQuestionPaste = async (index: number, event: React.ClipboardEvent<HTMLDivElement>) => {
    if (lockQuestions) return;
    const items = Array.from(event.clipboardData?.items || []);
    const mediaItem = items.find(
      (item) => item.kind === 'file' && (item.type.startsWith('image/') || item.type.startsWith('video/')),
    );
    if (mediaItem) {
      const file = mediaItem.getAsFile();
      if (!file) return;
      event.preventDefault();
      if (file.type.startsWith('image/')) {
        await uploadImageFileToQuestion(index, file);
        return;
      }
      if (file.size > 6 * 1024 * 1024) {
        showToast('Video clip must be under 6 MB so exams load reliably for students.', 'error');
        return;
      }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        updateQuestion(index, { video_data_url: dataUrl });
        showToast('Pasted video attached as stimulus.', 'success');
      } catch (error) {
        showToast(messageOf(error) || 'Could not attach pasted video.', 'error');
      }
      return;
    }

    const target = event.target as HTMLElement | null;
    const tag = target?.tagName || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
    const text = String(event.clipboardData?.getData('text/plain') || '').trim();
    if (!text) return;

    if (mediaLooksLikeVideoLink(text)) {
      event.preventDefault();
      if (/^data:video\//i.test(text)) {
        updateQuestion(index, { video_data_url: text });
      } else {
        updateQuestion(index, { youtube_url: text });
      }
      showToast('Pasted video reference attached to this question.', 'success');
      return;
    }
    if (mediaLooksLikeImageLink(text)) {
      event.preventDefault();
      updateQuestion(index, { image_data_url: text });
      showToast('Pasted image stimulus attached to this question.', 'success');
      return;
    }
    if (text.length >= 80) {
      event.preventDefault();
      const currentSource = String(questions[index]?.source || '').trim();
      updateQuestion(index, {
        source: currentSource ? `${currentSource}\n\n${text}` : text,
        split_stimulus: true,
      });
      showToast('Pasted text added as a pinned question stimulus.', 'success');
    }
  };

  const runTrapAuditForQuestion = async (index: number) => {
    const item = questions[index];
    if (!item?.prompt?.trim()) {
      showToast('Write question text first before auditing for traps or ambiguity.', 'info');
      return;
    }
    setDecisionByIndex((prev) => ({ ...prev, [index]: { busy: true } }));
    try {
      const inputPayload = [
        `Board: ${board} (${form.ib_programme || 'Standard'})`,
        `Type: ${item.question_type} (${item.marks} marks)`,
        `Question: ${item.prompt}`,
        item.source ? `Source/Stimulus: ${item.source}` : '',
        item.answer_key ? `Markscheme: ${item.answer_key}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const res = await runGeminiDecision({
        input: inputPayload,
        questions: {
          has_ambiguity: {
            type: 'noul',
            instructions:
              'Does this assessment question contain ambiguous phrasing, missing constraints, conflicting units, or an unfair markscheme gap?',
            criteria: {
              true_description:
                'Contains ambiguity, missing domain/units, unclear command term, or incomplete markscheme.',
              false_description: 'Clear, self-contained question stem and consistent markscheme.',
            },
          },
          issue_category: {
            type: 'choice',
            instructions: 'Which area best describes the dominant issue or quality signal?',
            criteria: {
              clear_and_fair: 'Clear question stem, complete units/domain, and aligned markscheme.',
              missing_constraints: 'Missing domain, units, significant figures, or given constants.',
              ambiguous_phrasing: 'Vague wording or mismatched command term for the mark allocation.',
              markscheme_gap: 'Answer key omits alternative valid methods or clear point breakdown.',
            },
          },
        },
      });

      const amb = res.answers?.has_ambiguity;
      const cat = res.answers?.issue_category;
      const pTrap = typeof amb?.noul === 'number' ? amb.noul : 0;
      const flagged = pTrap >= 0.5;
      const confidencePct = Math.round(
        (typeof amb?.confidence === 'number' ? amb.confidence : Math.max(pTrap, 1 - pTrap)) * 100,
      );
      const categoryLabel = String(cat?.choice || 'clear_and_fair').replace(/_/g, ' ');
      setDecisionByIndex((prev) => ({
        ...prev,
        [index]: {
          busy: false,
          answer: flagged ? 'Yes' : 'No',
          explanation: `${confidencePct}% confidence · Focus: ${categoryLabel} (${res.model || 'gemini-decision-1'})`,
        },
      }));
    } catch (error) {
      setDecisionByIndex((prev) => ({
        ...prev,
        [index]: { busy: false, error: messageOf(error) || 'Trap audit unavailable.' },
      }));
    }
  };

  const readFileAsDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Could not read selected file.'));
      reader.readAsDataURL(file);
    });

  const handleQuestionVideoUpload = async (index: number, event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      showToast('Video clip must be under 6 MB so exams load reliably for students.', 'error');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      updateQuestion(index, { video_data_url: dataUrl });
      showToast(`Attached video "${file.name}".`, 'success');
    } catch (error) {
      showToast(messageOf(error) || 'Could not attach video.', 'error');
    }
  };

  const handleQuestionRefUpload = async (index: number, event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      showToast('Reference attachment must be under 2 MB.', 'error');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const nextItem: ReferenceFileItem = {
        name: file.name,
        mime: file.type || 'application/octet-stream',
        data_url: dataUrl,
      };
      const existing: ReferenceFileItem[] = Array.isArray(questions[index]?.reference_files)
        ? questions[index].reference_files
        : [];
      updateQuestion(index, { reference_files: [...existing, nextItem] });
      showToast(`Attached "${file.name}" to item.`, 'success');
    } catch (error) {
      showToast(messageOf(error) || 'Could not attach reference file.', 'error');
    }
  };

  const handlePaperRefUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      showToast('Paper reference file must be under 2 MB.', 'error');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const nextItem: ReferenceFileItem = {
        name: file.name,
        mime: file.type || 'application/octet-stream',
        data_url: dataUrl,
      };
      setForm((prev) => ({
        ...prev,
        reference_files: [...(Array.isArray(prev.reference_files) ? prev.reference_files : []), nextItem],
      }));
      showToast(`Added "${file.name}" to exam resources.`, 'success');
    } catch (error) {
      showToast(messageOf(error) || 'Could not attach file.', 'error');
    }
  };

  const generateQuestionSvgDiagram = async (index: number) => {
    const item = questions[index];
    const basis = String(item?.prompt || item?.source || form.topic || form.title || '').trim();
    if (basis.length < 4) {
      showToast('Write a brief question prompt or topic first so AI knows what diagram to draw.', 'error');
      return;
    }
    setDiagramBusyIdx(index);
    try {
      const subjectName = practiceOnly
        ? form.subject_label
        : subjects.find((s) => s.id === form.subject_id)?.name || '';
      const res = await generateStudyDiagram({
        prompt: basis.slice(0, 600),
        subject: subjectName,
        style: 'Labeled Scientific Sketch',
      });
      updateQuestion(index, { image_data_url: res.dataUrl });
      showToast('Generated SVG diagram and attached it to this item.', 'success');
    } catch (error) {
      showToast(messageOf(error) || 'Could not synthesize SVG diagram right now.', 'error');
    } finally {
      setDiagramBusyIdx(null);
    }
  };

  const arrayBufferToBase64 = (buf: ArrayBuffer) => {
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  };

  const applySebInspectResult = (fileNameLabel: string, parsed: any) => {
    setSebFileSummary(`${fileNameLabel}: ${parsed.summary}`);
    setForm((prev) => ({
      ...prev,
      lockdown_url:
        parsed.startUrl && safeLockdownUrl(parsed.startUrl) && !/\/api\/seb\/(config|launch)\//i.test(parsed.startUrl)
          ? safeLockdownUrl(parsed.startUrl)
          : prev.lockdown_url,
      seb_config_key_hash: parsed.configKeyHash || prev.seb_config_key_hash,
      // Keep multi-computer compatibility ON unless teacher explicitly toggles strict hash lock
      seb_require_hash: prev.seb_require_hash,
    }));
  };

  const inspectSebViaBackend = async (base64: string, password: string) => {
    const resp = await fetch('/api/seb/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileBase64: base64, password }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok && !data?.needsPassword) {
      throw new Error(data?.error || 'Could not inspect .seb file on server.');
    }
    return data;
  };

  const handleSebFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setSebInspectBusy(true);
    setSebFileSummary(`Inspecting ${file.name}…`);
    try {
      const buf = await file.arrayBuffer();
      const base64 = arrayBufferToBase64(buf);
      try {
        const res = await inspectSebViaBackend(base64, sebFilePassword);
        if (res.needsPassword) {
          setPendingSebFile({ name: file.name, base64 });
          setSebFileSummary(
            `${file.name} is encrypted with a SEB Settings password. Enter the password above and click Decrypt & Inspect.`,
          );
          showToast('Encrypted .seb detected — enter its Settings password to decrypt.', 'info');
          return;
        }
        if (res.ok) {
          setPendingSebFile(null);
          applySebInspectResult(file.name, res);
          showToast(`Loaded ${file.name} and extracted SEB configuration.`, 'success');
          return;
        }
        if (res.error) {
          setSebFileSummary(`${file.name}: ${res.error}`);
          showToast(res.error, 'error');
          return;
        }
      } catch {
        // Fallback to local XML parsing if offline
      }
      const text = new TextDecoder().decode(buf);
      const parsed = parseSebConfigXml(text);
      if (parsed.isEncrypted) {
        setPendingSebFile({ name: file.name, base64 });
      } else {
        setPendingSebFile(null);
      }
      applySebInspectResult(file.name, parsed);
      showToast(`Parsed ${file.name}.`, 'success');
    } catch (error) {
      const msg = messageOf(error) || 'Could not inspect .seb file.';
      setSebFileSummary(msg);
      showToast(msg, 'error');
    } finally {
      setSebInspectBusy(false);
    }
  };

  const decryptPendingSebFile = async () => {
    if (!pendingSebFile) return;
    setSebInspectBusy(true);
    try {
      const res = await inspectSebViaBackend(pendingSebFile.base64, sebFilePassword);
      if (res.needsPassword || !res.ok) {
        setSebFileSummary(res.error || 'Incorrect .seb Settings password — check and try again.');
        showToast(res.error || 'Incorrect .seb Settings password.', 'error');
        return;
      }
      applySebInspectResult(pendingSebFile.name, res);
      setPendingSebFile(null);
      showToast('Decrypted .seb file and extracted Config Key Hash.', 'success');
    } catch (error) {
      const msg = messageOf(error) || 'Could not decrypt .seb file.';
      setSebFileSummary(msg);
      showToast(msg, 'error');
    } finally {
      setSebInspectBusy(false);
    }
  };

  const downloadHardenedSebConfig = async () => {
    if (!practiceOnly && accessCode && !workspace.isDemo) {
      const basePath = workspace.createSebLaunchUrl
        ? await workspace.createSebLaunchUrl(accessCode)
        : `/api/seb/config/${encodeURIComponent(accessCode)}`;
      const sep = basePath.includes('?') ? '&' : '?';
      const savedPublicOrigin = getSavedSebPublicOrigin();
      const publicParam = savedPublicOrigin ? `&publicOrigin=${encodeURIComponent(savedPublicOrigin)}` : '';
      const launchPath = `${basePath}${sep}origin=${encodeURIComponent(window.location.origin)}${publicParam}`;
      const a = document.createElement('a');
      a.href = launchPath;
      a.download = `Papertrail_${(accessCode || form.title || 'Assessment').replace(/[^A-Za-z0-9_-]+/g, '_')}.seb`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    const baseStart = safeLockdownUrl(form.lockdown_url || '') || window.location.origin;
    const startUrl = accessCode
      ? `${window.location.origin}/?code=${encodeURIComponent(accessCode)}&seb=1`
      : baseStart;
    const xml = generateSebConfigXml({
      title: form.title || 'Papertrail Assessment',
      startUrl,
      allowVirtualMachine: false,
      blockScreenSharing: true,
      rejoinLock: true,
    });
    const blob = new Blob([xml], { type: 'application/seb+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(accessCode || form.title || 'Papertrail').replace(/[^A-Za-z0-9_-]+/g, '_')}.seb`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const importPaper = () => {
    if (!importText.trim()) return;
    const parsed = parsePaper(importText, selectedCriteria).map((item) => ({ ...item, image_data_url: '' }));
    setQuestions(parsed);
    setOpenQuestion(0);
    if (parsed.length === 1 && parsed[0].prompt === importText.trim()) {
      showToast(
        'No numbered question lines found. The pasted paper was kept as one item so you can split it if needed.',
        'info',
      );
    } else {
      showToast(`${parsed.length} question items found. Review numbering and marks before saving.`, 'success');
    }
  };

  const readPaperFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setNotice('');
    try {
      setImportText(await extractStudyFileText(file));
      setFileName(file.name);
      showToast(`Text extracted from ${file.name}. Use Quick parse, AI Smart Scribe, or Draft from notes.`, 'success');
    } catch (error) {
      showToast(messageOf(error) || 'This file could not be read.', 'error');
    } finally {
      setBusy(false);
      event.target.value = '';
    }
  };

  const analyzeRichFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      showToast('Please select a file smaller than 15 MB for multi-modal analysis.', 'error');
      return;
    }
    setFileAnalyzerBusy(true);
    setNotice('');
    try {
      const subjectName = practiceOnly
        ? form.subject_label
        : subjects.find((item) => item.id === form.subject_id)?.name || '';
      const dataBase64 = arrayBufferToBase64(await file.arrayBuffer());
      const res = await analyzeWorkspaceFile({
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
        dataBase64,
        mode: lockQuestions ? 'analyze' : 'draft_paper',
        subject: subjectName || 'General',
        programme: form.ib_programme || board,
        difficulty,
        includeDiagrams: autoDiagramImport,
      });
      setFileName(file.name);

      if (res.mode === 'analyze') {
        const compiledNotes = [
          res.summary ? `Summary:\n${res.summary}` : '',
          Array.isArray(res.key_concepts) && res.key_concepts.length
            ? `Key Concepts:\n- ${res.key_concepts.join('\n- ')}`
            : '',
          res.markdown_highlights ? `\n${res.markdown_highlights}` : '',
          res.extracted_preview ? `\nExcerpt:\n${res.extracted_preview}` : '',
        ]
          .filter(Boolean)
          .join('\n\n');
        if (compiledNotes) setImportText(compiledNotes);
        showToast(`Analyzed ${file.name}. Highlights & datasets are ready in the notes box.`, 'success');
        return;
      }

      const draftedQuestions = Array.isArray(res.paper?.questions) ? res.paper.questions : [];
      if (draftedQuestions.length > 0 && !lockQuestions) {
        let diagramCount = 0;
        const mapped = draftedQuestions.map((q: any, i: number) => {
          if (q.image_data_url) diagramCount += 1;
          return {
            client_id: crypto.randomUUID ? crypto.randomUUID() : `imp-${Date.now()}-${i}`,
            parent_id: null,
            subpart_style: 'alpha',
            label: String(q.label || i + 1),
            prompt: String(q.prompt || ''),
            source: String(q.source || ''),
            image_data_url: String(q.image_data_url || ''),
            media_caption: String(q.media_caption || ''),
            youtube_url: '',
            youtube_start: 0,
            youtube_end: 0,
            graph_config: String(q.graph_config || ''),
            split_stimulus: Boolean(q.image_data_url || (q.source && String(q.source).length > 120)),
            proof_mode: false,
            bloom_level: 'Apply',
            video_data_url: '',
            geogebra_config: '',
            reference_files: [],
            question_type: [
              'section',
              'content',
              'short',
              'long',
              'fill_blank',
              'multiple_choice',
              'multiple_select',
              'true_false',
              'numeric',
              'geogebra_graph',
              'calculation_sci',
            ].includes(q.question_type)
              ? q.question_type
              : 'short',
            options: Array.isArray(q.options) ? q.options.map(String) : [],
            marks: q.question_type === 'section' || q.question_type === 'content' ? 0 : Math.max(0.5, Number(q.marks) || 2),
            criteria: [],
            answer_key: String(q.answer_key || ''),
            explanation: String(q.explanation || ''),
          };
        });
        setQuestions(computeHierarchicalQuestionLabels(mapped, { preserveCustomNonNumeric: true }));
        if (!form.title.trim() && res.paper?.title) {
          setForm((prev) => ({
            ...prev,
            title: String(res.paper.title || ''),
            topic: prev.topic || String(res.paper.topic || ''),
            instructions: prev.instructions || String(res.paper.instructions || ''),
          }));
        }
        setOpenQuestion(0);
        showToast(
          `Analyzed ${file.name} and drafted ${mapped.length} structured items${diagramCount ? ` + ${diagramCount} AI diagram(s)` : ''}.`,
          'success',
        );
      } else {
        showToast(`Analyzed ${file.name}. Ready to edit or refine in Studio.`, 'info');
      }
    } catch (error) {
      showToast(messageOf(error) || 'Could not analyze that file right now.', 'error');
    } finally {
      setFileAnalyzerBusy(false);
    }
  };

  const applyDynamicStructureToCanvas = () => {
    if (lockQuestions) return;
    const blueprintItems = materializeDynamicStructureQuestions(dynSections).map((item) => ({
      ...item,
      source: item.question_type === 'section' ? item.source : '',
      image_data_url: '',
      media_caption: '',
      youtube_url: '',
      youtube_start: 0,
      youtube_end: 0,
      graph_config: '',
      split_stimulus: false,
      proof_mode: false,
      bloom_level: 'Apply',
      video_data_url: '',
      geogebra_config: '',
      reference_files: [] as ReferenceFileItem[],
      options: item.options || [],
      criteria: item.criteria || [],
      answer_key: item.answer_key || '',
      explanation: item.explanation || '',
    }));
    setQuestions(computeHierarchicalQuestionLabels(blueprintItems, { preserveCustomNonNumeric: true }));
    const firstGradableIdx = blueprintItems.findIndex((q) => q.question_type !== 'section');
    setOpenQuestion(firstGradableIdx >= 0 ? firstGradableIdx : 0);
    setBlankRescueVisible(false);
    setBlankRescueDismissed(true);
    showToast(
      `Populated ${dynTotals.sectionCount} sections, ${dynTotals.totalQuestions} questions (${dynTotals.totalMarks} marks) onto the canvas.`,
      'success',
    );
  };

  const inferStructureFromNotes = () => {
    if (lockQuestions) return;
    const spec = parseWrittenInstructions(`${importText}\n${form.instructions || ''}`.trim());
    const targetMarks = Math.max(10, Number(spec.detectedMarks) || dynTotals.totalMarks || 40);
    const subjectName =
      subjects.find((item) => item.id === form.subject_id)?.name || form.subject_label || 'General Studies';
    const blueprint = buildAssessmentBlueprint({
      subjectName,
      programme: form.ib_programme || 'MYP 4-5',
      globalContext: form.global_context || undefined,
      unitFocus: form.topic || undefined,
      targetTotalMarks: targetMarks,
      durationMinutes: spec.detectedDurationMin || undefined,
      style: 'mock_exam',
      criteria: criteriaTargets.map((c) => ({
        name: c.name,
        max_level: c.maxMarks,
        descriptor: c.focus,
      })),
      sectionRequests: spec.detectedSections,
      requestedQuestionCount: spec.detectedQuestionCount,
      marksPerQuestion: spec.detectedMarksPerQuestion,
      minMarksPerQuestion: spec.minMarksPerQuestion,
      maxMarksPerQuestion: spec.maxMarksPerQuestion,
    });
    const inferred = blueprintToDynamicSections(blueprint);
    setDynSections(inferred);
    setIncludeSectionsInAi(true);
    const inferredQuestions = inferred.reduce((sum, section) => sum + section.questions.length, 0);
    const issue = blueprint.validationIssues?.[0];
    showToast(
      `Inferred ${inferred.length} section(s), ${inferredQuestions} question(s), ${blueprint.actualTotalMarks} marks from your notes.${
        issue ? ` Check: ${issue}` : ' Review the draft, then Apply Structure to Canvas.'
      }`,
      issue ? 'info' : 'success',
    );
  };

  /**
   * Fills missing question figures with board-aware, original visuals. Runs
   * after the paper is on screen, never blocks it, and skips questions that
   * already carry AI media.
   */
  const attachPaperFigures = async (paperQuestions: any[], subjectName: string) => {
    const candidates = paperQuestions
      .map((question, index) => ({
        index,
        label: String(question?.label ?? index + 1),
        prompt: String(question?.prompt ?? ''),
        source: String(question?.stimulus_text ?? question?.source ?? ''),
        marks: Number(question?.marks) || 0,
        questionType: String(question?.question_type ?? ''),
        hasImage: Boolean(question?.image_data_url),
      }))
      .filter(
        (question) =>
          question.prompt.length >= 24 &&
          question.questionType !== 'section' &&
          question.questionType !== 'content',
      );
    if (!candidates.length) return;
    try {
      const response = await fetch('/api/ai/paper-figures', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          questions: candidates,
          context: {
            board,
            programme: form.ib_programme || 'MYP 4–5',
            subject: subjectName,
            grade: form.grade || '',
            topic: form.topic || '',
            paperSeed: `${form.title || 'paper'}:${form.topic || ''}:${candidates.length}`,
          },
          maxFigures: 6,
        }),
      });
      if (!response.ok) return;
      const payload = await response.json();
      const figures: any[] = Array.isArray(payload?.figures) ? payload.figures : [];
      if (!figures.length) return;
      const byIndex = new Map<number, any>(figures.map((figure) => [Number(figure.questionIndex), figure]));
      setQuestions((current) =>
        current.map((question, index) => {
          const figure = byIndex.get(index);
          if (!figure || question.image_data_url) return question;
          return {
            ...question,
            image_data_url: String(figure.imageDataUrl || ''),
            media_caption: String(figure.caption || ''),
            figure_kind: String(figure.kind || ''),
            split_stimulus: true,
          };
        }),
      );
      showToast(`${figures.length} board-aware original figure(s) attached.`, 'success');
    } catch {
      /* figures are an enhancement; a failure must never block the paper */
    }
  };

  const generatePaper = async () => {
    const sourceText = importText.trim();
    const chosenSubject = subjects.find((item) => item.id === form.subject_id);
    const chosenSubSubject = subjects.find((item) => item.id === form.sub_subject_id);
    const chosenTopicNode = subjects.find((item) => item.id === form.topic_id);
    const hasContext = Boolean(
      form.global_context ||
        form.topic ||
        form.title ||
        statementOfInquiry.trim() ||
        form.subject_id ||
        form.sub_subject_id ||
        form.topic_id ||
        filteredResources.length > 0 ||
        Boolean(aiStimulusImage) ||
        Boolean(aiStimulusVideo),
    );
    if (sourceText.length < 15 && !hasContext) {
      showToast('Select a subject/topic or enter syllabus notes first so AI can build from scratch.', 'error');
      return;
    }
    setAiBusy(true);
    setNotice('');
    setAiWebSources([]);
    try {
      const subjectName = practiceOnly ? form.subject_label : chosenSubject?.name || '';
      const activeResources = selectedResourceIds.length
        ? libraryResources.filter((r) => selectedResourceIds.includes(r.id))
        : filteredResources.slice(0, 6);
      const synthesizedNotes =
        sourceText.length >= 25
          ? sourceText.slice(0, 18000)
          : [
              `Title: ${form.title || `${board} Assessment`}`,
              `Curriculum Board: ${board}`,
              `Programme / Level: ${form.ib_programme || 'MYP 4–5'}`,
              `Authoring Mode: ${authorMode}`,
              `Stakes: ${form.exam_stakes || 'FA'}`,
              `Difficulty Target: ${difficulty}`,
              subjectName ? `Subject: ${subjectName}` : '',
              chosenSubSubject ? `Sub-subject: ${chosenSubSubject.name}` : '',
              chosenTopicNode ? `Curriculum Topic: ${chosenTopicNode.name}` : '',
              form.global_context ? `Global Context: ${form.global_context}` : '',
              form.topic ? `Topic / Unit: ${form.topic}` : '',
              statementOfInquiry.trim() ? `Statement of Inquiry / Focus: ${statementOfInquiry.trim()}` : '',
              form.school_profile ? `School Profile: ${form.school_profile}` : '',
              sourceText ? `Teacher Notes: ${sourceText}` : '',
            ]
              .filter(Boolean)
              .join('\n');
      const nuanceDirective = buildNuancedExamDirective({
        mode: sourceText.length >= 250 ? 'syllabus_synthesis' : 'preset',
        globalContext: form.global_context || '',
        syllabusNotes: sourceText.length >= 25 ? sourceText.slice(0, 15000) : '',
      });
      const markBrief = [
        markAwareGenerationBrief(
          Math.max(1, Math.round(dynTotals.totalMarks / Math.max(1, dynTotals.totalQuestions))),
        ),
        MARKS_JUSTIFIED_RUBRIC_DIRECTIVE,
        'Per-question marks are authoritative: respect every slot mark in sections_spec exactly, and never emit a rubric that does not total its question marks.',
      ].join('\n');
      const boardBrief = boardOriginalityBrief(board, form.ib_programme || 'MYP 4–5', subjectName);
      const training = form.blueprint?.question_bank_training as QuestionBankTrainingSettings | undefined;
      const trainingBrief = training?.enabled
        ? (() => {
            const anchors = questions
              .filter(
                (question) =>
                  question.question_type !== 'section' &&
                  question.question_type !== 'content' &&
                  String(question.prompt || '').trim() &&
                  Number(question.marks) > 0,
              )
              .slice(0, 4);
            if (!anchors.length) return '';
            return [
              'TEACHER-APPROVED STYLE ANCHORS: imitate their rigor, command-term choice and rubric granularity; never copy their content.',
              ...anchors.map(
                (question) =>
                  `- ${question.marks} marks · ${detectCommandTerm(String(question.prompt), Number(question.marks))}: ${String(question.prompt).slice(0, 200)}${
                    question.answer_key ? `\n  Rubric: ${String(question.answer_key).slice(0, 240)}` : ''
                  }`,
              ),
            ].join('\n');
          })()
        : '';
      const data = await invokeLearningAI(workspace.rawSb, {
        task: 'paper',
        board,
        author_mode: authorMode,
        preferred_provider: sessionModel.kind === 'specific' ? sessionModel.provider : 'auto',
        preferred_model: sessionModel.kind === 'specific' ? sessionModel.modelId : undefined,
        model_preset: sessionModel.kind === 'preset' ? sessionModel.preset : undefined,
        use_online_data: useOnlineData,
        include_generated_media: includeGeneratedMedia,
        generate_diagrams: includeGeneratedMedia,
        generate_youtube: includeGeneratedMedia,
        paper_media: {
          image_data_url: aiStimulusImage || undefined,
          image_caption: aiStimulusCaption || undefined,
          video_url: /^https?:\/\//i.test(aiStimulusVideo) ? aiStimulusVideo : undefined,
          video_caption: aiStimulusCaption || undefined,
          has_video: Boolean(aiStimulusVideo),
          caption: aiStimulusCaption || undefined,
        },
        material: `${nuanceDirective}\n\n${boardBrief}\n\n${markBrief}\n\n${trainingBrief}\n\n${synthesizedNotes}`,
        subject: subjectName,
        subject_id: form.subject_id || undefined,
        sub_subject_id: form.sub_subject_id || undefined,
        topic_id: form.topic_id || undefined,
        sub_subject_name: chosenSubSubject?.name || undefined,
        topic_name: chosenTopicNode?.name || form.topic || undefined,
        selected_resource_ids: selectedResourceIds,
        resource_excerpts: activeResources.slice(0, 6).map((r) => ({
          title: r.title || r.filename,
          extracted_text: String(r.extracted_text || '').slice(0, 3500),
        })),
        grade: form.grade || '',
        topic: form.topic || chosenTopicNode?.name || '',
        global_context: form.global_context || '',
        exam_stakes: form.exam_stakes || 'FA',
        ib_programme: form.ib_programme || 'MYP 4–5',
        school_profile: form.school_profile || '',
        statement_of_inquiry: statementOfInquiry.trim(),
        include_sections: includeSectionsInAi,
        sections_spec: includeSectionsInAi
          ? dynSections.map((sec) => ({
              title: sec.title,
              description: sec.instructions,
              questions: sec.questions.map((q) => ({
                label: q.label,
                question_type: q.question_type,
                marks: q.marks,
                focus: q.promptHint,
              })),
            }))
          : [],
        use_criteria: useCriteriaInAi && criteriaTargets.length > 0,
        criteria_targets:
          useCriteriaInAi && criteriaTargets.length > 0
            ? criteriaTargets.map((c) => ({
                name: c.name,
                max_marks: c.maxMarks,
                focus: c.focus,
              }))
            : [],
        criteria:
          useCriteriaInAi && criteriaTargets.length > 0
            ? criteriaTargets.map((c) => ({ name: c.name, max_level: c.maxMarks }))
            : [],
        count: includeSectionsInAi ? dynTotals.totalQuestions : undefined,
        difficulty,
      });
      const paper = data.paper || {};
      const generated = (paper.questions || []).filter((question: any) => question.prompt || question.label);
      if (!generated.length) {
        throw new Error('Gemini returned no usable questions. Try adding a clearer topic or notes.');
      }
      setAiWebSources(Array.isArray(data.web_sources) ? data.web_sources.slice(0, 6) : []);
      setForm((current) => ({
        ...current,
        title: paper.title || current.title,
        topic: paper.topic || current.topic,
        instructions: paper.instructions || current.instructions,
        duration_minutes: Number(current.duration_minutes || Math.max(20, generated.length * 5)),
      }));
      const teacherYoutube = /^https?:\/\//i.test(aiStimulusVideo)
        ? parseYouTubeEmbed(aiStimulusVideo, 0, 0)
        : null;
      const teacherStimulusIndex =
        aiStimulusImage || aiStimulusVideo
          ? generated.findIndex((question: any) => question.question_type === 'content') >= 0
            ? generated.findIndex((question: any) => question.question_type === 'content')
            : generated.findIndex((question: any) => question.question_type !== 'section')
          : -1;
      setQuestions(
        computeHierarchicalQuestionLabels(
          generated.map((question: any, index: number) => {
            const qMarks =
              question.question_type === 'section' || question.question_type === 'content'
                ? 0
                : Math.max(0.5, Number(question.marks) || 2);
            const matchedCrit =
              useCriteriaInAi && question.criterion_name
                ? selectedCriteria.find((sc) =>
                    String(sc.name || '').toLowerCase().includes(String(question.criterion_name || '').toLowerCase()) ||
                    String(question.criterion_name || '').toLowerCase().includes(String(sc.name || '').toLowerCase()),
                  )
                : undefined;
            const scaffoldTip = String(question.coach_tip || '').trim();
            const fullExplanation = scaffoldTip
              ? `${String(question.explanation || '').trim()}${question.explanation ? '\n\n' : ''}Breakthrough Coach Tip: ${scaffoldTip}`
              : String(question.explanation || '');
            const attachTeacherStimulus = index === teacherStimulusIndex;
            const aiImage = String(question.image_data_url || '');
            const aiYoutube = String(question.youtube_url || '');
            const attachedImage = aiImage || (attachTeacherStimulus ? aiStimulusImage : '');
            const attachedYoutube =
              aiYoutube || (attachTeacherStimulus && teacherYoutube ? aiStimulusVideo : '');
            const attachedVideo =
              attachTeacherStimulus && !teacherYoutube ? aiStimulusVideo : '';
            return {
              label: String(question.label || index + 1),
              prompt: String(question.prompt),
              source: String(question.stimulus_text || question.source || ''),
              image_data_url: attachedImage,
              media_caption: String(question.media_caption || (attachTeacherStimulus ? aiStimulusCaption : '')),
              video_data_url: attachedVideo,
              youtube_url: attachedYoutube,
              youtube_start: Number(question.youtube_start || question.youtube_start_seconds || 0) || 0,
              youtube_end: Number(question.youtube_end || question.youtube_end_seconds || 0) || 0,
              geogebra_config: '',
              reference_files: [],
              split_stimulus: Boolean(
                question.split_stimulus ||
                  (attachTeacherStimulus && aiStimulusPinned) ||
                  attachedImage ||
                  attachedYoutube ||
                  attachedVideo,
              ),
              question_type: [
                'section',
                'content',
                'long',
                'short',
                'fill_blank',
                'multiple_choice',
                'multiple_select',
                'true_false',
                'numeric',
                'geogebra_graph',
                'calculation_sci',
                'multimedia_response',
              ].includes(question.question_type)
                ? question.question_type
                : 'short',
              options: Array.isArray(question.options) ? question.options.map(String) : [],
              marks: qMarks,
              criteria: matchedCrit ? [{ criterion_id: matchedCrit.id, max_marks: qMarks }] : [],
              answer_key: String(question.answer_key || ''),
              explanation: fullExplanation,
            };
          }),
          { preserveCustomNonNumeric: true },
        ),
      );
      setOpenQuestion(0);
      if (includeGeneratedMedia) void attachPaperFigures(generated, subjectName);
      showToast(
        difficulty === 'crusher'
          ? `Generated a Beyond-School Crusher ${board} paper with step markschemes and breakthrough tips.`
          : difficulty === 'toughest'
            ? `Generated a high-rigor ${board} (${form.ib_programme || 'Standard'}) paper${useOnlineData ? ' grounded in online data' : ''}. Review marks & publish when ready.`
            : `${board} exam draft generated with sections, TBAs, and 1.1/1.2 numbering. Review and publish when ready.`,
        'success',
      );
    } catch (error) {
      showToast(messageOf(error) || 'Gemini paper drafting is unavailable right now.', 'error');
    } finally {
      setAiBusy(false);
    }
  };

  const scribePaper = async () => {
    const raw = importText.trim();
    if (raw.length < 15) {
      showToast('Paste, upload, or dictate raw exam text or notes first.', 'error');
      return;
    }
    setAiBusy(true);
    setNotice('');
    try {
      const subjectName = practiceOnly
        ? form.subject_label
        : subjects.find((item) => item.id === form.subject_id)?.name || '';
      const data = await scribeExamText({
        text: raw.slice(0, 22000),
        subject: subjectName,
        grade: form.grade || '',
        criteria: selectedCriteria.map((item) => ({ name: item.name, max_level: item.max_level })),
      });
      const paper = data.paper || {};
      const scribed = (paper.questions || []).filter((q: any) => q.prompt).slice(0, 30);
      if (!scribed.length) {
        throw new Error('AI Smart Scribe could not detect items in that text.');
      }
      setForm((current) => ({
        ...current,
        title: current.title || paper.title || '',
        topic: current.topic || paper.topic || '',
        instructions: current.instructions || paper.instructions || '',
        duration_minutes: Number(current.duration_minutes || Math.max(15, scribed.length * 4)),
      }));
      setQuestions(
        computeHierarchicalQuestionLabels(
          scribed.map((question: any, index: number) => ({
            label: String(question.label || index + 1),
            prompt: String(question.prompt),
            source: String(question.source || ''),
            image_data_url: '',
            video_data_url: '',
            geogebra_config: '',
            reference_files: [],
            question_type: [
              'section',
              'content',
              'long',
              'short',
              'fill_blank',
              'multiple_choice',
              'multiple_select',
              'true_false',
              'numeric',
              'geogebra_graph',
              'calculation_sci',
              'multimedia_response',
            ].includes(question.question_type)
              ? question.question_type
              : 'short',
            options: Array.isArray(question.options) ? question.options.map(String) : [],
            marks:
              question.question_type === 'section' || question.question_type === 'content'
                ? 0
                : Math.max(0.5, Number(question.marks) || 2),
            criteria: [],
            answer_key: String(question.answer_key || ''),
            explanation: String(question.explanation || ''),
          })),
          { preserveCustomNonNumeric: true },
        ),
      );
      setOpenQuestion(0);
      showToast(`AI Smart Scribe structured ${scribed.length} items from your text.`, 'success');
    } catch (error) {
      showToast(messageOf(error) || 'AI Smart Scribe is unavailable right now.', 'error');
    } finally {
      setAiBusy(false);
    }
  };

  const generateAnswerGuides = async () => {
    const gradables = questions.filter((q) => isGradableQuestion(q));
    if (!gradables.length || gradables.some((item) => !item.prompt.trim())) {
      showToast('Add question text to every gradable question before drafting answer guides.', 'error');
      return;
    }
    setAiBusy(true);
    setNotice('');
    try {
      const subjectName = practiceOnly
        ? form.subject_label
        : subjects.find((item) => item.id === form.subject_id)?.name || '';
      const data = await invokeLearningAI(workspace.rawSb, {
        task: 'answer_guides',
        subject: subjectName,
        grade: form.grade || '',
        topic: form.topic || '',
        preferred_provider: sessionModel.kind === 'specific' ? sessionModel.provider : 'auto',
        preferred_model: sessionModel.kind === 'specific' ? sessionModel.modelId : undefined,
        model_preset: sessionModel.kind === 'preset' ? sessionModel.preset : undefined,
        questions: gradables,
      });
      const guides = Array.isArray(data.guides) ? data.guides : [];
      if (!guides.length) throw new Error('Gemini returned no answer guides.');
      let gIdx = -1;
      setQuestions((current) =>
        current.map((question) => {
          if (!isGradableQuestion(question)) return question;
          gIdx += 1;
          const match = guides.find((item: any) => Number(item.index) === gIdx);
          if (!match) return question;
          return {
            ...question,
            answer_key: question.answer_key?.trim() ? question.answer_key : String(match.answer_key || ''),
            explanation: question.explanation?.trim() ? question.explanation : String(match.explanation || ''),
          };
        }),
      );
      showToast('Gemini drafted answer guides. Review them, then save paper.', 'success');
    } catch (error) {
      showToast(messageOf(error) || 'Could not draft answer guides right now.', 'error');
    } finally {
      setAiBusy(false);
    }
  };

  const saveWithOptions = async (overrideForm?: Record<string, any>, keepOpen = true, publishedAction = false) => {
    const effectiveForm = overrideForm ? { ...form, ...overrideForm } : form;
    if (!String(effectiveForm.title || '').trim()) {
      showToast('Give this assessment a title first.', 'error');
      return;
    }
    if (!questions.length) {
      showToast('Add at least one question or content item.', 'error');
      return;
    }
    for (let i = 0; i < questions.length; i += 1) {
      const item = questions[i];
      if (item.question_type === 'section') {
        if (!String(item.prompt || '').trim() && !String(item.label || '').trim()) {
          showToast(`Section item #${i + 1} needs a heading or label.`, 'error');
          return;
        }
      } else if (item.question_type === 'content') {
        if (!String(item.prompt || '').trim() && !String(item.source || '').trim() && !item.image_data_url) {
          showToast(`Content block #${i + 1} needs text or an image.`, 'error');
          return;
        }
      } else if (!String(item.prompt || '').trim()) {
        showToast(`Question #${i + 1} needs question text.`, 'error');
        return;
      }
    }
    if (!practiceOnly && effectiveForm.delivery_mode === 'external' && !safeLockdownUrl(effectiveForm.lockdown_url || '')) {
      showToast('Add a valid HTTPS, SEB, or SEB Secure link for the external lockdown app.', 'error');
      setActiveCell('settings');
      return;
    }
    setBusy(true);
    setNotice('');
    setLastSaveError(null);
    try {
      const nextTagMap = buildQuestionTagMap(questions);
      const mergedBlueprint = {
        ...(effectiveForm.blueprint && typeof effectiveForm.blueprint === 'object' ? effectiveForm.blueprint : {}),
        difficulty: effectiveForm.difficulty || effectiveForm.blueprint?.difficulty || 'Standard',
        ...(Object.keys(nextTagMap).length > 0 ? { question_meta_tags: nextTagMap } : {}),
      };
      const formWithMeta = {
        ...effectiveForm,
        blueprint: mergedBlueprint,
        ...(!editId && effectiveForm.delivery_mode === 'seb' && effectiveSebCode
          ? { seb_draft_code: effectiveSebCode }
          : {}),
      };
      const saved = await workspace.saveAssessment({
        id: editId,
        practiceOnly,
        lockQuestions,
        form: formWithMeta,
        questions,
      });
      if (overrideForm) {
        setForm(effectiveForm);
      }
      if (saved.paper?.id && !editId) {
        skipNextLoadRef.current = true;
        setPendingId(saved.paper.id);
      }
      const nextCode = saved.paper?.code || accessCode;
      if (saved.paper?.code) {
        setAccessCode(saved.paper.code);
      }
      const presetTpl = RUBRIC_TEMPLATES.find((t) => t.id === effectiveForm.tea_rubric_preset_id);
      saveAssessmentGuardrailMeta([saved.paper?.id || editId, nextCode], {
        aiSupportLevel: (effectiveForm.ai_support_level as TaskAiLevel) || 'hints_only',
        rubricTemplateId: effectiveForm.tea_rubric_preset_id || undefined,
        rubricTitle: presetTpl?.title,
        rubricStandardCode: presetTpl?.standardCode,
        updatedAt: new Date().toISOString(),
      });
      setLastSaveError(null);
      await onSaved({
        message: publishedAction ? 'Paper published for students.' : 'Assessment saved.',
        schemaWarning: saved.schemaWarning,
        paper: saved.paper,
        questions,
        keepOpen,
      } as any);
      if (publishedAction && nextCode) {
        setPublishBannerOpen(true);
        setNotice('');
        const directUrl = `${window.location.origin}/?code=${encodeURIComponent(nextCode)}`;
        navigator.clipboard?.writeText(directUrl).catch(() => {});
      } else if (keepOpen) {
        showToast(
          nextCode ? `Paper saved. Share code: ${nextCode}` : 'Paper saved.',
          'success',
        );
      }
    } catch (error) {
      const classified = classifyWorkspaceError(error);
      setLastSaveError({
        ...classified,
        retryAction: publishedAction ? 'publish' : 'save',
      });
      showToast(classified.userMessage, 'error');
    } finally {
      setBusy(false);
    }
  };

  const save = async (event?: React.FormEvent | React.MouseEvent, keepOpen = true) => {
    event?.preventDefault();
    await saveWithOptions(undefined, keepOpen, false);
  };

  const publishAndGetCode = async () => {
    await saveWithOptions({ status: 'open' }, true, true);
  };

  const moveQuestion = (index: number, delta: number) => {
    const next = [...questions];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setQuestions(next);
    setOpenQuestion((open) => (open === index ? target : open === target ? index : open));
  };

  const relabelHierarchical = () => {
    setQuestions((list) => computeHierarchicalQuestionLabels(list, { preserveCustomNonNumeric: true }));
    showToast('Updated section & question labels using SectionNumber.QuestionNumber (e.g. 1.1, 1.2, 2.1).', 'success');
  };

  useEffect(() => {
    if (!initialDraft || assessment?.id) return;
    const extraDraft = initialDraft as any;
    setForm((prev) => ({
      ...prev,
      title: initialDraft.title || prev.title,
      subject_id: initialDraft.subject_id || '',
      subject_label: initialDraft.subject_label || '',
      topic: initialDraft.topic || '',
      grade: initialDraft.grade || '',
      instructions: initialDraft.instructions || '',
      duration_minutes: Number(extraDraft.duration_minutes) > 0 ? Number(extraDraft.duration_minutes) : prev.duration_minutes,
      difficulty: extraDraft.difficulty || prev.difficulty || 'Standard',
      blueprint: extraDraft.blueprint ? { ...(prev.blueprint || {}), ...extraDraft.blueprint } : prev.blueprint,
    }));
    if (Array.isArray(initialDraft.questions) && initialDraft.questions.length > 0) {
      setQuestions(
        computeHierarchicalQuestionLabels(initialDraft.questions, { preserveCustomNonNumeric: true }),
      );
      setOpenQuestion(0);
      setSectionFilterId('all');
    }
  }, [initialDraft, assessment?.id]);

  const rigorReport = useMemo(() => computePaperRigorReport(questions), [questions]);

  const allRubricTemplates = useMemo(
    () =>
      mergeRubricTemplatesWithCustom(
        RUBRIC_TEMPLATES,
        loadCustomRubricTemplates(),
        loadRubricTagOverrides(),
      ),
    [rubricLibraryOpen],
  );

  const selectedQuickRubric = useMemo(
    () => allRubricTemplates.find((t) => t.id === form.tea_rubric_preset_id) || allRubricTemplates[0],
    [allRubricTemplates, form.tea_rubric_preset_id],
  );

  const rubricFrameworks = useMemo(() => getRubricFrameworks(), []);
  const customQuickRubrics = useMemo(() => allRubricTemplates.filter((t) => t.isCustom), [allRubricTemplates]);

  const flashQuickInserted = (targetKey: string) => {
    setJustQuickInsertedTarget(targetKey);
    if (quickInsertTimerRef.current) clearTimeout(quickInsertTimerRef.current);
    quickInsertTimerRef.current = setTimeout(() => {
      setJustQuickInsertedTarget((cur) => (cur === targetKey ? null : cur));
    }, 2400);
  };

  const quickInsertRubricIntoCriteriaPanel = (tpl: RubricTemplate) => {
    const recAi = getRecommendedAiLevelForTemplate(tpl);
    setCriteriaTargets(templateToCriteriaTargets(tpl));
    setUseCriteriaInAi(true);
    setForm((prev) => ({
      ...prev,
      tea_rubric_preset_id: tpl.id,
      ai_support_level: aiLevelManuallyPinned ? prev.ai_support_level : recAi,
    }));
    flashQuickInserted('studio-criteria');
    showToast(
      `Quick-inserted "${tpl.title}" (${tpl.totalPoints} pts across ${tpl.traits.length} ${tpl.traits.length === 1 ? 'trait' : 'traits'}) into Criteria Panel.`,
      'success',
    );
  };

  const quickInsertRubricIntoQuestionCriteria = (qIndex: number, tpl: RubricTemplate) => {
    const targetQ = questions[qIndex];
    if (!targetQ || lockQuestions) return;
    const recAi = getRecommendedAiLevelForTemplate(tpl);
    const formatted = formatRubricForAnswerKey(tpl);
    const existing = String(targetQ.answer_key || '').trim();
    const patch: Record<string, any> = {
      answer_key: existing ? `${existing}\n\n${formatted}` : formatted,
    };
    if (quickInsertSyncMarks && targetQ.question_type !== 'content' && targetQ.question_type !== 'section') {
      patch.marks = tpl.totalPoints;
    }
    updateQuestion(qIndex, patch);
    setCriteriaTargets(templateToCriteriaTargets(tpl));
    setUseCriteriaInAi(true);
    setForm((prev) => ({
      ...prev,
      tea_rubric_preset_id: tpl.id,
      ai_support_level: aiLevelManuallyPinned ? prev.ai_support_level : recAi,
    }));
    flashQuickInserted(`q-${qIndex}`);
    showToast(
      `Quick-inserted "${tpl.title}" into Q${targetQ.label || qIndex + 1} criteria & answer key${quickInsertSyncMarks ? ` (${tpl.totalPoints} marks)` : ''}.`,
      'success',
    );
  };

  const analyzeDiagramAt = async (index: number, dataUrlOverride?: string) => {
    const q = questions[index];
    const targetDataUrl = dataUrlOverride || q?.image_data_url || '';
    if (!targetDataUrl) {
      showToast('Attach or generate a diagram image first.', 'error');
      return;
    }
    setDiagramAnalyzeBusyIdx(index);
    try {
      const subjectName =
        subjects.find((s) => s.id === form.subject_id)?.name || form.subject_label || 'General';
      const res = await analyzeQuestionDiagram({
        dataUrl: targetDataUrl,
        questionPrompt: q?.prompt || '',
        subject: subjectName,
        preferences: {
          labelFormat: diagramPrefs.labelFormat,
          detailLevel: diagramPrefs.detailLevel,
          extractOcrText: diagramPrefs.extractOcrText,
          extractLabels: diagramPrefs.extractLabels,
          extractSchematic: diagramPrefs.extractSchematic,
          includeStudyTips: diagramPrefs.includeStudyTips,
        },
      });
      const text = String(res?.formatted_analysis || '').trim();
      if (!text && !res?.analysis) throw new Error('No analysis text returned.');
      if (res?.analysis) {
        setDiagramAnalysisResults((prev) => ({ ...prev, [index]: res.analysis }));
        setDiagramAnalysisPrefSig((prev) => ({
          ...prev,
          [index]: `${diagramPrefs.labelFormat}|${diagramPrefs.detailLevel}|${diagramPrefs.extractOcrText}|${diagramPrefs.extractLabels}|${diagramPrefs.extractSchematic}|${diagramPrefs.includeStudyTips}`,
        }));
      }
      if (text && diagramPrefs.autoUpdateCaption) {
        updateQuestion(index, { media_caption: text });
      }
      showToast(
        `Extracted structured diagram blocks (${diagramPrefs.labelFormat === 'latex' ? 'LaTeX' : 'plain text'} · ${diagramPrefs.detailLevel}).`,
        'success',
      );
    } catch (err) {
      showToast(messageOf(err) || 'Could not analyze diagram right now.', 'error');
    } finally {
      setDiagramAnalyzeBusyIdx(null);
    }
  };

  const insertStructuredDiagramTextBlock = (index: number, markdown: string, diagramType: string) => {
    const clientId = crypto.randomUUID ? crypto.randomUUID() : `diag-${Date.now()}-${index}`;
    const qLabel = questions[index]?.label || `${index + 1}`;
    const newBlock = {
      client_id: clientId,
      parent_id: null,
      subpart_style: 'alpha',
      block_role: 'text',
      label: `Diagram Breakdown (Q${qLabel})`,
      prompt: markdown,
      source: `AI Vision · ${diagramType}`,
      image_data_url: '',
      media_caption: '',
      youtube_url: '',
      youtube_start: 0,
      youtube_end: 0,
      graph_config: '',
      split_stimulus: false,
      proof_mode: false,
      bloom_level: 'Understand',
      video_data_url: '',
      geogebra_config: '',
      reference_files: [],
      question_type: 'content',
      options: [],
      marks: 0,
      criteria: [],
    };
    setQuestions((list) => {
      const next = [...list];
      next.splice(index, 0, newBlock);
      return computeHierarchicalQuestionLabels(next, { preserveCustomNonNumeric: true });
    });
    setOpenQuestion(index);
    showToast(`Inserted structured "${diagramType}" text block above Q${qLabel}.`, 'success');
  };

  const insertRubricInstructionBlock = (template: RubricTemplate) => {
    const clientId = crypto.randomUUID ? crypto.randomUUID() : `rubric-${Date.now()}`;
    const newBlock = {
      client_id: clientId,
      parent_id: null,
      subpart_style: 'alpha',
      block_role: 'instruction',
      label: `Rubric: ${template.standardCode}`,
      prompt: formatRubricAsMarkdownTable(template),
      source: 'instruction',
      image_data_url: '',
      media_caption: '',
      youtube_url: '',
      youtube_start: 0,
      youtube_end: 0,
      graph_config: '',
      split_stimulus: false,
      proof_mode: false,
      bloom_level: 'Understand',
      video_data_url: '',
      geogebra_config: '',
      reference_files: [],
      question_type: 'content',
      options: [],
      marks: 0,
      criteria: [],
    };
    setQuestions((list) => {
      const next = [...list, newBlock];
      return computeHierarchicalQuestionLabels(next, { preserveCustomNonNumeric: true });
    });
    setOpenQuestion(questions.length);
    showToast(`Added "${template.title}" rubric block to your paper.`, 'success');
  };

  const getContentRole = (q: any): 'section' | 'instruction' | 'text' | 'question' => {
    if (q?.question_type === 'section') return 'section';
    if (q?.question_type === 'content') {
      const lbl = String(q?.label || '').trim().toLowerCase();
      const src = String(q?.source || '').trim().toLowerCase();
      if (q?.block_role === 'instruction' || src === 'instruction' || /^(instruction|direction|guidance|candidate note)/.test(lbl)) {
        return 'instruction';
      }
      return 'text';
    }
    return 'question';
  };

  const addQuestion = (kind: 'long' | 'section' | 'content' | 'instruction' | 'text' = 'long') => {
    setAddItemMenuOpen(false);
    const nextIndex = questions.length;
    const nextSectionNum = questions.filter((q) => q.question_type === 'section').length + 1;
    const clientId = crypto.randomUUID ? crypto.randomUUID() : `q-${Date.now()}-${nextIndex}`;
    const isInstruction = kind === 'instruction';
    const isTextBlock = kind === 'content' || kind === 'text';
    const newItem =
      kind === 'section'
        ? {
            client_id: clientId,
            parent_id: null,
            subpart_style: 'alpha',
            label: `Section ${nextSectionNum}`,
            prompt: '',
            source: 'TBA: Complete all questions in this section (~20 min).',
            image_data_url: '',
            media_caption: '',
            youtube_url: '',
            youtube_start: 0,
            youtube_end: 0,
            graph_config: '',
            split_stimulus: false,
            proof_mode: false,
            bloom_level: 'Apply',
            video_data_url: '',
            geogebra_config: '',
            reference_files: [],
            question_type: 'section',
            options: [],
            marks: 0,
            criteria: [],
          }
        : isInstruction || isTextBlock
          ? {
              client_id: clientId,
              parent_id: null,
              subpart_style: 'alpha',
              block_role: isInstruction ? 'instruction' : 'text',
              label: isInstruction ? 'Instructions' : 'Reading Text / Source',
              prompt: '',
              source: isInstruction ? 'Instruction' : 'Text',
              image_data_url: '',
              media_caption: '',
              youtube_url: '',
              youtube_start: 0,
              youtube_end: 0,
              graph_config: '',
              split_stimulus: !isInstruction,
              proof_mode: false,
              bloom_level: 'Understand',
              video_data_url: '',
              geogebra_config: '',
              reference_files: [],
              question_type: 'content',
              options: [],
              marks: 0,
              criteria: [],
            }
          : {
              client_id: clientId,
              parent_id: null,
              subpart_style: 'alpha',
              label: '1',
              prompt: '',
              source: '',
              image_data_url: '',
              media_caption: '',
              youtube_url: '',
              youtube_start: 0,
              youtube_end: 0,
              graph_config: '',
              split_stimulus: false,
              proof_mode: false,
              bloom_level: 'Apply',
              video_data_url: '',
              geogebra_config: '',
              reference_files: [],
              question_type: 'long',
              options: [],
              marks: 1,
              criteria: [],
            };
    if (kind === 'section') {
      setQuestions((list) =>
        computeHierarchicalQuestionLabels([...list, newItem], { preserveCustomNonNumeric: true }),
      );
      setSectionFilterId('all');
      setOpenQuestion(nextIndex);
      return;
    }

    const sectionsList = extractPaperSections(questions);
    const activeSec = sectionFilterId !== 'all' ? sectionsList.find((s) => s.id === sectionFilterId) : null;
    if (activeSec && activeSec.itemIndices.length > 0) {
      const insertAt = Math.max(...activeSec.itemIndices) + 1;
      setQuestions((list) => {
        const nextList = [...list.slice(0, insertAt), newItem, ...list.slice(insertAt)];
        return computeHierarchicalQuestionLabels(nextList, { preserveCustomNonNumeric: true });
      });
      setOpenQuestion(insertAt);
    } else {
      setQuestions((list) =>
        computeHierarchicalQuestionLabels([...list, newItem], { preserveCustomNonNumeric: true }),
      );
      setSectionFilterId('all');
      setOpenQuestion(nextIndex);
    }
  };

  const insertStimulusBlockAfter = (index: number) => {
    if (lockQuestions) return;
    const clientId = crypto.randomUUID ? crypto.randomUUID() : `q-${Date.now()}-${index}`;
    const block = {
      client_id: clientId,
      parent_id: null,
      subpart_style: 'alpha',
      block_role: 'text',
      label: 'Reading Text / Source',
      prompt: '',
      source: 'Text',
      image_data_url: '',
      media_caption: '',
      youtube_url: '',
      youtube_start: 0,
      youtube_end: 0,
      graph_config: '',
      split_stimulus: true,
      proof_mode: false,
      bloom_level: 'Understand',
      video_data_url: '',
      geogebra_config: '',
      reference_files: [],
      question_type: 'content',
      options: [],
      marks: 0,
      criteria: [],
    };
    setQuestions((list) => {
      const next = [...list.slice(0, index + 1), block, ...list.slice(index + 1)];
      return computeHierarchicalQuestionLabels(next, { preserveCustomNonNumeric: true });
    });
    setOpenQuestion(index + 1);
    showToast('Stimulus block inserted. Add the source text, image, or video inside it.', 'success');
  };

  const addSubpart = (parentIndex: number, style: 'alpha' | 'roman' = 'alpha') => {
    const parent = questions[parentIndex];
    if (!parent || parent.question_type === 'section' || parent.question_type === 'content') return;
    const stableParentKey = String(
      parent.id || parent.client_id || (crypto.randomUUID ? crypto.randomUUID() : `p-${Date.now()}-${parentIndex}`),
    );
    const parentKeys = new Set([parent.id, parent.client_id, stableParentKey].filter(Boolean).map(String));

    let insertAt = parentIndex + 1;
    while (insertAt < questions.length && parentKeys.has(String(questions[insertAt]?.parent_id || ''))) {
      insertAt += 1;
    }

    const childItem = {
      client_id: crypto.randomUUID ? crypto.randomUUID() : `sub-${Date.now()}-${insertAt}`,
      parent_id: stableParentKey,
      subpart_style: style,
      label: '',
      prompt: '',
      source: '',
      image_data_url: '',
      media_caption: '',
      youtube_url: '',
      youtube_start: 0,
      youtube_end: 0,
      graph_config: '',
      split_stimulus: false,
      proof_mode: false,
      bloom_level: 'Analyse',
      video_data_url: '',
      geogebra_config: '',
      reference_files: [],
      question_type: 'short',
      options: [],
      marks: 2,
      criteria: [],
    };

    setQuestions((list) => {
      const updated = list.map((q, i) =>
        i === parentIndex ? { ...q, client_id: q.client_id || stableParentKey } : q,
      );
      const inserted = [...updated.slice(0, insertAt), childItem, ...updated.slice(insertAt)];
      return computeHierarchicalQuestionLabels(inserted, { preserveCustomNonNumeric: true });
    });
    setOpenQuestion(insertAt);
    showToast(`Added nested subpart under Q${parent.label || parentIndex + 1}.`, 'success');
  };

  const duplicateQuestion = (index: number) => {
    setQuestions((list) =>
      computeHierarchicalQuestionLabels(
        [
          ...list.slice(0, index + 1),
          {
            ...list[index],
            id: undefined,
            client_id: crypto.randomUUID ? crypto.randomUUID() : `dup-${Date.now()}-${index}`,
          },
          ...list.slice(index + 1),
        ],
        { preserveCustomNonNumeric: true },
      ),
    );
    setOpenQuestion(index + 1);
  };

  const requestRemoveQuestion = (index: number) => {
    if (lockQuestions) return;
    const target = questions[index];
    if (!target) return;
    const isSec = target.question_type === 'section';
    const childIndices: number[] = [];
    if (isSec) {
      for (let i = index + 1; i < questions.length; i += 1) {
        if (questions[i]?.question_type === 'section') break;
        childIndices.push(i);
      }
    }
    const role = getContentRole(target);
    const label =
      role === 'section'
        ? target.label || 'Section'
        : role === 'instruction'
          ? target.label || 'Instructions block'
          : role === 'text'
            ? target.label || 'Text / Source block'
            : `Question ${target.label || index + 1}`;
    setPendingDeleteItem({ index, isSection: isSec, label, childIndices });
  };

  const confirmRemoveQuestion = (includeChildren = false) => {
    if (!pendingDeleteItem) return;
    const { index, childIndices, label } = pendingDeleteItem;
    const removeSet = new Set<number>([index, ...(includeChildren ? childIndices : [])]);
    setQuestions((list) => {
      const removedKeys = new Set<string>();
      for (const idx of removeSet) {
        const it = list[idx];
        if (it?.id) removedKeys.add(String(it.id));
        if (it?.client_id) removedKeys.add(String(it.client_id));
      }
      const next = list
        .filter((_, i) => !removeSet.has(i))
        .map((item) =>
          removedKeys.has(String(item.parent_id || ''))
            ? { ...item, parent_id: null }
            : item,
        );
      return computeHierarchicalQuestionLabels(next, { preserveCustomNonNumeric: true });
    });
    setOpenQuestion((open) => Math.max(0, Math.min(open > index ? open - removeSet.size : open, Math.max(0, questions.length - removeSet.size - 1))));
    setSectionFilterId('all');
    setPendingDeleteItem(null);
    showToast(
      includeChildren && childIndices.length
        ? `Removed ${label} and ${childIndices.length} item${childIndices.length === 1 ? '' : 's'}.`
        : `Removed ${label}.`,
      'success',
    );
  };

  // Cell 3 Computed Attempt Stats & Messages
  const attemptSummaries = useMemo(() => {
    const list = matrixData?.attempts || [];
    const now = Date.now();
    return list.map((a) => ({
      ...a,
      lifecycle: computeAttemptLifecycleState(a, now),
    }));
  }, [matrixData]);

  const countsByState = useMemo(() => {
    return {
      all: attemptSummaries.length,
      joined: attemptSummaries.filter((a) => a.lifecycle === 'joined').length,
      in_progress: attemptSummaries.filter((a) => a.lifecycle === 'in_progress').length,
      paused: attemptSummaries.filter((a) => a.lifecycle === 'paused').length,
      time_up: attemptSummaries.filter((a) => a.lifecycle === 'time_up').length,
      submitted: attemptSummaries.filter((a) => a.lifecycle === 'submitted').length,
    };
  }, [attemptSummaries]);

  const liveFocusAlerts = useMemo(
    () =>
      attemptSummaries.filter(
        (a) =>
          a.status !== 'submitted' &&
          (Number(a.focus_loss_count || 0) > 0 || Boolean(a.proctor_locked)),
      ),
    [attemptSummaries],
  );

  const filteredAttempts = useMemo(() => {
    if (studentFilter === 'all') return attemptSummaries;
    return attemptSummaries.filter((a) => a.lifecycle === studentFilter);
  }, [attemptSummaries, studentFilter]);

  const selectedChatAttempt = attemptSummaries.find((a) => a.id === chatAttemptId) || attemptSummaries[0] || null;
  const activeAttemptMessages = useMemo(() => {
    if (!selectedChatAttempt) return [];
    return messages.filter((m) => m.attempt_id === selectedChatAttempt.id);
  }, [messages, selectedChatAttempt]);

  const grantExtraTime = async (attemptId: string, mins: number) => {
    try {
      await workspace.addExtraTime(attemptId, mins);
      showToast(`Added +${mins} minutes.`, 'success');
      if (editId) {
        setTimingLog(
          appendTimingChangeLog(editId, {
            id: `tc-${Date.now()}`,
            timestamp: new Date().toISOString(),
            actorName: teacherName || 'Teacher',
            mode: 'add',
            previousMinutes: Number(form.duration_minutes || 0),
            newMinutes: mins,
            scope: 'selected',
            affectedCount: 1,
            summary: `Added +${mins}m to individual student attempt`,
          }),
        );
      }
      await loadLiveMonitoring(true);
    } catch (err) {
      showToast(messageOf(err), 'error');
    }
  };

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);

  const activeTimingSamples: ActiveAttemptTimingSample[] = useMemo(
    () =>
      attemptSummaries.map((att) => ({
        id: att.id,
        student_id: att.student_id,
        studentName: att.student?.display_name || 'Student',
        status: att.status,
        started_at: att.started_at,
        ends_at: att.ends_at,
        is_paused: att.is_paused,
        paused_remaining_seconds: att.paused_remaining_seconds,
        extra_time_minutes: att.extra_time_minutes,
        accommodationMultiplier: accommodationsByStudent[att.student_id] || 1,
      })),
    [attemptSummaries, accommodationsByStudent],
  );

  const classPaceSummary = useMemo(() => {
    const gradableCount = questions.filter(isGradableQuestion).length;
    const responseRows = matrixData?.responses || [];
    const students = attemptSummaries.map((att) => {
      const attResps = responseRows.filter((r: any) => r.attempt_id === att.id);
      const answeredCount = attResps.filter((r: any) => {
        const a = r.answer;
        if (a && typeof a === 'object' && !Array.isArray(a)) {
          return Boolean(String(a.finalAssessment || '').trim());
        }
        return Array.isArray(a) ? a.length > 0 : a != null && String(a).trim() !== '';
      }).length;
      return {
        attemptId: att.id,
        studentId: att.student_id,
        studentName: att.student?.display_name || 'Student',
        status: att.status,
        answeredCount,
        startedAt: att.started_at,
        endsAt: att.ends_at,
        isPaused: att.is_paused,
        extraTimeMinutes: att.extra_time_minutes,
        accommodationMultiplier: accommodationsByStudent[att.student_id] || 1,
      };
    });
    return computeClassPaceSummary({
      students,
      totalQuestions: gradableCount,
      durationMinutes: form.is_untimed ? 0 : Number(form.duration_minutes ?? 60),
    });
  }, [attemptSummaries, matrixData?.responses, questions, form.is_untimed, form.duration_minutes, accommodationsByStudent]);

  const applyQuickTiming = async (params: {
    mode: TimingUpdateMode;
    minutes: number;
    scope: TimingTargetScope;
  }) => {
    const prevMin = form.is_untimed ? 0 : Number(form.duration_minutes ?? 60);
    const cleanMin = Math.max(0, Math.min(300, Math.round(Number(params.minutes) || 0)));

    if (params.mode === 'set_total' && params.scope === 'all') {
      setForm((prev) => ({
        ...prev,
        duration_minutes: cleanMin,
        is_untimed: cleanMin === 0,
        auto_submit: cleanMin === 0 ? false : prev.auto_submit,
      }));
    }

    if (editId && workspace.updateAssessmentTiming) {
      try {
        const res = await workspace.updateAssessmentTiming(editId, {
          mode: params.mode,
          minutes: cleanMin,
          scope: params.scope,
          attemptIds: selectedAttemptIds,
          multipliers: accommodationsByStudent,
        });
        const label =
          params.mode === 'add'
            ? `Added +${cleanMin} min (${res.affected_count || 0} active)`
            : cleanMin === 0
              ? 'Time limit set to No limit'
              : `Time limit set to ${cleanMin} min`;
        setTimingLog(
          appendTimingChangeLog(editId, {
            id: `tc-${Date.now()}`,
            timestamp: new Date().toISOString(),
            actorName: teacherName || 'Teacher',
            mode: params.mode,
            previousMinutes: prevMin,
            newMinutes: cleanMin,
            scope: params.scope,
            affectedCount: Number(res.affected_count || 0),
            summary: label,
          }),
        );
        if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
        setUndoTiming({
          previousMinutes: prevMin,
          newMinutes: cleanMin,
          mode: params.mode,
          label,
        });
        undoTimerRef.current = setTimeout(() => setUndoTiming(null), 10000);
        await loadLiveMonitoring(true);
      } catch (err) {
        showToast(messageOf(err), 'error');
      }
      return;
    }

    // Unsaved draft paper: stage clean form state + 10s Undo
    const label = cleanMin === 0 ? 'Time limit set to No limit' : `Time limit set to ${cleanMin} min`;
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndoTiming({
      previousMinutes: prevMin,
      newMinutes: cleanMin,
      mode: params.mode,
      label,
    });
    undoTimerRef.current = setTimeout(() => setUndoTiming(null), 10000);
  };

  const handleUndoTiming = async () => {
    if (!undoTiming) return;
    const snap = undoTiming;
    setUndoTiming(null);
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    if (snap.mode === 'set_total') {
      await applyQuickTiming({ mode: 'set_total', minutes: snap.previousMinutes, scope: 'all' });
    }
  };

  const togglePauseAttempt = async (attemptId: string, paused: boolean, studentLabel: string) => {
    setPauseBusyId(attemptId);
    try {
      await workspace.pauseAttempt(attemptId, paused);
      showToast(
        paused ? `Paused assessment timer for ${studentLabel}.` : `Resumed assessment timer for ${studentLabel}.`,
        'success',
      );
      await loadLiveMonitoring(true);
    } catch (err) {
      showToast(messageOf(err), 'error');
    } finally {
      setPauseBusyId('');
    }
  };

  const forceFinalize = async (attemptId: string) => {
    try {
      await workspace.forceFinalizeAttempt(attemptId);
      showToast('Force-submitted student attempt successfully.', 'success');
      await loadLiveMonitoring(true);
    } catch (err) {
      showToast(messageOf(err), 'error');
    }
  };

  const sendTeacherChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedChatAttempt || !chatDraft.trim() || chatSending) return;
    setChatSending(true);
    try {
      const sent = await workspace.sendAttemptMessage(
        selectedChatAttempt.id,
        chatDraft.trim(),
        false,
        'teacher',
        teacherName,
      );
      setMessages((prev) => [...prev, sent]);
      setChatDraft('');
    } catch (err) {
      showToast(messageOf(err), 'error');
    } finally {
      setChatSending(false);
    }
  };

  const sendQuickTeacherMessage = async (text: string) => {
    if (!selectedChatAttempt || chatSending) return;
    setChatSending(true);
    try {
      const sent = await workspace.sendAttemptMessage(selectedChatAttempt.id, text, false, 'teacher', teacherName);
      setMessages((prev) => [...prev, sent]);
    } catch (err) {
      showToast(messageOf(err), 'error');
    } finally {
      setChatSending(false);
    }
  };

  const unlockStudentAttempt = async (attemptId: string, studentLabel: string) => {
    setUnlockBusyId(attemptId);
    try {
      await workspace.unlockAttempt(attemptId);
      showToast(`Unlocked exam window for ${studentLabel}.`, 'success');
      await loadLiveMonitoring(true);
    } catch (err) {
      showToast(messageOf(err), 'error');
    } finally {
      setUnlockBusyId('');
    }
  };

  const runAttemptIntegrityAudit = async (attemptId: string) => {
    setAuditBusyId(attemptId);
    try {
      const audit = await workspace.runIntegrityAudit(attemptId);
      setAuditByAttempt((prev) => ({ ...prev, [attemptId]: audit }));
      setChatAttemptId(attemptId);
    } catch (err) {
      showToast(messageOf(err), 'error');
    } finally {
      setAuditBusyId('');
    }
  };

  const handleAddTrainingExample = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trainingForm.question_prompt.trim() || !trainingForm.student_sample.trim() || !trainingForm.awarded_score.trim()) {
      showToast('Enter a question prompt, sample response, and awarded score.', 'error');
      return;
    }
    setTrainingBusy(true);
    try {
      const created = await workspace.createAiTrainingExample(trainingForm);
      setTrainingExamples((prev) => [created, ...prev]);
      setTrainingForm({
        subject: trainingForm.subject,
        programme: trainingForm.programme,
        command_term: trainingForm.command_term,
        question_prompt: '',
        markscheme: '',
        student_sample: '',
        awarded_score: '',
        examiner_notes: '',
      });
      showToast('IB calibration exemplar saved. Future Gemini grading will match this standard.', 'success');
    } catch (err) {
      showToast(messageOf(err), 'error');
    } finally {
      setTrainingBusy(false);
    }
  };

  const handleDeleteTrainingExample = async (id: string) => {
    setTrainingBusy(true);
    try {
      await workspace.deleteAiTrainingExample(id);
      setTrainingExamples((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      showToast(messageOf(err), 'error');
    } finally {
      setTrainingBusy(false);
    }
  };

  const copyShareCode = async () => {
    if (!accessCode) return;
    try {
      await navigator.clipboard.writeText(accessCode);
      showToast(`Copied share code ${accessCode}.`, 'success');
    } catch {
      showToast(`Share code: ${accessCode}`, 'info');
    }
  };

  const copyStudentJoinLink = async () => {
    if (!accessCode) return;
    const directUrl = `${window.location.origin}/?code=${encodeURIComponent(accessCode)}`;
    try {
      await navigator.clipboard.writeText(directUrl);
      showToast(`Copied student join link for ${accessCode}.`, 'success');
    } catch {
      showToast(`Join link: ${directUrl}`, 'info');
    }
  };

  return (
    <div className={practiceOnly ? 'builder-page studio-practice' : 'studio-fullscreen'}>
      {/* Sticky Top Studio Header */}
      <header className="studio-topbar">
        <div className="studio-topbar-left">
          <button type="button" className="back-button" onClick={onCancel}>
            <ArrowLeft size={16} /> Back to library
          </button>
          <div className="studio-title-block">
            <span className="eyebrow">{practiceOnly ? 'PEER PRACTICE STUDIO' : 'FULL-SCREEN ASSESSMENT STUDIO'}</span>
            <input
              className="studio-inline-title"
              value={form.title || ''}
              disabled={lockQuestions}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="Untitled assessment paper…"
              aria-label="Assessment title"
            />
          </div>
        </div>

        <nav className="studio-cells-bar" role="tablist" aria-label="Assessment studio cells">
          <button
            type="button"
            role="tab"
            aria-selected={activeCell === 'questions'}
            className={activeCell === 'questions' ? 'selected' : ''}
            onClick={() => setActiveCell('questions')}
          >
            <FilePlus2 size={15} />
            <span>1. Questions &amp; Sections</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeCell === 'settings'}
            className={activeCell === 'settings' ? 'selected' : ''}
            onClick={() => setActiveCell('settings')}
          >
            <Settings2 size={15} />
            <span>2. Settings &amp; Security</span>
          </button>
          {!practiceOnly && (
            <>
              <button
                type="button"
                role="tab"
                aria-selected={activeCell === 'students'}
                className={activeCell === 'students' ? 'selected' : ''}
                onClick={() => setActiveCell('students')}
              >
                <Users size={15} />
                <span>
                  3. Students &amp; Chat
                  {attemptSummaries.length > 0 ? ` (${attemptSummaries.length})` : ''}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeCell === 'grading'}
                className={activeCell === 'grading' ? 'selected' : ''}
                onClick={() => setActiveCell('grading')}
              >
                <Sparkles size={15} />
                <span>4. Grading &amp; AI</span>
              </button>
            </>
          )}
        </nav>

        <div className="studio-topbar-actions">
          <QuickTimerPicker
            assessmentId={editId || undefined}
            assessmentTitle={form.title}
            durationMinutes={Number(form.duration_minutes ?? 60)}
            isUntimed={Boolean(form.is_untimed || Number(form.duration_minutes) === 0)}
            disabled={lockQuestions && !editId}
            busy={busy}
            questions={questions}
            activeAttempts={activeTimingSamples}
            selectedAttemptIds={selectedAttemptIds}
            accommodationsByStudent={accommodationsByStudent}
            undoSnapshot={undoTiming}
            onApplyTiming={applyQuickTiming}
            onUndoTiming={handleUndoTiming}
            onDismissUndo={() => setUndoTiming(null)}
          />
          <div
            className="rigor-radar-pill"
            title={`Estimated completion ${rigorRadar.estimatedMinutes} mins · ${rigorRadar.higherOrderPercent}% Higher-Order vs ${rigorRadar.recallPercent}% Recall · ${rigorRadar.wordCount} words`}
          >
            <Activity size={13} />
            <span>{rigorRadar.summaryPill}</span>
          </div>
          <button
            type="button"
            className="command-palette-trigger"
            onClick={() => {
              setPaletteOpen(true);
              setPaletteQuery('');
            }}
            title="Open Command Palette (Ctrl+K or ⌘+K)"
          >
            <Command size={13} />
            <span>Quick Jump</span>
            <kbd>⌘K</kbd>
          </button>
          <Button type="button" variant="quiet" onClick={() => setMathGuideOpen(true)} title="How to format math equations & Markdown tables">
            <Sigma size={14} /> Math &amp; Table Guide
          </Button>
          <Button type="button" variant="quiet" onClick={() => setQuickGuideOpen((v) => !v)} title="3-step beginner help">
            <HelpCircle size={14} /> Help
          </Button>
          {accessCode && (
            <>
              <button type="button" className="code-chip" onClick={copyShareCode} title="Copy open share code">
                <span>CODE</span>
                <strong>{accessCode}</strong>
                <Copy size={13} />
              </button>
              <Button type="button" variant="secondary" onClick={copyStudentJoinLink} title="Copy direct student exam link">
                <Link2 size={14} /> Copy link
              </Button>
            </>
          )}
          <select
            className="studio-status-select"
            aria-label="Assessment access status"
            value={form.status || 'draft'}
            onChange={(e) => setForm({ ...form, status: e.target.value })}
          >
            <option value="draft">Draft (hidden)</option>
            <option value="open">Live (Students can join)</option>
            <option value="closed">Closed</option>
          </select>
          <Button
            type="button"
            variant="secondary"
            onClick={() => setExportConfigOpen(true)}
            title="Export structured JSON config or selectable-text PDF blueprint summary"
            data-testid="builder-export-config-btn"
          >
            <FileCode2 size={15} /> Export Config
          </Button>
          <Button type="button" variant="secondary" onClick={() => setPreviewOpen(true)}>
            <Printer size={15} /> Preview
          </Button>
          {!practiceOnly && form.status !== 'open' ? (
            <>
              <Button type="button" variant="secondary" onClick={(e) => save(e, true)} disabled={busy}>
                <Save size={15} />
                {busy ? 'Saving…' : 'Save draft'}
              </Button>
              <Button
                type="button"
                className="studio-publish-btn"
                onClick={publishAndGetCode}
                disabled={busy}
                title="Save, open access, and copy student join code in 1 click"
              >
                <Share2 size={15} />
                {busy ? 'Publishing…' : 'Publish & Get Code'}
              </Button>
            </>
          ) : (
            <Button type="button" onClick={(e) => save(e, true)} disabled={busy}>
              <Save size={15} />
              {busy ? 'Saving…' : 'Save paper'}
            </Button>
          )}
        </div>
      </header>

      <div className="studio-body">
        {notice &&
          (notice.includes('upgrade SQL') || notice.includes('schema cache') || notice.includes('assessments_attempt_limit_check') ? (
            <SchemaUpgradeBanner message={notice} onDismiss={() => setNotice('')} />
          ) : (
            <div className="studio-notice-stack">
              <Notice tone={noticeTone} onClose={() => { setNotice(''); setLastSaveError(null); }}>
                <span>{notice}</span>
                {lastSaveError && (
                  <div className="save-diagnostic-bar">
                    <small className="save-error-tag">
                      Error type: {lastSaveError.kind.replace('_', ' ').toUpperCase()}
                    </small>
                    {lastSaveError.retryable && (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={busy}
                        onClick={() =>
                          lastSaveError.retryAction === 'publish' ? publishAndGetCode() : save(undefined, true)
                        }
                      >
                        <RefreshCw size={13} /> Retry Save
                      </Button>
                    )}
                  </div>
                )}
              </Notice>
            </div>
          ))}

        {quickGuideOpen && (
          <div className="modal-backdrop zero-confusion-backdrop" onClick={() => setQuickGuideOpen(false)}>
            <section
              className="zero-confusion-guide zero-confusion-modal"
              role="dialog"
              aria-modal="true"
              aria-label="Teacher Studio Quick Guide"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="zero-confusion-head">
                <div>
                  <strong>Studio Help — Everything in Plain English</strong>
                  <span>Works across Questions &amp; Sections, Security, Students &amp; Chat, and Grading &amp; AI.</span>
                </div>
                <button type="button" className="icon-button" aria-label="Close guide" onClick={() => setQuickGuideOpen(false)}>
                  <X size={16} />
                </button>
              </div>
              <div className="zero-confusion-steps zero-confusion-4col">
                <article>
                  <strong>1. Sections &amp; Questions (2.1, 2.2…)</strong>
                  <p>Click “+ Section” to group questions with TBA notes. Questions auto-number as Section.Question (e.g. Q 2.3) using two-tier section &amp; question subtabs.</p>
                </article>
                <article>
                  <strong>2. Equations, Tables &amp; Modes</strong>
                  <p>Use Math &amp; Table templates or pick “Socratic Interrogation” for multi-turn AI oral defense essays before grading.</p>
                </article>
                <article>
                  <strong>3. Live Students, Pause &amp; Force Submit</strong>
                  <p>In “3. Students &amp; Chat”, watch live red tab-exit alerts, Unlock blocked windows, Pause/Resume clocks, grant +5/10/15m, message 1-on-1, or Force Submit anytime.</p>
                </article>
                <article>
                  <strong>4. Publish &amp; Dual View</strong>
                  <p>Click “Publish &amp; Get Code” to share the join link, or use the left sidebar toggle to switch cleanly between Teacher Studio and Student Portal.</p>
                </article>
              </div>
            </section>
          </div>
        )}

        {!practiceOnly && form.status === 'open' && accessCode && publishBannerOpen && (
          <div className="publish-share-banner" role="status">
            <div>
              <strong>Paper is live for students!</strong>
              <span>
                Students can open this test with code <code>{accessCode}</code> or via your direct join link.
              </span>
            </div>
            <div className="publish-share-actions">
              <Button type="button" variant="secondary" onClick={copyShareCode}>
                <Copy size={14} /> Code: {accessCode}
              </Button>
              <Button type="button" onClick={copyStudentJoinLink}>
                <Link2 size={14} /> Copy Student Link
              </Button>
              <button type="button" className="icon-button" onClick={() => setPublishBannerOpen(false)} aria-label="Dismiss publish banner">
                ×
              </button>
            </div>
          </div>
        )}

        {activeCell === 'questions' && !lockQuestions && questions.length <= 2 && !String(questions[0]?.prompt || '').trim() && (
          <div className="studio-quickstart-strip">
            <span>
              <strong>Step 1:</strong> Type your paper title above &amp; add questions (or ask Build Paper on the right)
            </span>
            <span>
              <strong>Step 2:</strong> Use Math / Table / Diagram tools or click <strong>Math &amp; Table Guide</strong> above
            </span>
            <span>
              <strong>Step 3:</strong> Click <strong>Publish &amp; Get Code</strong> to share with students in 1 click
            </span>
          </div>
        )}

        {activeCell === 'questions' && blankRescueVisible && !blankRescueDismissed && (
          <div className="blank-rescue-bar" role="region" aria-label="Quick start assistant">
            <div>
              <strong>Not sure where to start?</strong>
              <span> Load a ready-made 3-item section template or let Build Paper draft from your topic.</span>
            </div>
            <div className="blank-rescue-actions">
              <Button type="button" variant="secondary" onClick={applyStarterTemplate}>
                <FilePlus2 size={14} /> Load Starter Template
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setScriberOpen(true);
                  setBlankRescueVisible(false);
                  setBlankRescueDismissed(true);
                  setTimeout(() => importTextareaRef.current?.focus(), 60);
                }}
              >
                <Sparkles size={14} /> Open Build Paper
              </Button>
              <button
                type="button"
                className="icon-button"
                aria-label="Dismiss starter suggestion"
                onClick={() => {
                  setBlankRescueVisible(false);
                  setBlankRescueDismissed(true);
                }}
              >
                ×
              </button>
            </div>
          </div>
        )}

        {/* CELL 1: QUESTIONS, SECTIONS & CONTENT BLOCKS */}
        {activeCell === 'questions' && (
          <div className={'studio-cell-1 ' + (scriberOpen ? 'with-scriber' : 'no-scriber')}>
            {/* Left Outline */}
            <aside className="studio-outline">
              <div className="studio-outline-head">
                <div>
                  <strong>Paper outline</strong>
                  <small>
                    {sectionCount > 0 ? `${sectionCount} sec · ` : ''}
                    {contentCount > 0 ? `${contentCount} text · ` : ''}
                    {gradableQuestions.length} Q · {totalMarks}m
                  </small>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {editId && !practiceOnly && (
                    <Button
                      type="button"
                      variant={xrayView ? 'secondary' : 'quiet'}
                      onClick={() => {
                        const next = !xrayView;
                        setXrayView(next);
                        if (next && !matrixData) loadLiveMonitoring(true);
                      }}
                      title="Show student average performance heatmap per question"
                    >
                      <Activity size={13} /> {xrayView ? 'X-Ray On' : 'X-Ray'}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="quiet"
                    onClick={() => setScriberOpen((o) => !o)}
                    title="Toggle Write With AI panel"
                  >
                    <Sparkles size={14} /> {scriberOpen ? 'Hide' : 'Write With AI'}
                  </Button>
                </div>
              </div>
              <div className="studio-add-strip">
                <Button type="button" variant="secondary" disabled={lockQuestions} onClick={() => addQuestion('instruction')}>
                  <FileText size={14} /> Instruction
                </Button>
                <Button type="button" variant="secondary" disabled={lockQuestions} onClick={() => addQuestion('text')}>
                  <Text size={14} /> Text
                </Button>
                <Button type="button" variant="secondary" disabled={lockQuestions} onClick={() => addQuestion('long')}>
                  <Plus size={14} /> Question
                </Button>
                <Button type="button" variant="secondary" disabled={lockQuestions} onClick={() => addQuestion('section')}>
                  <Heading2 size={14} /> Section
                </Button>
              </div>
              <div className="studio-outline-list">
                {(() => {
                  let activeSec = 0;
                  return questions.map((q, idx) => {
                    const isSec = q.question_type === 'section';
                    if (isSec) activeSec += 1;
                    const isCont = q.question_type === 'content';
                    const nestedUnderSection = !isSec && activeSec > 0;
                    const isSubpart = Boolean(q.parent_id);
                    const active = openQuestion === idx;
                    const rollup = computeRolledUpQuestionMarks(questions, idx);
                    const heat = q.id ? xrayHeatMap.get(q.id) : undefined;
                    const isReadyComplete = !isSec && !isCont && isBuilderQuestionComplete(q);
                    return (
                      <button
                        type="button"
                        key={q.id || q.client_id || 'nav-' + idx}
                        className={
                          'studio-outline-item ' +
                          (isSec ? 'is-section ' : isCont ? 'is-content ' : '') +
                          (nestedUnderSection ? 'is-nested ' : '') +
                          (isSubpart ? 'is-subpart ' : '') +
                          (isReadyComplete ? 'is-complete ' : '') +
                          (active ? 'active' : '')
                        }
                        onClick={() => setOpenQuestion(idx)}
                      >
                        <span className="outline-tag">
                          {isSec ? q.label || `S${activeSec}` : isCont ? q.label || 'TXT' : q.label || idx + 1}
                        </span>
                        <span className="outline-label">
                          <MathText
                            text={
                              q.prompt?.trim() ||
                              (isSec
                                ? q.source?.trim() || q.label || 'Untitled section'
                                : isCont
                                  ? q.label || 'Content block'
                                  : 'Empty question')
                            }
                          />
                        </span>
                        {!isSec && !isCont && (
                          <small>
                            {rollup.childCount > 0 ? `${rollup.rolledUpMarks}m*` : `${q.marks || 0}m`}
                          </small>
                        )}
                        {isReadyComplete && (
                          <span
                            className="pt-q-done-check"
                            key={`outline-done-${q.id || q.client_id || idx}`}
                            title="Question prompt and answer key ready"
                            aria-label="Completed"
                          >
                            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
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
                        )}
                        {xrayView && heat && (
                          <span className={`xray-badge ${heat.status}`} title={heat.badgeLabel}>
                            {heat.status === 'mastered' ? (
                              <CheckCircle2 size={11} />
                            ) : heat.status === 'struggle' ? (
                              <AlertTriangle size={11} />
                            ) : (
                              <HelpCircle size={11} />
                            )}
                            <span>{heat.avgPercent != null ? `${heat.avgPercent}%` : '—'}</span>
                          </span>
                        )}
                      </button>
                    );
                  });
                })()}
              </div>
            </aside>

            {/* Center Full-Screen Paper Authoring Canvas */}
            <main className="studio-canvas">
              <div className="studio-canvas-header">
                <div>
                  <h2>Instructions, Text &amp; Questions</h2>
                  <p>
                    Clearly separate Instructions, Reading Text / Sources, Sections, and Questions — just like a real digital exam paper.
                  </p>
                  <PacingStrip
                    questions={questions.map((question) => ({
                      questionId: question.client_id,
                      label: String(question.label),
                      prompt: String(question.prompt || ''),
                      source: String(question.source || ''),
                      marks: Number(question.marks) || 0,
                      questionType: String(question.question_type || ''),
                      options: Array.isArray(question.options) ? question.options.map(String) : [],
                      figureKind: (question as any).figure_kind,
                      hasFigure: Boolean(question.image_data_url),
                    }))}
                    board={board}
                    programme={form.ib_programme}
                    declaredDurationMinutes={Number(form.duration_minutes) || undefined}
                  />
                </div>
                <div className="builder-canvas-actions">
                  {!lockQuestions && (
                    <SessionModelPicker
                      id="builder-header-model-select"
                      label="AI model"
                      scopeHint="This paper"
                      taskId="paper_creation"
                      role={practiceOnly ? 'student' : 'teacher'}
                      value={sessionModel}
                      onChange={setSessionModel}
                      compact
                    />
                  )}
                  {!lockQuestions && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        setRubricTargetIdx(openQuestion >= 0 && openQuestion < questions.length ? openQuestion : null);
                        setRubricLibraryOpen(true);
                      }}
                      title="Browse standardized TEA (STAAR, TEKS, TELPAS) and IB MYP rubric templates"
                    >
                      <BookMarked size={14} /> Rubric Templates
                    </Button>
                  )}
                  {onOpenCopyPaper && !lockQuestions && (
                    <Button type="button" variant="secondary" onClick={onOpenCopyPaper}>
                      <Upload size={14} /> Copy Paper
                    </Button>
                  )}
                  {!lockQuestions && (
                    <div className="add-item-picker">
                      <Button
                        type="button"
                        aria-expanded={addItemMenuOpen}
                        aria-haspopup="menu"
                        onClick={() => setAddItemMenuOpen((prev) => !prev)}
                      >
                        <Plus size={15} /> Add Item <ChevronDown size={14} />
                      </Button>
                      {addItemMenuOpen && (
                        <div className="add-item-menu" role="menu" aria-label="Choose content type to add">
                          <button type="button" role="menuitem" onClick={() => addQuestion('instruction')}>
                            <FileText size={15} />
                            <span>
                              <strong>Instruction</strong>
                              <small>Candidate rules, timing, or directions</small>
                            </span>
                          </button>
                          <button type="button" role="menuitem" onClick={() => addQuestion('text')}>
                            <Text size={15} />
                            <span>
                              <strong>Text</strong>
                              <small>Reading passage, case study, or stimulus</small>
                            </span>
                          </button>
                          <button type="button" role="menuitem" onClick={() => addQuestion('long')}>
                            <HelpCircle size={15} />
                            <span>
                              <strong>Question</strong>
                              <small>Gradable response (essay, short, MCQ, math)</small>
                            </span>
                          </button>
                          <button type="button" role="menuitem" onClick={() => addQuestion('section')}>
                            <Heading2 size={15} />
                            <span>
                              <strong>Section</strong>
                              <small>Named divider grouping items (1.1, 1.2…)</small>
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                  {!lockQuestions && questions.some((q) => q.question_type === 'section') && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={relabelHierarchical}
                      title="Renumber all questions as SectionNumber.QuestionNumber (e.g. 1.1, 1.2, 2.1)"
                    >
                      Auto-number 1.1
                    </Button>
                  )}
                  <strong className="total-mark">
                    {totalMarks} <small>marks</small>
                  </strong>
                </div>
              </div>

              {rigorReport.gradableCount > 0 && (
                <div className="builder-rigor-strip" aria-label="Paper difficulty summary">
                  <span>
                    <strong>Difficulty Balance:</strong> {rigorReport.rigorScore}/100 ({rigorReport.tierLabel})
                  </span>
                  <span aria-hidden="true">A�</span>
                  <span>Deep Thinking %: {rigorReport.higherOrderShare}%</span>
                  <span aria-hidden="true">·</span>
                  <span>Markschemes: {rigorReport.markschemeCoverage}%</span>
                  <span aria-hidden="true">·</span>
                  <span>Stimulus / diagrams: {rigorReport.stimulusCoverage}%</span>
                </div>
              )}

              <MarkBudgetPanel
                questions={questions}
                onApply={(changes) => {
                  setQuestions((list) =>
                    list.map((item, index) => {
                      const change = changes.find((entry) => entry.index === index);
                      return change ? { ...item, marks: change.marks } : item;
                    }),
                  );
                }}
              />
              <QuestionBankTrainingPanel
                assessmentId={String((form as any)?.id || 'unsaved-draft')}
                subject={subjects.find((item) => item.id === form.subject_id)?.name || form.subject_label || ''}
                curriculum={`${board} ${form.ib_programme || ''}`.trim()}
                questions={questions}
                settings={(form.blueprint?.question_bank_training as QuestionBankTrainingSettings) || { enabled: false }}
                onChange={(next) =>
                  setForm((prev) => ({
                    ...prev,
                    blueprint: { ...(prev.blueprint || {}), question_bank_training: next },
                  }))
                }
                onApplyDraft={(draft) => {
                  setQuestions((list) => [
                    ...list,
                    {
                      label: String(list.filter((item) => item.question_type !== 'section' && item.question_type !== 'content').length + 1),
                      prompt: draft.stem,
                      source: '',
                      image_data_url: '',
                      video_data_url: '',
                      geogebra_config: '',
                      reference_files: [],
                      question_type: 'short',
                      options: [],
                      marks: draft.marks,
                      criteria: [],
                      answer_key: draft.rubric.map((line) => `${line.code} (${line.marks}): ${line.text}`).join('\n'),
                      explanation: '',
                    },
                  ]);
                  showToast(`Draft question (${draft.marks} marks) added. Review it before saving.`, 'success');
                }}
              />
              <LockedExportDialog
                testId={String((form as any)?.id || 'unsaved-draft')}
                title={String((form as any)?.title || 'Untitled test')}
                subject={String((form as any)?.subject_label || '')}
                board={String((form as any)?.grade || (form as any)?.blueprint?.board || '')}
                grade={String((form as any)?.grade || '')}
                durationMinutes={Number((form as any)?.duration_minutes) || undefined}
                instructions={String((form as any)?.instructions || '')}
                questions={questions
                  .filter((question) => question.question_type !== 'section' && question.question_type !== 'content')
                  .map((question, index) => ({
                    id: String((question as any).id || `q${index + 1}`),
                    label: String(question.label || index + 1),
                    prompt: String(question.prompt || ''),
                    marks: Number(question.marks) || 0,
                    questionType: String(question.question_type || 'long'),
                    options: Array.isArray(question.options) ? question.options.map(String) : undefined,
                    source: String(question.source || ''),
                    stimulus: String((question as any).stimulus_text || ''),
                    imageDataUrl: String((question as any).image_data_url || ''),
                    answerKey: String((question as any).answer_key || ''),
                    explanation: String((question as any).explanation || ''),
                    criteria: (question as any).criteria,
                  }))}
                markscheme={questions
                  .map((question) => String((question as any).answer_key || ''))
                  .filter(Boolean)
                  .join('\n\n')}
                teacherNotes={String((form as any)?.teacher_notes || '')}
                settings={{
                  duration_minutes: (form as any)?.duration_minutes,
                  grade: (form as any)?.grade,
                  board: (form as any)?.blueprint?.board,
                }}
                metadata={{ subject: (form as any)?.subject_label, instructions: (form as any)?.instructions }}
              />
              <VersionHistoryDrawer
                assessmentId={String((form as any)?.id || 'unsaved-draft')}
                content={canonicalize({ form, questions, studio: studioStates, margin: marginThreads })}
                authorName="Teacher"
                flushToken={studioRevision}
                onRestore={(restored) => {
                  try {
                    const parsed = JSON.parse(restored);
                    if (parsed?.form) setForm(parsed.form);
                    if (Array.isArray(parsed?.questions)) setQuestions(parsed.questions);
                    if (parsed?.studio && typeof parsed.studio === 'object') {
                      const normalized = normalizeStudioStateMap(parsed.studio);
                      studioStatesRef.current = normalized;
                      setStudioStates(normalized);
                      writeSafeJson(defaultSafeStorage(), studioStorageKey, normalized, 1);
                    }
                    if (parsed?.margin && Array.isArray(parsed.margin.comments)) {
                      setMarginThreads({
                        assessmentId: marginAssessmentId,
                        comments: parsed.margin.comments,
                        updatedAtMs: Date.now(),
                      });
                    }
                  } catch {
                    // A malformed snapshot never replaces the live draft.
                  }
                }}
              />

              {lockQuestions && (
                <div className="locked-note">
                  <ShieldCheck size={14} /> Students have started this paper. Item text and marks are locked; access,
                  live monitoring, extra time, and grading remain active.
                </div>
              )}

              <TeaRubricPresetSelector
                selectedTemplateId={form.tea_rubric_preset_id}
                aiSupportLevel={(form.ai_support_level as TaskAiLevel) || 'hints_only'}
                activeQuestionLabel={
                  openQuestion >= 0 &&
                  questions[openQuestion] &&
                  questions[openQuestion].question_type !== 'section'
                    ? `Q${String(questions[openQuestion].label || openQuestion + 1).replace(/^q\s*/i, '')}`
                    : undefined
                }
                hasActiveQuestion={
                  openQuestion >= 0 &&
                  Boolean(questions[openQuestion]) &&
                  questions[openQuestion].question_type !== 'section'
                }
                disabled={lockQuestions}
                onSelectTemplateId={(id) => setForm((prev) => ({ ...prev, tea_rubric_preset_id: id }))}
                onChangeAiSupportLevel={(lvl) => {
                  setAiLevelManuallyPinned(true);
                  setForm((prev) => ({ ...prev, ai_support_level: lvl }));
                }}
                onLoadCriteriaToPaper={(template, recommendedAi) => {
                  setCriteriaTargets(templateToCriteriaTargets(template));
                  setUseCriteriaInAi(true);
                  setForm((prev) => ({
                    ...prev,
                    tea_rubric_preset_id: template.id,
                    ai_support_level: aiLevelManuallyPinned ? prev.ai_support_level : recommendedAi,
                  }));
                  showToast(
                    `Loaded "${template.title}" (${template.totalPoints} pts across ${template.traits.length} ${template.traits.length === 1 ? 'trait' : 'traits'}).`,
                    'success',
                  );
                }}
                onApplyToActiveQuestion={(template, syncMarks, recommendedAi) => {
                  const idx = openQuestion >= 0 && openQuestion < questions.length ? openQuestion : 0;
                  const targetQ = questions[idx];
                  if (!targetQ || lockQuestions) return;
                  const formatted = formatRubricForAnswerKey(template);
                  const existing = String(targetQ.answer_key || '').trim();
                  const patch: Record<string, any> = {
                    answer_key: existing ? `${existing}\n\n${formatted}` : formatted,
                  };
                  if (syncMarks && targetQ.question_type !== 'content' && targetQ.question_type !== 'section') {
                    patch.marks = template.totalPoints;
                  }
                  updateQuestion(idx, patch);
                  setForm((prev) => ({
                    ...prev,
                    tea_rubric_preset_id: template.id,
                    ai_support_level: aiLevelManuallyPinned ? prev.ai_support_level : recommendedAi,
                  }));
                  showToast(
                    `Loaded "${template.title}" into Q${targetQ.label || idx + 1}${syncMarks ? ` (${template.totalPoints} marks)` : ''}.`,
                    'success',
                  );
                }}
                onOpenFullLibrary={() => {
                  setRubricTargetIdx(openQuestion >= 0 && openQuestion < questions.length ? openQuestion : null);
                  setRubricLibraryOpen(true);
                }}
              />

              <TeksAlignmentChecker
                questions={questions}
                subjectLabel={form.subject_label || 'General'}
                gradeLabel={form.ib_programme || ''}
                teacherName={teacherName}
                blueprintTeks={(form.blueprint?.teks_alignment as TeksAlignmentBlueprintState) || null}
                disabled={lockQuestions}
                onUpdateBlueprintTeks={(nextTeks) =>
                  setForm((prev) => ({
                    ...prev,
                    blueprint: {
                      ...(prev.blueprint || {}),
                      teks_alignment: nextTeks,
                    },
                  }))
                }
                onRewriteQuestion={(qIdx, newPrompt, stdCode) => {
                  updateQuestion(qIdx, { prompt: newPrompt });
                  showToast(`Rewrote Q${questions[qIdx]?.label || qIdx + 1} to align with ${stdCode}.`, 'success');
                }}
              />

              {(() => {
                const { sections, activeSection, subtabs } = computeSectionQuestionSubtabs(
                  questions,
                  sectionFilterId === 'all'
                    ? extractPaperSections(questions).find((s) => s.itemIndices.includes(openQuestion))?.id
                    : sectionFilterId,
                );
                const activeSecIdx = sections.findIndex((s) => s.id === (sectionFilterId === 'all' ? 'all' : activeSection?.id));
                const showSectionsRow = sections.length > 1 || questions.some((q) => q.question_type === 'section');
                if (!showSectionsRow && subtabs.length <= 1) return null;
                return (
                  <div className="section-navigation-stack">
                    {showSectionsRow && (
                      <div className="section-tabs-bar" role="tablist" aria-label="Paper sections">
                        <div className="section-tabs-scroll">
                          <button
                            type="button"
                            role="tab"
                            aria-selected={sectionFilterId === 'all'}
                            className={'section-tab-btn ' + (sectionFilterId === 'all' ? 'active' : '')}
                            onClick={() => setSectionFilterId('all')}
                          >
                            All Items ({questions.length})
                          </button>
                          {sections.map((sec) => (
                            <button
                              type="button"
                              key={sec.id}
                              role="tab"
                              aria-selected={sectionFilterId === sec.id}
                              className={'section-tab-btn ' + (sectionFilterId === sec.id ? 'active' : '')}
                              onClick={() => {
                                setSectionFilterId(sec.id);
                                setOpenQuestion(sec.firstIndex);
                              }}
                            >
                              <strong>{sec.label}</strong>
                              {sec.gradableCount > 0 ? <small>{sec.gradableCount} Q · {sec.totalMarks}m</small> : null}
                            </button>
                          ))}
                        </div>
                        {sections.length > 1 && (
                          <div className="section-step-btns">
                            <button
                              type="button"
                              className="section-step-btn"
                              disabled={activeSecIdx <= 0}
                              onClick={() => {
                                const prev = sections[Math.max(0, activeSecIdx - 1)];
                                if (prev) {
                                  setSectionFilterId(prev.id);
                                  setOpenQuestion(prev.firstIndex);
                                }
                              }}
                            >
                              Prev Section
                            </button>
                            <button
                              type="button"
                              className="section-step-btn"
                              disabled={activeSecIdx >= sections.length - 1}
                              onClick={() => {
                                const next = sections[activeSecIdx < 0 ? 0 : Math.min(sections.length - 1, activeSecIdx + 1)];
                                if (next) {
                                  setSectionFilterId(next.id);
                                  setOpenQuestion(next.firstIndex);
                                }
                              }}
                            >
                              Next Section
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                    {subtabs.length > 0 && (
                      <div className="question-subtabs-bar" role="tablist" aria-label="Section question subtabs">
                        <span className="question-subtabs-label">
                          {activeSection?.label || 'Section'}:
                        </span>
                        <div className="question-subtabs-scroll">
                          {subtabs.map((sub) => {
                            const subDone = sub.gradable && isBuilderQuestionComplete(questions[sub.index]);
                            return (
                              <button
                                key={sub.id}
                                type="button"
                                role="tab"
                                aria-selected={openQuestion === sub.index}
                                className={
                                  'question-subtab-btn ' +
                                  (openQuestion === sub.index ? 'active ' : '') +
                                  (subDone ? 'is-complete' : '')
                                }
                                onClick={() => setOpenQuestion(sub.index)}
                              >
                                <span>{sub.shortLabel}</span>
                                {sub.gradable && <small>{sub.marks}m</small>}
                                {subDone && (
                                  <span className="pt-q-done-check" key={`sub-done-${sub.id}`} aria-hidden="true">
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
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="question-builder-list">
                {questions.map((question, index) => {
                  const sectionsList = extractPaperSections(questions);
                  const activeSectionObj =
                    sectionFilterId !== 'all' ? sectionsList.find((s) => s.id === sectionFilterId) : null;
                  if (activeSectionObj && !activeSectionObj.itemIndices.includes(index)) {
                    return null;
                  }
                  const hasSectionsInPaper = questions.some((q) => q.question_type === 'section');
                  const itemSection = sectionsList.find((s) => s.itemIndices.includes(index));
                  const isSection = question.question_type === 'section';
                  const isContent = question.question_type === 'content';
                  const isNestedChild = hasSectionsInPaper && !isSection && Boolean(itemSection);
                  const expanded = openQuestion === index;
                  const typeNames: Record<string, string> = {
                    section: 'Section header & TBA',
                    content: 'Text / content block',
                    long: 'Long answer',
                    short: 'Short answer',
                    fill_blank: 'Fill in the blank',
                    multiple_choice: 'Multiple choice',
                    multiple_select: 'Multiple select',
                    true_false: 'True / False',
                    numeric: 'Numeric answer',
                    geogebra_graph: 'GeoGebra interactive graph',
                    calculation_sci: 'Scientific calculation',
                    multimedia_response: 'Multimedia / file response',
                    socratic_interrogation: 'Socratic Interrogation (AI dialogue)',
                    structured: 'Structured multi-part',
                    data_analysis: 'Data / source analysis',
                    compare_contrast: 'Compare & contrast',
                    extended: 'Extended / criterion-graded',
                    proof: 'Proof / derivation',
                  };
                  const summary =
                    (question.prompt || '').trim().split('\n')[0] ||
                    (isSection
                      ? 'Add section heading'
                      : isContent
                        ? 'Add content or attach an image'
                        : 'Add question text');

                  const rollup = computeRolledUpQuestionMarks(questions, index);
                  const youtubeParsed = parseYouTubeEmbed(
                    question.youtube_url || '',
                    question.youtube_start || 0,
                    question.youtube_end || 0,
                  );
                  const decisionState = decisionByIndex[index];
                  const isSubpart = Boolean(question.parent_id);

                  const blockRole = getContentRole(question);
                  const roleTitle =
                    blockRole === 'section'
                      ? 'Section'
                      : blockRole === 'instruction'
                        ? 'Instructions'
                        : blockRole === 'text'
                          ? 'Text / Source'
                          : 'Question';
                  const itemDeleteLabel =
                    blockRole === 'section'
                      ? `Delete section '${question.label || index + 1}'`
                      : blockRole === 'instruction'
                        ? `Delete instruction block ${index + 1}`
                        : blockRole === 'text'
                          ? `Delete text block ${index + 1}`
                          : `Delete question '${question.label || index + 1}'`;
                  const marginQuestionId = String(question.id || question.client_id || `q-${index}`);

                  return (
                    <article
                      className={
                        'question-editor ' +
                        (blockRole === 'section'
                          ? 'is-section-card '
                          : blockRole === 'instruction'
                            ? 'is-content-card is-instruction-card '
                            : blockRole === 'text'
                              ? 'is-content-card is-text-card '
                              : 'is-question-card ') +
                        (isNestedChild ? 'is-section-child ' : '') +
                        (isSubpart ? 'is-subpart-card ' : '') +
                        (expanded ? 'expanded' : '')
                      }
                      key={question.id || question.client_id || 'new-' + index}
                    >
                      <div className="question-summary-row">
                        <button
                          type="button"
                          className="question-summary"
                          aria-expanded={expanded}
                          onClick={() => setOpenQuestion(expanded ? -1 : index)}
                        >
                          <span className="question-index">
                            {isSection ? <Heading2 size={15} /> : blockRole === 'instruction' ? <FileText size={15} /> : isContent ? <Text size={15} /> : question.label || index + 1}
                          </span>
                          <span className="question-summary-copy">
                            <span className={`block-role-kicker role-${blockRole}`}>
                              {roleTitle}
                              {isSection && itemSection ? ` · ${itemSection.gradableCount} Qs · ${itemSection.totalMarks} marks` : ''}
                              {!isSection && isContent ? ' · Non-graded block' : ''}
                              {!isSection &&
                                !isContent &&
                                Boolean(question.prompt?.trim()) &&
                                (Boolean(question.answer_key?.trim()) || Number(question.marks || 0) > 0) && (
                                  <span
                                    className="pt-q-done-check"
                                    aria-label="Question complete"
                                    title="Question ready"
                                  >
                                    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                      <path
                                        className="pt-check-path"
                                        d="M3.5 8.4l3 3 6-6.2"
                                        stroke="currentColor"
                                        strokeWidth="2.1"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                      />
                                    </svg>
                                  </span>
                                )}
                            </span>
                            <strong>
                              {isSection
                                ? question.label || 'Section'
                                : blockRole === 'instruction'
                                  ? question.label || 'Instructions'
                                  : isContent
                                    ? question.label || 'Reading Text / Source'
                                    : `${isSubpart ? 'Subpart' : 'Question'} ${question.label || index + 1}`}
                            </strong>
                            <span>
                              <MathText text={summary} />
                            </span>
                            {isSection && question.source?.trim() && (
                              <span className="section-tba-preview">
                                <strong>TBA:</strong> {question.source}
                              </span>
                            )}
                            <small>
                              {isContent ? (blockRole === 'instruction' ? 'Instruction block' : 'Reading text / stimulus') : typeNames[question.question_type] || 'Long answer'}
                              {!isSection && !isContent
                                ? rollup.childCount > 0
                                  ? ` · Own ${question.marks || 0}m (Total w/ subparts: ${rollup.rolledUpMarks}m)`
                                  : ` · ${question.marks || 0} marks`
                                : ''}
                              {question.standard_code ? ` · ${question.standard_code}` : ''}
                              {Number(question.estimated_minutes) > 0 ? ` · ~${question.estimated_minutes}m` : ''}
                              {question.criteria?.length ? ` · ${question.criteria.length} criteria` : ''}
                              {question.image_data_url ? ' · Diagram attached' : ''}
                              {question.image_data_url && question.media_caption ? ' · AI analysis ready' : ''}
                              {youtubeParsed ? ' · YouTube' : ''}
                              {question.graph_config ? ' · Live Plot' : ''}
                              {question.proof_mode ? ' · Proof Mode' : ''}
                            </small>
                          </span>
                          <ChevronDown className={expanded ? 'summary-chevron open' : 'summary-chevron'} size={17} />
                        </button>
                        {!lockQuestions && (
                          <button
                            type="button"
                            className="icon-button danger-ink question-card-delete-btn"
                            onClick={() => requestRemoveQuestion(index)}
                            title={itemDeleteLabel}
                            aria-label={itemDeleteLabel}
                          >
                            <Trash2 size={15} />
                            <span className="delete-btn-text">Delete</span>
                          </button>
                        )}
                      </div>

                      {expanded && (
                        <fieldset disabled={lockQuestions} className="question-editor-body">
                          {!isSection && !isContent && (
                            <MarginCoPilot
                              assessmentId={marginAssessmentId}
                              questionId={marginQuestionId}
                              question={question}
                              comments={marginThreads.comments.filter((comment) => comment.questionId === marginQuestionId)}
                              authorName="Teacher"
                              onChangeComments={(next) =>
                                setMarginThreads((prev) => ({
                                  ...prev,
                                  comments: [
                                    ...prev.comments.filter((comment) => comment.questionId !== marginQuestionId),
                                    ...next,
                                  ],
                                  updatedAtMs: Date.now(),
                                }))
                              }
                              onApplySuggestion={(patch, label) => {
                                updateQuestion(index, { [patch.field]: patch.value });
                                showToast(label, 'success');
                              }}
                            />
                          )}
                          <div className="question-editor-top">
                            <Field label={isSection ? 'Section tag' : isContent ? 'Optional heading' : 'Question number'}>
                              <input
                                value={question.label || ''}
                                onChange={(e) => updateQuestion(index, { label: e.target.value })}
                                placeholder={isSection ? 'Section A' : isContent ? 'Optional' : String(index + 1)}
                              />
                            </Field>
                            <Field label="Item type">
                              <select
                                value={question.question_type || 'long'}
                                onChange={(e) => {
                                  const nextType = e.target.value;
                                  const isNonGradable = nextType === 'section' || nextType === 'content';
                                  const defaults = defaultsForTypeSwitch(nextType, Number(question.marks) || 0);
                                  updateQuestion(index, {
                                    question_type: nextType,
                                    marks: isNonGradable ? 0 : defaults.marks,
                                    criteria: isNonGradable ? [] : question.criteria || [],
                                    ...(defaults.commandTerm ? { bloom_level: defaults.commandTerm } : {}),
                                  });
                                }}
                              >
                                <option value="section">Section divider / heading</option>
                                <option value="content">Text / Content block</option>
                                <option value="long">Long answer</option>
                                <option value="short">Short Response</option>
                                <option value="multiple_choice">MCQ</option>
                                <option value="structured">Structured Multi-Part</option>
                                <option value="data_analysis">Data / Source Analysis</option>
                                <option value="compare_contrast">Compare &amp; Contrast</option>
                                <option value="extended">Extended Essay / Criterion-Graded</option>
                                <option value="proof">Proof / Derivation</option>
                                <option value="true_false">True / False (must justify)</option>
                                <option value="fill_blank">Fill in the blank</option>
                                <option value="multiple_select">Multiple select</option>
                                <option value="numeric">Numeric answer</option>
                                <option value="calculation_sci">Scientific calculation</option>
                                <option value="geogebra_graph">GeoGebra interactive graph</option>
                                <option value="multimedia_response">Multimedia / video response</option>
                                <option value="socratic_interrogation">Socratic Interrogation (AI dialogue)</option>
                              </select>
                              {profileForQuestionType(question.question_type) && (() => {
                                const profile = profileForQuestionType(question.question_type)!;
                                return (
                                  <small className="muted small-note">
                                    {profile.label} · target {profile.wordMin}–{profile.wordMax} words · {profile.rubricSteps} rubric steps ·{' '}
                                    {profile.answerFormat.replace(/-/g, ' ')} answer box
                                  </small>
                                );
                              })()}
                            </Field>
                            {!isSection && !isContent && (
                              <QuestionStudioPanel
                                question={question}
                                index={index}
                                subject={String((form as any)?.subject_label || (form as any)?.subject || 'General')}
                                curriculum={String(
                                  (form as any)?.curriculum || (form as any)?.ib_programme || (form as any)?.board || 'General',
                                )}
                                state={studioStateFor(question, index)}
                                onStateChange={(next) => commitStudioState(questionStudioKey(question, index), next)}
                                onQuestionPatch={(patch) => updateQuestion(index, patch)}
                                onGenerate={handleStudioGenerate}
                                onVersionFlush={() => setStudioRevision((revision) => revision + 1)}
                              />
                            )}
                            {!isSection && !isContent ? (
                              <div className="question-marks">
                                {question.criteria?.length ? (
                                  <>
                                    <span>Allocated</span>
                                    <strong>{question.marks} marks</strong>
                                  </>
                                ) : (
                                  <Field label="Marks">
                                    <input
                                      type="number"
                                      min={0}
                                      step={0.5}
                                      value={question.marks}
                                      onChange={(e) => updateQuestion(index, { marks: Number(e.target.value) })}
                                    />
                                  </Field>
                                )}
                              </div>
                            ) : (
                              <div className="question-marks">
                                <span>Marks</span>
                                <strong>—</strong>
                              </div>
                            )}
                            <div className="reorder-actions">
                              {!isSection && !isContent && (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  onClick={() => addSubpart(index, isSubpart ? 'roman' : 'alpha')}
                                  title="Add nested subpart (1.1a, 1.1b or (i), (ii))"
                                >
                                  <Plus size={13} /> Subpart
                                </Button>
                              )}
                              <Button
                                type="button"
                                variant="secondary"
                                onClick={() => insertStimulusBlockAfter(index)}
                                title="Insert a stimulus / source block right after this item (mid-section)"
                              >
                                <FileText size={13} /> Stimulus
                              </Button>
                              <button
                                type="button"
                                className="icon-button"
                                onClick={() => moveQuestion(index, -1)}
                                disabled={index === 0}
                                title="Move up"
                                aria-label={'Move item ' + (index + 1) + ' up'}
                              >
                                <ArrowUp size={15} />
                              </button>
                              <button
                                type="button"
                                className="icon-button"
                                onClick={() => moveQuestion(index, 1)}
                                disabled={index === questions.length - 1}
                                title="Move down"
                                aria-label={'Move item ' + (index + 1) + ' down'}
                              >
                                <ArrowDown size={15} />
                              </button>
                              <button
                                type="button"
                                className="icon-button"
                                onClick={() => duplicateQuestion(index)}
                                title="Duplicate"
                                aria-label={'Duplicate item ' + (index + 1)}
                              >
                                <Copy size={15} />
                              </button>
                              <button
                                type="button"
                                className="icon-button danger-ink"
                                onClick={() => requestRemoveQuestion(index)}
                                title="Delete item"
                                aria-label={itemDeleteLabel}
                              >
                                <Trash2 size={15} />
                              </button>
                            </div>
                          </div>

                          {isSubpart && (
                            <div className="subpart-meta-bar">
                              <span>Nested Subpart</span>
                              <select
                                aria-label="Subpart numbering style"
                                value={question.subpart_style || 'alpha'}
                                onChange={(e) =>
                                  setQuestions((list) =>
                                    computeHierarchicalQuestionLabels(
                                      list.map((it, i) => (i === index ? { ...it, subpart_style: e.target.value } : it)),
                                      { preserveCustomNonNumeric: true },
                                    ),
                                  )
                                }
                              >
                                <option value="alpha">Letters (a, b, c)</option>
                                <option value="roman">Roman (i, ii, iii)</option>
                              </select>
                              <Button
                                type="button"
                                variant="quiet"
                                onClick={() =>
                                  setQuestions((list) =>
                                    computeHierarchicalQuestionLabels(
                                      list.map((it, i) => (i === index ? { ...it, parent_id: null } : it)),
                                      { preserveCustomNonNumeric: true },
                                    ),
                                  )
                                }
                              >
                                Unnest to main question
                              </Button>
                            </div>
                          )}

                          <div className="question-format-toolbar-row">
                            <CommandTermToolbar
                              mathOpen={Boolean(mathToolsOpen[index])}
                              onToggleMath={() => setMathToolsOpen((prev) => ({ ...prev, [index]: !prev[index] }))}
                              onInsert={(snippet) =>
                                updateQuestion(index, {
                                  prompt: question.prompt ? `${question.prompt} ${snippet}` : snippet,
                                })
                              }
                            />
                            <div className="question-table-insert-group">
                              <Button
                                type="button"
                                variant="quiet"
                                onClick={() =>
                                  updateQuestion(index, {
                                    prompt: appendFormattedTable(question.prompt || '', 2, 3),
                                  })
                                }
                                title="Insert directly editable formatted table"
                              >
                                <Table2 size={13} /> Insert Table
                              </Button>
                              {!isSection && (
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={Boolean(diagramAnalyzerEnabled[index])}
                                  className={
                                    'diagram-analyzer-toggle-btn ' +
                                    (diagramAnalyzerEnabled[index] ? 'is-on' : '')
                                  }
                                  onClick={() =>
                                    setDiagramAnalyzerEnabled((prev) => ({
                                      ...prev,
                                      [index]: !prev[index],
                                    }))
                                  }
                                  title="Toggle AI Vision Diagram Analyzer to extract text, labels, and schematic structures from uploaded images"
                                >
                                  <ScanEye size={13} />
                                  <span>Diagram Analyzer</span>
                                  <span className="diagram-toggle-track" aria-hidden="true">
                                    <span className="diagram-toggle-thumb" />
                                  </span>
                                </button>
                              )}
                              <Button
                                type="button"
                                variant="quiet"
                                onClick={() => setMathGuideOpen(true)}
                                title="Open Math & Table Formatting Guide"
                              >
                                <HelpCircle size={13} /> Guide
                              </Button>
                            </div>
                          </div>
                          {mathToolsOpen[index] && (
                            <MathToolbar
                              compact={false}
                              onInsert={(snippet) =>
                                updateQuestion(index, {
                                  prompt: question.prompt ? `${question.prompt} ${snippet}` : snippet,
                                })
                              }
                            />
                          )}
                          {!isSection && diagramAnalyzerEnabled[index] && (
                            <DiagramAnalyzerPanel
                              imageDataUrl={question.image_data_url}
                              subject={subjects.find((s) => s.id === form.subject_id)?.name || form.subject_label || 'General'}
                              questionPrompt={question.prompt || ''}
                              busy={diagramAnalyzeBusyIdx === index}
                              analysis={diagramAnalysisResults[index] || null}
                              preferences={diagramPrefs}
                              prefsChangedSinceAnalysis={
                                Boolean(diagramAnalysisPrefSig[index]) &&
                                diagramAnalysisPrefSig[index] !==
                                  `${diagramPrefs.labelFormat}|${diagramPrefs.detailLevel}|${diagramPrefs.extractOcrText}|${diagramPrefs.extractLabels}|${diagramPrefs.extractSchematic}|${diagramPrefs.includeStudyTips}`
                              }
                              onOpenPreferences={() => setDiagramPrefsOpen(true)}
                              onUploadFile={(file) => void uploadImageFileToQuestion(index, file)}
                              onRunAnalysis={() => void analyzeDiagramAt(index)}
                              onInsertIntoEditor={(md) => {
                                const current = String(question.prompt || '').trim();
                                updateQuestion(index, {
                                  prompt: current ? `${current}\n\n${md}` : md,
                                });
                                showToast('Inserted structured diagram blocks into editor.', 'success');
                              }}
                              onInsertAsTextBlock={(md, diagramType) =>
                                insertStructuredDiagramTextBlock(index, md, diagramType)
                              }
                              onInsertIntoSource={
                                !isContent
                                  ? (md) => {
                                      const current = String(question.source || '').trim();
                                      updateQuestion(index, {
                                        source: current ? `${current}\n\n${md}` : md,
                                      });
                                      showToast('Added diagram extraction to supporting text.', 'success');
                                    }
                                  : undefined
                              }
                            />
                          )}

                          {isSection ? (
                            <>
                              <Field label="Section heading">
                                <input
                                  value={question.prompt}
                                  onChange={(e) => updateQuestion(index, { prompt: e.target.value })}
                                  placeholder="e.g. Part A — Data Response & Stimulus Analysis"
                                />
                              </Field>
                              {hasMathNotation(question.prompt) && (
                                <div className="math-live-preview">
                                  <span>Math Preview:</span>
                                  <div>
                                    <MathText text={question.prompt} />
                                  </div>
                                </div>
                              )}
                              <Field label="Section TBA / timing &amp; instructions">
                                <textarea
                                  rows={2}
                                  value={question.source || ''}
                                  onChange={(e) => updateQuestion(index, { source: e.target.value })}
                                  placeholder="TBA details, suggested timing, or shared passage/directions inherited by all questions in this section…"
                                />
                              </Field>
                              <div className="question-studio-toggles">
                                <Toggle
                                  label="Pin section stimulus across all questions in this section (split sticky view)"
                                  checked={Boolean(question.split_stimulus)}
                                  onChange={(v) => updateQuestion(index, { split_stimulus: v })}
                                />
                              </div>
                              <YouTubeMediaPicker
                                youtubeUrl={question.youtube_url || ''}
                                youtubeStart={Number(question.youtube_start || 0)}
                                youtubeEnd={Number(question.youtube_end || 0)}
                                defaultSearchTopic={question.prompt || form.topic || ''}
                                onChangeUrl={(nextUrl) => updateQuestion(index, { youtube_url: nextUrl })}
                                onChangeStart={(sec) => updateQuestion(index, { youtube_start: sec })}
                                onChangeEnd={(sec) => updateQuestion(index, { youtube_end: sec })}
                              />
                            </>
                          ) : isContent ? (
                            <>
                              <Field label="Content text">
                                <RichContentEditor
                                  rows={5}
                                  value={question.prompt || ''}
                                  onChange={(next) => updateQuestion(index, { prompt: next })}
                                  placeholder="Type or paste reading passages, case studies, instructions, or datasets. Click Insert Table to edit formatted tables inline."
                                  showInsertTableChip
                                />
                              </Field>
                              <div className="question-studio-toggles">
                                <Toggle
                                  label="Pin content block across section questions (sticky left pane)"
                                  checked={Boolean(question.split_stimulus)}
                                  onChange={(v) => updateQuestion(index, { split_stimulus: v })}
                                />
                              </div>
                              <YouTubeMediaPicker
                                youtubeUrl={question.youtube_url || ''}
                                youtubeStart={Number(question.youtube_start || 0)}
                                youtubeEnd={Number(question.youtube_end || 0)}
                                defaultSearchTopic={form.topic || question.label || ''}
                                onChangeUrl={(nextUrl) => updateQuestion(index, { youtube_url: nextUrl })}
                                onChangeStart={(sec) => updateQuestion(index, { youtube_start: sec })}
                                onChangeEnd={(sec) => updateQuestion(index, { youtube_end: sec })}
                              />
                              <div
                                className="question-media-field"
                                tabIndex={0}
                                onPaste={(e) => void handleQuestionPaste(index, e)}
                              >
                                <div className="question-media-drop-hint">
                                  Drop or press Ctrl+V to paste an image/video stimulus here.
                                </div>
                                <div className="question-media-bar">
                                  <label className="button secondary media-upload-btn">
                                    <ImagePlus size={14} />
                                    {question.image_data_url ? 'Replace image / diagram' : 'Attach image / diagram'}
                                    <input
                                      type="file"
                                      accept="image/*"
                                      onChange={(e) => handleQuestionImageUpload(index, e)}
                                    />
                                  </label>
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    disabled={diagramBusyIdx === index}
                                    onClick={() => generateQuestionSvgDiagram(index)}
                                  >
                                    <Sparkles size={14} />
                                    {diagramBusyIdx === index ? 'Generating SVG…' : 'Generate SVG Diagram (AI)'}
                                  </Button>
                                  <label className="button secondary media-upload-btn">
                                    <Video size={14} />
                                    {question.video_data_url ? 'Replace video clip' : 'Attach video (<6MB)'}
                                    <input
                                      type="file"
                                      accept="video/*"
                                      onChange={(e) => handleQuestionVideoUpload(index, e)}
                                    />
                                  </label>
                                  {question.image_data_url && (
                                    <>
                                      <Button
                                        type="button"
                                        variant="secondary"
                                        onClick={() =>
                                          updateQuestion(index, {
                                            image_data_url: generateSvgDiagramSvg(
                                              question.prompt || form.topic || 'Concept',
                                              index + Math.floor(Math.random() * 5) + 1,
                                            ),
                                          })
                                        }
                                      >
                                        <RefreshCw size={13} /> Regenerate Diagram
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="quiet"
                                        onClick={() => updateQuestion(index, { image_data_url: '' })}
                                      >
                                        Remove image
                                      </Button>
                                    </>
                                  )}
                                  {question.video_data_url && (
                                    <Button
                                      type="button"
                                      variant="quiet"
                                      onClick={() => updateQuestion(index, { video_data_url: '' })}
                                    >
                                      Remove video
                                    </Button>
                                  )}
                                </div>
                                {question.image_data_url && (
                                  <div className="question-media-preview">
                                    <img
                                      src={question.image_data_url}
                                      alt={question.label || 'Content block attachment'}
                                    />
                                    <AutoAnalyzeDiagramCard
                                      imageDataUrl={question.image_data_url}
                                      subject={subjects.find((s) => s.id === form.subject_id)?.name || form.subject_label || 'General'}
                                      questionPrompt={question.prompt || ''}
                                      targetMarks={Number(question.max_points || question.points || 4)}
                                      captionValue={question.media_caption || ''}
                                      onChangeCaption={(next) => updateQuestion(index, { media_caption: next })}
                                      onRunLegacyDeepExtract={() => void analyzeDiagramAt(index)}
                                      legacyBusy={diagramAnalyzeBusyIdx === index}
                                      onApplyToQuestion={({ caption, appendPrompt }) => {
                                        const patch: Record<string, any> = {};
                                        if (caption !== undefined) patch.media_caption = caption;
                                        if (appendPrompt) {
                                          const cur = String(question.prompt || '').trim();
                                          patch.prompt = cur ? `${cur}\n\n${appendPrompt}` : appendPrompt;
                                        }
                                        updateQuestion(index, patch);
                                        showToast('Saved verified diagram analysis to content block.', 'success');
                                      }}
                                    />
                                  </div>
                                )}
                                {question.video_data_url && (
                                  <div className="question-media-preview">
                                    <video controls className="builder-video-preview" src={question.video_data_url} />
                                  </div>
                                )}
                              </div>
                            </>
                          ) : (
                            <>
                              <Field label="Question text">
                                <RichContentEditor
                                  rows={3}
                                  value={question.prompt || ''}
                                  onChange={(next) => updateQuestion(index, { prompt: next })}
                                  placeholder="Write the question students will answer. Click Insert Table for live formatted tables, or use $x^2$ for math."
                                />
                              </Field>
                              <Field label="Supporting text or excerpt (optional)">
                                <RichContentEditor
                                  rows={2}
                                  compact
                                  value={question.source || ''}
                                  onChange={(next) => updateQuestion(index, { source: next })}
                                  placeholder="Optional context, excerpt, or data table accompanying this question."
                                  showInsertTableChip
                                />
                              </Field>

                              <div className="question-studio-toggles">
                                <Toggle
                                  label="Pin as Left Split Stimulus"
                                  checked={Boolean(question.split_stimulus)}
                                  onChange={(v) => updateQuestion(index, { split_stimulus: v })}
                                />
                                <Toggle
                                  label="Proof Scratchpad Mode (step justifications)"
                                  checked={Boolean(question.proof_mode)}
                                  onChange={(v) => updateQuestion(index, { proof_mode: v })}
                                />
                                <Field label="Cognitive Level">
                                  <select
                                    value={question.bloom_level || 'Apply'}
                                    onChange={(e) => updateQuestion(index, { bloom_level: e.target.value })}
                                  >
                                    <option value="Recall">Recall / Define</option>
                                    <option value="Understand">Understand</option>
                                    <option value="Apply">Apply</option>
                                    <option value="Analyse">Analyse</option>
                                    <option value="Evaluate">Evaluate</option>
                                    <option value="Create">Create / Prove</option>
                                  </select>
                                </Field>
                                <div className="question-meta-tag-row">
                                  <Field label="Standard / TEKS Tag">
                                    <input
                                      value={question.standard_code || ''}
                                      onChange={(e) => updateQuestion(index, { standard_code: e.target.value })}
                                      placeholder="e.g. TEKS §110.36(b)(5)(C)"
                                    />
                                  </Field>
                                  <Field label="Est. Solve Time (min)">
                                    <input
                                      type="number"
                                      min={0}
                                      max={180}
                                      value={question.estimated_minutes || ''}
                                      onChange={(e) => updateQuestion(index, { estimated_minutes: e.target.value })}
                                      placeholder="e.g. 5"
                                    />
                                  </Field>
                                </div>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  onClick={() =>
                                    setGraphEditorOpen((prev) => ({
                                      ...prev,
                                      [index]: !(prev[index] ?? Boolean(question.graph_config)),
                                    }))
                                  }
                                >
                                  <LineChart size={14} />
                                  {question.graph_config ? 'Edit Live Graph' : 'Insert Live Graph'}
                                </Button>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  disabled={Boolean(decisionState?.busy)}
                                  onClick={() => runTrapAuditForQuestion(index)}
                                  title="Run calibrated Gemini Decision trap & ambiguity check"
                                >
                                  <ShieldCheck size={14} />
                                  {decisionState?.busy ? 'Auditing…' : 'Trap Audit (AI)'}
                                </Button>
                              </div>

                              {decisionState && (decisionState.answer || decisionState.error) && (
                                <div className={'trap-audit-banner ' + (decisionState.answer === 'Yes' ? 'warn' : 'ok')}>
                                  <strong>
                                    {decisionState.error
                                      ? 'Trap Audit Notice'
                                      : decisionState.answer === 'Yes'
                                        ? 'Potential Ambiguity or Trap Flagged'
                                        : 'Question Phrasing Looks Clear'}
                                  </strong>
                                  <span>{decisionState.error || decisionState.explanation}</span>
                                </div>
                              )}

                              {(graphEditorOpen[index] || Boolean(question.graph_config)) && (
                                <div className="question-graph-editor">
                                  <Field
                                    label="Interactive Function Plotter Expressions"
                                    hint="Enter formulas separated by semicolons, e.g. y = x^2 - 4x + 3; y = 2x - 1"
                                  >
                                    <input
                                      value={question.graph_config || ''}
                                      onChange={(e) => updateQuestion(index, { graph_config: e.target.value })}
                                      placeholder="e.g. y = x^2 - 3; y = sin(x)"
                                    />
                                  </Field>
                                  {question.graph_config && (
                                    <FunctionPlotter graphConfig={question.graph_config} height={210} compact />
                                  )}
                                </div>
                              )}

                              {question.question_type === 'geogebra_graph' && (
                                <Field
                                  label="GeoGebra Graph Prompt / Expressions (optional)"
                                  hint="Students get an interactive GeoGebra Classic grapher right alongside their response."
                                >
                                  <input
                                    value={question.geogebra_config || ''}
                                    onChange={(e) => updateQuestion(index, { geogebra_config: e.target.value })}
                                    placeholder="e.g. Plot y = x^2 - 4x + 3 and find vertex"
                                  />
                                </Field>
                              )}
                              <div
                                className={'question-media-field ' + (dragOverIdx === index ? 'drag-active' : '')}
                                onDragOver={(e) => {
                                  e.preventDefault();
                                  setDragOverIdx(index);
                                }}
                                onDragLeave={() => setDragOverIdx((cur) => (cur === index ? null : cur))}
                                onDrop={(e) => handleQuestionDrop(index, e)}
                                tabIndex={0}
                                onPaste={(e) => void handleQuestionPaste(index, e)}
                              >
                                <div className="question-media-drop-hint">
                                  Drag &amp; drop or Ctrl+V paste an image/video stimulus, generate with AI, or attach YouTube / PDF stimulus
                                </div>
                                <div className="question-media-bar">
                                  <label className="button secondary media-upload-btn">
                                    <ImagePlus size={14} />
                                    {question.image_data_url ? 'Replace diagram / image' : 'Attach diagram / image'}
                                    <input
                                      type="file"
                                      accept="image/*"
                                      onChange={(e) => handleQuestionImageUpload(index, e)}
                                    />
                                  </label>
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    disabled={diagramBusyIdx === index}
                                    onClick={() => generateQuestionSvgDiagram(index)}
                                  >
                                    <Sparkles size={14} />
                                    {diagramBusyIdx === index ? 'Generating SVG…' : 'Generate SVG Diagram (AI)'}
                                  </Button>
                                  <label className="button secondary media-upload-btn">
                                    <Video size={14} />
                                    {question.video_data_url ? 'Replace video clip' : 'Attach video (<6MB)'}
                                    <input
                                      type="file"
                                      accept="video/*"
                                      onChange={(e) => handleQuestionVideoUpload(index, e)}
                                    />
                                  </label>
                                  <label className="button secondary media-upload-btn">
                                    <FileText size={14} /> Attach PDF / file
                                    <input
                                      type="file"
                                      accept=".pdf,.txt,.csv,.md,.png,.jpg,.jpeg"
                                      onChange={(e) => handleQuestionRefUpload(index, e)}
                                    />
                                  </label>
                                  {question.image_data_url && (
                                    <>
                                      <Button
                                        type="button"
                                        variant="secondary"
                                        onClick={() =>
                                          updateQuestion(index, {
                                            image_data_url: generateSvgDiagramSvg(
                                              question.prompt || form.topic || 'Concept',
                                              index + Math.floor(Math.random() * 5) + 1,
                                            ),
                                          })
                                        }
                                      >
                                        <RefreshCw size={13} /> Regenerate Diagram
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="quiet"
                                        onClick={() => updateQuestion(index, { image_data_url: '', media_caption: '' })}
                                      >
                                        Remove image
                                      </Button>
                                    </>
                                  )}
                                  {question.video_data_url && (
                                    <Button
                                      type="button"
                                      variant="quiet"
                                      onClick={() => updateQuestion(index, { video_data_url: '' })}
                                    >
                                      Remove video
                                    </Button>
                                  )}
                                </div>
                                <YouTubeMediaPicker
                                  youtubeUrl={question.youtube_url || ''}
                                  youtubeStart={Number(question.youtube_start || 0)}
                                  youtubeEnd={Number(question.youtube_end || 0)}
                                  defaultSearchTopic={form.topic || question.prompt?.slice(0, 60) || ''}
                                  onChangeUrl={(nextUrl) => updateQuestion(index, { youtube_url: nextUrl })}
                                  onChangeStart={(sec) => updateQuestion(index, { youtube_start: sec })}
                                  onChangeEnd={(sec) => updateQuestion(index, { youtube_end: sec })}
                                />
                                {question.image_data_url && (
                                  <div className="question-media-preview">
                                    <img
                                      src={question.image_data_url}
                                      alt={question.media_caption || `Diagram for question ${question.label || index + 1}`}
                                    />
                                    <AutoAnalyzeDiagramCard
                                      imageDataUrl={question.image_data_url}
                                      subject={subjects.find((s) => s.id === form.subject_id)?.name || form.subject_label || 'General'}
                                      questionPrompt={question.prompt || ''}
                                      targetMarks={Number(question.max_points || question.points || 4)}
                                      captionValue={question.media_caption || ''}
                                      onChangeCaption={(next) => updateQuestion(index, { media_caption: next })}
                                      onRunLegacyDeepExtract={() => void analyzeDiagramAt(index)}
                                      legacyBusy={diagramAnalyzeBusyIdx === index}
                                      onApplyToQuestion={({ caption, appendPrompt, markScheme, marks }) => {
                                        const patch: Record<string, any> = {};
                                        if (caption !== undefined) patch.media_caption = caption;
                                        if (appendPrompt) {
                                          const cur = String(question.prompt || '').trim();
                                          patch.prompt = cur ? `${cur}\n\n${appendPrompt}` : appendPrompt;
                                        }
                                        if (markScheme) {
                                          const curKey = String(question.answer_key || '').trim();
                                          patch.answer_key = curKey ? `${curKey}\n\n${markScheme}` : markScheme;
                                        }
                                        if (marks && marks > 0 && !question.prompt?.trim()) {
                                          patch.max_points = marks;
                                        }
                                        updateQuestion(index, patch);
                                        showToast('Saved verified diagram analysis to question.', 'success');
                                      }}
                                    />
                                  </div>
                                )}
                                {question.video_data_url && (
                                  <div className="question-media-preview">
                                    <video controls className="builder-video-preview" src={question.video_data_url} />
                                  </div>
                                )}
                                {Array.isArray(question.reference_files) && question.reference_files.length > 0 && (
                                  <div className="ref-files-list">
                                    {question.reference_files.map((rf: ReferenceFileItem, rfIdx: number) => (
                                      <span className="ref-file-row" key={`${rf.name}-${rfIdx}`}>
                                        <FileText size={13} /> {rf.name}
                                        <button
                                          type="button"
                                          className="icon-button"
                                          aria-label={`Remove ${rf.name}`}
                                          onClick={() =>
                                            updateQuestion(index, {
                                              reference_files: question.reference_files.filter(
                                                (_: any, idx: number) => idx !== rfIdx,
                                              ),
                                            })
                                          }
                                        >
                                          ×
                                        </button>
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                              {['multiple_choice', 'multiple_select'].includes(question.question_type) && (
                                <Field label="Answer options" hint="Enter one option per line.">
                                  <textarea
                                    rows={3}
                                    value={(question.options || []).join('\n')}
                                    onChange={(e) =>
                                      updateQuestion(index, {
                                        options: e.target.value
                                          .split('\n')
                                          .map((part) => part.trim())
                                          .filter(Boolean),
                                      })
                                    }
                                    placeholder={'Option A\nOption B'}
                                  />
                                </Field>
                              )}
                              <Field
                                label="Answer guide"
                                hint="Kept out of the live question. Server uses it for objective grading & AI rubric evaluation."
                              >
                                <div className="answer-guide-toolbar">
                                  <Button
                                    type="button"
                                    variant="quiet"
                                    onClick={() => {
                                      setRubricTargetIdx(index);
                                      setRubricLibraryOpen(true);
                                    }}
                                  >
                                    <BookMarked size={13} /> Insert TEA Rubric Template
                                  </Button>
                                </div>
                                <textarea
                                  rows={2}
                                  value={question.answer_key || ''}
                                  onChange={(e) => updateQuestion(index, { answer_key: e.target.value })}
                                  placeholder="Correct option/number or key markscheme points (supports LaTeX $...$)."
                                />
                              </Field>
                              {hasMathNotation(question.answer_key) && (
                                <div className="math-live-preview">
                                  <span>Markscheme Math Preview:</span>
                                  <div>
                                    <MathText text={question.answer_key} />
                                  </div>
                                </div>
                              )}
                              <Field label="Explanation / self-check hint">
                                <textarea
                                  rows={2}
                                  value={question.explanation || ''}
                                  onChange={(e) => updateQuestion(index, { explanation: e.target.value })}
                                  placeholder="Optional explanation for post-submission review."
                                />
                              </Field>
                              <div className="question-criteria" data-testid={`question-criteria-panel-${index}`}>
                                <div className="question-criteria-quick-insert">
                                  <div className="qc-quick-head">
                                    <span className="qc-quick-title">
                                      <BookMarked size={13} /> Quick-insert TEA rubric preset
                                    </span>
                                    {selectedQuickRubric && (
                                      <span className="qc-quick-scale">
                                        {selectedQuickRubric.standardCode} · <strong>{selectedQuickRubric.totalPoints} pts</strong>
                                      </span>
                                    )}
                                  </div>
                                  <div className="qc-quick-controls">
                                    <select
                                      aria-label={`Quick-insert TEA rubric for Q${question.label || index + 1}`}
                                      disabled={lockQuestions}
                                      value={selectedQuickRubric?.id || ''}
                                      onChange={(e) =>
                                        setForm((prev) => ({ ...prev, tea_rubric_preset_id: e.target.value }))
                                      }
                                    >
                                      {customQuickRubrics.length > 0 && (
                                        <optgroup label="Your Custom Rubrics">
                                          {customQuickRubrics.map((tpl) => (
                                            <option key={tpl.id} value={tpl.id}>
                                              {tpl.title} ({tpl.totalPoints} pts)
                                            </option>
                                          ))}
                                        </optgroup>
                                      )}
                                      {rubricFrameworks.map((fw) => {
                                        const items = allRubricTemplates.filter(
                                          (t) => !t.isCustom && t.framework === fw,
                                        );
                                        if (!items.length) return null;
                                        return (
                                          <optgroup key={fw} label={fw}>
                                            {items.map((tpl) => (
                                              <option key={tpl.id} value={tpl.id}>
                                                {tpl.title} ({tpl.totalPoints} pts)
                                              </option>
                                            ))}
                                          </optgroup>
                                        );
                                      })}
                                    </select>
                                    <Button
                                      type="button"
                                      variant="secondary"
                                      disabled={lockQuestions || !selectedQuickRubric}
                                      data-testid={`q-criteria-quick-insert-${index}`}
                                      onClick={() => {
                                        if (!selectedQuickRubric) return;
                                        quickInsertRubricIntoQuestionCriteria(index, selectedQuickRubric);
                                      }}
                                    >
                                      {justQuickInsertedTarget === `q-${index}` ? (
                                        <span className="pt-inline-check-pop">
                                          <Check size={14} /> Inserted
                                        </span>
                                      ) : (
                                        <>
                                          <Layers size={13} /> Quick-insert rubric
                                        </>
                                      )}
                                    </Button>
                                    <label className="qc-quick-sync">
                                      <input
                                        type="checkbox"
                                        checked={quickInsertSyncMarks}
                                        disabled={lockQuestions}
                                        onChange={(e) => setQuickInsertSyncMarks(e.target.checked)}
                                      />
                                      <span>Sync {selectedQuickRubric?.totalPoints || 0}m</span>
                                    </label>
                                  </div>
                                </div>

                                {selectedCriteria.length > 0 ? (
                                  <>
                                    <div className="field-label" style={{ marginBottom: 6, marginTop: 10 }}>
                                      Criteria-wise points allocation
                                    </div>
                                    <div className="criteria-chip-picker">
                                      {selectedCriteria.map((item) => {
                                        const active = (question.criteria || []).some(
                                          (c: any) => c.criterion_id === item.id,
                                        );
                                        return (
                                          <button
                                            type="button"
                                            key={item.id}
                                            className={'criteria-chip-btn ' + (active ? 'selected' : '')}
                                            onClick={() => toggleCriterion(index, item)}
                                          >
                                            {item.name} (0–{item.max_level})
                                          </button>
                                        );
                                      })}
                                    </div>
                                    {question.criteria?.length > 0 && (
                                      <div className="allocation-list">
                                        {question.criteria.map((allocation: any) => {
                                          const criterion = selectedCriteria.find(
                                            (item) => item.id === allocation.criterion_id,
                                          );
                                          return (
                                            <Field
                                              key={allocation.criterion_id}
                                              label={(criterion?.name || 'Criterion') + ' marks'}
                                            >
                                              <input
                                                type="number"
                                                min={0}
                                                step={0.5}
                                                value={allocation.max_marks}
                                                onChange={(e) =>
                                                  updateAllocation(index, allocation.criterion_id, e.target.value)
                                                }
                                              />
                                            </Field>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </>
                                ) : (
                                  <p className="qc-quick-hint">
                                    Active paper criteria ({criteriaTargets.length}):{' '}
                                    {criteriaTargets.map((c) => `${c.name} (${c.maxMarks} pts)`).join(' · ') ||
                                      'None yet — quick-insert a TEA rubric above.'}
                                  </p>
                                )}
                              </div>
                            </>
                          )}
                        </fieldset>
                      )}
                    </article>
                  );
                })}
              </div>

              <div className="question-actions">
                <Button type="button" variant="secondary" onClick={() => addQuestion('long')} disabled={lockQuestions}>
                  <Plus size={15} /> Add question
                </Button>
                <Button type="button" variant="secondary" onClick={() => addQuestion('section')} disabled={lockQuestions}>
                  <Heading2 size={15} /> Add section
                </Button>
                <Button type="button" variant="secondary" onClick={() => addQuestion('content')} disabled={lockQuestions}>
                  <Text size={15} /> Add content block
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={generateAnswerGuides}
                  disabled={lockQuestions || aiBusy || !gradableQuestions.length}
                >
                  <Sparkles size={15} />
                  {aiBusy ? 'Drafting…' : 'Draft answer guides with Gemini'}
                </Button>
              </div>
            </main>

            {/* Right Collapsible AI Exam Architect & Scriber Rail */}
            {scriberOpen && (
              <aside className="studio-scriber-rail">
                <section className="section-card import-card ai-paper-maker">
                  <div className="import-head">
                    <div className="upload-icon ai-upload-icon">
                      <Sparkles size={18} />
                    </div>
                    <div>
                      <div className="eyebrow">AI EXAM ARCHITECT · ONLINE GROUNDED</div>
                      <h2>Build or scribe tough papers</h2>
                      <p>Create the hardest paper from scratch using live syllabus &amp; past-paper data, or scribe uploaded notes.</p>
                    </div>
                  </div>
                  {!practiceOnly && (
                    <div className="ib-architect-grid">
                      <Field label="Subject">
                        <select
                          aria-label="Architect Subject"
                          disabled={lockQuestions}
                          value={form.subject_id || ''}
                          onChange={(e) => {
                            setForm({ ...form, subject_id: e.target.value, sub_subject_id: '', topic_id: '' });
                            setSelectedResourceIds([]);
                          }}
                        >
                          <option value="">All Subjects</option>
                          {topSubjects.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Sub-subject">
                        <select
                          aria-label="Architect Sub-subject"
                          disabled={lockQuestions || !form.subject_id || !subSubjectOptions.length}
                          value={form.sub_subject_id || ''}
                          onChange={(e) => {
                            setForm({ ...form, sub_subject_id: e.target.value, topic_id: '' });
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
                          aria-label="Architect Topic"
                          disabled={lockQuestions || !form.sub_subject_id || !topicOptions.length}
                          value={form.topic_id || ''}
                          onChange={(e) => {
                            const nextTopicId = e.target.value;
                            const topicNode = topicOptions.find((t) => t.id === nextTopicId);
                            setForm({
                              ...form,
                              topic_id: nextTopicId,
                              topic: topicNode ? topicNode.name : form.topic,
                            });
                            setSelectedResourceIds([]);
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
                      <Field label="Curriculum Board">
                        <select
                          disabled={lockQuestions}
                          value={board}
                          onChange={(e) => setBoard(e.target.value as CurriculumBoard)}
                        >
                          {CURRICULUM_BOARDS.map((b) => (
                            <option key={b} value={b}>
                              {b === 'IB' ? 'IB (MYP / DP)' : b === 'Cambridge' ? 'Cambridge (IGCSE / A-Level)' : b === 'CBSE' ? 'CBSE (Class 10 / 12)' : 'Universal Strict'}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Programme / Level">
                        <select
                          disabled={lockQuestions}
                          value={form.ib_programme || 'MYP 4–5'}
                          onChange={(e) => setForm({ ...form, ib_programme: e.target.value })}
                        >
                          {IB_PROGRAMMES.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Difficulty & Rigor">
                        <select
                          disabled={lockQuestions}
                          value={difficulty}
                          onChange={(e) => setDifficulty(e.target.value as any)}
                        >
                          <option value="Standard">Standard</option>
                          <option value="Honors">Honors</option>
                          <option value="Rigorous">Rigorous</option>
                          <option value="crusher">School-Paper Crusher (Beyond-School Tough + Coach)</option>
                          <option value="toughest">Toughest from scratch (Challenge)</option>
                          <option value="rigorous">Rigorous exam standard</option>
                          <option value="balanced">Balanced progression</option>
                        </select>
                      </Field>
                      <Field label="Exam stakes">
                        <select
                          disabled={lockQuestions}
                          value={form.exam_stakes || 'FA'}
                          onChange={(e) => setForm({ ...form, exam_stakes: e.target.value })}
                        >
                          {IB_EXAM_STAKES.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Global Context (optional)">
                        <select
                          disabled={lockQuestions}
                          value={form.global_context || ''}
                          onChange={(e) => setForm({ ...form, global_context: e.target.value })}
                        >
                          <option value="">Select Global Context (optional)</option>
                          {IB_GLOBAL_CONTEXTS.map((ctx) => (
                            <option key={ctx} value={ctx}>
                              {ctx}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Topic / Chapter / Inquiry Focus">
                        <input
                          disabled={lockQuestions}
                          value={statementOfInquiry}
                          onChange={(e) => setStatementOfInquiry(e.target.value)}
                          placeholder="e.g. Calculus optimization, Macroeconomics, Electrochemistry…"
                        />
                      </Field>
                      <Field label="AI Authoring Style">
                        <select
                          disabled={lockQuestions}
                          value={authorMode}
                          onChange={(e) => setAuthorMode(e.target.value as any)}
                        >
                          <option value="standard">Standard Exam Paper</option>
                          <option value="apostol_proof">Apostol Proof &amp; Derivation</option>
                          <option value="ib_examiner">IB Criterion A–D Examiner</option>
                          <option value="socratic_counter">Socratic Counterexample</option>
                          <option value="trap_auditor">Trap &amp; Edge-Case Focus</option>
                        </select>
                      </Field>
                      <SessionModelPicker
                        id="builder-ai-model-select"
                        label="Generation model"
                        scopeHint="This session"
                        taskId="paper_creation"
                        role={practiceOnly ? 'student' : 'teacher'}
                        value={sessionModel}
                        onChange={setSessionModel}
                      />
                      <Toggle
                        label="Train from live online syllabus & past-paper data (Google Search)"
                        checked={useOnlineData}
                        onChange={setUseOnlineData}
                      />
                      <Toggle
                        label="Force my section & question structure (off = AI designs it)"
                        checked={includeSectionsInAi}
                        onChange={setIncludeSectionsInAi}
                      />
                    </div>
                  )}

                  {!practiceOnly && (
                    <div className="dyn-resource-context">
                      <div className="dyn-resource-head">
                        <strong>
                          Filtered Library Resources ({filteredResources.length}
                          {form.topic_id || form.sub_subject_id || form.subject_id
                            ? ` · ${formatSubjectBreadcrumb(subjects, form.topic_id || form.sub_subject_id || form.subject_id)}`
                            : ''}
                          )
                        </strong>
                        <span>
                          {selectedResourceIds.length ? `${selectedResourceIds.length} pinned` : 'Auto-context'}
                        </span>
                      </div>
                      {filteredResources.length > 0 && (
                        <div className="dyn-resource-chips">
                          {filteredResources.slice(0, 6).map((doc) => {
                            const checked = selectedResourceIds.includes(doc.id);
                            return (
                              <label key={doc.id} className={`dyn-resource-check ${checked ? 'checked' : ''}`}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={lockQuestions}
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
                  )}

                  {/* Flexible Rubric Criteria Allocation (Optional Points-Only vs Custom Points per Criterion) */}
                  <div className="dyn-criteria-box" style={{ marginTop: 10 }}>
                    <div className="dyn-criteria-header">
                      <label className="dyn-criteria-toggle">
                        <input
                          type="checkbox"
                          checked={useCriteriaInAi}
                          disabled={lockQuestions}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setUseCriteriaInAi(checked);
                            if (checked && criteriaTargets.length === 0) {
                              setCriteriaTargets(createDefaultCriterionTargets(3, board));
                            }
                          }}
                        />
                        <span>
                          {useCriteriaInAi
                            ? 'Use Rubric Criteria & Custom Points'
                            : 'Points-Only Mode (No Criteria)'}
                        </span>
                      </label>
                      {useCriteriaInAi && (
                        <div className="dyn-criteria-controls">
                          <label className="dyn-inline-num">
                            <span>Criteria</span>
                            <input
                              type="number"
                              min={0}
                              max={MAX_CRITERION_TARGETS}
                              step={1}
                              disabled={lockQuestions}
                              aria-label="Studio criteria count"
                              value={criteriaTargets.length}
                              onChange={(e) => {
                                const raw = Math.max(
                                  0,
                                  Math.min(MAX_CRITERION_TARGETS, Math.round(Number(e.target.value) || 0)),
                                );
                                setCriteriaTargets((prev) => resizeCriterionTargets(prev, raw, board));
                              }}
                            />
                          </label>
                          {selectedCriteria.length > 0 && (
                            <Button
                              type="button"
                              variant="secondary"
                              disabled={lockQuestions}
                              onClick={() =>
                                setCriteriaTargets(
                                  selectedCriteria.map((sc, idx) => ({
                                    slotId: `subcrit-${sc.id}-${idx}`,
                                    criterionId: sc.id,
                                    name: sc.name,
                                    maxMarks: Number(sc.max_level || 8),
                                    focus: String(sc.descriptor || ''),
                                  })),
                                )
                              }
                            >
                              Sync Subject Criteria ({selectedCriteria.length})
                            </Button>
                          )}
                          <span className="dyn-sec-marks">{criteriaTargetTotal} pts</span>
                        </div>
                      )}
                    </div>
                    <div className="criteria-quick-insert-bar" data-testid="criteria-panel-quick-insert">
                      <span className="criteria-qi-label">
                        <BookMarked size={12} /> Quick-insert TEA rubric
                      </span>
                      <div className="criteria-qi-row">
                        <select
                          aria-label="Criteria panel TEA rubric preset"
                          disabled={lockQuestions}
                          value={selectedQuickRubric?.id || ''}
                          onChange={(e) =>
                            setForm((prev) => ({ ...prev, tea_rubric_preset_id: e.target.value }))
                          }
                        >
                          {customQuickRubrics.length > 0 && (
                            <optgroup label="Your Custom Rubrics">
                              {customQuickRubrics.map((tpl) => (
                                <option key={tpl.id} value={tpl.id}>
                                  {tpl.title} ({tpl.totalPoints} pts)
                                </option>
                              ))}
                            </optgroup>
                          )}
                          {rubricFrameworks.map((fw) => {
                            const items = allRubricTemplates.filter((t) => !t.isCustom && t.framework === fw);
                            if (!items.length) return null;
                            return (
                              <optgroup key={fw} label={fw}>
                                {items.map((tpl) => (
                                  <option key={tpl.id} value={tpl.id}>
                                    {tpl.title} ({tpl.totalPoints} pts)
                                  </option>
                                ))}
                              </optgroup>
                            );
                          })}
                        </select>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={lockQuestions || !selectedQuickRubric}
                          data-testid="criteria-panel-quick-insert-btn"
                          onClick={() => {
                            if (!selectedQuickRubric) return;
                            quickInsertRubricIntoCriteriaPanel(selectedQuickRubric);
                          }}
                        >
                          {justQuickInsertedTarget === 'studio-criteria' ? (
                            <span className="pt-inline-check-pop">
                              <Check size={13} /> Inserted
                            </span>
                          ) : (
                            'Insert Criteria'
                          )}
                        </Button>
                      </div>
                    </div>
                    {useCriteriaInAi && criteriaTargets.length > 0 && (
                      <div className="dyn-criterion-rows">
                        {criteriaTargets.map((crit, cIdx) => (
                          <div key={crit.slotId} className="dyn-criterion-row">
                            <span className="dyn-q-label">C{cIdx + 1}</span>
                            <input
                              className="crit-name-input"
                              aria-label={`Studio criterion ${cIdx + 1} name`}
                              value={crit.name}
                              disabled={lockQuestions}
                              onChange={(e) =>
                                setCriteriaTargets((prev) =>
                                  updateCriterionTarget(prev, cIdx, { name: e.target.value }),
                                )
                              }
                            />
                            <label className="dyn-marks-input">
                              <span>Pts</span>
                              <input
                                type="number"
                                min={0}
                                step={0.5}
                                disabled={lockQuestions}
                                aria-label={`Studio criterion ${cIdx + 1} points`}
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
                              aria-label={`Remove studio criterion ${cIdx + 1}`}
                              disabled={lockQuestions}
                              onClick={() =>
                                setCriteriaTargets((prev) => prev.filter((_, idx) => idx !== cIdx))
                              }
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Raw Numeric Dynamic Section, Question & Mark Structure Blueprint */}
                  <div className="dyn-structure-box dyn-structure-rail">
                    <div className="dyn-structure-controls">
                      <Field label="Sections">
                        <input
                          type="number"
                          min={1}
                          step={1}
                          disabled={lockQuestions}
                          aria-label="Studio section count"
                          value={dynTotals.sectionCount}
                          onChange={(e) => {
                            const nextCount = Math.max(
                              1,
                              Math.min(MAX_DYNAMIC_SECTIONS, Math.round(Number(e.target.value) || 1)),
                            );
                            setDynSections((prev) => resizeSectionDrafts(prev, nextCount, 4));
                          }}
                        />
                      </Field>
                      <Field label="Total Questions">
                        <input
                          type="number"
                          min={dynTotals.sectionCount}
                          step={1}
                          disabled={lockQuestions}
                          aria-label="Studio total question count"
                          value={dynTotals.totalQuestions}
                          onChange={(e) => {
                            const nextTotal = Math.max(
                              dynTotals.sectionCount,
                              Math.min(
                                MAX_TOTAL_DYNAMIC_QUESTIONS,
                                Math.round(Number(e.target.value) || dynTotals.sectionCount),
                              ),
                            );
                            setDynSections((prev) => syncQuestionTotalAcrossSections(prev, nextTotal));
                          }}
                        />
                      </Field>
                      <div className="dyn-structure-summary">
                        <span>Live Totals</span>
                        <strong>
                          {dynTotals.sectionCount} sec · {dynTotals.totalQuestions} q · {dynTotals.totalMarks}m
                        </strong>
                      </div>
                    </div>

                    <div className="dyn-sections-list dyn-sections-compact">
                      {dynSections.map((sec, sIdx) => {
                        const secMarks = sec.questions.reduce((sum, q) => sum + Number(q.marks || 0), 0);
                        return (
                          <div key={sec.sectionId} className="dyn-section-card">
                            <div className="dyn-section-header">
                              <span className="dyn-sec-badge">S{sIdx + 1}</span>
                              <input
                                aria-label={`Studio section ${sIdx + 1} title`}
                                value={sec.title}
                                disabled={lockQuestions}
                                onChange={(e) =>
                                  setDynSections((prev) =>
                                    prev.map((item, idx) => (idx === sIdx ? { ...item, title: e.target.value } : item)),
                                  )
                                }
                              />
                              <label className="dyn-inline-num">
                                <span>Qs</span>
                                <input
                                  type="number"
                                  min={1}
                                  step={1}
                                  disabled={lockQuestions}
                                  aria-label={`Studio section ${sIdx + 1} questions`}
                                  value={sec.questions.length}
                                  onChange={(e) => {
                                    const nextQ = Math.max(
                                      1,
                                      Math.min(MAX_QUESTIONS_PER_SECTION, Math.round(Number(e.target.value) || 1)),
                                    );
                                    setDynSections((prev) => resizeSectionQuestions(prev, sIdx, nextQ));
                                  }}
                                />
                              </label>
                              <span className="dyn-sec-marks">{secMarks}m</span>
                            </div>
                            <div className="dyn-question-rows">
                              {sec.questions.map((q, qIdx) => (
                                <div key={q.slotId} className="dyn-question-row">
                                  <span className="dyn-q-label">{q.label}</span>
                                  <select
                                    aria-label={`Studio question ${q.label} type`}
                                    value={q.question_type}
                                    disabled={lockQuestions}
                                    onChange={(e) =>
                                      setDynSections((prev) =>
                                        updateDynamicQuestionSlot(prev, sIdx, qIdx, {
                                          question_type: e.target.value as DynamicQuestionType,
                                        }),
                                      )
                                    }
                                  >
                                    <option value="short">Short</option>
                                    <option value="long">Extended</option>
                                    <option value="multiple_choice">MCQ</option>
                                    <option value="structured">Structured</option>
                                    <option value="data_analysis">Data analysis</option>
                                    <option value="compare_contrast">Compare</option>
                                    <option value="extended">Criterion essay</option>
                                    <option value="proof">Proof</option>
                                    <option value="numeric">Numeric</option>
                                    <option value="calculation_sci">Sci Calc</option>
                                    <option value="fill_blank">Blank</option>
                                    <option value="true_false">T/F + justify</option>
                                  </select>
                                  <label className="dyn-marks-input">
                                    <span>Marks</span>
                                    <input
                                      type="number"
                                      min={0.5}
                                      max={200}
                                      step={0.5}
                                      disabled={lockQuestions}
                                      aria-label={`Studio marks for ${q.label}`}
                                      value={q.marks}
                                      onChange={(e) =>
                                        setDynSections((prev) =>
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

                    <Button
                      type="button"
                      variant="secondary"
                      disabled={lockQuestions}
                      onClick={applyDynamicStructureToCanvas}
                    >
                      <FilePlus2 size={14} /> Apply Structure to Canvas
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={lockQuestions}
                      onClick={inferStructureFromNotes}
                      title="Infer sections, question count and marks automatically from your notes and any marks you specified"
                      style={{ marginTop: 8 }}
                    >
                      <Sparkles size={14} /> Auto-infer from notes & marks
                    </Button>
                  </div>

                  <div className="ai-file-import-box">
                    <label className="file-pick-label">
                      <Upload size={15} />
                      {fileAnalyzerBusy
                        ? 'Analyzing with Gemini…'
                        : fileName
                          ? `Replace ${fileName}`
                          : 'Analyze PDF, Image, Word, Excel, or Slides'}
                      <input
                        type="file"
                        accept=".pdf,.docx,.xlsx,.xls,.pptx,.txt,.md,.csv,.png,.jpg,.jpeg,.webp"
                        disabled={lockQuestions || busy || aiBusy || fileAnalyzerBusy}
                        onChange={analyzeRichFile}
                      />
                    </label>
                    <Toggle
                      label="Auto-draw diagram from uploaded document"
                      checked={autoDiagramImport}
                      onChange={setAutoDiagramImport}
                    />
                  </div>
                  <label className="file-pick-label" style={{ marginTop: 6 }}>
                    <FileText size={14} /> Quick local text extract (.pdf/.docx/.txt)
                    <input
                      type="file"
                      accept=".pdf,.docx,.txt,.md,.csv"
                      disabled={lockQuestions || busy || aiBusy}
                      onChange={readPaperFile}
                    />
                  </label>
                  <MicTranscribeButton
                    label="Dictate paper or notes"
                    disabled={lockQuestions || busy || aiBusy}
                    onTranscript={(transcript) =>
                      setImportText((prev) => (prev.trim() ? prev.trim() + '\n' + transcript : transcript))
                    }
                  />
                  <textarea
                    ref={importTextareaRef}
                    disabled={lockQuestions}
                    value={importText}
                    onChange={(e) => setImportText(e.target.value)}
                    rows={5}
                    placeholder={
                      'Paste raw exam text, stimulus notes, or unit outcomes (optional when generating from scratch)…'
                    }
                  />
                  <div className="ai-media-stimulus-box">
                    <div className="ai-media-stimulus-head">
                      <div>
                        <strong>One-pass stimuli &amp; media</strong>
                        <span>
                          Paste a screenshot, drop an image/video, or add a YouTube link. AI builds the questions,
                          stimuli, figures, and verified video references together.
                        </span>
                      </div>
                      <span className="ai-media-badge">Ctrl+V supported</span>
                    </div>
                    <MediaStimulusUploader
                      imageUrl={aiStimulusImage}
                      videoUrl={aiStimulusVideo}
                      caption={aiStimulusCaption}
                      imageSize={aiStimulusSize}
                      isSectionStimulus={aiStimulusPinned}
                      onChangeImageUrl={setAiStimulusImage}
                      onChangeVideoUrl={setAiStimulusVideo}
                      onChangeCaption={setAiStimulusCaption}
                      onChangeImageSize={setAiStimulusSize}
                      onChangeIsSectionStimulus={setAiStimulusPinned}
                    />
                    <Toggle
                      label="Generate stimuli, SVG figures & verified YouTube references"
                      checked={includeGeneratedMedia}
                      onChange={setIncludeGeneratedMedia}
                    />
                  </div>
                  <div className="ai-maker-actions">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={importPaper}
                      disabled={lockQuestions || !importText.trim()}
                    >
                      <FilePlus2 size={15} /> Quick parse
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={scribePaper}
                      disabled={lockQuestions || aiBusy || importText.trim().length < 15}
                    >
                      <Sparkles size={15} />
                      {aiBusy ? 'Scribing…' : 'AI Smart Scribe'}
                    </Button>
                    <Button
                      type="button"
                      onClick={generatePaper}
                      disabled={
                        lockQuestions ||
                        aiBusy ||
                        (importText.trim().length < 15 &&
                          !form.global_context &&
                          !form.topic &&
                          !form.title &&
                          !form.subject_id &&
                          !form.sub_subject_id &&
                          !form.topic_id &&
                          filteredResources.length === 0 &&
                          !aiStimulusImage &&
                          !aiStimulusVideo &&
                          !statementOfInquiry.trim())
                      }
                      style={{ gridColumn: '1 / -1' }}
                    >
                      <Globe2 size={15} />
                      {aiBusy
                        ? useOnlineData
                          ? 'Researching Online Data & Building Paper…'
                          : 'Generating Paper…'
                        : difficulty === 'toughest'
                          ? `Generate Toughest ${board} Paper From Scratch`
                          : `Generate ${board} Exam Paper`}
                    </Button>
                  </div>
                  {aiWebSources.length > 0 && (
                    <div className="ai-grounding-sources">
                      <small>Online syllabus &amp; data references used:</small>
                      <div className="ai-grounding-chips">
                        {aiWebSources.map((src) => (
                          <a key={src.uri} href={src.uri} target="_blank" rel="noreferrer">
                            {src.title}
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              </aside>
            )}
          </div>
        )}

        {/* CELL 2: SETTINGS, CODE ACCESS & SAFE EXAM BROWSER LOCKDOWN */}
        {activeCell === 'settings' && (
          <div className="studio-cell-2">
            <SecurityVaultDrawer
              workspace={workspace}
              assessmentId={(form as any).id}
              assessmentTitle={form.title}
            />
            <section className="section-card">
              <div className="section-heading">
                <div>
                  <div className="eyebrow">PAPER DETAILS</div>
                  <h2>Subject, Timing &amp; Open Code Access</h2>
                  <p>Share the open access code so anyone can join and attempt across computers.</p>
                </div>
              </div>
              <div className="form-grid" style={{ marginTop: 14 }}>
                <Field label="Assessment title">
                  <input
                    required
                    disabled={lockQuestions}
                    value={form.title || ''}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    placeholder="e.g. MYP 4 Economics FA1"
                  />
                </Field>
                {practiceOnly ? (
                  <Field label="Subject">
                    <input
                      disabled={lockQuestions}
                      value={form.subject_label || ''}
                      onChange={(e) => setForm({ ...form, subject_label: e.target.value })}
                      placeholder="e.g. Mathematics"
                    />
                  </Field>
                ) : (
                  <>
                    <Field label="Subject">
                      <select
                        disabled={lockQuestions}
                        value={form.subject_id || ''}
                        onChange={(e) => {
                          const value = e.target.value;
                          if (value === '__new_subject__') {
                            setSubjectCreatorOpen(true);
                            return;
                          }
                          setForm({ ...form, subject_id: value, sub_subject_id: '', topic_id: '' });
                        }}
                      >
                        <option value="">Select a subject</option>
                        {topSubjects.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                        <option value="__new_subject__">+ Create new subject &amp; criteria…</option>
                      </select>
                    </Field>
                    {subjectCreatorOpen && (
                      <div
                        className="subject-creator-modal"
                        role="dialog"
                        aria-modal="true"
                        aria-label="Create subject and criteria"
                      >
                        <div className="subject-creator-card">
                          <div className="subject-creator-head">
                            <div>
                              <div className="eyebrow">SMART SUBJECT BUILDER</div>
                              <h3>Create a subject &amp; its criteria</h3>
                              <p className="muted" style={{ margin: 0, fontSize: 12 }}>
                                Add the subject, then let AI suggest criterion strands, command terms and max marks.
                              </p>
                            </div>
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label="Close subject creator"
                              onClick={() => setSubjectCreatorOpen(false)}
                            >
                              <X size={16} />
                            </button>
                          </div>
                          <SubjectManager
                            workspace={workspace}
                            subjects={mergedCreatorSubjects}
                            criteria={mergedCreatorCriteria}
                            onChanged={() => void refreshCreatorData()}
                          />
                        </div>
                      </div>
                    )}
                    <Field label="Sub-subject">
                      <select
                        disabled={lockQuestions || !form.subject_id || !subSubjectOptions.length}
                        value={form.sub_subject_id || ''}
                        onChange={(e) =>
                          setForm({ ...form, sub_subject_id: e.target.value, topic_id: '' })
                        }
                      >
                        <option value="">All sub-subjects</option>
                        {subSubjectOptions.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Topic">
                      <select
                        disabled={lockQuestions || !form.sub_subject_id || !topicOptions.length}
                        value={form.topic_id || ''}
                        onChange={(e) => {
                          const nextTopicId = e.target.value;
                          const topicNode = topicOptions.find((t) => t.id === nextTopicId);
                          setForm({
                            ...form,
                            topic_id: nextTopicId,
                            topic: topicNode ? topicNode.name : form.topic,
                          });
                        }}
                      >
                        <option value="">All topics</option>
                        {topicOptions.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </>
                )}
                <Field label="Unit or topic">
                  <input
                    disabled={lockQuestions}
                    value={form.topic || ''}
                    onChange={(e) => setForm({ ...form, topic: e.target.value })}
                    placeholder="Optional"
                  />
                </Field>
                <Field label="Grade / year">
                  <input
                    disabled={lockQuestions}
                    value={form.grade || ''}
                    onChange={(e) => setForm({ ...form, grade: e.target.value })}
                    placeholder="e.g. MYP 4"
                  />
                </Field>
                <Field
                  label="Duration (minutes)"
                  hint={
                    form.is_untimed || Number(form.duration_minutes) === 0
                      ? 'Untimed mode (0 min) active — no countdown expiration or auto-submit.'
                      : 'Enter 0 for No time limit, or use the quick presets in the top bar.'
                  }
                >
                  <input
                    disabled={lockQuestions}
                    type="number"
                    min={0}
                    max={300}
                    value={form.is_untimed ? 0 : form.duration_minutes}
                    onChange={(e) => {
                      const v = Math.max(0, Math.min(300, Math.round(Number(e.target.value) || 0)));
                      setForm({
                        ...form,
                        duration_minutes: v,
                        is_untimed: v === 0,
                        auto_submit: v === 0 ? false : form.auto_submit,
                      });
                    }}
                  />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                    <Toggle
                      label="No time limit (0 min — untimed test)"
                      checked={Boolean(form.is_untimed || Number(form.duration_minutes) === 0)}
                      onChange={(value) =>
                        setForm({
                          ...form,
                          is_untimed: value,
                          duration_minutes: value ? 0 : Math.max(15, Number(form.duration_minutes) || 60),
                          auto_submit: value ? false : form.auto_submit,
                        })
                      }
                    />
                    <Toggle
                      label="Unproctored & resumable (students can Save & pause anytime)"
                      checked={Boolean(form.resume_allowed && form.focus_lock_enabled === false)}
                      onChange={(value) =>
                        setForm({
                          ...form,
                          resume_allowed: value ? true : form.resume_allowed,
                          focus_lock_enabled: value ? false : true,
                          block_clipboard: value ? false : true,
                        })
                      }
                    />
                  </div>
                </Field>
                <Field label="Access status">
                  <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                    <option value="draft">Draft — students cannot open</option>
                    <option value="open">Open — anyone with code can access</option>
                    <option value="closed">Closed — no new attempts</option>
                  </select>
                </Field>
                <Field label="IB Programme">
                  <select
                    disabled={lockQuestions}
                    value={form.ib_programme || 'MYP 4–5'}
                    onChange={(e) => setForm({ ...form, ib_programme: e.target.value })}
                  >
                    {IB_PROGRAMMES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Assessment Stakes">
                  <select
                    disabled={lockQuestions}
                    value={form.exam_stakes || 'FA'}
                    onChange={(e) => setForm({ ...form, exam_stakes: e.target.value })}
                  >
                    {IB_EXAM_STAKES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Difficulty level" hint="Displayed on exam metadata and used to guide AI study & variant generation.">
                  <select
                    aria-label="Difficulty level"
                    value={form.difficulty || 'Standard'}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        difficulty: e.target.value,
                        blueprint: { ...(form.blueprint || {}), difficulty: e.target.value },
                      })
                    }
                  >
                    <option value="Standard">Standard</option>
                    <option value="Honors">Honors</option>
                    <option value="Rigorous">Rigorous</option>
                  </select>
                </Field>
                <Field label="Term Grade Weight (%)" hint="0–100% weighting applied in weighted gradebook summaries.">
                  <input
                    disabled={lockQuestions}
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={form.weight_percent ?? 100}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        weight_percent: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                      })
                    }
                  />
                </Field>
                <Field
                  label="Scheduled Start Time (optional)"
                  hint="If future-dated, students see 'Test joined' countdown and question count/marks stay hidden until start."
                >
                  <input
                    disabled={lockQuestions}
                    type="datetime-local"
                    value={toLocalDatetimeInput(form.scheduled_start_at)}
                    onChange={(e) => {
                      const val = e.target.value;
                      setForm({
                        ...form,
                        scheduled_start_at: val ? new Date(val).toISOString() : '',
                      });
                    }}
                  />
                </Field>
                <Field label="IB Global Context">
                  <select
                    disabled={lockQuestions}
                    value={form.global_context || ''}
                    onChange={(e) => setForm({ ...form, global_context: e.target.value })}
                  >
                    <option value="">None / General</option>
                    {IB_GLOBAL_CONTEXTS.map((ctx) => (
                      <option key={ctx} value={ctx}>
                        {ctx}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="IB School Profile (optional)" hint="Adapts tone, terminology, and local rubric strictness.">
                  <input
                    disabled={lockQuestions}
                    value={form.school_profile || ''}
                    onChange={(e) => setForm({ ...form, school_profile: e.target.value })}
                    placeholder="e.g. IB World School · Criterion A–D 8-band"
                  />
                </Field>
              </div>
              <Field label="Instructions">
                <textarea
                  disabled={lockQuestions}
                  rows={4}
                  value={form.instructions || ''}
                  onChange={(e) => setForm({ ...form, instructions: e.target.value })}
                  placeholder="Instructions displayed on the launch card before a student starts."
                />
              </Field>
              <div className="question-media-field" style={{ marginTop: 10 }}>
                <div className="question-media-bar">
                  <label className="button secondary media-upload-btn">
                    <FileText size={14} /> Attach Paper Reference Sheet / Case Study (&lt;2MB)
                    <input
                      type="file"
                      accept=".pdf,.txt,.csv,.md,.png,.jpg,.jpeg"
                      disabled={lockQuestions}
                      onChange={handlePaperRefUpload}
                    />
                  </label>
                </div>
                {Array.isArray(form.reference_files) && form.reference_files.length > 0 && (
                  <div className="ref-files-list">
                    {form.reference_files.map((rf: ReferenceFileItem, rfIdx: number) => (
                      <span className="ref-file-row" key={`${rf.name}-${rfIdx}`}>
                        <FileText size={13} /> {rf.name}
                        {!lockQuestions && (
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={`Remove ${rf.name}`}
                            onClick={() =>
                              setForm((prev) => ({
                                ...prev,
                                reference_files: (prev.reference_files || []).filter(
                                  (_: any, idx: number) => idx !== rfIdx,
                                ),
                              }))
                            }
                          >
                            ×
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {!practiceOnly && (
              <section className="section-card">
                <div className="section-heading">
                  <div>
                    <div className="eyebrow">LOCKDOWN, SAFE EXAM BROWSER (SEB) &amp; CUSTOM KIOSK</div>
                    <h2>Delivery, Papertrail Lockdown &amp; Anti-Cheat Proctoring</h2>
                    <p>Papertrail Lockdown is built in (full screen, focus, clipboard and shortcut guards). SEB stays available as an optional stronger kiosk.</p>
                  </div>
                </div>
                <div style={{ marginTop: 14 }}>
                  <Field label="Delivery mode">
                    <select
                      value={lockdownUiMode}
                      onChange={(e) => {
                        const next = e.target.value;
                        setForm({ ...form, delivery_mode: next === 'custom' ? 'external' : next });
                      }}
                    >
                        <option value="browser">Normal mode (standard browser + activity checks)</option>
                      <option value="focus">Papertrail Lockdown (full screen + focus + shortcut guard)</option>
                      <option value="seb">Safe Exam Browser (SEB kiosk + cryptographic verification)</option>
                      <option value="custom">Custom Lockdown App (app signature + signed handshake)</option>
                      <option value="external">External lockdown link (unverified)</option>
                    </select>
                  </Field>
                  <div className="lockdown-status-row">
                    <span
                      className={`lockdown-status-badge tone-${
                        lockdownUiMode === 'seb'
                          ? 'success'
                          : lockdownUiMode === 'focus'
                            ? 'warning'
                            : lockdownUiMode === 'custom'
                              ? 'info'
                              : 'info'
                      }`}
                    >
                      {lockdownUiMode === 'seb'
                        ? 'SEB lockdown active'
                        : lockdownUiMode === 'focus'
                          ? 'Papertrail lockdown active'
                          : lockdownUiMode === 'custom'
                            ? 'Custom kiosk configured'
                            : lockdownUiMode === 'external'
                              ? 'External link (unverified)'
                              : 'Normal browser mode'}
                    </span>
                    <span className="lockdown-status-badge tone-success">
                      <ShieldCheck size={12} /> Exam bundles sealed · AES-256-GCM
                    </span>
                  </div>
                  <div className={'blind-test-card' + (form.seal_until_start ? ' is-armed' : '')}>
                    <div className="blind-test-card-head">
                      <span className="blind-test-card-icon" aria-hidden="true">
                        <Lock size={15} />
                      </span>
                      <div className="blind-test-card-copy">
                        <strong>Blind test mode</strong>
                        <p>
                          Questions, marks and instructions stay sealed until the student presses Start.
                          Administrators can never open the contents.
                        </p>
                      </div>
                      <Toggle
                        label="Arm blind test"
                        checked={Boolean(form.seal_until_start)}
                        onChange={(value) => setForm({ ...form, seal_until_start: value })}
                      />
                    </div>
                    {form.seal_until_start && (
                      <div className="blind-test-rules">
                        <span>
                          <Clock3 size={12} /> {Number(form.duration_minutes) || 60} min
                        </span>
                        <span>
                          <Hourglass size={12} />{' '}
                          {form.scheduled_start_at
                            ? new Date(form.scheduled_start_at).toLocaleString()
                            : 'Starts on demand'}
                        </span>
                        <span>
                          <Users size={12} />{' '}
                          {form.multiple_attempts
                            ? Number(form.attempt_limit) > 0
                              ? `${form.attempt_limit} attempt(s)`
                              : 'Unlimited attempts'
                            : 'Single attempt'}
                        </span>
                        <span>
                          <ScanEye size={12} /> Student sees title + rules only
                        </span>
                      </div>
                    )}
                  </div>

                  {form.delivery_mode === 'seb' && (
                    <div className="seb-config-box">
                      <div className="eyebrow">
                        <ShieldCheck size={13} /> PER-PAPER SEB CRYPTOGRAPHIC VERIFICATION
                      </div>
                      <p className="muted" style={{ fontSize: 12, margin: 0 }}>
                        Default server key:{' '}
                        <strong>{sebStatus?.configured ? 'Configured' : 'Per-paper SEB ConfigKey / Header mode'}</strong>{' '}
                        · Kiosk lock keeps SEB sealed and routes re-entries to this paper’s code link.
                      </p>
                      <div className="form-grid" style={{ gap: 10 }}>
                        <Field
                          label="Browser Exam Key (64-char hex, optional)"
                          hint="From SEB Config Tool → Exam tab."
                        >
                          <input
                            value={form.seb_browser_exam_key || ''}
                            onChange={(e) => setForm({ ...form, seb_browser_exam_key: e.target.value.trim() })}
                            placeholder="64-character hex BEK"
                          />
                        </Field>
                        <Field
                          label="Config Key Hash (64-char hex, optional)"
                          hint="Auto-filled when you decrypt/inspect a .seb file below."
                        >
                          <input
                            value={form.seb_config_key_hash || ''}
                            onChange={(e) => setForm({ ...form, seb_config_key_hash: e.target.value.trim() })}
                            placeholder="64-character hex ConfigKeyHash"
                          />
                        </Field>
                      </div>
                      <Field
                        label="SEB Quit / Proctor Unlock Password"
                        hint="Always embedded hashed in generated .seb files so you are never locked out. If left blank, defaults to 'exitseb'."
                      >
                        <input
                          type="password"
                          value={form.seb_quit_password || ''}
                          onChange={(e) => setForm({ ...form, seb_quit_password: e.target.value })}
                          placeholder="Custom quit password (default: exitseb)"
                        />
                      </Field>
                      <Toggle
                        label="Allow Standard Browser (Testing Mode) — bypass SEB lock so teachers & demos never get locked out"
                        checked={Boolean(form.seb_allow_browser)}
                        onChange={(value) => setForm({ ...form, seb_allow_browser: value })}
                      />
                      <Toggle
                        label="Strictly require SHA-256 BEK or ConfigKeyHash match (recommended only with a matching .seb file)"
                        checked={Boolean(form.seb_require_hash)}
                        onChange={(value) => setForm({ ...form, seb_require_hash: value })}
                      />
                      <Field label="SEB Start / Launch URL">
                        <input
                          type="url"
                          value={form.lockdown_url || ''}
                          onChange={(e) => setForm({ ...form, lockdown_url: e.target.value })}
                          placeholder="Auto-fills with paper ?code= launch link on download"
                        />
                      </Field>
                      <div className="seb-inspect-panel">
                        <Field
                          label=".seb Settings Password (only needed for encrypted .seb uploads)"
                          hint="Used in-memory to decrypt RNCryptor .seb files and compute canonical ConfigKeyHash."
                        >
                          <div className="seb-password-row">
                            <input
                              type="password"
                              value={sebFilePassword}
                              onChange={(e) => setSebFilePassword(e.target.value)}
                              placeholder="Settings password (if encrypted)"
                            />
                            {pendingSebFile && (
                              <Button
                                type="button"
                                variant="secondary"
                                disabled={sebInspectBusy}
                                onClick={decryptPendingSebFile}
                              >
                                <KeyRound size={14} /> {sebInspectBusy ? 'Decrypting…' : 'Decrypt & Inspect'}
                              </Button>
                            )}
                          </div>
                        </Field>
                      </div>
                      <div className="seb-autosync-box">
                        <div className="seb-autosync-head">
                          <span className="eyebrow" style={{ margin: 0 }}>
                            <ShieldCheck size={13} />{' '}
                            {sebSyncState.status === 'syncing'
                              ? `Syncing SEB code ${effectiveSebCode}…`
                              : sebSyncState.status === 'synced'
                                ? `Auto-synced · Live · Code ${sebSyncState.code || effectiveSebCode}`
                                : sebSyncState.status === 'error'
                                  ? 'SEB sync retry needed'
                                  : `Ready to sync · Code ${effectiveSebCode}`}
                          </span>
                          {sebSyncState.syncedAt && (
                            <span className="muted" style={{ fontSize: 11 }}>
                              Updated {new Date(sebSyncState.syncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          )}
                        </div>
                        <p className="muted" style={{ fontSize: 12, margin: '6px 0 10px' }}>
                          {sebSyncState.status === 'error'
                            ? sebSyncState.error
                            : 'Exam code, quit password hash, and clean URL-filter-off launch rules sync automatically to the student view whenever you edit SEB settings.'}
                        </p>
                        <div className="seb-actions">
                          <label className="button secondary media-upload-btn">
                            <Upload size={14} /> {sebInspectBusy ? 'Inspecting…' : 'Upload & inspect .seb'}
                            <input type="file" accept=".seb,.xml,.plist" onChange={handleSebFileUpload} />
                          </label>
                          <Button type="button" variant="secondary" onClick={downloadHardenedSebConfig}>
                            Download exam .seb
                          </Button>
                          <a
                            className="button secondary"
                            href={(() => {
                              const params = new URLSearchParams();
                              if (form.seb_quit_password) params.set('quit', form.seb_quit_password);
                              const savedOrigin = getSavedSebPublicOrigin();
                              if (savedOrigin) params.set('publicOrigin', savedOrigin);
                              const qs = params.toString();
                              return `/api/seb/universal.seb${qs ? `?${qs}` : ''}`;
                            })()}
                            download="Papertrail_Universal_Terminal.seb"
                          >
                            Universal .seb (all tests)
                          </a>
                          {sebSyncState.launchUrl && (
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() => {
                                navigator.clipboard?.writeText(sebSyncState.launchUrl || '');
                                showToast('Copied sebs:// launch link.', 'success');
                              }}
                            >
                              <Copy size={14} /> Copy sebs:// link
                            </Button>
                          )}
                          {sebSyncState.previewUrl && (
                            <a
                              className="button secondary"
                              href={sebSyncState.previewUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <ScanEye size={14} /> Test in SEB Preview
                            </a>
                          )}
                        </div>
                        <details className="seb-manual-guide">
                          <summary>Multi-computer &amp; manual .seb setup guide (1 file vs multiple files)</summary>
                          <ul>
                            <li>
                              <strong>No file needed (recommended):</strong> Students click <em>Open in SEB</em> in the Student Portal. The backend saves their <strong>Student Code + Test Code</strong> into a signed launch ticket (<code>sebs://.../api/seb/launch/pt_….seb</code>) and opens straight into their paper on any Windows, macOS, or iPad computer.
                            </li>
                            <li>
                              <strong>1 Universal file for ALL tests:</strong> Click <em>Universal .seb (all tests)</em> above and put it on every lab PC once. Students open it and enter their Student Code + Test Code.
                            </li>
                            <li>
                              <strong>Multiple per-test files (optional):</strong> You can download a separate <em>exam .seb</em> per paper if you want unique quit passwords or direct paper launch URLs.
                            </li>
                            <li>
                              <strong>Important URL note:</strong> Safe Exam Browser runs without Google login cookies. Always point <code>Start URL</code> to your <strong>Shared / Deployed App URL</strong> (<code>https://…</code>), not a private preview URL behind a Google login wall.
                            </li>
                            <li>
                              <strong>If configuring manually in SEB Config Tool:</strong> set <strong>General → Start URL</strong> to{' '}
                              <code>{sebSyncState.previewUrl || `${window.location.origin}/?code=${effectiveSebCode}&seb=1`}</code>,{' '}
                              <strong>Browser → Quit URL</strong> to <code>{sebSyncState.quitUrl || `${window.location.origin}/api/seb/quit`}</code>,{' '}
                              <strong>Network → Enable URL Filter</strong> to <strong>OFF</strong>,{' '}
                              <strong>Browser → Enable JavaScript</strong> to <strong>ON</strong>, and set your <strong>Quit Password</strong> (default: <code>exitseb</code>) with <em>Allow user to quit SEB</em> ticked. Keep <em>Strict SHA-256 hash lock</em> OFF unless every device uses the exact same `.seb` file.
                            </li>
                          </ul>
                        </details>
                        <SebPreflightCard
                          code={sebSyncState.code || effectiveSebCode}
                          lockdownUrl={form.lockdown_url}
                          hasCustomQuitPassword={Boolean(
                            form.seb_quit_password &&
                              form.seb_quit_password.trim() !== '' &&
                              form.seb_quit_password.trim().toLowerCase() !== 'exitseb',
                          )}
                          requireHashLock={Boolean(form.seb_require_hash)}
                          configKeyHash={form.seb_config_key_hash}
                          onCopied={(msg) => showToast(msg, 'success')}
                        />
                      </div>
                      {sebFileSummary && <small className="seb-file-summary">{sebFileSummary}</small>}
                    </div>
                  )}

                  {form.delivery_mode === 'external' && (
                    <Field label="Lockdown app link" hint="Supports https://, seb://, or sebs://.">
                      <input
                        type="url"
                        value={form.lockdown_url || ''}
                        onChange={(e) => setForm({ ...form, lockdown_url: e.target.value })}
                        placeholder="https://school.example/lockdown or sebs://…"
                      />
                    </Field>
                  )}

                  {lockdownUiMode === 'custom' && (
                    <div className="seb-config-box">
                      <div className="eyebrow">
                        <ShieldCheck size={13} /> CUSTOM LOCKDOWN APP VERIFICATION
                      </div>
                      <p className="muted" style={{ fontSize: 12, margin: 0 }}>
                        The kiosk app must present its app signature and an HMAC-signed device handshake
                        token (<code>ptd1.&lt;payload&gt;.&lt;signature&gt;</code>). The signing secret lives
                        only in the server environment (<code>CUSTOM_LOCKDOWN_HMAC_SECRET</code>) - never in
                        the exam config.
                      </p>
                      <div className="form-grid" style={{ gap: 10 }}>
                        <Field
                          label="Allowed app signatures (user-agent prefixes, comma separated)"
                          hint="Leave empty to accept any signature."
                        >
                          <input
                            value={String(customLockdownConfig.allowed_signatures || '')}
                            onChange={(e) => updateCustomLockdown({ allowed_signatures: e.target.value })}
                            placeholder="PapertrailKiosk/, MySchoolLockdown/"
                          />
                        </Field>
                        <Field label="Allowed app IDs (comma separated, optional)">
                          <input
                            value={String(customLockdownConfig.allowed_apps || '')}
                            onChange={(e) => updateCustomLockdown({ allowed_apps: e.target.value })}
                            placeholder="papertrail-kiosk, school-lockdown"
                          />
                        </Field>
                      </div>
                    </div>
                  )}

                  <div className="seb-config-box">
                    <div className="eyebrow">
                      <ShieldCheck size={13} /> RESULT RETURN POLICY
                    </div>
                    <p className="muted" style={{ fontSize: 12, margin: 0 }}>
                      Control when results unlock and what students can see. Enforcement runs on the
                      server, so hidden answers cannot be read from DevTools before release.
                    </p>
                    <div className="form-grid" style={{ gap: 10 }}>
                      <Field label="Release timing">
                        <select
                          value={returnPolicy.releaseSchedule}
                          onChange={(e) => updateReturnPolicy({ releaseSchedule: e.target.value })}
                        >
                          <option value="IMMEDIATE">Immediate on publish</option>
                          <option value="SCHEDULED_DATETIME">Scheduled date &amp; time</option>
                          <option value="STAGED_RELEASE">Staged (criteria first, markscheme later)</option>
                          <option value="MANUAL_HOLD">Hold until I release manually</option>
                        </select>
                      </Field>
                      {(returnPolicy.releaseSchedule === 'SCHEDULED_DATETIME' ||
                        returnPolicy.releaseSchedule === 'STAGED_RELEASE') && (
                        <Field label="Release at" hint="Local time">
                          <input
                            type="datetime-local"
                            value={isoToLocalInput(returnPolicy.releaseAt)}
                            onChange={(e) =>
                              updateReturnPolicy({
                                releaseAt: e.target.value ? new Date(e.target.value).toISOString() : null,
                              })
                            }
                          />
                        </Field>
                      )}
                      {returnPolicy.releaseSchedule === 'STAGED_RELEASE' && (
                        <Field label="Hours until full markscheme unlocks">
                          <input
                            type="number"
                            min={1}
                            max={720}
                            value={returnPolicy.stagedDelayHours}
                            onChange={(e) =>
                              updateReturnPolicy({ stagedDelayHours: Number(e.target.value) || 24 })
                            }
                          />
                        </Field>
                      )}
                    </div>
                    <div className="return-policy-toggles">
                      <Toggle
                        label="Show total score"
                        checked={returnPolicy.returnFeatures.showTotalScore}
                        onChange={(value) => updateReturnFeature('showTotalScore', value)}
                      />
                      <Toggle
                        label="Show criterion breakdown (MYP A-D)"
                        checked={returnPolicy.returnFeatures.showCriterionBreakdown}
                        onChange={(value) => updateReturnFeature('showCriterionBreakdown', value)}
                      />
                      <Toggle
                        label="Show student responses"
                        checked={returnPolicy.returnFeatures.showStudentResponses}
                        onChange={(value) => updateReturnFeature('showStudentResponses', value)}
                      />
                      <Toggle
                        label="Reveal correct answers & markscheme"
                        checked={returnPolicy.returnFeatures.showCorrectAnswers}
                        onChange={(value) => updateReturnFeature('showCorrectAnswers', value)}
                      />
                      <Toggle
                        label="Show rubric & AI feedback"
                        checked={returnPolicy.returnFeatures.showRubricAndAiFeedback}
                        onChange={(value) => updateReturnFeature('showRubricAndAiFeedback', value)}
                      />
                      <Toggle
                        label="Allow correction / reattempt pass"
                        checked={returnPolicy.returnFeatures.allowReattemptOrCorrection}
                        onChange={(value) => updateReturnFeature('allowReattemptOrCorrection', value)}
                      />
                    </div>
                  </div>

                  <div className="seb-config-box">
                    <div className="eyebrow">
                      <ShieldCheck size={13} /> AI EXAM ACCESS (OPT-IN)
                    </div>
                    <p className="muted" style={{ fontSize: 12, margin: 0 }}>
                      Let students ask generic syllabus-level questions while this paper is live. The AI
                      receives only broad topic context - never exact wording, options, answer keys or
                      markschemes - and its replies are scrubbed for overlap before display.
                    </p>
                    <Toggle
                      label="Allow generic AI study help during this exam"
                      checked={examAiAccess.enabled}
                      onChange={(value) => updateExamAiAccess({ enabled: value })}
                    />
                    {examAiAccess.enabled && (
                      <>
                        <Toggle
                          label="Allow syllabus overview answers"
                          checked={examAiAccess.allowSyllabusOverview}
                          onChange={(value) => updateExamAiAccess({ allowSyllabusOverview: value })}
                        />
                        <Toggle
                          label="Allow preparation &amp; confidence coaching"
                          checked={examAiAccess.allowGenericQuestions}
                          onChange={(value) => updateExamAiAccess({ allowGenericQuestions: value })}
                        />
                        <Toggle
                          label="Allow student progress reflection"
                          checked={examAiAccess.allowGrowthInsights}
                          onChange={(value) => updateExamAiAccess({ allowGrowthInsights: value })}
                        />
                      </>
                    )}
                    <Toggle
                      label="Let the AI review this exam (teacher only)"
                      checked={examAiAccess.allowTeacherAiReview}
                      onChange={(value) => updateExamAiAccess({ allowTeacherAiReview: value })}
                    />
                  </div>

                  <div className="divider" />
                  <div className="eyebrow" style={{ marginBottom: 6 }}>
                    <ShieldAlert size={13} /> ANTI-CHEAT FOCUS &amp; CLIPBOARD PROCTORING
                  </div>
                  <Toggle
                    label="Lock window & require teacher unlock after repeated focus losses"
                    checked={form.focus_lock_enabled !== false}
                    onChange={(value) => setForm({ ...form, focus_lock_enabled: value })}
                  />
                  {form.focus_lock_enabled !== false && (
                    <Field label="Maximum focus-loss warnings before automatic lock">
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={form.max_focus_warnings ?? 3}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            max_focus_warnings: Math.max(1, Math.min(20, Number(e.target.value) || 3)),
                          })
                        }
                      />
                    </Field>
                  )}
                  <Toggle
                    label="Block copy / cut / paste, right-click & DevTools shortcuts during attempt"
                    checked={form.block_clipboard !== false}
                    onChange={(value) => setForm({ ...form, block_clipboard: value })}
                  />
                </div>
              </section>
            )}

            <section className="section-card">
              <div className="section-heading">
                <div>
                  <div className="eyebrow">ATTEMPTS &amp; TIMER END BEHAVIOR</div>
                  <h2>Student Session Rules</h2>
                  <p>Keep auto-submit OFF to freeze the paper on a Time’s Up screen with Back to test + Submit options.</p>
                </div>
              </div>
              <div style={{ marginTop: 10 }}>
                {!practiceOnly && (
                  <>
                    <Toggle
                      label="Allow repeated attempts"
                      checked={Boolean(form.multiple_attempts)}
                      onChange={(value) => setForm({ ...form, multiple_attempts: value, attempt_limit: value ? 0 : 1 })}
                    />
                    {form.multiple_attempts && (
                      <>
                        <Toggle
                          label="Unlimited attempts"
                          checked={Number(form.attempt_limit) === 0}
                          onChange={(value) => setForm({ ...form, attempt_limit: value ? 0 : 3 })}
                        />
                        {Number(form.attempt_limit) > 0 && (
                          <Field label="Maximum attempts per student">
                            <input
                              type="number"
                              min={1}
                              max={50}
                              value={form.attempt_limit}
                              onChange={(e) =>
                                setForm({
                                  ...form,
                                  attempt_limit: Math.max(1, Math.min(50, Number(e.target.value) || 1)),
                                })
                              }
                            />
                          </Field>
                        )}
                      </>
                    )}
                    <Toggle
                      label="Allow resuming an active attempt"
                      checked={Boolean(form.resume_allowed)}
                      onChange={(value) => setForm({ ...form, resume_allowed: value })}
                    />
                  </>
                )}
                <Toggle
                  label="Auto-submit when timer reaches 00:00 (uncheck to freeze on Time’s Up screen)"
                  checked={Boolean(form.auto_submit)}
                  onChange={(value) => setForm({ ...form, auto_submit: value })}
                />
              </div>
            </section>

            <section className="section-card">
              <div className="section-heading">
                <div>
                  <div className="eyebrow">PEER REVIEW &amp; RESULTS PUBLICATION</div>
                  <h2>Sharing &amp; Visibility</h2>
                </div>
              </div>
              <div style={{ marginTop: 10 }}>
                <Toggle
                  label="Allow peers to check classmates' work"
                  checked={Boolean(form.allow_peer_viewing)}
                  onChange={(value) => setForm({ ...form, allow_peer_viewing: value })}
                />
                <Toggle
                  label="Allow teacher-enabled peer grading"
                  checked={Boolean(form.allow_peer_grading)}
                  onChange={(value) =>
                    setForm({
                      ...form,
                      allow_peer_grading: value,
                      allow_peer_viewing: value ? true : Boolean(form.allow_peer_viewing),
                    })
                  }
                />
                {(form.allow_peer_viewing || form.allow_peer_grading) && (
                  <Toggle
                    label="Anonymize student names during peer review"
                    checked={form.peer_anonymize !== false}
                    onChange={(value) => setForm({ ...form, peer_anonymize: value })}
                  />
                )}
                {!practiceOnly && (
                  <>
                    <div className="divider" />
                    <Toggle
                      label="Show student responses when results publish"
                      checked={Boolean(form.reveal_responses)}
                      onChange={(value) => setForm({ ...form, reveal_responses: value })}
                    />
                    <Toggle
                      label="Show marks when results publish"
                      checked={Boolean(form.reveal_marks)}
                      onChange={(value) => setForm({ ...form, reveal_marks: value })}
                    />
                    <Toggle
                      label="Show teacher feedback when results publish"
                      checked={Boolean(form.reveal_feedback)}
                      onChange={(value) => setForm({ ...form, reveal_feedback: value })}
                    />
                  </>
                )}
              </div>
            </section>
          </div>
        )}

        {/* CELL 3: STUDENTS, JOINED VS STARTED STATUS, EXTRA TIME & LIVE CHAT */}
        {activeCell === 'students' && !practiceOnly && (
          <div className="studio-cell-3">
            {!editId ? (
              <section className="section-card">
                <Empty
                  title="Save paper first"
                  text="Save your assessment to generate an access code and start monitoring joined students, live progress, extra time, and student chat."
                  action={
                    <Button type="button" onClick={(e) => save(e, true)} disabled={busy}>
                      <Save size={15} /> Save paper now
                    </Button>
                  }
                />
              </section>
            ) : (
              <>
                {liveFocusAlerts.length > 0 && (
                  <div className="live-focus-alert-banner" role="alert">
                    <div className="live-focus-alert-head">
                      <AlertTriangle size={18} />
                      <div>
                        <strong>
                          LIVE PROCTOR RED ALERT · {liveFocusAlerts.length} student
                          {liveFocusAlerts.length === 1 ? ' has' : 's have'} left or locked the exam window
                        </strong>
                        <span>
                          {liveFocusAlerts
                            .map(
                              (a) =>
                                `${a.student?.display_name || 'Student'} (${a.focus_loss_count || 0} exit${Number(a.focus_loss_count || 0) === 1 ? '' : 's'}${a.proctor_locked ? ' · LOCKED' : ''})`,
                            )
                            .join(' · ')}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                <div className="stat-grid">
                  <div className="stat-card">
                    <div className="stat-top">
                      <span>Joined (Not started)</span>
                      <Users size={16} />
                    </div>
                    <strong>{countsByState.joined}</strong>
                    <small>Opened code preview</small>
                  </div>
                  <div className="stat-card">
                    <div className="stat-top">
                      <span>In Progress</span>
                      <Clock3 size={16} />
                    </div>
                    <strong>{countsByState.in_progress}</strong>
                    <small>Active timer running{countsByState.paused ? ` · ${countsByState.paused} paused` : ''}</small>
                  </div>
                  <div className="stat-card">
                    <div className="stat-top">
                      <span>Time Up (Frozen)</span>
                      <Lock size={16} />
                    </div>
                    <strong>{countsByState.time_up}</strong>
                    <small>Can add extra time or force submit</small>
                  </div>
                  <div className="stat-card">
                    <div className="stat-top">
                      <span>Submitted</span>
                      <CheckCircle2 size={16} />
                    </div>
                    <strong>{countsByState.submitted}</strong>
                    <small>Completed scripts</small>
                  </div>
                </div>

                {/* Live Pace Intelligence & One-Tap Time Adaptation */}
                <section className="section-card pt-live-pace-card" data-testid="live-pace-panel">
                  <div className="pt-live-pace-head">
                    <div>
                      <div className="eyebrow">
                        <Sparkles size={12} /> LIVE CLASS PACING
                      </div>
                      <strong className="pt-live-pace-headline">{classPaceSummary.headline}</strong>
                    </div>
                    <div className="pt-live-pace-actions">
                      {countsByState.in_progress > 0 && !(form.is_untimed || Number(form.duration_minutes) === 0) && (
                        <>
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => void applyQuickTiming({ mode: 'add', minutes: 5, scope: 'all' })}
                          >
                            +5m everyone
                          </Button>
                          {classPaceSummary.behindStudentAttemptIds.length > 0 && (
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={async () => {
                                setSelectedAttemptIds(classPaceSummary.behindStudentAttemptIds);
                                if (editId && workspace.updateAssessmentTiming) {
                                  await workspace.updateAssessmentTiming(editId, {
                                    mode: 'add',
                                    minutes: 5,
                                    scope: 'selected',
                                    attemptIds: classPaceSummary.behindStudentAttemptIds,
                                    multipliers: accommodationsByStudent,
                                  });
                                  showToast(
                                    `Added +5m for ${classPaceSummary.behindStudentAttemptIds.length} behind student(s).`,
                                    'success',
                                  );
                                  await loadLiveMonitoring(true);
                                }
                              }}
                            >
                              +5m needing time ({classPaceSummary.behindStudentAttemptIds.length})
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                  {classPaceSummary.suggestionAction &&
                    pacePromptDismissedSig !== classPaceSummary.suggestionAction.promptText && (
                      <div className="pt-smart-ext-banner" data-testid="smart-extension-prompt">
                        <span>{classPaceSummary.suggestionAction.promptText}</span>
                        <div className="pt-smart-ext-actions">
                          <Button
                            type="button"
                            onClick={async () => {
                              const act = classPaceSummary.suggestionAction!;
                              if (act.scope === 'selected') {
                                setSelectedAttemptIds(classPaceSummary.behindStudentAttemptIds);
                              }
                              if (editId && workspace.updateAssessmentTiming) {
                                await workspace.updateAssessmentTiming(editId, {
                                  mode: 'add',
                                  minutes: act.recommendedAddMinutes,
                                  scope: act.scope,
                                  attemptIds: act.scope === 'selected' ? classPaceSummary.behindStudentAttemptIds : [],
                                  multipliers: accommodationsByStudent,
                                });
                                showToast(`Added +${act.recommendedAddMinutes} minutes.`, 'success');
                                await loadLiveMonitoring(true);
                              }
                            }}
                          >
                            Add {classPaceSummary.suggestionAction.recommendedAddMinutes} min
                          </Button>
                          <Button
                            type="button"
                            variant="quiet"
                            onClick={() => setPacePromptDismissedSig(classPaceSummary.suggestionAction!.promptText)}
                          >
                            Dismiss
                          </Button>
                        </div>
                      </div>
                    )}
                </section>

                <div className="studio-students-split">
                  <section className="section-card">
                    <div className="section-heading">
                      <div>
                        <h2>Live Student Roster</h2>
                        <p>Track tab switches, pause/resume timers, assign +25%/+50% accommodations, add extra time, or chat 1-on-1.</p>
                      </div>
                      <Button type="button" variant="secondary" onClick={() => loadLiveMonitoring(false)} disabled={matrixLoading}>
                        <RefreshCw size={14} /> Refresh
                      </Button>
                    </div>

                    <div className="review-filters" style={{ margin: '12px 0' }} role="group" aria-label="Filter student attempts">
                      {(
                        [
                          ['all', `All (${countsByState.all})`],
                          ['joined', `Joined (${countsByState.joined})`],
                          ['in_progress', `Started (${countsByState.in_progress})`],
                          ['paused', `Paused (${countsByState.paused})`],
                          ['time_up', `Time Up (${countsByState.time_up})`],
                          ['submitted', `Submitted (${countsByState.submitted})`],
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          className={studentFilter === key ? 'selected' : ''}
                          onClick={() => setStudentFilter(key)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {matrixLoading && !attemptSummaries.length ? (
                      <div className="loading-inline">
                        <span className="spinner" /> Loading student roster…
                      </div>
                    ) : filteredAttempts.length ? (
                      <div className="studio-roster-list">
                        {filteredAttempts.map((att) => {
                          const msgCount = messages.filter((m) => m.attempt_id === att.id).length;
                          const isChatSelected = selectedChatAttempt?.id === att.id;
                          const lockState = computeProctorLockState({
                            focusLockEnabled: form.focus_lock_enabled !== false,
                            maxFocusWarnings: form.max_focus_warnings ?? 3,
                            focusLossCount: att.focus_loss_count ?? 0,
                            proctorLocked: Boolean(att.proctor_locked),
                          });
                          const awaySeconds = Number(att.focus_away_seconds || 0);
                          const focusCount = Number(att.focus_loss_count || 0);
                          const isActiveSession =
                            att.lifecycle === 'in_progress' || att.lifecycle === 'paused' || att.lifecycle === 'time_up';
                          const studentNameLabel = att.student?.display_name || 'Student';
                          return (
                            <article
                              key={att.id}
                              className={
                                'studio-roster-row ' +
                                (isChatSelected ? 'selected ' : '') +
                                (lockState.locked || focusCount > 0 ? 'proctor-flagged' : '')
                              }
                            >
                              <div className="matrix-student-cell">
                                <input
                                  type="checkbox"
                                  aria-label={`Select ${studentNameLabel}`}
                                  checked={selectedAttemptIds.includes(att.id)}
                                  onChange={(e) => {
                                    setSelectedAttemptIds((prev) =>
                                      e.target.checked
                                        ? [...new Set([...prev, att.id])]
                                        : prev.filter((id) => id !== att.id),
                                    );
                                  }}
                                />
                                <div className="avatar small-avatar">{initials(studentNameLabel)}</div>
                                <div>
                                  <strong>{studentNameLabel}</strong>
                                  <span>
                                    {att.lifecycle === 'joined'
                                      ? `Joined ${new Date(att.joined_at || att.started_at).toLocaleTimeString()}`
                                      : att.lifecycle === 'submitted'
                                        ? `Submitted ${att.submitted_at ? new Date(att.submitted_at).toLocaleTimeString() : ''}`
                                        : att.lifecycle === 'paused'
                                          ? `Paused (${att.paused_remaining_seconds ?? 0}s left)`
                                          : form.is_untimed || Number(form.duration_minutes) === 0
                                            ? 'Untimed'
                                            : `Ends ${new Date(att.ends_at).toLocaleTimeString()}`}
                                    {Number(att.extra_time_minutes || 0) > 0 ? ` · +${att.extra_time_minutes}m added` : ''}
                                    {focusCount > 0 ? ` · ${focusCount} focus exit${focusCount === 1 ? '' : 's'} (${awaySeconds}s away)` : ''}
                                  </span>
                                </div>
                              </div>
                              <div className="studio-roster-status-group">
                                <StatusLabel status={att.lifecycle} />
                                <select
                                  aria-label={`Extra time accommodation for ${studentNameLabel}`}
                                  className="qt-accom-select"
                                  value={String(accommodationsByStudent[att.student_id] || 1)}
                                  onChange={(e) => {
                                    const mult = Number(e.target.value);
                                    setAccommodationsByStudent(saveStudentAccommodation(att.student_id, mult));
                                  }}
                                >
                                  <option value="1">1.0× standard</option>
                                  <option value="1.25">+25% extra time</option>
                                  <option value="1.5">+50% extra time</option>
                                </select>
                                {lockState.locked ? (
                                  <span className="proctor-lock-tag">
                                    <AlertTriangle size={12} /> LOCKED
                                  </span>
                                ) : focusCount > 0 ? (
                                  <span className="proctor-lock-tag">
                                    <AlertTriangle size={12} /> {focusCount} TAB EXIT{focusCount === 1 ? '' : 'S'}
                                  </span>
                                ) : null}
                                {att.revised_after_return && (
                                  <span className="revised-return-pill">REVISED AFTER RETURN</span>
                                )}
                                {!att.revised_after_return && Number(att.returned_count || 0) > 0 && (
                                  <span className="returned-count-pill">Returned ×{att.returned_count}</span>
                                )}
                              </div>
                              <div className="studio-roster-actions">
                                {lockState.locked && (
                                  <Button
                                    type="button"
                                    variant="primary"
                                    disabled={unlockBusyId === att.id}
                                    onClick={() => unlockStudentAttempt(att.id, studentNameLabel)}
                                  >
                                    <Unlock size={13} /> {unlockBusyId === att.id ? 'Unlocking…' : 'Unlock'}
                                  </Button>
                                )}
                                {att.lifecycle !== 'joined' && !workspace.isDemo && (
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    disabled={auditBusyId === att.id}
                                    onClick={() => runAttemptIntegrityAudit(att.id)}
                                    title="Run Gemini proctoring & oral-verification audit"
                                  >
                                    <ShieldAlert size={13} /> {auditBusyId === att.id ? 'Auditing…' : 'Integrity audit'}
                                  </Button>
                                )}
                                {(att.lifecycle === 'submitted' || att.lifecycle === 'time_up') && (
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    onClick={() => {
                                      setReturnModalAttempt(att);
                                      setReturnMinutes(15);
                                      setReturnNote('');
                                    }}
                                    title="Reopen attempt with a custom revision timer and snapshot pre-return answers"
                                  >
                                    <Clock3 size={13} /> Return Paper
                                  </Button>
                                )}
                                {(Number(att.returned_count || 0) > 0 || att.revised_after_return) && (
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    disabled={diffBusyId === att.id}
                                    onClick={async () => {
                                      setDiffBusyId(att.id);
                                      try {
                                        const res = await workspace.getAttemptRevisionDiff(att.id);
                                        setDiffModalData(res);
                                      } catch (err: any) {
                                        showToast(messageOf(err) || 'Could not load revision diff.', 'error');
                                      } finally {
                                        setDiffBusyId('');
                                      }
                                    }}
                                  >
                                    <ScanEye size={13} /> {diffBusyId === att.id ? 'Loading…' : 'View Changes (Diff)'}
                                  </Button>
                                )}
                                {isActiveSession && (
                                  <>
                                    <Button
                                      type="button"
                                      variant="secondary"
                                      disabled={pauseBusyId === att.id}
                                      onClick={() => togglePauseAttempt(att.id, att.lifecycle !== 'paused', studentNameLabel)}
                                      title={att.lifecycle === 'paused' ? 'Resume exam timer' : 'Pause exam timer'}
                                    >
                                      {att.lifecycle === 'paused' ? <Play size={13} /> : <Pause size={13} />}
                                      {att.lifecycle === 'paused' ? 'Resume' : 'Pause'}
                                    </Button>
                                    <Button type="button" variant="secondary" onClick={() => grantExtraTime(att.id, 5)}>
                                      +5m
                                    </Button>
                                    <Button type="button" variant="secondary" onClick={() => grantExtraTime(att.id, 10)}>
                                      +10m
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="danger"
                                      onClick={() => forceFinalize(att.id)}
                                      title="Immediately force-submit this student's paper right now"
                                    >
                                      Force Submit
                                    </Button>
                                  </>
                                )}
                                <Button
                                  type="button"
                                  variant={isChatSelected ? 'primary' : 'secondary'}
                                  onClick={() => setChatAttemptId(att.id)}
                                >
                                  <MessageSquare size={14} /> Chat{msgCount > 0 ? ` (${msgCount})` : ''}
                                </Button>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    ) : (
                      <Empty
                        title="No students in this state"
                        text={
                          accessCode
                            ? `Share code ${accessCode} with students. As soon as someone looks up the code, they appear under Joined.`
                            : 'Open access and share the assessment code.'
                        }
                      />
                    )}
                    {selectedChatAttempt && auditByAttempt[selectedChatAttempt.id] && (
                      <div className="integrity-audit-card">
                        <div className="integrity-audit-head">
                          <div>
                            <div className="eyebrow">GEMINI INTEGRITY AUDIT · {selectedChatAttempt.student?.display_name || 'Student'}</div>
                            <strong>Risk level: {auditByAttempt[selectedChatAttempt.id].risk_level}</strong>
                          </div>
                        </div>
                        <p>{auditByAttempt[selectedChatAttempt.id].summary}</p>
                        {auditByAttempt[selectedChatAttempt.id].anomalies?.length > 0 && (
                          <ul>
                            {auditByAttempt[selectedChatAttempt.id].anomalies.map((item, idx) => (
                              <li key={idx}>{item}</li>
                            ))}
                          </ul>
                        )}
                        {auditByAttempt[selectedChatAttempt.id].oral_verification_questions?.length > 0 && (
                          <div className="audit-oral-qs">
                            <strong>Quick oral-check questions (no accusation needed):</strong>
                            <ol>
                              {auditByAttempt[selectedChatAttempt.id].oral_verification_questions.map((q, idx) => (
                                <li key={idx}>{q}</li>
                              ))}
                            </ol>
                          </div>
                        )}
                      </div>
                    )}
                    {proctoringEvents.length > 0 && (
                      <div className="proctor-feed-strip">
                        <div className="eyebrow">RECENT FOCUS &amp; CLIPBOARD EVENTS ({proctoringEvents.length})</div>
                        <div className="proctor-feed-list">
                          {proctoringEvents.slice(0, 6).map((evt) => {
                            const stu = attemptSummaries.find((a) => a.id === evt.attempt_id)?.student?.display_name || 'Examinee';
                            return (
                              <div key={evt.id} className="proctor-feed-item">
                                <span>
                                  <strong>{stu}</strong> · {evt.event_type.replace(/_/g, ' ')}
                                  {evt.duration_seconds > 0 ? ` (${evt.duration_seconds}s)` : ''}
                                  {evt.detail ? ` — ${evt.detail}` : ''}
                                </span>
                                <small>{new Date(evt.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</small>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    {timingLog.length > 0 && (
                      <div className="proctor-feed-strip qt-timing-log" data-testid="timing-change-log">
                        <div className="eyebrow">TIMING ADJUSTMENT HISTORY ({timingLog.length})</div>
                        <div className="proctor-feed-list">
                          {timingLog.slice(0, 6).map((entry) => (
                            <div key={entry.id} className="proctor-feed-item">
                              <span>
                                <strong>{entry.actorName}</strong> · {entry.summary} ({entry.scope})
                              </span>
                              <small>
                                {new Date(entry.timestamp).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </small>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </section>

                  {/* Calm Direct Teacher <-> Student Chat Pane */}
                  <section className="section-card studio-chat-pane">
                    <div className="section-heading">
                      <div>
                        <div className="eyebrow">DIRECT PROCTOR CHANNEL</div>
                        <h2>
                          {selectedChatAttempt
                            ? `${selectedChatAttempt.student?.display_name || 'Student'}`
                            : 'Select a student'}
                        </h2>
                      </div>
                    </div>
                    {!selectedChatAttempt ? (
                      <Empty title="No student selected" text="Click Chat on any student row to message them directly." />
                    ) : (
                      <>
                        <div className="studio-chat-thread">
                          {activeAttemptMessages.length ? (
                            activeAttemptMessages.map((msg) => (
                              <div
                                key={msg.id}
                                className={'studio-chat-msg ' + (msg.sender_role === 'teacher' ? 'from-teacher' : 'from-student')}
                              >
                                <div className="studio-chat-meta">
                                  <strong>{msg.sender_name}</strong>
                                  <span>{new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                                </div>
                                <p>{msg.content}</p>
                              </div>
                            ))
                          ) : (
                            <div className="simple-empty">
                              Private 1-to-1 channel with {selectedChatAttempt.student?.display_name || 'this student'}.
                            </div>
                          )}
                        </div>
                        <div className="chat-quick-chips" aria-label="Quick proctor messages">
                          <button
                            type="button"
                            disabled={chatSending}
                            onClick={() => sendQuickTeacherMessage('Please keep your focus strictly inside the exam window.')}
                          >
                            Focus reminder
                          </button>
                          <button
                            type="button"
                            disabled={chatSending}
                            onClick={() => sendQuickTeacherMessage('Extra time has been added to your timer.')}
                          >
                            Extra time note
                          </button>
                          <button
                            type="button"
                            disabled={chatSending}
                            onClick={() => sendQuickTeacherMessage('2 minutes remaining — please begin wrapping up your response.')}
                          >
                            2m wrap-up
                          </button>
                        </div>
                        <form className="studio-chat-composer" onSubmit={sendTeacherChat}>
                          <input
                            value={chatDraft}
                            onChange={(e) => setChatDraft(e.target.value)}
                            placeholder={`Message ${selectedChatAttempt.student?.display_name || 'student'}…`}
                            aria-label="Message to student"
                          />
                          <Button type="submit" disabled={chatSending || !chatDraft.trim()}>
                            <Send size={14} /> Send
                          </Button>
                        </form>
                      </>
                    )}
                  </section>
                </div>
              </>
            )}
          </div>
        )}

        {/* CELL 4: EASIER GRADING, IB AI TRAINING, SAVED PROMPTS & BULK/WHOLE-PAPER GRADING */}
        {activeCell === 'grading' && !practiceOnly && (
          <div className="studio-cell-4">
            {/* Train IB Examiner AI Drawer */}
            <section className="section-card">
              <div className="section-heading">
                <div>
                  <div className="eyebrow">IB CALIBRATION MEMORY ({trainingExamples.length})</div>
                  <h2>Train Examiner AI on IB Past Papers &amp; Markschemes</h2>
                  <p>Add graded IB exemplars so Gemini matches your school’s command-term strictness and markscheme precision.</p>
                </div>
                <Button type="button" variant="secondary" onClick={() => setTrainingOpen((o) => !o)}>
                  <BookMarked size={14} /> {trainingOpen ? 'Hide trainer' : `Train AI (${trainingExamples.length})`}
                </Button>
              </div>
              {trainingOpen && (
                <div className="ai-training-drawer">
                  <form className="ai-training-form" onSubmit={handleAddTrainingExample}>
                    <div className="form-grid">
                      <Field label="Subject">
                        <input
                          value={trainingForm.subject}
                          onChange={(e) => setTrainingForm({ ...trainingForm, subject: e.target.value })}
                          placeholder="e.g. Economics / History"
                        />
                      </Field>
                      <Field label="Programme">
                        <select
                          value={trainingForm.programme}
                          onChange={(e) => setTrainingForm({ ...trainingForm, programme: e.target.value })}
                        >
                          {IB_PROGRAMMES.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Command Term">
                        <input
                          value={trainingForm.command_term}
                          onChange={(e) => setTrainingForm({ ...trainingForm, command_term: e.target.value })}
                          placeholder="e.g. Evaluate / Analyse / To what extent"
                        />
                      </Field>
                      <Field label="Awarded IB Score / Band">
                        <input
                          required
                          value={trainingForm.awarded_score}
                          onChange={(e) => setTrainingForm({ ...trainingForm, awarded_score: e.target.value })}
                          placeholder="e.g. 4 / 8 (Band 2)"
                        />
                      </Field>
                    </div>
                    <Field label="Question Prompt">
                      <textarea
                        rows={2}
                        required
                        value={trainingForm.question_prompt}
                        onChange={(e) => setTrainingForm({ ...trainingForm, question_prompt: e.target.value })}
                        placeholder="Paste the past-paper question…"
                      />
                    </Field>
                    <Field label="Official Markscheme Points">
                      <textarea
                        rows={2}
                        value={trainingForm.markscheme}
                        onChange={(e) => setTrainingForm({ ...trainingForm, markscheme: e.target.value })}
                        placeholder="Key criteria, terminology, or band descriptors required for full marks…"
                      />
                    </Field>
                    <div className="form-grid">
                      <Field label="Sample Student Script">
                        <textarea
                          rows={3}
                          required
                          value={trainingForm.student_sample}
                          onChange={(e) => setTrainingForm({ ...trainingForm, student_sample: e.target.value })}
                          placeholder="Paste a real student response…"
                        />
                      </Field>
                      <Field label="Examiner Calibration Note">
                        <textarea
                          rows={3}
                          value={trainingForm.examiner_notes}
                          onChange={(e) => setTrainingForm({ ...trainingForm, examiner_notes: e.target.value })}
                          placeholder="Why this earned this exact band and what was missing…"
                        />
                      </Field>
                    </div>
                    <div>
                      <Button type="submit" disabled={trainingBusy}>
                        <Plus size={14} /> {trainingBusy ? 'Saving exemplar…' : 'Save IB calibration exemplar'}
                      </Button>
                    </div>
                  </form>
                  {trainingExamples.length > 0 && (
                    <div className="ai-training-list">
                      {trainingExamples.map((ex) => (
                        <article key={ex.id} className="ai-training-item">
                          <div className="ai-training-item-head">
                            <strong>
                              {ex.programme} · {ex.command_term || 'Question'} · Score: {ex.awarded_score}
                            </strong>
                            <button
                              type="button"
                              className="icon-button danger-ink"
                              onClick={() => handleDeleteTrainingExample(ex.id)}
                              disabled={trainingBusy}
                              aria-label="Delete training exemplar"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                          <p className="muted">{ex.question_prompt}</p>
                          {ex.examiner_notes && <small>{ex.examiner_notes}</small>}
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            {!editId ? (
              <section className="section-card">
                <Empty
                  title="Save paper first"
                  text="Save your assessment to open the auto-saving grading matrix, saved grading prompts, and bulk/whole-paper Gemini evaluation."
                  action={
                    <Button type="button" onClick={(e) => save(e, true)} disabled={busy}>
                      <Save size={15} /> Save paper now
                    </Button>
                  }
                />
              </section>
            ) : (
              <section className="section-card">
                <div className="section-heading" style={{ marginBottom: 14 }}>
                  <div>
                    <div className="eyebrow">CELL 4 · GRADING &amp; GEMINI AUTO-EVALUATION</div>
                    <h2>Auto-Saving Matrix, Brutal IB Marking &amp; Bulk AI Grading</h2>
                    <p>Select Brutal IB Chief Examiner mode, bulk-grade scripts to save prompts, or refine any cell inline.</p>
                  </div>
                  <Button type="button" variant="secondary" onClick={() => loadLiveMonitoring(false)} disabled={matrixLoading}>
                    <RefreshCw size={14} /> Refresh scripts
                  </Button>
                </div>
                {matrixLoading && !matrixData ? (
                  <div className="loading-inline">
                    <span className="spinner" /> Loading grading matrix…
                  </div>
                ) : matrixData && matrixData.attempts?.some((a) => a.status !== 'joined') ? (
                  <GradingMatrix
                    workspace={workspace}
                    assessment={matrixData.assessment || form}
                    questions={matrixData.questions || []}
                    criteria={matrixData.criteria || []}
                    attempts={matrixData.attempts || []}
                    responses={matrixData.responses || []}
                    peerReviews={matrixData.peer_reviews || []}
                    schoolProfile={form.school_profile || ''}
                    onOpenFullPaper={
                      onOpenGrader ? (att) => onOpenGrader(att, matrixData.assessment || form) : undefined
                    }
                    onReload={() => loadLiveMonitoring(true)}
                    onNotice={showToast}
                  />
                ) : (
                  <Empty
                    title="No started or submitted scripts yet"
                    text="Students who join and click Begin assessment will appear in this grading matrix."
                  />
                )}
              </section>
            )}
          </div>
        )}
      </div>

      <PreviewModal
        open={previewOpen}
        form={form}
        subjects={subjects}
        questions={questions}
        onClose={() => setPreviewOpen(false)}
      />

      <AssessmentConfigExportModal
        open={exportConfigOpen}
        onClose={() => setExportConfigOpen(false)}
        onNotice={(msg) => showToast(msg, 'success')}
        input={{
          id: assessment?.id,
          title: form.title || 'Untitled assessment paper',
          subject:
            subjects.find((s: any) => s.id === form.subject_id)?.name ||
            form.subject ||
            'General',
          level: form.programme || form.level || 'IB MYP / DP',
          paperType: form.paper_type || 'Assessment Paper',
          durationMinutes: Number(form.duration_minutes) || 60,
          language: form.language || 'en',
          difficulty: form.stakes || 'balanced',
          status: form.status || 'draft',
          instructions: form.instructions || '',
          globalContext: form.global_context || '',
          exportedBy: teacherName || 'Teacher',
          deliveryMode: form.delivery_mode || 'standard',
          accessCode: accessCode || '',
          questions: questions || [],
          criteria: criteria || [],
        }}
      />

      <MathGuideModal
        open={mathGuideOpen}
        onClose={() => setMathGuideOpen(false)}
        onInsert={(snippet) => {
          const targetIdx = openQuestion >= 0 && openQuestion < questions.length ? openQuestion : 0;
          if (!lockQuestions && questions[targetIdx]) {
            updateQuestion(targetIdx, {
              prompt: questions[targetIdx].prompt ? `${questions[targetIdx].prompt} ${snippet}` : snippet,
            });
            showToast(`Inserted formatting snippet into Q${questions[targetIdx].label || targetIdx + 1}.`, 'success');
          }
        }}
      />

      <RubricTemplatesModal
        open={rubricLibraryOpen}
        onClose={() => setRubricLibraryOpen(false)}
        activeQuestionLabel={(() => {
          const idx = rubricTargetIdx ?? (openQuestion >= 0 && openQuestion < questions.length ? openQuestion : null);
          if (idx === null || !questions[idx]) return undefined;
          return `Q${questions[idx].label || idx + 1}`;
        })()}
        hasActiveQuestion={(() => {
          const idx = rubricTargetIdx ?? (openQuestion >= 0 && openQuestion < questions.length ? openQuestion : null);
          return idx !== null && Boolean(questions[idx]) && questions[idx].question_type !== 'section';
        })()}
        onApplyToAnswerKey={(template, syncMarks) => {
          const idx = rubricTargetIdx ?? (openQuestion >= 0 && openQuestion < questions.length ? openQuestion : 0);
          const q = questions[idx];
          if (!q || lockQuestions) return;
          const formatted = formatRubricForAnswerKey(template);
          const existing = String(q.answer_key || '').trim();
          const patch: Record<string, any> = {
            answer_key: existing ? `${existing}\n\n${formatted}` : formatted,
          };
          if (syncMarks && q.question_type !== 'content' && q.question_type !== 'section') {
            patch.marks = template.totalPoints;
          }
          updateQuestion(idx, patch);
          showToast(
            `Applied "${template.title}" to Q${q.label || idx + 1} answer guide${syncMarks ? ` (${template.totalPoints} marks)` : ''}.`,
            'success',
          );
        }}
        onInsertRubricBlock={(template) => {
          if (lockQuestions) return;
          insertRubricInstructionBlock(template);
        }}
        onInsertIntoPrompt={(template) => {
          const idx = rubricTargetIdx ?? (openQuestion >= 0 && openQuestion < questions.length ? openQuestion : 0);
          const q = questions[idx];
          if (!q || lockQuestions) return;
          const md = formatRubricAsMarkdownTable(template);
          const existing = String(q.prompt || '').trim();
          updateQuestion(idx, {
            prompt: existing ? `${existing}\n\n${md}` : md,
          });
          showToast(`Inserted "${template.title}" table into Q${q.label || idx + 1}.`, 'success');
        }}
        onImportCriteriaToPaper={(template) => {
          quickInsertRubricIntoCriteriaPanel(template);
          setActiveCell('questions');
        }}
        onExportSuccess={(msg) => showToast(msg, 'success')}
      />

      <DiagramPreferencesModal
        open={diagramPrefsOpen}
        preferences={diagramPrefs}
        currentLabels={(() => {
          const activeAnalysis =
            (openQuestion >= 0 ? diagramAnalysisResults[openQuestion] : null) ||
            Object.values(diagramAnalysisResults).find((item) => item && ((item.labels?.length ?? 0) > 0 || (item.key_elements?.length ?? 0) > 0)) ||
            null;
          if (!activeAnalysis) return undefined;
          if (Array.isArray(activeAnalysis.labels) && activeAnalysis.labels.length > 0) {
            return activeAnalysis.labels;
          }
          return (activeAnalysis.key_elements || []).map((k: string) => ({
            label: k,
            role: 'Extracted diagram element',
          }));
        })()}
        onClose={() => setDiagramPrefsOpen(false)}
        onSave={(next) => {
          setDiagramPrefs(next);
          saveDiagramPreferences(next);
          showToast(
            `Saved Diagram Analyzer preferences (${next.labelFormat === 'latex' ? 'LaTeX labels' : 'Plain text'} · ${next.detailLevel}).`,
            'success',
          );
        }}
      />

      {paletteOpen && (
        <div className="modal-backdrop command-palette-backdrop" onClick={() => setPaletteOpen(false)}>
          <div className="command-palette-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Builder command palette">
            <div className="command-palette-head">
              <Search size={16} />
              <input
                autoFocus
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                placeholder="Jump to question (e.g. 1.2a), add subpart, open Preview, or toggle X-Ray…"
              />
              <button type="button" className="icon-button" onClick={() => setPaletteOpen(false)} aria-label="Close palette">
                ×
              </button>
            </div>
            <div className="command-palette-list">
              {[
                {
                  id: 'cmd-add-q',
                  label: '+ Add new Question',
                  meta: 'Action',
                  run: () => !lockQuestions && addQuestion('long'),
                },
                {
                  id: 'cmd-add-sub',
                  label: '+ Add Subpart to selected Question',
                  meta: 'Action',
                  run: () => !lockQuestions && openQuestion >= 0 && addSubpart(openQuestion, 'alpha'),
                },
                {
                  id: 'cmd-add-sec',
                  label: '+ Add new Section & TBA',
                  meta: 'Action',
                  run: () => !lockQuestions && addQuestion('section'),
                },
                {
                  id: 'cmd-math-guide',
                  label: 'Open Math, Symbols & Table Guide',
                  meta: 'Help',
                  run: () => setMathGuideOpen(true),
                },
                {
                  id: 'cmd-preview',
                  label: 'Open Print / PDF Preview',
                  meta: 'View',
                  run: () => setPreviewOpen(true),
                },
                ...(editId && !practiceOnly
                  ? [
                      {
                        id: 'cmd-xray',
                        label: `${xrayView ? 'Hide' : 'Show'} Outline X-Ray Heatmap`,
                        meta: 'Analytics',
                        run: () => {
                          const next = !xrayView;
                          setXrayView(next);
                          if (next && !matrixData) loadLiveMonitoring(true);
                        },
                      },
                    ]
                  : []),
                ...questions.map((q, idx) => ({
                  id: `q-jump-${idx}`,
                  label: `${q.question_type === 'section' ? q.label || 'Section' : `Q${q.label || idx + 1}`}: ${(q.prompt || q.source || 'Empty').slice(0, 64)}`,
                  meta: q.question_type === 'section' ? 'Section' : `${q.marks || 0}m`,
                  run: () => {
                    setActiveCell('questions');
                    setSectionFilterId('all');
                    setOpenQuestion(idx);
                  },
                })),
              ]
                .filter((cmd) => cmd.label.toLowerCase().includes(paletteQuery.trim().toLowerCase()))
                .slice(0, 14)
                .map((cmd) => (
                  <button
                    type="button"
                    key={cmd.id}
                    className="command-palette-item"
                    onClick={() => {
                      cmd.run();
                      setPaletteOpen(false);
                    }}
                  >
                    <span>{cmd.label}</span>
                    <small>{cmd.meta}</small>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}

      {pendingDeleteItem && (
        pendingDeleteItem.isSection && pendingDeleteItem.childIndices.length > 0 ? (
          <div className="modal-backdrop" role="presentation" onClick={() => setPendingDeleteItem(null)}>
            <div
              className="modal-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="delete-section-title"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-head">
                <h2 id="delete-section-title">Delete {pendingDeleteItem.label}?</h2>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Close delete section dialog"
                  onClick={() => setPendingDeleteItem(null)}
                >
                  ×
                </button>
              </div>
              <p className="muted" style={{ margin: 0 }}>
                This section currently contains {pendingDeleteItem.childIndices.length}{' '}
                {pendingDeleteItem.childIndices.length === 1 ? 'item' : 'items'}. Choose whether to remove only the section header or the section and all of its items.
              </p>
              <div className="modal-actions">
                <Button type="button" variant="quiet" onClick={() => setPendingDeleteItem(null)}>
                  Cancel
                </Button>
                <Button type="button" variant="secondary" onClick={() => confirmRemoveQuestion(false)}>
                  Header only
                </Button>
                <Button type="button" onClick={() => confirmRemoveQuestion(true)}>
                  Delete section &amp; {pendingDeleteItem.childIndices.length} items
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <ConfirmDialog
            open={Boolean(pendingDeleteItem)}
            title={`Delete ${pendingDeleteItem.label}?`}
            message={`Are you sure you want to remove "${pendingDeleteItem.label}" from this assessment draft?`}
            confirmLabel="Delete"
            onConfirm={() => confirmRemoveQuestion(false)}
            onCancel={() => setPendingDeleteItem(null)}
          />
        )
      )}

      {returnModalAttempt && (
        <div className="modal-backdrop" role="presentation" onClick={() => !returnBusy && setReturnModalAttempt(null)}>
          <div
            className="modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="return-paper-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <div className="eyebrow">REOPEN &amp; SNAPSHOT ANSWERS</div>
                <h2 id="return-paper-title">Return Paper to {returnModalAttempt.student?.display_name || 'Student'}</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Close Return Paper modal"
                onClick={() => !returnBusy && setReturnModalAttempt(null)}
              >
                <X size={16} />
              </button>
            </div>
            <p className="muted" style={{ margin: '0 0 12px' }}>
              Papertrail snapshots all current student answers before unlocking the attempt with a custom timer so you can audit exact line edits afterward.
            </p>
            <div className="form-grid">
              <Field label="Custom Revision Timer (minutes)">
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={returnMinutes}
                  onChange={(e) => setReturnMinutes(Math.max(1, Math.min(240, Number(e.target.value) || 15)))}
                />
              </Field>
              <Field label="Revision Note for Student (optional)">
                <input
                  value={returnNote}
                  onChange={(e) => setReturnNote(e.target.value)}
                  placeholder="e.g. Check units on Q2b and add base case step on Q3"
                />
              </Field>
            </div>
            <div className="modal-actions">
              <Button type="button" variant="quiet" disabled={returnBusy} onClick={() => setReturnModalAttempt(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={returnBusy}
                onClick={async () => {
                  setReturnBusy(true);
                  try {
                    await workspace.returnAttemptWithTimer(returnModalAttempt.id, returnMinutes, returnNote);
                    showToast(
                      `Returned paper to ${returnModalAttempt.student?.display_name || 'Student'} (${returnMinutes} min timer).`,
                      'success',
                    );
                    setReturnModalAttempt(null);
                    await loadLiveMonitoring(true);
                  } catch (err: any) {
                    showToast(messageOf(err) || 'Could not return paper.', 'error');
                  } finally {
                    setReturnBusy(false);
                  }
                }}
              >
                <Clock3 size={14} /> {returnBusy ? 'Returning…' : `Return with ${returnMinutes}m Timer`}
              </Button>
            </div>
          </div>
        </div>
      )}

      {diffModalData && (
        <div className="modal-backdrop" role="presentation" onClick={() => setDiffModalData(null)}>
          <div
            className="modal-dialog diff-viewer-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="diff-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <div className="eyebrow">REVISION AUDIT TRAIL</div>
                <h2 id="diff-modal-title">Changes After Return · {diffModalData.student_name}</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Close revision diff"
                onClick={() => setDiffModalData(null)}
              >
                <X size={16} />
              </button>
            </div>
            <p className="muted" style={{ margin: '0 0 14px' }}>
              Returned {diffModalData.returned_at ? new Date(diffModalData.returned_at).toLocaleString() : 'recently'} ({diffModalData.returned_minutes} min)
              {diffModalData.return_note ? ` · Note: "${diffModalData.return_note}"` : ''}
            </p>
            <div className="diff-list">
              {diffModalData.diffs.length === 0 ? (
                <Empty title="No saved responses recorded yet" text="Responses will appear here once submitted." />
              ) : (
                diffModalData.diffs.map((item) => (
                  <article key={item.questionId} className={'diff-item-card ' + (item.changed ? 'is-changed' : '')}>
                    <div className="diff-item-head">
                      <strong>{item.displayLabel}</strong>
                      <span className={item.changed ? 'diff-badge changed' : 'diff-badge same'}>
                        {item.changed
                          ? `Modified (+${item.addedCount} / -${item.removedCount} words)`
                          : 'Unchanged'}
                      </span>
                    </div>
                    <div className="diff-modal-grid">
                      <div className="diff-col orig">
                        <small>Original Before Return</small>
                        <pre>{item.originalAnswer}</pre>
                      </div>
                      <div className="diff-col rev">
                        <small>Current / Resubmitted Answer</small>
                        <pre>{item.revisedAnswer}</pre>
                      </div>
                    </div>
                  </article>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function toLocalDatetimeInput(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const offsetMs = date.getTimezoneOffset() * 60_000;
  const local = new Date(date.getTime() - offsetMs);
  return local.toISOString().slice(0, 16);
}

