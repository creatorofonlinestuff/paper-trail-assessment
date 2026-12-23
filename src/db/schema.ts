import { relations } from 'drizzle-orm';
import {
  boolean,
  bigserial,
  bigint,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default(''),
  username: text('username').unique(),
  passwordHash: text('password_hash'),
  authType: text('auth_type').notNull().default('firebase'),
  role: text('role').notNull().default('student'),
  activeView: text('active_view').notNull().default('teacher'),
  isAdmin: boolean('is_admin').notNull().default(false),
  isItStaff: boolean('is_it_staff').notNull().default(false),
  palette: text('palette').notNull().default('roseberry-mint'),
  studentCode: text('student_code'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const subjects = pgTable('subjects', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUid: text('owner_uid').notNull(),
  name: text('name').notNull(),
  parentId: text('parent_id'),
  nodeLevel: text('node_level').notNull().default('subject'),
  sortOrder: integer('sort_order').notNull().default(0),
  curriculum: text('curriculum').notNull().default('IB MYP'),
  description: text('description').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const criteria = pgTable('criteria', {
  id: uuid('id').primaryKey().defaultRandom(),
  subjectId: uuid('subject_id')
    .references(() => subjects.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  maxLevel: doublePrecision('max_level').notNull().default(8),
  descriptor: text('descriptor').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const assessments = pgTable('assessments', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUid: text('owner_uid').notNull(),
  subjectId: uuid('subject_id').references(() => subjects.id, { onDelete: 'set null' }),
  subSubjectId: text('sub_subject_id'),
  topicId: text('topic_id'),
  termId: uuid('term_id'),
  curriculumTopicId: uuid('curriculum_topic_id'),
  subjectLabel: text('subject_label').notNull().default(''),
  title: text('title').notNull(),
  topic: text('topic').notNull().default(''),
  grade: text('grade').notNull().default(''),
  instructions: text('instructions').notNull().default(''),
  durationMinutes: integer('duration_minutes').notNull().default(60),
  status: text('status').notNull().default('draft'),
  code: text('code').notNull().unique(),
  practiceOnly: boolean('practice_only').notNull().default(false),
  multipleAttempts: boolean('multiple_attempts').notNull().default(true),
  attemptLimit: integer('attempt_limit').notNull().default(0),
  resumeAllowed: boolean('resume_allowed').notNull().default(true),
  autoSubmit: boolean('auto_submit').notNull().default(true),
  resultsPublished: boolean('results_published').notNull().default(false),
  revealResponses: boolean('reveal_responses').notNull().default(false),
  revealMarks: boolean('reveal_marks').notNull().default(true),
  revealFeedback: boolean('reveal_feedback').notNull().default(true),
  allowPeerViewing: boolean('allow_peer_viewing').notNull().default(false),
  allowPeerGrading: boolean('allow_peer_grading').notNull().default(false),
  peerAnonymize: boolean('peer_anonymize').notNull().default(true),
  deliveryMode: text('delivery_mode').notNull().default('browser'),
  lockdownUrl: text('lockdown_url'),
  sebBrowserExamKey: text('seb_browser_exam_key').notNull().default(''),
  sebConfigKeyHash: text('seb_config_key_hash').notNull().default(''),
  sebRequireHash: boolean('seb_require_hash').notNull().default(false),
  sebQuitPasswordHash: text('seb_quit_password_hash').notNull().default(''),
  sebAllowStandardBrowser: boolean('seb_allow_standard_browser').notNull().default(false),
  examStakes: text('exam_stakes').notNull().default('FA'),
  weightPercent: doublePrecision('weight_percent').notNull().default(100),
  scheduledStartAt: timestamp('scheduled_start_at'),
  sealUntilStart: boolean('seal_until_start').notNull().default(false),
  referenceFilesJson: jsonb('reference_files_json')
    .$type<Array<{ name: string; mime: string; data_url: string; text_excerpt?: string }>>()
    .notNull()
    .default([]),
  blueprintJson: jsonb('blueprint_json').$type<Record<string, any> | null>(),
  peerRubricJson: jsonb('peer_rubric_json')
    .$type<Array<{ id: string; title: string; maxPoints: number; guidance: string }>>()
    .notNull()
    .default([]),
  globalContext: text('global_context').notNull().default(''),
  ibProgramme: text('ib_programme').notNull().default('MYP 4–5'),
  schoolProfile: text('school_profile').notNull().default(''),
  focusLockEnabled: boolean('focus_lock_enabled').notNull().default(true),
  maxFocusWarnings: integer('max_focus_warnings').notNull().default(3),
  blockClipboard: boolean('block_clipboard').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('assessments_owner_keyset_idx').on(table.ownerUid, table.updatedAt, table.id),
  index('assessments_owner_created_idx').on(table.ownerUid, table.createdAt),
]);

export const questions = pgTable('questions', {
  id: uuid('id').primaryKey().defaultRandom(),
  assessmentId: uuid('assessment_id')
    .references(() => assessments.id, { onDelete: 'cascade' })
    .notNull(),
  position: integer('position').notNull().default(0),
  parentId: text('parent_id').notNull().default(''),
  subpartStyle: text('subpart_style').notNull().default('alpha'),
  label: text('label').notNull().default(''),
  prompt: text('prompt').notNull(),
  source: text('source').notNull().default(''),
  imageDataUrl: text('image_data_url').notNull().default(''),
  mediaCaption: text('media_caption').notNull().default(''),
  videoDataUrl: text('video_data_url').notNull().default(''),
  youtubeUrl: text('youtube_url').notNull().default(''),
  youtubeStart: integer('youtube_start').notNull().default(0),
  youtubeEnd: integer('youtube_end').notNull().default(0),
  geogebraConfig: text('geogebra_config').notNull().default(''),
  graphConfig: text('graph_config').notNull().default(''),
  splitStimulus: boolean('split_stimulus').notNull().default(false),
  proofMode: boolean('proof_mode').notNull().default(false),
  bloomLevel: text('bloom_level').notNull().default(''),
  referenceFilesJson: jsonb('reference_files_json')
    .$type<Array<{ name: string; mime: string; data_url: string; text_excerpt?: string }>>()
    .notNull()
    .default([]),
  questionType: text('question_type').notNull().default('long'),
  options: jsonb('options').$type<string[]>().notNull().default([]),
  marks: doublePrecision('marks').notNull().default(1),
  criteriaJson: jsonb('criteria_json').$type<Array<{ criterion_id: string; max_marks: number }>>().notNull().default([]),
  answerKey: text('answer_key').notNull().default(''),
  explanation: text('explanation').notNull().default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('questions_assessment_position_idx').on(table.assessmentId, table.position),
  index('questions_assessment_updated_keyset_idx').on(table.assessmentId, table.updatedAt, table.id),
]);

export const attempts = pgTable('attempts', {
  id: uuid('id').primaryKey().defaultRandom(),
  assessmentId: uuid('assessment_id')
    .references(() => assessments.id, { onDelete: 'cascade' })
    .notNull(),
  studentUid: text('student_uid').notNull(),
  studentName: text('student_name').notNull().default(''),
  joinedAt: timestamp('joined_at').defaultNow().notNull(),
  startedAt: timestamp('started_at').defaultNow().notNull(),
  endsAt: timestamp('ends_at').notNull(),
  submittedAt: timestamp('submitted_at'),
  status: text('status').notNull().default('in_progress'),
  extraTimeMinutes: integer('extra_time_minutes').notNull().default(0),
  questionIds: jsonb('question_ids').$type<string[] | null>(),
  resultVisibilityOverride: text('result_visibility_override').notNull().default('inherit'),
  publishedAt: timestamp('published_at'),
  focusLossCount: integer('focus_loss_count').notNull().default(0),
  focusLossPardoned: integer('focus_loss_pardoned').notNull().default(0),
  unlockedAt: timestamp('unlocked_at'),
  focusAwaySeconds: integer('focus_away_seconds').notNull().default(0),
  proctorLocked: boolean('proctor_locked').notNull().default(false),
  isPaused: boolean('is_paused').notNull().default(false),
  pausedAt: timestamp('paused_at'),
  pausedRemainingSeconds: integer('paused_remaining_seconds'),
  aiReportJson: jsonb('ai_report_json').$type<Record<string, any> | null>(),
  markingStatus: text('marking_status').notNull().default('pending'),
  flightChainStatus: text('flight_chain_status').notNull().default('UNAVAILABLE'),
  flightEventCount: integer('flight_event_count').notNull().default(0),
  flightPasteBurstCount: integer('flight_paste_burst_count').notNull().default(0),
  flightBlurCount: integer('flight_blur_count').notNull().default(0),
  flightHeadHash: text('flight_head_hash'),
  flightVerifiedAt: timestamp('flight_verified_at'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('attempts_assessment_joined_idx').on(table.assessmentId, table.joinedAt),
  index('attempts_student_joined_idx').on(table.studentUid, table.joinedAt),
  index('attempts_assessment_status_idx').on(table.assessmentId, table.status),
  index('attempts_assessment_updated_keyset_idx').on(table.assessmentId, table.updatedAt, table.id),
]);

export const responses = pgTable(
  'responses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    attemptId: uuid('attempt_id')
      .references(() => attempts.id, { onDelete: 'cascade' })
      .notNull(),
    questionId: uuid('question_id')
      .references(() => questions.id, { onDelete: 'cascade' })
      .notNull(),
    studentUid: text('student_uid').notNull(),
    answerJson: jsonb('answer_json').$type<unknown>(),
    flagged: boolean('flagged').notNull().default(false),
    confidenceWager: integer('confidence_wager'),
    telemetryJson: jsonb('telemetry_json').$type<Record<string, any>>().notNull().default({}),
    marksAwarded: doublePrecision('marks_awarded'),
    criterionMarks: jsonb('criterion_marks').$type<Record<string, number>>().notNull().default({}),
    auditOverrides: jsonb('audit_overrides').$type<Record<string, any>>().notNull().default({}),
    feedback: text('feedback').notNull().default(''),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('responses_attempt_question_idx').on(table.attemptId, table.questionId),
    index('responses_attempt_idx').on(table.attemptId),
    index('responses_student_updated_idx').on(table.studentUid, table.updatedAt),
    index('responses_question_idx').on(table.questionId),
  ],
);

export const peerReviews = pgTable(
  'peer_reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    assessmentId: uuid('assessment_id')
      .references(() => assessments.id, { onDelete: 'cascade' })
      .notNull(),
    attemptId: uuid('attempt_id')
      .references(() => attempts.id, { onDelete: 'cascade' })
      .notNull(),
    questionId: uuid('question_id')
      .references(() => questions.id, { onDelete: 'cascade' })
      .notNull(),
    reviewerUid: text('reviewer_uid').notNull(),
    reviewerName: text('reviewer_name').notNull().default(''),
    marksAwarded: doublePrecision('marks_awarded'),
    criterionMarks: jsonb('criterion_marks').$type<Record<string, number>>().notNull().default({}),
    rubricScoresJson: jsonb('rubric_scores_json').$type<Record<string, number>>().notNull().default({}),
    feedback: text('feedback').notNull().default(''),
    workflowStatus: text('workflow_status').notNull().default('draft'),
    moderatedBy: text('moderated_by'),
    moderationNote: text('moderation_note').notNull().default(''),
    isPublished: boolean('is_published').notNull().default(false),
    publishedAt: timestamp('published_at'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('peer_reviews_attempt_question_reviewer_idx').on(table.attemptId, table.questionId, table.reviewerUid),
    index('peer_reviews_attempt_idx').on(table.attemptId),
  ],
);

export const studyCards = pgTable('study_cards', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUid: text('owner_uid').notNull(),
  subject: text('subject').notNull().default(''),
  front: text('front').notNull(),
  back: text('back').notNull(),
  intervalDays: integer('interval_days').notNull().default(0),
  reviewCount: integer('review_count').notNull().default(0),
  nextReviewAt: timestamp('next_review_at').defaultNow().notNull(),
  lastReviewedAt: timestamp('last_reviewed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const chatMessages = pgTable('chat_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUid: text('owner_uid').notNull(),
  role: text('role').notNull(),
  mode: text('mode').notNull().default('general'),
  content: text('content').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const examMessages = pgTable('exam_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  assessmentId: uuid('assessment_id')
    .references(() => assessments.id, { onDelete: 'cascade' })
    .notNull(),
  attemptId: uuid('attempt_id')
    .references(() => attempts.id, { onDelete: 'cascade' })
    .notNull(),
  senderUid: text('sender_uid').notNull(),
  senderName: text('sender_name').notNull().default(''),
  senderRole: text('sender_role').notNull().default('student'),
  content: text('content').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const gradingPrompts = pgTable('grading_prompts', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUid: text('owner_uid').notNull(),
  title: text('title').notNull(),
  promptText: text('prompt_text').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [index('grading_prompts_owner_updated_keyset_idx').on(table.ownerUid, table.updatedAt, table.id)]);

export const proctoringEvents = pgTable('proctoring_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  assessmentId: uuid('assessment_id')
    .references(() => assessments.id, { onDelete: 'cascade' })
    .notNull(),
  attemptId: uuid('attempt_id')
    .references(() => attempts.id, { onDelete: 'cascade' })
    .notNull(),
  studentUid: text('student_uid').notNull(),
  eventType: text('event_type').notNull(),
  durationSeconds: integer('duration_seconds').notNull().default(0),
  detail: text('detail').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [index('proctoring_events_attempt_created_idx').on(table.attemptId, table.createdAt)]);

export const aiTrainingExamples = pgTable('ai_training_examples', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUid: text('owner_uid').notNull(),
  subject: text('subject').notNull().default(''),
  programme: text('programme').notNull().default('MYP 4–5'),
  commandTerm: text('command_term').notNull().default(''),
  questionPrompt: text('question_prompt').notNull(),
  markscheme: text('markscheme').notNull().default(''),
  studentSample: text('student_sample').notNull(),
  awardedScore: text('awarded_score').notNull(),
  examinerNotes: text('examiner_notes').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const resourceFolders = pgTable('resource_folders', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUid: text('owner_uid').notNull(),
  parentId: text('parent_id'),
  name: text('name').notNull(),
  folderType: text('folder_type').notNull().default('topic'),
  subjectId: text('subject_id'),
  subSubjectId: text('sub_subject_id'),
  topicId: text('topic_id'),
  term: text('term').notNull().default(''),
  academicYear: text('academic_year').notNull().default(''),
  category: text('category').notNull().default(''),
  startDate: timestamp('start_date'),
  endDate: timestamp('end_date'),
  tagsJson: jsonb('tags_json').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const academicResources = pgTable('academic_resources', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUid: text('owner_uid').notNull(),
  folderId: uuid('folder_id').references(() => resourceFolders.id, { onDelete: 'set null' }),
  subjectId: text('subject_id'),
  subSubjectId: text('sub_subject_id'),
  topicId: text('topic_id'),
  title: text('title').notNull(),
  filename: text('filename').notNull(),
  relativePath: text('relative_path').notNull().default(''),
  mimeType: text('mime_type').notNull().default('text/plain'),
  fileSize: integer('file_size').notNull().default(0),
  contentHash: text('content_hash').notNull().default(''),
  version: integer('version').notNull().default(1),
  term: text('term').notNull().default(''),
  academicYear: text('academic_year').notNull().default(''),
  category: text('category').notNull().default(''),
  tagsJson: jsonb('tags_json').$type<string[]>().notNull().default([]),
  extractedText: text('extracted_text').notNull().default(''),
  dataUrl: text('data_url').notNull().default(''),
  processingStatus: text('processing_status').notNull().default('ready'),
  analysisJson: jsonb('analysis_json').$type<Record<string, any> | null>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const studyArtifacts = pgTable('study_artifacts', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUid: text('owner_uid').notNull(),
  artifactType: text('artifact_type').notNull().default('notes'),
  title: text('title').notNull(),
  subject: text('subject').notNull().default(''),
  topic: text('topic').notNull().default(''),
  resourceIdsJson: jsonb('resource_ids_json').$type<string[]>().notNull().default([]),
  contentJson: jsonb('content_json').$type<Record<string, any>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

/*
 * Curriculum meta-schema: frameworks are data, not code.
 * A framework has immutable versions; each version owns a competency tree.
 * Raw telemetry is append-only so any board rule can be re-applied later.
 */

export const curriculumFrameworks = pgTable(
  'curriculum_frameworks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerUid: text('owner_uid'),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    isExperimental: boolean('is_experimental').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('curriculum_frameworks_slug_idx').on(table.slug)],
);

export const frameworkVersions = pgTable(
  'framework_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    frameworkId: uuid('framework_id')
      .references(() => curriculumFrameworks.id, { onDelete: 'cascade' })
      .notNull(),
    version: text('version').notNull(),
    status: text('status').notNull().default('draft'),
    terminologyMap: jsonb('terminology_map').$type<Record<string, string>>().notNull().default({}),
    scaleConfig: jsonb('scale_config').$type<Record<string, any>>().notNull().default({}),
    aggregationRules: jsonb('aggregation_rules').$type<Record<string, any>>().notNull().default({}),
    aiPedagogicalDirective: text('ai_pedagogical_directive').notNull().default(''),
    createdByUid: text('created_by_uid'),
    publishedAt: timestamp('published_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('framework_versions_framework_version_idx').on(table.frameworkId, table.version)],
);

export const competencyNodes = pgTable(
  'competency_nodes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    versionId: uuid('version_id')
      .references(() => frameworkVersions.id, { onDelete: 'cascade' })
      .notNull(),
    parentId: uuid('parent_id').references((): AnyPgColumn => competencyNodes.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    title: text('title').notNull(),
    depthLevel: integer('depth_level').notNull().default(0),
    sortOrder: integer('sort_order').notNull().default(0),
    rubricDescriptors: jsonb('rubric_descriptors').$type<Record<string, string>>().notNull().default({}),
    weightMultiplier: doublePrecision('weight_multiplier').notNull().default(1),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('competency_nodes_version_code_idx').on(table.versionId, table.code)],
);

export const questionCompetencyMap = pgTable(
  'question_competency_map',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    questionId: uuid('question_id')
      .references(() => questions.id, { onDelete: 'cascade' })
      .notNull(),
    nodeId: uuid('node_id')
      .references(() => competencyNodes.id, { onDelete: 'cascade' })
      .notNull(),
    weight: doublePrecision('weight').notNull().default(1),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('question_competency_map_question_node_idx').on(table.questionId, table.nodeId)],
);

export const assessmentTelemetry = pgTable('assessment_telemetry', {
  id: uuid('id').primaryKey().defaultRandom(),
  attemptId: uuid('attempt_id')
    .references(() => attempts.id, { onDelete: 'cascade' })
    .notNull(),
  questionId: uuid('question_id')
    .references(() => questions.id, { onDelete: 'cascade' })
    .notNull(),
  studentUid: text('student_uid').notNull(),
  nodeId: uuid('node_id').references(() => competencyNodes.id, { onDelete: 'set null' }),
  rawScore: doublePrecision('raw_score').notNull(),
  maxScore: doublePrecision('max_score').notNull(),
  source: text('source').notNull().default('ai_grading'),
  aiJustification: jsonb('ai_justification').$type<Record<string, any> | null>(),
  supersedesId: uuid('supersedes_id'),
  voidedAt: timestamp('voided_at'),
  recordedAt: timestamp('recorded_at').defaultNow().notNull(),
});

export const curriculumFrameworksRelations = relations(curriculumFrameworks, ({ many }) => ({
  versions: many(frameworkVersions),
}));

export const frameworkVersionsRelations = relations(frameworkVersions, ({ one, many }) => ({
  framework: one(curriculumFrameworks, {
    fields: [frameworkVersions.frameworkId],
    references: [curriculumFrameworks.id],
  }),
  nodes: many(competencyNodes),
}));

export const competencyNodesRelations = relations(competencyNodes, ({ one, many }) => ({
  version: one(frameworkVersions, {
    fields: [competencyNodes.versionId],
    references: [frameworkVersions.id],
  }),
  parent: one(competencyNodes, {
    fields: [competencyNodes.parentId],
    references: [competencyNodes.id],
    relationName: 'competency_node_parent',
  }),
  children: many(competencyNodes, { relationName: 'competency_node_parent' }),
}));

export const debateRounds = pgTable('debate_rounds', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUid: text('owner_uid').notNull(),
  formatId: text('format_id').notNull().default('bp'),
  motion: text('motion').notNull().default(''),
  status: text('status').notNull().default('prep'),
  prepEndsAt: timestamp('prep_ends_at'),
  currentSpeechIndex: integer('current_speech_index').notNull().default(0),
  stateJson: jsonb('state_json').$type<Record<string, any>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const debateSpeeches = pgTable(
  'debate_speeches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roundId: uuid('round_id')
      .references(() => debateRounds.id, { onDelete: 'cascade' })
      .notNull(),
    speechKey: text('speech_key').notNull(),
    speakerName: text('speaker_name').notNull().default(''),
    teamId: text('team_id').notNull().default(''),
    startedAt: timestamp('started_at'),
    endedAt: timestamp('ended_at'),
    durationSeconds: integer('duration_seconds').notNull().default(0),
    transcript: text('transcript').notNull().default(''),
    poiAccepted: integer('poi_accepted').notNull().default(0),
    poiDeclined: integer('poi_declined').notNull().default(0),
    analyticsJson: jsonb('analytics_json').$type<Record<string, any>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('debate_speeches_round_speech_idx').on(table.roundId, table.speechKey)],
);

export const debateFlowNodes = pgTable('debate_flow_nodes', {
  id: uuid('id').primaryKey().defaultRandom(),
  roundId: uuid('round_id')
    .references(() => debateRounds.id, { onDelete: 'cascade' })
    .notNull(),
  speechKey: text('speech_key').notNull().default(''),
  speechOrder: integer('speech_order').notNull().default(0),
  teamId: text('team_id').notNull().default(''),
  side: text('side').notNull().default('proposition'),
  kind: text('kind').notNull().default('claim'),
  text: text('text').notNull().default(''),
  parentId: uuid('parent_id'),
  targetId: uuid('target_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const debateBallots = pgTable('debate_ballots', {
  id: uuid('id').primaryKey().defaultRandom(),
  roundId: uuid('round_id')
    .references(() => debateRounds.id, { onDelete: 'cascade' })
    .notNull(),
  judgeUid: text('judge_uid').notNull().default(''),
  scoresJson: jsonb('scores_json').$type<Record<string, any>[]>().notNull().default([]),
  verdictJson: jsonb('verdict_json').$type<Record<string, any>>().notNull().default({}),
  winnerTeamId: text('winner_team_id'),
  publishedAt: timestamp('published_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

/*
 * Guest access firewall: persistent guest identities, hashed device signals
 * (never raw IPs/fingerprints) and appeal records.
 */

export const guestIdentities = pgTable('guest_identities', {
  id: uuid('id').primaryKey().defaultRandom(),
  guestUid: text('guest_uid').notNull().unique(),
  linkedUid: text('linked_uid'),
  email: text('email'),
  status: text('status').notNull().default('active'),
  restrictionReason: text('restriction_reason').notNull().default(''),
  restrictedAt: timestamp('restricted_at'),
  temporaryPassUntil: timestamp('temporary_pass_until'),
  lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const guestDeviceSignals = pgTable(
  'guest_device_signals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    guestUid: text('guest_uid').notNull(),
    ipHash: text('ip_hash').notNull(),
    deviceHash: text('device_hash').notNull(),
    requestCount: integer('request_count').notNull().default(1),
    firstSeenAt: timestamp('first_seen_at').defaultNow().notNull(),
    lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('guest_device_signals_guest_ip_device_idx').on(table.guestUid, table.ipHash, table.deviceHash)],
);

export const guestAppeals = pgTable('guest_appeals', {
  id: uuid('id').primaryKey().defaultRandom(),
  guestUid: text('guest_uid').notNull(),
  appealText: text('appeal_text').notNull(),
  status: text('status').notNull().default('decided'),
  approved: boolean('approved'),
  confidence: doublePrecision('confidence'),
  reason: text('reason').notNull().default(''),
  temporaryPassHours: integer('temporary_pass_hours'),
  decisionJson: jsonb('decision_json').$type<Record<string, any>>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  reviewedAt: timestamp('reviewed_at'),
});

/*
 * Hierarchical RBAC: per-user role assignments and an append-only audit trail.
 * The owner is designated by environment, not by these rows.
 */

export const userRoleAssignments = pgTable('user_role_assignments', {
  id: uuid('id').primaryKey().defaultRandom(),
  userUid: text('user_uid').notNull().unique(),
  email: text('email').notNull().default(''),
  role: text('role').notNull().default('member'),
  permissionsJson: jsonb('permissions_json').$type<string[]>().notNull().default([]),
  grantedBy: text('granted_by').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const adminAuditLogs = pgTable('admin_audit_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  actorUid: text('actor_uid').notNull(),
  actorRole: text('actor_role').notNull().default('member'),
  targetUid: text('target_uid').notNull().default(''),
  action: text('action').notNull(),
  detailJson: jsonb('detail_json').$type<Record<string, any>>().notNull().default({}),
  prevHash: text('prev_hash').notNull().default(''),
  entryHash: text('entry_hash').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const adminInvites = pgTable('admin_invites', {
  id: uuid('id').primaryKey().defaultRandom(),
  codeHash: text('code_hash').notNull().unique(),
  role: text('role').notNull().default('member'),
  permissionsJson: jsonb('permissions_json').$type<string[]>().notNull().default([]),
  createdBy: text('created_by').notNull().default(''),
  note: text('note').notNull().default(''),
  expiresAt: timestamp('expires_at').notNull(),
  usedBy: text('used_by'),
  usedAt: timestamp('used_at'),
  revokedAt: timestamp('revoked_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const securityVaults = pgTable('security_vaults', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUid: text('owner_uid').notNull(),
  assessmentId: text('assessment_id'),
  label: text('label').notNull().default(''),
  envelopeJson: jsonb('envelope_json').$type<Record<string, any>>().notNull(),
  passwordHash: text('password_hash').notNull(),
  notBefore: timestamp('not_before'),
  notAfter: timestamp('not_after'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const joinCodeRedemptions = pgTable('join_code_redemptions', {
  code: text('code').primaryKey(),
  signature: text('signature').notNull().default(''),
  consumedBy: text('consumed_by').notNull().default(''),
  expiresAt: timestamp('expires_at'),
  usedAt: timestamp('used_at').defaultNow().notNull(),
});

export const classInvites = pgTable('class_invites', {
  id: uuid('id').primaryKey().defaultRandom(),
  classId: text('class_id').notNull(),
  createdBy: text('created_by').notNull().default(''),
  identityMode: text('identity_mode').notNull().default('anonymous_code'),
  codeHash: text('code_hash').notNull().unique(),
  emailDomainsJson: jsonb('email_domains_json').$type<string[]>().notNull().default([]),
  blindGrading: boolean('blind_grading').notNull().default(false),
  resultsReleased: boolean('results_released').notNull().default(false),
  maxUses: integer('max_uses').notNull().default(1),
  usesCount: integer('uses_count').notNull().default(0),
  expiresAt: timestamp('expires_at').notNull(),
  revokedAt: timestamp('revoked_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('class_invites_class_idx').on(table.classId, table.createdAt),
  index('class_invites_expiry_idx').on(table.expiresAt),
]);

export const classRosterMembers = pgTable('class_roster_members', {
  id: uuid('id').primaryKey().defaultRandom(),
  classId: text('class_id').notNull(),
  uid: text('uid').notNull(),
  identityMode: text('identity_mode').notNull().default('anonymous_code'),
  displayName: text('display_name').notNull().default(''),
  emailCanonical: text('email_canonical').notNull().default(''),
  emailVerifiedAt: timestamp('email_verified_at'),
  joinCodeHash: text('join_code_hash').notNull().default(''),
  claimTokenHash: text('claim_token_hash').notNull().default(''),
  claimVerifiedAt: timestamp('claim_verified_at'),
  deviceFingerprint: text('device_fingerprint').notNull().default(''),
  sessionFingerprint: text('session_fingerprint').notNull().default(''),
  submittedAt: timestamp('submitted_at'),
  certaintyTier: text('certainty_tier').notNull().default('UNVERIFIED_ALIAS'),
  certaintyFlagsJson: jsonb('certainty_flags_json').$type<string[]>().notNull().default([]),
  resultsReleased: boolean('results_released').notNull().default(false),
  published: boolean('published').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('class_roster_class_uid_idx').on(table.classId, table.uid),
  index('class_roster_class_tier_idx').on(table.classId, table.certaintyTier),
]);

export const moderationPolicies = pgTable('moderation_policies', {
  id: uuid('id').primaryKey().defaultRandom(),
  classId: text('class_id').notNull(),
  assessmentId: text('assessment_id').notNull().default(''),
  policyJson: jsonb('policy_json').$type<Record<string, any>>().notNull().default({}),
  updatedBy: text('updated_by').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('moderation_policies_class_assessment_idx').on(table.classId, table.assessmentId),
]);

export const submissionModerationRecords = pgTable('submission_moderation_records', {
  id: uuid('id').primaryKey().defaultRandom(),
  classId: text('class_id').notNull(),
  assessmentId: text('assessment_id').notNull().default(''),
  submissionId: text('submission_id').notNull().unique(),
  studentUid: text('student_uid').notNull().default(''),
  state: text('state').notNull().default('NONE'),
  triggerReasonsJson: jsonb('trigger_reasons_json').$type<string[]>().notNull().default([]),
  triggerInputJson: jsonb('trigger_input_json').$type<Record<string, any>>().notNull().default({}),
  responsesJson: jsonb('responses_json').$type<unknown[]>().notNull().default([]),
  rubricJson: jsonb('rubric_json').$type<unknown>().notNull().default([]),
  firstMarkerId: text('first_marker_id').notNull().default(''),
  firstScore: doublePrecision('first_score').notNull().default(0),
  firstRubricJson: jsonb('first_rubric_json').$type<Record<string, any>>().notNull().default({}),
  firstNotes: text('first_notes').notNull().default(''),
  firstLockedAt: timestamp('first_locked_at'),
  secondMarkerId: text('second_marker_id').notNull().default(''),
  secondScore: doublePrecision('second_score').notNull().default(0),
  secondRubricJson: jsonb('second_rubric_json').$type<Record<string, any>>().notNull().default({}),
  secondLockedAt: timestamp('second_locked_at'),
  finalScore: doublePrecision('final_score'),
  resolvedById: text('resolved_by_id').notNull().default(''),
  resolutionNote: text('resolution_note').notNull().default(''),
  resolvedAt: timestamp('resolved_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('submission_moderation_class_state_idx').on(table.classId, table.assessmentId, table.state),
  index('submission_moderation_second_marker_idx').on(table.secondMarkerId),
]);

export const subjectsRelations = relations(subjects, ({ many }) => ({  criteria: many(criteria),
  assessments: many(assessments),
}));

export const criteriaRelations = relations(criteria, ({ one }) => ({
  subject: one(subjects, {
    fields: [criteria.subjectId],
    references: [subjects.id],
  }),
}));

export const assessmentsRelations = relations(assessments, ({ one, many }) => ({
  subject: one(subjects, {
    fields: [assessments.subjectId],
    references: [subjects.id],
  }),
  questions: many(questions),
  attempts: many(attempts),
}));

export const questionsRelations = relations(questions, ({ one, many }) => ({
  assessment: one(assessments, {
    fields: [questions.assessmentId],
    references: [assessments.id],
  }),
  responses: many(responses),
}));

export const attemptsRelations = relations(attempts, ({ one, many }) => ({
  assessment: one(assessments, {
    fields: [attempts.assessmentId],
    references: [assessments.id],
  }),
  responses: many(responses),
}));

export const responsesRelations = relations(responses, ({ one }) => ({
  attempt: one(attempts, {
    fields: [responses.attemptId],
    references: [attempts.id],
  }),
  question: one(questions, {
    fields: [responses.questionId],
    references: [questions.id],
  }),
}));

/*
 * Versioned studio assets: immutable append-only versions of a stimulus or
 * diagram specification, each locked to the question text it was validated
 * against. `superseded` marks the previous active version; nothing is deleted.
 */

export const stimulusAssets = pgTable(
  'stimulus_assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    assessmentId: uuid('assessment_id')
      .references(() => assessments.id, { onDelete: 'cascade' })
      .notNull(),
    questionId: uuid('question_id')
      .references(() => questions.id, { onDelete: 'cascade' })
      .notNull(),
    version: integer('version').notNull().default(1),
    kind: text('kind').notNull().default('primary_source'),
    specJson: jsonb('spec_json').$type<Record<string, any>>().notNull(),
    contentHash: text('content_hash').notNull(),
    lockFingerprint: text('lock_fingerprint').notNull().default(''),
    validationJson: jsonb('validation_json')
      .$type<{ ok: boolean; issues: Array<{ severity: string; code: string; message: string; field?: string }> }>()
      .notNull()
      .default({ ok: true, issues: [] }),
    superseded: boolean('superseded').notNull().default(false),
    createdBy: text('created_by').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('stimulus_assets_question_version_idx').on(table.questionId, table.version),
    index('stimulus_assets_question_created_idx').on(table.questionId, table.createdAt),
    index('stimulus_assets_assessment_created_idx').on(table.assessmentId, table.createdAt),
  ],
);

export const diagramAssets = pgTable(
  'diagram_assets',  {
    id: uuid('id').primaryKey().defaultRandom(),
    assessmentId: uuid('assessment_id')
      .references(() => assessments.id, { onDelete: 'cascade' })
      .notNull(),
    questionId: uuid('question_id')
      .references(() => questions.id, { onDelete: 'cascade' })
      .notNull(),
    version: integer('version').notNull().default(1),
    kind: text('kind').notNull().default('axes_chart'),
    specJson: jsonb('spec_json').$type<Record<string, any>>().notNull(),
    renderedSvg: text('rendered_svg').notNull().default(''),
    contentHash: text('content_hash').notNull(),
    lockFingerprint: text('lock_fingerprint').notNull().default(''),
    validationJson: jsonb('validation_json')
      .$type<{ ok: boolean; issues: Array<{ severity: string; code: string; message: string; field?: string }> }>()
      .notNull()
      .default({ ok: true, issues: [] }),
    superseded: boolean('superseded').notNull().default(false),
    createdBy: text('created_by').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('diagram_assets_question_version_idx').on(table.questionId, table.version),
    index('diagram_assets_question_created_idx').on(table.questionId, table.createdAt),
    index('diagram_assets_assessment_created_idx').on(table.assessmentId, table.createdAt),
  ],
);

/*
 * Per-user palette library, mirrored from the optimistic local cache so the
 * Palette Studio and the top-bar dropdown stay identical across devices.
 */

export const userPalettes = pgTable(
  'user_palettes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerUid: text('owner_uid').notNull(),
    paletteKey: text('palette_key').notNull(),
    name: text('name').notNull(),
    subtitle: text('subtitle').notNull().default(''),
    mode: text('mode').notNull().default('light'),
    hexes: jsonb('hexes').$type<string[]>().notNull().default([]),
    cssVars: jsonb('css_vars').$type<Record<string, string>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('user_palettes_owner_key_idx').on(table.ownerUid, table.paletteKey),
    index('user_palettes_owner_updated_idx').on(table.ownerUid, table.updatedAt),
  ],
);

/*
 * Append-only paper sync revision timeline. Each row is one immutable paper
 * snapshot with a server-computed content hash and a summary of the diff from
 * the previous revision; the client mirrors the metadata locally for offline
 * history. `content` is never returned by the list route.
 */

export const paperSyncRevisions = pgTable(
  'paper_sync_revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    assessmentId: uuid('assessment_id').notNull(),
    ownerUid: text('owner_uid').notNull(),
    revision: integer('revision').notNull(),
    contentHash: text('content_hash').notNull(),
    author: text('author').notNull().default(''),
    deviceId: text('device_id').notNull().default(''),
    label: text('label').notNull().default(''),
    questionCount: integer('question_count').notNull().default(0),
    totalMarks: integer('total_marks').notNull().default(0),
    addedCount: integer('added_count').notNull().default(0),
    modifiedCount: integer('modified_count').notNull().default(0),
    removedCount: integer('removed_count').notNull().default(0),
    markDelta: integer('mark_delta').notNull().default(0),
    content: text('content').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('paper_sync_revisions_assessment_revision_idx').on(table.assessmentId, table.revision),
    index('paper_sync_revisions_owner_created_idx').on(table.ownerUid, table.createdAt),
  ],
);

/*
 * Durable admin event ledger. The BIGSERIAL id is the cross-instance cursor
 * that clients replay from; payloads carry ids and statuses, never secrets.
 */

export const adminEvents = pgTable(
  'admin_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    channel: text('channel').notNull().default('admin'),
    action: text('action').notNull(),
    payloadJson: jsonb('payload_json').$type<Record<string, any>>().notNull().default({}),
    actorUid: text('actor_uid').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('admin_events_channel_id_idx').on(table.channel, table.id)],
);

export const customBoards = pgTable('custom_boards', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUid: text('owner_uid').notNull(),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  visibility: text('visibility').notNull().default('private'),
  baseTemplateId: text('base_template_id').notNull().default(''),
  aggregationMode: text('aggregation_mode').notNull().default('point_sum'),
  profileJson: jsonb('profile_json').$type<Record<string, any>>().notNull().default({}),
  version: integer('version').notNull().default(1),
  isPublished: boolean('is_published').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('custom_boards_owner_slug_idx').on(table.ownerUid, table.slug),
  index('custom_boards_owner_updated_idx').on(table.ownerUid, table.updatedAt),
]);

export const exportAccessRequests = pgTable('export_access_requests', {
  id: text('id').primaryKey(),
  testId: text('test_id').notNull(),
  testTitle: text('test_title').notNull().default(''),
  requesterUid: text('requester_uid').notNull(),
  requesterName: text('requester_name').notNull().default(''),
  contact: text('contact').notNull().default(''),
  reason: text('reason').notNull().default(''),
  status: text('status').notNull().default('pending'),
  historyJson: jsonb('history_json').$type<unknown[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('export_access_requests_status_idx').on(table.status, table.createdAt),
  index('export_access_requests_requester_idx').on(table.requesterUid, table.createdAt),
]);

export const peerReviewAssignments = pgTable('peer_review_assignments', {
  id: uuid('id').primaryKey().defaultRandom(),
  assessmentId: uuid('assessment_id').notNull(),
  submissionId: text('submission_id').notNull(),
  authorUid: text('author_uid').notNull(),
  reviewerUid: text('reviewer_uid').notNull(),
  anonymousAlias: text('anonymous_alias').notNull(),
  status: text('status').notNull().default('assigned'),
  rubricJson: jsonb('rubric_json').$type<unknown[]>().notNull().default([]),
  submissionExcerpt: text('submission_excerpt').notNull().default(''),
  criterionScoresJson: jsonb('criterion_scores_json').$type<unknown[]>().notNull().default([]),
  totalHundredths: integer('total_hundredths').notNull().default(0),
  maxMarksHundredths: integer('max_marks_hundredths').notNull().default(0),
  feedbackText: text('feedback_text').notNull().default(''),
  calibrationScore: doublePrecision('calibration_score').notNull().default(1),
  spreadHundredths: integer('spread_hundredths').notNull().default(0),
  consensusHundredths: integer('consensus_hundredths').notNull().default(0),
  quorumStatus: text('quorum_status').notNull().default('pending'),
  moderatedBy: text('moderated_by').notNull().default(''),
  moderationNote: text('moderation_note').notNull().default(''),
  finalHundredths: integer('final_hundredths'),
  submittedAt: timestamp('submitted_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('peer_review_assignments_submission_reviewer_idx').on(table.submissionId, table.reviewerUid),
  index('peer_review_assignments_assessment_idx').on(table.assessmentId, table.status),
  index('peer_review_assignments_reviewer_idx').on(table.reviewerUid, table.status),
]);

export const peerReviewModerationRuns = pgTable('peer_review_moderation_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  assessmentId: uuid('assessment_id').notNull(),
  ownerUid: text('owner_uid').notNull(),
  snapshotJson: jsonb('snapshot_json').$type<unknown[]>().notNull().default([]),
  appliedBy: text('applied_by').notNull().default(''),
  appliedAt: timestamp('applied_at').defaultNow().notNull(),
  revertedBy: text('reverted_by').notNull().default(''),
  revertedAt: timestamp('reverted_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('peer_review_moderation_runs_assessment_idx').on(table.assessmentId, table.createdAt),
  index('peer_review_moderation_runs_owner_idx').on(table.ownerUid),
]);

export const marginComments = pgTable('margin_comments', {
  id: uuid('id').primaryKey().defaultRandom(),
  assessmentId: text('assessment_id').notNull(),
  ownerUid: text('owner_uid').notNull(),
  commentKey: text('comment_key').notNull(),
  questionId: text('question_id').notNull().default(''),
  anchor: text('anchor').notNull().default('question'),
  rubricIndex: integer('rubric_index'),
  author: text('author').notNull().default(''),
  role: text('role').notNull().default('teacher'),
  body: text('body').notNull().default(''),
  resolvedAtMs: bigint('resolved_at_ms', { mode: 'number' }),
  repliesJson: jsonb('replies_json').$type<unknown[]>().notNull().default([]),
  createdAtMs: bigint('created_at_ms', { mode: 'number' }).notNull().default(0),
  updatedAtMs: bigint('updated_at_ms', { mode: 'number' }).notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('margin_comments_assessment_key_idx').on(table.assessmentId, table.commentKey),
  index('margin_comments_assessment_updated_idx').on(table.assessmentId, table.updatedAtMs),
  index('margin_comments_owner_updated_idx').on(table.ownerUid, table.updatedAtMs),
]);

export const moderationRuns = pgTable('moderation_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  assessmentId: text('assessment_id').notNull(),
  ownerUid: text('owner_uid').notNull(),
  runKey: text('run_key').notNull(),
  componentGraphJson: jsonb('component_graph_json').$type<unknown[]>().notNull().default([]),
  krippendorffAlpha: doublePrecision('krippendorff_alpha'),
  raterParamsJson: jsonb('rater_params_json').$type<unknown[]>().notNull().default([]),
  scriptAdjustmentsJson: jsonb('script_adjustments_json').$type<unknown[]>().notNull().default([]),
  arbitrationQueueJson: jsonb('arbitration_queue_json').$type<unknown[]>().notNull().default([]),
  appliedBy: text('applied_by').notNull().default(''),
  appliedAt: timestamp('applied_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('moderation_runs_assessment_key_idx').on(table.assessmentId, table.runKey),
  index('moderation_runs_assessment_created_idx').on(table.assessmentId, table.createdAt),
  index('moderation_runs_owner_created_idx').on(table.ownerUid, table.createdAt),
]);

export const raterScores = pgTable('rater_scores', {
  id: uuid('id').primaryKey().defaultRandom(),
  assessmentId: text('assessment_id').notNull(),
  ownerUid: text('owner_uid').notNull(),
  scriptId: text('script_id').notNull(),
  raterId: text('rater_id').notNull(),
  score: doublePrecision('score').notNull().default(0),
  maxMarks: doublePrecision('max_marks').notNull().default(0),
  moderatedScore: doublePrecision('moderated_score'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('rater_scores_assessment_script_rater_idx').on(table.assessmentId, table.scriptId, table.raterId),
  index('rater_scores_assessment_idx').on(table.assessmentId, table.scriptId),
  index('rater_scores_owner_idx').on(table.ownerUid),
]);

export const itemCalibrationParams = pgTable('item_calibration_params', {
  itemId: text('item_id').primaryKey(),
  assessmentId: text('assessment_id').notNull(),
  topic: text('topic').notNull().default(''),
  promptText: text('prompt_text').notNull().default(''),
  optionsJson: jsonb('options_json').$type<string[]>().notNull().default([]),
  correctOptionIndex: integer('correct_option_index').notNull().default(0),
  a1: doublePrecision('a1').notNull().default(1),
  a2: doublePrecision('a2').notNull().default(0.4),
  d: doublePrecision('d').notNull().default(0),
  c: doublePrecision('c').notNull().default(0),
  exposureRate: doublePrecision('exposure_rate').notNull().default(1),
  exposureCount: integer('exposure_count').notNull().default(0),
  maxExposureCount: integer('max_exposure_count').notNull().default(40),
  driftFlag: text('drift_flag').notNull().default('stable'),
  etsDifGrade: text('ets_dif_grade').notNull().default('A'),
  quarantined: boolean('quarantined').notNull().default(false),
  subjectId: uuid('subject_id'),
  termId: uuid('term_id'),
  curriculumTopicId: uuid('curriculum_topic_id'),
  calibrationSource: text('calibration_source').notNull().default('bootstrap'),
  calibratedAt: timestamp('calibrated_at').defaultNow().notNull(),
});

export const adaptiveSessions = pgTable('adaptive_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUid: text('owner_uid').notNull(),
  assessmentId: text('assessment_id').notNull(),
  status: text('status').notNull().default('in_progress'),
  maxItems: integer('max_items').notNull().default(10),
  theta1: doublePrecision('theta1').notNull().default(0),
  theta2: doublePrecision('theta2').notNull().default(0),
  cov11: doublePrecision('cov11').notNull().default(1),
  cov12: doublePrecision('cov12').notNull().default(0),
  cov22: doublePrecision('cov22').notNull().default(1),
  answeredItemIdsJson: jsonb('answered_item_ids_json').$type<string[]>().notNull().default([]),
  currentItemId: text('current_item_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('adaptive_sessions_owner_created_idx').on(table.ownerUid, table.createdAt),
  index('adaptive_sessions_assessment_created_idx').on(table.assessmentId, table.createdAt),
]);

export const adaptiveResponses = pgTable('adaptive_responses', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id')
    .references(() => adaptiveSessions.id, { onDelete: 'cascade' })
    .notNull(),
  itemId: text('item_id').notNull(),
  stepIndex: integer('step_index').notNull(),
  score: doublePrecision('score').notNull(),
  theta1After: doublePrecision('theta1_after').notNull(),
  theta2After: doublePrecision('theta2_after').notNull(),
  answeredAt: timestamp('answered_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('adaptive_responses_session_item_idx').on(table.sessionId, table.itemId),
]);

export const academicTerms = pgTable('academic_terms', {
  id: uuid('id').primaryKey().defaultRandom(),
  subjectId: uuid('subject_id').references(() => subjects.id, { onDelete: 'cascade' }).notNull(),
  ownerUid: text('owner_uid').notNull(),
  termNumber: integer('term_number').notNull(),
  title: text('title').notNull(),
  startDate: date('start_date'),
  endDate: date('end_date'),
  isActive: boolean('is_active').notNull().default(true),
  isLocked: boolean('is_locked').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('academic_terms_subject_id_term_number_key').on(table.subjectId, table.termNumber),
  index('academic_terms_subject_number_idx').on(table.subjectId, table.termNumber),
  index('academic_terms_owner_active_idx').on(table.ownerUid, table.isActive),
]);

export const curriculumTopics = pgTable('curriculum_topics', {
  id: uuid('id').primaryKey().defaultRandom(),
  subjectId: uuid('subject_id').references(() => subjects.id, { onDelete: 'cascade' }).notNull(),
  termId: uuid('term_id').references(() => academicTerms.id, { onDelete: 'cascade' }).notNull(),
  ownerUid: text('owner_uid').notNull(),
  sequenceOrder: integer('sequence_order').notNull().default(1),
  title: text('title').notNull(),
  keyConcept: text('key_concept').notNull().default(''),
  relatedConceptsJson: jsonb('related_concepts_json').$type<string[]>().notNull().default([]),
  globalContext: text('global_context').notNull().default(''),
  statementOfInquiry: text('statement_of_inquiry').notNull().default(''),
  atlSkillsJson: jsonb('atl_skills_json').$type<string[]>().notNull().default([]),
  learningObjectivesJson: jsonb('learning_objectives_json').$type<string[]>().notNull().default([]),
  prerequisiteTopicIdsJson: jsonb('prerequisite_topic_ids').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('curriculum_topics_term_sequence_idx').on(table.subjectId, table.termId, table.sequenceOrder),
  index('curriculum_topics_owner_idx').on(table.ownerUid),
]);

export const unitPlanResources = pgTable('unit_plan_resources', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUid: text('owner_uid').notNull(),
  subjectId: uuid('subject_id').references(() => subjects.id, { onDelete: 'cascade' }).notNull(),
  termId: uuid('term_id').references(() => academicTerms.id, { onDelete: 'cascade' }).notNull(),
  topicId: uuid('topic_id').references(() => curriculumTopics.id, { onDelete: 'cascade' }).notNull(),
  title: text('title').notNull(),
  excerpt: text('excerpt').notNull().default(''),
  sourceUrl: text('source_url').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('unit_plan_resources_topic_idx').on(table.topicId, table.createdAt),
  index('unit_plan_resources_owner_idx').on(table.ownerUid, table.createdAt),
]);

export const criterionGradebookEntries = pgTable('criterion_gradebook_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUid: text('owner_uid').notNull(),
  subjectId: uuid('subject_id').references(() => subjects.id, { onDelete: 'cascade' }).notNull(),
  termId: uuid('term_id').references(() => academicTerms.id, { onDelete: 'cascade' }).notNull(),
  topicId: uuid('topic_id').references(() => curriculumTopics.id, { onDelete: 'set null' }),
  assessmentId: uuid('assessment_id').references(() => assessments.id, { onDelete: 'set null' }),
  studentUid: text('student_uid').notNull(),
  criterionCode: text('criterion_code').notNull(),
  levelAchieved: integer('level_achieved').notNull(),
  maxLevel: integer('max_level').notNull().default(8),
  teacherComment: text('teacher_comment').notNull().default(''),
  gradedByUid: text('graded_by_uid').notNull(),
  gradedAt: timestamp('graded_at').defaultNow().notNull(),
}, (table) => [
  index('criterion_gradebook_student_term_idx').on(table.studentUid, table.subjectId, table.termId, table.criterionCode),
  index('criterion_gradebook_owner_idx').on(table.ownerUid, table.gradedAt),
]);

export const portfolioArtifacts = pgTable('portfolio_artifacts', {
  id: uuid('id').primaryKey().defaultRandom(),
  studentUid: text('student_uid').notNull(),
  subjectId: uuid('subject_id').references(() => subjects.id, { onDelete: 'cascade' }).notNull(),
  termId: uuid('term_id').references(() => academicTerms.id, { onDelete: 'cascade' }).notNull(),
  topicId: uuid('topic_id').references(() => curriculumTopics.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  artifactKind: text('artifact_kind').notNull().default('reflection'),
  contentMarkdown: text('content_markdown').notNull().default(''),
  sourceUrl: text('source_url'),
  teacherFeedback: text('teacher_feedback'),
  feedbackReadAt: timestamp('feedback_read_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('portfolio_artifacts_student_term_idx').on(table.studentUid, table.subjectId, table.termId, table.createdAt),
  index('portfolio_artifacts_term_idx').on(table.termId, table.createdAt),
]);

export const userNotifications = pgTable('user_notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  recipientUid: text('recipient_uid').notNull(),
  portalTarget: text('portal_target').notNull().default('student'),
  category: text('category').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  actionHref: text('action_href').notNull(),
  dedupeKey: text('dedupe_key').notNull(),
  isRead: boolean('is_read').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('user_notifications_recipient_dedupe_key').on(table.recipientUid, table.dedupeKey),
  index('user_notifications_recipient_unread_idx').on(table.recipientUid, table.isRead, table.createdAt),
]);

export const extensionApiTokens = pgTable('extension_api_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userUid: text('user_uid').notNull(),
  label: text('label').notNull(),
  tokenPrefix: text('token_prefix').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  scopesJson: jsonb('scopes_json').$type<string[]>().notNull().default(['clip:write', 'notifications:read', 'drill:read']),
  lastUsedAt: timestamp('last_used_at'),
  revokedAt: timestamp('revoked_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('extension_api_tokens_user_idx').on(table.userUid, table.revokedAt),
]);

export const capabilityLinks = pgTable('capability_links', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUid: text('owner_uid').notNull(),
  nonce: text('nonce').notNull().unique(),
  tokenHash: text('token_hash').notNull(),
  targetKind: text('target_kind').notNull().default('exam'),
  targetJson: jsonb('target_json').$type<Record<string, unknown>>().notNull().default({}),
  boundUserUid: text('bound_user_uid'),
  seatHash: text('seat_hash'),
  notBefore: timestamp('not_before').defaultNow().notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  revokedAt: timestamp('revoked_at'),
  allowGuestSeat: boolean('allow_guest_seat').notNull().default(false),
  seatClaimedAt: timestamp('seat_claimed_at'),
  seatId: text('seat_id'),
  seatFingerprintHash: text('seat_fingerprint_hash'),
  seatLabel: text('seat_label'),
  seatGeneration: integer('seat_generation').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('capability_links_owner_created_idx').on(table.ownerUid, table.createdAt),
  index('capability_links_nonce_idx').on(table.nonce),
  index('capability_links_expiry_idx').on(table.expiresAt, table.revokedAt),
]);

export const pairwiseComparisons = pgTable('pairwise_comparisons', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUid: text('owner_uid').notNull(),
  termId: uuid('term_id').references(() => academicTerms.id, { onDelete: 'cascade' }),
  criterionCode: text('criterion_code').notNull().default('A'),
  winnerSubmissionId: text('winner_submission_id').notNull(),
  loserSubmissionId: text('loser_submission_id').notNull(),
  judgeUid: text('judge_uid').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('pairwise_comparisons_owner_idx').on(table.ownerUid, table.createdAt),
  index('pairwise_comparisons_term_idx').on(table.termId, table.criterionCode),
]);
