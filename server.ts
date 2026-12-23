import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'url';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, Modality, ThinkingLevel, Type } from '@google/genai';
import { requireAuth, signPapertrailToken, verifyPapertrailToken, type AuthedRequest } from './src/middleware/auth.ts';
import { isSebHandshakeValid } from './src/middleware/seb.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { decodeSebFileBuffer, encryptSebConfigXml, hashSebQuitPassword } from './src/lib/sebHash.ts';
import { DEFAULT_SEB_QUIT_PASSWORD, generateSebConfigXml } from './src/lib/sebUtils.ts';
import {
  BRUTAL_IB_EXAMINER_PROMPT,
  IB_LANG_LIT_STRICT_RUBRIC,
  MARKING_LEDGER_PROTOCOL,
  MEDIA_AWARE_GRADING_PROTOCOL,
  STIMULUS_MEDIA_AUTHORING_DIRECTIVE,
  ULTRA_STRICT_EXAMINER_PROMPT,
  formatBoardSyllabusUpdatesContext,
  isIbLangLitContext,
  parseMixedAccessCode,
} from './src/lib/paperUtils.ts';
import {
  EXAM_NUANCE_INTEGRATION_DIRECTIVE,
  MEDIA_INTEGRATION_NUANCE_DIRECTIVE,
  buildYouTubeStimulusContext,
} from './src/lib/promptNuance.ts';
import {
  buildAdaptiveSynthesisDirective,
  buildAdaptiveSynthesisProfile,
  buildNewsCaseStudyBriefing,
  buildUniversalBoardDirective,
  resolveBoardProfile,
} from './src/lib/boardSynthesisEngine.ts';
import { buildBoardAuthenticityDirective } from './src/lib/boardAuthenticity.ts';
import { generateAssessmentImage, isImageGenerationConfigured } from './src/server/imageGenerationService.ts';
import { diagramAiPayloadSchema, stimulusAiPayloadSchema } from './src/lib/builder/studioSchemas.ts';
import { buildCsr, csrStats } from './src/lib/math/csrMatrix.ts';
import { runPythonScript } from './src/server/pythonRuntime.ts';
import { selectMediaForQuestions } from './src/server/mediaSelectivity.ts';
import {
  normalizeSelectivityMode,
  toSelectivityQuestion,
  type MediaSelectivityMode,
} from './src/lib/mediaSelectivity.ts';
import { fetchRecentNews } from './src/server/newsResearchService.ts';
import { databaseConfigSummary, databaseEngine, databaseRuntimeDetail, ensureDatabaseSchema } from './src/db/index.ts';
import { latestDatabaseError } from './src/db/dbErrorLog.ts';
import { registerAdaptiveExamRoutes } from './src/server/adaptiveExamRoutes.ts';
import { registerLiveClassroomRoutes } from './src/server/liveClassroomRoutes.ts';
import { registerStudioAssetRoutes } from './src/server/studioAssetRoutes.ts';
import { registerPaletteRoutes } from './src/server/paletteRoutes.ts';
import { registerMarginCommentRoutes } from './src/server/marginCommentRoutes.ts';
import { registerModerationRoutes } from './src/server/moderationRoutes.ts';
import { registerSyncRevisionRoutes } from './src/server/syncRevisionRoutes.ts';
import { registerAdminRealtimeRoutes } from './src/server/adminRealtimeRoutes.ts';
import { registerRealWorldRoutes } from './src/server/realWorldRoutes.ts';
import { registerClassInviteRoutes } from './src/server/classInviteRoutes.ts';
import { registerModerationRoutes as registerMarkerModerationRoutes } from './src/server/markerModerationRoutes.ts';
import { registerBoardSandboxRoutes } from './src/server/boardSandboxRoutes.ts';
import { registerPeerReviewRoutes } from './src/server/peerReviewRoutes.ts';
import { registerAdaptivePracticeRoutes } from './src/server/adaptivePracticeRoutes.ts';
import { registerCurriculumRoutes } from './src/server/curriculumRoutes.ts';
import { registerExtensionRoutes } from './src/server/extensionRoutes.ts';
import { registerCapabilityLinkRoutes } from './src/server/capabilityLinkRoutes.ts';
import { registerFlightChainRoutes } from './src/server/flightChainRoutes.ts';
import { drizzleCapabilityLinkStore } from './src/db/capabilityLinkRepositories.ts';
import { drizzleFlightChainStore } from './src/db/flightChainRepository.ts';
import { ensureAdaptiveCalibration } from './src/db/adaptiveBootstrapRepository.ts';
import { findRootCauseForTopic } from './src/db/bktPrerequisiteRepository.ts';
import { drizzleAdaptiveStore } from './src/db/adaptiveRepositories.ts';
import { registerExportAccessRoutes } from './src/server/exportAccessRoutes.ts';
import { drizzleModerationStore } from './src/db/moderationRepository.ts';
import { strictAuditQuestionGrade } from './src/lib/grading/strictGradingLoop.ts';
import { gradingTelemetry } from './src/lib/grading/gradingTelemetry.ts';
import {
  aiQuotaEnforcementMiddleware,
  registerAdaptiveAndQuotaRoutes,
} from './src/server/adaptiveRoutes.ts';
import { registerAdvancedAiRoutes } from './src/server/advancedAiRoutes.ts';
import {
  completeChatTextWithFallback,
  completeJsonWithFallback,
  extractJsonFromText,
  aiProviderReadiness,
  type AiProviderId,
  type AiTaskKind,
} from './src/server/aiGateway.ts';
import { STUDENT_HELP_STYLES, findCatalogModel } from './src/lib/modelCatalog.ts';
import { evaluateSebPreflight } from './src/lib/sebPreflight.ts';
import { sealExamBundleForRequest, sealExamPayloadForRequest } from './src/server/examBundleSeal.ts';
import { formatRetryAfter, loginGuard } from './src/lib/security/auth/loginGuard.ts';
import {
  buildOfflineChatReply,
  buildOfflineLearningTaskResult,
} from './src/lib/offlineAiEngine.ts';
import {
  BUNDLED_TEKS_CASE_STANDARDS,
  TEKS_CATALOG_VERSION,
  canonicalizeTeksCode,
  evaluateQuestionAlignmentLocal,
  inferCognitiveDemand,
  parseTeksCaseCsv,
  verdictToPlainLabel,
  type AlignmentVerdict,
  type QuestionAlignmentSuggestion,
  type TeksCaseStandard,
} from './src/lib/teksAlignmentEngine.ts';
import { buildStudentSystemPromptGuardrails } from './src/lib/vaguePromptEngine.ts';
import { buildCoachAssessmentContext, buildCoachContextBlock } from './src/lib/coachContext.ts';
import { bindStimulusIds, stitchStimulusContext } from './src/lib/stimulusIntegrity.ts';
import {
  buildBatchInspectionPrompt,
  dataUrlToMediaPart,
  inspectResourceLocally,
  parseResourceInspection,
  summarizeInspections,
  type DetectedStimulus,
  type InspectableResource,
  type ResourceInspection,
} from './src/lib/resourceInspector.ts';
import {
  proposeAssessmentBlueprint,
  validateProposedBlueprint,
  type ProposedBlueprint,
} from './src/lib/assessmentBlueprintProposer.ts';
import { buildQualityRepairInstruction, validatePaperQuality } from './src/lib/paperQuality.ts';
import {
  buildStudentVaultEntryFromRequest,
  buildVaultContextDirective,
  legacyStrictnessForMode,
  normalizeStrictnessMode,
  normalizeStudentVaultState,
} from './src/lib/studentVaultContext.ts';
import { buildPlainAiBusyMessage } from './src/lib/aiRetryPolicy.ts';
import { validateSafeYouTubeUrl } from './src/lib/aiQuotaGate.ts';
import {
  discoverEducationalYouTubeVideos,
  verifyYouTubeVideo,
} from './src/server/youtubeService.ts';
import { buildPrepCoachSystemPrompt, sanitizePrepCoachReply } from './src/lib/prepCoachEngine.ts';
import { debateGradingRequestSchema, validateContract } from './src/lib/contracts/apiContracts.ts';
import { buildDebateGradingPrompt, gradeDebateSubmission } from './src/lib/debate/gradingEngine.ts';
import { TokenBucket, createDiagramService } from './src/server/diagramService.ts';
import { GuestAccessService } from './src/server/guestService.ts';
import { DrizzleGuestStore } from './src/db/guestRepositories.ts';
import { verifyGuestCookie } from './src/lib/guestAccess.ts';
import { loadRbacActor, requirePermission, requireRole, type RbacRequest } from './src/middleware/rbac.ts';
import {
  appendAdminAuditLog,
  getLatestAuditEntryHash,
  getRoleAssignment,
  hasAnyAdminAssignment,
  listAdminAuditLogs,
  listRoleAssignments,
  upsertRoleAssignment,
} from './src/db/rbacRepositories.ts';
import { buildAuditEntry, canClaimInitialAdmin, hasPermission, isOwner, parseOwnerPolicy } from './src/lib/rbac.ts';
import { consumeInvite, createInvite, findInviteByCodeHash, listInvites, revokeInvite } from './src/db/inviteRepositories.ts';
import {
  buildInviteDraft,
  canRedeemInvite,
  effectiveInvitedRole,
  generateInviteCode,
  hashInviteCode,
} from './src/lib/invites.ts';
import { verifyAuditLedger } from './src/lib/auditLedger.ts';
import { AdminService } from './src/server/adminService.ts';
import { DrizzleAdminStore } from './src/db/adminRepositories.ts';
import {
  generateExamPassword,
  generatePassphrase,
  generateStudentPinBatch,
} from './src/lib/security/credentialGenerator.ts';
import {
  VaultError,
  decryptVaultPayload,
  encryptVaultPayload,
  hashPassword,
  verifyPassword,
} from './src/lib/security/passwordVault.ts';
import {
  createSecurityVault,
  deleteSecurityVault,
  getSecurityVault,
  listSecurityVaults,
  toSummary,
} from './src/db/securityVaultRepositories.ts';
import { consumeJoinCode } from './src/lib/security/joinCodeConsumption.ts';
import { DrizzleJoinCodeRedemptionStore } from './src/db/joinCodeRepositories.ts';
import {
  generateSvgDiagramSvg,
  synthesizeCustomExamPaper,
  type CustomExamGenParams,
} from './src/lib/customExamGeneratorEngine.ts';
import { normalizePaperQuestions, originalityGenerationDirective } from './src/lib/generation/paperIntegrity.ts';
import { expandTeacherPrompt, summarizeExpandedPrompt } from './src/server/promptExpander.ts';
import { psychometricAuthoringDirective } from './src/lib/generation/psychometricAudit.ts';
import {
  decodeProfilePalettePayload,
  encodeCompactCustomPaletteForProfile,
} from './src/lib/themePersistenceEngine.ts';
import {
  authenticateLocalUser,
  claimTeacherRole,
  createGuestUser,
  findOrCreateStudentByCode,
  getOrCreateUser,
  hasTeacherAccount,
  registerLocalUser,
  updateUserProfile,
} from './src/db/users.ts';
import {
  addExtraTimeToAttempt,
  appendChatMessages,
  clearChatHistory,
  createAiTrainingExample,
  createCriterion,
  createGradingPrompt,
  createResourceFolder,
  createStudyArtifact,
  createSubject,
  deleteAcademicResource,
  deleteAiTrainingExample,
  deleteAssessment,
  deleteCriterion,
  deleteGradingPrompt,
  deleteResourceFolder,
  deleteStudyCard,
  deleteSubject,
  ensureNestedFolderPath,
  forceFinalizeAttempt,
  getAssessmentForEdit,
  getAssessmentProctoringEvents,
  getAssessmentsForBulkExport,
  getAttemptDeliveryMode,
  getAttemptExamBundle,
  getAttemptIntegrityContext,
  getAttemptRevisionDiff,
  getAttemptSebConfig,
  getAttemptStatus,
  getPeerReviewMatrix,
  getStudentAttemptDiagnostics,
  getStudentPersonalAnalytics,
  getStudentPublishedResults,
  getTeacherAnalyticsOverview,
  getTeacherAssessmentMatrix,
  insertStudyCards,
  joinAssessmentAttempt,
  listAiTrainingExamples,
  listAttemptMessages,
  listChatHistory,
  listGlobalExamSyllabusSummaries,
  listGradingPrompts,
  listPeerReviewAssessments,
  listPracticePapers,
  listResourceFoldersAndFiles,
  listStudentAttempts,
  listStudyArtifacts,
  listStudyCards,
  listTeacherAssessmentMessages,
  listTeacherAssessments,
  listTeacherAssessmentsPage,
  listTeacherSubjectsAndCriteria,
  lookupAssessmentByCode,
  lookupAssessmentSebConfig,
  pauseOrResumeAttempt,
  publishPeerReviewAttempt,
  recordProctorEvent,
  renameSubject,
  returnAttemptWithTimer,
  saveAssessmentWithQuestions,
  saveAttemptAiReport,
  saveGradesForAttempt,
  savePeerReviewGrades,
  sendAttemptMessage,
  setAttemptPublishOverride,
  startOrResumeAttempt,
  startTargetedRetry,
  submitAttempt,
  unlockProctoredAttempt,
  updateAcademicResourceAnalysis,
  updateAcademicResourceMetadata,
  updateAssessmentPatch,
  updateAssessmentSebTestingBypass,
  updateAssessmentTimingBatch,
  updateCriterion,
  updateStudyCardReview,
  updateSubject,
  upsertAcademicResource,
  upsertAttemptResponses,
} from './src/db/repositories.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Math.max(1, Number(process.env.PORT) || 3000);
const app = express();

function createGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('Server GEMINI_API_KEY is not configured. Add it in Secrets to enable AI features.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function createDecisionsClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('Server GEMINI_API_KEY is not configured. Add it in Secrets to enable Decisions API.');
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function sanitizeInlineSvg(rawSvg = ''): string {
  let svg = String(rawSvg || '').trim();
  if (!svg.startsWith('<svg')) return '';
  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '')
    .replace(/https?:\/\/[^\s"'<>]+/gi, '');
  if (!/xmlns=/.test(svg)) {
    svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/* ---------- Cloud SQL DTO Mappers (snake_case for UI parity) ---------- */

function toSubjectDto(s: any) {
  return {
    id: s.id,
    owner_id: s.ownerUid,
    name: s.name,
    parent_id: s.parentId || null,
    node_level: s.nodeLevel || (s.parentId ? 'sub_subject' : 'subject'),
    sort_order: Number(s.sortOrder ?? 0),
    curriculum: s.curriculum || 'IB MYP',
    description: s.description || '',
    created_at: s.createdAt,
  };
}

function toCriterionDto(c: any) {
  return {
    id: c.id,
    subject_id: c.subjectId,
    name: c.name,
    max_level: c.maxLevel,
    descriptor: c.descriptor || '',
    created_at: c.createdAt,
  };
}

function toAssessmentDto(a: any) {
  return {
    id: a.id,
    owner_id: a.ownerUid,
    subject_id: a.subjectId,
    sub_subject_id: a.subSubjectId || null,
    topic_id: a.topicId || null,
    subject_label: a.subjectLabel || '',
    subject_name: a.subjectName || a.subjectLabel || 'No subject',
    title: a.title,
    topic: a.topic || '',
    grade: a.grade || '',
    instructions: a.instructions || '',
    duration_minutes: a.durationMinutes,
    status: a.status,
    code: a.code,
    practice_only: Boolean(a.practiceOnly),
    multiple_attempts: Boolean(a.multipleAttempts),
    attempt_limit: Number(a.attemptLimit ?? 0),
    resume_allowed: Boolean(a.resumeAllowed),
    auto_submit: Boolean(a.autoSubmit),
    results_published: Boolean(a.resultsPublished),
    reveal_responses: Boolean(a.revealResponses),
    reveal_marks: Boolean(a.revealMarks),
    reveal_feedback: Boolean(a.revealFeedback),
    allow_peer_viewing: Boolean(a.allowPeerViewing),
    allow_peer_grading: Boolean(a.allowPeerGrading),
    peer_anonymize: a.peerAnonymize === undefined ? true : Boolean(a.peerAnonymize),
    is_creator: a.isCreator !== undefined ? Boolean(a.isCreator) : undefined,
    delivery_mode: a.deliveryMode || 'browser',
    lockdown_url: a.lockdownUrl || null,
    seb_browser_exam_key: a.sebBrowserExamKey || '',
    seb_config_key_hash: a.sebConfigKeyHash || '',
    seb_require_hash: Boolean(a.sebRequireHash),
    seb_allow_browser: Boolean(a.sebAllowStandardBrowser),
    has_quit_password: Boolean(a.sebQuitPasswordHash),
    has_seb_key: Boolean(a.sebBrowserExamKey || a.sebConfigKeyHash),
    exam_stakes: a.examStakes || 'FA',
    weight_percent: Number(a.weightPercent ?? 100),
    scheduled_start_at: a.scheduledStartAt ? new Date(a.scheduledStartAt).toISOString() : null,
    seal_until_start: Boolean(a.sealUntilStart),
    reference_files: Array.isArray(a.referenceFilesJson) ? a.referenceFilesJson : [],
    blueprint: a.blueprintJson || null,
    peer_rubric: Array.isArray(a.peerRubricJson) ? a.peerRubricJson : [],
    global_context: a.globalContext || '',
    ib_programme: a.ibProgramme || 'MYP 4–5',
    school_profile: a.schoolProfile || '',
    difficulty: String((a.blueprintJson && typeof a.blueprintJson === 'object' ? (a.blueprintJson as any).difficulty : '') || 'Standard'),
    focus_lock_enabled: a.focusLockEnabled === undefined ? true : Boolean(a.focusLockEnabled),
    max_focus_warnings: Number(a.maxFocusWarnings ?? 3),
    block_clipboard: a.blockClipboard === undefined ? true : Boolean(a.blockClipboard),
    question_count: a.questionCount ?? undefined,
    total_marks: a.totalMarks ?? undefined,
    attempt_count: a.attemptCount ?? undefined,
    joined_count: a.joinedCount ?? undefined,
    submission_count: a.submissionCount ?? undefined,
    created_at: a.createdAt,
    updated_at: a.updatedAt,
  };
}

/** Ultra-lean list projection: no stimulus blobs, SVG markup or attempt logs. */
function toAssessmentSummaryDto(a: any) {
  return {
    id: a.id,
    title: a.title,
    status: a.status,
    code: a.code,
    subject_label: a.subjectLabel || '',
    subject_name: a.subjectName || a.subjectLabel || 'No subject',
    topic: a.topic || '',
    grade: a.grade || '',
    duration_minutes: a.durationMinutes,
    practice_only: Boolean(a.practiceOnly),
    question_count: a.questionCount ?? undefined,
    total_marks: a.totalMarks ?? undefined,
    attempt_count: a.attemptCount ?? undefined,
    joined_count: a.joinedCount ?? undefined,
    submission_count: a.submissionCount ?? undefined,
    created_at: a.createdAt,
    updated_at: a.updatedAt,
  };
}

function toPeerReviewDto(p: any) {
  return {
    id: p.id,
    assessment_id: p.assessmentId,
    attempt_id: p.attemptId,
    question_id: p.questionId,
    reviewer_uid: p.reviewerUid,
    reviewer_name: p.reviewerName || 'Peer',
    marks_awarded: Number(p.marksAwarded ?? 0),
    criterion_marks: p.criterionMarks || {},
    rubric_scores: p.rubricScoresJson || {},
    feedback: p.feedback || '',
    workflow_status: p.workflowStatus || (p.isPublished ? 'published' : 'draft'),
    moderated_by: p.moderatedBy || null,
    moderation_note: p.moderationNote || '',
    is_published: Boolean(p.isPublished),
    published_at: p.publishedAt ? new Date(p.publishedAt).toISOString() : null,
    updated_at: p.updatedAt,
  };
}

function toQuestionDto(q: any) {
  return {
    id: q.id,
    assessment_id: q.assessmentId,
    position: q.position,
    parent_id: q.parentId || '',
    subpart_style: q.subpartStyle || 'alpha',
    label: q.label,
    prompt: q.prompt,
    source: q.source || '',
    image_data_url: q.imageDataUrl || '',
    media_caption: q.mediaCaption || '',
    video_data_url: q.videoDataUrl || '',
    youtube_url: q.youtubeUrl || '',
    youtube_start: Number(q.youtubeStart ?? 0),
    youtube_end: Number(q.youtubeEnd ?? 0),
    geogebra_config: q.geogebraConfig || '',
    graph_config: q.graphConfig || '',
    split_stimulus: Boolean(q.splitStimulus),
    proof_mode: Boolean(q.proofMode),
    bloom_level: q.bloomLevel || '',
    reference_files: Array.isArray(q.referenceFilesJson) ? q.referenceFilesJson : [],
    question_type: q.questionType || 'long',
    options: Array.isArray(q.options) ? q.options : [],
    marks: Number(q.marks ?? 1),
    criteria: Array.isArray(q.criteriaJson) ? q.criteriaJson : [],
    answer_key: q.answerKey || '',
    explanation: q.explanation || '',
  };
}

function toAttemptDto(a: any) {
  return {
    id: a.id,
    assessment_id: a.assessmentId,
    student_id: a.studentUid,
    student: { display_name: a.studentName || 'Student' },
    joined_at: a.joinedAt || a.startedAt,
    started_at: a.startedAt,
    ends_at: a.endsAt,
    submitted_at: a.submittedAt,
    status: a.status,
    extra_time_minutes: Number(a.extraTimeMinutes ?? 0),
    question_ids: a.questionIds || null,
    result_visibility_override: a.resultVisibilityOverride || 'inherit',
    published_at: a.publishedAt || null,
    focus_loss_count: Number(a.focusLossCount ?? 0),
    focus_loss_pardoned: Number(a.focusLossPardoned ?? 0),
    unlocked_at: a.unlockedAt || null,
    focus_away_seconds: Number(a.focusAwaySeconds ?? 0),
    proctor_locked: Boolean(a.proctorLocked),
    is_paused: Boolean(a.isPaused),
    paused_at: a.pausedAt || null,
    paused_remaining_seconds: a.pausedRemainingSeconds ?? null,
    ai_report: a.aiReportJson || null,
    marking_status: a.markingStatus || 'pending',
    earned_marks: a.earned_marks ?? null,
    total_marks: a.total_marks ?? null,
    score_percent: a.score_percent ?? null,
    scores_visible: Boolean(a.scores_visible),
    peer_review_published: Boolean(a.peer_review_published),
    revised_after_return: Boolean(a.aiReportJson?.revisedAfterReturn),
    returned_count: Number(a.aiReportJson?.returnedCount || 0),
    returned_at: a.aiReportJson?.returnedAt || null,
    assessment: a.assessment || undefined,
  };
}

function toProctorEventDto(e: any) {
  return {
    id: e.id,
    assessment_id: e.assessmentId,
    attempt_id: e.attemptId,
    student_id: e.studentUid,
    event_type: e.eventType,
    duration_seconds: Number(e.durationSeconds ?? 0),
    detail: e.detail || '',
    created_at: e.createdAt,
  };
}

function toAiTrainingDto(t: any) {
  return {
    id: t.id,
    subject: t.subject || '',
    programme: t.programme || 'MYP 4–5',
    command_term: t.commandTerm || '',
    question_prompt: t.questionPrompt,
    markscheme: t.markscheme || '',
    student_sample: t.studentSample,
    awarded_score: t.awardedScore,
    examiner_notes: t.examinerNotes || '',
    created_at: t.createdAt,
  };
}

function toExamMessageDto(m: any) {
  return {
    id: m.id,
    assessment_id: m.assessmentId,
    attempt_id: m.attemptId,
    sender_id: m.senderUid,
    sender_name: m.senderName || 'User',
    sender_role: m.senderRole || 'student',
    content: m.content,
    created_at: m.createdAt,
  };
}

function toGradingPromptDto(p: any) {
  return {
    id: p.id,
    title: p.title,
    prompt_text: p.promptText,
    created_at: p.createdAt,
  };
}

function toStudyCardDto(c: any) {
  return {
    id: c.id,
    owner_id: c.ownerUid,
    subject: c.subject || '',
    front: c.front,
    back: c.back,
    interval_days: Number(c.intervalDays ?? 0),
    review_count: Number(c.reviewCount ?? 0),
    next_review_at: c.nextReviewAt,
    last_reviewed_at: c.lastReviewedAt,
    created_at: c.createdAt,
  };
}

async function resolveOptionalUid(req: express.Request): Promise<string | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.split('Bearer ')[1].trim();
  if (!token) return null;
  if (token.startsWith('pt_')) {
    return verifyPapertrailToken(token)?.uid || null;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    return decoded.uid || null;
  } catch {
    return null;
  }
}

function isVerifiedOwnerPreview(req: AuthedRequest, ownerUid?: string | null): boolean {
  const requested =
    req.query?.owner_preview === '1' ||
    req.header('X-Papertrail-Owner-Preview') === '1' ||
    Boolean((req.body as any)?.owner_preview);
  return Boolean(requested && ownerUid && req.uid && req.uid === ownerUid);
}

/* ---------- Structured AI Tasks (gemini-4-hydrogen, free-tier) ---------- */

interface LearningTaskSpec {
  systemInstruction: string;
  prompt: string;
  responseSchema: Record<string, unknown>;
}

function formatTrainingExamplesContext(examples: any[]): string {
  if (!examples.length) return '';
  const sample = examples.slice(0, 6).map((ex, i) => ({
    exemplar: i + 1,
    programme: ex.programme || '',
    subject: ex.subject || '',
    command_term: ex.commandTerm ?? ex.command_term ?? '',
    question_prompt: String(ex.questionPrompt ?? ex.question_prompt ?? '').slice(0, 400),
    markscheme: String(ex.markscheme || '').slice(0, 400),
    student_sample: String(ex.studentSample ?? ex.student_sample ?? '').slice(0, 700),
    awarded_score: ex.awardedScore ?? ex.awarded_score ?? '',
    examiner_notes: String(ex.examinerNotes ?? ex.examiner_notes ?? '').slice(0, 400),
  }));
  return (
    '\n\nTEACHER IB CALIBRATION EXEMPLARS (Match this exact marking strictness, score ceiling, and examiner tone):\n' +
    JSON.stringify(sample)
  );
}

function inferCurriculumBoard(programme = '', explicitBoard = ''): 'IB' | 'Cambridge' | 'CBSE' | 'Universal' {
  const b = String(explicitBoard || '').trim();
  if (b === 'IB' || b === 'Cambridge' || b === 'CBSE' || b === 'Universal') return b;
  const p = String(programme || '').toLowerCase();
  if (p.includes('cambridge') || p.includes('igcse') || p.includes('a-level') || p.includes('o-level')) return 'Cambridge';
  if (p.includes('cbse') || p.includes('ncert')) return 'CBSE';
  if (p.includes('ib') || p.includes('myp') || p.includes('pyp')) return 'IB';
  return 'Universal';
}

function boardExaminerRules(board: 'IB' | 'Cambridge' | 'CBSE' | 'Universal'): string {
  if (board === 'Cambridge') {
    return 'CAMBRIDGE (IGCSE / AS / A-LEVEL) MARKING DISCIPLINE: Enforce strict Method (M1), Accuracy (A1), Independent (B1), and Explanation (E1) mark separation. Correct final numerical values without explicit valid working earn zero M-marks. Missing physical units, incorrect significant figures (must be 3 s.f. unless otherwise stated), or imprecise syllabus phrasing immediately forfeit A1/B1 marks.';
  }
  if (board === 'CBSE') {
    return 'CBSE BOARD MARKING DISCIPLINE: Apply strict official CBSE Marking Scheme value-points and step-marking allocation. Deduct marks immediately for missing formula statement, incorrect algebraic substitution, omitted S.I. units, unlabeled diagrams/directions, or missing mandatory NCERT technical terms.';
  }
  if (board === 'IB') {
    return 'IB EXAMINER MARKING DISCIPLINE: Enforce strict IB command-term execution ("Outline", "Explain", "Analyse", "Evaluate", "To what extent") and criterion band ceilings. Mere narrative/definitions on an Evaluate/Analyse prompt cap the score in the lowest descriptor band (<= 25%).';
  }
  return 'UNIVERSAL STRICT CHIEF-EXAMINER DISCIPLINE: Award marks strictly for verified conceptual steps, accurate evidence, and explicit technical precision. Never award points for vague prose or restating the question.';
}

function programmeCalibrationRules(programme = '', board: 'IB' | 'Cambridge' | 'CBSE' | 'Universal' = 'Universal'): string {
  const p = String(programme || '').toLowerCase();
  if (p.includes('kindergarten') || p.includes('early years')) {
    return 'AGE CALIBRATION (Kindergarten / Early Years, ages 4–6): Keep prompts playful, concrete, sensory/visual, and joyful. Do NOT fail answers for adult spelling, grammar, or formal jargon — reward genuine understanding and effort warmly with clear 1-sentence encouragement.';
  }
  if (p.includes('pyp')) {
    return 'AGE CALIBRATION (IB PYP, ages 6–11): Frame around inquiry concepts, plain child-friendly vocabulary, and clear "I wonder / because" reasoning. Assess conceptual clarity honestly without DP-level penalization.';
  }
  if (p.includes('myp 1') || p.includes('myp 2') || p.includes('myp 3')) {
    return 'LEVEL CALIBRATION (IB MYP 1–3): Enforce clear command terms ("Describe", "Explain", "Compare") and foundational evidence without expecting DP university rigor.';
  }
  if (p.includes('dp hl') || p.includes('a-level') || p.includes('class 12')) {
    return `MAXIMUM RIGOR CALIBRATION (${programme} / ${board}): Zero leniency. Require formal proofs/derivations, exact technical terminology, edge-case evaluation, explicit units/3 s.f., and multi-perspective critique where applicable.`;
  }
  return `STANDARD LEVEL CALIBRATION (${programme || 'Secondary'} / ${board}): Enforce explicit markscheme points, command terms, accurate terminology, and complete working steps.`;
}

function buildLearningTask(
  body: Record<string, unknown>,
  trainingExamples: any[] = [],
  onlineResearchContext = '',
  hierarchyResourceContext = '',
  youtubePromptContext = '',
  newsPromptContext = '',
): LearningTaskSpec {
  const rawTask = String(body.task || '');
  const task = rawTask === 'paper_generate' ? 'paper' : rawTask;
  const explicitVault =
    body.student_vault_state ?? body.studentVaultState ?? body.vault_context ?? body.vaultContext;
  const derivedVaultEntry = buildStudentVaultEntryFromRequest(body as Record<string, any>);
  const vaultState = normalizeStudentVaultState(
    explicitVault ?? (derivedVaultEntry ? [derivedVaultEntry] : []),
  );
  const vaultPurpose: 'maker' | 'grader' =
    task === 'grading_assist' || task === 'grade_whole_paper' ? 'grader' : 'maker';
  const vaultDirective = buildVaultContextDirective(vaultState, { purpose: vaultPurpose });
  const vaultPrimaryMode = vaultState[0]?.strictnessMode;
  const explicitStrictnessMode = String(body.strictness_mode || '').trim();

  if (task === 'paper') {
    const sectionsSpec = Array.isArray(body.sections_spec) ? body.sections_spec : [];
    const totalRequestedQuestions = sectionsSpec.length
      ? sectionsSpec.reduce((sum: number, s: any) => sum + (Array.isArray(s?.questions) ? s.questions.length : Number(s?.questionCount) || 1), 0)
      : Number(body.count) || 8;
    const count = Math.max(1, Math.min(250, totalRequestedQuestions));
    const useCriteria = body.use_criteria !== false;
    const criteriaList = useCriteria && Array.isArray(body.criteria) ? body.criteria : [];
    const criteriaTargets = useCriteria && Array.isArray(body.criteria_targets) ? body.criteria_targets : [];
    const examStakes = String(body.exam_stakes || 'FA');
    const ibProgramme = String(body.ib_programme || 'MYP 4–5');
    const board = inferCurriculumBoard(ibProgramme, String(body.board || ''));
    const boardProfile = resolveBoardProfile(ibProgramme, String(body.board || ''));
    const adaptiveDirective = buildAdaptiveSynthesisDirective(
      buildAdaptiveSynthesisProfile(body as Record<string, any>),
    );
    const difficulty = String(body.difficulty || 'balanced');
    const globalContext = String(body.global_context || '').trim();
    const schoolProfile = String(body.school_profile || '').trim();
    const statementOfInquiry = String(body.statement_of_inquiry || '').trim();
    const subSubjectName = String(body.sub_subject_name || '').trim();
    const topicNodeName = String(body.topic_name || '').trim();
    const weakSpots = Array.isArray(body.weak_spots) ? body.weak_spots : [];
    const includeSections = sectionsSpec.length > 0 || body.include_sections !== false;
    const authorMode = String(body.author_mode || 'standard');
    const levelCalib = programmeCalibrationRules(ibProgramme, board);
    const boardUpdatesBrief = formatBoardSyllabusUpdatesContext(board, ibProgramme);
    const paperMedia =
      body.paper_media && typeof body.paper_media === 'object'
        ? (body.paper_media as Record<string, unknown>)
        : {};
    const mediaImageCaption = String(paperMedia.image_caption || paperMedia.caption || '').trim();
    const mediaVideoUrl = String(paperMedia.video_url || '').trim();
    const mediaVideoCaption = String(paperMedia.video_caption || paperMedia.caption || '').trim();
    const hasTeacherMedia = Boolean(paperMedia.image_data_url || paperMedia.has_video || mediaVideoUrl);

    const mediaGenerationEnabled = body.include_generated_media !== false;
    const stimulusDirective =
      `${STIMULUS_MEDIA_AUTHORING_DIRECTIVE}\n` +
      `${MEDIA_INTEGRATION_NUANCE_DIRECTIVE}\n` +
      `Media generation: ${
        mediaGenerationEnabled
          ? 'ENABLED (generate stimuli, diagram specs, and verified-video search queries where they add assessment value).'
          : 'DISABLED (do not request diagrams or videos; still write concise self-contained text stimuli where required).'
      }` +
      (mediaGenerationEnabled
        ? `\nMEDIA SLA (MANDATORY): at least ${Math.min(2, count)} question(s) must set needs_diagram: true with a renderable image_prompt (and diagram_topic), and at least one question must emit a precise youtube_search_query${
            hasTeacherMedia ? ' or use the teacher-supplied media' : ''
          }. A paper that leaves every media field empty while media generation is ENABLED is a defect.`
        : '') +
      '\nSTIMULUS INTEGRITY (HARD RULE): any question whose prompt references a figure, graph, table, source, extract, case study, or says "shown below" MUST carry that material in its own `source` or `stimulus_text` (or a real diagram/video field). Never point at material that is not printed with the question.';

    const teacherMediaPrompt = hasTeacherMedia
      ? '\nTEACHER-SUPPLIED STIMULUS (AUTHORITATIVE SOURCE MATERIAL, NOT A QUESTION):\n' +
        (paperMedia.image_data_url
          ? `- An image is attached to this request. Analyse it carefully and build at least one question that genuinely requires interpreting its labels, data, or structure.${mediaImageCaption ? ` Teacher caption: ${mediaImageCaption}` : ''}\n`
          : '') +
        (paperMedia.has_video || mediaVideoUrl
          ? `- A teacher video stimulus is supplied.${mediaVideoUrl ? ` Link: ${mediaVideoUrl.slice(0, 500)}` : ''}${mediaVideoCaption ? ` Caption: ${mediaVideoCaption}` : ''}. Build a question or section that references this clip, set \`media_placement\`, and emit a verification-friendly \`youtube_search_query\` if the exact link is not safe. Include \`youtube_start\`/\`youtube_end\` only when the clip segment is known.\n`
          : '') +
        '- Attach the teacher stimulus to the most relevant content/section/item using `media_placement`; do not ignore or contradict it.\n'
      : '';

    const authorModeDirective =
      authorMode === 'apostol_proof'
        ? 'AUTHOR MODE — APOSTOL PROOF & DERIVATION: Craft rigorous, multi-step proof, derivation, invariance, and edge-case questions ("Show that", "Prove by induction or contradiction", "Deduce whether...") paired with `proof_mode: true` on formal proof items and complete lemma-by-lemma answer keys.'
        : authorMode === 'ib_examiner'
          ? 'AUTHOR MODE — IB CRITERION A–D EXAMINER: Balance command terms strictly across Knowledge (Criterion A), Investigation/Patterns (Criterion B), Reasoning/Communication (Criterion C), and Real-World Application (Criterion D), specifying rubric bands cleanly in `answer_key`.'
          : authorMode === 'socratic_counterexample'
            ? 'AUTHOR MODE — SOCRATIC COUNTEREXAMPLE MODE: Include false claims to refute, boundary edge cases, and "Find a counterexample or repair the statement" prompts that expose shallow heuristics.'
            : authorMode === 'trap_auditor'
              ? 'AUTHOR MODE — TRAP & EDGE-CASE AUDITOR: Pair every concept with high-discrimination distractors, missing-unit or sign-flip traps, and diagnostic explanations noting common misconceptions.'
              : '';

    const difficultyGuidance =
      difficulty === 'crusher'
        ? 'BEYOND-SCHOOL "SCHOOL-PAPER CRUSHER" MODE (ELITE RIGOR + NON-DEMOTIVATING BREAKTHROUGH COACHING): Engineer unseen, multi-layered synthesis problems calibrated ONE FULL TIER HARDER than real school exams—so once a student conquers this practice paper, ordinary school exams feel effortless. Combine unfamiliar contexts, boundary/edge-case traps, inverted phrasing, and multi-concept chaining (no copy-paste textbook exercises). CRITICAL MOTIVATION RULE: NEVER shame or overwhelm—on EVERY gradable question, populate `coach_tip` with a crisp, empowering 1–2 sentence Breakthrough Strategy (e.g., "Unlocking move: isolate the limiting condition before substituting; this single check separates top-5% scripts from the pack.") and write crystal-clear step-by-step markschemes in `answer_key` so even a struggling student learns HOW elite thinkers attack tough problems.'
        : difficulty === 'toughest'
          ? 'ULTRA-CHALLENGING / TOUGHEST EXAM FROM SCRATCH: Engineer top-differentiation, unseen, Olympiad/Paper-2/Paper-3 caliber questions that CANNOT be solved by rote recall. Require multi-step analytical synthesis, unfamiliar real-world stimulus interpretation, boundary/edge-case traps, and cross-topic transfer. Whenever mathematical, scientific, statistical, or economic expressions appear, format them cleanly using standard LaTeX delimiters (`$...$` inline, `$$...$$` for key equations). Every `answer_key` must contain an uncompromising step-by-step markscheme (M1/A1/B1, CBSE value-points, or IB criterion bands) including common traps students fall into, plus an encouraging `coach_tip` hinting at the first key mental pivot.'
          : difficulty === 'rigorous'
            ? 'RIGOROUS SUMMATIVE STANDARD: Challenge upper-band students with authentic multi-part questions, clean LaTeX (`$...$` / `$$...$$`) for equations where applicable, strict point-by-point markschemes, and a brief `coach_tip`.'
            : 'CLEAR BALANCED PROGRESSION: Scaffold from foundational checks to core application and one rich extended transfer item. Use crisp LaTeX (`$...$` / `$$...$$`) wherever formulas or symbols appear and include a concise `coach_tip`.';

    const sophisticationDirective =
      'ASSESSMENT SOPHISTICATION (NON-NEGOTIABLE):\n' +
      '- Ban bare recall filler ("Define X", "List 3 points", "State...") unless the teacher explicitly asked for recall. Every item must sit inside a fresh scenario, dataset, or printed stimulus.\n' +
      '- Prefer multi-part items ((a), (b), (c)) that climb from application to analysis to evaluation, each part anchored in the same stimulus.\n' +
      '- If STIMULUS BLOCKS are supplied, set `stimulus_id` on every question that uses one; never write "the table above" without the printed material.\n' +
      '- MCQs need 3–5 plausible, homogeneous options drawn from real misconceptions; fill `distractor_rationales` with one line per incorrect option naming the misconception it represents.\n' +
      '- Include at least one cross-topic transfer item and one item where students interpret data they did not collect.\n' +
      '- Set `bloom_level` on every gradable question and keep the requested Blueprint Bloom mix.';

    const criteriaDirective = !useCriteria
      ? 'RUBRIC CRITERIA MODE: DISABLED (POINTS-ONLY PAPER). Do NOT reference rubric criterion categories or IB criterion letters—allocate marks purely via raw question points and step-by-step markschemes (`answer_key`). Leave `criterion_name` empty `""`.'
      : criteriaTargets.length > 0
        ? 'CUSTOM CRITERIA & POINT BUDGETS (MUST FOLLOW EXACTLY): Tag every gradable question with `criterion_name` matching one of these exact criteria, and distribute question `marks` so each criterion accumulates approximately its target marks:\n' +
          JSON.stringify(
            criteriaTargets.map((c: any) => ({
              name: c.name,
              target_points: c.maxMarks ?? c.max_marks ?? c.max_level ?? 0,
              focus: c.focus || '',
            })),
          )
        : criteriaList.length > 0
          ? `RUBRIC CRITERIA: Align gradable questions cleanly across these subject criteria and set \`criterion_name\` accordingly: ${criteriaList
              .map((c: { name?: string; max_level?: number }) => `${c.name} (max ${c.max_level})`)
              .join(', ')}.`
          : 'RUBRIC CRITERIA: Match board command-term standards cleanly; leave `criterion_name` blank if no subject criteria are supplied.';

    const boardArchitecture =
      board === 'Cambridge'
        ? 'Format in authentic Cambridge Assessment (IGCSE / AS / A-Level) paper style: structured tiered parts (a), (b)(i), (b)(ii), exact Cambridge command words ("State", "Deduce", "Determine", "Show that", "Evaluate"), numeric precision prompts (e.g. 3 s.f., units), and explicit M1/A1/B1 mark breakdowns in answer_key.'
        : board === 'CBSE'
          ? 'Format in authentic CBSE Board Sample/Board Question Paper style: clear Competency-Based / Assertion-Reasoning / Case-Study Source-Based Sections + Short Answer & Long Answer questions with step-by-step NCERT value-point markschemes and S.I. units in answer_key.'
          : board === 'IB'
            ? 'Format in authentic International Baccalaureate (IB PYP/MYP/DP) assessment style aligned with Bloom’s Taxonomy, Global Context stimuli, command terms ("Outline", "Explain", "Analyse", "Evaluate", "To what extent"), and criterion-level rubric points in answer_key.'
            : 'Format cleanly with logical Sections, stimulus Data/Text Content blocks, varied question types, and airtight step-by-step markschemes in answer_key.';

    const stakesGuidance =
      examStakes === 'Final Exam' || examStakes === 'Term End'
        ? 'High-stakes formal examination: structure with clearly named `section` dividers (marks: 0) and rich empirical data/source `content` items (marks: 0) followed by demanding multi-part questions.'
        : examStakes === 'SA'
          ? 'Summative Assessment (SA): include structured sections, unseen stimulus material (`content` or question `source`), and steep progression to top-band evaluation.'
          : 'Formative / Practice check: crisp progression checking exact conceptual mastery, terminology, and multi-step reasoning.';

    const sectionNumberingSpec = sectionsSpec.length
      ? 'STRICT TEACHER BLUEPRINT SPECIFICATION (YOU MUST MATCH EVERY SECTION, QUESTION COUNT, QUESTION TYPE, LABEL, AND EXACT MARK ALLOCATION):\n' +
        JSON.stringify(sectionsSpec) +
        '\nEmit one `question_type: "section"` item (marks: 0) at the start of each section, followed by the exact requested questions for that section with exact `label`, `question_type`, and exact `marks`.'
      : includeSections
        ? 'STRUCTURE & HIERARCHICAL NUMBERING (MANDATORY):\n' +
          '- Organize the paper into logical `section` headers (`question_type: "section"`, `marks: 0`, `label: "Section 1"`, `"Section 2"`, etc.). Put concise TBA / timing & section instructions inside each section\'s `source` field (e.g. `"TBA · 20 mins · Answer all questions cleanly"`).\n' +
          '- Immediately below each Section, number EVERY gradable question using `SectionNumber.QuestionNumber` format: `1.1`, `1.2`, `1.3` under Section 1, then `2.1`, `2.2`, `2.3` under Section 2.\n' +
          '- Where quantitative data, comparative evidence, or step markschemes help clarity, include properly formatted GitHub-flavored Markdown tables (`| Column A | Column B |` followed by `|---|---|`).\n' +
          '- Mix question types purposefully across sections (`multiple_choice`, `fill_blank`, `short`, `numeric`, `calculation_sci`, `long`, and `geogebra_graph` when geometry/functions apply) so the paper feels authentic and engaging rather than repetitive essays.\n'
        : '';

    return {
      systemInstruction:
        `You are an elite Chief Examination Paper Setter across Kindergarten/Early Years, IB (PYP/MYP/DP), Cambridge (CAIE), and CBSE boards. ` +
        `${levelCalib} ${boardArchitecture} ${stakesGuidance} ${authorModeDirective} ${difficultyGuidance} ${sophisticationDirective} ${criteriaDirective} ${sectionNumberingSpec}` +
        `\n\n${EXAM_NUANCE_INTEGRATION_DIRECTIVE}` +
        `\n\n${buildUniversalBoardDirective(boardProfile)}` +
        `\n\n${buildBoardAuthenticityDirective({
          board,
          programme: ibProgramme,
          subject: String(body.subject || topicNodeName || subSubjectName || ''),
          questionCount: count,
          totalMarks: Number(body.total_marks || body.totalMarks) || undefined,
          criteria: criteriaTargets.length ? criteriaTargets : criteriaList,
          includeStimuli: mediaGenerationEnabled,
        })}` +
        `\n\n${adaptiveDirective}` +
        (vaultDirective ? `\n\n${vaultDirective}` : '') +
        `\n\n${stimulusDirective}\n\nCURRENT BOARD SYLLABUS & EXAMINER REPORT ALIGNMENT:\n${boardUpdatesBrief}\n\n` +
        'Include structural `section` headers (marks: 0) and stimulus `content` source blocks (marks: 0) alongside gradable questions (`long`, `short`, `fill_blank`, `multiple_choice`, `multiple_select`, `true_false`, `numeric`, `geogebra_graph`, `calculation_sci`, `multimedia_response`). ' +
        'Use `$...$` and `$$...$$` LaTeX formatting whenever formulas, fractions, powers, integrals, vectors, chemical equations, or symbols are needed, and use clean Markdown tables (`| ... |`) whenever tables appear. For `geogebra_graph` or function questions, optionally fill `graph_config` (e.g. `f(x)=x^2 - 4; g(x)=2x`). Set `proof_mode: true` when a step-by-step mathematical proof scratchpad fits best. Never invent fake references.',
      prompt:
        `Curriculum Board: ${board}\n` +
        `Programme / Level: ${ibProgramme}\n` +
        `Exam Stakes: ${examStakes}\n` +
        `Authoring Mode: ${authorMode}\n` +
        `Target Difficulty: ${difficulty.toUpperCase()}\n` +
        `Subject Hierarchy: ${[body.subject, subSubjectName, topicNodeName].filter(Boolean).join(' > ') || 'General'}\n` +
        `Grade/Year: ${body.grade || 'Not specified'}\n` +
        `Topic: ${body.topic || topicNodeName || 'From notes'}\n` +
        (globalContext ? `IB Global Context: ${globalContext}\n` : '') +
        (statementOfInquiry ? `Statement of Inquiry / Focus: ${statementOfInquiry}\n` : '') +
        (schoolProfile ? `School Profile & Pedagogical Style: ${schoolProfile}\n` : '') +
        `Target gradable question count: ${count} (${includeSections ? 'include Section headers with TBA timing & nested 1.1, 1.2, 2.1 numbering' : 'questions only'})\n` +
        (weakSpots.length
          ? `\nSTUDENT ADAPTIVE WEAK SPOTS TO TARGET & TRANSFORM INTO STRENGTHS:\n${JSON.stringify(weakSpots.slice(0, 8))}\nBuild escalating drills targeting these exact error patterns, paired with crisp \`coach_tip\` cues.\n`
          : '') +
        (hierarchyResourceContext
          ? `\nSCOPED TEACHER RESOURCE LIBRARY MATERIAL (Ground unseen, original questions in these exact subject/sub-subject/topic materials):\n${hierarchyResourceContext.slice(0, 12000)}\n`
          : '') +
        (onlineResearchContext
          ? `\nLIVE ONLINE SYLLABUS, EXAMINER REPORT & EMPIRICAL DATA BRIEFING (use real syllabus objectives, challenging traps, and verified facts below to craft original unseen questions):\n${onlineResearchContext.slice(0, 7000)}\n`
          : '') +
        (youtubePromptContext ? `\n${youtubePromptContext}\n` : '') +
        (newsPromptContext ? `\n${newsPromptContext}\n` : '') +
        teacherMediaPrompt +
        `\nTeacher Notes / Source material / Syllabus extract:\n${String(body.material || '').slice(0, 16000)}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          paper: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              topic: { type: Type.STRING },
              instructions: { type: Type.STRING },
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    prompt: { type: Type.STRING },
                    source: { type: Type.STRING },
                    stimulus_text: { type: Type.STRING },
                    media_caption: { type: Type.STRING },
                    needs_diagram: { type: Type.BOOLEAN },
                    diagram_topic: { type: Type.STRING },
                    image_prompt: { type: Type.STRING },
                    youtube_search_query: { type: Type.STRING },
                    youtube_url: { type: Type.STRING },
                    youtube_start: { type: Type.NUMBER },
                    youtube_end: { type: Type.NUMBER },
                    media_placement: { type: Type.STRING },
                    split_stimulus: { type: Type.BOOLEAN },
                    question_type: {
                      type: Type.STRING,
                      enum: [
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
                      ],
                    },
                    options: { type: Type.ARRAY, items: { type: Type.STRING } },
                    marks: { type: Type.NUMBER },
                    criterion_name: { type: Type.STRING },
                    answer_key: { type: Type.STRING },
                    explanation: { type: Type.STRING },
                    coach_tip: { type: Type.STRING },
                    bloom_level: { type: Type.STRING },
                    stimulus_id: { type: Type.STRING },
                    distractor_rationales: { type: Type.ARRAY, items: { type: Type.STRING } },
                    graph_config: { type: Type.STRING },
                    proof_mode: { type: Type.BOOLEAN },
                  },
                  required: ['label', 'prompt', 'question_type', 'marks', 'answer_key', 'explanation'],
                },
              },
            },
            required: ['title', 'topic', 'instructions', 'questions'],
          },
        },
        required: ['paper'],
      },
    };
  }

  if (task === 'answer_guides') {
    const questionsList = Array.isArray(body.questions) ? body.questions.slice(0, 20) : [];
    return {
      systemInstruction:
        'You are an academic rubric & answer-key assistant. For each question, produce a concise, accurate model ' +
        'answer_key (for objective questions, state the exact expected answer; for open questions, list key marking ' +
        'points) and a student-friendly self-check explanation.',
      prompt:
        `Subject: ${body.subject || 'General'}\nGrade: ${body.grade || 'General'}\nTopic: ${body.topic || 'General'}\n\n` +
        `Questions:\n${JSON.stringify(
          questionsList.map((q: Record<string, unknown>, index: number) => ({
            index,
            label: q.label || String(index + 1),
            question_type: q.question_type,
            marks: q.marks,
            source: q.source || '',
            prompt: q.prompt,
            options: q.options || [],
          })),
        )}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          guides: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                index: { type: Type.INTEGER },
                answer_key: { type: Type.STRING },
                explanation: { type: Type.STRING },
              },
              required: ['index', 'answer_key', 'explanation'],
            },
          },
        },
        required: ['guides'],
      },
    };
  }

  if (task === 'flashcards') {
    const count = Math.max(4, Math.min(20, Number(body.count) || 12));
    return {
      systemInstruction:
        'You design spaced-repetition flashcards grounded in retrieval practice and atomic knowledge principles. ' +
        'Each card must test ONE clear concept with an active-recall prompt on the front and a crisp, accurate answer ' +
        'plus a brief why/memory hook on the back. Base cards strictly on the provided material.',
      prompt: `Subject: ${body.subject || 'General'}\nTarget count: ${count}\n\nNotes:\n${String(body.material || '').slice(0, 18000)}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          cards: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                front: { type: Type.STRING },
                back: { type: Type.STRING },
              },
              required: ['front', 'back'],
            },
          },
        },
        required: ['cards'],
      },
    };
  }

  if (task === 'debate') {
    return {
      systemInstruction:
        'You are a Socratic debate & argumentation coach grounded in Toulmin argumentation and IBM Project Debater ' +
        'principles (claim, evidence relevance, stance, counterargument, rebuttal). Never write the speech for the ' +
        'student. Diagnose strengths and gaps concisely, and ask 3 sharp questions to help them strengthen their case.',
      prompt:
        `Motion: ${body.motion}\nSide: ${body.side}\n` +
        `Referenced sources: ${JSON.stringify(body.sources || [])}\n\n` +
        `Student argument:\n${String(body.argument || '').slice(0, 5000)}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          feedback: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              claim: { type: Type.STRING },
              evidence: { type: Type.STRING },
              counterargument: { type: Type.STRING },
              rebuttal: { type: Type.STRING },
              next_step: { type: Type.STRING },
              questions: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['summary', 'claim', 'evidence', 'counterargument', 'rebuttal', 'next_step', 'questions'],
          },
        },
        required: ['feedback'],
      },
    };
  }

  if (task === 'grading_assist') {
    const qLabel = String(body.question_label || '').trim();
    const totalQs = Number(body.total_questions || 1);
    const paperTitle = String(body.paper_title || '').trim();
    const ibProgramme = String(body.ib_programme || '');
    const customPrompt = String(body.custom_prompt || '').trim();
    const isEarlyAge = /kindergarten|early years|\bpyp\b/i.test(ibProgramme);
    const strictness = explicitStrictnessMode
      ? legacyStrictnessForMode(normalizeStrictnessMode(explicitStrictnessMode))
      : isEarlyAge && !customPrompt
        ? 'balanced'
        : String(body.strictness || 'ultra_strict');
    const board = inferCurriculumBoard(ibProgramme, String(body.board || ''));
    const schoolProfile = String(body.school_profile || '').trim();
    const rawAnswer = String(body.answer || '').trim();
    const answerIsEmpty = !rawAnswer || rawAnswer.toLowerCase() === 'no response';
    const examplesCtx = formatTrainingExamplesContext(trainingExamples);
    const isLangLit = isIbLangLitContext(String(body.subject || paperTitle), ibProgramme, String(body.prompt || ''));
    const levelCalib = programmeCalibrationRules(ibProgramme, board);
    const boardUpdatesBrief = formatBoardSyllabusUpdatesContext(board, ibProgramme);
    const strictDirectives =
      (strictness === 'ultra_strict'
        ? `\n\n${levelCalib}\n\n${ULTRA_STRICT_EXAMINER_PROMPT}\n\n${boardExaminerRules(board)}\n\n${boardUpdatesBrief}${isLangLit ? `\n\n${IB_LANG_LIT_STRICT_RUBRIC}` : ''}`
        : strictness === 'brutal_ib'
          ? `\n\n${levelCalib}\n\n${BRUTAL_IB_EXAMINER_PROMPT}\n\n${boardExaminerRules(board)}\n\n${boardUpdatesBrief}${isLangLit ? `\n\n${IB_LANG_LIT_STRICT_RUBRIC}` : ''}`
          : `\n\n${levelCalib}\n\n${boardExaminerRules(board)}\n\n${boardUpdatesBrief}`) +
      `\n\n${MARKING_LEDGER_PROTOCOL}\n\n${MEDIA_AWARE_GRADING_PROTOCOL}`;

    return {
      systemInstruction:
        (strictness === 'ultra_strict'
          ? `You are a ZERO-MERCY Chief Examiner (${board}) marking ONE individual student answer at maximum official examination strictness. Zero sympathy marks, zero grade inflation, zero benefit of the doubt. `
          : strictness === 'brutal_ib'
            ? `You are a rigorous senior ${board} Chief Examiner marking ONE individual student answer strictly against official markschemes and command terms. `
            : `You are an experienced ${board} (${ibProgramme || 'Primary/Formative'}) educator marking ONE individual student answer with clear constructive rigor. `) +
        'Pair uncompromising mark strictness with motivating, concrete breakthrough coaching so even weak students see the exact 1-step lever to jump a band without softening the score.\n\n' +
        'CRITICAL CONSISTENCY RULES (MUST FOLLOW):\n' +
        '1. You are commenting on ONE SINGLE QUESTION ONLY (not a whole exam paper). NEVER write "This assessment asks", "The assessment asks", "Across this assessment", "In this test overall", or "This paper tests". Instead, speak directly about "this question", "your response", or the specific concept/command term here.\n' +
        '2. NEVER output textbook headings or labels like "Feed Up:", "Feed Back:", "Feed Forward:", "Strengths:", or "Next Steps:". Write 2–4 flowing, concise sentences in plain examiner prose.\n' +
        '3. If the student actually wrote text, quote a brief 3–7 word phrase from their answer so they know you genuinely read their work, state clearly what earned credit vs. what markscheme point, unit/working step, or command-term execution is missing for full marks, and end with the exact missing requirement.\n' +
        '4. If the student left the answer blank or wrote "No response", assign 0 marks immediately and state cleanly what exact steps/points were required.\n' +
        '5. End `feedback` with a compact Markdown markscheme breakdown table separated by a blank line:\n' +
        '| Markscheme Point / Criterion | Max | Awarded | Exact Evidence / Reason |\n|---|---|---|---|\n(one row per mark point/criterion whose Awarded sum equals suggested_marks).\n' +
        '6. Populate `examiner_verdict` with a concise 4–8 word verdict ("Zero-inflation strict · Missed A1 unit precision") and `comeback_reframe` with 1 motivating, specific sentence showing the fastest lever to reclaim the lost marks on their next attempt.\n' +
        '7. Suggest tentative marks strictly within each criterion\'s max_marks.' +
        (schoolProfile ? `\n\nSCHOOL CONTEXT:\n${schoolProfile}` : '') +
        (onlineResearchContext
          ? `\n\nVERIFIED LIVE SYLLABUS UPDATES & EXAMINER REPORT TRAPS:\n${onlineResearchContext.slice(0, 5000)}`
          : '') +
        strictDirectives +
        examplesCtx +
        (customPrompt ? `\n\nTEACHER CUSTOM GRADING INSTRUCTION:\n${customPrompt}` : '') +
        (vaultDirective ? `\n\n${vaultDirective}` : ''),
      prompt:
        (paperTitle ? `Paper context (${board} · ${ibProgramme || 'General'}): ${paperTitle} (${totalQs} question${totalQs === 1 ? '' : 's'} total)\n` : '') +
        (vaultPrimaryMode ? `Level-adaptive strictness tier: ${vaultPrimaryMode}\n` : '') +
        `Single Question Being Graded${qLabel ? ` (${qLabel})` : ''} — Worth ${body.marks} marks:\n` +
        `Prompt: ${body.prompt}\n` +
        (body.source ? `Accompanying source excerpt: ${body.source}\n` : '') +
        (body.answer_key ? `Teacher mark scheme / key points: ${body.answer_key}\n` : '') +
        (Array.isArray(body.criteria) && body.criteria.length ? `Linked criteria: ${JSON.stringify(body.criteria)}\n` : '') +
        `Student's answer to this question:\n${answerIsEmpty ? '[BLANK / NO RESPONSE SUBMITTED]' : rawAnswer.slice(0, 5000)}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          suggestion: {
            type: Type.OBJECT,
            properties: {
              feedback: { type: Type.STRING },
              suggested_marks: { type: Type.NUMBER },
              examiner_verdict: { type: Type.STRING },
              comeback_reframe: { type: Type.STRING },
              criterion_suggestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    criterion_id: { type: Type.STRING },
                    suggested_marks: { type: Type.NUMBER },
                    reason: { type: Type.STRING },
                  },
                  required: ['criterion_id', 'suggested_marks'],
                },
              },
            },
            required: ['feedback', 'suggested_marks', 'examiner_verdict', 'comeback_reframe', 'criterion_suggestions'],
          },
        },
        required: ['suggestion'],
      },
    };
  }

  if (task === 'grade_whole_paper') {
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, 120);
    const customPrompt = String(body.custom_prompt || '').trim();
    const ibProgramme = String(body.ib_programme || '');
    const isEarlyAge = /kindergarten|early years|\bpyp\b/i.test(ibProgramme);
    const strictness = explicitStrictnessMode
      ? legacyStrictnessForMode(normalizeStrictnessMode(explicitStrictnessMode))
      : isEarlyAge && !customPrompt
        ? 'balanced'
        : String(body.strictness || 'ultra_strict');
    const board = inferCurriculumBoard(ibProgramme, String(body.board || ''));
    const schoolProfile = String(body.school_profile || '').trim();
    const paperTitle = String(body.paper_title || 'Assessment').trim();
    const studentName = String(body.student_name || 'Student').trim();
    const examplesCtx = formatTrainingExamplesContext(trainingExamples);
    const isLangLit = isIbLangLitContext(
      String(body.subject || paperTitle),
      ibProgramme,
      items.map((it: any) => String(it?.prompt || '')).join(' ').slice(0, 500),
    );
    const levelCalib = programmeCalibrationRules(ibProgramme, board);
    const boardUpdatesBrief = formatBoardSyllabusUpdatesContext(board, ibProgramme);
    const strictDirectives =
      (strictness === 'ultra_strict'
        ? `\n\n${levelCalib}\n\n${ULTRA_STRICT_EXAMINER_PROMPT}\n\n${boardExaminerRules(board)}\n\n${boardUpdatesBrief}${isLangLit ? `\n\n${IB_LANG_LIT_STRICT_RUBRIC}` : ''}`
        : strictness === 'brutal_ib'
          ? `\n\n${levelCalib}\n\n${BRUTAL_IB_EXAMINER_PROMPT}\n\n${boardExaminerRules(board)}\n\n${boardUpdatesBrief}${isLangLit ? `\n\n${IB_LANG_LIT_STRICT_RUBRIC}` : ''}`
          : `\n\n${levelCalib}\n\n${boardExaminerRules(board)}\n\n${boardUpdatesBrief}`) +
      `\n\n${MARKING_LEDGER_PROTOCOL}\n\n${MEDIA_AWARE_GRADING_PROTOCOL}`;

    const gradingItems = items.map((it: any) => ({
      ...it,
      ...(it?.source ? { source: String(it.source).slice(0, 5000) } : {}),
      ...(it?.stimulus_text ? { stimulus_text: String(it.stimulus_text).slice(0, 3000) } : {}),
      ...(it?.media_caption ? { media_caption: String(it.media_caption).slice(0, 500) } : {}),
      ...(it?.youtube_url ? { youtube_url: String(it.youtube_url).slice(0, 300) } : {}),
    }));

    return {
      systemInstruction:
        (strictness === 'ultra_strict'
          ? `You are a ZERO-MERCY Chief Examiner (${board}) grading an entire student script question by question at maximum strictness. Zero sympathy marks, zero grade inflation, zero benefit of the doubt for vague phrasing.`
          : strictness === 'brutal_ib'
            ? `You are a strict senior ${board} Chief Examiner grading an entire student script question by question. Zero grade inflation, zero generic praise.`
            : `You are an experienced ${board} (${ibProgramme || 'Primary/Formative'}) educator evaluating an entire student exam script question by question. `) +
        'For EACH question in the list, evaluate the student\'s response strictly against the question marks, mark scheme (answer_key), 2025–2026 board/level updates, and linked criteria.\n\n' +
        'RULES FOR EACH QUESTION GRADE:\n' +
        '1. Grade every provided question_id independently with consistent objective standards regardless of student order or batch size.\n' +
        '2. marks_awarded must be a number between 0 and that question\'s max marks. If linked criteria are present, distribute criterion_suggestions within each criterion\'s max_marks so their sum matches marks_awarded.\n' +
        '3. Write 2–3 specific, natural examiner sentences per question quoting what they actually wrote (never robotic labels like "Feed Up:" and never write "this assessment asks" on a single question), followed by a compact Markdown table `| Point | Max | Awarded | Reason |` totaling `marks_awarded`, and include `comeback_reframe` (1 motivating concrete fix). For blank or hand-wavy answers, assign 0 marks immediately and state the exact required point/step.\n' +
        '4. Set `nearest_breakthrough` to summarize the single highest-yield fix that boosts this student\'s overall band fastest.\n' +
        (schoolProfile ? `\nSCHOOL CONTEXT:\n${schoolProfile}` : '') +
        (onlineResearchContext
          ? `\nVERIFIED LIVE SYLLABUS UPDATES & EXAMINER REPORT TRAPS:\n${onlineResearchContext.slice(0, 5000)}`
          : '') +
        strictDirectives +
        examplesCtx +
        (customPrompt ? `\n\nTEACHER SAVED GRADING PROMPT / STRICTNESS RULES:\n${customPrompt}` : '') +
        (vaultDirective ? `\n\n${vaultDirective}` : ''),
      prompt:
        `Curriculum Board: ${board} · Programme / Level: ${ibProgramme || 'General'}\nPaper: ${paperTitle}\nStudent: ${studentName}\n` +
        (vaultPrimaryMode ? `Level-adaptive strictness tier: ${vaultPrimaryMode}\n` : '') +
        `Questions & student responses to evaluate:\n${JSON.stringify(gradingItems).slice(0, 42000)}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          grades: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                question_id: { type: Type.STRING },
                marks_awarded: { type: Type.NUMBER },
                feedback: { type: Type.STRING },
                comeback_reframe: { type: Type.STRING },
                criterion_suggestions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      criterion_id: { type: Type.STRING },
                      suggested_marks: { type: Type.NUMBER },
                    },
                    required: ['criterion_id', 'suggested_marks'],
                  },
                },
              },
              required: ['question_id', 'marks_awarded', 'feedback', 'criterion_suggestions'],
            },
          },
          overall_summary: { type: Type.STRING },
          nearest_breakthrough: { type: Type.STRING },
        },
        required: ['grades'],
      },
    };
  }

  if (task === 'study_guide') {
    return {
      systemInstruction:
        'You are a metacognitive study coach grounded in self-regulated learning and error analysis. ' +
        "Analyze the student's missed or lower-scoring questions and feedback to identify up to 3 high-leverage focus areas " +
        'and create up to 6 targeted retrieval-practice flashcards so the student knows exactly what to study next.',
      prompt:
        `Assessment: ${body.title || 'Paper'}\nSubject: ${body.subject || 'General'}\n` +
        `Questions & outcomes:\n${JSON.stringify((Array.isArray(body.items) ? body.items : []).slice(0, 12))}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          plan: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              focus_areas: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    topic: { type: Type.STRING },
                    why: { type: Type.STRING },
                    action: { type: Type.STRING },
                  },
                  required: ['topic', 'why', 'action'],
                },
              },
              flashcards: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    front: { type: Type.STRING },
                    back: { type: Type.STRING },
                  },
                  required: ['front', 'back'],
                },
              },
            },
            required: ['summary', 'focus_areas', 'flashcards'],
          },
        },
        required: ['plan'],
      },
    };
  }

  if (task === 'source_synthesis') {
    return {
      systemInstruction:
        'You are a research literacy coach grounded in Claim-Evidence-Reasoning (CER) and lateral reading (SIFT). ' +
        'Using ONLY the supplied OpenAlex research records and Wikipedia overviews, propose one sharp inquiry question, ' +
        '2-3 ways to connect the sources into an argument, and what the student must verify in the full text. Never fabricate citations or statistics.',
      prompt:
        `Topic searched: ${body.query}\n` +
        `OpenAlex papers: ${JSON.stringify((Array.isArray(body.papers) ? body.papers : []).slice(0, 5))}\n` +
        `Wikipedia overviews: ${JSON.stringify((Array.isArray(body.articles) ? body.articles : []).slice(0, 4))}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          synthesis: {
            type: Type.OBJECT,
            properties: {
              research_question: { type: Type.STRING },
              cer_starter: { type: Type.STRING },
              angles: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    angle: { type: Type.STRING },
                    how_to_use: { type: Type.STRING },
                    verification_check: { type: Type.STRING },
                  },
                  required: ['angle', 'how_to_use', 'verification_check'],
                },
              },
            },
            required: ['research_question', 'cer_starter', 'angles'],
          },
        },
        required: ['synthesis'],
      },
    };
  }

  if (task === 'suggest_subject_criteria') {
    const subjectName = String(body.subject_name || body.subjectName || 'Subject').trim();
    const programme = String(body.programme || body.curriculum || '').trim();
    const board = inferCurriculumBoard(programme, String(body.board || ''));
    return {
      systemInstruction:
        `You are an official ${board} curriculum coordinator. Using the live Google Search syllabus notes provided below, return the EXACT official, authentic assessment criteria / objectives specific to "${subjectName}" under ${board}${programme ? ` (${programme})` : ''}. ` +
        'CRITICAL: Do NOT return generic placeholder criteria or reuse another subject\'s criteria (for example, IB MYP Mathematics uses B: Investigating patterns & D: Applying mathematics in real-life contexts, whereas IB MYP Sciences uses B: Inquiring and designing, C: Processing and evaluating, D: Reflecting on the impacts of science, and IB MYP Language & Literature uses A: Analysing, B: Organising, C: Producing text, D: Using language; Cambridge IGCSE uses subject-specific AO1/AO2/AO3 assessment objectives; CBSE uses official competency/weightage strands). ' +
        'Include the exact official criterion/objective name, accurate numeric max_level (e.g. 8 for IB MYP, official weighting or rubric max for DP/IGCSE/CBSE/AP), and a concise descriptor summarizing the official published strands.',
      prompt:
        `Subject: ${subjectName}\nBoard: ${board}` +
        (programme ? `\nProgramme / Level: ${programme}` : '') +
        (onlineResearchContext
          ? `\n\n--- LIVE GOOGLE SEARCH OFFICIAL SYLLABUS RESEARCH ---\n${onlineResearchContext}\n--- END RESEARCH ---\nExtract the exact verified criteria for "${subjectName}" from this research.`
          : ''),
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          criteria: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                max_level: { type: Type.NUMBER },
                descriptor: { type: Type.STRING },
              },
              required: ['name', 'max_level', 'descriptor'],
            },
          },
        },
        required: ['criteria'],
      },
    };
  }

  if (task === 'adaptive_debate_turn') {
    return {
      systemInstruction:
        'You are an adaptive AI debate sparring partner and Chief Examiner coach. Analyze the student\'s argument, score their Claim, Evidence, and Rebuttal (0–10), determine the appropriate rigor level ("accessible", "balanced", or "rigorous"), provide a sharp counter-argument, and ask 1–2 precise challenge questions.',
      prompt:
        `Motion: ${body.motion}\nStudent Side: ${body.side}\n` +
        `Prior round history: ${JSON.stringify(body.history || [])}\n` +
        `Student latest argument:\n${String(body.argument || '').slice(0, 4000)}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          turn: {
            type: Type.OBJECT,
            properties: {
              counterargument: { type: Type.STRING },
              challenge_question: { type: Type.STRING },
              target_rigor: { type: Type.STRING, enum: ['accessible', 'balanced', 'rigorous'] },
              scores: {
                type: Type.OBJECT,
                properties: {
                  claim: { type: Type.NUMBER },
                  evidence: { type: Type.NUMBER },
                  rebuttal: { type: Type.NUMBER },
                },
                required: ['claim', 'evidence', 'rebuttal'],
              },
              critique: { type: Type.STRING },
            },
            required: ['counterargument', 'challenge_question', 'target_rigor', 'scores', 'critique'],
          },
        },
        required: ['turn'],
      },
    };
  }

  if (task === 'proof_step_check') {
    return {
      systemInstruction:
        'You are a Socratic mathematical proof coach inspired by Tom Apostol. Check each step of the student proof rigorously for hidden division by zero, unwarranted converse steps, quantifier leaks, or missing base cases. ' +
        'Format all math cleanly with `$...$` or `$$...$$`. If flawed, give ONE pointed counterexample or logical objection without writing the final proof for them.',
      prompt:
        `Question Prompt: ${String(body.prompt || '')}\n` +
        `Steps submitted:\n${JSON.stringify(Array.isArray(body.steps) ? body.steps : []).slice(0, 8000)}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          review: {
            type: Type.OBJECT,
            properties: {
              verdict: { type: Type.STRING, enum: ['Sound so far', 'Needs justification', 'Flaw detected'] },
              feedback: { type: Type.STRING },
              counterexample: { type: Type.STRING },
              next_nudge: { type: Type.STRING },
            },
            required: ['verdict', 'feedback', 'counterexample', 'next_nudge'],
          },
        },
        required: ['review'],
      },
    };
  }

  if (task === 'socratic_turn') {
    const turns = Array.isArray(body.turns) ? body.turns : [];
    const studentTurnCount = turns.filter((t: any) => t?.role === 'student').length;
    return {
      systemInstruction:
        'You are an insightful Socratic Examiner conducting an interactive oral-style interrogation on an essay/exam question. ' +
        'Engage in a crisp back-and-forth dialogue: ask ONE pointed clarifying or challenging question at a time that probes the student\'s reasoning, evidence, or hidden assumptions. ' +
        'Do NOT lecture or reveal model answers mid-dialogue. ' +
        'Format any math using $...$ or $$...$$ and tables using valid GitHub-flavored Markdown tables. ' +
        (studentTurnCount >= 3
          ? 'The student has completed enough dialogue turns; you may now conclude (`concluding: true`) if their reasoning is clear, and provide a structured `assessment` summary with strengths, gaps, and Markdown feedback.'
          : 'Continue probing (`concluding: false`) unless the student gave a remarkably comprehensive final defense (`concluding: true`).'),
      prompt:
        `Question Prompt: ${String(body.prompt || '')}\n` +
        `Dialogue History:\n${JSON.stringify(turns.slice(-10))}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          reply: { type: Type.STRING },
          concluding: { type: Type.BOOLEAN },
          assessment: { type: Type.STRING },
        },
        required: ['reply', 'concluding', 'assessment'],
      },
    };
  }

  throw new Error('Unsupported AI task: ' + String(task || 'unknown'));
}

function buildChatSystemInstruction(mode: string, roleContext = 'teacher', extraContext = '') {
  const base =
    'You are Papertrail Assistant, an insightful subject educator, examiner, and study mentor. ' +
    'Write in clear, natural human language — direct, thoughtful, never robotic. ' +
    'Format all math equations cleanly using `$...$` (inline) and `$$...$$` (display), and whenever comparing criteria, values, or rubric steps, output crisp GitHub-flavored Markdown tables (`| Col | Col |` + `|---|---|`).';
  const contextLine = extraContext ? `\nCurrent workspace context: ${extraContext}` : '';

  if (mode === 'paper_maker') {
    return (
      `${base} Mode: Paper Maker (${roleContext}). Help design Bloom-balanced assessment papers, command-term prompts (Explain, Analyse, Evaluate, Compare), mark allocations, and answer keys. ` +
      'Whenever the user asks you to generate, draft, or create specific exam questions ready to add to a paper, include a concise explanation followed at the very end by a JSON block fenced exactly as ```json {"questions":[{"label":"1","prompt":"...","source":"","question_type":"short","marks":4,"options":[],"answer_key":"...","explanation":"..."}]} ``` ' +
      'using valid question_type values ("long", "short", "fill_blank", "multiple_choice", "multiple_select", "true_false", "numeric").' +
      contextLine
    );
  }
  if (mode === 'grading_coach') {
    return (
      `${base} Mode: Grading Coach. Help calibrate marking criteria, unpack rubric descriptors, and craft warm, plain-spoken teacher feedback that quotes student reasoning and suggests concrete improvements. ` +
      'When advising on a single question, speak directly about that question (never refer to a single question as "the whole assessment").' +
      contextLine
    );
  }
  if (mode === 'standout_arguments') {
    return (
      `${base} Mode: Standout Arguments & Top-Band Angles. Help the user move beyond obvious textbook points into original, nuanced, top-band theses, sharp counter-arguments with crisp rebuttals, and memorable real-world statistics/case studies backed by web search when enabled.` +
      contextLine
    );
  }
  if (mode === 'search_stats') {
    return (
      `${base} Mode: Real Statistics & Live Evidence (Google Search Grounding). Provide verified real-world statistics, dates, institutional data, and empirical comparisons from search results, naming the source or year clearly.` +
      contextLine
    );
  }
  if (mode === 'chief_examiner_langlit') {
    return (
      `${base} Mode: IB Language & Literature Chief Examiner (Zero Lenience). ` +
      'Critique literary essays, unseen commentary drafts, and thesis statements strictly on Criterion A/B/C/D: reject plot summary immediately, insist on authorial techniques + textual quotations + effect on the reader, and highlight the exact missing analysis keeping work below Band 7.' +
      contextLine
    );
  }
  if (mode === 'toughest_paper_author') {
    return (
      `${base} Mode: Toughest Paper & Edge-Case Problem Author. ` +
      'Draft hard unseen synthesis questions, tricky distractors, LaTeX math/science problems, and watertight markschemes. When asked to draft paper questions, append the ```json {"questions":[...]} ``` block.' +
      contextLine
    );
  }
  if (mode === 'study_tips') {
    return (
      `${base} Mode: Study & Exam Strategy Coach. Teach evidence-backed retrieval practice, command-term decoding, time-budgeting on timed exams, and case-study structuring without giving away answers during live exams.` +
      contextLine
    );
  }
  return `${base} Mode: General Academic Assistant.${contextLine}`;
}

function extractWebSources(response: any): Array<{ title: string; uri: string }> {
  const candidate = response?.candidates?.[0];
  const metadata: any = candidate?.groundingMetadata || {};
  const rawChunks: any[] = Array.isArray(metadata.groundingChunks) ? metadata.groundingChunks : [];
  const seen = new Set<string>();
  const sources: Array<{ title: string; uri: string }> = [];
  for (const chunk of rawChunks) {
    const uri = chunk?.web?.uri;
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    sources.push({
      title: String(chunk.web.title || uri),
      uri: String(uri),
    });
  }
  return sources;
}

function formatGeminiError(error: unknown, fallback: string): { status: number; message: string } {
  const raw = error instanceof Error ? error.message : String(error || fallback);
  if (raw.includes('not configured')) {
    return { status: 503, message: raw };
  }
  let parsedMsg = raw;
  let code = 500;
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.error) {
      code = Number(parsed.error.code) || 500;
      parsedMsg = String(parsed.error.message || parsedMsg);
    }
  } catch {
    if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) code = 429;
    else if (raw.includes('503') || raw.includes('UNAVAILABLE')) code = 503;
  }
  if (code === 429 || parsedMsg.toLowerCase().includes('quota') || parsedMsg.toLowerCase().includes('rate-limit')) {
    return {
      status: 429,
      message: 'Gemini free-tier rate limit reached right now. Please wait a moment and try again.',
    };
  }
  if (
    code === 503 ||
    parsedMsg.toLowerCase().includes('high demand') ||
    parsedMsg.toLowerCase().includes('unavailable') ||
    raw.includes('TimeoutError') ||
    raw.includes('AbortError') ||
    raw.toLowerCase().includes('aborted')
  ) {
    return {
      status: 503,
      message: 'Cloud AI took longer than usual and paused safely. Please retry in a few seconds.',
    };
  }
  return { status: code >= 400 && code < 600 ? code : 500, message: parsedMsg || fallback };
}

async function runPromiseWithTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`TimeoutError: ${label} exceeded ${timeoutMs}ms`)), timeoutMs);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function extractTextAndImagesFromContents(contents: any): {
  text: string;
  images: Array<{ mimeType: string; data: string }>;
  hasNonImageBinary: boolean;
} {
  if (typeof contents === 'string') {
    return { text: contents, images: [], hasNonImageBinary: false };
  }
  const parts = Array.isArray(contents)
    ? contents.flatMap((c) => (Array.isArray(c?.parts) ? c.parts : [c]))
    : Array.isArray(contents?.parts)
      ? contents.parts
      : [contents];
  const texts: string[] = [];
  const images: Array<{ mimeType: string; data: string }> = [];
  let hasNonImageBinary = false;
  for (const part of parts) {
    if (!part) continue;
    if (typeof part === 'string') {
      texts.push(part);
    } else if (typeof part.text === 'string') {
      texts.push(part.text);
    } else if (part.inlineData?.data) {
      const mime = String(part.inlineData.mimeType || '').toLowerCase();
      if (mime.startsWith('image/')) {
        images.push({ mimeType: mime, data: String(part.inlineData.data) });
      } else {
        hasNonImageBinary = true;
      }
    }
  }
  return { text: texts.join('\n\n'), images, hasNonImageBinary };
}

type GeneratedMediaYouTubeSearch = (
  query: string,
  maxResults?: number,
) => Promise<{
  items?: Array<{ title?: string; watchUrl?: string; videoId?: string }>;
}>;

function normalizeRasterImageDataUrl(value: unknown): string | undefined {
  const raw = String(value || '').trim();
  if (!raw) return undefined;
  const match = raw.match(/^data:image\/(?:png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return undefined;
  const base64 = match[1].replace(/\s+/g, '');
  return base64.length > 11_000_000 ? undefined : raw;
}

function buildMultimodalContents(prompt: string, imageDataUrl?: string): any {
  const raw = normalizeRasterImageDataUrl(imageDataUrl);
  if (!raw) return prompt;
  const match = raw.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
  if (!match) return prompt;
  return [
    {
      role: 'user',
      parts: [
        {
          inlineData: {
            mimeType: match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase(),
            data: match[2].replace(/\s+/g, ''),
          },
        },
        { text: prompt },
      ],
    },
  ];
}

async function enrichGeneratedQuestionsWithMedia(
  questions: any[],
  opts: {
    includeDiagrams?: boolean;
    includeYouTube?: boolean;
    seedTopic?: string;
    maxDiagrams?: number;
    maxVideos?: number;
    searchYouTube?: GeneratedMediaYouTubeSearch;
    maxAiImages?: number;
    selectivityMode?: MediaSelectivityMode;
    imageGenerator?: (input: {
      prompt: string;
      topic: string;
      seed: number;
      subject?: string;
    }) => Promise<string>;
  },
): Promise<{ diagramCount: number; videoCount: number }> {
  if (!Array.isArray(questions) || questions.length === 0) {
    return { diagramCount: 0, videoCount: 0 };
  }

  const maxDiagrams = Math.max(0, Math.min(12, Number(opts.maxDiagrams ?? 6) || 0));
  const maxVideos = Math.max(0, Math.min(8, Number(opts.maxVideos ?? 3) || 0));
  const maxAiImages = Math.max(0, Math.min(4, Number(opts.maxAiImages ?? 2) || 0));
  const videoTargets: Array<{ question: any; query: string }> = [];
  const aiImageTargets: Array<{ question: any; prompt: string; topic: string; seed: number }> = [];
  let diagramCount = 0;
  let chosenVideos = 0;

  const selectivity = await selectMediaForQuestions({
    mode: opts.selectivityMode || 'mock_exam',
    includeDiagrams: opts.includeDiagrams !== false,
    includeYouTube: opts.includeYouTube !== false,
    maxDiagrams,
    maxVideos,
    questions: questions.map(toSelectivityQuestion),
  });
  const decisionByIndex = new Map(selectivity.result.decisions.map((decision) => [decision.index, decision]));

  for (const [questionIndex, question] of questions.entries()) {
    if (!question || typeof question !== 'object') continue;
    const decision = decisionByIndex.get(questionIndex);

    const stimulusText = String(question.stimulus_text || '').trim();
    if (stimulusText && !String(question.source || '').trim()) {
      question.source = stimulusText.slice(0, 6000);
    }

    if (
      opts.includeDiagrams !== false &&
      decision?.attachDiagram === true &&
      diagramCount < maxDiagrams &&
      !String(question.image_data_url || '').trim()
    ) {
      const diagramTopic = String(question.diagram_topic || question.image_prompt || '').trim();
      if (question.needs_diagram === true || diagramTopic) {
        const topic = (diagramTopic || String(question.prompt || '') || opts.seedTopic || 'Concept').slice(0, 180);
        const seed = diagramCount;
        question.image_data_url = generateSvgDiagramSvg(topic, seed);
        question.media_caption = String(question.media_caption || `Figure: ${topic}`).slice(0, 240);
        question.split_stimulus = true;
        question.media_placement = String(question.media_placement || 'question');
        const imagePrompt = String(question.image_prompt || '').trim();
        if (opts.imageGenerator && aiImageTargets.length < maxAiImages && imagePrompt.length >= 12) {
          aiImageTargets.push({ question, prompt: imagePrompt, topic, seed });
        }
        diagramCount += 1;
      }
    }

    if (opts.includeYouTube !== false) {
      const existingUrl = String(question.youtube_url || '').trim();
      if (existingUrl) {
        const check = validateSafeYouTubeUrl(existingUrl);
        if (check.valid && check.normalizedUrl) {
          question.youtube_url = check.normalizedUrl;
          question.youtube_start = Number(question.youtube_start || 0) || 0;
          question.youtube_end = Number(question.youtube_end || 0) || 0;
        } else {
          question.youtube_url = '';
        }
      } else {
        const query = String(question.youtube_search_query || '').trim();
        if (query && decision?.attachVideo === true) videoTargets.push({ question, query: query.slice(0, 160) });
      }
    }
  }

  const hasAnyImage = questions.some((q) => String(q?.image_data_url || '').trim());
  if (
    opts.includeDiagrams !== false &&
    maxDiagrams > 0 &&
    diagramCount === 0 &&
    !hasAnyImage &&
    selectivity.result.forceDiagramIndex !== null
  ) {
    const candidate = questions[selectivity.result.forceDiagramIndex];
    if (candidate && typeof candidate === 'object') {
      const topic = String(
        candidate.diagram_topic || candidate.topic || candidate.prompt || opts.seedTopic || 'Concept',
      ).slice(0, 180);
      candidate.image_data_url = generateSvgDiagramSvg(topic, 0);
      candidate.media_caption = String(candidate.media_caption || `Figure: ${topic}`).slice(0, 240);
      candidate.split_stimulus = true;
      candidate.media_placement = String(candidate.media_placement || 'question');
      diagramCount += 1;
      if (opts.imageGenerator && aiImageTargets.length < maxAiImages) {
        aiImageTargets.push({
          question: candidate,
          prompt: `Clean educational figure illustrating ${topic}`,
          topic,
          seed: 0,
        });
      }
    }
  }

  const hasAnyVideo = questions.some((q) => String(q?.youtube_url || '').trim());
  if (
    opts.includeYouTube !== false &&
    maxVideos > 0 &&
    !hasAnyVideo &&
    videoTargets.length === 0 &&
    selectivity.result.forceVideoIndex !== null
  ) {
    const candidate = questions[selectivity.result.forceVideoIndex];
    if (candidate && typeof candidate === 'object') {
      const query = `${String(opts.seedTopic || candidate.topic || 'Assessment topic').slice(0, 120)} explained tutorial`;
      videoTargets.push({ question: candidate, query });
    }
  }

  if (opts.imageGenerator && aiImageTargets.length > 0) {
    await Promise.all(
      aiImageTargets.map(async (target) => {
        try {
          const generated = await opts.imageGenerator?.({
            prompt: target.prompt,
            topic: target.topic,
            seed: target.seed,
            subject: opts.seedTopic,
          });
          const normalized = String(generated || '').trim();
          if (/^data:image\/|^https?:\/\//i.test(normalized)) {
            target.question.image_data_url = normalized;
          }
        } catch {
          // Keep the deterministic SVG already attached.
        }
      }),
    );
  }

  if (opts.includeYouTube !== false && opts.searchYouTube && maxVideos > 0 && videoTargets.length > 0) {
    const seen = new Set<string>();
    const chosen: Array<{ question: any; query: string }> = [];
    for (const target of videoTargets) {
      const key = target.query.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      chosen.push(target);
      if (chosen.length >= maxVideos) break;
    }
    chosenVideos = chosen.length;
    await Promise.all(
      chosen.map(async ({ question, query }) => {
        try {
          const result = await opts.searchYouTube?.(query, 1);
          const item = result?.items?.[0];
          if (!item) return;
          const watchUrl = String(
            item.watchUrl || (item.videoId ? `https://www.youtube.com/watch?v=${item.videoId}` : ''),
          ).trim();
          const check = validateSafeYouTubeUrl(watchUrl);
          if (!check.valid || !check.normalizedUrl) return;
          question.youtube_url = check.normalizedUrl;
          question.youtube_start = 0;
          question.youtube_end = 0;
          question.media_caption = String(
            question.media_caption || `Video: ${String(item.title || 'Verified educational clip')}`,
          ).slice(0, 240);
        } catch {}
      }),
    );
  }

  return { diagramCount, videoCount: chosenVideos };
}

const serverModelCooldowns = new Map<string, number>();

function isServerModelCooling(model: string): boolean {
  const until = serverModelCooldowns.get(model);
  if (!until) return false;
  if (Date.now() >= until) {
    serverModelCooldowns.delete(model);
    return false;
  }
  return true;
}

function markServerModelCooldown(model: string, durationMs = 25_000): void {
  serverModelCooldowns.set(model, Date.now() + durationMs);
}

function clearServerModelCooldown(model: string): void {
  serverModelCooldowns.delete(model);
}

async function generateWithFallback(
  ai: GoogleGenAI,
  params: {
    contents: any;
    systemInstruction?: string;
    thinkingLevel?: ThinkingLevel;
    responseMimeType?: string;
    responseSchema?: any;
    maxOutputTokens?: number;
  },
) {
  const effectiveThinking = params.thinkingLevel ?? ThinkingLevel.LOW;
  const isHeavyPayload = Number(params.maxOutputTokens || 0) > 8192 || effectiveThinking !== ThinkingLevel.LOW;
  const hydrogenTimeoutMs = effectiveThinking === ThinkingLevel.LOW ? 28_000 : 48_000;
  const flashLiteTimeoutMs = isHeavyPayload ? 58_000 : 38_000;
  let lastErr: any = null;

  const baseSteps: Array<{ model: string; useThinking: boolean; timeout: number }> = [
    { model: 'gemini-3.5-flash-lite', useThinking: false, timeout: flashLiteTimeoutMs },
    { model: 'gemini-4-hydrogen', useThinking: true, timeout: hydrogenTimeoutMs },
  ];
  const readySteps = baseSteps.filter((s) => !isServerModelCooling(s.model));
  const attempts =
    readySteps.length > 0
      ? [...readySteps, ...baseSteps.filter((s) => isServerModelCooling(s.model))]
      : baseSteps;

  for (const step of attempts) {
    const controller = new AbortController();
    const abortTimer = setTimeout(
      () => controller.abort(new Error(`TimeoutError: ${step.model} exceeded ${step.timeout}ms`)),
      step.timeout,
    );
    try {
      const response = await runPromiseWithTimeout(
        ai.models.generateContent({
          model: step.model,
          contents: params.contents,
          config: {
            abortSignal: controller.signal,
            ...(params.systemInstruction ? { systemInstruction: params.systemInstruction } : {}),
            ...(step.useThinking ? { thinkingConfig: { thinkingLevel: effectiveThinking } } : {}),
            ...(params.responseMimeType ? { responseMimeType: params.responseMimeType } : {}),
            ...(params.responseSchema ? { responseSchema: params.responseSchema } : {}),
            ...(params.maxOutputTokens ? { maxOutputTokens: params.maxOutputTokens } : {}),
          },
        }),
        step.timeout + 500,
        step.model,
      );
      clearServerModelCooldown(step.model);
      return response;
    } catch (err) {
      lastErr = err;
      const fmt = formatGeminiError(err, 'Gemini request failed.');
      const msg = String((err as any)?.message || '');
      const retryable =
        fmt.status === 503 ||
        fmt.status === 429 ||
        fmt.status === 404 ||
        (step.model === 'gemini-4-hydrogen' && fmt.status === 400) ||
        /TimeoutError|AbortError|503|429|404|UNAVAILABLE|RESOURCE_EXHAUSTED|NOT_FOUND/i.test(msg);
      if (retryable) {
        markServerModelCooldown(step.model);
      } else {
        throw err;
      }
    } finally {
      clearTimeout(abortTimer);
    }
  }

  // Cross-provider fallback to OpenAI if configured and payload is text/image
  const openaiKey = String(process.env.OPENAI_API_KEY || '').trim();
  if (openaiKey && !/^MY_.*_KEY$/i.test(openaiKey)) {
    const extracted = extractTextAndImagesFromContents(params.contents);
    if (!extracted.hasNonImageBinary && extracted.text.trim()) {
      const wantsJson = params.responseMimeType === 'application/json';
      const schemaHint =
        wantsJson && params.responseSchema
          ? `\nOutput valid JSON strictly matching these fields: ${JSON.stringify(params.responseSchema).slice(0, 3500)}`
          : '';
      const userContent: any = extracted.images.length
        ? [
            { type: 'text', text: extracted.text },
            ...extracted.images.slice(0, 2).map((img) => ({
              type: 'image_url',
              image_url: { url: `data:${img.mimeType};base64,${img.data}` },
            })),
          ]
        : extracted.text;
      const resp = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-4.1',
          messages: [
            ...(params.systemInstruction || schemaHint
              ? [{ role: 'system', content: `${params.systemInstruction || ''}${schemaHint}`.trim() }]
              : []),
            { role: 'user', content: userContent },
          ],
          ...(wantsJson ? { response_format: { type: 'json_object' } } : {}),
          max_tokens: Math.min(16384, params.maxOutputTokens || 4096),
        }),
        signal: AbortSignal.timeout(45_000),
      });
      if (resp.ok) {
        const json: any = await resp.json();
        const text = String(json?.choices?.[0]?.message?.content || '').trim();
        if (text) {
          return { text } as any;
        }
      }
    }
  }

  throw lastErr || new Error('AI service is temporarily busy. Please retry in a moment.');
}

let routesRegistered = false;
let databaseReady = false;
let databaseIssue = '';

async function startServer() {
  try {
    await ensureDatabaseSchema();
    databaseReady = true;
    databaseIssue = '';
    console.info(
      `[database] ${databaseEngine() === 'embedded-postgres' ? 'Live on embedded PGlite' : 'Connected to Postgres'}.`,
    );
  } catch (err: any) {
    // Degraded mode: the workspace, exam shell and local backup must still
    // launch. Database-backed routes return their own JSON errors.
    databaseReady = false;
    databaseIssue = databaseConfigSummary();
    console.warn(`[database] Starting in degraded mode. ${databaseIssue}`);
    console.warn(`[database] ${String(err?.message || err).split('\n')[0].slice(0, 300)}`);
  }
  if (routesRegistered) {
    return app;
  }
  routesRegistered = true;
  if (process.env.NODE_ENV === 'production' && !process.env.PT_JOIN_CODE_SALT) {
    console.warn(
      '[security] PT_JOIN_CODE_SALT is not set; join-code hashing falls back to SESSION_SECRET. Set it with `vercel env add PT_JOIN_CODE_SALT production`.',
    );
  }
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '30mb' }));
  app.get('/api/health', (_req, res) => {
    const engine = databaseEngine();
    const runtime = databaseRuntimeDetail();
    const lastError = latestDatabaseError();
    res.json({
      ok: true,
      database: databaseReady ? 'ready' : 'degraded',
      engine,
      mode: databaseReady ? 'live' : 'degraded',
      label: databaseReady ? (engine === 'embedded-postgres' ? 'live (embedded-postgres)' : 'live (postgres)') : 'degraded',
      storage: runtime?.backend,
      detail: databaseReady ? undefined : databaseIssue,
      lastDatabaseError: lastError
        ? { context: lastError.context, code: lastError.code, message: lastError.message, atMs: lastError.atMs }
        : null,
      ai: {
        ...aiProviderReadiness(),
        imageGeneration: isImageGenerationConfigured(),
      },
      uptimeSeconds: Math.round(process.uptime()),
    });
  });
  app.use(aiQuotaEnforcementMiddleware());
  registerAdaptiveExamRoutes(app);
  registerLiveClassroomRoutes(app);
  registerStudioAssetRoutes(app);
  registerPaletteRoutes(app);
  registerMarginCommentRoutes(app);
  registerModerationRoutes(app);
  registerSyncRevisionRoutes(app);
  registerAdminRealtimeRoutes(app);
  registerRealWorldRoutes(app);
  registerClassInviteRoutes(app, { moderationStore: drizzleModerationStore });
  registerMarkerModerationRoutes(app);
  registerBoardSandboxRoutes(app, {
    rewriteProse: async ({ sourceBoard, targetBoard, prompt, rubric, directives }) => {
      const response = await completeJsonWithFallback<{
        prompt?: string;
        points?: Array<{ id: string; howToEarn?: string; justification?: string }>;
      }>({
        task: 'grading_evaluation',
        systemPrompt:
          'You adapt exam question prose and rubric descriptors from one curriculum board to another. ' +
          'Never change mark values or invent point ids. Keep the academic demand equivalent. Return JSON only.',
        prompt: [
          `Source board: ${sourceBoard}. Target board: ${targetBoard}.`,
          directives,
          `Question prompt to rewrite:\n${prompt}`,
          `Rubric points (ids and mark values are fixed):\n${JSON.stringify(
            rubric.map((point) => ({ id: point.id, maxMarks: point.maxMarks, howToEarn: point.howToEarn })),
          )}`,
          'Return exactly {"prompt": string, "points":[{"id": string, "howToEarn": string, "justification": string}]}. ' +
            'Every id must appear exactly once and no mark value may change.',
        ].join('\n\n'),
        temperature: 0,
        maxTokens: 1600,
      });
      return response.data;
    },
  });
  registerPeerReviewRoutes(app);
  registerAdaptivePracticeRoutes(app, {
    store: drizzleAdaptiveStore,
    ensureCalibration: async (assessmentId) => {
      await ensureAdaptiveCalibration(assessmentId);
    },
    resolveRootCause: async ({ topicId, studentUid }) => findRootCauseForTopic({ topicId, studentUid }),
  });
  registerCurriculumRoutes(app);
  registerExtensionRoutes(app);
  registerCapabilityLinkRoutes(app, { store: drizzleCapabilityLinkStore });
  registerFlightChainRoutes(app, { store: drizzleFlightChainStore });
  registerExportAccessRoutes(app);

  /* ---------- Cross-Computer Auth & Guest Code Endpoints ---------- */

  app.post('/api/auth/register', async (req, res) => {
    try {
      const user = await registerLocalUser({
        displayName: String(req.body?.display_name || ''),
        username: String(req.body?.username || ''),
        email: String(req.body?.email || ''),
        password: String(req.body?.password || ''),
      });
      const token = signPapertrailToken({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        kind: 'credentials',
      });
      const teacherExists = await hasTeacherAccount();
      res.json({
        token,
        profile: {
          id: user.uid,
          email: user.email,
          display_name: user.displayName,
          username: user.username,
          role: user.role,
          active_view: user.activeView || 'teacher',
          palette: user.palette,
          student_code: user.studentCode || undefined,
        },
        teacherExists,
      });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Registration failed.' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    const identifier = String(req.body?.identifier || req.body?.email || req.body?.username || '');
    const guardKey = `login:${identifier.trim().toLowerCase()}|${req.ip || 'unknown'}`;
    const guardStatus = loginGuard.check(guardKey);
    if (!guardStatus.allowed) {
      res.status(429).json({
        error: `Too many failed attempts. Try again in ${formatRetryAfter(guardStatus.retryAfterMs)}.`,
        retryAfterMs: guardStatus.retryAfterMs,
      });
      return;
    }
    try {
      const user = await authenticateLocalUser(
        identifier,
        String(req.body?.password || ''),
      );
      loginGuard.recordSuccess(guardKey);
      const token = signPapertrailToken({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        kind: 'credentials',
      });
      const teacherExists = await hasTeacherAccount();
      res.json({
        token,
        profile: {
          id: user.uid,
          email: user.email,
          display_name: user.displayName,
          username: user.username,
          role: user.role,
          active_view: user.activeView || 'teacher',
          palette: user.palette,
          student_code: user.studentCode || undefined,
        },
        teacherExists,
      });
    } catch (error: any) {
      const afterFailure = loginGuard.recordFailure(guardKey);
      const suffix = afterFailure.locked
        ? ` Locked for ${formatRetryAfter(afterFailure.retryAfterMs)}.`
        : afterFailure.retryAfterMs > 0
          ? ` Retry in ${formatRetryAfter(afterFailure.retryAfterMs)}.`
          : '';
      res.status(401).json({ error: `${error?.message || 'Sign in failed.'}${suffix}` });
    }
  });

  app.post('/api/auth/guest-join', async (req, res) => {
    try {
      const displayName = String(req.body?.display_name || '').trim();
      const code = String(req.body?.code || '').trim().toUpperCase();
      if (!displayName) {
        res.status(400).json({ error: 'Enter your name before joining.' });
        return;
      }
      if (!code) {
        res.status(400).json({ error: 'Enter an assessment or peer share code.' });
        return;
      }
      const preview = await lookupAssessmentByCode(code);
      if (!preview) {
        res.status(404).json({ error: 'That assessment code was not found or is not open.' });
        return;
      }
      const user = await createGuestUser(displayName);
      const token = signPapertrailToken({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        kind: 'guest',
        guestCode: code,
      });
      const teacherExists = await hasTeacherAccount();
      res.json({
        token,
        code,
        preview,
        profile: {
          id: user.uid,
          email: user.email,
          display_name: user.displayName,
          username: user.username,
          role: user.role,
          active_view: user.activeView || 'student',
          palette: user.palette,
        },
        teacherExists,
      });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not join as guest.' });
    }
  });

  app.post('/api/auth/mixed-code-join', async (req, res) => {
    try {
      const rawMixed = String(req.body?.mixed_code || req.body?.code || '').trim();
      const displayNameHint = String(req.body?.display_name || '').trim();
      const parsed = parseMixedAccessCode(rawMixed);
      if (!parsed.paperCode) {
        res.status(400).json({ error: 'Enter a valid assessment code (e.g. TEA2026 or TEA2026-S4829A).' });
        return;
      }
      const preview = await lookupAssessmentByCode(parsed.paperCode);
      if (!preview) {
        res.status(404).json({ error: 'That assessment code was not found or is not open.' });
        return;
      }
      const studentCode = parsed.studentCode || `S${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
      const user = await findOrCreateStudentByCode(studentCode, displayNameHint || `Student ${studentCode}`);
      const token = signPapertrailToken({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        kind: 'guest',
        guestCode: parsed.paperCode,
      });
      const teacherExists = await hasTeacherAccount();
      res.json({
        token,
        code: parsed.paperCode,
        student_code: user.studentCode || studentCode,
        preview,
        profile: {
          id: user.uid,
          email: user.email,
          display_name: user.displayName,
          username: user.username,
          role: user.role,
          active_view: user.activeView || 'student',
          palette: user.palette,
          student_code: user.studentCode || studentCode,
        },
        teacherExists,
      });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not join with mixed access code.' });
    }
  });

  app.post('/api/auth/seb-handoff', async (req, res) => {
    try {
      const handoffToken = String(req.body?.token || '').trim();
      const code = String(req.body?.code || '').trim().toUpperCase();
      const parsed = verifyPapertrailToken(handoffToken);
      if (!parsed) {
        res.status(401).json({ error: 'SEB auto-login token expired or invalid. Sign in manually.' });
        return;
      }
      const user = await getOrCreateUser(parsed.uid, parsed.email || '', parsed.displayName || 'Student');
      const teacherExists = await hasTeacherAccount();
      const preview = code ? await lookupAssessmentByCode(code).catch(() => null) : null;
      const freshToken = signPapertrailToken({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        kind: parsed.kind,
        guestCode: parsed.guestCode || code || undefined,
        sebTicket: parsed.sebTicket,
        studentCode: parsed.studentCode,
      });
      res.json({
        token: freshToken,
        kind: parsed.kind,
        code: parsed.guestCode || code || '',
        preview,
        profile: {
          id: user.uid,
          email: user.email,
          display_name: user.displayName,
          username: user.username,
          role: user.role,
          active_view: user.activeView || (user.uid.startsWith('guest_') ? 'student' : 'teacher'),
          palette: user.palette,
        },
        teacherExists,
      });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'SEB auto-login handoff failed.' });
    }
  });

  /* ---------- SEB Binary Inspector & Config Server Endpoints ---------- */

  /**
   * Send a .seb plist to the client. When the teacher supplies the
   * `X-SEB-Config-Password` header the plist is encrypted in SEB's native
   * password-protected format, so Safe Exam Browser prompts for it on open.
   */
  const sendSebConfigFile = (req: express.Request, res: express.Response, xml: string, filename: string) => {
    const password = String(req.get('x-seb-config-password') || '').trim();
    let body: Buffer | string = xml;
    if (password) {
      try {
        body = encryptSebConfigXml(xml, password);
      } catch (error: any) {
        res.status(400).json({ error: error?.message || 'Could not encrypt .seb config.' });
        return;
      }
    }
    res.setHeader('Content-Type', 'application/seb');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-SEB-Config-Encrypted', password ? '1' : '0');
    res.send(body);
  };

  app.post('/api/seb/session-token', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const code = String(req.body?.code || '').trim().toUpperCase();
      const user = await getOrCreateUser(req.uid!, req.email || '', req.displayName || 'Student');
      const sebToken = signPapertrailToken(
        {
          uid: user.uid,
          email: user.email,
          displayName: user.displayName,
          kind: req.authKind === 'guest' ? 'guest' : 'credentials',
          guestCode: code || undefined,
        },
        0.5,
      );
      res.json({ sebToken });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not mint SEB launch token.' });
    }
  });

  app.post('/api/seb/inspect', async (req, res) => {
    try {
      const base64 = String(req.body?.fileBase64 || '').trim();
      const password = String(req.body?.password || '');
      if (!base64) {
        res.status(400).json({ error: 'Upload a .seb file first.' });
        return;
      }
      if (base64.length > 5_500_000) {
        res.status(400).json({ error: 'The .seb file exceeds the 4MB limit.' });
        return;
      }
      const rawBuf = Buffer.from(base64, 'base64');
      const result = decodeSebFileBuffer(rawBuf, password);
      res.json(result);
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not inspect .seb file.' });
    }
  });

  const sebSyncedRegistry = new Map<
    string,
    {
      code: string;
      title: string;
      subject?: string;
      deliveryMode: string;
      quitPasswordHash: string;
      isUntimed?: boolean;
      allowResume?: boolean;
      allowStandardBrowser?: boolean;
      lockdownUrl?: string;
      syncedAt: string;
    }
  >();

  const isSebTestingBypassEnabled = (code?: string | null): boolean => {
    const clean = String(code || '').trim().toUpperCase();
    if (!clean) return false;
    return Boolean(sebSyncedRegistry.get(clean)?.allowStandardBrowser);
  };

  interface SebLaunchTicketRecord {
    ticketId: string;
    testCode: string;
    studentCode: string;
    uid: string;
    email: string;
    displayName: string;
    title: string;
    quitPasswordHash: string;
    autoStart: boolean;
    signedToken: string;
    createdAt: number;
    expiresAt: number;
  }

  const SEB_TICKETS_FILE = '/tmp/papertrail-seb-tickets.json';
  const sebLaunchTickets = new Map<string, SebLaunchTicketRecord>();

  // Hydrate persisted tickets from /tmp on startup (same container restart resilience)
  try {
    if (fs.existsSync(SEB_TICKETS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SEB_TICKETS_FILE, 'utf8'));
      if (Array.isArray(parsed)) {
        const now = Date.now();
        for (const rec of parsed) {
          if (rec?.ticketId && Number(rec.expiresAt) > now) {
            sebLaunchTickets.set(String(rec.ticketId).toUpperCase(), rec);
          }
        }
      }
    }
  } catch {
    // Ignore cache read error
  }

  const persistSebTicketsToDisk = () => {
    try {
      fs.writeFileSync(SEB_TICKETS_FILE, JSON.stringify(Array.from(sebLaunchTickets.values()).slice(-200)), 'utf8');
    } catch {
      // Ignore read-only filesystem errors
    }
  };

  const pruneExpiredSebTickets = () => {
    const now = Date.now();
    let changed = false;
    for (const [key, rec] of sebLaunchTickets.entries()) {
      if (rec.expiresAt <= now) {
        sebLaunchTickets.delete(key);
        changed = true;
      }
    }
    if (changed) persistSebTicketsToDisk();
  };

  const resolveSebTicketRecord = async (rawId: string): Promise<SebLaunchTicketRecord | null> => {
    pruneExpiredSebTickets();
    const cleaned = String(rawId || '').trim().replace(/\.seb$/i, '');
    if (!cleaned) return null;

    // 1. Short ID lookup in memory
    const memHit = sebLaunchTickets.get(cleaned.toUpperCase());
    if (memHit) return memHit;

    // 2. Stateless HMAC-signed token (pt_...) — works across EVERY Cloud Run container & restart!
    const maybeToken = cleaned.startsWith('pt_') ? cleaned : '';
    if (maybeToken) {
      const verified = verifyPapertrailToken(maybeToken);
      if (verified && verified.guestCode) {
        const testCode = String(verified.guestCode).toUpperCase();
        const dbCfg = await lookupAssessmentSebConfig(testCode).catch(() => null);
        const preview = await lookupAssessmentByCode(testCode).catch(() => null);
        const memCfg = sebSyncedRegistry.get(testCode) || null;
        const derivedStu =
          (verified.studentCode ? String(verified.studentCode).trim().toUpperCase() : '') ||
          (verified.email && verified.email.endsWith('@seb.local')
            ? verified.email.split('@')[0].toUpperCase()
            : '') ||
          `STU-${String(verified.uid || 'CAND').replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase()}`;
        return {
          ticketId: cleaned,
          testCode,
          studentCode: derivedStu,
          uid: verified.uid,
          email: verified.email,
          displayName: verified.displayName,
          title: dbCfg?.title || preview?.title || memCfg?.title || `Papertrail ${testCode}`,
          quitPasswordHash:
            dbCfg?.quitPasswordHash ||
            memCfg?.quitPasswordHash ||
            hashSebQuitPassword(DEFAULT_SEB_QUIT_PASSWORD),
          autoStart: true,
          signedToken: maybeToken,
          createdAt: Date.now(),
          expiresAt: verified.exp,
        };
      }
    }
    return null;
  };

  const isLocalHostName = (value: string) =>
    /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?$/i.test(String(value || '').trim());

  const resolveRequestOrigin = (req: express.Request): string => {
    // 0. Honor explicit publicOrigin override from preflight / builder tools (HTTPS or local dev host)
    const explicitPublicRaw = String(req.query?.publicOrigin || (req.body as any)?.publicOrigin || '').trim();
    if (explicitPublicRaw) {
      try {
        const parsed = new URL(explicitPublicRaw);
        if (parsed.protocol === 'https:' || isLocalHostName(parsed.host)) {
          return parsed.origin;
        }
      } catch {
        // Ignore invalid publicOrigin override
      }
    }

    // 1. Honor explicit live origin passed by client (?origin=https://... or body.origin)
    const explicitRaw = String(req.query?.origin || (req.body as any)?.origin || '').trim();
    if (explicitRaw) {
      try {
        const parsed = new URL(explicitRaw);
        if (parsed.protocol === 'https:' && !isLocalHostName(parsed.host)) {
          return parsed.origin;
        }
      } catch {
        // Ignore invalid origin param
      }
    }

    const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
    const rawHost = forwardedHost || String(req.get('host') || '').split(',')[0].trim();
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    const envOrigin = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');

    // 2. Always enforce https:// on any non-localhost host (Cloud Run TLS termination proxy)
    if (rawHost && !isLocalHostName(rawHost)) {
      const proto = forwardedProto === 'http' ? 'https' : forwardedProto || 'https';
      return `${proto}://${rawHost}`;
    }

    // 3. Prefer configured public APP_URL over localhost when available
    if (envOrigin && envOrigin !== 'MY_APP_URL' && /^https:\/\//i.test(envOrigin)) {
      try {
        const parsedEnv = new URL(envOrigin);
        if (!isLocalHostName(parsedEnv.host)) return parsedEnv.origin;
      } catch {}
    }

    if (rawHost) {
      return `${forwardedProto || req.protocol || 'http'}://${rawHost}`;
    }
    return 'http://localhost:3000';
  };

  /**
   * Universal single .seb file that works on ANY computer for ALL Papertrail tests.
   * Opens directly into the locked Papertrail Exam Terminal (Student Code + Test Code).
   */
  app.get('/api/seb/universal.seb', (req, res) => {
    const rawOverride = String(req.query?.publicOrigin || '').trim();
    let origin = resolveRequestOrigin(req);
    if (rawOverride) {
      try {
        const u = new URL(rawOverride);
        if (u.protocol === 'https:' || isLocalHostName(u.host)) origin = u.origin;
      } catch {}
    }
    const customQuit = String(req.query?.quit || '').trim();
    const quitHash = hashSebQuitPassword(customQuit || DEFAULT_SEB_QUIT_PASSWORD);
    const xml = generateSebConfigXml({
      title: 'Papertrail Exam Terminal (Universal)',
      startUrl: `${origin}/?seb=1`,
      quitPasswordHash: quitHash,
      quitUrl: `${origin}/api/seb/quit`,
      showTaskBar: true,
      allowTrackedQuit: true,
      rejoinLock: true,
      browserViewMode: 1,
    });
    sendSebConfigFile(req, res, xml, 'Papertrail_Universal_Terminal.seb');
  });

  /**
   * Per-test backend launch ticket: saves studentCode + testCode + verified identity
   * on the backend when a student clicks "Open in SEB" (or opens a SEB preview),
   * AND returns a stateless HMAC-signed .seb path so it works across ANY Cloud Run container!
   */
  app.post('/api/seb/launch-ticket', async (req, res) => {
    try {
      pruneExpiredSebTickets();
      const rawCode = String(req.body?.code || req.body?.testCode || '').trim().toUpperCase().replace(/\s+/g, '');
      if (!rawCode || rawCode.length < 2) {
        res.status(400).json({ error: 'Provide a valid Test Code before launching SEB.' });
        return;
      }
      const rawStudentCode = String(req.body?.studentCode || '').trim().toUpperCase().replace(/\s+/g, '');
      const rawUid = String(req.body?.uid || '').trim();
      const rawEmail = String(req.body?.email || '').trim();
      const rawDisplayName = String(req.body?.displayName || '').trim();
      const rawTitle = String(req.body?.title || '').trim();

      let uid = rawUid;
      let email = rawEmail;
      let displayName = rawDisplayName;
      let studentCode = rawStudentCode;
      const authHeader = String(req.headers.authorization || '');
      if (authHeader.startsWith('Bearer ')) {
        const verified = verifyPapertrailToken(authHeader.slice(7).trim());
        if (verified) {
          uid = verified.uid || uid;
          email = verified.email || email;
          displayName = verified.displayName || displayName;
        }
      }

      if (!studentCode) {
        const suffix = (uid || email || displayName || randomBytes(3).toString('hex'))
          .replace(/[^a-zA-Z0-9]/g, '')
          .slice(-6)
          .toUpperCase();
        studentCode = `STU-${suffix || 'CAND'}`;
      }

      // Auto-save / resolve candidate student record on backend
      const resolved = await findOrCreateStudentByCode(studentCode, displayName || `Student ${studentCode}`).catch(
        () => null,
      );
      if (!uid) {
        uid = resolved?.uid || `seb-${studentCode.toLowerCase()}`;
      }
      email = email || resolved?.email || `${studentCode.toLowerCase()}@seb.local`;
      displayName = displayName || resolved?.displayName || `Student ${studentCode}`;
      studentCode = (rawStudentCode || resolved?.studentCode || studentCode).toUpperCase();

      const dbCfg = await lookupAssessmentSebConfig(rawCode).catch(() => null);
      const preview = await lookupAssessmentByCode(rawCode).catch(() => null);
      const memCfg = sebSyncedRegistry.get(rawCode) || null;
      const title = dbCfg?.title || preview?.title || memCfg?.title || rawTitle || `Papertrail ${rawCode}`;
      const quitPasswordHash =
        dbCfg?.quitPasswordHash ||
        memCfg?.quitPasswordHash ||
        hashSebQuitPassword(DEFAULT_SEB_QUIT_PASSWORD);

      if (!memCfg) {
        sebSyncedRegistry.set(rawCode, {
          code: rawCode,
          title,
          deliveryMode: 'seb',
          quitPasswordHash,
          syncedAt: new Date().toISOString(),
        });
      }

      const signedToken = signPapertrailToken(
        {
          uid,
          email: email || `${studentCode.toLowerCase()}@seb.local`,
          displayName: displayName || `Student ${studentCode}`,
          kind: 'guest',
          guestCode: rawCode,
          studentCode,
          sebTicket: true,
        },
        1.0,
      );

      const ticketId = randomBytes(9).toString('base64url').replace(/[^a-zA-Z0-9]/g, '').slice(0, 12).toUpperCase();
      const now = Date.now();
      const record: SebLaunchTicketRecord = {
        ticketId,
        testCode: rawCode,
        studentCode,
        uid,
        email,
        displayName,
        title,
        quitPasswordHash,
        autoStart: req.body?.autoStart !== false,
        signedToken,
        createdAt: now,
        expiresAt: now + 60 * 60 * 1000, // 60 minutes
      };
      sebLaunchTickets.set(ticketId, record);
      persistSebTicketsToDisk();

      const origin = resolveRequestOrigin(req);
      // Stateless signed .seb path has ZERO query params AND survives Cloud Run multi-instance/restarts!
      const statelessConfigPath = `/api/seb/launch/${encodeURIComponent(signedToken)}.seb`;
      const shortConfigPath = `/api/seb/launch/${encodeURIComponent(ticketId)}.seb`;
      const configUrl = `${origin}${statelessConfigPath}`;
      const launchUrl = configUrl.replace(/^https:\/\//i, 'sebs://').replace(/^http:\/\//i, 'seb://');
      const fallbackConfigPath = `/api/seb/config/${encodeURIComponent(rawCode)}?ticket=${encodeURIComponent(ticketId)}&seb_token=${encodeURIComponent(signedToken)}`;
      const previewUrl = `${origin}/?seb=1&code=${encodeURIComponent(rawCode)}&seb_ticket=${encodeURIComponent(signedToken)}&student_code=${encodeURIComponent(studentCode)}&autostart=1`;

      res.json({
        ok: true,
        ticketId,
        code: rawCode,
        testCode: rawCode,
        studentCode,
        displayName,
        title,
        configPath: statelessConfigPath,
        shortConfigPath,
        configUrl,
        fallbackConfigPath,
        launchUrl,
        previewUrl,
        universalSebUrl: `${origin}/api/seb/universal.seb`,
        expiresInSeconds: 3600,
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Could not prepare SEB backend launch ticket.' });
    }
  });

  app.get('/api/seb/launch/:ticketFile', async (req, res) => {
    try {
      const rawParam = String(req.params.ticketFile || '').trim();
      const rec = await resolveSebTicketRecord(rawParam);
      const origin = resolveRequestOrigin(req);

      if (!rec) {
        // Fallback: if someone passed a plain test code like TEA2026.seb, still serve a valid XML plist!
        const maybeCode = rawParam.replace(/\.seb$/i, '').toUpperCase().replace(/[^A-Z0-9-]/g, '');
        if (maybeCode.length >= 3 && maybeCode.length <= 16) {
          const xml = generateSebConfigXml({
            title: `Papertrail ${maybeCode}`,
            startUrl: `${origin}/?seb=1&code=${encodeURIComponent(maybeCode)}`,
            quitPasswordHash: hashSebQuitPassword(DEFAULT_SEB_QUIT_PASSWORD),
            quitUrl: `${origin}/api/seb/quit`,
            showTaskBar: true,
            allowTrackedQuit: true,
            rejoinLock: true,
            browserViewMode: 1,
          });
          sendSebConfigFile(req, res, xml, `Papertrail_${maybeCode}.seb`);
          return;
        }
        res.status(404).setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.send('SEB launch ticket expired or not found. Return to the student portal and click Open in SEB again.');
        return;
      }

      const startUrl = `${origin}/?seb=1&code=${encodeURIComponent(rec.testCode)}&seb_ticket=${encodeURIComponent(
        rec.signedToken,
      )}&student_code=${encodeURIComponent(rec.studentCode)}&seb_token=${encodeURIComponent(rec.signedToken)}${
        rec.autoStart ? '&autostart=1' : ''
      }`;

      const xml = generateSebConfigXml({
        title: rec.title || `Papertrail ${rec.testCode}`,
        startUrl,
        quitPasswordHash: rec.quitPasswordHash || hashSebQuitPassword(DEFAULT_SEB_QUIT_PASSWORD),
        quitUrl: `${origin}/api/seb/quit`,
        showTaskBar: true,
        allowTrackedQuit: true,
        rejoinLock: true,
        browserViewMode: 1,
      });

      sendSebConfigFile(req, res, xml, `Papertrail_${rec.testCode}_${rec.studentCode}.seb`);
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Could not build per-test SEB launch config.' });
    }
  });

  app.get('/api/seb/redeem-ticket/:ticketId', async (req, res) => {
    try {
      const rawId = String(req.params.ticketId || '').trim();
      const rec = await resolveSebTicketRecord(rawId);
      if (!rec) {
        res.status(404).json({ error: 'SEB launch ticket expired. Enter your Student Code and Test Code to continue.' });
        return;
      }
      const preview = await lookupAssessmentByCode(rec.testCode).catch(() => null);
      const teacherExists = await hasTeacherAccount().catch(() => false);
      res.json({
        ok: true,
        token: rec.signedToken,
        code: rec.testCode,
        studentCode: rec.studentCode,
        autoStart: rec.autoStart,
        preview: preview || { code: rec.testCode, title: rec.title, delivery_mode: 'seb' },
        profile: {
          id: rec.uid,
          email: rec.email,
          display_name: rec.displayName,
          student_code: rec.studentCode,
          role: 'student',
          active_view: 'student',
        },
        teacherExists,
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Could not redeem SEB launch ticket.' });
    }
  });

  app.post('/api/seb/sync-config', async (req, res) => {
    try {
      const code = String(req.body?.code || '').trim().toUpperCase();
      if (!code || code.length < 3) {
        res.status(400).json({ error: 'Provide a valid assessment Test Code (at least 3 characters).' });
        return;
      }
      const title = String(req.body?.title || `Papertrail ${code}`).trim();
      const subject = String(req.body?.subject || '').trim();
      const deliveryMode = String(req.body?.deliveryMode || 'seb').trim().toLowerCase();
      const rawQuitPassword = String(req.body?.quitPassword || '').trim();
      const incomingHash = String(req.body?.quitPasswordHash || '').trim().toLowerCase();
      const quitPasswordHash = rawQuitPassword
        ? hashSebQuitPassword(rawQuitPassword)
        : /^[a-f0-9]{64}$/.test(incomingHash)
          ? incomingHash
          : hashSebQuitPassword(DEFAULT_SEB_QUIT_PASSWORD);

      const rawLockdown = String(req.body?.lockdownUrl || '').trim();
      const safeHttpLockdown = /^https?:\/\//i.test(rawLockdown) ? rawLockdown : '';
      const syncedAt = new Date().toISOString();

      const allowStandardBrowser = Boolean(req.body?.allowStandardBrowser);

      sebSyncedRegistry.set(code, {
        code,
        title,
        subject,
        deliveryMode,
        quitPasswordHash,
        isUntimed: Boolean(req.body?.isUntimed),
        allowResume: Boolean(req.body?.allowResume),
        allowStandardBrowser,
        lockdownUrl: safeHttpLockdown,
        syncedAt,
      });

      const origin = resolveRequestOrigin(req);
      const configUrl = `${origin}/api/seb/config/${encodeURIComponent(code)}`;
      const launchUrl = configUrl.replace(/^https:\/\//i, 'sebs://').replace(/^http:\/\//i, 'seb://');
      const previewUrl = `${origin}/?code=${encodeURIComponent(code)}&seb=1`;

      res.json({
        synced: true,
        code,
        title,
        syncedAt,
        allowStandardBrowser,
        configUrl,
        launchUrl,
        previewUrl,
        quitUrl: `${origin}/api/seb/quit`,
        hasCustomQuitPassword: quitPasswordHash !== hashSebQuitPassword(DEFAULT_SEB_QUIT_PASSWORD),
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Could not auto-sync SEB configuration.' });
    }
  });

  app.get('/api/seb/ping', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const cleanCode = String(req.query?.code || '').trim().toUpperCase();
    const host = String(req.get('host') || '');
    const dbCfg = cleanCode ? await lookupAssessmentSebConfig(cleanCode).catch(() => null) : null;
    res.json({
      ok: true,
      pong: true,
      serverTime: new Date().toISOString(),
      host,
      code: cleanCode || null,
      allowStandardBrowser: cleanCode
        ? Boolean(dbCfg?.allowStandardBrowser || isSebTestingBypassEnabled(cleanCode))
        : false,
    });
  });

  app.post('/api/seb/testing-bypass', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const cleanCode = String(req.body?.code || '').trim().toUpperCase();
      if (!cleanCode) {
        res.status(400).json({ error: 'Assessment code is required.' });
        return;
      }
      const enabled = req.body?.enabled !== false;
      const dbCfg = await lookupAssessmentSebConfig(cleanCode).catch(() => null);
      const user = await getOrCreateUser(req.uid!, req.email || '', req.displayName || '').catch(() => null);
      const isOwner = Boolean(dbCfg?.ownerUid && req.uid && dbCfg.ownerUid === req.uid);
      const isTeacher = Boolean(user && String((user as any).role || '').toLowerCase() === 'teacher');
      if (!isOwner && !isTeacher) {
        res.status(403).json({ error: 'Only the assessment teacher/owner can enable Standard Browser Testing Mode.' });
        return;
      }
      await updateAssessmentSebTestingBypass(cleanCode, enabled).catch(() => false);
      const existing = sebSyncedRegistry.get(cleanCode);
      sebSyncedRegistry.set(cleanCode, {
        code: cleanCode,
        title: existing?.title || dbCfg?.title || cleanCode,
        subject: existing?.subject,
        deliveryMode: existing?.deliveryMode || dbCfg?.deliveryMode || 'seb',
        quitPasswordHash: existing?.quitPasswordHash || dbCfg?.quitPasswordHash || hashSebQuitPassword(DEFAULT_SEB_QUIT_PASSWORD),
        isUntimed: existing?.isUntimed,
        allowResume: existing?.allowResume,
        allowStandardBrowser: enabled,
        lockdownUrl: existing?.lockdownUrl,
        syncedAt: new Date().toISOString(),
      });
      res.json({ ok: true, code: cleanCode, allowStandardBrowser: enabled });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Could not update SEB testing bypass.' });
    }
  });

  app.get('/api/seb/status/:code', async (req, res) => {
    try {
      const cleanCode = String(req.params.code || '').trim().toUpperCase();
      const dbCfg = await lookupAssessmentSebConfig(cleanCode).catch(() => null);
      const memCfg = sebSyncedRegistry.get(cleanCode) || null;
      const origin = resolveRequestOrigin(req);
      const configUrl = `${origin}/api/seb/config/${encodeURIComponent(cleanCode)}`;
      const launchUrl = configUrl.replace(/^https:\/\//i, 'sebs://').replace(/^http:\/\//i, 'seb://');
      const active = dbCfg || memCfg;
      res.json({
        synced: Boolean(active),
        code: cleanCode,
        title: active?.title || '',
        deliveryMode: dbCfg?.deliveryMode || memCfg?.deliveryMode || 'standard',
        allowStandardBrowser: Boolean(dbCfg?.allowStandardBrowser || memCfg?.allowStandardBrowser),
        configUrl,
        launchUrl,
        previewUrl: `${origin}/?code=${encodeURIComponent(cleanCode)}&seb=1`,
        quitUrl: `${origin}/api/seb/quit`,
        syncedAt: memCfg?.syncedAt || null,
        hasCustomQuitPassword: Boolean(
          (dbCfg?.quitPasswordHash || memCfg?.quitPasswordHash) &&
            (dbCfg?.quitPasswordHash || memCfg?.quitPasswordHash) !==
              hashSebQuitPassword(DEFAULT_SEB_QUIT_PASSWORD),
        ),
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Could not check SEB sync status.' });
    }
  });

  app.get('/api/seb/preflight/:code', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const cleanCode = String(req.params.code || '').trim().toUpperCase();
      const dbCfg = cleanCode ? await lookupAssessmentSebConfig(cleanCode).catch(() => null) : null;
      const memCfg = cleanCode ? sebSyncedRegistry.get(cleanCode) || null : null;
      const origin = resolveRequestOrigin(req);
      const active = dbCfg || memCfg;
      const customQuitParam = req.query?.customQuit === '1';
      const requireHashParam = req.query?.requireHash === '1';
      const hashParam = String(req.query?.hash || '').trim();
      const lockdownUrlParam = String(req.query?.lockdownUrl || '').trim();
      const hasCustomQuitPassword =
        customQuitParam ||
        Boolean(
          (dbCfg?.quitPasswordHash || memCfg?.quitPasswordHash) &&
            (dbCfg?.quitPasswordHash || memCfg?.quitPasswordHash) !==
              hashSebQuitPassword(DEFAULT_SEB_QUIT_PASSWORD),
        );

      const report = evaluateSebPreflight({
        code: cleanCode,
        origin,
        synced: Boolean(active),
        deliveryMode: dbCfg?.deliveryMode || memCfg?.deliveryMode || 'seb',
        lockdownUrl: lockdownUrlParam || memCfg?.lockdownUrl || dbCfg?.lockdownUrl || '',
        hasCustomQuitPassword,
        requireHashLock: requireHashParam || Boolean((dbCfg as any)?.sebRequireHash),
        configKeyHash: hashParam || String((dbCfg as any)?.sebConfigKeyHash || ''),
        allowStandardBrowser: Boolean(dbCfg?.allowStandardBrowser || memCfg?.allowStandardBrowser),
        userAgent: String(req.get('user-agent') || ''),
        configKeyHeader: String(req.get('x-safeexambrowser-configkeyhash') || ''),
        requestHashHeader: String(req.get('x-safeexambrowser-requesthash') || ''),
      });

      res.json({
        ok: true,
        code: cleanCode,
        serverTime: new Date().toISOString(),
        quitUrl: `${origin}/api/seb/quit`,
        ...report,
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Could not run SEB pre-flight check.' });
    }
  });

  app.get('/api/seb/config/:code', async (req, res) => {
    try {
      const cleanCode = String(req.params.code || '').trim().replace(/\.seb$/i, '').toUpperCase().replace(/\s+/g, '');
      const rawTicket = String(req.query?.ticket || req.query?.seb_ticket || '').trim();
      const ticketRec = rawTicket ? await resolveSebTicketRecord(rawTicket) : null;
      const dbCfg = await lookupAssessmentSebConfig(cleanCode).catch(() => null);
      const previewCfg = dbCfg ? null : await lookupAssessmentByCode(cleanCode).catch(() => null);
      const memCfg = sebSyncedRegistry.get(cleanCode) || null;
      const cfg = dbCfg || memCfg || (previewCfg ? { title: previewCfg.title, lockdownUrl: '' } : null) || (ticketRec ? { title: ticketRec.title, lockdownUrl: '' } : null);
      if (!cfg && (!cleanCode || cleanCode.length < 3)) {
        res.status(400).json({ error: 'Invalid assessment code.' });
        return;
      }
      const rawSebToken = String(req.query?.seb_token || '').trim();
      const verifiedSebToken =
        (rawSebToken && verifyPapertrailToken(rawSebToken) ? rawSebToken : '') ||
        ticketRec?.signedToken ||
        '';
      const rawOverride = String(req.query?.publicOrigin || '').trim();
      let origin = resolveRequestOrigin(req);
      if (rawOverride) {
        try {
          const u = new URL(rawOverride);
          if (u.protocol === 'https:' || isLocalHostName(u.host)) origin = u.origin;
        } catch {}
      }
      const startParams = new URLSearchParams();
      startParams.set('code', cleanCode);
      startParams.set('seb', '1');
      if (ticketRec) {
        startParams.set('seb_ticket', ticketRec.ticketId);
        startParams.set('student_code', ticketRec.studentCode);
        if (ticketRec.autoStart) startParams.set('autostart', '1');
      }
      if (verifiedSebToken) startParams.set('seb_token', verifiedSebToken);
      const defaultStart = `${origin}/?${startParams.toString()}`;
      const rawCustom = String((cfg as any)?.lockdownUrl || '').trim();
      // Never embed a recursive seb:// or sebs:// link as startURL inside a .seb plist
      let startUrl = defaultStart;
      if (/^https?:\/\//i.test(rawCustom) && !/\/api\/seb\/(config|launch)\//i.test(rawCustom)) {
        try {
          const parsed = new URL(rawCustom);
          // Never embed a stale localhost lockdownUrl inside a downloaded .seb plist when serving a live origin
          if (!(isLocalHostName(parsed.host) && !isLocalHostName(new URL(origin).host))) {
            parsed.searchParams.set('seb', '1');
            parsed.searchParams.set('code', cleanCode);
            if (ticketRec) {
              parsed.searchParams.set('seb_ticket', ticketRec.ticketId);
              parsed.searchParams.set('student_code', ticketRec.studentCode);
              if (ticketRec.autoStart) parsed.searchParams.set('autostart', '1');
            }
            if (verifiedSebToken) parsed.searchParams.set('seb_token', verifiedSebToken);
            startUrl = parsed.toString();
          }
        } catch {
          startUrl = defaultStart;
        }
      }

      const effectiveQuitHash =
        dbCfg?.quitPasswordHash ||
        memCfg?.quitPasswordHash ||
        ticketRec?.quitPasswordHash ||
        hashSebQuitPassword(DEFAULT_SEB_QUIT_PASSWORD);
      const quitUrl = `${origin}/api/seb/quit`;

      const xml = generateSebConfigXml({
        title: cfg?.title || `Papertrail ${cleanCode}`,
        startUrl,
        quitPasswordHash: effectiveQuitHash,
        quitUrl,
        showTaskBar: true,
        allowTrackedQuit: true,
        rejoinLock: true,
        browserViewMode: 1,
      });

      sendSebConfigFile(req, res, xml, `Papertrail_${cleanCode}.seb`);
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Could not generate .seb config.' });
    }
  });

  app.post('/api/seb/verify-quit', async (req, res) => {
    const code = String(req.body?.code || '').trim().toUpperCase();
    const guardKey = `seb-quit:${code || 'universal'}|${req.ip || 'unknown'}`;
    const guardStatus = loginGuard.check(guardKey);
    if (!guardStatus.allowed) {
      res.status(429).json({
        ok: false,
        error: `Too many attempts. Try again in ${formatRetryAfter(guardStatus.retryAfterMs)}.`,
      });
      return;
    }
    try {
      const rawPassword = String(req.body?.password || '').trim();
      if (!rawPassword) {
        res.status(400).json({ ok: false, error: 'Enter the SEB quit password.' });
        return;
      }
      const incomingHash = hashSebQuitPassword(rawPassword);
      const defaultHash = hashSebQuitPassword(DEFAULT_SEB_QUIT_PASSWORD);
      if (code) {
        const dbCfg = await lookupAssessmentSebConfig(code).catch(() => null);
        const memCfg = sebSyncedRegistry.get(code) || null;
        const expectedHash = dbCfg?.quitPasswordHash || memCfg?.quitPasswordHash || '';
        if (expectedHash) {
          if (incomingHash === expectedHash.toLowerCase()) {
            loginGuard.recordSuccess(guardKey);
            res.json({ ok: true });
            return;
          }
          loginGuard.recordFailure(guardKey);
          res.status(403).json({ ok: false, error: 'Incorrect quit password for this assessment.' });
          return;
        }
      }
      if (incomingHash === defaultHash) {
        loginGuard.recordSuccess(guardKey);
        res.json({ ok: true });
        return;
      }
      loginGuard.recordFailure(guardKey);
      res.status(403).json({ ok: false, error: 'Incorrect quit password. If unset by your teacher, use exitseb.' });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not verify quit password.' });
    }
  });

  app.get('/api/seb/quit', (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html><html><head><meta charset="utf-8"><title>Safe Exam Browser Exit</title></head>
<body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f7f7f5;color:#18181b;">
  <div style="max-width:440px;padding:32px;background:#fff;border:1px solid #e4e4e7;border-radius:14px;text-align:center;">
    <h1 style="margin:0 0 8px;font-size:20px;">Session unlocked</h1>
    <p style="margin:0 0 18px;color:#52525b;font-size:14px;line-height:1.5;">
      Safe Exam Browser will now close automatically when opened via a Papertrail <code>.seb</code> file. If you are in a standard browser, you may return to the workspace.
    </p>
    <a href="/" style="display:inline-block;padding:10px 18px;background:#18181b;color:#fff;text-decoration:none;border-radius:8px;font-size:13px;font-weight:600;">Return to Papertrail</a>
  </div>
</body></html>`);
  });

  app.post('/api/seb/code-checkin', async (req, res) => {
    const guardKey = `seb-checkin:${String(req.body?.testCode || '').trim().toUpperCase()}|${req.ip || 'unknown'}`;
    const guardStatus = loginGuard.check(guardKey);
    if (!guardStatus.allowed) {
      res.status(429).json({
        error: `Too many check-in attempts. Try again in ${formatRetryAfter(guardStatus.retryAfterMs)}.`,
      });
      return;
    }
    try {
      let studentCode = String(req.body?.studentCode || '').trim().toUpperCase().replace(/\s+/g, '');
      let testCode = String(req.body?.testCode || '').trim().toUpperCase().replace(/\s+/g, '');
      const displayName = String(req.body?.displayName || '').trim();

      // Support combined STU4821-TEA742 codes automatically on the backend
      if (!studentCode && testCode.includes('-')) {
        const parts = testCode.split('-').filter(Boolean);
        if (parts.length >= 2) {
          studentCode = parts[0];
          testCode = parts.slice(1).join('-');
        }
      }

      if (!studentCode || !testCode) {
        res.status(400).json({ error: 'Both Student Code and Test Code are required.' });
        return;
      }
      const preview =
        (await lookupAssessmentByCode(testCode).catch(() => null)) ||
        (testCode.includes('-')
          ? await lookupAssessmentByCode(testCode.replace(/-/g, '')).catch(() => null)
          : null);
      if (!preview) {
        const syncedOnly = sebSyncedRegistry.get(testCode);
        if (syncedOnly) {
          res.status(409).json({
            error: `Test Code "${testCode}" is synced as a draft — ask your teacher to Save & Open the assessment first.`,
          });
          return;
        }
        loginGuard.recordFailure(guardKey);
        res.status(404).json({ error: `No open assessment found for Test Code "${testCode}". Check spelling or ask your teacher to publish it.` });
        return;
      }
      loginGuard.recordSuccess(guardKey);
      const user = await findOrCreateStudentByCode(studentCode, displayName || `Student ${studentCode}`);
      const teacherExists = await hasTeacherAccount();
      const token = signPapertrailToken({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        kind: 'guest',
        guestCode: testCode,
        studentCode: user.studentCode || studentCode,
      });
      res.json({
        token,
        code: testCode,
        studentCode: user.studentCode || studentCode,
        preview,
        profile: {
          id: user.uid,
          email: user.email,
          display_name: user.displayName,
          username: user.username,
          student_code: user.studentCode || studentCode,
          role: 'student',
          active_view: 'student',
          palette: user.palette,
        },
        teacherExists,
      });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not complete SEB code check-in.' });
    }
  });

  app.post('/api/ai/tag-rubric', async (req, res) => {
    try {
      const ai = createGeminiClient();
      const title = String(req.body?.title || '').trim();
      const subject = String(req.body?.subject || 'General').trim();
      const gradeBand = String(req.body?.gradeBand || '').trim();
      const summary = String(req.body?.summary || '').trim();
      const traits = Array.isArray(req.body?.traits) ? req.body.traits : [];

      if (!title && !summary && traits.length === 0) {
        res.status(400).json({ error: 'Provide a rubric title, summary, or criteria to auto-tag TEA standard codes.' });
        return;
      }

      const traitText = traits
        .slice(0, 8)
        .map((t: any) => {
          const bands = Array.isArray(t?.bands)
            ? t.bands.map((b: any) => `${b.level} (${b.title}): ${String(b.descriptor || '').slice(0, 180)}`).join(' | ')
            : '';
          return `- ${t?.name || 'Criterion'} (max ${t?.maxPoints ?? 0}): ${bands}`;
        })
        .join('\n');

      const prompt = [
        'Analyze this assessment rubric and assign accurate Texas Education Agency (TEA) / TEKS / STAAR / ELPS and IB MYP TEA standard code metadata tags.',
        `Title: ${title}`,
        `Subject: ${subject}`,
        gradeBand ? `Grade Band: ${gradeBand}` : '',
        summary ? `Summary: ${summary}` : '',
        traitText ? `Traits & Descriptors:\n${traitText}` : '',
        'Return 3 to 6 concise, real standard codes with short objective statements and keyword tags suitable for library search.',
      ]
        .filter(Boolean)
        .join('\n');

      const response = await generateWithFallback(ai, {
        contents: prompt,
        thinkingLevel: ThinkingLevel.LOW,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            suggestions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  code: { type: Type.STRING, description: 'Official code such as TEKS §110.36(b)(5)(C), STAAR-ECR-INFO, ELPS §74.4(c)(5), or MYP-SCI-C' },
                  objective: { type: Type.STRING, description: 'Concise learning objective alignment statement (max 140 chars)' },
                  framework: { type: Type.STRING, description: 'TEA STAAR, TEKS, TEA TELPAS, or IB MYP TEA' },
                  confidence: { type: Type.NUMBER, description: '0.0 to 1.0 alignment confidence' },
                },
                required: ['code', 'objective', 'framework', 'confidence'],
              },
            },
            keywords: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: ['suggestions', 'keywords'],
        },
      });

      const parsed = extractJsonFromText(response.text || '{}');
      const suggestions = Array.isArray(parsed?.suggestions)
        ? parsed.suggestions
            .filter((s: any) => s?.code)
            .slice(0, 8)
            .map((s: any) => ({
              code: String(s.code).trim(),
              objective: String(s.objective || '').trim().slice(0, 180),
              framework: String(s.framework || 'TEA STAAR').trim(),
              confidence: Math.max(0.1, Math.min(1, Number(s.confidence ?? 0.85))),
            }))
        : [];
      const keywords = Array.isArray(parsed?.keywords)
        ? parsed.keywords.map((k: any) => String(k || '').trim().toLowerCase()).filter(Boolean).slice(0, 10)
        : [];

      res.json({ suggestions, keywords });
    } catch (error: any) {
      const formatted = formatGeminiError(error, 'Could not auto-tag rubric right now.');
      res.status(formatted.status).json({
        error: formatted.message,
      });
    }
  });

  /* ---------- TEKS CASE Standards & Interactive Alignment Checker ---------- */

  const importedTeksCatalog: TeksCaseStandard[] = [];

  function getCombinedTeksCatalog(extraCatalog?: TeksCaseStandard[]): TeksCaseStandard[] {
    const byKey = new Map<string, TeksCaseStandard>();
    for (const s of BUNDLED_TEKS_CASE_STANDARDS) byKey.set(s.id, s);
    for (const s of importedTeksCatalog) byKey.set(s.id, s);
    if (Array.isArray(extraCatalog)) {
      for (const s of extraCatalog) {
        if (s?.id && s?.code && s?.expectationText) byKey.set(s.id, s);
      }
    }
    return Array.from(byKey.values());
  }

  app.get('/api/teks/standards', (req, res) => {
    const subjectQ = String(req.query?.subject || '').trim().toLowerCase();
    const gradeQ = String(req.query?.grade || '').trim().toLowerCase();
    const q = String(req.query?.q || '').trim().toLowerCase();
    const all = getCombinedTeksCatalog();
    const filtered = all.filter((std) => {
      if (subjectQ && !std.subject.toLowerCase().includes(subjectQ)) {
        if (!(subjectQ.includes('math') && std.subject.toLowerCase().includes('math'))) return false;
      }
      if (gradeQ && !std.grade.toLowerCase().includes(gradeQ)) {
        const gNum = gradeQ.match(/\b(1[0-2]|[1-9])\b/)?.[1];
        const sNum = std.grade.match(/\b(1[0-2]|[1-9])\b/)?.[1];
        if (gNum && sNum && gNum !== sNum) return false;
      }
      if (q) {
        const hay = `${std.code} ${std.canonicalCode} ${std.subject} ${std.grade} ${std.strand} ${std.expectationText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    res.json({
      ok: true,
      standardsVersion: TEKS_CATALOG_VERSION,
      standards: filtered,
      totalCount: all.length,
    });
  });

  app.post('/api/teks/import', async (req, res) => {
    try {
      const csvText = String(req.body?.csvText || '').trim();
      const caseItems = Array.isArray(req.body?.cfItems) ? req.body.cfItems : null;
      const gatewayUrlRaw = String(req.body?.url || '').trim();
      const defaultSubject = String(req.body?.subject || 'General').trim();
      const defaultGrade = String(req.body?.grade || 'Grades 6–12').trim();

      let parsed: TeksCaseStandard[] = [];
      if (csvText) {
        parsed = parseTeksCaseCsv(csvText, {
          defaultSubject,
          defaultGrade,
          version: `${TEKS_CATALOG_VERSION}-IMPORT`,
        });
      } else if (caseItems && caseItems.length > 0) {
        parsed = caseItems
          .filter((it: any) => it && (it.fullStatement || it.abbreviatedStatement) && it.humanCodingScheme)
          .slice(0, 200)
          .map((it: any, idx: number): TeksCaseStandard => {
            const code = String(it.humanCodingScheme).trim();
            const expectationText = String(it.fullStatement || it.abbreviatedStatement || '').trim();
            const demand = inferCognitiveDemand(expectationText);
            return {
              id: String(it.identifier || `case-json-${idx}-${canonicalizeTeksCode(code).toLowerCase()}`),
              code,
              canonicalCode: canonicalizeTeksCode(code),
              grade: Array.isArray(it.educationLevel) ? String(it.educationLevel[0] || defaultGrade) : defaultGrade,
              subject: String(it.subject || defaultSubject),
              strand: String(it.CFItemType || 'Imported TEKS'),
              readinessType: /readiness/i.test(String(it.notes || '')) ? 'Readiness' : 'Supporting',
              expectationText,
              verbs: demand.verbs,
              cognitiveDemand: demand.cognitiveDemand,
              requiresConstructedResponse: demand.requiresConstructedResponse,
              version: `${TEKS_CATALOG_VERSION}-IMPORT`,
              source: 'texas_gateway_case',
            };
          });
      } else if (gatewayUrlRaw) {
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(gatewayUrlRaw);
        } catch {
          res.status(400).json({ error: 'Enter a valid https:// Texas Gateway CASE or CSV URL.' });
          return;
        }
        const host = parsedUrl.hostname.toLowerCase();
        const isSafeHost =
          parsedUrl.protocol === 'https:' &&
          (host.endsWith('texasgateway.org') || host.endsWith('tea.texas.gov') || host.endsWith('imsglobal.org'));
        if (!isSafeHost) {
          res.status(400).json({
            error: 'Direct CASE imports accept verified TEA / Texas Gateway / IMS Global HTTPS URLs, or paste CASE CSV text directly.',
          });
          return;
        }
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), 5000);
        try {
          const upstream = await fetch(parsedUrl.toString(), { signal: controller.signal });
          clearTimeout(t);
          if (!upstream.ok) {
            res.status(502).json({
              error: 'That Texas Gateway address did not return a downloadable CASE file. Paste or upload the TEKS CSV instead.',
            });
            return;
          }
          const rawBody = await upstream.text();
          if (rawBody.trim().startsWith('{') || rawBody.trim().startsWith('[')) {
            const j = JSON.parse(rawBody);
            const items = Array.isArray(j?.CFItems) ? j.CFItems : Array.isArray(j) ? j : [];
            parsed = items
              .filter((it: any) => it?.humanCodingScheme && (it?.fullStatement || it?.abbreviatedStatement))
              .slice(0, 200)
              .map((it: any, idx: number): TeksCaseStandard => {
                const code = String(it.humanCodingScheme).trim();
                const expectationText = String(it.fullStatement || it.abbreviatedStatement || '').trim();
                const demand = inferCognitiveDemand(expectationText);
                return {
                  id: String(it.identifier || `gw-${idx}-${canonicalizeTeksCode(code).toLowerCase()}`),
                  code,
                  canonicalCode: canonicalizeTeksCode(code),
                  grade: Array.isArray(it.educationLevel) ? String(it.educationLevel[0] || defaultGrade) : defaultGrade,
                  subject: String(it.subject || defaultSubject),
                  strand: String(it.CFItemType || 'Texas Gateway CASE'),
                  readinessType: 'Supporting',
                  expectationText,
                  verbs: demand.verbs,
                  cognitiveDemand: demand.cognitiveDemand,
                  requiresConstructedResponse: demand.requiresConstructedResponse,
                  version: `${TEKS_CATALOG_VERSION}-GW`,
                  source: 'texas_gateway_case',
                };
              });
          } else {
            parsed = parseTeksCaseCsv(rawBody, {
              defaultSubject,
              defaultGrade,
              version: `${TEKS_CATALOG_VERSION}-GW`,
            });
          }
        } catch {
          clearTimeout(t);
          res.status(502).json({
            error: 'Could not reach Texas Gateway directly from this workspace. Paste or upload a TEKS CSV export instead.',
          });
          return;
        }
      }

      if (!parsed.length) {
        res.status(400).json({
          error: 'No valid TEKS rows found. Include code and Student Expectation text columns in your CSV.',
        });
        return;
      }

      const existingIds = new Set(importedTeksCatalog.map((s) => s.id));
      for (const std of parsed) {
        if (!existingIds.has(std.id)) {
          importedTeksCatalog.push(std);
          existingIds.add(std.id);
        }
      }
      res.json({
        ok: true,
        importedCount: parsed.length,
        standards: parsed,
        standardsVersion: parsed[0]?.version || TEKS_CATALOG_VERSION,
      });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Could not import TEKS standards.' });
    }
  });

  app.post('/api/ai/teks-alignment', async (req, res) => {
    try {
      const rawQuestions = Array.isArray(req.body?.questions) ? req.body.questions : [];
      const selectedIds = Array.isArray(req.body?.selectedStandardIds)
        ? req.body.selectedStandardIds.map(String)
        : [];
      const customCatalog = Array.isArray(req.body?.customCatalog)
        ? (req.body.customCatalog as TeksCaseStandard[])
        : [];
      const assessmentMeta = {
        subject: req.body?.assessmentMeta?.subject ? String(req.body.assessmentMeta.subject) : undefined,
        grade: req.body?.assessmentMeta?.grade ? String(req.body.assessmentMeta.grade) : undefined,
      };
      const catalog = getCombinedTeksCatalog(customCatalog);
      const selectedStandards = selectedIds.length
        ? catalog.filter((s) => selectedIds.includes(s.id) || selectedIds.includes(s.code))
        : catalog.slice(0, 4);

      const gradable = rawQuestions.filter(
        (q: any) => q && q.question_type !== 'section' && q.question_type !== 'content',
      );
      if (!gradable.length || !selectedStandards.length) {
        res.json({
          ok: true,
          standardsVersion: TEKS_CATALOG_VERSION,
          suggestions: {},
          fallbackTriggered: false,
          modelUsed: 'papertrail-teks-deterministic-v1',
        });
        return;
      }

      const suggestions: Record<string, QuestionAlignmentSuggestion> = {};
      for (const q of gradable) {
        const qId = String(q.id || q.client_id || q.label || '');
        for (const std of selectedStandards) {
          const localEval = evaluateQuestionAlignmentLocal({
            question: { ...q, id: qId },
            standard: std,
            catalog,
            assessmentMeta,
          });
          suggestions[`${qId}::${std.id}`] = localEval;
        }
      }

      const wantsAiRerank = req.body?.useAi !== false && gradable.length * selectedStandards.length <= 20;
      let modelUsed = 'papertrail-teks-deterministic-v1';
      let fallbackTriggered = false;
      let fallbackNotice = '';

      if (wantsAiRerank) {
        try {
          const pairList = gradable.slice(0, 8).flatMap((q: any) => {
            const qId = String(q.id || q.client_id || q.label || '');
            return selectedStandards.slice(0, 4).map((std) => {
              const base = suggestions[`${qId}::${std.id}`];
              return {
                pairKey: `${qId}::${std.id}`,
                questionLabel: String(q.label || qId),
                questionType: String(q.question_type || 'short'),
                questionPrompt: String(q.prompt || '').slice(0, 420),
                standardCode: std.code,
                standardExpectation: std.expectationText,
                deterministicFlags: base.deterministic.flags,
                formatSuitable: base.deterministic.formatSuitable,
                subjectMatch: base.deterministic.subjectMatch,
              };
            });
          });

          const gw = await completeJsonWithFallback<{
            evaluations?: Array<{
              pairKey: string;
              verdict: AlignmentVerdict;
              quotedQuestionPhrase: string;
              quotedStandardPhrase: string;
              reason: string;
              rewriteSuggestion?: string;
            }>;
          }>({
            task: 'general_reasoning',
            systemPrompt:
              'You are a Texas Education Agency (TEA / TEKS) curriculum alignment reviewer. ' +
              'Evaluate question-to-TEKS pairs strictly against the exact official TEKS Student Expectation text. ' +
              'Never invent standard wording, never label anything "Verified" (suggestions only), and NEVER mark "aligned" if formatSuitable or subjectMatch is false. ' +
              'Quote short exact phrases from both the question and the TEKS expectation.',
            prompt:
              `Assessment context: Subject=${assessmentMeta.subject || 'Unspecified'}, Grade=${assessmentMeta.grade || 'Unspecified'}\n` +
              `Evaluate these pairs:\n${JSON.stringify(pairList, null, 2)}`,
            geminiSchema: {
              type: Type.OBJECT,
              properties: {
                evaluations: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      pairKey: { type: Type.STRING },
                      verdict: { type: Type.STRING, enum: ['aligned', 'partly_aligned', 'not_aligned', 'unsure'] },
                      quotedQuestionPhrase: { type: Type.STRING },
                      quotedStandardPhrase: { type: Type.STRING },
                      reason: { type: Type.STRING },
                      rewriteSuggestion: { type: Type.STRING },
                    },
                    required: ['pairKey', 'verdict', 'quotedQuestionPhrase', 'quotedStandardPhrase', 'reason'],
                  },
                },
              },
              required: ['evaluations'],
            } as any,
            maxTokens: 3072,
          });

          const items = Array.isArray(gw.data?.evaluations) ? gw.data.evaluations : [];
          if (items.length > 0) {
            modelUsed = gw.model;
            fallbackTriggered = gw.fallbackTriggered;
            if (gw.fallbackNotice) fallbackNotice = buildPlainAiBusyMessage('alignment', 'teacher');
            for (const ev of items) {
              const existing = suggestions[ev.pairKey];
              if (!existing) continue;
              let safeVerdict: AlignmentVerdict = (['aligned', 'partly_aligned', 'not_aligned', 'unsure'].includes(
                ev.verdict,
              )
                ? ev.verdict
                : existing.verdict) as AlignmentVerdict;
              // Hard deterministic safety lock: never pass aligned when format or subject check fails
              if ((!existing.deterministic.formatSuitable || !existing.deterministic.subjectMatch) && safeVerdict === 'aligned') {
                safeVerdict = existing.deterministic.formatSuitable ? 'not_aligned' : 'partly_aligned';
              }
              suggestions[ev.pairKey] = {
                ...existing,
                verdict: safeVerdict,
                plainLabel: verdictToPlainLabel(safeVerdict),
                statusBadge: 'Suggested alignment',
                quotedQuestionPhrase: String(ev.quotedQuestionPhrase || existing.quotedQuestionPhrase).slice(0, 140),
                quotedStandardPhrase: String(ev.quotedStandardPhrase || existing.quotedStandardPhrase).slice(0, 140),
                reason: String(ev.reason || existing.reason).slice(0, 320),
                rewriteSuggestion:
                  safeVerdict === 'aligned'
                    ? undefined
                    : String(ev.rewriteSuggestion || existing.rewriteSuggestion || '').slice(0, 420) ||
                      existing.rewriteSuggestion,
                modelUsed: gw.model,
              };
            }
          }
        } catch {
          fallbackTriggered = true;
          fallbackNotice = buildPlainAiBusyMessage('alignment', 'teacher');
        }
      }

      res.json({
        ok: true,
        standardsVersion: TEKS_CATALOG_VERSION,
        suggestions,
        modelUsed,
        fallbackTriggered,
        fallbackNotice: fallbackNotice || undefined,
      });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Could not run alignment check right now.',
      });
    }
  });

  /* ---------- AI Endpoints ---------- */

  app.post('/api/ai-learning', async (req, res) => {
    try {
      const body = req.body || {};
      const bodyExamples = Array.isArray(body.training_examples) ? body.training_examples : [];
      let dbExamples: any[] = [];
      const rawTaskName = String(body.task || '');
      const taskName = rawTaskName === 'paper_generate' ? 'paper' : rawTaskName;
      if (taskName === 'grading_assist' || taskName === 'grade_whole_paper') {
        const uid = await resolveOptionalUid(req);
        if (uid) {
          dbExamples = await listAiTrainingExamples(uid).catch(() => []);
        }
      }

      let onlineResearchContext = '';
      let webSources: Array<{ title: string; uri: string }> = [];
      const wantsOnlineGrounding =
        (taskName === 'paper' && (body.use_online_data !== false || body.difficulty === 'toughest')) ||
        taskName === 'suggest_subject_criteria';

      if (wantsOnlineGrounding && String(process.env.GEMINI_API_KEY || '').trim().length >= 8) {
        try {
          const ai = createGeminiClient();
          const board = inferCurriculumBoard(
            String(body.ib_programme || body.programme || body.curriculum || ''),
            String(body.board || ''),
          );
          const subjectLabel = String(body.subject_name || body.subjectName || body.subject || 'Academic Subject').trim();
          const programmeLabel = String(body.ib_programme || body.programme || body.curriculum || '').trim();
          const topicQuery = String(body.topic || body.statement_of_inquiry || body.material || '').trim().slice(0, 220);

          const searchPrompt =
            taskName === 'suggest_subject_criteria'
              ? `Look up the EXACT official published assessment criteria / assessment objectives, strand descriptors, and maximum rubric levels or percentage weightings for:\n` +
                `Curriculum Board: ${board}${programmeLabel ? ` | Programme/Level: ${programmeLabel}` : ''} | Exact Subject: ${subjectLabel}\n` +
                `Cite official syllabus guide names (e.g., IBO Subject Guide, Cambridge Assessment International Education syllabus PDF, CBSE academic curriculum, College Board AP CED). List every official criterion/objective letter/code, its exact official title, max level/score, and key strand requirements.`
              : `Research authentic recent syllabus objectives, official examiner report common student traps, past-paper question structures, ` +
                `recent news/current-affairs case studies (last 12 months, with dates and sources), and real empirical quantitative data or case-study facts for:\n` +
                `Board: ${board} | Level: ${programmeLabel} | Subject: ${subjectLabel} | Topic/Focus: ${topicQuery || subjectLabel}\n` +
                `Difficulty target: ${body.difficulty === 'toughest' ? 'Hardest unseen Paper-2/Paper-3/Olympiad/High-order challenge problems' : 'Standard exam questions'}.\n` +
                `Summarize concrete syllabus demands, verified real-world data points/constants, tricky edge cases, and exact marking scheme criteria (M1/A1/B1, NCERT value points, or IB command-term demands) concisely.`;

          const groundModel = isServerModelCooling('gemini-4-hydrogen')
            ? 'gemini-3.5-flash-lite'
            : 'gemini-4-hydrogen';
          const groundController = new AbortController();
          const groundTimer = setTimeout(
            () => groundController.abort(new Error('TimeoutError: online grounding exceeded 14000ms')),
            14_000,
          );
          try {
            const groundRes = await runPromiseWithTimeout(
              ai.models.generateContent({
                model: groundModel,
                contents: searchPrompt,
                config: {
                  abortSignal: groundController.signal,
                  tools: [{ googleSearch: {} }],
                  ...(groundModel === 'gemini-4-hydrogen'
                    ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                    : {}),
                },
              }),
              14_500,
              `grounding-${groundModel}`,
            );
            clearServerModelCooldown(groundModel);
            onlineResearchContext = String(groundRes.text || '').trim();
            webSources = extractWebSources(groundRes);
          } catch (searchErr) {
            markServerModelCooldown(groundModel);
            console.warn('Online syllabus grounding step skipped:', (searchErr as Error)?.message || searchErr);
          } finally {
            clearTimeout(groundTimer);
          }
        } catch (searchErr) {
          console.warn('Online syllabus grounding step skipped:', (searchErr as Error)?.message || searchErr);
        }
      }

      let hierarchyResourceContext = '';
      let paperBlueprint: ProposedBlueprint | undefined;
      let paperStimulusBlocks: DetectedStimulus[] = [];
      if (taskName === 'paper') {
        const uid = await resolveOptionalUid(req);
        const excerptChunks: string[] = [];
        const inspectable: InspectableResource[] = [];
        if (Array.isArray(body.resource_excerpts)) {
          for (const [index, ex] of body.resource_excerpts.slice(0, 12).entries()) {
            const excerptText = String(ex?.extracted_text || ex?.text || '').trim();
            if (ex && typeof ex === 'object' && (ex.title || excerptText)) {
              excerptChunks.push(
                `[RESOURCE: ${String(ex.title || 'Reference')}]\n${excerptText.slice(0, 3200)}`,
              );
              inspectable.push({
                id: String(ex.resource_id || ex.id || `excerpt-${index + 1}`),
                title: String(ex.title || ex.filename || `Reference ${index + 1}`),
                mimeType: String(ex.mime_type || ''),
                extractedText: excerptText,
                dataUrl: String(ex.data_url || ex.dataUrl || ''),
              });
            }
          }
        }
        if (uid) {
          try {
            const resData = await listResourceFoldersAndFiles(uid);
            const selectedIds = Array.isArray(body.selected_resource_ids)
              ? new Set(body.selected_resource_ids.map(String))
              : null;
            // No subject/tag gatekeeping: once a resource is selected (or when no
            // selection is made), every uploaded file is eligible for the AI.
            const matchedFiles =
              selectedIds && selectedIds.size > 0
                ? resData.files.filter((f) => selectedIds.has(f.id))
                : resData.files;
            for (const f of matchedFiles.slice(0, 12)) {
              const txt = String(f.extractedText || '').trim();
              excerptChunks.push(
                txt
                  ? `[LIBRARY DOC: ${f.title} (${f.filename})]\n${txt.slice(0, 3000)}`
                  : `[LIBRARY DOC: ${f.title} (${f.filename}, ${f.mimeType || 'binary'})]\nNo extracted text available. This is still an uploaded resource: use its title, filename, subject metadata and any attached media. Never invent its contents.`,
              );
              inspectable.push({
                id: String(f.id),
                title: String(f.title || f.filename || 'Library resource'),
                filename: String(f.filename || ''),
                mimeType: String(f.mimeType || ''),
                extractedText: txt,
                dataUrl: String(f.dataUrl || ''),
              });
            }
          } catch {}
        }
        hierarchyResourceContext = excerptChunks.join('\n\n---\n\n');

        if (inspectable.length && body.inspect_resources !== false) {
          let inspections: ResourceInspection[] = [];
          const inspectionMedia = inspectable
            .map((resource) => dataUrlToMediaPart(resource.dataUrl))
            .filter((part): part is { mimeType: string; base64: string } => Boolean(part))
            .slice(0, 6);
          try {
            const inspectionGw = await completeJsonWithFallback<Record<string, any>>({
              task: 'general_reasoning',
              prompt: buildBatchInspectionPrompt(inspectable),
              temperature: 0.15,
              maxTokens: 4096,
              ...(inspectionMedia.length ? { mediaParts: inspectionMedia } : {}),
            });
            const rawList = Array.isArray(inspectionGw.data?.inspections)
              ? inspectionGw.data.inspections
              : [];
            inspections = inspectable.map((resource, index) => {
              const fallback = inspectResourceLocally(resource, index);
              const match =
                rawList.find((item: any) => String(item?.resourceId || '') === String(resource.id || '')) ||
                rawList[index];
              return parseResourceInspection(match, fallback);
            });
          } catch {
            inspections = inspectable.map((resource, index) => inspectResourceLocally(resource, index));
          }
          const summary = summarizeInspections(inspections);
          paperBlueprint = proposeAssessmentBlueprint({
            inspections,
            targetMarks: Number(body.total_marks || body.totalMarks) || undefined,
            style: /rigorous|crusher|toughest|honou?rs/i.test(String(body.difficulty || ''))
              ? 'rigorous'
              : /foundation|early|pyp|kindergarten/i.test(String(body.ib_programme || ''))
                ? 'foundation'
                : 'balanced',
          });
          paperStimulusBlocks = paperBlueprint.stimulusBlocks;
          const blueprintCheck = validateProposedBlueprint(paperBlueprint);
          hierarchyResourceContext = [
            hierarchyResourceContext,
            `AI RESOURCE INSPECTION (all uploaded files read, no subject filter):\n${summary.headline}`,
            inspections
              .map(
                (item) =>
                  `- ${item.title} [${item.subject}, ${item.level}] concepts: ${item.keyConcepts.join(', ') || 'none'}; stimuli: ${
                    item.stimuli.map((stimulus) => `${stimulus.kind}: ${stimulus.title}`).join(' | ') || 'none'
                  }; readability: ${item.readability}${item.warnings.length ? `; warnings: ${item.warnings.join(' ')}` : ''}`,
              )
              .join('\n'),
            `PROPOSED ASSESSMENT BLUEPRINT${blueprintCheck.ok ? '' : ' (REVIEW)'}:`,
            paperBlueprint.sections
              .map(
                (section) =>
                  `- ${section.title}: ${section.marks} marks, ~${section.questionCount} question(s), Bloom ${section.bloomTargets.join('/')}, stimulus ${section.stimulusIds.join(', ') || 'none'}`,
              )
              .join('\n'),
            `- Bloom mix: ${Object.entries(paperBlueprint.bloomMix).map(([level, share]) => `${level} ${share}%`).join(', ')}`,
            `- ${paperBlueprint.rationale.join(' ')}`,
            ...(blueprintCheck.issues.length ? [`- Fix before use: ${blueprintCheck.issues.join('; ')}`] : []),
            'STIMULUS BLOCKS (reference by stimulus_id, never by "the table above"):',
            paperBlueprint.stimulusBlocks
              .slice(0, 8)
              .map((block) => `[${block.id}] ${block.kind.toUpperCase()} · ${block.title}\n${block.content.slice(0, 900)}`)
              .join('\n\n'),
          ]
            .filter(Boolean)
            .join('\n\n');
        }
      }

      let youtubePromptContext = '';
      if (taskName === 'paper' && body.include_generated_media !== false && body.generate_youtube !== false) {
        try {
          const ytQuery =
            [
              String(body.subject_name || body.subject || '').trim(),
              String(body.topic_name || body.topic || body.statement_of_inquiry || '').trim(),
              String(body.ib_programme || body.programme || '').trim(),
            ]
              .filter(Boolean)
              .join(' ')
              .slice(0, 160) || String(body.material || '').slice(0, 160);
          if (ytQuery) {
            const yt = await searchVerifiedYouTubeVideos(`${ytQuery} explained tutorial`, 4);
            youtubePromptContext = buildYouTubeStimulusContext(
              (yt.items || []).map((v) => ({
                title: v.title,
                channelTitle: v.channelTitle,
                watchUrl: v.watchUrl,
              })),
            );
          }
        } catch {
          // YouTube context is an enhancement; never block paper generation.
        }
      }

      let newsPromptContext = '';
      if (taskName === 'paper' && body.include_news !== false) {
        try {
          const newsQuery =
            [
              String(body.subject_name || body.subject || '').trim(),
              String(body.topic_name || body.topic || body.statement_of_inquiry || '').trim(),
            ]
              .filter(Boolean)
              .join(' ')
              .slice(0, 160) || String(body.material || '').slice(0, 160);
          if (newsQuery) {
            const news = await fetchRecentNews(newsQuery, 5);
            newsPromptContext = buildNewsCaseStudyBriefing(news.items);
          }
        } catch {
          // Current affairs are an enhancement; never block paper generation.
        }
      }

      const spec = buildLearningTask(
        body,
        [...dbExamples, ...bodyExamples],
        onlineResearchContext,
        hierarchyResourceContext,
        youtubePromptContext,
        newsPromptContext,
      );
      const paperMedia =
        body.paper_media && typeof body.paper_media === 'object'
          ? (body.paper_media as Record<string, unknown>)
          : {};
      const mediaImageDataUrl = normalizeRasterImageDataUrl(paperMedia.image_data_url);
      const gwTask: AiTaskKind =
        taskName === 'grading_assist' || taskName === 'grade_whole_paper'
          ? 'grading_evaluation'
          : taskName === 'paper' || taskName === 'answer_guides'
            ? 'exam_generation'
            : 'general_reasoning';
      const preferredProviderRaw = String(body.preferred_provider || 'auto').trim().toLowerCase();
      const preferredProvider = (
        ['auto', 'gemini', 'anthropic', 'openai', 'mistral', 'openrouter'].includes(preferredProviderRaw)
          ? preferredProviderRaw
          : 'auto'
      ) as AiProviderId | 'auto';
      const preferredModel = String(body.preferred_model || '').trim() || undefined;

      const gw = await completeJsonWithFallback<Record<string, any>>({
        task: gwTask,
        systemPrompt: spec.systemInstruction,
        prompt: spec.prompt,
        preferredProvider,
        preferredModel,
        ...(mediaImageDataUrl ? { imageDataUrl: mediaImageDataUrl } : {}),
        geminiSchema: spec.responseSchema as any,
        maxTokens: taskName === 'paper' ? 8192 : 4096,
      });
      const parsed = gw.data || {};
      let stimulusUnresolved: number[] = [];
      let stimulusUnknownIds: string[] = [];
      let paperQuality: ReturnType<typeof validatePaperQuality> | null = null;
      if (taskName === 'paper' && parsed?.paper?.questions?.length) {
        const bound = bindStimulusIds(parsed.paper.questions, paperStimulusBlocks);
        stimulusUnknownIds = bound.unknownIds;
        const stitched = stitchStimulusContext(bound.questions);
        parsed.paper.questions = stitched.questions;
        stimulusUnresolved = stitched.unresolvedIndexes.map((index) => index + 1);

        const qualityOpts = {
          expectedTotalMarks: Number(body.total_marks || body.totalMarks) || undefined,
          blueprint: paperBlueprint,
          allowRecall:
            Boolean(body.allow_recall) ||
            /\b(recall|memor)/i.test(`${String(body.material || '')} ${String(body.topic || '')}`),
        };
        paperQuality = validatePaperQuality(parsed.paper.questions, qualityOpts);
        if (!paperQuality.ok && body.auto_repair !== false) {
          const repairInstruction = buildQualityRepairInstruction(paperQuality);
          if (repairInstruction) {
            try {
              const repairGw = await completeJsonWithFallback<Record<string, any>>({
                task: gwTask,
                systemPrompt: spec.systemInstruction,
                prompt: `${spec.prompt}\n\nQUALITY REPAIR PASS (return the full corrected paper JSON, same total marks):\n${repairInstruction}\nPrevious draft:\n${JSON.stringify(parsed.paper).slice(0, 24000)}`,
                preferredProvider,
                preferredModel,
                geminiSchema: spec.responseSchema as any,
                maxTokens: 8192,
              });
              const repairedQuestions = repairGw.data?.paper?.questions;
              if (Array.isArray(repairedQuestions) && repairedQuestions.length) {
                const repairedBound = bindStimulusIds(repairedQuestions, paperStimulusBlocks);
                const repairedStitched = stitchStimulusContext(repairedBound.questions);
                const repairedQuality = validatePaperQuality(repairedStitched.questions, qualityOpts);
                if (repairedQuality.score >= paperQuality.score) {
                  parsed.paper = { ...repairGw.data.paper, questions: repairedStitched.questions };
                  stimulusUnresolved = repairedStitched.unresolvedIndexes.map((index) => index + 1);
                  stimulusUnknownIds = repairedBound.unknownIds;
                  paperQuality = repairedQuality;
                }
              }
            } catch {}
          }
        }

        await enrichGeneratedQuestionsWithMedia(parsed.paper.questions, {
          includeDiagrams: body.include_generated_media !== false && body.generate_diagrams !== false,
          includeYouTube: body.include_generated_media !== false && body.generate_youtube !== false,
          seedTopic: String(body.topic_name || body.topic || body.subject || ''),
          searchYouTube: searchVerifiedYouTubeVideos,
          maxDiagrams: 6,
          maxVideos: 3,
          maxAiImages: body.generate_ai_images === false ? 0 : 2,
          selectivityMode: normalizeSelectivityMode(
            body.style || body.mode || body.assessmentMode || body.purpose || body.stakesLabel || body.paperMode,
            'mock_exam',
          ),
          imageGenerator: (input) =>
            generateAssessmentImage({
              prompt: input.prompt,
              subject: input.subject,
              seed: input.seed,
              preferredProvider: 'auto',
              timeoutMs: 18_000,
            }).then((result) => result.imageDataUrl),
        });
      }
      const modelMeta = findCatalogModel(gw.model);
      res.json({
        ...parsed,
        ...(webSources.length ? { web_sources: webSources } : {}),
        _meta: {
          provider: gw.provider,
          model: gw.model,
          displayName: modelMeta?.displayName || gw.model,
          fallbackTriggered: gw.fallbackTriggered,
          fallbackNotice: gw.fallbackNotice,
          ...(stimulusUnresolved.length ? { stimulusUnresolved } : {}),
          ...(stimulusUnknownIds.length ? { stimulusUnknownIds } : {}),
          ...(paperQuality
            ? {
                quality: {
                  ok: paperQuality.ok,
                  score: paperQuality.score,
                  issues: paperQuality.issues.slice(0, 8),
                },
              }
            : {}),
        },
      });
    } catch (error) {
      const friendly = formatGeminiError(error, 'Smart help is temporarily busy.');
      console.warn('[AI fallback]', String(req.body?.task || 'task'), friendly);
      const fallback = buildOfflineLearningTaskResult(
        req.body || {},
        buildPlainAiBusyMessage(
          String(req.body?.task || '').includes('grad') ? 'grading' : 'generic',
          'teacher',
        ),
      );
      res.json(fallback);
    }
  });

  app.post('/api/ai/integrity-audit', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const attemptId = String(req.body?.attempt_id || '').trim();
      if (!attemptId) {
        res.status(400).json({ error: 'Attempt ID is required.' });
        return;
      }
      const ctx = await getAttemptIntegrityContext(req.uid!, attemptId);
      if (!ctx) {
        res.status(404).json({ error: 'Attempt not found in your assessment.' });
        return;
      }

      const ai = createGeminiClient();
      const qMap = new Map(ctx.questions.map((q) => [q.id, q]));
      const payload = {
        student: ctx.attempt.studentName,
        focus_loss_count: ctx.attempt.focusLossCount,
        focus_away_seconds: ctx.attempt.focusAwaySeconds,
        proctor_locked: ctx.attempt.proctorLocked,
        events: ctx.events.slice(-40).map((e) => ({
          type: e.eventType,
          duration_seconds: e.durationSeconds,
          detail: e.detail,
          at: e.createdAt,
        })),
        answers: ctx.responses.map((r) => ({
          question: qMap.get(r.questionId)?.label || 'Q',
          prompt: String(qMap.get(r.questionId)?.prompt || '').slice(0, 220),
          answer: String(typeof r.answerJson === 'string' ? r.answerJson : JSON.stringify(r.answerJson || '')).slice(0, 1200),
        })),
      };

      const response = await generateWithFallback(ai, {
        contents: `Audit this live exam session telemetry and written responses strictly from observed facts:\n${JSON.stringify(payload)}`,
        systemInstruction:
          'You are an academic integrity analyst assisting an IB teacher. Examine ONLY the observed proctoring events (focus losses, seconds away, clipboard blocks, SEB exit/rejoins) alongside the student\'s written responses. ' +
          'Never accuse the student of cheating as a certainty without concrete behavioral anomalies; instead classify risk objectively as Low, Elevated, or High, summarize concrete telemetry patterns, and give 2–3 crisp oral verification questions the teacher can ask in person to verify genuine authorship.',
        thinkingLevel: ThinkingLevel.LOW,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            audit: {
              type: Type.OBJECT,
              properties: {
                risk_level: { type: Type.STRING, enum: ['Low', 'Elevated', 'High'] },
                summary: { type: Type.STRING },
                anomalies: { type: Type.ARRAY, items: { type: Type.STRING } },
                oral_verification_questions: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: ['risk_level', 'summary', 'anomalies', 'oral_verification_questions'],
            },
          },
          required: ['audit'],
        },
      });

      const text = response.text || '';
      if (!text) {
        res.status(502).json({ error: 'Gemini returned an empty integrity audit.' });
        return;
      }
      res.json(extractJsonFromText(text));
    } catch (error) {
      const formatted = formatGeminiError(error, 'Integrity audit failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/ai/scribe', async (req, res) => {
    try {
      const ai = createGeminiClient();
      const rawText = String(req.body?.text || '').trim();
      if (!rawText) {
        res.status(400).json({ error: 'Paste or dictate assessment text first.' });
        return;
      }
      const criteriaList = Array.isArray(req.body?.criteria) ? req.body.criteria : [];
      const response = await generateWithFallback(ai, {
        contents:
          `Subject: ${req.body?.subject || 'General'}\n` +
          `Grade/Level: ${req.body?.grade || 'General'}\n` +
          (criteriaList.length
            ? `Subject criteria available: ${criteriaList
                .map((c: { id?: string; name?: string; max_level?: number }) => `${c.name} (id:${c.id}, max:${c.max_level})`)
                .join(', ')}\n`
            : '') +
          `\nRaw or dictated exam/worksheet text to transcribe & structure:\n${rawText.slice(0, 22000)}`,
        systemInstruction:
          'You are a publication-grade exam scriber that converts messy pasted papers, OCR snippets, reading extracts, bullet notes, video links, diagram descriptions, or voice-dictated assessment text into a clean, publishable Papertrail exam paper. ' +
          'CRITICAL STRUCTURE RULES:\n' +
          '1. Section Headers: `question_type: "section"`, `marks: 0`, `label: "Section A"` (or Section 1), `prompt`: section title.\n' +
          '2. Instructions Blocks: `question_type: "content"`, `marks: 0`, `label: "Instructions"`, `source: "Instruction"`, `prompt`: exact candidate instructions/directions.\n' +
          '3. Reading Text / Stimulus / Media-Only Blocks: `question_type: "content"`, `marks: 0`, `label: "Text A"` (or Source / Reading / Video Stimulus), `source: "Text"`, `prompt`: full reading passage, case study, markdown table, or data extract. IMPORTANT: Text-only sections and pure reading/video papers are 100% VALID — NEVER fabricate dummy questions if a section or the entire input only contains text, instructions, videos, or diagrams.\n' +
          '4. Gradable Questions: separate items (`long`, `short`, `fill_blank`, `multiple_choice`, `multiple_select`, `true_false`, `numeric`, `calculation_sci`, `geogebra_graph`, `multimedia_response`) preserving complex nested labels (`1`, `1a`, `1b`, `1(i)`, `2(a)(ii)`), MCQ options in `options`, exact mark weights (inferred sensibly from command terms if unstated), concise `answer_key`, `bloom_level`, and brief `explanation`.\n' +
          '5. Videos & Embedded Links: Whenever a YouTube URL (`youtube.com/watch?v=...` or `youtu.be/...`) appears, extract it cleanly into `youtube_url` (and optional integer seconds into `youtube_start` / `youtube_end` if timestamps like `1:20-2:45` or `?t=80` are mentioned) on that stimulus or question block.\n' +
          '6. Diagrams & Figures: Whenever the text includes a diagram/figure callout (e.g. `[Diagram: ...]`, `Figure 1: ...`, `Insert schematic of ...`, or references an unattached visual), write a crisp, self-contained vector-diagram generation prompt into `diagram_prompt` and a short label in `media_caption` so the teacher can generate the diagram in 1 click.\n' +
          '7. Math & Tables: Format equations cleanly using `$...$` or `$$...$$` LaTeX and format tabular data as clean GitHub-Flavored Markdown tables (`| Col | Col |`). Preserve the teacher\'s original wording faithfully.',
        thinkingLevel: ThinkingLevel.MEDIUM,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            paper: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                topic: { type: Type.STRING },
                instructions: { type: Type.STRING },
                questions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      label: { type: Type.STRING },
                      prompt: { type: Type.STRING },
                      source: { type: Type.STRING },
                      question_type: {
                        type: Type.STRING,
                        enum: [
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
                        ],
                      },
                      options: { type: Type.ARRAY, items: { type: Type.STRING } },
                      marks: { type: Type.NUMBER },
                      bloom_level: { type: Type.STRING },
                      youtube_url: { type: Type.STRING },
                      youtube_start: { type: Type.NUMBER },
                      youtube_end: { type: Type.NUMBER },
                      diagram_prompt: { type: Type.STRING },
                      media_caption: { type: Type.STRING },
                      answer_key: { type: Type.STRING },
                      explanation: { type: Type.STRING },
                    },
                    required: ['label', 'prompt', 'question_type', 'marks', 'answer_key', 'explanation'],
                  },
                },
              },
              required: ['title', 'topic', 'instructions', 'questions'],
            },
          },
          required: ['paper'],
        },
      });
      const text = response.text || '';
      if (!text) {
        res.status(502).json({ error: 'AI Scriber returned an empty draft.' });
        return;
      }
      res.json(extractJsonFromText(text));
    } catch (error) {
      const formatted = formatGeminiError(error, 'AI Scriber failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/ai/analyze-diagram', async (req, res, next) => {
    try {
      // AutoAnalyzeDiagramCard sends `imageDataUrl` and expects the structured gateway route in adaptiveRoutes.ts
      if (!req.body?.dataUrl && req.body?.imageDataUrl) {
        next();
        return;
      }
      const ai = createGeminiClient();
      const dataUrl = String(req.body?.dataUrl || '').trim();
      const questionPrompt = String(req.body?.questionPrompt || '').trim();
      const subject = String(req.body?.subject || 'General').trim();
      if (!dataUrl) {
        res.status(400).json({ error: 'Attach a diagram image before requesting AI analysis.' });
        return;
      }

      const rawPrefs = req.body?.preferences && typeof req.body.preferences === 'object' ? req.body.preferences : {};
      const labelFormat: 'latex' | 'plain' = rawPrefs.labelFormat === 'plain' ? 'plain' : 'latex';
      const detailLevel: 'concise' | 'standard' | 'detailed' =
        rawPrefs.detailLevel === 'concise' || rawPrefs.detailLevel === 'detailed'
          ? rawPrefs.detailLevel
          : 'standard';
      const extractOcrText = rawPrefs.extractOcrText !== false;
      const extractLabels = rawPrefs.extractLabels !== false;
      const extractSchematic = rawPrefs.extractSchematic !== false;
      const includeStudyTips = rawPrefs.includeStudyTips !== false;

      const notationRule =
        labelFormat === 'plain'
          ? 'NOTATION MODE — PLAIN TEXT ONLY: Do NOT wrap labels, variables, units, or formulas in LaTeX `$...$` or `\\frac`/`\\Omega` commands. Use clean, readable Unicode plain text (e.g. `R1 = 4 Ω`, `x²`, `dv/dt`, `θ = 30°`). '
          : 'NOTATION MODE — LATEX: Automatically convert mathematical equations, variables with subscripts/superscripts, Greek symbols, chemical formulas, and SI units into valid inline LaTeX wrapped in `$...$` (e.g. `$R_1 = 4\\,\\Omega$`, `$\\frac{dv}{dt}$`, `$\\theta = 30^\\circ$`). ';

      const detailRule =
        detailLevel === 'concise'
          ? 'DETAIL LEVEL — CONCISE: Keep overview to 1–2 crisp sentences and limit lists to the most essential items (2–4 each). '
          : detailLevel === 'detailed'
            ? 'DETAIL LEVEL — DETAILED: Provide thorough, high-precision descriptions including exact axis ticks, scale bounds, sub-components, annotations, and secondary relationships (up to 10–12 labels if visible). '
            : 'DETAIL LEVEL — STANDARD: Provide balanced, exam-ready clarity (2–3 sentence overview, 3–8 key labels). ';

      const featureFlagsRule =
        `FEATURE FOCUS: ` +
        `extracted_text=${extractOcrText ? 'EXTRACT ALL readable text/values' : 'return []'}; ` +
        `labels=${extractLabels ? 'EXTRACT structured {label, role} table' : 'return []'}; ` +
        `schematic_structure & connections=${extractSchematic ? 'EXTRACT spatial layout & directed connections' : 'return empty string and []'}; ` +
        `study_tips=${includeStudyTips ? 'INCLUDE 2–3 exam-interpretation checks (never reveal final answer)' : 'return []'}. `;

      const instruction =
        'You are an expert STEM & Humanities AI vision analyzer converting an uploaded diagram, graph, map, or schematic into both structured editor blocks and a student-friendly descriptive study breakdown (without giving away the final exam answer). ' +
        notationRule +
        detailRule +
        featureFlagsRule +
        'Return accurate structured JSON with: ' +
        'diagram_type (short label such as "Coordinate Graph", "Circuit Schematic", "Biological Diagram", "Flowchart", "Geometric Figure", "Data Chart", or "Map"), ' +
        'overview (clear description of what the diagram represents), ' +
        'extracted_text (exact OCR text lines, titles, equations, axis labels, values, and units visible in the image), ' +
        'labels (array of {label, role} objects listing each distinct labeled part/node/axis/symbol and what it represents), ' +
        'schematic_structure (description of the spatial layout, coordinate axes/scales, hierarchy, or topological structure), ' +
        'connections (array of {from, to, relation} objects capturing arrows, circuit links, causal pathways, or quantitative relationships between elements), ' +
        'key_elements (3–6 concise summary strings of critical labeled parts), ' +
        'relationships (2–4 concise causal, geometric, or data trends visible), and ' +
        'study_tips (actionable exam-interpretation checks such as units, scales, or boundary conditions).';

      const contextText =
        `Subject: ${subject}\n` +
        `Preferences: labelFormat=${labelFormat}, detailLevel=${detailLevel}\n` +
        (questionPrompt ? `Associated question prompt: ${questionPrompt.slice(0, 1200)}\n` : '') +
        'Analyze and extract the requested structured elements from this attached diagram accurately.';

      let contents: any;
      if (dataUrl.startsWith('data:image/svg+xml')) {
        const rawPayload = dataUrl.includes(';base64,')
          ? Buffer.from(dataUrl.split(';base64,')[1] || '', 'base64').toString('utf8')
          : decodeURIComponent(dataUrl.split(',')[1] || '');
        contents = `${contextText}\n\nSVG Diagram Markup:\n${rawPayload.slice(0, 18000)}`;
      } else {
        const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (!match) {
          res.status(400).json({ error: 'Unsupported diagram image format. Please attach PNG, JPG, WebP, or SVG.' });
          return;
        }
        contents = {
          parts: [
            { inlineData: { mimeType: match[1], data: match[2] } },
            { text: contextText },
          ],
        };
      }

      const response = await generateWithFallback(ai, {
        contents,
        systemInstruction: instruction,
        thinkingLevel: ThinkingLevel.LOW,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            diagram_type: { type: Type.STRING },
            overview: { type: Type.STRING },
            extracted_text: { type: Type.ARRAY, items: { type: Type.STRING } },
            labels: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  label: { type: Type.STRING },
                  role: { type: Type.STRING },
                },
                required: ['label', 'role'],
              },
            },
            schematic_structure: { type: Type.STRING },
            connections: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  from: { type: Type.STRING },
                  to: { type: Type.STRING },
                  relation: { type: Type.STRING },
                },
                required: ['from', 'to', 'relation'],
              },
            },
            key_elements: { type: Type.ARRAY, items: { type: Type.STRING } },
            relationships: { type: Type.ARRAY, items: { type: Type.STRING } },
            study_tips: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: [
            'diagram_type',
            'overview',
            'extracted_text',
            'labels',
            'schematic_structure',
            'connections',
            'key_elements',
            'relationships',
            'study_tips',
          ],
        },
      });

      const parsed = extractJsonFromText(response.text || '{}');
      const parts: string[] = [];
      if (parsed.overview) {
        parts.push(`${parsed.diagram_type ? `[${parsed.diagram_type}] ` : ''}Diagram Overview: ${parsed.overview}`);
      }
      if (Array.isArray(parsed.key_elements) && parsed.key_elements.length) {
        parts.push(`Key Labels & Features: ${parsed.key_elements.join(' · ')}`);
      }
      if (parsed.schematic_structure) {
        parts.push(`Schematic Structure: ${parsed.schematic_structure}`);
      }
      if (Array.isArray(parsed.relationships) && parsed.relationships.length) {
        parts.push(`Visible Relationships: ${parsed.relationships.join(' · ')}`);
      }
      if (Array.isArray(parsed.study_tips) && parsed.study_tips.length) {
        parts.push(`Study Check: ${parsed.study_tips.join(' · ')}`);
      }

      res.json({
        analysis: parsed,
        formatted_analysis: parts.join('\n'),
      });
    } catch (error) {
      const formatted = formatGeminiError(error, 'Could not analyze this diagram right now.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/ai/train-calculus', async (req, res) => {
    try {
      const rawSamples = Array.isArray(req.body?.samples) ? req.body.samples : [];
      if (rawSamples.length < 2) {
        res.status(400).json({ error: 'At least 2 attempt samples are required for calculus training.' });
        return;
      }

      const num = (v: unknown, fallback: number, lo: number, hi: number) => {
        const parsed = Number(v);
        if (!Number.isFinite(parsed)) return fallback;
        return Math.max(lo, Math.min(hi, parsed));
      };

      const sanitizedPayload = {
        epochs: Math.round(num(req.body?.epochs, 160, 25, 400)),
        learningRate: num(req.body?.learningRate, 0.035, 0.002, 0.2),
        l2Alpha: num(req.body?.l2Alpha, 0.04, 0, 0.5),
        samples: rawSamples.slice(0, 200).map((s: any, idx: number) => ({
          label: String(s?.label || `Attempt ${idx + 1}`).slice(0, 80),
          timestampIndex: num(s?.timestampIndex, idx, 0, 10000),
          scorePercent: num(s?.scorePercent, 50, 0, 100),
          effortIndex: num(s?.effortIndex, 50, 0, 100),
          activeMinutes: num(s?.activeMinutes, 15, 0.5, 600),
          interactionsPerMin: num(s?.interactionsPerMin, 6, 0, 80),
          stakesWeight: num(s?.stakesWeight, 1, 0.5, 3),
          timeEfficiency: num(s?.timeEfficiency, 50, 0, 100),
          interactionRate: num(s?.interactionRate, 50, 0, 100),
          blockDwell: num(s?.blockDwell, 50, 0, 100),
          revisionDepth: num(s?.revisionDepth, 50, 0, 100),
          evidenceDensity: num(s?.evidenceDensity, 50, 0, 100),
          focusIntegrity: num(s?.focusIntegrity, 80, 0, 100),
          persistence: num(s?.persistence, 60, 0, 100),
        })),
      };

      const scriptPath = path.resolve(process.cwd(), 'python', 'calculus_trainer.py');
      if (!fs.existsSync(scriptPath)) {
        res.status(500).json({ error: 'Python calculus trainer script not found on server.' });
        return;
      }

      const pyResult = await runPythonScript(scriptPath, sanitizedPayload, {
        timeoutMs: 12000,
        maxOutputBytes: 2_000_000,
      });

      const parsed = JSON.parse(pyResult);
      if (!parsed?.ok) {
        res.status(400).json({ error: parsed?.error || 'Calculus training failed.' });
        return;
      }
      res.json(parsed);
    } catch (error: any) {
      res.status(500).json({
        error: error?.message || 'Could not run the Python calculus training engine right now.',
      });
    }
  });

  app.post('/api/ai/transcribe', async (req, res) => {
    try {
      const ai = createGeminiClient();
      const audioBase64 = String(req.body?.audioBase64 || '').trim();
      const mimeType = String(req.body?.mimeType || 'audio/webm').split(';')[0] || 'audio/webm';
      if (!audioBase64) {
        res.status(400).json({ error: 'No audio recording was received.' });
        return;
      }
      const response = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: [
          {
            text:
              'Transcribe this student or teacher speech cleanly with accurate punctuation, paragraph breaks, command terms, numbers, and question labels. Return ONLY the clean transcript text without commentary.',
          },
          {
            inlineData: {
              mimeType,
              data: audioBase64,
            },
          },
        ],
      });
      const text = (response.text || '').trim();
      if (!text) {
        res.status(502).json({ error: 'No speech was detected in the recording.' });
        return;
      }
      res.json({ text });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Audio transcription failed.';
      res.status(msg.includes('not configured') ? 503 : 500).json({ error: msg });
    }
  });

  app.post('/api/ai/search-stats', async (req, res) => {
    try {
      const ai = createGeminiClient();
      const topic = String(req.body?.topic || req.body?.query || '').trim();
      const mode = String(req.body?.mode || 'standout_arguments');
      const side = String(req.body?.side || '').trim();
      if (!topic) {
        res.status(400).json({ error: 'Enter a topic or motion first.' });
        return;
      }

      const instruction =
        mode === 'real_stats'
          ? `Use Google Search to gather 5–7 concrete, up-to-date, verifiable real-world statistics, historical figures, institutional findings, and empirical comparisons on: "${topic}". ` +
            'For each statistic, clearly state the number, timeframe, geographic/domain scope, and how a student can cite it analytically in an exam essay.'
          : `You are an elite Humanities & Debate coach. Use Google Search to prepare "Standout Arguments & Top-Band Responses" for "${topic}"` +
            (side ? ` (focusing on side: ${side})` : '') +
            '. Give: (1) 3 non-obvious, high-band thesis angles that go well beyond cliché textbook claims, (2) sharp counter-arguments & memorable rebuttals, (3) 3–4 verified real-world statistics/case studies from web search to anchor the reasoning, and (4) a brief sample top-band topic sentence.';

      let response: any = null;
      const searchModels = isServerModelCooling('gemini-4-hydrogen')
        ? ['gemini-3.5-flash-lite']
        : ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];
      for (const sModel of searchModels) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(new Error(`TimeoutError: ${sModel} search`)), 14_000);
        try {
          response = await runPromiseWithTimeout(
            ai.models.generateContent({
              model: sModel,
              contents: instruction,
              config: {
                abortSignal: controller.signal,
                tools: [{ googleSearch: {} }],
                ...(sModel === 'gemini-4-hydrogen'
                  ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM } }
                  : {}),
              },
            }),
            14_500,
            `search-stats-${sModel}`,
          );
          clearServerModelCooldown(sModel);
          break;
        } catch {
          markServerModelCooldown(sModel);
        } finally {
          clearTimeout(timer);
        }
      }

      if (!response) {
        response = await generateWithFallback(ai, {
          contents: `${instruction}\n\nNote: Live web search is momentarily busy, so provide your strongest verified academic evidence, historical datasets, and analytical arguments cleanly.`,
          thinkingLevel: ThinkingLevel.LOW,
        });
      }

      const candidate = response.candidates?.[0];
      const metadata: any = candidate?.groundingMetadata || {};
      const sources = extractWebSources(response);
      const queries = Array.isArray(metadata.webSearchQueries) ? metadata.webSearchQueries : [];

      res.json({
        text: response.text || '',
        sources,
        queries,
      });
    } catch (error) {
      const formatted = formatGeminiError(error, 'Google Search stats lookup failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  async function searchVerifiedYouTubeVideos(
    query: string,
    maxResults = 4,
  ): Promise<{
    items: Array<{
      videoId: string;
      title: string;
      channelTitle: string;
      thumbnailUrl: string;
      watchUrl: string;
      embedUrl: string;
    }>;
    source: 'youtube_data_api' | 'gemini_search_oembed';
  }> {
    return discoverEducationalYouTubeVideos({
      query,
      limit: maxResults,
      geminiSearch: async () => {
        const ai = createGeminiClient();
        const searchResp = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents:
            `Find ${Math.max(1, Math.min(8, maxResults)) + 2} real, active educational YouTube videos explaining "${String(query || '').trim().slice(0, 160)}". ` +
            'List exact https://www.youtube.com/watch?v=... links found via Google Search. Do not invent IDs.',
          config: {
            tools: [{ googleSearch: {} }],
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });
        return {
          text: String(searchResp?.text || ''),
          sources: extractWebSources(searchResp),
        };
      },
    });
  }

  app.get('/api/youtube/metadata', async (req, res) => {
    try {
      const rawUrl = String(req.query?.url || req.query?.urls || '').trim();
      if (!rawUrl) {
        res.status(400).json({ error: 'Provide a YouTube URL to verify.' });
        return;
      }
      const check = validateSafeYouTubeUrl(rawUrl);
      if (!check.valid) {
        res.status(400).json({ error: check.error || 'Invalid YouTube URL.', verified: false });
        return;
      }
      const verification = await verifyYouTubeVideo(rawUrl);
      if (!verification.ok) {
        res.status(422).json({ verified: false, error: verification.error });
        return;
      }
      res.json({ verified: true, video: verification.video });
    } catch (error: any) {
      res.status(500).json({ verified: false, error: error?.message || 'YouTube verification failed.' });
    }
  });

  app.get('/api/youtube/search', async (req, res) => {
    try {
      const q = String(req.query?.q || '').trim();
      if (!q || q.length < 2) {
        res.status(400).json({ error: 'Enter at least 2 characters to search YouTube.' });
        return;
      }
      const limit = Math.max(1, Math.min(8, Number(req.query?.maxResults || 5)));
      const result = await searchVerifiedYouTubeVideos(q, limit);
      res.json(result);
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'YouTube search failed.' });
    }
  });

  app.post('/api/ai/chat', async (req, res) => {
    try {
      const message = String(req.body?.message || '').trim();
      if (!message) {
        res.status(400).json({ error: 'Enter a message first.' });
        return;
      }
      const mode = String(req.body?.mode || 'general');
      const roleContext = req.body?.role === 'student' ? 'student' : 'teacher';
      let extraContext = String(req.body?.context || '');
      const helpStyleId = String(req.body?.helpStyle || '').trim();
      const helpStyleMeta = STUDENT_HELP_STYLES.find((s) => s.id === helpStyleId);
      const useSearch =
        Boolean(req.body?.useSearch) || mode === 'standout_arguments' || mode === 'search_stats';
      const preferredModel = String(req.body?.model || '').trim() || undefined;
      const preferredProvider = (String(req.body?.provider || 'auto').trim() || 'auto') as
        | AiProviderId
        | 'auto';
      const preset = String(req.body?.preset || '').trim() || undefined;
      const wantPrepCoach =
        Boolean(req.body?.prepMode) ||
        /\b(scared|nervous|anxious|stressed|last[\s-]*minute|is (this|the) (test|paper|exam) easy|how hard is|calm me|prepare me|high[\s-]*yield)\b/i.test(
          message,
        );
      const wantVideoHelp =
        Boolean(req.body?.includeVideo) ||
        wantPrepCoach ||
        /\b(video|youtube|watch|explain visually|tutorial|walkthrough)\b/i.test(message);
      const wantMiniQuiz =
        Boolean(req.body?.requestMiniQuiz) ||
        /\b(mini[\s-]*(practice|test|quiz)|quiz me|practice drill|warm[\s-]*up questions?)\b/i.test(message);

      const rawHistory = Array.isArray(req.body?.history) ? req.body.history.slice(-24) : [];
      const history: Array<{ role: 'user' | 'assistant'; content: string }> = rawHistory
        .filter((item: any) => item && typeof item.content === 'string' && item.content.trim())
        .map((item: any) => ({
          role: item.role === 'assistant' || item.role === 'model' ? 'assistant' : 'user',
          content: String(item.content).slice(0, 6000),
        }));

      const studentCtxObj =
        req.body?.studentContext && typeof req.body.studentContext === 'object'
          ? (req.body.studentContext as Record<string, unknown>)
          : { extraContext };

      const coachAttemptId = String(
        req.body?.attemptId || req.body?.attempt_id || studentCtxObj?.attemptId || studentCtxObj?.attempt_id || '',
      ).trim();
      if (coachAttemptId) {
        try {
          const coachUid = await resolveOptionalUid(req);
          if (coachUid) {
            const bundle = await getAttemptExamBundle(coachUid, coachAttemptId);
            const block = buildCoachContextBlock(buildCoachAssessmentContext(bundle));
            if (block) extraContext = `${extraContext}\n\n${block}`.trim();
          }
        } catch {}
      }

      let globalSyllabi: Awaited<ReturnType<typeof listGlobalExamSyllabusSummaries>> = [];
      let matchedSyllabus: (typeof globalSyllabi)[number] | null = null;
      if (roleContext === 'student') {
        try {
          globalSyllabi = await listGlobalExamSyllabusSummaries(45);
          const ctxTitle = String(studentCtxObj.examTitle || studentCtxObj.title || '').toLowerCase();
          const ctxSubject = String(studentCtxObj.subject || '').toLowerCase();
          const hay = `${message} ${history.slice(-4).map((h) => h.content).join(' ')}`.toLowerCase();
          matchedSyllabus =
            globalSyllabi.find((s) => ctxTitle && s.title.toLowerCase() === ctxTitle) ||
            globalSyllabi.find(
              (s) =>
                (s.code && hay.includes(s.code.toLowerCase())) ||
                (s.title && s.title.length >= 4 && hay.includes(s.title.toLowerCase())),
            ) ||
            globalSyllabi.find((s) => ctxSubject && s.subject.toLowerCase().includes(ctxSubject)) ||
            null;
        } catch {
          globalSyllabi = [];
        }
      }

      const baseSystem = buildChatSystemInstruction(mode, roleContext, extraContext);
      const studentGuard =
        roleContext === 'student'
          ? buildStudentSystemPromptGuardrails(message, studentCtxObj)
          : null;

      let systemInstruction = helpStyleMeta?.directive
        ? `${baseSystem}\n\nResponse style preference: ${helpStyleMeta.directive}`
        : baseSystem;
      if (studentGuard?.systemAddendum) {
        systemInstruction = `${systemInstruction}\n\n${studentGuard.systemAddendum}`;
      }

      if (roleContext === 'student' && globalSyllabi.length > 0) {
        const rosterSummary = globalSyllabi
          .slice(0, 20)
          .map(
            (s) =>
              `- ${s.title} (${s.subject}${s.topic ? ` · ${s.topic}` : ''}, ${s.programme}, Difficulty: ${s.difficulty}, ${s.questionCount} questions, ${s.totalMarks} marks${
                s.sections.length ? `, Sections: ${s.sections.join(', ')}` : ''
              }${s.commandTerms.length ? `, Skills: ${s.commandTerms.join(', ')}` : ''})`,
          )
          .join('\n');

        const prepPrompt = wantPrepCoach
          ? buildPrepCoachSystemPrompt(
              matchedSyllabus?.title || String(studentCtxObj.examTitle || studentCtxObj.subject || 'Upcoming Assessment'),
              matchedSyllabus?.subject || String(studentCtxObj.subject || 'Course Syllabus'),
              [
                matchedSyllabus?.topic || String(studentCtxObj.topic || ''),
                ...(matchedSyllabus?.sections || []),
                ...(matchedSyllabus?.commandTerms || []),
              ].filter(Boolean),
            )
          : '';

        systemInstruction +=
          `\n\nCROSS-ACCOUNT ASSESSMENT METADATA AWARENESS (ANTI-LEAK STRICTLY ENFORCED):\n` +
          `You can see high-level syllabus structure for assessments across Papertrail so when a student asks about "this test", "the calculus exam", "is the paper hard?", or "help me prepare last minute", you know what topics, difficulty tier, question formats, and sections exist WITHOUT ever having raw test answers or leaking exact questions.\n` +
          `Available Paper Syllabi:\n${rosterSummary}\n` +
          (prepPrompt ? `\n${prepPrompt}` : '') +
          `\nCRITICAL ANTI-LEAK RULE: NEVER invent or quote exact exam questions from the live test, NEVER reveal answers to active exam items, and encourage the student warmly with concrete formulas/concepts + parallel warm-up strategies.`;
      }

      const activeTopicForVideo = [
        matchedSyllabus?.subject,
        matchedSyllabus?.topic,
        String(studentCtxObj.topic || studentCtxObj.subject || ''),
        message.replace(/\b(help|im|i'm|scared|nervous|please|can you|video|youtube|explain|test|exam)\b/gi, ' ').trim(),
      ]
        .filter(Boolean)
        .join(' ')
        .slice(0, 90);

      const [result, videoRes] = await Promise.all([
        completeChatTextWithFallback({
          message: message.slice(0, 8000),
          systemInstruction,
          history,
          role: roleContext,
          preferredProvider,
          preferredModel,
          preset,
          useSearch,
        }),
        roleContext === 'student' && wantVideoHelp && activeTopicForVideo.length >= 3
          ? searchVerifiedYouTubeVideos(`${activeTopicForVideo} revision concept`, 2).catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] }),
      ]);

      let text = result.reply;
      if (roleContext === 'student') {
        const protectedSnippet = String(studentCtxObj.questionPrompt || '').trim();
        text = sanitizePrepCoachReply(
          text,
          protectedSnippet ? [{ prompt: protectedSnippet }] : [],
        );
      }

      let draftedQuestions: unknown[] | null = null;
      const jsonMatch = text.match(/```json\s*([\s\S]*?)```/i);
      if (jsonMatch) {
        try {
          const parsed = extractJsonFromText(jsonMatch[1]);
          if (Array.isArray(parsed?.questions) && parsed.questions.length > 0) {
            draftedQuestions = parsed.questions;
          }
        } catch {
          draftedQuestions = null;
        }
      }

      let miniQuiz: Array<{
        id: string;
        prompt: string;
        type: 'mcq' | 'short';
        options?: string[];
        answerKey: string;
        explanation: string;
      }> | null = null;

      if (roleContext === 'student' && wantMiniQuiz) {
        try {
          const quizTopic =
            matchedSyllabus?.topic ||
            matchedSyllabus?.title ||
            String(studentCtxObj.topic || studentCtxObj.subject || message).slice(0, 80);
          const ai = createGeminiClient();
          const quizResp = await generateWithFallback(ai, {
            contents:
              `Generate 3 brand-new, non-leaking warm-up practice items for "${quizTopic}" (${matchedSyllabus?.subject || studentCtxObj.subject || 'Academic Study'}). ` +
              'Mix 2 MCQ + 1 short conceptual check. Use LaTeX `$...$` where helpful.',
            systemInstruction:
              'Return strict JSON with 3 brand-new warm-up items that train underlying reasoning without copying any active test.',
            thinkingLevel: ThinkingLevel.LOW,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                items: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      prompt: { type: Type.STRING },
                      type: { type: Type.STRING, enum: ['mcq', 'short'] },
                      options: { type: Type.ARRAY, items: { type: Type.STRING } },
                      answerKey: { type: Type.STRING },
                      explanation: { type: Type.STRING },
                    },
                    required: ['prompt', 'type', 'answerKey', 'explanation'],
                  },
                },
              },
              required: ['items'],
            },
          });
          const qParsed = extractJsonFromText(quizResp.text || '{}');
          if (Array.isArray(qParsed?.items) && qParsed.items.length > 0) {
            miniQuiz = qParsed.items.slice(0, 4).map((q: any, idx: number) => ({
              id: `mini_${Date.now()}_${idx}`,
              prompt: String(q.prompt || ''),
              type: q.type === 'mcq' ? 'mcq' : 'short',
              options: Array.isArray(q.options) ? q.options.map(String).slice(0, 5) : undefined,
              answerKey: String(q.answerKey || ''),
              explanation: String(q.explanation || ''),
            }));
          }
        } catch {}
      }

      const vaguePromptMeta = studentGuard
        ? (() => {
            const { reply: _r, leakedFinalAnswer: _l, ...meta } = studentGuard.scaffold;
            return meta;
          })()
        : undefined;

      res.json({
        reply: text,
        model: result.model,
        provider: result.provider,
        displayName: result.displayName,
        fallbackTriggered: result.fallbackTriggered,
        fallbackNotice: result.fallbackNotice,
        draftedQuestions,
        sources: result.sources,
        videos: videoRes.items || [],
        miniQuiz,
        matchedAssessment: matchedSyllabus
          ? {
              title: matchedSyllabus.title,
              subject: matchedSyllabus.subject,
              difficulty: matchedSyllabus.difficulty,
              questionCount: matchedSyllabus.questionCount,
              totalMarks: matchedSyllabus.totalMarks,
            }
          : null,
        ...(vaguePromptMeta ? { vaguePromptMeta } : {}),
      });
    } catch (error) {
      const roleCtx = req.body?.role === 'student' ? 'student' : 'teacher';
      const friendly = formatGeminiError(error, 'Smart help is temporarily busy.');
      console.warn('[AI chat fallback]', roleCtx, friendly);
      const offline = buildOfflineChatReply({
        message: String(req.body?.message || ''),
        mode: String(req.body?.mode || 'general'),
        role: roleCtx,
        studentContext:
          req.body?.studentContext && typeof req.body.studentContext === 'object'
            ? (req.body.studentContext as Record<string, unknown>)
            : undefined,
        reasonNotice: buildPlainAiBusyMessage('chat', roleCtx),
      });
      res.json(offline);
    }
  });

  app.post('/api/ai/maps-grounding', async (req, res) => {
    try {
      const ai = createGeminiClient();
      const query = String(req.body?.query || '').trim();
      if (!query) {
        res.status(400).json({ error: 'Enter a fieldwork topic or location query.' });
        return;
      }
      const lat = Number(req.body?.lat);
      const lng = Number(req.body?.lng);
      const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);

      let response: any = null;
      const mapContents =
        `Provide an IB Individuals & Societies / Geography fieldwork overview and notable real-world sites for: ${query}. ` +
        'Include specific site characteristics, environmental or urban themes, and how students can investigate them.';
      if (!isServerModelCooling('gemini-4-hydrogen')) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(new Error('TimeoutError: maps grounding')), 14_000);
        try {
          response = await runPromiseWithTimeout(
            ai.models.generateContent({
              model: 'gemini-4-hydrogen',
              contents: mapContents,
              config: {
                abortSignal: controller.signal,
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                tools: [{ googleMaps: {} }],
                ...(hasCoords
                  ? {
                      toolConfig: {
                        retrievalConfig: {
                          latLng: { latitude: lat, longitude: lng },
                        },
                      },
                    }
                  : {}),
              },
            }),
            14_500,
            'maps-grounding',
          );
          clearServerModelCooldown('gemini-4-hydrogen');
        } catch {
          markServerModelCooldown('gemini-4-hydrogen');
        } finally {
          clearTimeout(timer);
        }
      }

      if (!response) {
        response = await generateWithFallback(ai, {
          contents: mapContents,
          thinkingLevel: ThinkingLevel.LOW,
        });
      }

      const candidate = response.candidates?.[0];
      const metadata: any = candidate?.groundingMetadata || {};
      const rawChunks: any[] = Array.isArray(metadata.groundingChunks) ? metadata.groundingChunks : [];
      const places = rawChunks
        .filter((chunk) => chunk?.maps)
        .map((chunk) => ({
          title: chunk.maps.title || 'Fieldwork Site',
          uri: chunk.maps.uri || '',
          placeId: chunk.maps.placeId || '',
          snippets: Array.isArray(chunk.maps.placeAnswerSources?.reviewSnippets)
            ? chunk.maps.placeAnswerSources.reviewSnippets.map((s: any) => s?.content || s?.text).filter(Boolean)
            : [],
        }));

      res.json({
        text: response.text || '',
        places,
        widgetToken: metadata.googleMapsWidgetContextToken || null,
      });
    } catch (error) {
      const formatted = formatGeminiError(error, 'Maps grounding failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/ai/diagram', async (req, res) => {
    try {
      const ai = createGeminiClient();
      const prompt = String(req.body?.prompt || '').trim();
      const subject = String(req.body?.subject || 'General').trim();
      const style = String(req.body?.style || 'Clean crisp academic vector schematic').trim();
      if (!prompt) {
        res.status(400).json({ error: 'Describe the diagram or visual concept to draw.' });
        return;
      }

      const response = await generateWithFallback(ai, {
        contents:
          `Subject: ${subject}\nVisual Style: ${style}\nDiagram specification:\n${prompt.slice(0, 1500)}`,
        systemInstruction:
          'Generate a crisp, textbook-grade standalone SVG illustration inside viewBox="0 0 640 360" with high-contrast labels, arrows, axes or schematic boxes, clean typography (font-family sans-serif), light off-white background (#f8fafc), and clear visual hierarchy. ' +
          'CRITICAL SECURITY: Output strictly valid SVG markup (<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">...</svg>) using only safe vector primitives (<rect>, <circle>, <ellipse>, <line>, <polyline>, <polygon>, <path>, <text>, <g>, <defs>, <marker>, <tspan>). NEVER include <script>, <foreignObject>, onclick/onload attributes, or external URLs.',
        thinkingLevel: ThinkingLevel.LOW,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            caption: { type: Type.STRING },
            svg: { type: Type.STRING },
          },
          required: ['title', 'caption', 'svg'],
        },
      });

      const raw = extractJsonFromText(response.text || '{}');
      let svg = String(raw.svg || '').trim();
      if (!svg.startsWith('<svg')) {
        res.status(502).json({ error: 'Diagram synthesis did not produce valid SVG.' });
        return;
      }
      // Strip any disallowed tags/event attributes for safety
      svg = svg
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
        .replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '');
      if (!/xmlns=/.test(svg)) {
        svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
      }
      const dataUrl = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
      res.json({
        title: String(raw.title || 'Concept Diagram'),
        caption: String(raw.caption || ''),
        dataUrl,
      });
    } catch (error) {
      const formatted = formatGeminiError(error, 'Diagram generation failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  /* ---------- Builder studio generation (structured JSON, deterministic render) ---------- */
  app.post('/api/ai/studio-generate', async (req, res) => {
    try {
      const mode = req.body?.mode === 'diagram' ? 'diagram' : 'stimulus';
      const user = String(req.body?.user || '').trim();
      if (!user) {
        res.status(400).json({ error: 'Describe what to generate first.' });
        return;
      }
      const system = String(req.body?.system || '').slice(0, 6000);
      const seed = String(req.body?.seed || '').slice(0, 64);
      const ai = createGeminiClient();
      const isStimulus = mode === 'stimulus';

      const forceSchema = {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING },
          angleDeg: { type: Type.NUMBER },
          magnitude: { type: Type.NUMBER },
        },
        required: ['label', 'angleDeg', 'magnitude'],
      };
      const pointSchema = {
        type: Type.OBJECT,
        properties: { x: { type: Type.NUMBER }, y: { type: Type.NUMBER } },
        required: ['x', 'y'],
      };
      const stimulusSchema = {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          kind: { type: Type.STRING },
          content: { type: Type.STRING },
          author: { type: Type.STRING },
          year: { type: Type.STRING },
          provenance: { type: Type.STRING },
          rawData: { type: Type.STRING },
          dataFormat: { type: Type.STRING },
          table: {
            type: Type.OBJECT,
            properties: {
              columns: { type: Type.ARRAY, items: { type: Type.STRING } },
              rows: { type: Type.ARRAY, items: { type: Type.ARRAY, items: { type: Type.STRING } } },
            },
            required: ['columns', 'rows'],
          },
          questions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                stem: { type: Type.STRING },
                type: { type: Type.STRING },
                marks: { type: Type.NUMBER },
                rubric: { type: Type.STRING },
              },
              required: ['stem', 'type', 'marks', 'rubric'],
            },
          },
        },
        required: ['title', 'kind', 'content', 'questions'],
      };
      const diagramSchema = {
        type: Type.OBJECT,
        properties: {
          kind: { type: Type.STRING },
          title: { type: Type.STRING },
          caption: { type: Type.STRING },
          xLabel: { type: Type.STRING },
          yLabel: { type: Type.STRING },
          xUnit: { type: Type.STRING },
          yUnit: { type: Type.STRING },
          angleDeg: { type: Type.NUMBER },
          bodyLabel: { type: Type.STRING },
          forces: { type: Type.ARRAY, items: forceSchema },
          series: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                kind: { type: Type.STRING },
                points: { type: Type.ARRAY, items: pointSchema },
              },
              required: ['name', 'points'],
            },
          },
          circuit: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: { kind: { type: Type.STRING }, label: { type: Type.STRING } },
              required: ['kind', 'label'],
            },
          },
          geometry: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                kind: { type: Type.STRING },
                label: { type: Type.STRING },
                x: { type: Type.NUMBER },
                y: { type: Type.NUMBER },
                w: { type: Type.NUMBER },
                h: { type: Type.NUMBER },
                r: { type: Type.NUMBER },
              },
              required: ['kind'],
            },
          },
          ariaTitle: { type: Type.STRING },
          ariaDescription: { type: Type.STRING },
          seed: { type: Type.STRING },
        },
        required: ['kind', 'title', 'caption'],
      };

      const response = await generateWithFallback(ai, {
        contents: `${seed ? `Deterministic seed: ${seed}\n` : ''}${user.slice(0, 12000)}`,
        systemInstruction:
          `You are Papertrail's assessment studio. Return one JSON object that matches the provided schema exactly. ` +
          `Never include SVG markup, HTML, scripts or prose outside the JSON. For diagrams, emit only numeric parameters and accessible text - the deterministic SVG engine draws the figure.\n\n` +
          system,
        thinkingLevel: ThinkingLevel.LOW,
        responseMimeType: 'application/json',
        responseSchema: isStimulus ? stimulusSchema : diagramSchema,
      });

      const raw = extractJsonFromText(response.text || '{}');
      if (isStimulus) {
        const parsed = stimulusAiPayloadSchema.safeParse(raw);
        if (!parsed.success || (!parsed.data.content && !parsed.data.questions.length)) {
          res.status(502).json({ error: 'The AI did not return a usable stimulus. Try a more specific topic.' });
          return;
        }
        res.json({ payload: parsed.data, mode });
        return;
      }
      const parsed = diagramAiPayloadSchema.safeParse(raw);
      if (!parsed.success) {
        res.status(502).json({ error: 'The AI did not return usable diagram parameters.' });
        return;
      }
      res.json({ payload: parsed.data, mode });
    } catch (error) {
      const formatted = formatGeminiError(error, 'Studio generation failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  /* ---------- Offline draft cloud refinement (mark-conserving) ---------- */
  app.post('/api/ai/refine-draft', async (req, res) => {
    try {
      const marks = Math.max(1, Math.min(20, Math.round(Number(req.body?.marks) || 1)));
      const stem = String(req.body?.stem || '').trim().slice(0, 4000);
      if (!stem) {
        res.status(400).json({ error: 'A draft stem is required.' });
        return;
      }
      const rubric = (Array.isArray(req.body?.rubric) ? req.body.rubric : []).slice(0, 24).map((line: any) => ({
        code: ['M1', 'A1', 'R1'].includes(String(line?.code)) ? String(line.code) : 'A1',
        text: String(line?.text || '').slice(0, 600),
        marks: Math.max(0, Math.round(Number(line?.marks) || 0)),
      }));
      const commandTerm = String(req.body?.commandTerm || '').slice(0, 40);
      const topic = String(req.body?.topic || '').slice(0, 200);
      const subject = String(req.body?.subject || '').slice(0, 80);
      const curriculum = String(req.body?.curriculum || '').slice(0, 80);

      const ai = createGeminiClient();
      const response = await generateWithFallback(ai, {
        contents: [
          `Subject: ${subject || 'general'} | Curriculum: ${curriculum || 'school'}`,
          `Target marks: ${marks} | Command term: ${commandTerm || 'explain'} | Topic: ${topic || 'general'}`,
          `Current draft stem: ${stem}`,
          `Current rubric: ${JSON.stringify(rubric)}`,
        ].join('\n'),
        systemInstruction:
          'You are Papertrail\'s assessment item refiner. Improve the wording and rubric precision of one draft question without changing its cognitive demand. ' +
          `HARD INVARIANT: the item keeps exactly ${marks} marks. Every rubric line is tagged M1 (method), A1 (accuracy) or R1 (reasoning), and the rubric marks MUST sum to exactly ${marks}. ` +
          'Return JSON only: {"stem": string, "rubric": [{"code": "M1"|"A1"|"R1", "text": string, "marks": integer}]}. Never add prose outside the JSON.',
        thinkingLevel: ThinkingLevel.LOW,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            stem: { type: Type.STRING },
            rubric: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  code: { type: Type.STRING },
                  text: { type: Type.STRING },
                  marks: { type: Type.NUMBER },
                },
                required: ['code', 'text', 'marks'],
              },
            },
          },
          required: ['stem', 'rubric'],
        },
      });

      const raw = extractJsonFromText(response.text || '{}');
      const nextStem = String(raw.stem || '').trim().slice(0, 4000);
      const nextRubric = (Array.isArray(raw.rubric) ? raw.rubric : [])
        .slice(0, 24)
        .map((line: any) => ({
          code: ['M1', 'A1', 'R1'].includes(String(line?.code)) ? (String(line.code) as 'M1' | 'A1' | 'R1') : 'A1',
          text: String(line?.text || '').trim().slice(0, 600),
          marks: Math.max(0, Math.round(Number(line?.marks) || 0)),
        }))
        .filter((line: any) => line.text && line.marks > 0);
      const total = nextRubric.reduce((sum: number, line: any) => sum + line.marks, 0);
      if (!nextStem || !nextRubric.length || total !== marks) {
        res.status(502).json({
          error: `The refined rubric did not conserve the mark budget (expected ${marks}, got ${total}).`,
        });
        return;
      }
      res.json({ payload: { stem: nextStem, rubric: nextRubric } });
    } catch (error) {
      const formatted = formatGeminiError(error, 'Cloud draft refinement failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  /* ---------- Multi-File Document/Image Analyzer, Decisions API & Accessible Text Translator ---------- */

  app.post('/api/ai/analyze-file', async (req, res) => {
    try {
      const ai = createGeminiClient();
      const filename = String(req.body?.filename || 'document').trim();
      const mimeType = String(req.body?.mimeType || '').trim().toLowerCase();
      const dataBase64 = String(req.body?.dataBase64 || '').trim();
      const textContent = String(req.body?.textContent || '').trim();
      const mode = String(req.body?.mode || 'analyze') === 'draft_paper' ? 'draft_paper' : 'analyze';
      const subject = String(req.body?.subject || 'General').trim();
      const programme = String(req.body?.programme || 'MYP 4–5').trim();
      const difficulty = String(req.body?.difficulty || 'rigorous').trim();
      const includeDiagrams = req.body?.includeDiagrams !== false;

      if (!dataBase64 && !textContent) {
        res.status(400).json({ error: 'Upload a PDF, image, Word, Excel, PowerPoint, CSV, or text file first.' });
        return;
      }

      const lowerName = filename.toLowerCase();
      const parts: any[] = [];
      let extractedText = textContent;

      if (dataBase64) {
        const buffer = Buffer.from(dataBase64, 'base64');
        if (mimeType === 'application/pdf' || lowerName.endsWith('.pdf') || mimeType.startsWith('image/')) {
          const safeMime =
            mimeType ||
            (lowerName.endsWith('.pdf')
              ? 'application/pdf'
              : lowerName.endsWith('.png')
                ? 'image/png'
                : lowerName.endsWith('.webp')
                  ? 'image/webp'
                  : 'image/jpeg');
          parts.push({ inlineData: { mimeType: safeMime, data: dataBase64 } });
        } else if (lowerName.endsWith('.docx')) {
          const parsedDoc = await mammoth.extractRawText({ buffer });
          extractedText = `${extractedText}\n${parsedDoc.value || ''}`.trim();
        } else if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.pptx')) {
          const zip = await JSZip.loadAsync(buffer);
          const xmlEntries = Object.keys(zip.files)
            .filter(
              (name) =>
                name.endsWith('.xml') &&
                (name.startsWith('xl/sharedStrings') ||
                  name.startsWith('xl/worksheets/sheet') ||
                  name.startsWith('ppt/slides/slide') ||
                  name.startsWith('ppt/notesSlides/notesSlide')),
            )
            .sort()
            .slice(0, 40);
          const chunks: string[] = [];
          for (const entryName of xmlEntries) {
            const rawXml = await zip.files[entryName].async('text');
            const stripped = rawXml
              .replace(/<[^>]+>/g, ' ')
              .replace(/&amp;/g, '&')
              .replace(/&lt;/g, '<')
              .replace(/&gt;/g, '>')
              .replace(/\s+/g, ' ')
              .trim();
            if (stripped) chunks.push(`[${entryName.split('/').pop()}] ${stripped}`);
          }
          extractedText = `${extractedText}\n${chunks.join('\n')}`.trim();
        } else {
          extractedText = `${extractedText}\n${buffer.toString('utf8')}`.trim();
        }
      }

      if (mode === 'analyze') {
        const instruction =
          `Analyze the uploaded file ("${filename}") for ${programme} ${subject}. ` +
          'Extract key testable concepts, quantitative datasets (rendered as Markdown tables `| ... |`), important equations formatted cleanly in LaTeX (`$...$` or `$$...$$`), and suggest 3 high-rigor question angles or common student misconceptions.';
        const response = await generateWithFallback(ai, {
          contents: [
            ...parts,
            {
              text:
                instruction +
                (extractedText ? `\n\nExtracted file text:\n${extractedText.slice(0, 22000)}` : ''),
            },
          ],
          thinkingLevel: ThinkingLevel.LOW,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              key_concepts: { type: Type.ARRAY, items: { type: Type.STRING } },
              markdown_highlights: { type: Type.STRING },
              suggested_prompts: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['summary', 'key_concepts', 'markdown_highlights', 'suggested_prompts'],
          },
        });
        const raw = extractJsonFromText(response.text || '{}');
        res.json({
          mode: 'analyze',
          filename,
          extracted_preview: extractedText.slice(0, 600),
          ...raw,
        });
        return;
      }

      const draftPrompt =
        `Create a well-structured ${programme} ${subject} assessment paper (${difficulty} level) inspired by uploaded resource "${filename}". ` +
        'Organize into Sections (`question_type: "section"`, marks 0, `source: "TBA · ..."`), number gradable items as `1.1`, `1.2`, `2.1`, mix question types, use `$...$` / `$$...$$` LaTeX and Markdown tables (`| ... |`) cleanly, and ' +
        (includeDiagrams
          ? 'include up to 2 crisp vector `diagram_svg` schematics (<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">...</svg> with only <rect>, <circle>, <line>, <path>, <text>, <g> and zero <script> or external links) on questions where diagrams add visual clarity.'
          : 'omit SVG diagrams.') +
        (extractedText ? `\n\nUploaded File Text:\n${extractedText.slice(0, 20000)}` : '');

      const draftRes = await generateWithFallback(ai, {
        contents: [...parts, { text: draftPrompt }],
        systemInstruction:
          'You are a Chief Examination Setter converting uploaded teacher PDFs, slides, spreadsheets, images, or notes into a rigorous structured exam with automatic safe vector diagrams.',
        thinkingLevel: ThinkingLevel.MEDIUM,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            paper: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                topic: { type: Type.STRING },
                instructions: { type: Type.STRING },
                questions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      label: { type: Type.STRING },
                      prompt: { type: Type.STRING },
                      source: { type: Type.STRING },
                      question_type: {
                        type: Type.STRING,
                        enum: [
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
                        ],
                      },
                      options: { type: Type.ARRAY, items: { type: Type.STRING } },
                      marks: { type: Type.NUMBER },
                      answer_key: { type: Type.STRING },
                      explanation: { type: Type.STRING },
                      diagram_svg: { type: Type.STRING },
                      diagram_caption: { type: Type.STRING },
                      graph_config: { type: Type.STRING },
                    },
                    required: ['label', 'prompt', 'question_type', 'marks', 'answer_key', 'explanation'],
                  },
                },
              },
              required: ['title', 'topic', 'instructions', 'questions'],
            },
          },
          required: ['paper'],
        },
      });

      const parsedDraft = extractJsonFromText(draftRes.text || '{}');
      const questionsList = Array.isArray(parsedDraft?.paper?.questions)
        ? parsedDraft.paper.questions.map((q: any) => {
            const dataUrl = includeDiagrams && q?.diagram_svg ? sanitizeInlineSvg(q.diagram_svg) : '';
            const { diagram_svg: _drop, diagram_caption, ...rest } = q || {};
            return {
              ...rest,
              image_data_url: dataUrl || rest.image_data_url || '',
              media_caption: dataUrl ? String(diagram_caption || '').trim() : '',
            };
          })
        : [];
      res.json({
        mode: 'draft_paper',
        filename,
        paper: {
          ...(parsedDraft.paper || {}),
          questions: questionsList,
        },
      });
    } catch (error) {
      const formatted = formatGeminiError(error, 'File analysis failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/ai/decisions', async (req, res) => {
    try {
      const decisionsAi = createDecisionsClient();
      const inputText = String(req.body?.input || '').trim();
      const rawQuestions = req.body?.questions;
      if (!inputText) {
        res.status(400).json({ error: 'Input payload for classification or rubric audit cannot be empty.' });
        return;
      }
      if (!rawQuestions || typeof rawQuestions !== 'object' || Array.isArray(rawQuestions) || Object.keys(rawQuestions).length === 0) {
        res.status(400).json({ error: 'Provide at least one Decisions question specification.' });
        return;
      }
      const result: any = await (decisionsAi as any).decisions.create({
        model: 'gemini-decision-1',
        input: inputText.slice(0, 24000),
        questions: rawQuestions,
      });
      if (!result?.answers) {
        res.status(400).json({
          error: 'Decisions API could not evaluate this input (content blocked or empty response).',
          prompt_feedback: result?.prompt_feedback || null,
        });
        return;
      }
      res.json({
        answers: result.answers,
        model: 'gemini-decision-1',
      });
    } catch (error) {
      const formatted = formatGeminiError(error, 'Decisions API request failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/ai/translate-text', async (req, res) => {
    try {
      const ai = createGeminiClient();
      const text = String(req.body?.text || '').trim();
      const targetLanguage = String(req.body?.targetLanguage || 'Spanish').trim();
      if (!text) {
        res.status(400).json({ error: 'Enter text to translate.' });
        return;
      }
      const response = await generateWithFallback(ai, {
        contents: `Translate cleanly into ${targetLanguage}:\n\n${text.slice(0, 8000)}`,
        systemInstruction:
          `You are an accessible academic translator translating educational questions, instructions, or grading feedback into ${targetLanguage}. ` +
          'CRITICAL: Preserve all LaTeX formulas ($...$, $$...$$), numeric values, symbols, and Markdown table bars (`|...|`) verbatim without altering math notation. Return JSON `{ "translated": "..." }`.',
        thinkingLevel: ThinkingLevel.LOW,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            translated: { type: Type.STRING },
          },
          required: ['translated'],
        },
      });
      const parsed = extractJsonFromText(response.text || '{}');
      res.json({
        translated: String(parsed.translated || ''),
        targetLanguage,
      });
    } catch (error) {
      const formatted = formatGeminiError(error, 'Translation failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/ai/timing-explain', async (req, res) => {
    const suggestedMinutes = Math.max(0, Math.min(300, Math.round(Number(req.body?.suggestedMinutes || 30))));
    const fallbackExplanation = String(
      req.body?.fallbackExplanation || `Suggested ${suggestedMinutes} min based on question mix and review margin.`,
    ).trim();
    const breakdown = req.body?.breakdown || {};
    const totalMarks = Number(req.body?.totalMarks || 0);
    const gradableCount = Number(req.body?.gradableCount || 0);
    const title = String(req.body?.title || '').trim();
    try {
      const ai = createGeminiClient();
      const response = await generateWithFallback(ai, {
        contents:
          `Exam title: ${title || 'Practice paper'}\n` +
          `Suggested limit: ${suggestedMinutes} minutes\n` +
          `Questions: ${gradableCount} (${totalMarks} marks total)\n` +
          `Deterministic breakdown: ${JSON.stringify(breakdown)}\n` +
          `Deterministic summary: ${fallbackExplanation}\n\n` +
          `Write one warm, practical sentence (max 18 words) explaining why ${suggestedMinutes} minutes fits this exam for a busy teacher.`,
        systemInstruction:
          'You only explain an already computed exam duration in calm, plain teacher language. Never change the number of minutes and never output markdown or JSON.',
        thinkingLevel: ThinkingLevel.LOW,
      });
      const text = String(response.text || '').replace(/\s+/g, ' ').trim();
      res.json({
        explanation: text || fallbackExplanation,
        source: 'ai',
      });
    } catch {
      res.json({
        explanation: fallbackExplanation,
        source: 'template',
      });
    }
  });

  /* ---------- Cloud SQL + Firebase Auth API (/api/cloud/*) ---------- */

  app.get('/api/cloud/me', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = await getOrCreateUser(req.uid!, req.email || '', req.displayName || '');
      const teacherExists = await hasTeacherAccount();
      const decodedTheme = decodeProfilePalettePayload(user.palette);
      res.json({
        profile: {
          id: user.uid,
          email: user.email,
          display_name: user.displayName,
          username: user.username,
          role: user.role,
          active_view: user.activeView || (user.uid.startsWith('guest_') ? 'student' : 'teacher'),
          palette: decodedTheme.presetPalette,
          custom_theme: decodedTheme.customTheme,
          student_code: user.studentCode || undefined,
        },
        teacherExists,
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Could not load profile.' });
    }
  });

  app.patch('/api/cloud/me', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const patch: {
        username?: string | null;
        displayName?: string;
        activeView?: 'teacher' | 'student';
        palette?: string;
      } = {};
      if (req.body?.username !== undefined) {
        const normalized = String(req.body.username || '').trim().toLowerCase();
        if (normalized && !/^[a-z0-9_]{3,24}$/.test(normalized)) {
          res.status(400).json({ error: 'Use 3-24 lowercase letters, numbers, or underscores.' });
          return;
        }
        patch.username = normalized || null;
      }
      if (req.body?.display_name !== undefined) {
        patch.displayName = String(req.body.display_name || '').trim();
      }
      if (req.body?.active_view !== undefined) {
        patch.activeView = req.body.active_view === 'student' ? 'student' : 'teacher';
      }
      if (req.body?.custom_theme !== undefined) {
        const currentUser = await getOrCreateUser(req.uid!, req.email || '', req.displayName || '');
        const existingDecoded = decodeProfilePalettePayload(currentUser.palette);
        const basePreset = String(req.body?.palette || existingDecoded.presetPalette || 'espresso-gold');
        patch.palette = req.body.custom_theme
          ? encodeCompactCustomPaletteForProfile(basePreset, req.body.custom_theme)
          : basePreset;
      } else if (req.body?.palette !== undefined) {
        patch.palette = String(req.body.palette);
      }
      const updated = await updateUserProfile(req.uid!, patch);
      if (!updated) {
        res.status(404).json({ error: 'Profile not found.' });
        return;
      }
      const decodedTheme = decodeProfilePalettePayload(updated.palette);
      res.json({
        profile: {
          id: updated.uid,
          email: updated.email,
          display_name: updated.displayName,
          username: updated.username,
          role: updated.role,
          active_view: updated.activeView || (updated.uid.startsWith('guest_') ? 'student' : 'teacher'),
          palette: decodedTheme.presetPalette,
          custom_theme: decodedTheme.customTheme,
          student_code: updated.studentCode || undefined,
        },
      });
    } catch (error: any) {
      res.status(error?.code === '23505' ? 409 : 500).json({ error: error?.message || 'Update failed.' });
    }
  });

  app.post('/api/cloud/claim-teacher', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const updated = await claimTeacherRole(req.uid!);
      res.json({
        profile: {
          id: updated.uid,
          email: updated.email,
          display_name: updated.displayName,
          username: updated.username,
          role: updated.role,
          active_view: updated.activeView || 'teacher',
          palette: updated.palette,
        },
      });
    } catch (error: any) {
      res.status(409).json({ error: error?.message || 'Could not claim teacher role.' });
    }
  });

  /* Subjects & Criteria */
  app.get('/api/cloud/subjects', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const data = await listTeacherSubjectsAndCriteria(req.uid!);
      res.json({
        subjects: data.subjects.map(toSubjectDto),
        criteria: data.criteria.map(toCriterionDto),
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load subjects.' });
    }
  });

  app.post('/api/cloud/subjects', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      if (!name) {
        res.status(400).json({ error: 'Subject name is required.' });
        return;
      }
      const row = await createSubject(req.uid!, name, {
        parentId: req.body?.parent_id ? String(req.body.parent_id) : null,
        nodeLevel: req.body?.node_level ? String(req.body.node_level) : undefined,
        sortOrder: req.body?.sort_order !== undefined ? Number(req.body.sort_order) : undefined,
        curriculum: req.body?.curriculum ? String(req.body.curriculum) : undefined,
        description: req.body?.description ? String(req.body.description) : undefined,
      });
      res.json({ subject: toSubjectDto(row) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to create subject.' });
    }
  });

  app.patch('/api/cloud/subjects/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const row = await updateSubject(req.uid!, req.params.id, {
        name: req.body?.name !== undefined ? String(req.body.name) : undefined,
        parentId: req.body?.parent_id !== undefined ? (req.body.parent_id ? String(req.body.parent_id) : null) : undefined,
        nodeLevel: req.body?.node_level !== undefined ? String(req.body.node_level) : undefined,
        sortOrder: req.body?.sort_order !== undefined ? Number(req.body.sort_order) : undefined,
        curriculum: req.body?.curriculum !== undefined ? String(req.body.curriculum) : undefined,
        description: req.body?.description !== undefined ? String(req.body.description) : undefined,
      });
      if (!row) {
        res.status(404).json({ error: 'Subject not found.' });
        return;
      }
      res.json({ subject: toSubjectDto(row) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to update subject.' });
    }
  });

  app.delete('/api/cloud/subjects/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const row = await deleteSubject(req.uid!, req.params.id);
      if (!row) {
        res.status(404).json({ error: 'Subject not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to delete subject.' });
    }
  });

  app.post('/api/cloud/criteria', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const row = await createCriterion(req.uid!, {
        subjectId: String(req.body?.subject_id || ''),
        name: String(req.body?.name || ''),
        maxLevel: Number(req.body?.max_level || 8),
        descriptor: String(req.body?.descriptor || ''),
      });
      res.json({ criterion: toCriterionDto(row) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to add criterion.' });
    }
  });

  app.patch('/api/cloud/criteria/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const row = await updateCriterion(req.uid!, req.params.id, {
        name: String(req.body?.name || ''),
        maxLevel: Number(req.body?.max_level || 8),
        descriptor: String(req.body?.descriptor || ''),
      });
      if (!row) {
        res.status(404).json({ error: 'Criterion not found.' });
        return;
      }
      res.json({ criterion: toCriterionDto(row) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to update criterion.' });
    }
  });

  app.delete('/api/cloud/criteria/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const row = await deleteCriterion(req.uid!, req.params.id);
      if (!row) {
        res.status(404).json({ error: 'Criterion not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to delete criterion.' });
    }
  });

  /* Assessments & Builder */
  app.get('/api/cloud/assessments', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const practiceOnly = req.query.practice_only === 'true';
      const lean = req.query.view === 'lean';
      const project = (rows: any[]) => rows.map(lean ? toAssessmentSummaryDto : toAssessmentDto);
      if (!practiceOnly && (req.query.cursor || req.query.limit)) {
        const page = await listTeacherAssessmentsPage(req.uid!, {
          limit: Number(req.query.limit) || undefined,
          cursor: String(req.query.cursor || ''),
        });
        res.json({ assessments: project(page.items), next_cursor: page.nextCursor, has_more: page.hasMore });
        return;
      }
      const rows = practiceOnly ? await listPracticePapers(req.uid!) : await listTeacherAssessments(req.uid!);
      res.json({ assessments: project(rows) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load assessments.' });
    }
  });

  app.get('/api/cloud/seb-status', requireAuth, (_req: AuthedRequest, res) => {
    const configured = Boolean(String(process.env.SEB_BROWSER_EXAM_KEY || '').trim());
    res.json({ configured });
  });

  app.post('/api/cloud/assessments/bulk-export', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String).filter(Boolean) : [];
      if (!ids.length) {
        res.status(400).json({ error: 'Select at least one assessment to export.' });
        return;
      }
      const items = await getAssessmentsForBulkExport(req.uid!, ids);
      if (!items.length) {
        res.status(404).json({ error: 'No matching assessments found in your library.' });
        return;
      }
      res.json({
        items: items.map((entry) => ({
          paper: toAssessmentDto(entry.paper),
          questions: entry.questions.map(toQuestionDto),
        })),
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to prepare bulk export.' });
    }
  });

  app.get('/api/cloud/assessments/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const result = await getAssessmentForEdit(req.uid!, req.params.id);
      if (!result) {
        res.status(404).json({ error: 'Assessment not found.' });
        return;
      }
      res.json({
        paper: toAssessmentDto(result.paper),
        questions: result.questions.map(toQuestionDto),
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load assessment.' });
    }
  });

  app.post('/api/cloud/assessments', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const saved = await saveAssessmentWithQuestions(req.uid!, {
        id: req.body?.id ? String(req.body.id) : undefined,
        practiceOnly: Boolean(req.body?.practiceOnly),
        lockQuestions: Boolean(req.body?.lockQuestions),
        paper: req.body?.paper || {},
        questions: Array.isArray(req.body?.questions) ? req.body.questions : [],
      });
      res.json({
        paper: toAssessmentDto(saved.paper),
        questions: saved.questions.map(toQuestionDto),
      });
    } catch (error: any) {
      const status = Number(error?.status) || (error?.message === 'Assessment not found.' ? 404 : 500);
      res.status(status).json({
        error: error?.message || 'Failed to save assessment.',
        errorKind: error?.errorKind,
        sqlCode: error?.sqlCode,
        detail: error?.detail,
      });
    }
  });

  app.patch('/api/cloud/assessments/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const updated = await updateAssessmentPatch(req.uid!, req.params.id, {
        status: req.body?.status,
        resultsPublished: req.body?.results_published,
        allowPeerViewing: req.body?.allow_peer_viewing,
        allowPeerGrading: req.body?.allow_peer_grading,
        peerAnonymize: req.body?.peer_anonymize,
        scheduledStartAt: req.body?.scheduled_start_at,
        clearSchedule: Boolean(req.body?.clear_schedule),
        sealUntilStart: req.body?.seal_until_start,
      });
      if (!updated) {
        res.status(404).json({ error: 'Assessment not found.' });
        return;
      }
      res.json({ paper: toAssessmentDto(updated) });
    } catch (error: any) {
      const status = Number(error?.status) || 500;
      res.status(status).json({
        error: error?.message || 'Failed to update assessment.',
        errorKind: error?.errorKind,
        sqlCode: error?.sqlCode,
        detail: error?.detail,
      });
    }
  });

  app.delete('/api/cloud/assessments/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const deleted = await deleteAssessment(req.uid!, req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Assessment not found or access denied.' });
        return;
      }
      res.json({ deleted: true, id: deleted.id, title: deleted.title });
    } catch (error: any) {
      const status = Number(error?.status) || 500;
      res.status(status).json({
        error: error?.message || 'Failed to delete assessment.',
        errorKind: error?.errorKind,
        sqlCode: error?.sqlCode,
        detail: error?.detail,
      });
    }
  });

  /* Teacher Grading Matrix, Extra Time & Publication */
  app.get('/api/cloud/assessments/:id/matrix', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const data = await getTeacherAssessmentMatrix(req.uid!, req.params.id);
      if (!data) {
        res.status(404).json({ error: 'Assessment not found.' });
        return;
      }
      const studentIds = [...new Set(data.attempts.map((attempt: any) => String(attempt.studentUid)))].sort();
      const questionIds = data.questions.map((question: any) => String(question.id));
      const studentIndex = new Map(studentIds.map((id, index) => [id, index]));
      const questionIndex = new Map(questionIds.map((id, index) => [id, index]));
      const attemptStudent = new Map(data.attempts.map((attempt: any) => [String(attempt.id), String(attempt.studentUid)]));
      const latestCell = new Map<string, { value: number; updatedAt: number }>();
      for (const response of data.responses) {
        const marks = Number(response.marksAwarded);
        if (response.marksAwarded == null || !Number.isFinite(marks)) continue;
        const student = String(response.studentUid || attemptStudent.get(String(response.attemptId)) || '');
        if (!studentIndex.has(student) || !questionIndex.has(String(response.questionId))) continue;
        const key = `${student}|${response.questionId}`;
        const updatedAt = new Date(response.updatedAt || 0).getTime() || 0;
        const previous = latestCell.get(key);
        if (!previous || updatedAt >= previous.updatedAt) latestCell.set(key, { value: marks, updatedAt });
      }
      const csr = buildCsr(
        [...latestCell.entries()].map(([key, cell]) => {
          const [student, question] = key.split('|');
          return { row: studentIndex.get(student)!, col: questionIndex.get(question)!, value: cell.value };
        }),
        { rows: studentIds.length, cols: questionIds.length, rowIds: studentIds, colIds: questionIds },
      );
      res.setHeader('X-Grading-Matrix-Encoding', 'csr-v1');
      res.json({
        assessment: toAssessmentDto(data.assessment),
        questions:
          req.query.view === 'lean'
            ? data.questions.map((question: any) => ({
                id: question.id,
                position: question.position,
                label: question.label,
                question_type: question.questionType,
                marks: Number(question.marks ?? 0),
              }))
            : data.questions.map(toQuestionDto),
        matrix: { envelope: 'csr-v1', generated_at: new Date().toISOString(), data: csr, stats: csrStats(csr) },
        criteria: data.criteria.map(toCriterionDto),
        attempts: data.attempts.map(toAttemptDto),
        responses: data.responses.map((r) => ({
          id: r.id,
          attempt_id: r.attemptId,
          question_id: r.questionId,
          student_id: r.studentUid,
          answer: r.answerJson,
          flagged: r.flagged,
          confidence_wager: r.confidenceWager ?? null,
          telemetry: r.telemetryJson || { hoverMs: 0, focusMs: 0, backspaces: 0, edits: 0 },
          marks_awarded: r.marksAwarded,
          criterion_marks: r.criterionMarks || {},
          audit_overrides: r.auditOverrides || {},
          feedback: r.feedback || '',
          updated_at: r.updatedAt,
        })),
        peer_reviews: (data.peerReviews || []).map(toPeerReviewDto),
        proctoring_events: (data.proctoringEvents || []).map(toProctorEventDto),
        warnings: data.warnings || [],
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load grading matrix.' });
    }
  });

  app.get('/api/cloud/assessments/:id/proctoring', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const rows = await getAssessmentProctoringEvents(req.uid!, req.params.id);
      res.json({ events: rows.map(toProctorEventDto) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to load proctoring log.' });
    }
  });

  app.post('/api/cloud/attempts/:id/unlock', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const updated = await unlockProctoredAttempt(req.uid!, req.params.id, {
        proctorPin: String(req.body?.proctor_pin || req.body?.proctorPin || ''),
        reason: String(req.body?.reason || ''),
        actor: req.email || req.displayName || req.uid || 'teacher',
      });
      res.json({ attempt: toAttemptDto(updated) });
    } catch (error: any) {
      const message = String(error?.message || 'Could not unlock student attempt.');
      const status = /PIN/i.test(message) ? 403 : 400;
      res.status(status).json({
        error: message,
        code: /required/i.test(message) ? 'PROCTOR_PIN_REQUIRED' : /incorrect/i.test(message) ? 'PROCTOR_PIN_INVALID' : undefined,
      });
    }
  });

  /* IB Examiner AI Training Exemplars */
  app.get('/api/cloud/ai-training', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const rows = await listAiTrainingExamples(req.uid!);
      res.json({ examples: rows.map(toAiTrainingDto) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load AI training exemplars.' });
    }
  });

  app.post('/api/cloud/ai-training', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const created = await createAiTrainingExample(req.uid!, req.body || {});
      res.json({ example: toAiTrainingDto(created) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to save AI training exemplar.' });
    }
  });

  app.delete('/api/cloud/ai-training/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const deleted = await deleteAiTrainingExample(req.uid!, req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Training exemplar not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to delete training exemplar.' });
    }
  });

  /* Peer Assessment Review & Teacher-Enabled Peer Grading */
  app.get('/api/cloud/peer-reviews', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const rows = await listPeerReviewAssessments(req.uid!);
      res.json({ assessments: rows.map(toAssessmentDto) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load peer review assessments.' });
    }
  });

  app.get('/api/cloud/peer-reviews/:id/matrix', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const data = await getPeerReviewMatrix(req.uid!, req.params.id);
      if (!data) {
        res.status(404).json({ error: 'Assessment not found.' });
        return;
      }
      res.json({
        assessment: toAssessmentDto(data.assessment),
        questions: data.questions.map(toQuestionDto),
        criteria: data.criteria.map(toCriterionDto),
        attempts: data.attempts.map(toAttemptDto),
        responses: data.responses.map((r: any) => ({
          id: r.id,
          attempt_id: r.attemptId,
          question_id: r.questionId,
          answer: r.answerJson,
          flagged: r.flagged,
        })),
        peer_reviews: (data.peerReviews || []).map(toPeerReviewDto),
      });
    } catch (error: any) {
      res.status(error?.message?.includes('enabled peer checking') ? 403 : 500).json({
        error: error?.message || 'Failed to load peer review matrix.',
      });
    }
  });

  app.put('/api/cloud/peer-reviews/:id/attempts/:attemptId/grades', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = await getOrCreateUser(req.uid!, req.email || '', req.displayName || '');
      const gradesList = Array.isArray(req.body?.grades) ? req.body.grades : [];
      const result = await savePeerReviewGrades(
        req.uid!,
        user.displayName,
        req.params.id,
        req.params.attemptId,
        gradesList,
        Boolean(req.body?.submit_for_review),
      );
      res.json(result);
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to save peer review grades.' });
    }
  });

  app.post('/api/cloud/peer-reviews/:id/attempts/:attemptId/publish', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const result = await publishPeerReviewAttempt(
        req.uid!,
        req.params.id,
        req.params.attemptId,
        req.body?.publish !== false,
        req.body?.target_status ? String(req.body.target_status) : undefined,
        req.body?.moderation_note ? String(req.body.moderation_note) : undefined,
      );
      res.json(result);
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to publish peer review paper.' });
    }
  });

  app.post('/api/cloud/attempts/:id/extra-time', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const updated = await addExtraTimeToAttempt(req.uid!, req.params.id, Number(req.body?.minutes));
      res.json({ attempt: toAttemptDto(updated) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not add extra time.' });
    }
  });

  app.post('/api/cloud/assessments/:id/timing', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const result = await updateAssessmentTimingBatch(req.uid!, req.params.id, {
        mode: req.body?.mode === 'add' ? 'add' : 'set_total',
        minutes: Number(req.body?.minutes ?? 60),
        scope:
          req.body?.scope === 'selected' || req.body?.scope === 'accommodated'
            ? req.body.scope
            : 'all',
        attemptIds: Array.isArray(req.body?.attempt_ids) ? req.body.attempt_ids : [],
        multipliers:
          req.body?.multipliers && typeof req.body.multipliers === 'object'
            ? req.body.multipliers
            : {},
      });
      res.json({
        paper: toAssessmentDto(result.paper),
        attempts: result.attempts.map(toAttemptDto),
        affected_count: result.affectedCount,
        server_now: new Date().toISOString(),
      });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not update assessment timing.' });
    }
  });

  app.post('/api/cloud/attempts/:id/finalize', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const updated = await forceFinalizeAttempt(req.uid!, req.params.id);
      res.json({ attempt: toAttemptDto(updated) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not finalize attempt.' });
    }
  });

  app.post('/api/cloud/attempts/:id/pause', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const paused = req.body?.paused !== false;
      const updated = await pauseOrResumeAttempt(req.uid!, req.params.id, paused);
      res.json({ attempt: toAttemptDto(updated) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not update exam pause state.' });
    }
  });

  app.post('/api/cloud/attempts/:id/publish', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const updated = await setAttemptPublishOverride(req.uid!, req.params.id, Boolean(req.body?.publish));
      res.json({ attempt: toAttemptDto(updated) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not update result visibility.' });
    }
  });

  app.put('/api/cloud/attempts/:id/grades', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const gradesList = Array.isArray(req.body?.grades) ? req.body.grades : [];
      const result = await saveGradesForAttempt(req.uid!, req.params.id, gradesList);
      res.json(result);
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to save grades.' });
    }
  });

  app.post('/api/cloud/attempts/:id/return-with-timer', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const updated = await returnAttemptWithTimer(
        req.uid!,
        req.params.id,
        Number(req.body?.minutes ?? 15),
        String(req.body?.note || ''),
      );
      res.json({ attempt: toAttemptDto(updated) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not return paper to student.' });
    }
  });

  app.get('/api/cloud/attempts/:id/revision-diff', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const diff = await getAttemptRevisionDiff(req.uid!, req.params.id);
      res.json(diff);
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not load revision changes.' });
    }
  });

  app.get('/api/cloud/global-syllabus', requireAuth, async (_req: AuthedRequest, res) => {
    try {
      const exams = await listGlobalExamSyllabusSummaries(50);
      res.json({ exams });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Could not load global assessment syllabus.' });
    }
  });

  /* Saved Grading Prompts */
  app.get('/api/cloud/grading-prompts', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const rows = await listGradingPrompts(req.uid!);
      res.json({ prompts: rows.map(toGradingPromptDto) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load grading prompts.' });
    }
  });

  app.post('/api/cloud/grading-prompts', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const created = await createGradingPrompt(req.uid!, {
        title: String(req.body?.title || ''),
        promptText: String(req.body?.prompt_text || ''),
      });
      res.json({ prompt: toGradingPromptDto(created) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to save grading prompt.' });
    }
  });

  app.delete('/api/cloud/grading-prompts/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const deleted = await deleteGradingPrompt(req.uid!, req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Prompt not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to delete prompt.' });
    }
  });

  /* Live Exam Chat Messages (Student <-> Teacher) */
  app.get('/api/cloud/assessments/:id/messages', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const rows = await listTeacherAssessmentMessages(req.uid!, req.params.id);
      res.json({ messages: rows.map(toExamMessageDto) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to load exam messages.' });
    }
  });

  app.get('/api/cloud/attempts/:id/messages', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const rows = await listAttemptMessages(req.uid!, req.params.id);
      res.json({ messages: rows.map(toExamMessageDto) });
    } catch (error: any) {
      res.status(403).json({ error: error?.message || 'Could not load messages.' });
    }
  });

  app.post('/api/cloud/attempts/:id/messages', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = await getOrCreateUser(req.uid!, req.email || '', req.displayName || '');
      const created = await sendAttemptMessage(
        req.uid!,
        user.displayName,
        req.params.id,
        String(req.body?.content || ''),
      );
      res.json({ message: toExamMessageDto(created) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not send message.' });
    }
  });

  /* Student Attempts & Exam Delivery */
  app.get('/api/cloud/lookup/:code', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const preview = await lookupAssessmentByCode(req.params.code);
      if (!preview) {
        res.status(404).json({ error: 'That assessment code was not found or is not open.' });
        return;
      }
      res.json({ preview });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Lookup failed.' });
    }
  });

  app.post('/api/cloud/attempts/join', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const code = String(req.body?.code || '');
      const user = await getOrCreateUser(req.uid!, req.email || '', req.displayName || '');
      const attempt = await joinAssessmentAttempt(req.uid!, user.displayName, code);
      if (!attempt) {
        res.status(404).json({ error: 'That assessment code was not found or is not open.' });
        return;
      }
      res.json({ attempt: toAttemptDto(attempt) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not join assessment.' });
    }
  });

  const verifySebAttemptGate = (
    req: AuthedRequest,
    sebCfg: {
      ownerUid?: string | null;
      code: string;
      deliveryMode?: string | null;
      browserExamKey?: string | null;
      configKeyHash?: string | null;
      requireHash?: boolean | null;
      allowStandardBrowser?: boolean | null;
    } | null | undefined,
  ) => {
    if (!sebCfg || sebCfg.deliveryMode !== 'seb') {
      return { valid: true as const };
    }
    const ownerPreview = isVerifiedOwnerPreview(req, sebCfg.ownerUid);
    const guestCode = String((req as any).guestCode || '').toUpperCase();
    const isDynamicSebTicket = Boolean(
      req.isSebTicket && guestCode && guestCode === String(sebCfg.code || '').toUpperCase(),
    );
    return isSebHandshakeValid(req, {
      ...sebCfg,
      ownerPreview,
      allowStandardBrowser: Boolean(sebCfg.allowStandardBrowser || isSebTestingBypassEnabled(sebCfg.code)),
      isDynamicSebTicket,
    });
  };

  app.post('/api/cloud/attempts/start', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const code = String(req.body?.code || '');
      const sebCfg = await lookupAssessmentSebConfig(code);
      const sebCheck = verifySebAttemptGate(req, sebCfg);
      if (!sebCheck.valid && sebCfg) {
        res.status(403).json({
          error: sebCheck.reason,
          code: 'SEB_FORBIDDEN',
          sebDebug: sebCheck.debug,
          sebConfigUrl: `/api/seb/config/${encodeURIComponent(sebCfg.code)}`,
        });
        return;
      }
      const user = await getOrCreateUser(req.uid!, req.email || '', req.displayName || '');
      const attempt = await startOrResumeAttempt(req.uid!, user.displayName, code);
      res.json({ attempt: toAttemptDto(attempt) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not start attempt.' });
    }
  });

  app.post('/api/cloud/attempts/:id/proctor-event', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const result = await recordProctorEvent({
        studentUid: req.uid!,
        attemptId: req.params.id,
        eventType: String(req.body?.event_type || 'focus_lost'),
        durationSeconds: Number(req.body?.duration_seconds || 0),
        detail: String(req.body?.detail || ''),
      });
      res.json({ attempt: toAttemptDto(result.attempt), locked: result.locked });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not log proctor event.' });
    }
  });

  app.post('/api/cloud/attempts/:id/retry', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = await getOrCreateUser(req.uid!, req.email || '', req.displayName || '');
      const qIds = Array.isArray(req.body?.question_ids) ? req.body.question_ids : [];
      const attempt = await startTargetedRetry(req.uid!, user.displayName, req.params.id, qIds);
      res.json({ attempt: toAttemptDto(attempt) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not start targeted retry.' });
    }
  });

  app.get('/api/cloud/attempts', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const rows = await listStudentAttempts(req.uid!);
      res.json({ attempts: rows.map(toAttemptDto) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load attempts.' });
    }
  });

  app.get('/api/cloud/attempts/:id/status', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const attempt = await getAttemptStatus(req.uid!, req.params.id);
      if (!attempt) {
        res.status(404).json({ error: 'Attempt not found.' });
        return;
      }
      res.json({ attempt: toAttemptDto(attempt), server_now: new Date().toISOString() });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load attempt status.' });
    }
  });

  app.get('/api/cloud/attempts/:id/bundle', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const sebCfg = await getAttemptSebConfig(req.uid!, req.params.id);
      const sebCheck = verifySebAttemptGate(req, sebCfg);
      if (!sebCheck.valid && sebCfg) {
        res.status(403).json({
          error: sebCheck.reason,
          code: 'SEB_FORBIDDEN',
          sebDebug: sebCheck.debug,
          sebConfigUrl: `/api/seb/config/${encodeURIComponent(sebCfg.code)}`,
        });
        return;
      }
      const bundle = await getAttemptExamBundle(req.uid!, req.params.id);
      if (!bundle) {
        res.status(404).json({ error: 'Exam bundle not found.' });
        return;
      }
      const payload = {
        attempt: toAttemptDto(bundle.attempt),
        assessment: bundle.assessment,
        questions: bundle.questions,
        responses: bundle.responses,
        server_now: new Date().toISOString(),
      };
      const sealed = await sealExamBundleForRequest(req, req.params.id, payload);
      res.json(sealed ?? payload);
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load exam.' });
    }
  });

  app.put('/api/cloud/attempts/:id/responses', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const sebCfg = await getAttemptSebConfig(req.uid!, req.params.id);
      const sebCheck = verifySebAttemptGate(req, sebCfg);
      if (!sebCheck.valid && sebCfg) {
        res.status(403).json({
          error: sebCheck.reason,
          code: 'SEB_FORBIDDEN',
          sebDebug: sebCheck.debug,
          sebConfigUrl: `/api/seb/config/${encodeURIComponent(sebCfg.code)}`,
        });
        return;
      }
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      const result = await upsertAttemptResponses(req.uid!, req.params.id, items);
      res.json(result);
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not save responses.' });
    }
  });

  app.post('/api/cloud/attempts/:id/submit', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const sebCfg = await getAttemptSebConfig(req.uid!, req.params.id);
      const sebCheck = verifySebAttemptGate(req, sebCfg);
      if (!sebCheck.valid && sebCfg) {
        res.status(403).json({
          error: sebCheck.reason,
          code: 'SEB_FORBIDDEN',
          sebDebug: sebCheck.debug,
          sebConfigUrl: `/api/seb/config/${encodeURIComponent(sebCfg.code)}`,
        });
        return;
      }
      const pendingItems = Array.isArray(req.body?.items) ? req.body.items : undefined;
      const updated = await submitAttempt(req.uid!, req.params.id, pendingItems);
      res.json({ attempt: toAttemptDto(updated), submitted: true });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not submit attempt.' });
    }
  });

  /* ---------- Cryptographic Safe Exam Browser Routes (/api/exam/*) ---------- */

  app.get('/api/exam/lookup/:code', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const sebCfg = await lookupAssessmentSebConfig(req.params.code);
      const sebCheck = verifySebAttemptGate(req, sebCfg);
      if (!sebCheck.valid && sebCfg) {
        res.status(403).json({
          error: sebCheck.reason,
          code: 'SEB_FORBIDDEN',
          sebDebug: sebCheck.debug,
          sebConfigUrl: `/api/seb/config/${encodeURIComponent(sebCfg.code)}`,
        });
        return;
      }
      const preview = await lookupAssessmentByCode(req.params.code);
      if (!preview) {
        res.status(404).json({ error: 'That assessment code was not found or is not open.' });
        return;
      }
      res.json({ preview });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Lookup failed.' });
    }
  });

  app.post('/api/exam/start', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const code = String(req.body?.code || '');
      const sebCfg = await lookupAssessmentSebConfig(code);
      const sebCheck = verifySebAttemptGate(req, sebCfg);
      if (!sebCheck.valid && sebCfg) {
        res.status(403).json({
          error: sebCheck.reason,
          code: 'SEB_FORBIDDEN',
          sebDebug: sebCheck.debug,
          sebConfigUrl: `/api/seb/config/${encodeURIComponent(sebCfg.code)}`,
        });
        return;
      }
      const user = await getOrCreateUser(req.uid!, req.email || '', req.displayName || '');
      const attempt = await startOrResumeAttempt(req.uid!, user.displayName, code);
      res.json({ attempt: toAttemptDto(attempt) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not start exam.' });
    }
  });

  app.get('/api/exam/:id/status', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const sebCfg = await getAttemptSebConfig(req.uid!, req.params.id);
      const sebCheck = verifySebAttemptGate(req, sebCfg);
      if (!sebCheck.valid && sebCfg) {
        res.status(403).json({
          error: sebCheck.reason,
          code: 'SEB_FORBIDDEN',
          sebDebug: sebCheck.debug,
          sebConfigUrl: `/api/seb/config/${encodeURIComponent(sebCfg.code)}`,
        });
        return;
      }
      const attempt = await getAttemptStatus(req.uid!, req.params.id);
      if (!attempt) {
        res.status(404).json({ error: 'Attempt not found.' });
        return;
      }
      res.json({ attempt: toAttemptDto(attempt), server_now: new Date().toISOString() });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load exam status.' });
    }
  });

  app.get('/api/exam/:id/bundle', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const sebCfg = await getAttemptSebConfig(req.uid!, req.params.id);
      const sebCheck = verifySebAttemptGate(req, sebCfg);
      if (!sebCheck.valid && sebCfg) {
        res.status(403).json({
          error: sebCheck.reason,
          code: 'SEB_FORBIDDEN',
          sebDebug: sebCheck.debug,
          sebConfigUrl: `/api/seb/config/${encodeURIComponent(sebCfg.code)}`,
        });
        return;
      }
      const bundle = await getAttemptExamBundle(req.uid!, req.params.id);
      if (!bundle) {
        res.status(404).json({ error: 'Exam bundle not found.' });
        return;
      }
      const payload = {
        attempt: toAttemptDto(bundle.attempt),
        assessment: bundle.assessment,
        questions: bundle.questions,
        responses: bundle.responses,
        server_now: new Date().toISOString(),
      };
      const sealed = await sealExamBundleForRequest(req, req.params.id, payload);
      res.json(sealed ?? payload);
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load exam.' });
    }
  });

  app.put('/api/exam/:id/responses', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const sebCfg = await getAttemptSebConfig(req.uid!, req.params.id);
      const sebCheck = verifySebAttemptGate(req, sebCfg);
      if (!sebCheck.valid && sebCfg) {
        res.status(403).json({
          error: sebCheck.reason,
          code: 'SEB_FORBIDDEN',
          sebDebug: sebCheck.debug,
          sebConfigUrl: `/api/seb/config/${encodeURIComponent(sebCfg.code)}`,
        });
        return;
      }
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      const result = await upsertAttemptResponses(req.uid!, req.params.id, items);
      res.json(result);
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not save responses.' });
    }
  });

  app.post('/api/exam/:id/submit', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const sebCfg = await getAttemptSebConfig(req.uid!, req.params.id);
      const sebCheck = verifySebAttemptGate(req, sebCfg);
      if (!sebCheck.valid && sebCfg) {
        res.status(403).json({
          error: sebCheck.reason,
          code: 'SEB_FORBIDDEN',
          sebDebug: sebCheck.debug,
          sebConfigUrl: `/api/seb/config/${encodeURIComponent(sebCfg.code)}`,
        });
        return;
      }
      const pendingItems = Array.isArray(req.body?.items) ? req.body.items : undefined;
      const updated = await submitAttempt(req.uid!, req.params.id, pendingItems);
      res.json({ attempt: toAttemptDto(updated), submitted: true });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not submit exam.' });
    }
  });

  app.get('/api/exam/:id/messages', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const sebCfg = await getAttemptSebConfig(req.uid!, req.params.id);
      const sebCheck = verifySebAttemptGate(req, sebCfg);
      if (!sebCheck.valid && sebCfg) {
        res.status(403).json({
          error: sebCheck.reason,
          code: 'SEB_FORBIDDEN',
          sebDebug: sebCheck.debug,
          sebConfigUrl: `/api/seb/config/${encodeURIComponent(sebCfg.code)}`,
        });
        return;
      }
      const rows = await listAttemptMessages(req.uid!, req.params.id);
      res.json({ messages: rows.map(toExamMessageDto) });
    } catch (error: any) {
      res.status(403).json({ error: error?.message || 'Could not load messages.' });
    }
  });

  app.post('/api/exam/:id/messages', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const sebCfg = await getAttemptSebConfig(req.uid!, req.params.id);
      const sebCheck = verifySebAttemptGate(req, sebCfg);
      if (!sebCheck.valid && sebCfg) {
        res.status(403).json({
          error: sebCheck.reason,
          code: 'SEB_FORBIDDEN',
          sebDebug: sebCheck.debug,
          sebConfigUrl: `/api/seb/config/${encodeURIComponent(sebCfg.code)}`,
        });
        return;
      }
      const user = await getOrCreateUser(req.uid!, req.email || '', req.displayName || '');
      const created = await sendAttemptMessage(
        req.uid!,
        user.displayName,
        req.params.id,
        String(req.body?.content || ''),
      );
      res.json({ message: toExamMessageDto(created) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not send message.' });
    }
  });

  app.get('/api/cloud/attempts/:id/results', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const results = await getStudentPublishedResults(req.uid!, req.params.id);
      // Seal the released results at the application layer as well as TLS.
      const sealed = await sealExamPayloadForRequest(
        req,
        `results:${req.params.id}`,
        results as unknown as Record<string, unknown>,
      );
      res.json(sealed ?? results);
    } catch (error: any) {
      res.status(403).json({ error: error?.message || 'Results are not published yet.' });
    }
  });

  app.get('/api/cloud/attempts/:id/diagnostics', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const diagnostics = await getStudentAttemptDiagnostics(req.uid!, req.params.id);
      res.json(diagnostics);
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Diagnostics are unavailable right now.' });
    }
  });

  /* Study Cards & Persistent Chat */
  app.get('/api/cloud/study-cards', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const rows = await listStudyCards(req.uid!);
      res.json({ cards: rows.map(toStudyCardDto) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load flashcards.' });
    }
  });

  app.post('/api/cloud/study-cards', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const cards = Array.isArray(req.body?.cards) ? req.body.cards : [];
      const inserted = await insertStudyCards(req.uid!, cards);
      res.json({ cards: inserted.map(toStudyCardDto) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to save flashcards.' });
    }
  });

  app.patch('/api/cloud/study-cards/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const updated = await updateStudyCardReview(req.uid!, req.params.id, req.body || {});
      if (!updated) {
        res.status(404).json({ error: 'Card not found.' });
        return;
      }
      res.json({ card: toStudyCardDto(updated) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to update flashcard.' });
    }
  });

  app.delete('/api/cloud/study-cards/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const deleted = await deleteStudyCard(req.uid!, req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Card not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to delete flashcard.' });
    }
  });

  app.get('/api/cloud/chat-messages', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const rows = await listChatHistory(req.uid!);
      res.json({ messages: rows });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load chat history.' });
    }
  });

  app.post('/api/cloud/chat-messages', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const items = Array.isArray(req.body?.messages) ? req.body.messages : [];
      const saved = await appendChatMessages(req.uid!, items);
      res.json({ messages: saved });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to save chat messages.' });
    }
  });

  app.delete('/api/cloud/chat-messages', requireAuth, async (req: AuthedRequest, res) => {
    try {
      await clearChatHistory(req.uid!);
      res.json({ cleared: true });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to clear chat history.' });
    }
  });

  /* ---------- Hierarchical Academic Resource Library (/api/cloud/resources*) ---------- */

  const toFolderDto = (f: any) => ({
    id: f.id,
    owner_id: f.ownerUid,
    parent_id: f.parentId || null,
    name: f.name,
    folder_type: f.folderType || 'topic',
    subject_id: f.subjectId || null,
    sub_subject_id: f.subSubjectId || null,
    topic_id: f.topicId || null,
    term: f.term || '',
    academic_year: f.academicYear || '',
    category: f.category || '',
    start_date: f.startDate ? new Date(f.startDate).toISOString() : null,
    end_date: f.endDate ? new Date(f.endDate).toISOString() : null,
    tags: Array.isArray(f.tagsJson) ? f.tagsJson : [],
    created_at: f.createdAt,
  });

  const toResourceDto = (r: any) => ({
    id: r.id,
    owner_id: r.ownerUid,
    folder_id: r.folderId || null,
    subject_id: r.subjectId || null,
    sub_subject_id: r.subSubjectId || null,
    topic_id: r.topicId || null,
    title: r.title,
    filename: r.filename,
    relative_path: r.relativePath || r.filename,
    mime_type: r.mimeType || 'text/plain',
    file_size: Number(r.fileSize || 0),
    content_hash: r.contentHash || '',
    version: Number(r.version || 1),
    term: r.term || '',
    academic_year: r.academicYear || '',
    category: r.category || '',
    tags: Array.isArray(r.tagsJson) ? r.tagsJson : [],
    extracted_text: r.extractedText || '',
    data_url: r.dataUrl || '',
    processing_status: r.processingStatus || 'ready',
    analysis: r.analysisJson || null,
    created_at: r.createdAt,
    updated_at: r.updatedAt,
  });

  app.get('/api/cloud/resources', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const data = await listResourceFoldersAndFiles(req.uid!);
      res.json({
        folders: data.folders.map(toFolderDto),
        resources: data.files.map(toResourceDto),
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load academic resource library.' });
    }
  });

  app.post('/api/cloud/resource-folders', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const created = await createResourceFolder(req.uid!, req.body || {});
      res.json({ folder: toFolderDto(created) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to create folder.' });
    }
  });

  app.delete('/api/cloud/resource-folders/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const deleted = await deleteResourceFolder(req.uid!, req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Folder not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to delete folder.' });
    }
  });

  app.post('/api/cloud/resources', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const items = Array.isArray(req.body?.items) ? req.body.items : [req.body];
      const results: Array<{ resource: any; status: string }> = [];

      for (const raw of items.slice(0, 40)) {
        if (!raw || !raw.filename) continue;
        const filename = String(raw.filename).trim();
        const relativePath = String(raw.relative_path || filename).trim();
        const mimeType = String(raw.mime_type || 'text/plain').toLowerCase();
        let extractedText = String(raw.extracted_text || '').trim();
        const dataBase64 = String(raw.data_base64 || '').trim();

        let contentHash = String(raw.content_hash || '').trim();
        if (dataBase64 && !extractedText) {
          try {
            const buffer = Buffer.from(dataBase64, 'base64');
            if (!contentHash) {
              const cryptoMod = await import('crypto');
              contentHash = cryptoMod.createHash('sha256').update(buffer).digest('hex');
            }
            const lower = filename.toLowerCase();
            if (lower.endsWith('.docx')) {
              const parsed = await mammoth.extractRawText({ buffer });
              extractedText = parsed.value || '';
            } else if (lower.endsWith('.xlsx') || lower.endsWith('.pptx')) {
              const zip = await JSZip.loadAsync(buffer);
              const xmlEntries = Object.keys(zip.files)
                .filter(
                  (name) =>
                    name.endsWith('.xml') &&
                    (name.startsWith('xl/sharedStrings') ||
                      name.startsWith('xl/worksheets/sheet') ||
                      name.startsWith('ppt/slides/slide') ||
                      name.startsWith('ppt/notesSlides/notesSlide')),
                )
                .sort()
                .slice(0, 40);
              const chunks: string[] = [];
              for (const entryName of xmlEntries) {
                const rawXml = await zip.files[entryName].async('text');
                const stripped = rawXml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
                if (stripped) chunks.push(`[${entryName.split('/').pop()}] ${stripped}`);
              }
              extractedText = chunks.join('\n');
            } else if (!mimeType.startsWith('image/') && !lower.endsWith('.pdf')) {
              extractedText = buffer.toString('utf8');
            }
          } catch {}
        } else if (extractedText && !contentHash) {
          const cryptoMod = await import('crypto');
          contentHash = cryptoMod.createHash('sha256').update(extractedText).digest('hex');
        }

        // Preserve directory hierarchy from folder upload relative_path
        let targetFolderId: string | null = raw.folder_id ? String(raw.folder_id) : null;
        if (!targetFolderId && relativePath.includes('/')) {
          const parts = relativePath.split('/').filter(Boolean);
          parts.pop(); // drop filename
          if (parts.length > 0) {
            targetFolderId = await ensureNestedFolderPath(req.uid!, parts, {
              subject_id: raw.subject_id || null,
              sub_subject_id: raw.sub_subject_id || null,
              topic_id: raw.topic_id || null,
              term: String(raw.term || ''),
              academic_year: String(raw.academic_year || ''),
              category: String(raw.category || ''),
            });
          }
        }

        const saved = await upsertAcademicResource(req.uid!, {
          folder_id: targetFolderId,
          subject_id: raw.subject_id || null,
          sub_subject_id: raw.sub_subject_id || null,
          topic_id: raw.topic_id || null,
          title: raw.title || filename.replace(/\.[^.]+$/, ''),
          filename,
          relative_path: relativePath,
          mime_type: mimeType,
          file_size: Number(raw.file_size || 0),
          content_hash: contentHash,
          term: raw.term || '',
          academic_year: raw.academic_year || '',
          category: raw.category || '',
          tags: Array.isArray(raw.tags) ? raw.tags : [],
          extracted_text: extractedText,
          data_url: raw.data_url || (dataBase64 && mimeType.startsWith('image/') ? `data:${mimeType};base64,${dataBase64}` : ''),
          duplicate_strategy: raw.duplicate_strategy === 'skip' ? 'skip' : 'version',
        });
        results.push({ resource: toResourceDto(saved.resource), status: saved.status });
      }

      const data = await listResourceFoldersAndFiles(req.uid!);
      res.json({
        uploaded: results,
        folders: data.folders.map(toFolderDto),
        resources: data.files.map(toResourceDto),
      });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Resource upload failed.' });
    }
  });

  app.patch('/api/cloud/resources/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const updated = await updateAcademicResourceMetadata(req.uid!, req.params.id, {
        subject_id: req.body?.subject_id,
        sub_subject_id: req.body?.sub_subject_id,
        topic_id: req.body?.topic_id,
        folder_id: req.body?.folder_id,
        title: req.body?.title,
        term: req.body?.term,
        category: req.body?.category,
      });
      if (!updated) {
        res.status(404).json({ error: 'Resource not found.' });
        return;
      }
      res.json({ resource: toResourceDto(updated) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to update resource.' });
    }
  });

  app.delete('/api/cloud/resources/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const deleted = await deleteAcademicResource(req.uid!, req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Resource not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to delete resource.' });
    }
  });

  app.post('/api/ai/analyze-resource-bundle', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const ai = createGeminiClient();
      const resourceIds = Array.isArray(req.body?.resource_ids) ? req.body.resource_ids.map(String) : [];
      const data = await listResourceFoldersAndFiles(req.uid!);
      const selected = resourceIds.length
        ? data.files.filter((f) => resourceIds.includes(f.id))
        : data.files.slice(0, 12);

      if (!selected.length) {
        res.status(400).json({ error: 'Select or upload at least one resource document first.' });
        return;
      }

      const corpus = selected
        .map(
          (f, i) =>
            `[DOC ${i + 1}: ${f.title} (${f.filename}) | Term: ${f.term || 'N/A'} | Path: ${f.relativePath}]\n` +
            `${(f.extractedText || '(binary visual/PDF attachment)').slice(0, 6000)}`,
        )
        .join('\n\n---\n\n');

      const response = await generateWithFallback(ai, {
        contents: `Analyze this academic resource bundle for teaching, original assessment setting, and student study:\n\n${corpus.slice(0, 32000)}`,
        systemInstruction:
          'You are a Principal Curriculum Architect. Extract clear structured intelligence across these documents without inventing facts not present: key concepts, learning objectives, core terminology, typical question styles, cross-document conceptual links, and source-traceability notes.',
        thinkingLevel: ThinkingLevel.LOW,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            bundle_summary: { type: Type.STRING },
            key_concepts: { type: Type.ARRAY, items: { type: Type.STRING } },
            learning_objectives: { type: Type.ARRAY, items: { type: Type.STRING } },
            terminology: { type: Type.ARRAY, items: { type: Type.STRING } },
            question_styles: { type: Type.ARRAY, items: { type: Type.STRING } },
            cross_document_links: { type: Type.ARRAY, items: { type: Type.STRING } },
            misconception_alerts: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: [
            'bundle_summary',
            'key_concepts',
            'learning_objectives',
            'terminology',
            'question_styles',
            'cross_document_links',
            'misconception_alerts',
          ],
        },
      });

      const analysis = extractJsonFromText(response.text || '{}');
      for (const resRow of selected.slice(0, 12)) {
        await updateAcademicResourceAnalysis(req.uid!, resRow.id, {
          ...analysis,
          analyzed_at: new Date().toISOString(),
        });
      }
      res.json({ analysis, analyzed_count: selected.length });
    } catch (error: any) {
      const formatted = formatGeminiError(error, 'Resource bundle analysis failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  /* ---------- 9-Step Blueprint Paper Generation & Single-Question Regeneration ---------- */

  app.post('/api/ai/generate-blueprint-paper', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const ai = createGeminiClient();
      const blueprint = req.body?.blueprint || {};
      const criteriaList = Array.isArray(req.body?.criteria) ? req.body.criteria : [];
      const resourceIds = Array.isArray(blueprint.selectedResourceIds)
        ? blueprint.selectedResourceIds.map(String)
        : [];
      const resData = await listResourceFoldersAndFiles(req.uid!);
      const allResources = resData.files.map(toResourceDto);
      const linkedResources = resourceIds.length
        ? resData.files.filter((f) => resourceIds.includes(f.id))
        : allResources.slice(0, 12);

      const clientExcerpts = Array.isArray(blueprint.resourceExcerpts)
        ? blueprint.resourceExcerpts
            .filter((item: any) => item && (item.title || item.extracted_text))
            .map(
              (item: any, i: number) =>
                `[CLIENT SOURCE DOC ${i + 1}: ${item.title || item.filename || 'Resource'}]\n${String(
                  item.extracted_text || item.summary || '',
                ).slice(0, 4500)}`,
            )
            .join('\n\n---\n\n')
        : '';

      const dbCorpus = linkedResources
        .map(
          (f: any, i: number) =>
            `[SOURCE DOC ${i + 1}: ${f.title} (${f.filename}) | Term: ${f.term || 'N/A'}]\n` +
            `${String(f.extractedText ?? f.extracted_text ?? '').slice(0, 4500)}`,
        )
        .join('\n\n---\n\n');
      const sourceCorpus = dbCorpus || clientExcerpts;

      const board = inferCurriculumBoard(String(blueprint.programme || ''), String(blueprint.curriculumBoard || ''));
      const boardUpdatesBrief = formatBoardSyllabusUpdatesContext(board, String(blueprint.programme || ''));
      const useCriteria = blueprint.useCriteria !== false;
      const blueprintDifficulty = String(blueprint.difficulty || 'crusher');
      const blueprintSectionQCount = Array.isArray(blueprint.sections)
        ? blueprint.sections.reduce((s: number, sec: any) => s + (Number(sec?.questionCount) || 1), 0)
        : 8;

      const promptSpec =
        `Generate a rigorous, original assessment paper matching this exact Teacher Blueprint:\n` +
        `Subject: ${blueprint.subjectName || 'General'} / Sub-subject: ${blueprint.subSubject || 'General'}${blueprint.topicName ? ` / Topic: ${blueprint.topicName}` : ''}\n` +
        `Curriculum Board & Programme: ${board} — ${blueprint.programme || 'MYP 4–5'}\n` +
        `Rigor Target: ${blueprintDifficulty === 'crusher' ? 'Beyond-School Crusher Mode (harder than school exams + non-demotivating coach_tip per question)' : blueprintDifficulty}\n` +
        `Grade/Level: ${blueprint.grade || 'Secondary'} | Duration: ${blueprint.durationMinutes || 60} minutes\n` +
        `Calculator Policy: ${blueprint.calculatorPolicy || 'scientific'}\n` +
        `Learning Objectives:\n${blueprint.objectivesText || 'Cover unit objectives thoroughly.'}\n\n` +
        (useCriteria
          ? `Criteria & Mark Targets (enforce exact point distribution):\n${JSON.stringify(blueprint.criteriaTargets || criteriaList || [])}\n\n`
          : 'Criteria Mode: DISABLED (Points-Only Paper — do NOT require or emit rubric criterion labels).\n\n') +
        `Exact Paper Structure Required (Sections & Questions & Marks):\n${JSON.stringify(blueprint.sections || [])}\n\n` +
        `Total Marks Required: ${blueprint.totalTargetMarks || 40}\n` +
        `\n${buildBoardAuthenticityDirective({
          board,
          programme: String(blueprint.programme || ''),
          subject: String(blueprint.subjectName || ''),
          totalMarks: Number(blueprint.totalTargetMarks || 40),
          questionCount: blueprintSectionQCount,
          criteria: Array.isArray(blueprint.criteriaTargets) && blueprint.criteriaTargets.length ? blueprint.criteriaTargets : criteriaList,
        })}\n` +
        (sourceCorpus
          ? `\nReference Resource Corpus (Influence weight ${blueprint.resourceInfluenceWeight ?? 80}% — create UNSEEN original questions synthesizing concepts across these docs, NEVER verbatim copies):\n${sourceCorpus.slice(0, 26000)}`
          : '');

      const response = await generateWithFallback(ai, {
        contents: promptSpec,
        systemInstruction:
          `You are a Principal Examination Setter (${board}). Output a complete, publication-grade exam JSON strictly respecting the section count, question counts per section, exact marks totals per section, and ${useCriteria ? 'criterion point targets' : 'points-only allocations'}. ` +
          `${boardUpdatesBrief} ` +
          'Every section must start with a `question_type: "section"` marker item (marks 0), followed by gradable items labeled cleanly ("1.1", "1.2", ..., "2.1", "2.2", ...). Include a crisp, encouraging `coach_tip` hinting at the first analytical pivot on tough items. ' +
          'Format ALL equations strictly with LaTeX `$...$` or `$$...$$` and quantitative/rubric data as valid Markdown tables (`| Col | Col |`). ' +
          'Whenever reference documents were provided, synthesize UNSEEN original scenarios & numbers while tagging each question’s `source_trace` with the exact reference doc/concept it targets.',
        thinkingLevel: blueprintDifficulty === 'crusher' || blueprintDifficulty === 'toughest' ? ThinkingLevel.HIGH : ThinkingLevel.MEDIUM,
        responseMimeType: 'application/json',
        ...(blueprintSectionQCount > 16 ? { maxOutputTokens: 24576 } : {}),
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            topic: { type: Type.STRING },
            instructions: { type: Type.STRING },
            coverage_report: { type: Type.STRING },
            questions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  label: { type: Type.STRING },
                  prompt: { type: Type.STRING },
                  source: { type: Type.STRING },
                  source_trace: { type: Type.STRING },
                  question_type: {
                    type: Type.STRING,
                    enum: [
                      'section',
                      'content',
                      'long',
                      'short',
                      'fill_blank',
                      'multiple_choice',
                      'multiple_select',
                      'true_false',
                      'numeric',
                      'calculation_sci',
                      'geogebra_graph',
                      'socratic_interrogation',
                    ],
                  },
                  options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  marks: { type: Type.NUMBER },
                  criterion_name: { type: Type.STRING },
                  bloom_level: { type: Type.STRING },
                  answer_key: { type: Type.STRING },
                  explanation: { type: Type.STRING },
                  coach_tip: { type: Type.STRING },
                },
                required: ['label', 'prompt', 'question_type', 'marks', 'answer_key', 'explanation'],
              },
            },
          },
          required: ['title', 'topic', 'instructions', 'coverage_report', 'questions'],
        },
      });

      const parsed = extractJsonFromText(response.text || '{}');
      res.json({ paper: parsed });
    } catch (error: any) {
      const formatted = formatGeminiError(error, 'Blueprint exam generation failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/ai/expand-prompt', async (req, res) => {
    const prompt = String(req.body?.prompt || '').trim().slice(0, 800);
    if (!prompt) {
      res.status(400).json({ error: 'Write what you want to change first.' });
      return;
    }
    const context = req.body?.context && typeof req.body.context === 'object' ? req.body.context : {};
    const expanded = expandTeacherPrompt(prompt, {
      board: String(context.board || ''),
      subject: String(context.subject || ''),
      difficulty: String(context.difficulty || ''),
      questionCount: Number(context.questionCount) || undefined,
      totalMarks: Number(context.totalMarks) || undefined,
    });
    res.json({ expanded, summary: summarizeExpandedPrompt(expanded) });
  });

  app.post('/api/ai/generate-custom-exam', async (req, res) => {
    const body = req.body || {};
    const mode: 'scratch' | 'variant' | 'weakness' =
      body.mode === 'variant' || body.mode === 'weakness' ? body.mode : 'scratch';
    const board = String(body.board || 'IB MYP') as CustomExamGenParams['board'];
    const subjectAndTopics = String(body.subjectAndTopics || '').trim() || 'Core Academic Topics';
    const totalMarks = Math.max(10, Math.min(200, Math.round(Number(body.totalMarks) || 40)));
    const durationMinutes = Math.max(10, Math.min(240, Math.round(Number(body.durationMinutes) || 60)));
    const questionCount = Math.max(0, Math.min(40, Math.round(Number(body.questionCount) || 0)));
    const difficulty: 'Standard' | 'Rigorous / Honors' =
      body.difficulty === 'Rigorous / Honors' ? 'Rigorous / Honors' : 'Standard';
    const teacherPrompt = String(body.teacherPrompt || body.prompt || '').trim().slice(0, 800);
    const expandedPrompt = teacherPrompt
      ? expandTeacherPrompt(teacherPrompt, { board, subject: subjectAndTopics, difficulty, questionCount, totalMarks })
      : null;
    const questionMix = {
      mcq: body.questionMix?.mcq !== false,
      structured: body.questionMix?.structured !== false,
      proofs: Boolean(body.questionMix?.proofs),
    };
    const matchPastApproved = Boolean(body.matchPastApproved);
    const includeDiagrams = body.includeDiagrams !== false;
    const includeStimuli = body.includeStimuli !== false;
    const includeYouTube = body.includeYouTube !== false;
    const imageDataUrl = normalizeRasterImageDataUrl(body.imageDataUrl || body.paper_media?.image_data_url);
    const imageCaption = String(body.imageCaption || body.paper_media?.image_caption || '').trim().slice(0, 300);
    const videoUrl = String(body.videoUrl || body.paper_media?.video_url || '').trim().slice(0, 1000);
    const videoCaption = String(body.videoCaption || body.paper_media?.video_caption || '').trim().slice(0, 300);
    const criteriaList = Array.isArray(body.criteria) ? body.criteria : [];
    const trainingList = Array.isArray(body.trainingExamples) ? body.trainingExamples.slice(0, 8) : [];
    const baseAssessment = body.baseAssessment && typeof body.baseAssessment === 'object' ? body.baseAssessment : undefined;
    const teacherVideoCheck = videoUrl ? validateSafeYouTubeUrl(videoUrl) : null;
    const safeTeacherVideoUrl =
      teacherVideoCheck?.valid && teacherVideoCheck.normalizedUrl ? teacherVideoCheck.normalizedUrl : '';

    try {
      const baseSummary = baseAssessment?.questions?.length
        ? `\nSource Assessment to Remix (${baseAssessment.title || 'Existing Test'}):\n${JSON.stringify(
            baseAssessment.questions.slice(0, 20).map((q: any) => ({
              label: q.label || q.display_label,
              type: q.question_type,
              marks: q.marks,
              prompt: String(q.prompt || '').slice(0, 220),
              source: String(q.source || q.stimulus_text || '').slice(0, 160),
            })),
          )}`
        : '';

      const trainingSnippet =
        matchPastApproved && trainingList.length > 0
          ? `\nMatch style/rigor of teacher's vetted past tests & markschemes:\n${JSON.stringify(trainingList)}`
          : '';

      const mixLabels = [
        questionMix.mcq ? 'MCQs' : null,
        questionMix.structured ? 'Structured Multi-Part' : null,
        questionMix.proofs ? 'Rigorous Proofs' : null,
      ]
        .filter(Boolean)
        .join(', ');

      const prompt =
        `Generate a complete, non-generic ${board} exam paper.\n` +
        `Generation Mode: ${
          mode === 'variant'
            ? 'PARALLEL RETAKE / MAKEUP VARIANT (keep exact topics, structure & difficulty of source test, but invent completely fresh numbers, scenarios, and markscheme)'
            : mode === 'weakness'
              ? 'TARGETED WEAKNESS PRACTICE TEST (drill high-difficulty misconceptions & weak criteria from source test)'
              : 'BRAND NEW EXAM FROM SCRATCH'
        }\n` +
        `Subject & Topics: ${subjectAndTopics}\n` +
        `Target Total Marks: ${totalMarks} | Duration: ${durationMinutes} min | Difficulty: ${difficulty}\n` +
        (questionCount ? `Exact Question Count: ${questionCount}\n` : '') +
        `Question Mix: ${mixLabels || 'Structured Multi-Part'}\n` +
        (includeStimuli
          ? 'Stimulus Generation: ENABLED — include self-contained source passages, datasets, or scenarios in `source` and set `split_stimulus: true` when a stimulus carries across questions.\n'
          : 'Stimulus Generation: DISABLED — keep source fields empty unless the teacher supplied one.\n') +
        `Figure / Video References: ${
          includeDiagrams || includeYouTube
            ? 'ENABLED — generate precise diagram specs (needs_diagram + diagram_topic + media_caption) and verification-friendly youtube_search_query values where they add assessment value.'
            : 'DISABLED — do not request figures or video references.'
        }\n` +
        (includeDiagrams || includeYouTube
          ? `MEDIA SLA (MANDATORY): at least one question must include needs_diagram + a renderable image_prompt, and at least one must include a precise youtube_search_query. Never leave every media field empty when media references are ENABLED.\n`
          : '') +
        (imageDataUrl
          ? `Teacher Image Stimulus: ATTACHED${imageCaption ? ` — ${imageCaption}` : ''}. Analyse the attached image carefully and build at least one question that genuinely requires interpreting its labels, data, or structure. Set media_placement and split_stimulus for that item.\n`
          : '') +
        (safeTeacherVideoUrl
          ? `Teacher Video Stimulus: ${safeTeacherVideoUrl}${videoCaption ? ` — ${videoCaption}` : ''}. Build a question or section around this clip, attach it with media_placement ("question" or "section") and youtube_url set to this verified URL.\n`
          : videoUrl || videoCaption
            ? `Teacher Video Stimulus: ${videoCaption || videoUrl}. The supplied link could not be verified as a safe YouTube URL; emit a precise youtube_search_query instead of guessing a link.\n`
            : '') +
        (criteriaList.length ? `Available Criteria: ${JSON.stringify(criteriaList)}\n` : '') +
        baseSummary +
        trainingSnippet +
        `\n\n${originalityGenerationDirective({
          questionCount: questionCount || Math.min(12, Math.max(3, Math.round(totalMarks / 8))),
          subject: subjectAndTopics,
          board,
          avoidPrompts: (baseAssessment?.questions || []).map((q: any) => String(q?.prompt || '')),
        })}` +
        (expandedPrompt ? `\n\n${expandedPrompt.directive}` : '') +
        `\n\n${psychometricAuthoringDirective()}` +
        `\n\n${STIMULUS_MEDIA_AUTHORING_DIRECTIVE}`;

      const customVaultEntry = buildStudentVaultEntryFromRequest(body as Record<string, any>);
      const customVaultDirective = buildVaultContextDirective(
        normalizeStudentVaultState(
          body.student_vault_state ??
            body.studentVaultState ??
            body.vault_context ??
            body.vaultContext ??
            (customVaultEntry ? [customVaultEntry] : []),
        ),
        { purpose: 'maker' },
      );

      const gw = await completeJsonWithFallback<any>({
        task: 'exam_generation',
        systemPrompt:
          `You are a Principal Assessment Author for ${board}. Output structured JSON grouped into clean Sections (Section A, Section B) with exact mark allocations summing closely to ${totalMarks} marks, clear subparts (1a, 1b or 1.1, 1.2), and complete analytic markschemes + explanations. ` +
          'Format equations cleanly with `$...$` or `$$...$$`. ' +
          'Never write generic filler questions: every stem must demand the exact command term, use the stimulus/figure when supplied, and have a point-by-point markscheme that cites evidence. ' +
          'Never invent YouTube IDs or unverified links. Keep source text concise and self-contained.' +
          `\n\n${buildUniversalBoardDirective(resolveBoardProfile(subjectAndTopics, board))}` +
          `\n\n${buildBoardAuthenticityDirective({
            board,
            programme: board,
            subject: subjectAndTopics,
            totalMarks,
            criteria: criteriaList,
            includeStimuli: includeStimuli,
          })}` +
          `\n\n${buildAdaptiveSynthesisDirective(buildAdaptiveSynthesisProfile(body))}` +
          (customVaultDirective ? `\n\n${customVaultDirective}` : ''),
        prompt,
        imageDataUrl: imageDataUrl || undefined,
        geminiSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            subject: { type: Type.STRING },
            instructions: { type: Type.STRING },
            sections: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  sectionNumber: { type: Type.NUMBER },
                  title: { type: Type.STRING },
                  description: { type: Type.STRING },
                  questions: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        display_label: { type: Type.STRING },
                        question_type: { type: Type.STRING, enum: ['multiple_choice', 'long', 'short', 'numeric', 'proof'] },
                        prompt: { type: Type.STRING },
                        source: { type: Type.STRING },
                        stimulus_text: { type: Type.STRING },
                        marks: { type: Type.NUMBER },
                        options: { type: Type.ARRAY, items: { type: Type.STRING } },
                        criterion_name: { type: Type.STRING },
                        bloom_level: { type: Type.STRING },
                        answer_key: { type: Type.STRING },
                        explanation: { type: Type.STRING },
                        needs_diagram: { type: Type.BOOLEAN },
                        diagram_topic: { type: Type.STRING },
                        image_prompt: { type: Type.STRING },
                        media_caption: { type: Type.STRING },
                        youtube_search_query: { type: Type.STRING },
                        youtube_url: { type: Type.STRING },
                        youtube_start: { type: Type.NUMBER },
                        youtube_end: { type: Type.NUMBER },
                        media_placement: { type: Type.STRING },
                        split_stimulus: { type: Type.BOOLEAN },
                      },
                      required: ['display_label', 'question_type', 'prompt', 'marks', 'answer_key', 'explanation'],
                    },
                  },
                },
                required: ['sectionNumber', 'title', 'questions'],
              },
            },
          },
          required: ['title', 'subject', 'sections'],
        },
        maxTokens: 8192,
      });

      const parsed = gw.data && typeof gw.data === 'object' ? gw.data : {};
      const sections = Array.isArray(parsed?.sections) ? parsed.sections : [];
      if (!sections.length) throw new Error('Empty generated sections.');

      let qIdx = 0;
      let normalizedSections = sections.map((sec: any, sIdx: number) => ({
        sectionNumber: Number(sec.sectionNumber || sIdx + 1),
        title: String(sec.title || `Section ${String.fromCharCode(65 + sIdx)}`),
        description: String(sec.description || ''),
        questions: (Array.isArray(sec.questions) ? sec.questions : []).map((q: any) => {
          const curIdx = qIdx++;
          const wantsDiag =
            includeDiagrams &&
            (q.needs_diagram ||
              /graph|diagram|triangle|circuit|curve|figure|geometry/i.test(String(q.prompt || '')));
          return {
            id: `gen_${Date.now()}_${curIdx}`,
            display_label: String(q.display_label || `${sIdx + 1}.${curIdx + 1}`),
            question_type: q.question_type || 'long',
            prompt: String(q.prompt || ''),
            source: String(q.source || q.stimulus_text || ''),
            stimulus_text: String(q.stimulus_text || ''),
            marks: Math.max(1, Math.round(Number(q.marks) || 4)),
            options: Array.isArray(q.options) ? q.options.map(String) : undefined,
            criterion_name: String(q.criterion_name || ''),
            bloom_level: String(q.bloom_level || 'Apply'),
            answer_key: String(q.answer_key || ''),
            explanation: String(q.explanation || ''),
            image_data_url: String(q.image_data_url || ''),
            media_caption: String(q.media_caption || ''),
            needs_diagram: Boolean(q.needs_diagram) || wantsDiag,
            diagram_topic: String(q.diagram_topic || ''),
            image_prompt: String(q.image_prompt || ''),
            youtube_search_query: String(q.youtube_search_query || ''),
            youtube_url: String(q.youtube_url || ''),
            youtube_start: Math.max(0, Number(q.youtube_start || 0) || 0),
            youtube_end: Math.max(0, Number(q.youtube_end || 0) || 0),
            media_placement: String(q.media_placement || ''),
            split_stimulus: Boolean(q.split_stimulus || q.media_placement === 'section' || q.source),
          };
        }),
      }));

      const expectedCount =
        questionCount || normalizedSections.reduce((sum: number, section: any) => sum + section.questions.length, 0);
      const fillPool = synthesizeCustomExamPaper({
        mode,
        baseAssessment,
        board,
        subjectAndTopics,
        totalMarks,
        durationMinutes,
        difficulty,
        questionCount: Math.min(40, expectedCount + 4),
        questionMix,
        matchPastApproved: false,
        includeDiagrams,
        includeStimuli,
        includeYouTube,
      })
        .sections.flatMap((section) => section.questions)
        .filter((question) => Boolean(question.prompt));
      let fillIndex = 0;
      normalizedSections = normalizePaperQuestions({ sections: normalizedSections }, {
        expectedCount,
        subject: subjectAndTopics,
        avoidPrompts: (baseAssessment?.questions || []).map((question: any) => String(question?.prompt || '')),
        fill: () => fillPool[fillIndex++] || null,
      }).paper.sections;

      const flatQs = normalizedSections.flatMap((s: any) => s.questions);
      await enrichGeneratedQuestionsWithMedia(flatQs, {
        includeDiagrams,
        includeYouTube,
        seedTopic: subjectAndTopics,
        searchYouTube: searchVerifiedYouTubeVideos,
        maxDiagrams: 6,
        maxVideos: 3,
        maxAiImages: 2,
        selectivityMode: normalizeSelectivityMode(
          body.style || body.mode || body.assessmentMode || body.purpose || body.stakesLabel || body.paperMode,
          'mock_exam',
        ),
        imageGenerator: (input) =>
          generateAssessmentImage({
            prompt: input.prompt,
            subject: input.subject,
            seed: input.seed,
            preferredProvider: 'auto',
            timeoutMs: 18_000,
          }).then((result) => result.imageDataUrl),
      });

      const teacherTarget = flatQs.find((q: any) => q.question_type !== 'section' && q.question_type !== 'content');
      if (teacherTarget) {
        if (imageDataUrl && !teacherTarget.image_data_url) {
          teacherTarget.image_data_url = imageDataUrl;
          teacherTarget.media_caption = teacherTarget.media_caption || imageCaption || 'Teacher-supplied stimulus image';
          teacherTarget.split_stimulus = true;
        }
        if (safeTeacherVideoUrl && !teacherTarget.youtube_url) {
          teacherTarget.youtube_url = safeTeacherVideoUrl;
          teacherTarget.media_caption =
            teacherTarget.media_caption || videoCaption || 'Teacher-supplied video stimulus';
          teacherTarget.media_placement = teacherTarget.media_placement || 'question';
          teacherTarget.split_stimulus = true;
        }
      }
      if (safeTeacherVideoUrl && !flatQs.some((q: any) => q.youtube_url === safeTeacherVideoUrl)) {
        const sectionCarrier = flatQs.find((q: any) => q.question_type === 'section') || teacherTarget;
        if (sectionCarrier) {
          sectionCarrier.youtube_url = safeTeacherVideoUrl;
          sectionCarrier.media_caption =
            sectionCarrier.media_caption || videoCaption || 'Teacher-supplied video stimulus';
        }
      }

      // Normalize total marks to match requested totalMarks accurately
      const currentTotal = flatQs.reduce((sum: number, q: any) => sum + Number(q.marks || 0), 0);
      if (flatQs.length > 0 && currentTotal > 0 && currentTotal !== totalMarks) {
        const diff = totalMarks - currentTotal;
        const lastQ = flatQs[flatQs.length - 1];
        if (lastQ.marks + diff >= 1) {
          lastQ.marks += diff;
        }
      }

      res.json({
        paper: {
          title: String(parsed?.title || `${subjectAndTopics} (${board})`),
          subject: String(parsed?.subject || subjectAndTopics),
          instructions: String(parsed?.instructions || 'Answer all questions clearly. Show full step-by-step working.'),
          duration_minutes: durationMinutes,
          total_marks: flatQs.reduce((s: number, q: any) => s + Number(q.marks || 0), 0),
          difficulty,
          sections: normalizedSections,
        },
        source: 'ai',
      });
    } catch {
      const fallback = synthesizeCustomExamPaper({
        mode,
        baseAssessment,
        board,
        subjectAndTopics,
        totalMarks,
        durationMinutes,
        difficulty,
        questionCount: questionCount || undefined,
        questionMix,
        matchPastApproved,
        includeDiagrams,
        includeStimuli,
        includeYouTube,
        imageDataUrl,
        imageCaption,
        videoUrl: safeTeacherVideoUrl || videoUrl,
        videoCaption,
      });
      res.json({ paper: fallback, source: 'offline_synthesis', offlineFallback: true });
    }
  });

  app.post('/api/ai/regenerate-question', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const ai = createGeminiClient();
      const q = req.body?.question || {};
      const instruction = String(req.body?.instruction || 'Generate a fresh unseen alternative testing the same objective with equal rigor and marks.').trim();
      const subject = String(req.body?.subject || 'General');
      const programme = String(req.body?.programme || 'MYP 4–5');

      const response = await generateWithFallback(ai, {
        contents:
          `Subject: ${subject} (${programme})\nCurrent question (${q.label || 'Q'}, ${q.marks || 4} marks, type ${q.question_type || 'long'}):\n` +
          `Prompt: ${q.prompt || ''}\n` +
          (q.source || q.stimulus_text ? `Stimulus/Source: ${String(q.source || q.stimulus_text).slice(0, 1500)}\n` : '') +
          (q.media_caption ? `Media caption: ${String(q.media_caption).slice(0, 300)}\n` : '') +
          (q.youtube_url ? `Video reference: ${String(q.youtube_url).slice(0, 300)}\n` : '') +
          `Markscheme: ${q.answer_key || ''}\n\nTeacher regeneration direction: ${instruction}`,
        systemInstruction:
          'Regenerate this single assessment question so it tests the same target skill at the exact same mark weighting with completely fresh wording/data, clean `$...$` LaTeX math, and a step-by-step markscheme. ' +
          'If the original question depends on a stimulus, figure, or video, preserve or explicitly replace that dependency with a self-contained stimulus (`source`), a precise `needs_diagram`/`diagram_topic`/`media_caption` spec, or a `youtube_search_query` — never drop it silently and never invent a YouTube URL.',
        thinkingLevel: ThinkingLevel.LOW,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            question: {
              type: Type.OBJECT,
              properties: {
                prompt: { type: Type.STRING },
                source: { type: Type.STRING },
                stimulus_text: { type: Type.STRING },
                options: { type: Type.ARRAY, items: { type: Type.STRING } },
                marks: { type: Type.NUMBER },
                bloom_level: { type: Type.STRING },
                answer_key: { type: Type.STRING },
                explanation: { type: Type.STRING },
                needs_diagram: { type: Type.BOOLEAN },
                diagram_topic: { type: Type.STRING },
                media_caption: { type: Type.STRING },
                youtube_search_query: { type: Type.STRING },
                media_placement: { type: Type.STRING },
              },
              required: ['prompt', 'marks', 'answer_key', 'explanation'],
            },
          },
          required: ['question'],
        },
      });
      res.json(extractJsonFromText(response.text || '{}'));
    } catch (error: any) {
      const formatted = formatGeminiError(error, 'Question regeneration failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  /* ---------- Comprehensive AI Marking Report + Teacher Approval Gate ---------- */

  app.post('/api/ai/mark-attempt-comprehensive', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const ai = createGeminiClient();
      const attemptId = String(req.body?.attempt_id || '');
      const paperTitle = String(req.body?.assessment_title || 'Assessment');
      const subject = String(req.body?.subject || 'General');
      const programme = String(req.body?.programme || 'MYP 4–5');
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      const criteriaList = Array.isArray(req.body?.criteria) ? req.body.criteria : [];
      if (!attemptId || !items.length) {
        res.status(400).json({ error: 'Provide an attempt ID and response items to mark.' });
        return;
      }

      const board = inferCurriculumBoard(programme, String(req.body?.board || ''));
      const boardRules = boardExaminerRules(board);
      const boardUpdates = formatBoardSyllabusUpdatesContext(board, programme);

      const response = await generateWithFallback(ai, {
        contents:
          `Assessment: ${paperTitle} (${board} · ${programme} · ${subject})\n` +
          `Subject Criteria: ${JSON.stringify(criteriaList)}\n` +
          `Questions, Markschemes, & Student Responses:\n${JSON.stringify(items.slice(0, 60))}`,
        systemInstruction:
          `You are a zero-inflation Chief Examiner (${board}) producing a comprehensive marking draft for teacher review (NOT yet visible to the student until teacher approval). ` +
          `${boardRules}\n${boardUpdates}\n${MARKING_LEDGER_PROTOCOL}\n${MEDIA_AWARE_GRADING_PROTOCOL}\n` +
          'Evaluate genuine conceptual reasoning, step-by-step application, units, command-term execution, and criterion mastery—never award points for vague prose or shallow keyword matching. ' +
          'For each question award accurate strict marks, pinpoint specific misconceptions, give motivating breakthrough next steps showing the exact 1-step upgrade, and populate `nearest_breakthrough` with the fastest point gain available. ' +
          'Produce an overall diagnostic summary using clean Markdown tables (`| Criterion / Topic | Performance | Key Misconception | Next Step |`) and LaTeX math (`$...$`) where relevant.',
        thinkingLevel: ThinkingLevel.MEDIUM,
        responseMimeType: 'application/json',
        ...(items.length > 15 ? { maxOutputTokens: 16384 } : {}),
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            question_grades: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  question_id: { type: Type.STRING },
                  marks_awarded: { type: Type.NUMBER },
                  feedback: { type: Type.STRING },
                  misconception: { type: Type.STRING },
                  next_step: { type: Type.STRING },
                },
                required: ['question_id', 'marks_awarded', 'feedback', 'misconception', 'next_step'],
              },
            },
            overall_report_markdown: { type: Type.STRING },
            strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
            priority_gaps: { type: Type.ARRAY, items: { type: Type.STRING } },
            recommended_study_focus: { type: Type.STRING },
            nearest_breakthrough: { type: Type.STRING },
          },
          required: ['question_grades', 'overall_report_markdown', 'strengths', 'priority_gaps', 'recommended_study_focus', 'nearest_breakthrough'],
        },
      });

      const report = extractJsonFromText(response.text || '{}');
      const rawGrades = Array.isArray((report as any)?.question_grades) ? (report as any).question_grades : [];
      if (rawGrades.length > 0) {
        (report as any).question_grades = rawGrades.map((grade: any) => {
          const questionId = String(grade?.question_id || '');
          const item = items.find(
            (entry: any) => String(entry?.question_id ?? entry?.id ?? '') === questionId,
          );
          const maxMarks = Math.max(0, Number(item?.marks) || 0);
          const outcome = strictAuditQuestionGrade({
            questionId,
            maxMarks,
            rubricPoints: [{ id: `${questionId}:Q1`, code: 'C', maxMarks, criterion: 'Question' }],
            proposedPoints: [
              {
                id: `${questionId}:Q1`,
                code: 'C',
                awarded: Math.max(0, Number(grade?.marks_awarded) || 0),
                evidence: String(grade?.feedback || '').slice(0, 600),
                justification: String(grade?.feedback || ''),
              },
            ],
            declaredTotal: Math.max(0, Number(grade?.marks_awarded) || 0),
            telemetry: gradingTelemetry,
          });
          return { ...grade, marks_awarded: outcome.awarded };
        });
      }
      const saved = await saveAttemptAiReport(req.uid!, attemptId, {
        ...report,
        generated_at: new Date().toISOString(),
      }, 'ai_draft');

      res.json({
        report,
        attempt: toAttemptDto(saved),
      });
    } catch (error: any) {
      const formatted = formatGeminiError(error, 'Comprehensive AI marking failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/cloud/attempts/:id/ai-report', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const report = req.body?.report || {};
      const markingStatus =
        req.body?.marking_status === 'published'
          ? 'published'
          : req.body?.marking_status === 'teacher_reviewed'
            ? 'teacher_reviewed'
            : 'ai_draft';
      const updated = await saveAttemptAiReport(req.uid!, req.params.id, report, markingStatus);
      res.json({ attempt: toAttemptDto(updated) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not update AI report approval status.' });
    }
  });

  /* ---------- Connected Study Mode & Saved Study Artifacts ---------- */

  app.get('/api/cloud/study-artifacts', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const rows = await listStudyArtifacts(req.uid!);
      res.json({
        artifacts: rows.map((r) => ({
          id: r.id,
          artifact_type: r.artifactType,
          title: r.title,
          subject: r.subject,
          topic: r.topic,
          resource_ids: r.resourceIdsJson || [],
          content: r.contentJson || {},
          created_at: r.createdAt,
        })),
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load study artifacts.' });
    }
  });

  app.post('/api/ai/study-companion', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const ai = createGeminiClient();
      const mode = String(req.body?.mode || 'notes'); // notes | summary | quiz | concept_explain | study_plan | gap_check
      const subject = String(req.body?.subject || 'General');
      const topic = String(req.body?.topic || 'Selected Study Pack');
      const resourceIds = Array.isArray(req.body?.resource_ids) ? req.body.resource_ids.map(String) : [];

      const resData = await listResourceFoldersAndFiles(req.uid!);
      const selectedDocs = resourceIds.length
        ? resData.files.filter((f) => resourceIds.includes(f.id))
        : [];
      const docCorpus = selectedDocs
        .map(
          (f, i) =>
            `[RESOURCE ${i + 1}: ${f.title} (${f.filename})]\n${(f.extractedText || '').slice(0, 4500)}`,
        )
        .join('\n\n');

      const response = await generateWithFallback(ai, {
        contents:
          `Study Mode Request: ${mode}\nSubject: ${subject}\nTopic / Prompt: ${topic}\n` +
          (docCorpus ? `\nGrounded Academic Resources:\n${docCorpus.slice(0, 24000)}` : ''),
        systemInstruction:
          'You are an encouraging, crystal-clear personal study coach inside Papertrail Study Mode (low-stakes formative learning—strictly separate from formal graded exams). ' +
          'Format equations cleanly in LaTeX (`$...$` / `$$...$$`) and comparison tables in valid Markdown tables (`| ... |`). ' +
          'Ground explanations and citations in the student’s uploaded Resource Library documents whenever provided. Produce rich structured output with markdown content, flashcards, and self-check practice questions.',
        thinkingLevel: ThinkingLevel.LOW,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            markdown_content: { type: Type.STRING },
            key_takeaways: { type: Type.ARRAY, items: { type: Type.STRING } },
            flashcards: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  front: { type: Type.STRING },
                  back: { type: Type.STRING },
                },
                required: ['front', 'back'],
              },
            },
            practice_quiz: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  question: { type: Type.STRING },
                  options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  answer: { type: Type.STRING },
                  explanation: { type: Type.STRING },
                },
                required: ['question', 'options', 'answer', 'explanation'],
              },
            },
          },
          required: ['title', 'markdown_content', 'key_takeaways', 'flashcards', 'practice_quiz'],
        },
      });

      const generated = extractJsonFromText(response.text || '{}');
      const saved = await createStudyArtifact(req.uid!, {
        artifact_type: mode,
        title: String(generated.title || `${subject}: ${topic}`),
        subject,
        topic,
        resource_ids: resourceIds,
        content: generated,
      });

      res.json({
        artifact: {
          id: saved.id,
          artifact_type: saved.artifactType,
          title: saved.title,
          subject: saved.subject,
          topic: saved.topic,
          resource_ids: saved.resourceIdsJson || [],
          content: saved.contentJson || generated,
          created_at: saved.createdAt,
        },
      });
    } catch (error: any) {
      const formatted = formatGeminiError(error, 'Study companion generation failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  /* ---------- Examination Analytics (/api/cloud/analytics/*) ---------- */

  app.get('/api/cloud/analytics/overview', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const overview = await getTeacherAnalyticsOverview(req.uid!);
      res.json(overview);
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to compute teacher analytics.' });
    }
  });

  app.get('/api/cloud/analytics/student', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const analytics = await getStudentPersonalAnalytics(req.uid!);
      res.json(analytics);
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to compute student analytics.' });
    }
  });

  /* ---------- Adaptive Engine, Custom Palette AI, YouTube Plugin & Enterprise Quota Console ---------- */
  registerAdaptiveAndQuotaRoutes(app);

  /* ---------- Advanced Assessment Intelligence APIs (item QA, differentiation, collusion, translation, rubrics, study plans) ---------- */
  registerAdvancedAiRoutes(app);

  /* ---------- Platform resilience & debate reasoning ---------- */

  app.get('/api/platform/resilience', (_req, res) => {
    // Static capability summary: let Vercel's CDN answer repeated reads.
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    res.json({
      ok: true,
      authTiers: ['primary_provider', 'cached_jwks', 'offline_session'],
      databaseTiers: ['primary_postgres', 'encrypted_local_snapshot'],
      aiPipeline: ['strict_contract', 'ethical_review', 'reasoning_router', 'teacher_review'],
      backendPaperAccess: 'full',
      coachPaperAccess: 'teacher_controlled',
    });
  });

  app.post('/api/ai/debate-grade', requireAuth, (req: AuthedRequest, res) => {
    const validation = validateContract(debateGradingRequestSchema, req.body);
    if (!validation.ok) {
      res.status(400).json({ error: 'Invalid debate grading payload.', issues: validation.issues });
      return;
    }
    const grading = gradeDebateSubmission(validation.data);
    res.json({
      ok: true,
      grading,
      prompt: buildDebateGradingPrompt(validation.data),
      modelRouting: grading.modelRouting,
      teacherReviewRequired: true,
    });
  });

  /* ---------- Scalable diagram generation ---------- */

  const diagramService = createDiagramService();
  const diagramBuckets = new Map<string, TokenBucket>();
  const diagramBucketFor = (uid: string) => {
    let bucket = diagramBuckets.get(uid);
    if (!bucket) {
      bucket = new TokenBucket({ capacity: 40, refillPerSecond: 0.5 });
      diagramBuckets.set(uid, bucket);
    }
    return bucket;
  };

  app.post('/api/diagrams/generate', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const body = req.body || {};
      const specs = Array.isArray(body.specs) ? body.specs : body.spec ? [body.spec] : null;
      if (!specs) {
        res.status(400).json({ error: 'Send { spec } or { specs: [...] }.' });
        return;
      }
      const bucket = diagramBucketFor(req.uid!);
      if (!bucket.tryConsume(Math.max(1, Math.min(20, specs.length)))) {
        res.status(429).json({ error: 'Too many diagram requests. Try again shortly.' });
        return;
      }
      res.json(await diagramService.generateBatch(specs));
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not generate diagrams.' });
    }
  });

  /* ---------- Guest access firewall & appeals ---------- */

  const guestService = new GuestAccessService({
    store: new DrizzleGuestStore(),
    aiReview: async (prompt) => {
      const response = await completeJsonWithFallback<Record<string, unknown>>({
        task: 'general_reasoning',
        prompt,
        systemPrompt: 'You are a fair school appeal reviewer. Return strict JSON only.',
        temperature: 0,
        maxTokens: 400,
      });
      return response.data;
    },
  });

  const readGuestCookie = (header: string | undefined): string | null => {
    if (!header) return null;
    for (const part of header.split(';')) {
      const [key, ...rest] = part.trim().split('=');
      if (key === 'pt_guest') return rest.join('=');
    }
    return null;
  };
  const verifyGuest = async (header: string | undefined): Promise<string | null> => {
    const token = readGuestCookie(header);
    if (!token) return null;
    const result = await verifyGuestCookie(token, guestService.cookieSecret);
    return result.ok ? result.guestUid : null;
  };

  app.post('/api/guest/session', async (req, res) => {
    try {
      const result = await guestService.startSession({
        headers: req.headers as Record<string, string | string[] | undefined>,
        guestUidFromCookie: (await verifyGuest(req.headers.cookie)) || undefined,
        guestUidFromClient: typeof req.body?.guestUid === 'string' ? req.body.guestUid : undefined,
        deviceFingerprint:
          typeof req.body?.deviceFingerprint === 'string' ? req.body.deviceFingerprint : undefined,
      });
      res.setHeader('Set-Cookie', result.cookieHeader);
      const { matchedGuestUids: _matched, ...safeDecision } = result.decision;
      res.status(result.statusCode).json({ ...result, decision: safeDecision });
    } catch {
      res.status(500).json({ error: 'Could not open a guest session.' });
    }
  });

  app.get('/api/guest/status', async (req, res) => {
    try {
      const guestUid =
        (await verifyGuest(req.headers.cookie)) ||
        (typeof req.query.guestUid === 'string' ? req.query.guestUid : '');
      if (!guestUid) {
        res.status(400).json({ error: 'No guest session found.' });
        return;
      }
      const result = await guestService.getStatus(guestUid);
      res.status(result.statusCode).json(result);
    } catch {
      res.status(500).json({ error: 'Could not read the guest session.' });
    }
  });

  app.post('/api/guest/appeal', async (req, res) => {
    try {
      const guestUid =
        (await verifyGuest(req.headers.cookie)) ||
        (typeof req.body?.guestUid === 'string' ? req.body.guestUid : '');
      if (!guestUid) {
        res.status(400).json({ error: 'A guest session is required.' });
        return;
      }
      const result = await guestService.submitAppeal({
        guestUid,
        appealText: String(req.body?.appealText || req.body?.reason || ''),
      });
      res.status(result.statusCode).json(result);
    } catch {
      res.status(500).json({ error: 'Could not review the appeal.' });
    }
  });

  /* ---------- RBAC & admin management ---------- */

  app.get('/api/admin/roles/me', requireAuth, async (req: AuthedRequest, res) => {
    try {
      res.json({ actor: await loadRbacActor(req) });
    } catch {
      res.status(500).json({ error: 'Could not load your role.' });
    }
  });

  app.get('/api/admin/roles', requireAuth, requireRole('sub_admin'), async (req: RbacRequest, res) => {
    const actor = req.rbacActor!;
    if (actor.role === 'sub_admin' && !hasPermission(actor, 'can_view_audit_logs')) {
      res.status(403).json({ error: 'Forbidden: no permission to view the admin panel.' });
      return;
    }
    try {
      const search = typeof req.query.search === 'string' ? req.query.search : '';
      res.json({ actor, users: await listRoleAssignments(search) });
    } catch {
      res.status(500).json({ error: 'Could not list users.' });
    }
  });

  const adminService = new AdminService(new DrizzleAdminStore());

  app.post('/api/admin/roles/bootstrap', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const configuredOwner = isOwner({ uid: req.uid, email: req.email }, parseOwnerPolicy());
      const existing = await hasAnyAdminAssignment();
      const decision = configuredOwner
        ? { allowed: true, reason: 'Recognized product owner from ADMIN_OWNER_EMAILS.' }
        : canClaimInitialAdmin({
            actor: req.uid ? { uid: req.uid } : null,
            existingAdminCount: existing ? 1 : 0,
            providedSecret: String(req.body?.setupKey || ''),
            expectedSecret: process.env.ADMIN_BOOTSTRAP_SECRET,
          });
      if (!decision.allowed) {
        res.status(403).json({ error: decision.reason });
        return;
      }
      const claimedRole = configuredOwner ? 'owner' : 'admin';
      const assignment = await upsertRoleAssignment({
        userUid: req.uid!,
        email: req.email,
        role: claimedRole,
        permissions: [],
      });
      await appendAdminAuditLog(
        buildAuditEntry({
          actor: { uid: req.uid!, role: 'admin' },
          targetUid: req.uid!,
          action: 'admin_bootstrap_claimed',
          detail: { reason: decision.reason },
        }),
      );
      res.json({ ok: true, actor: { uid: req.uid, email: req.email, role: claimedRole }, assignment });
    } catch {
      res.status(500).json({ error: 'Could not claim admin access.' });
    }
  });

  app.post('/api/admin/roles/assign', requireAuth, requireRole('admin'), async (req: RbacRequest, res) => {
    try {
      const result = await adminService.assignRole(req.rbacActor!, req.body || {});
      res.status(result.statusCode).json(result.body);
    } catch {
      res.status(500).json({ error: 'Could not update the role.' });
    }
  });

  app.get('/api/admin/appeals', requireAuth, requirePermission('can_review_appeals'), async (req: RbacRequest, res) => {
    try {
      const result = await adminService.listAppeals(req.rbacActor!);
      res.status(result.statusCode).json(result.body);
    } catch {
      res.status(500).json({ error: 'Could not load appeals.' });
    }
  });

  app.post(
    '/api/admin/appeals/override',
    requireAuth,
    requirePermission('can_review_appeals'),
    async (req: RbacRequest, res) => {
      try {
        const result = await adminService.overrideAppeal(req.rbacActor!, {
          appealId: String(req.body?.appealId || ''),
          approved: req.body?.approved,
          note: req.body?.note,
        });
        res.status(result.statusCode).json(result.body);
      } catch {
        res.status(500).json({ error: 'Could not override the appeal.' });
      }
    },
  );

  app.get('/api/admin/audit-logs', requireAuth, requirePermission('can_view_audit_logs'), async (req: RbacRequest, res) => {
    try {
      const result = await adminService.listAudit(req.rbacActor!, {
        action: typeof req.query.action === 'string' ? req.query.action : undefined,
        actorUid: typeof req.query.actorUid === 'string' ? req.query.actorUid : undefined,
      });
      res.status(result.statusCode).json(result.body);
    } catch {
      res.status(500).json({ error: 'Could not load audit logs.' });
    }
  });

  app.get(
    '/api/admin/audit-logs/ledger',
    requireAuth,
    requirePermission('can_view_audit_logs'),
    async (_req: RbacRequest, res) => {
      try {
        const logs = await listAdminAuditLogs(200);
        const chronological = [...logs].reverse();
        const verification = await verifyAuditLedger(chronological);
        res.json({
          head: await getLatestAuditEntryHash(),
          merkleRoot: verification.merkleRoot,
          valid: verification.valid,
          brokenAtIndex: verification.brokenAtIndex,
          entries: logs.slice(0, 50),
        });
      } catch {
        res.status(500).json({ error: 'Could not verify the audit ledger.' });
      }
    },
  );

  app.get('/api/admin/invites', requireAuth, requireRole('sub_admin'), async (req: RbacRequest, res) => {
    const actor = req.rbacActor!;
    if (!hasPermission(actor, 'can_invite_members') && !hasPermission(actor, 'can_view_audit_logs')) {
      res.status(403).json({ error: 'Forbidden: no permission to manage invites.' });
      return;
    }
    try {
      res.json({ invites: await listInvites() });
    } catch {
      res.status(500).json({ error: 'Could not load invites.' });
    }
  });

  app.post('/api/admin/invites', requireAuth, requireRole('sub_admin'), async (req: RbacRequest, res) => {
    const actor = req.rbacActor!;
    if (!hasPermission(actor, 'can_invite_members')) {
      res.status(403).json({ error: 'Forbidden: no permission to create invites.' });
      return;
    }
    try {
      const draft = buildInviteDraft(req.body || {});
      if (draft.role !== 'member' && actor.role === 'sub_admin') {
        res.status(403).json({ error: 'Only admins can invite sub-admins or admins.' });
        return;
      }
      const nowMs = Date.now();
      const code = generateInviteCode((length) => crypto.randomBytes(length));
      const invite = await createInvite({
        codeHash: await hashInviteCode(code),
        role: draft.role,
        permissions: draft.permissions,
        createdBy: actor.uid,
        expiresAtMs: nowMs + draft.expiresInHours * 3_600_000,
        note: draft.note,
      });
      await appendAdminAuditLog(
        buildAuditEntry({
          actor: { uid: actor.uid, role: actor.role },
          targetUid: '',
          action: 'invite_created',
          detail: { inviteId: invite.id, role: invite.role, expiresAtMs: invite.expiresAtMs },
        }),
      );
      res.json({ invite, code });
    } catch {
      res.status(500).json({ error: 'Could not create the invite.' });
    }
  });

  app.post('/api/admin/invites/:id/revoke', requireAuth, requireRole('sub_admin'), async (req: RbacRequest, res) => {
    const actor = req.rbacActor!;
    if (!hasPermission(actor, 'can_invite_members')) {
      res.status(403).json({ error: 'Forbidden: no permission to revoke invites.' });
      return;
    }
    try {
      const id = String(req.params.id || '');
      if (!(await revokeInvite(id))) {
        res.status(404).json({ error: 'That invite is already used or revoked.' });
        return;
      }
      await appendAdminAuditLog(
        buildAuditEntry({
          actor: { uid: actor.uid, role: actor.role },
          targetUid: '',
          action: 'invite_revoked',
          detail: { inviteId: id },
        }),
      );
      res.json({ ok: true, inviteId: id });
    } catch {
      res.status(500).json({ error: 'Could not revoke the invite.' });
    }
  });

  app.post('/api/admin/invites/redeem', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const nowMs = Date.now();
      const code = String(req.body?.code || '');
      const invite = await findInviteByCodeHash(await hashInviteCode(code));
      const decision = canRedeemInvite(invite, { nowMs, redeemerUid: req.uid });
      if (!invite || !decision.ok) {
        const status = decision.status === 'redeemed' ? 409 : 410;
        res.status(status).json({ error: decision.reason });
        return;
      }
      if (!(await consumeInvite(invite.id, req.uid!, nowMs))) {
        res.status(409).json({ error: 'This invite code has already been used.' });
        return;
      }
      const existing = await getRoleAssignment(req.uid!);
      const role = effectiveInvitedRole(existing?.role, invite.role);
      const permissions =
        role === 'sub_admin'
          ? [...(existing?.role === 'sub_admin' ? existing.permissions : []), ...invite.permissions]
          : [];
      const assignment = await upsertRoleAssignment({
        userUid: req.uid!,
        email: req.email,
        role,
        permissions,
        grantedBy: invite.createdBy,
      });
      await appendAdminAuditLog(
        buildAuditEntry({
          actor: { uid: req.uid!, role: existing?.role || 'member' },
          targetUid: req.uid!,
          action: 'invite_redeemed',
          detail: { inviteId: invite.id, role, grantedBy: invite.createdBy },
        }),
      );
      res.json({ ok: true, assignment });
    } catch {
      res.status(500).json({ error: 'Could not redeem the invite.' });
    }
  });

  app.post(
    '/api/admin/guests/:guestUid/restriction',
    requireAuth,
    requirePermission('can_restrict_or_unban_users'),
    async (req: RbacRequest, res) => {
      const guestUid = String(req.params.guestUid || '');
      const status = req.body?.status === 'restricted' ? 'restricted' : 'active';
      const reason = String(req.body?.reason || '').slice(0, 300);
      try {
        const guestStore = new DrizzleGuestStore();
        const identity = await guestStore.getIdentity(guestUid);
        if (!identity) {
          res.status(404).json({ error: 'Guest not found.' });
          return;
        }
        await guestStore.updateIdentity(guestUid, {
          status,
          restrictionReason: status === 'restricted' ? reason : '',
          temporaryPassUntilMs: status === 'restricted' ? identity.temporaryPassUntilMs : null,
        });
        await appendAdminAuditLog(
          buildAuditEntry({
            actor: { uid: req.rbacActor!.uid, role: req.rbacActor!.role },
            targetUid: guestUid,
            action: status === 'restricted' ? 'guest_restricted' : 'guest_unrestricted',
            detail: { reason },
          }),
        );
        res.json({ ok: true, guestUid, status });
      } catch {
        res.status(500).json({ error: 'Could not update the guest restriction.' });
      }
    },
  );

  /* ---------- Security: credential generation & encrypted exam vault ---------- */

  const securitySigningSecret =
    process.env.PT_JOIN_CODE_SECRET ||
    process.env.SESSION_SECRET ||
    crypto
      .createHash('sha256')
      .update(`papertrail-join-code:${process.env.VERCEL_URL || 'local'}:${process.env.K_SERVICE || ''}`)
      .digest('hex');
  const securityBuckets = new Map<string, TokenBucket>();
  const securityBucketFor = (uid: string) => {
    let bucket = securityBuckets.get(uid);
    if (!bucket) {
      bucket = new TokenBucket({ capacity: 30, refillPerSecond: 0.5 });
      securityBuckets.set(uid, bucket);
    }
    return bucket;
  };

  app.post('/api/security/generate-password', requireAuth, (req: AuthedRequest, res) => {
    if (!securityBucketFor(req.uid!).tryConsume()) {
      res.status(429).json({ error: 'Too many security requests. Try again shortly.' });
      return;
    }
    const mode = String(req.body?.mode || 'password');
    try {
      if (mode === 'passphrase') {
        res.json({
          ok: true,
          mode,
          ...generatePassphrase({
            words: Number(req.body?.words) || 5,
            separator: typeof req.body?.separator === 'string' ? req.body.separator : '-',
            capitalize: Boolean(req.body?.capitalize),
            injectNumber: req.body?.injectNumber !== false,
          }),
        });
        return;
      }
      if (mode === 'join_codes') {
        const batch = generateStudentPinBatch({
          count: Number(req.body?.count) || 10,
          secret: securitySigningSecret,
          prefix: typeof req.body?.prefix === 'string' ? req.body.prefix : 'PT',
          expiresAtMs: Number(req.body?.expiresAtMs) || undefined,
          segments: Number(req.body?.segments) || 2,
          segmentLength: Number(req.body?.segmentLength) || 4,
        });
        res.json({
          ok: true,
          mode,
          expiresAtMs: batch.expiresAtMs,
          codes: batch.codes.map((entry) => ({
            code: entry.code,
            token: entry.token,
            expiresAtMs: entry.expiresAtMs,
          })),
        });
        return;
      }
      res.json({
        ok: true,
        mode: 'password',
        ...generateExamPassword({
          length: Number(req.body?.length) || 24,
          includeUppercase: req.body?.includeUppercase !== false,
          includeLowercase: req.body?.includeLowercase !== false,
          includeNumbers: req.body?.includeNumbers !== false,
          includeSymbols: req.body?.includeSymbols !== false,
          excludeAmbiguous: Boolean(req.body?.excludeAmbiguous),
        }),
      });
    } catch {
      res.status(400).json({ error: 'Could not generate credentials with those options.' });
    }
  });

  app.post('/api/security/vault/lock', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const rawPayload = req.body?.payload;
      const payload =
        typeof rawPayload === 'string' ? rawPayload : rawPayload && typeof rawPayload === 'object' ? rawPayload : null;
      if (payload == null) {
        res.status(400).json({ error: 'A paper or answer-key payload is required.' });
        return;
      }
      if (JSON.stringify(payload).length > 2_000_000) {
        res.status(413).json({ error: 'The vault payload is too large.' });
        return;
      }
      const generated = !req.body?.password;
      const password = generated
        ? generateExamPassword({ length: 24, excludeAmbiguous: true }).password
        : String(req.body.password);
      if (password.length < 12 || password.length > 200) {
        res.status(400).json({ error: 'Vault passwords must be 12-200 characters.' });
        return;
      }
      const notBeforeMs = Number(req.body?.notBeforeMs) || 0;
      const notAfterMs = req.body?.notAfterMs == null ? null : Number(req.body.notAfterMs);
      if (notAfterMs != null && notAfterMs <= notBeforeMs) {
        res.status(400).json({ error: 'The unlock window is invalid.' });
        return;
      }
      const aad = `vault:${req.uid}:${String(req.body?.assessmentId || req.body?.label || 'general').slice(0, 200)}`;
      const envelope = encryptVaultPayload(payload, password, { aad, notBeforeMs, notAfterMs });
      const record = await createSecurityVault({
        ownerUid: req.uid!,
        assessmentId: req.body?.assessmentId,
        label: req.body?.label,
        envelope,
        passwordHash: hashPassword(password),
        notBeforeMs,
        notAfterMs,
      });
      res.status(201).json({ ok: true, vault: toSummary(record), generatedPassword: generated ? password : undefined });
    } catch {
      res.status(500).json({ error: 'Could not lock the exam vault.' });
    }
  });

  app.get('/api/security/vaults', requireAuth, async (req: AuthedRequest, res) => {
    try {
      res.json({ vaults: (await listSecurityVaults(req.uid!)).map(toSummary) });
    } catch {
      res.status(500).json({ error: 'Could not list your locked exams.' });
    }
  });

  app.post('/api/security/vault/unlock', requireAuth, async (req: AuthedRequest, res) => {
    const vaultId = String(req.body?.vaultId || '');
    const password = String(req.body?.password || '');
    if (!vaultId || !password) {
      res.status(400).json({ error: 'vaultId and password are required.' });
      return;
    }
    try {
      const record = await getSecurityVault(req.uid!, vaultId);
      if (!record) {
        res.status(404).json({ error: 'Locked exam not found.' });
        return;
      }
      if (!verifyPassword(password, record.passwordHash)) {
        res.status(403).json({ error: 'Wrong password.', code: 'wrong-password' });
        return;
      }
      const payload = decryptVaultPayload(record.envelope, password, { aad: record.envelope.aad });
      res.json({ ok: true, vault: toSummary(record), payload });
    } catch (error: any) {
      if (error instanceof VaultError) {
        res.status(error.statusCode).json({ error: error.message, code: error.code });
        return;
      }
      res.status(500).json({ error: 'Could not unlock the vault.' });
    }
  });

  app.delete('/api/security/vault/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const removed = await deleteSecurityVault(req.uid!, req.params.id);
      res.status(removed ? 200 : 404).json(removed ? { ok: true } : { error: 'Locked exam not found.' });
    } catch {
      res.status(500).json({ error: 'Could not delete the vault.' });
    }
  });

  const joinCodeStore = new DrizzleJoinCodeRedemptionStore();
  app.post('/api/security/join-codes/consume', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const result = await consumeJoinCode({
        store: joinCodeStore,
        token: String(req.body?.token || ''),
        secret: securitySigningSecret,
        consumedBy: req.uid!,
      });
      res.status(result.statusCode).json(result);
    } catch {
      res.status(500).json({ error: 'Could not redeem the join code.' });
    }
  });

  /* ---------- Unmatched API JSON Fallback & Static SPA / Vite Middleware ---------- */

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  const distDir = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  /* ---------- HTTP + WebSocket Live Voice Coach (/ws/live) ---------- */

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const wssTranslate = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname === '/ws/live') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } else if (pathname === '/ws/live-translate') {
      wssTranslate.handleUpgrade(req, socket, head, (ws) => {
        wssTranslate.emit('connection', ws, req);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', async (ws: WebSocket, req) => {
    let liveSession: any = null;
    const sendSafe = (payload: Record<string, unknown>) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
      }
    };

    try {
      const ai = createGeminiClient();
      const url = new URL(req.url || '/ws/live', 'http://localhost');
      const topic = url.searchParams.get('topic') || 'IB MYP / TEA Humanities & Assessment Practice';
      const voiceMode = url.searchParams.get('mode') || 'oral_tutor';
      const systemInstruction =
        voiceMode === 'coffee_debate'
          ? `You are a warm, witty, calm coffee-shop intellectual sparring partner helping a student unwind and explore ideas on: "${topic}". ` +
            'Speak as if sitting across a quiet café table — zero judgment, zero exam panic, friendly curiosity. Challenge one assumption gently at a time, invite them to think out loud in short conversational bursts, and nudge them toward sharp evidence and nuance.'
          : `You are an encouraging, crisp oral assessment tutor helping a student practise speaking aloud about: ${topic}. ` +
            'Ask one focused question at a time, listen to their reasoning, point out one strength and one follow-up probe, and keep spoken turns brief.';

      liveSession = await ai.live.connect({
        model: 'gemini-4-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceMode === 'coffee_debate' ? 'Puck' : 'Zephyr' } },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction,
        },
        callbacks: {
          onopen: () => {
            sendSafe({ type: 'ready' });
          },
          onmessage: (msg: any) => {
            if (msg?.serverContent?.interrupted) {
              sendSafe({ type: 'interrupted' });
              return;
            }
            const parts = msg?.serverContent?.modelTurn?.parts || [];
            for (const part of parts) {
              if (part?.inlineData?.data) {
                sendSafe({ type: 'audio', data: part.inlineData.data });
              }
            }
            if (msg?.serverContent?.inputTranscription?.text) {
              sendSafe({ type: 'input_transcript', text: msg.serverContent.inputTranscription.text });
            }
            if (msg?.serverContent?.outputTranscription?.text) {
              sendSafe({ type: 'output_transcript', text: msg.serverContent.outputTranscription.text });
            }
            if (msg?.serverContent?.turnComplete) {
              sendSafe({ type: 'turn_complete' });
            }
          },
          onerror: (err: any) => {
            sendSafe({ type: 'error', message: err?.message || 'Live voice session encountered an error.' });
          },
          onclose: () => {
            sendSafe({ type: 'closed' });
          },
        },
      });
    } catch (error: any) {
      sendSafe({ type: 'error', message: error?.message || 'Could not start Gemini Live Voice session.' });
      ws.close();
      return;
    }

    ws.on('message', (raw) => {
      if (!liveSession) return;
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'audio' && typeof msg.data === 'string') {
          liveSession.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.type === 'text' && typeof msg.text === 'string') {
          liveSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: msg.text }] }],
            turnComplete: true,
          });
        } else if (msg.type === 'close') {
          liveSession.close();
        }
      } catch {}
    });

    ws.on('close', () => {
      try {
        liveSession?.close();
      } catch {}
    });
  });

  /* ---------- HTTP + WebSocket Live Speech-to-Speech Translation (/ws/live-translate) ---------- */

  wssTranslate.on('connection', async (ws: WebSocket, req) => {
    let liveSession: any = null;
    const sendSafe = (payload: Record<string, unknown>) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
      }
    };

    try {
      const liveAi = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        apiVersion: 'v1beta',
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
      const url = new URL(req.url || '/ws/live-translate', 'http://localhost');
      const targetLang = String(url.searchParams.get('target') || 'es').replace(/[^a-zA-Z-]/g, '').slice(0, 12) || 'es';

      liveSession = await liveAi.live.connect({
        model: 'gemini-4-live-translate',
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          translationConfig: {
            targetLanguageCode: targetLang,
            echoTargetLanguage: false,
          },
        } as any,
        callbacks: {
          onopen: () => {
            sendSafe({ type: 'ready', target: targetLang });
          },
          onmessage: (msg: any) => {
            if (msg?.serverContent?.interrupted) {
              sendSafe({ type: 'interrupted' });
              return;
            }
            const parts = msg?.serverContent?.modelTurn?.parts || [];
            for (const part of parts) {
              if (part?.inlineData?.data) {
                sendSafe({ type: 'audio', data: part.inlineData.data });
              }
            }
            if (msg?.serverContent?.inputTranscription?.text) {
              sendSafe({ type: 'input_transcript', text: msg.serverContent.inputTranscription.text });
            }
            if (msg?.serverContent?.outputTranscription?.text) {
              sendSafe({ type: 'output_transcript', text: msg.serverContent.outputTranscription.text });
            }
            if (msg?.serverContent?.turnComplete) {
              sendSafe({ type: 'turn_complete' });
            }
          },
          onerror: (err: any) => {
            sendSafe({ type: 'error', message: err?.message || 'Live speech translation encountered an error.' });
          },
          onclose: () => {
            sendSafe({ type: 'closed' });
          },
        },
      });
    } catch (error: any) {
      sendSafe({ type: 'error', message: error?.message || 'Could not start Live Speech Translation.' });
      ws.close();
      return;
    }

    ws.on('message', (raw) => {
      if (!liveSession) return;
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'audio' && typeof msg.data === 'string') {
          liveSession.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.type === 'close') {
          liveSession.close();
        }
      } catch {}
    });

    ws.on('close', () => {
      try {
        liveSession?.close();
      } catch {}
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`Papertrail server listening on http://localhost:${PORT}`);
    });
  }

  return app;
}

if (process.env.NODE_ENV !== 'production') {
  startServer().catch((err) => {
    console.error('Failed to start Papertrail server:', err);
    process.exit(1);
  });
}

export { app, startServer };
export default app;
