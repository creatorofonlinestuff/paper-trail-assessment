import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  parsePaper,
  normalizeQuestionRowsForUpsert,
  answerMatchesKey,
  buildAssessmentSavePayload,
  buildGradingMatrix,
  buildResponsesCsv,
  sanitizeQuestionForStudent,
  gradeObjectiveResponse,
  prepareBulkExportPapers,
  isGradableQuestion,
  isAnswerableQuestion,
  buildNavigatorSections,
  computeAttemptLifecycleState,
  computeExtendedDeadline,
  cleanSingleQuestionFeedback,
  USER_PALETTES,
  parseUrlAssessmentCode,
  computeProctorLockState,
  BUILT_IN_GRADING_PRESETS,
  CURRICULUM_BOARDS,
  ULTRA_STRICT_EXAMINER_PROMPT,
  computeExamConnectivityState,
  computeWeightedPaperScore,
  createDebouncedTask,
  extractPaperSections,
  formatCountdownHms,
  isIbLangLitContext,
  redactPreviewForScheduledTest,
  shouldSealExamBundle,
  composeMixedAccessCode,
  parseMixedAccessCode,
  buildRecentProgressPoints,
  shouldShowStrictTimeUpScreen,
  computeAdaptiveDebateState,
  computeHierarchicalQuestionLabels,
  resolveDefaultGradingPresetId,
  computeConfidenceBettingOutcome,
  summarizeConfidenceBetting,
  normalizeQuestionTelemetry,
  summarizeHesitationHeatmap,
  computeRolledUpQuestionMarks,
  parseYouTubeEmbed,
  evaluatePlotterExpression,
  computePaperRigorRadar,
  classifyWorkspaceError,
  computeQuestionHeatStats,
  computeSectionQuestionSubtabs,
} from './paperUtils';
import { computeRemainingSeconds } from '../hooks/useExamTimer';
import { clearExamStorageFromStore } from '../utils/resetSession';
import { hasMathNotation, MATH_SNIPPETS, tokenizeMathText } from './mathFormat';
import { evaluateSciExpression } from '../components/ScientificCalculator';
import { computeSebConfigKeyHash, computeSebRequestHash, decodeSebFileBuffer, verifySebRequestHash } from './sebHash';
import { buildSebLaunchUrl, generateSebConfigXml, parseSebConfigXml } from './sebUtils';
import { isSebHandshakeValid } from '../middleware/seb';
import { mutateWithColumnFallback, isAttemptLimitConstraintError } from './supabaseResilience';

test('mutateWithColumnFallback recovers from legacy assessments_attempt_limit_check (0 -> 50)', async () => {
  const calls: Array<Record<string, unknown>> = [];
  const payload = buildAssessmentSavePayload({
    ownerId: 'teacher-1',
    practiceOnly: false,
    form: { title: 'Unit Test Paper', multiple_attempts: true, attempt_limit: 0, duration_minutes: 60, status: 'draft' },
  });

  const res = await mutateWithColumnFallback(
    payload,
    ['delivery_mode', 'lockdown_url', 'practice_only', 'subject_label'],
    async (clean) => {
      calls.push({ ...clean });
      if (Number(clean.attempt_limit) === 0) {
        return {
          data: null,
          error: {
            code: '23514',
            message: 'new row for relation "assessments" violates check constraint "assessments_attempt_limit_check"',
          },
        };
      }
      return { data: { id: 'paper-123' }, error: null };
    },
  );

  assert.equal(res.error, null);
  assert.deepEqual(res.data, { id: 'paper-123' });
  assert.equal(res.usedAttemptLimitFallback, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].attempt_limit, 0);
  assert.equal(calls[1].attempt_limit, 50);
  assert.ok(res.strippedColumns?.some((item) => item.includes('assessments_attempt_limit_check')));
});

test('mutateWithColumnFallback strips unmigrated optional columns on PGRST204 and succeeds', async () => {
  const payload = buildAssessmentSavePayload({
    ownerId: 'teacher-1',
    practiceOnly: false,
    form: { title: 'Drift Paper', multiple_attempts: true, attempt_limit: 0 },
  });

  const res = await mutateWithColumnFallback(
    payload,
    ['delivery_mode', 'lockdown_url', 'practice_only', 'subject_label'],
    async (clean) => {
      if ('delivery_mode' in clean) {
        return {
          data: null,
          error: { code: 'PGRST204', message: "Could not find the 'delivery_mode' column of 'assessments' in the schema cache" },
        };
      }
      if ('practice_only' in clean) {
        return {
          data: null,
          error: { code: 'PGRST204', message: "Could not find the 'practice_only' column of 'assessments' in the schema cache" },
        };
      }
      return { data: { id: 'paper-456' }, error: null };
    },
  );

  assert.equal(res.error, null);
  assert.deepEqual(res.data, { id: 'paper-456' });
  assert.deepEqual(res.strippedColumns, ['delivery_mode', 'practice_only']);
});

test('isAttemptLimitConstraintError identifies code 23514 and constraint name', () => {
  assert.equal(
    isAttemptLimitConstraintError({
      code: '23514',
      message: 'new row for relation "assessments" violates check constraint "assessments_attempt_limit_check"',
    }),
    true,
  );
  assert.equal(isAttemptLimitConstraintError({ code: '42501', message: 'permission denied' }), false);
});

test('normalizeQuestionRowsForUpsert always assigns non-null string ids to prevent PostgREST null-id errors', () => {
  let seq = 0;
  const rows = normalizeQuestionRowsForUpsert(
    'assess-1',
    [
      { id: 'existing-q1', label: '1', prompt: 'Existing', source: '', question_type: 'long', marks: 4, options: [], criteria: [] },
      { label: '2', prompt: 'New question', source: '', question_type: 'short', marks: 2, options: [], criteria: [] },
    ],
    () => `generated-${++seq}`,
  );
  assert.equal(rows[0].id, 'existing-q1');
  assert.equal(rows[1].id, 'generated-1');
  assert.equal(rows[1].position, 1);
});

test('parsePaper splits numbered questions, marks, and MCQ options', () => {
  const parsed = parsePaper(
    '1. Explain scarcity in two sentences. [4 marks]\n2. Which resource is renewable?\nA) Solar\nB) Coal',
    [],
  );
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].marks, 4);
  assert.equal(parsed[1].question_type, 'multiple_choice');
  assert.deepEqual(parsed[1].options, ['Solar', 'Coal']);
});

test('answerMatchesKey grades objective question types accurately', () => {
  assert.equal(answerMatchesKey({ question_type: 'multiple_choice', answer_key: 'Solar', answer: 'solar' }), true);
  assert.equal(answerMatchesKey({ question_type: 'numeric', answer_key: '3.5', answer: '3.50' }), true);
  assert.equal(answerMatchesKey({ question_type: 'multiple_select', answer_key: 'A; B', answer: ['B', 'A'] }), true);
  assert.equal(answerMatchesKey({ question_type: 'long', answer_key: 'Any rubric', answer: 'Essay' }), null);
});

test('buildGradingMatrix computes Q-by-Q cells, totals, percentages, and publication flags', () => {
  const matrix = buildGradingMatrix({
    assessment: { results_published: false },
    questions: [
      { id: 'q1', position: 0, label: '1', marks: 4 },
      { id: 'q2', position: 1, label: '2', marks: 6 },
      { id: 'q3', position: 2, label: '3', marks: 5 },
    ],
    attempts: [
      {
        id: 'att-1',
        student_id: 'stu-1',
        student: { display_name: 'Asha' },
        status: 'submitted',
        started_at: '2026-01-01T10:00:00Z',
        submitted_at: '2026-01-01T10:25:00Z',
        ends_at: '2026-01-01T10:30:00Z',
        extra_time_minutes: 5,
        result_visibility_override: 'published',
      },
    ],
    responses: [
      { attempt_id: 'att-1', question_id: 'q1', answer: 'Full explanation', marks_awarded: 3.5, feedback: 'Clear reasoning' },
      { attempt_id: 'att-1', question_id: 'q2', answer: 'Draft notes' },
    ],
  });

  assert.equal(matrix.rows.length, 1);
  const row = matrix.rows[0];
  assert.equal(row.studentName, 'Asha');
  assert.equal(row.isPublished, true);
  assert.equal(row.totalAwarded, 3.5);
  assert.equal(row.maxMarks, 15);
  assert.equal(row.percent, 23);
  assert.equal(row.cells[0].status, 'graded');
  assert.equal(row.cells[0].marksAwarded, 3.5);
  assert.equal(row.cells[1].status, 'answered');
  assert.equal(row.cells[1].marksAwarded, null);
  assert.equal(row.cells[2].status, 'blank');
});

test('buildResponsesCsv escapes RFC-4180 quotes and neutralizes spreadsheet formula injection', () => {
  const csv = buildResponsesCsv({
    assessmentTitle: 'TEA "Mock" Paper',
    questions: [{ id: 'q1', position: 0, label: '1', prompt: 'Explain "scarcity"', marks: 4 }],
    attempts: [
      {
        id: 'att-1',
        student: { display_name: '=CMD()' },
        submitted_at: '2026-01-01T10:25:00Z',
      },
    ],
    responses: [{ attempt_id: 'att-1', question_id: 'q1', answer: '+1+1', marks_awarded: 4, feedback: '@good' }],
    includeMarks: true,
  });

  assert.ok(csv.includes('"\'=CMD()"'));
  assert.ok(csv.includes('"TEA ""Mock"" Paper"'));
  assert.ok(csv.includes('"\'+1+1"'));
  assert.ok(csv.includes('"\'@good"'));
});

test('buildAssessmentSavePayload persists peer viewing/grading permissions and anonymization', () => {
  const payload = buildAssessmentSavePayload({
    ownerId: 'teacher-1',
    practiceOnly: false,
    form: {
      title: 'Peer Critique Lab',
      allow_peer_viewing: true,
      allow_peer_grading: true,
      peer_anonymize: false,
    },
  });
  assert.equal(payload.allow_peer_viewing, true);
  assert.equal(payload.allow_peer_grading, true);
  assert.equal(payload.peer_anonymize, false);
});

test('buildGradingMatrix aggregates peer review counts and averages per cell', () => {
  const matrix = buildGradingMatrix({
    assessment: { results_published: false },
    questions: [{ id: 'q1', position: 0, label: '1', marks: 6 }],
    attempts: [{ id: 'att-1', student_id: 'stu-1', student: { display_name: 'Maya' }, status: 'submitted' }],
    responses: [{ attempt_id: 'att-1', question_id: 'q1', answer: 'My argument', marks_awarded: 5 }],
    peerReviews: [
      { attempt_id: 'att-1', question_id: 'q1', marks_awarded: 4, feedback: 'Good start' },
      { attempt_id: 'att-1', question_id: 'q1', marks_awarded: 5, feedback: 'Strong link' },
    ],
  });
  assert.equal(matrix.rows[0].cells[0].peerReviewCount, 2);
  assert.equal(matrix.rows[0].cells[0].peerAvgMarks, 4.5);
});

test('SEB SHA-256 request hash verification accepts exact URL+BEK match, strips fragments, and rejects spoofed headers', () => {
  const bek = 'a'.repeat(64);
  const url = 'https://exam.school.edu/api/exam/att-1/bundle';
  const expectedHash = computeSebRequestHash(`${url}#section1`, bek);
  assert.equal(expectedHash.length, 64);

  assert.equal(verifySebRequestHash([url], expectedHash, bek), true);
  assert.equal(verifySebRequestHash([url], expectedHash.toUpperCase(), bek), true);
  assert.equal(verifySebRequestHash(['https://other.host/api/exam/att-1/bundle', url], expectedHash, bek), true);
  assert.equal(verifySebRequestHash([url], '0'.repeat(64), bek), false);
  assert.equal(verifySebRequestHash([url], 'not-a-hex-hash', bek), false);
  assert.equal(verifySebRequestHash([url], expectedHash, ''), false);
});

test('generateSebConfigXml creates hardened VM-blocked plist with rejoin lock and parseSebConfigXml inspects XML vs encrypted files', () => {
  const xml = generateSebConfigXml({
    title: 'MYP4 Math FA1',
    startUrl: 'https://papertrail.example/?code=MATH2026#top',
    allowVirtualMachine: false,
    blockScreenSharing: true,
    rejoinLock: true,
  });
  assert.ok(xml.includes('<key>sendBrowserExamKey</key>'));
  assert.ok(xml.includes('<key>allowVirtualMachine</key>\n  <false/>'));
  assert.ok(xml.includes('<key>allowQuit</key>\n  <false/>'));
  assert.ok(xml.includes('<key>restartExamUseStartURL</key>\n  <true/>'));
  assert.ok(!xml.includes('#top'));

  const parsedXml = parseSebConfigXml(xml);
  assert.equal(parsedXml.isEncrypted, false);
  assert.equal(parsedXml.startUrl, 'https://papertrail.example/?code=MATH2026');
  assert.equal(parsedXml.allowVirtualMachine, false);
  assert.equal(parsedXml.allowQuit, false);
  assert.equal(parsedXml.enableUrlFilter, false);

  const parsedEncrypted = parseSebConfigXml('pswd\x00\x01encrypted-binary-seb-payload');
  assert.equal(parsedEncrypted.isEncrypted, true);
  assert.ok(parsedEncrypted.summary.includes('Encrypted/binary'));

  const withQuitHash = generateSebConfigXml({
    title: 'MYP4 Quit Test',
    startUrl: 'https://papertrail.example/?code=Q1',
    rejoinLock: true,
    quitPasswordHash: 'abc123hash',
  });
  assert.ok(withQuitHash.includes('<key>hashedQuitPassword</key>\n  <string>abc123hash</string>'));
  assert.equal(buildSebLaunchUrl('https://papertrail.example/api/seb/config/Q1'), 'sebs://papertrail.example/api/seb/config/Q1');
  assert.equal(buildSebLaunchUrl('http://localhost:3000/api/seb/config/Q1'), 'seb://localhost:3000/api/seb/config/Q1');
});

test('decodeSebFileBuffer decodes plnd gzipped XML, computes canonical ConfigKeyHash, and flags pswd encrypted files', () => {
  const xml = generateSebConfigXml({
    title: 'ConfigKey Test',
    startUrl: 'https://exam.school.edu/?code=TOK2026',
    allowVirtualMachine: false,
    rejoinLock: true,
  });
  const directHash = computeSebConfigKeyHash(xml);
  assert.match(directHash, /^[a-f0-9]{64}$/);

  const plndPayload = Buffer.concat([Buffer.from('plnd', 'ascii'), zlib.gzipSync(Buffer.from(xml, 'utf8'))]);
  const gzippedPlnd = zlib.gzipSync(plndPayload);
  const decoded = decodeSebFileBuffer(gzippedPlnd);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.startUrl, 'https://exam.school.edu/?code=TOK2026');
  assert.equal(decoded.configKeyHash, directHash);
  assert.equal(decoded.allowQuit, false);

  const pswdPayload = Buffer.concat([Buffer.from('pswd', 'ascii'), Buffer.alloc(80, 7)]);
  const needsPass = decodeSebFileBuffer(pswdPayload);
  assert.equal(needsPass.ok, false);
  assert.equal(needsPass.needsPassword, true);
});

test('sanitizeQuestionForStudent removes answer_key, answerKey, and explanation fields', () => {
  const safe = sanitizeQuestionForStudent({
    id: 'q1',
    prompt: 'What is 2 + 2?',
    options: ['3', '4', '5'],
    marks: 2,
    answer_key: '4',
    answerKey: '4',
    explanation: 'Basic arithmetic',
  });
  assert.equal(safe.id, 'q1');
  assert.equal(safe.prompt, 'What is 2 + 2?');
  assert.equal('answer_key' in safe, false);
  assert.equal('answerKey' in safe, false);
  assert.equal('explanation' in safe, false);
});

test('gradeObjectiveResponse scores objective answers server-side and skips subjective questions', () => {
  assert.deepEqual(
    gradeObjectiveResponse({ questionType: 'multiple_choice', answerKey: 'Carbon', answer: 'carbon', maxMarks: 3 }),
    { autoGraded: true, isCorrect: true, marksAwarded: 3 },
  );
  assert.deepEqual(
    gradeObjectiveResponse({ questionType: 'numeric', answerKey: '42', answer: '41', maxMarks: 2 }),
    { autoGraded: true, isCorrect: false, marksAwarded: 0 },
  );
  assert.deepEqual(
    gradeObjectiveResponse({ questionType: 'long', answerKey: 'Essay rubric', answer: 'My essay', maxMarks: 8 }),
    { autoGraded: false, isCorrect: null, marksAwarded: null },
  );
});

test('prepareBulkExportPapers sorts questions and computes paper totals', () => {
  const prepared = prepareBulkExportPapers([
    {
      paper: { id: 'p1', title: 'Paper A' },
      questions: [
        { id: 'q2', position: 1, label: '2', marks: 4 },
        { id: 'q1', position: 0, label: '1', marks: 2 },
      ],
    },
  ]);
  assert.equal(prepared.length, 1);
  assert.equal(prepared[0].totalMarks, 6);
  assert.equal(prepared[0].questionCount, 2);
  assert.equal(prepared[0].questions[0].label, '1');
});

test('isGradableQuestion, normalizeQuestionRowsForUpsert, matrix, CSV, and bulk export exclude section and content items from marks', () => {
  assert.equal(isGradableQuestion({ question_type: 'section' }), false);
  assert.equal(isGradableQuestion({ question_type: 'content' }), false);
  assert.equal(isGradableQuestion({ question_type: 'short' }), true);

  let seq = 0;
  const rows = normalizeQuestionRowsForUpsert(
    'assess-sec',
    [
      { label: 'Section A', prompt: 'Data Response', source: 'Read carefully', question_type: 'section', marks: 99, options: ['ignored'], criteria: [] },
      { label: '', prompt: 'Passage on solar adoption.', source: '', question_type: 'content', marks: 10, options: [], criteria: [] },
      { label: '1', prompt: 'Explain one benefit.', source: '', question_type: 'short', marks: 4, options: [], criteria: [] },
    ],
    () => `id-${++seq}`,
  );
  assert.equal(rows[0].marks, 0);
  assert.deepEqual(rows[0].options, []);
  assert.equal(rows[1].marks, 0);
  assert.equal(rows[2].marks, 4);

  const matrix = buildGradingMatrix({
    assessment: { results_published: false },
    questions: rows,
    attempts: [
      { id: 'att-joined', student_id: 's0', student: { display_name: 'Joined Only' }, status: 'joined' },
      { id: 'att-live', student_id: 's1', student: { display_name: 'Active Student' }, status: 'in_progress' },
    ],
    responses: [{ attempt_id: 'att-live', question_id: 'id-3', answer: 'Lower fuel cost', marks_awarded: 3 }],
  });
  assert.equal(matrix.questions.length, 1);
  assert.equal(matrix.rows.length, 1);
  assert.equal(matrix.rows[0].maxMarks, 4);
  assert.equal(matrix.rows[0].totalAwarded, 3);

  const csv = buildResponsesCsv({
    assessmentTitle: 'Section Test',
    questions: rows,
    attempts: [
      { id: 'att-joined', student: { display_name: 'Joined Only' }, status: 'joined' },
      { id: 'att-live', student: { display_name: 'Active Student' }, status: 'submitted', submitted_at: '2026-01-01T10:00:00Z' },
    ],
    responses: [{ attempt_id: 'att-live', question_id: 'id-3', answer: 'Lower fuel cost', marks_awarded: 3 }],
  });
  assert.equal(csv.includes('Joined Only'), false);
  assert.equal(csv.includes('Data Response'), false);
  assert.equal(csv.includes('Explain one benefit.'), true);

  const bulk = prepareBulkExportPapers([{ paper: { id: 'assess-sec', title: 'Section Test' }, questions: rows }]);
  assert.equal(bulk[0].questionCount, 1);
  assert.equal(bulk[0].totalMarks, 4);
  assert.equal(bulk[0].questions.length, 3);
});

test('computeAttemptLifecycleState & computeExtendedDeadline handle joined, in_progress, time_up, extra time, and submitted', () => {
  const now = new Date('2026-06-01T10:00:00Z').getTime();
  assert.equal(computeAttemptLifecycleState({ status: 'joined', ends_at: '2026-06-01T09:00:00Z' }, now), 'joined');
  assert.equal(computeAttemptLifecycleState({ status: 'submitted', ends_at: '2026-06-01T09:00:00Z' }, now), 'submitted');
  assert.equal(computeAttemptLifecycleState({ status: 'in_progress', ends_at: '2026-06-01T10:15:00Z' }, now), 'in_progress');
  assert.equal(computeAttemptLifecycleState({ status: 'in_progress', ends_at: '2026-06-01T09:59:59Z' }, now), 'time_up');

  const extended = computeExtendedDeadline('2026-06-01T09:50:00Z', now, 10);
  assert.equal(extended.toISOString(), '2026-06-01T10:10:00.000Z');
  assert.equal(
    computeAttemptLifecycleState({ status: 'in_progress', ends_at: extended.toISOString() }, now),
    'in_progress',
  );
});

test('cleanSingleQuestionFeedback fixes whole-assessment phrasing on single questions and includes 18 curated luxury palettes', () => {
  const cleaned = cleanSingleQuestionFeedback('Feed Up: This assessment asks you to analyze trade. Feed Forward: Add concrete data.');
  assert.equal(cleaned.includes('assessment asks'), false);
  assert.equal(cleaned.includes('this question asks'), true);
  assert.equal(cleaned.includes('Feed Up:'), false);
  assert.equal(USER_PALETTES.length, 19);
  assert.ok(USER_PALETTES.some((p) => p.id === 'espresso-gold'));
  assert.ok(USER_PALETTES.some((p) => p.id === 'oxford-ink'));
  assert.ok(USER_PALETTES.some((p) => p.id === 'botanical-archive'));
  assert.ok(USER_PALETTES.some((p) => p.id === 'burgundy-library'));
  assert.ok(USER_PALETTES.some((p) => p.id === 'velvet-moss-dark'));
  assert.ok(USER_PALETTES.some((p) => p.id === 'coastal-copper-mix'));
  assert.ok(USER_PALETTES.some((p) => p.id === 'graphite-studio'));
  for (const pal of USER_PALETTES) {
    assert.equal(pal.swatches.length, 4, `${pal.id} must have 4 swatches`);
  }
});

test('isSebHandshakeValid verifies BEK, ConfigKeyHash, proxy URLs, requireHash lock, and ownerPreview', () => {
  const bek = 'b'.repeat(64);
  const ckh = 'c'.repeat(64);
  const pageUrl = 'https://proxy.school.edu/paper/abc';
  const expectedReqHash = computeSebRequestHash(pageUrl, bek);
  const expectedCfgHash = computeSebRequestHash(pageUrl, ckh);

  const mockReq = (headers: Record<string, string>) =>
    ({
      originalUrl: '/api/exam/att-1/bundle',
      url: '/api/exam/att-1/bundle',
      protocol: 'https',
      headers,
      get: (name: string) => headers[name.toLowerCase()] || headers[name] || '',
      header: (name: string) => headers[name.toLowerCase()] || headers[name] || '',
    }) as any;

  assert.equal(
    isSebHandshakeValid(
      mockReq({
        host: 'internal-container:3000',
        referer: pageUrl,
        'x-safeexambrowser-request-hash': '',
        'X-SafeExamBrowser-RequestHash': expectedReqHash,
      }),
      { browserExamKey: bek, requireHash: true },
    ).valid,
    true,
  );

  assert.equal(
    isSebHandshakeValid(
      mockReq({
        host: 'proxy.school.edu',
        referer: pageUrl,
        'X-SafeExamBrowser-ConfigKeyHash': expectedCfgHash,
      }),
      { configKeyHash: ckh, requireHash: true },
    ).valid,
    true,
  );

  assert.equal(
    isSebHandshakeValid(
      mockReq({
        host: 'proxy.school.edu',
        referer: pageUrl,
        'User-Agent': 'Mozilla/5.0 SEB/3.7',
      }),
      { browserExamKey: '', configKeyHash: '', requireHash: true },
    ).valid,
    false,
  );

  assert.equal(
    isSebHandshakeValid(
      mockReq({
        host: 'proxy.school.edu',
        referer: pageUrl,
        'User-Agent': 'Mozilla/5.0 SEB/3.7',
      }),
      { browserExamKey: '', configKeyHash: '', requireHash: false },
    ).valid,
    true,
  );

  assert.deepEqual(
    isSebHandshakeValid(
      mockReq({ host: 'proxy.school.edu', 'User-Agent': 'Mozilla/5.0 Chrome/130' }),
      { browserExamKey: bek, requireHash: true, ownerPreview: true },
    ),
    { valid: true, mode: 'owner_preview' },
  );

  assert.equal(
    isSebHandshakeValid(
      mockReq({ host: 'proxy.school.edu', 'User-Agent': 'Mozilla/5.0 Chrome/130' }),
      { browserExamKey: bek, requireHash: true, ownerPreview: false },
    ).valid,
    false,
  );
});

test('parseUrlAssessmentCode, computeProctorLockState, BUILT_IN_GRADING_PRESETS, and IB save payload work accurately', () => {
  assert.equal(parseUrlAssessmentCode('?code=tea2026&seb=1'), 'TEA2026');
  assert.equal(parseUrlAssessmentCode('?join=myp_math1'), 'MYPMATH1');
  assert.equal(parseUrlAssessmentCode(''), '');

  assert.deepEqual(
    computeProctorLockState({ focusLockEnabled: true, maxFocusWarnings: 3, focusLossCount: 0 }),
    { locked: false, warningsRemaining: 3, activeStrikes: 0, severity: 'clear' },
  );
  assert.deepEqual(
    computeProctorLockState({ focusLockEnabled: true, maxFocusWarnings: 3, focusLossCount: 2 }),
    { locked: false, warningsRemaining: 1, activeStrikes: 2, severity: 'caution' },
  );
  assert.deepEqual(
    computeProctorLockState({ focusLockEnabled: true, maxFocusWarnings: 3, focusLossCount: 3 }),
    { locked: true, warningsRemaining: 0, activeStrikes: 3, severity: 'locked' },
  );
  assert.deepEqual(
    computeProctorLockState({ focusLockEnabled: false, maxFocusWarnings: 2, focusLossCount: 5 }),
    { locked: false, warningsRemaining: 0, activeStrikes: 5, severity: 'caution' },
  );

  assert.ok(BUILT_IN_GRADING_PRESETS.some((p) => p.id === '__preset_brutal_ib__'));

  const payload = buildAssessmentSavePayload({
    ownerId: 'teacher-ib',
    practiceOnly: false,
    form: {
      title: 'IB DP HL Paper 2',
      ib_programme: 'IB DP HL',
      exam_stakes: 'Final Exam',
      global_context: 'Globalization and sustainability',
      school_profile: 'Oakridge International School',
      seb_quit_password: 'exit-password-123',
      focus_lock_enabled: true,
      max_focus_warnings: 2,
      block_clipboard: true,
    },
  });
  assert.equal(payload.ib_programme, 'IB DP HL');
  assert.equal(payload.exam_stakes, 'Final Exam');
  assert.equal(payload.global_context, 'Globalization and sustainability');
  assert.equal(payload.school_profile, 'Oakridge International School');
  assert.equal(payload.seb_quit_password, 'exit-password-123');
  assert.equal(payload.focus_lock_enabled, true);
  assert.equal(payload.max_focus_warnings, 2);
  assert.equal(payload.block_clipboard, true);
});

test('tokenizeMathText parses inline, display, paren, and bracket LaTeX while ignoring currency & escaped dollars', () => {
  const inline = tokenizeMathText('Solve $x^2 + 3x = 10$ for $x$.');
  assert.deepEqual(inline, [
    { type: 'text', value: 'Solve ' },
    { type: 'inline', value: 'x^2 + 3x = 10' },
    { type: 'text', value: ' for ' },
    { type: 'inline', value: 'x' },
    { type: 'text', value: '.' },
  ]);

  const display = tokenizeMathText('Integral:\n$$\\int_0^1 x^2 \\, dx = \\frac{1}{3}$$\nVerify.');
  assert.equal(display.some((t) => t.type === 'display' && t.value.includes('\\frac{1}{3}')), true);

  const parenBracket = tokenizeMathText('Vector \\(\\vec{v}\\) and \\[E = mc^2\\].');
  assert.equal(parenBracket.some((t) => t.type === 'inline' && t.value === '\\vec{v}'), true);
  assert.equal(parenBracket.some((t) => t.type === 'display' && t.value === 'E = mc^2'), true);

  // Currency should NOT be misread as LaTeX math
  const currency = tokenizeMathText('The tax rose from $50 to $60 per unit.');
  assert.equal(currency.every((t) => t.type === 'text'), true);
  assert.equal(hasMathNotation('Price is $120 and cost is $40.'), false);
  assert.equal(hasMathNotation('Escaped \\$50 bill.'), false);
  assert.equal(hasMathNotation('Compute $\\sqrt{144}$.'), true);
  assert.ok(MATH_SNIPPETS.length >= 12);
});

test('multi-board curricula and 100% ultra-strict examiner presets cover IB, Cambridge, and CBSE', () => {
  assert.deepEqual([...CURRICULUM_BOARDS], ['IB', 'Cambridge', 'CBSE', 'Universal']);
  assert.ok(ULTRA_STRICT_EXAMINER_PROMPT.includes('MAXIMUM CHIEF-EXAMINER STRICTNESS'));
  assert.ok(ULTRA_STRICT_EXAMINER_PROMPT.includes('Cambridge'));
  assert.ok(ULTRA_STRICT_EXAMINER_PROMPT.includes('CBSE'));
  assert.equal(BUILT_IN_GRADING_PRESETS.length, 7);
  assert.ok(BUILT_IN_GRADING_PRESETS.some((p) => p.id === '__preset_ultra_strict__' && p.strictness === 'ultra_strict'));
  assert.ok(BUILT_IN_GRADING_PRESETS.some((p) => p.id === '__preset_cambridge_strict__' && p.board === 'Cambridge'));
  assert.ok(BUILT_IN_GRADING_PRESETS.some((p) => p.id === '__preset_cbse_strict__' && p.board === 'CBSE'));
  assert.ok(BUILT_IN_GRADING_PRESETS.some((p) => p.id === '__preset_ib_langlit_strict__' && p.id));
  assert.ok(BUILT_IN_GRADING_PRESETS.some((p) => p.id === '__preset_pyp_early__' && p.strictness === 'balanced'));
});

test('redactPreviewForScheduledTest conceals questions, points, and instructions while scheduled lock is active', () => {
  const futureStart = '2026-12-01T12:00:00Z';
  const nowLocked = new Date('2026-12-01T11:58:23Z').getTime();
  const locked = redactPreviewForScheduledTest(
    {
      title: 'MYP4_TEA1_I&S_2026',
      question_count: 16,
      total_marks: 80,
      instructions: 'Secret prompt clues',
      scheduled_start_at: futureStart,
    },
    nowLocked,
  );
  assert.equal(locked.is_scheduled_locked, true);
  assert.equal(locked.questions_concealed, true);
  assert.equal(locked.question_count, null);
  assert.equal(locked.total_marks, null);
  assert.equal(locked.instructions, '');
  assert.equal(formatCountdownHms(locked.starts_in_seconds), '00:01:37');

  const nowOpen = new Date('2026-12-01T12:00:05Z').getTime();
  const unlocked = redactPreviewForScheduledTest(
    {
      title: 'MYP4_TEA1_I&S_2026',
      question_count: 16,
      total_marks: 80,
      instructions: 'Show all working.',
      scheduled_start_at: futureStart,
    },
    nowOpen,
  );
  assert.equal(unlocked.is_scheduled_locked, false);
  assert.equal(unlocked.questions_concealed, false);
  assert.equal(unlocked.question_count, 16);
  assert.equal(unlocked.total_marks, 80);
});

test('extractPaperSections groups items into clickable section tabs and computes connectivity & weighted scores', () => {
  const sections = extractPaperSections([
    { id: 's1', question_type: 'section', label: 'Section A', prompt: 'Core Algebra' },
    { id: 'q1', question_type: 'calculation_sci', label: '1', marks: 4 },
    { id: 's2', question_type: 'section', label: 'Section B', prompt: 'GeoGebra Modelling' },
    { id: 'q2', question_type: 'geogebra_graph', label: '2', marks: 8 },
    { id: 'q3', question_type: 'multimedia_response', label: '3', marks: 6 },
  ]);
  assert.equal(sections.length, 2);
  assert.equal(sections[0].gradableCount, 1);
  assert.equal(sections[1].firstIndex, 2);
  assert.equal(sections[1].gradableCount, 2);

  assert.equal(computeExamConnectivityState({ online: false, saving: false, dirtyCount: 2 }).label, 'Offline');
  assert.equal(computeExamConnectivityState({ online: true, saving: true, dirtyCount: 1 }).label, 'Syncing');
  assert.equal(computeExamConnectivityState({ online: true, saving: false, dirtyCount: 1 }).label, 'Syncing');
  assert.equal(computeExamConnectivityState({ online: true, saving: false, dirtyCount: 0 }).label, 'Online');

  const weighted = computeWeightedPaperScore({ awarded: 40, max: 50, weightPercent: 25 });
  assert.equal(weighted.rawPercent, 80);
  assert.equal(weighted.weightedContribution, 20);

  assert.equal(isIbLangLitContext('English Language & Literature Paper 1', 'IB DP HL'), true);
  assert.equal(isIbLangLitContext('Physics SL', 'IB DP SL'), false);
});

test('createDebouncedTask coalesces rapid calls and supports immediate flush', async () => {
  let runs = 0;
  const task = createDebouncedTask(() => {
    runs += 1;
  }, 40);
  task.schedule();
  task.schedule();
  assert.equal(task.isPending(), true);
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(runs, 1);
  task.schedule();
  await task.flush();
  assert.equal(runs, 2);
  assert.equal(task.isPending(), false);
});

test('evaluateSciExpression safely evaluates arithmetic, powers, roots, constants, and trig without eval()', () => {
  assert.equal(evaluateSciExpression('2 + 3 * 4^2'), 50);
  assert.ok(Math.abs(evaluateSciExpression('sin(30)', 0, true) - 0.5) < 1e-9);
  assert.ok(Math.abs(evaluateSciExpression('cos(pi)', 0, false) + 1) < 1e-9);
  assert.equal(evaluateSciExpression('sqrt(144) + log(100)'), 14);
  assert.equal(evaluateSciExpression('Ans * 2', 21), 42);
  assert.throws(() => evaluateSciExpression('1 / 0'));
});

test('composeMixedAccessCode & parseMixedAccessCode handle forward, reversed, and plain codes', () => {
  assert.equal(composeMixedAccessCode('tea2026', 's4829a'), 'TEA2026-S4829A');
  assert.deepEqual(parseMixedAccessCode('tea2026-s4829a'), {
    paperCode: 'TEA2026',
    studentCode: 'S4829A',
    isMixed: true,
  });
  assert.deepEqual(parseMixedAccessCode('S4829A_TEA2026'), {
    paperCode: 'TEA2026',
    studentCode: 'S4829A',
    isMixed: true,
  });
  assert.deepEqual(parseMixedAccessCode('TEA2026'), {
    paperCode: 'TEA2026',
    studentCode: '',
    isMixed: false,
  });
});

test('buildRecentProgressPoints computes chronological percentages and never leaks unpublished teacher grades', () => {
  const pts = buildRecentProgressPoints([
    {
      id: 'att-hidden',
      status: 'submitted',
      submitted_at: '2026-05-01T10:00:00Z',
      earned_marks: 18,
      total_marks: 20,
      result_visibility_override: 'inherit',
      assessment: { title: 'Unpublished Exam', code: 'HID1', results_published: false, practice_only: false },
    },
    {
      id: 'att-override-hidden',
      status: 'submitted',
      submitted_at: '2026-05-02T10:00:00Z',
      earned_marks: 19,
      total_marks: 20,
      result_visibility_override: 'hidden',
      assessment: { title: 'Explicitly Hidden', code: 'HID2', results_published: true, practice_only: false },
    },
    {
      id: 'att-pub-2',
      status: 'submitted',
      submitted_at: '2026-05-05T10:00:00Z',
      earned_marks: 17,
      total_marks: 20,
      result_visibility_override: 'inherit',
      assessment: { title: 'Later Paper', code: 'PUB2', results_published: true, practice_only: false },
    },
    {
      id: 'att-pub-1',
      status: 'submitted',
      submitted_at: '2026-05-03T10:00:00Z',
      earned_marks: 12,
      total_marks: 20,
      result_visibility_override: 'published',
      assessment: { title: 'Earlier Paper', code: 'PUB1', results_published: false, practice_only: false },
    },
    {
      id: 'att-practice',
      status: 'submitted',
      submitted_at: '2026-05-06T10:00:00Z',
      earned_marks: 8,
      total_marks: 10,
      assessment: { title: 'Practice Quiz', code: 'PR1', results_published: false, practice_only: true },
    },
  ]);

  assert.equal(pts.length, 3);
  assert.deepEqual(
    pts.map((p) => p.code),
    ['PUB1', 'PUB2', 'PR1'],
  );
  assert.deepEqual(
    pts.map((p) => p.percent),
    [60, 85, 80],
  );
});

test('shouldShowStrictTimeUpScreen & computeAdaptiveDebateState enforce strict time-up and rigor progression', () => {
  assert.equal(shouldShowStrictTimeUpScreen({ seconds: 0, submitted: false, autoSubmit: false }), true);
  assert.equal(shouldShowStrictTimeUpScreen({ seconds: 1, submitted: false, autoSubmit: false }), false);
  assert.equal(shouldShowStrictTimeUpScreen({ seconds: 0, submitted: true, autoSubmit: false }), false);
  assert.equal(shouldShowStrictTimeUpScreen({ seconds: 0, submitted: false, autoSubmit: true }), false);

  assert.equal(computeAdaptiveDebateState([]).rigor, 'balanced');
  assert.equal(computeAdaptiveDebateState([{ claim: 3, evidence: 4, rebuttal: 3 }]).rigor, 'accessible');
  assert.equal(computeAdaptiveDebateState([{ claim: 9, evidence: 8, rebuttal: 8 }]).rigor, 'rigorous');
});

test('computeHierarchicalQuestionLabels numbers questions as section.question (1.1, 1.2, 2.1) and preserves section TBA', () => {
  const numbered = computeHierarchicalQuestionLabels([
    { id: 's1', question_type: 'section', prompt: 'Section 1: Algebra', source: 'Spend 20 mins; show full working' },
    { id: 'q1', question_type: 'short', prompt: 'Solve 2x = 8', marks: 2 },
    { id: 'q2', question_type: 'calculation_sci', prompt: 'Integrate x^2', marks: 4 },
    { id: 's2', question_type: 'section', prompt: 'Section 2: Extended', source: 'Answer one essay only' },
    { id: 'q3', question_type: 'long', prompt: 'Evaluate impacts', marks: 10 },
  ]);
  assert.deepEqual(
    numbered.map((item) => item.label),
    ['Section 1', '1.1', '1.2', 'Section 2', '2.1'],
  );

  const sections = extractPaperSections(numbered);
  assert.equal(sections.length, 2);
  assert.equal(sections[0].tba, 'Spend 20 mins; show full working');
  assert.equal(sections[0].totalMarks, 6);
  assert.equal(sections[1].tba, 'Answer one essay only');
  assert.equal(sections[1].totalMarks, 10);
});

test('resolveDefaultGradingPresetId automatically picks strict embedded preset by curriculum & level', () => {
  assert.equal(resolveDefaultGradingPresetId('Kindergarten / Early Years', 'Counting & Shapes'), '__preset_pyp_early__');
  assert.equal(resolveDefaultGradingPresetId('IB DP HL', 'English Language & Literature'), '__preset_ib_langlit_strict__');
  assert.equal(resolveDefaultGradingPresetId('Cambridge IGCSE', 'Physics 0625', 'Cambridge'), '__preset_cambridge_strict__');
  assert.equal(resolveDefaultGradingPresetId('CBSE Class 12', 'Chemistry', 'CBSE'), '__preset_cbse_strict__');
  assert.equal(resolveDefaultGradingPresetId('IB DP HL', 'Economics HL'), '__preset_brutal_ib__');
});

test('Confidence Betting computes 2x win, 50-74% push, <50% loss, and aggregates net score', () => {
  const won = computeConfidenceBettingOutcome({ wager: 50, marksAwarded: 8, maxMarks: 10 });
  assert.equal(won.outcome, 'won');
  assert.equal(won.netPoints, 50);

  const push = computeConfidenceBettingOutcome({ wager: 25, marksAwarded: 6, maxMarks: 10 });
  assert.equal(push.outcome, 'partial');
  assert.equal(push.netPoints, 0);

  const lost = computeConfidenceBettingOutcome({ wager: 100, marksAwarded: 2, maxMarks: 10 });
  assert.equal(lost.outcome, 'lost');
  assert.equal(lost.netPoints, -100);

  const summary = summarizeConfidenceBetting([
    { confidence_wager: 50, marks_awarded: 9, marks: 10 },
    { confidence_wager: 25, marks_awarded: 5, marks: 10 },
    { confidence_wager: 100, marks_awarded: 1, marks: 10 },
    { confidence_wager: 75, marks_awarded: null, marks: 10 },
  ]);
  assert.equal(summary.totalWagered, 250);
  assert.equal(summary.wins, 1);
  assert.equal(summary.pushes, 1);
  assert.equal(summary.losses, 1);
  assert.equal(summary.pending, 1);
  assert.equal(summary.netPoints, -50);
});

test('Panic & Hesitation Heatmap normalizes telemetry and identifies highest friction question', () => {
  const clean = normalizeQuestionTelemetry({ hoverMs: 4200, focusMs: 18500, backspaces: 14, edits: 22 });
  assert.deepEqual(clean, { hoverMs: 4200, focusMs: 18500, backspaces: 14, edits: 22 });

  const report = summarizeHesitationHeatmap([
    { id: 's1', question_type: 'section', label: 'Section 1' },
    {
      id: 'q1',
      question_type: 'short',
      label: '1.1',
      telemetry: { hoverMs: 2000, focusMs: 12000, backspaces: 1, edits: 3 },
    },
    {
      id: 'q2',
      question_type: 'long',
      label: '1.2',
      telemetry: { hoverMs: 25000, focusMs: 180000, backspaces: 48, edits: 95 },
    },
  ]);

  assert.equal(report.items.length, 2);
  assert.equal(report.totalBackspaces, 49);
  assert.equal(report.totalFocusSeconds, 192);
  assert.equal(report.hottest?.questionId, 'q2');
  assert.equal(report.hottest?.level, 'high');
  assert.equal(report.items[0].level, 'calm');
});

test('nested subparts produce 1.1a/1.1b/1.1(i) labels and computeRolledUpQuestionMarks aggregates parent totals', () => {
  const labeled = computeHierarchicalQuestionLabels([
    { id: 'sec-1', question_type: 'section', prompt: 'Section 1' },
    { id: 'q-parent', question_type: 'long', marks: 2, prompt: 'Main calculus problem' },
    { id: 'q-sub-a', parent_id: 'q-parent', subpart_style: 'alpha', question_type: 'short', marks: 3, prompt: 'Part a' },
    { id: 'q-sub-b', parent_id: 'q-parent', subpart_style: 'alpha', question_type: 'short', marks: 4, prompt: 'Part b' },
    { id: 'q-sub-r', parent_id: 'q-parent', subpart_style: 'roman', question_type: 'short', marks: 2, prompt: 'Part iii' },
  ]);

  assert.deepEqual(
    labeled.map((q) => q.label),
    ['Section 1', '1.1', '1.1a', '1.1b', '1.1(iii)'],
  );

  const rollup = computeRolledUpQuestionMarks(labeled, 1);
  assert.equal(rollup.ownMarks, 2);
  assert.equal(rollup.childCount, 3);
  assert.equal(rollup.rolledUpMarks, 11);
});

test('parseYouTubeEmbed produces privacy-enhanced nocookie URLs with timestamps and rejects invalid URLs', () => {
  const fromWatch = parseYouTubeEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ', 15, 90);
  assert.ok(fromWatch);
  assert.equal(fromWatch.id, 'dQw4w9WgXcQ');
  assert.ok(fromWatch.embedUrl.startsWith('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'));
  assert.ok(fromWatch.embedUrl.includes('start=15'));
  assert.ok(fromWatch.embedUrl.includes('end=90'));

  const fromShort = parseYouTubeEmbed('https://youtu.be/M7lc1UVf-VE');
  assert.equal(fromShort?.id, 'M7lc1UVf-VE');
  assert.equal(parseYouTubeEmbed('https://evil.example.com/watch?v=dQw4w9WgXcQ'), null);
});

test('evaluatePlotterExpression safely evaluates polynomials, implicit multiplication, trig, and rejects unsafe input', () => {
  assert.equal(evaluatePlotterExpression('f(x) = 2x^2 - 3x + 1', 3), 10);
  assert.ok(Math.abs((evaluatePlotterExpression('y = 2sin(x) + cos(0)', Math.PI / 2) ?? 0) - 3) < 1e-9);
  assert.equal(evaluatePlotterExpression('1 / x', 0), null);
  assert.equal(evaluatePlotterExpression('process.exit(1)', 2), null);
});

test('computePaperRigorRadar summarizes estimated solving minutes and higher-order cognitive weighting', () => {
  const radar = computePaperRigorRadar(
    [
      { question_type: 'multiple_choice', marks: 2, prompt: 'State the SI unit of force.' },
      { question_type: 'long', marks: 8, prompt: 'Prove that f(x) is strictly increasing and evaluate its limit.' },
    ],
    'Answer all questions.',
  );
  assert.ok(radar.estimatedMinutes >= 12);
  assert.equal(radar.higherOrderPercent, 80);
  assert.equal(radar.recallPercent, 20);
  assert.ok(radar.summaryPill.includes('80% Higher-Order'));
});

test('classifyWorkspaceError distinguishes network timeouts, validation failures, auth errors, and conflicts', () => {
  const timeoutErr = classifyWorkspaceError({ status: 504, message: 'Request timed out' });
  assert.equal(timeoutErr.kind, 'network_timeout');
  assert.equal(timeoutErr.retryable, true);

  const schemaErr = classifyWorkspaceError({ status: 400, message: 'invalid input syntax for type uuid' });
  assert.equal(schemaErr.kind, 'schema_validation');
  assert.equal(schemaErr.retryable, false);

  const conflictErr = classifyWorkspaceError({ status: 409, message: 'Paper code already taken' });
  assert.equal(conflictErr.kind, 'conflict');

  const authErr = classifyWorkspaceError({ status: 401, message: 'Unauthorized' });
  assert.equal(authErr.kind, 'auth');
});

test('computeQuestionHeatStats calculates Outline X-Ray class averages per gradable question', () => {
  const stats = computeQuestionHeatStats(
    [
      { id: 'q1', question_type: 'short', label: '1.1', marks: 10 },
      { id: 'q2', question_type: 'long', label: '1.2', marks: 10 },
      { id: 'q3', question_type: 'short', label: '1.3', marks: 5 },
    ],
    [
      { id: 'a1', status: 'submitted' },
      { id: 'a2', status: 'in_progress' },
      { id: 'a3', status: 'joined' },
    ],
    [
      { attempt_id: 'a1', question_id: 'q1', marks_awarded: 9 },
      { attempt_id: 'a2', question_id: 'q1', marks_awarded: 8 },
      { attempt_id: 'a1', question_id: 'q2', marks_awarded: 3 },
      { attempt_id: 'a2', question_id: 'q2', marks_awarded: 4 },
      { attempt_id: 'a3', question_id: 'q3', marks_awarded: 5 },
    ],
  );

  assert.equal(stats.get('q1')?.status, 'mastered');
  assert.equal(stats.get('q1')?.avgPercent, 85);
  assert.equal(stats.get('q2')?.status, 'struggle');
  assert.equal(stats.get('q2')?.avgPercent, 35);
  assert.equal(stats.get('q3')?.status, 'ungraded');
});

test('computeAttemptLifecycleState recognizes teacher-paused attempts even past nominal ends_at', () => {
  const now = new Date('2026-06-01T10:30:00Z').getTime();
  assert.equal(
    computeAttemptLifecycleState({ status: 'in_progress', is_paused: true, ends_at: '2026-06-01T10:00:00Z' }, now),
    'paused',
  );
  assert.equal(
    computeAttemptLifecycleState({ status: 'in_progress', isPaused: true, ends_at: '2026-06-01T10:00:00Z' }, now),
    'paused',
  );
  assert.equal(
    computeAttemptLifecycleState({ status: 'submitted', is_paused: true, ends_at: '2026-06-01T10:00:00Z' }, now),
    'submitted',
  );
});

test('computeSectionQuestionSubtabs generates 2-tier section and question subtabs (2.1, 2.2, 2.3)', () => {
  const items = [
    { id: 'sec-1', question_type: 'section', prompt: 'Foundations' },
    { id: 'q1', question_type: 'short', prompt: 'Define opportunity cost', marks: 2 },
    { id: 'sec-2', question_type: 'section', prompt: 'Analysis & Modeling' },
    { id: 'q2', question_type: 'long', prompt: 'Derive equilibrium', marks: 6 },
    { id: 'q3', question_type: 'calculation_sci', prompt: 'Calculate elasticity', marks: 4 },
    { id: 'q4', question_type: 'socratic_interrogation', prompt: 'Defend policy stance', marks: 8 },
  ];
  const res = computeSectionQuestionSubtabs(items, 'sec-2');
  assert.equal(res.sections.length, 2);
  assert.equal(res.activeSection?.id, 'sec-2');
  assert.deepEqual(
    res.subtabs.map((t) => t.shortLabel),
    ['Q 2.1', 'Q 2.2', 'Q 2.3'],
  );
  assert.deepEqual(
    res.subtabs.map((t) => t.label),
    ['2.1', '2.2', '2.3'],
  );
  assert.equal(res.subtabs[2].questionType, 'socratic_interrogation');
});

test('computeRemainingSeconds freezes during pause and returns 0 upon expiry', () => {
  const now = new Date('2026-06-01T10:00:00Z').getTime();
  assert.equal(
    computeRemainingSeconds({
      endsAt: '2026-06-01T10:05:00Z',
      isPaused: false,
      nowMs: now,
    }),
    300,
  );
  assert.equal(
    computeRemainingSeconds({
      endsAt: '2026-06-01T09:50:00Z',
      isPaused: true,
      pausedRemainingSeconds: 412,
      nowMs: now,
    }),
    412,
  );
  assert.equal(
    computeRemainingSeconds({
      endsAt: '2026-06-01T09:59:59Z',
      isPaused: false,
      nowMs: now,
    }),
    0,
  );
});

test('clearExamStorageFromStore purges cached exam state while preserving unrelated preferences', () => {
  const data = new Map<string, string>([
    ['papertrail:active-attempt:stu-1', '{"id":"att-99"}'],
    ['papertrail:attempt-draft:att-99', '{"q1":"Draft"}'],
    ['papertrail:active-tab:stu-1', 'exams'],
    ['papertrail:preferred-view', 'teacher'],
    ['papertrail:display-prefs', '{"palette":"roseberry-mint"}'],
  ]);
  const fakeStore: Pick<Storage, 'length' | 'key' | 'removeItem'> = {
    get length() {
      return data.size;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
  };
  const removed = clearExamStorageFromStore(fakeStore, 'stu-1');
  assert.equal(removed.length, 3);
  assert.equal(data.has('papertrail:active-attempt:stu-1'), false);
  assert.equal(data.has('papertrail:attempt-draft:att-99'), false);
  assert.equal(data.has('papertrail:active-tab:stu-1'), false);
  assert.equal(data.get('papertrail:preferred-view'), 'teacher');
  assert.equal(data.get('papertrail:display-prefs'), '{"palette":"roseberry-mint"}');
});

test('board syllabus briefings surface 2025-2026 IB, Cambridge, and CBSE marking rules', async () => {
  const { formatBoardSyllabusUpdatesContext } = await import('./paperUtils');
  const ibBrief = formatBoardSyllabusUpdatesContext('IB', 'DP HL');
  const caieBrief = formatBoardSyllabusUpdatesContext('Cambridge', 'A-Level');
  const cbseBrief = formatBoardSyllabusUpdatesContext('CBSE', 'Class 12');

  assert.match(ibBrief, /IB 2025/i);
  assert.match(caieBrief, /Cambridge/i);
  assert.match(caieBrief, /3 s\.f\.|M1/i);
  assert.match(cbseBrief, /CBSE/i);
  assert.match(cbseBrief, /NEP|competency/i);
});

test('computeAdaptiveMasteryRoadmap ranks weakest items, projects nearest breakthrough, and stays encouraging even on low scores', async () => {
  const { computeAdaptiveMasteryRoadmap } = await import('./paperUtils');
  const roadmap = computeAdaptiveMasteryRoadmap(
    [
      {
        id: 'q1',
        label: '1.1',
        question_type: 'short',
        prompt: 'State Kirchhoff current rule.',
        marks: 4,
        marks_awarded: 3,
        feedback: 'Correct junction sum. State charge conservation explicitly for full marks.',
      },
      {
        id: 'q2',
        label: '1.2',
        question_type: 'long',
        prompt: 'Derive rotational kinetic energy of a rolling cylinder.',
        marks: 10,
        marks_awarded: 1,
        feedback: 'Forgot translational plus rotational kinetic terms and slip condition v=r*omega.',
      },
      {
        id: 'q3',
        label: '1.3',
        question_type: 'numeric',
        prompt: 'Compute escape speed at 2R.',
        marks: 6,
        marks_awarded: 2,
        feedback: 'Missing factor sqrt(2) and omitted m/s unit.',
      },
    ],
    {
      'Criterion A': { awarded: 3, max: 12 },
      'Criterion B': { awarded: 3, max: 8 },
    },
  );

  assert.equal(roadmap.totalAwarded, 6);
  assert.equal(roadmap.totalMax, 20);
  assert.equal(roadmap.overallPercent, 30);
  assert.equal(roadmap.marksLeftOnTable, 14);
  assert.equal(roadmap.tierLabel, 'Breakthrough Launchpad');
  assert.equal(roadmap.weakestTargets[0].label, '1.2');
  assert.equal(roadmap.weakestTargets[0].lostMarks, 9);
  assert.equal(roadmap.criterionGaps[0].name, 'Criterion A');
  assert.ok(roadmap.nearestBreakthrough);
  assert.equal(roadmap.nearestBreakthrough.focusLabel, 'Q1.2 & Q1.3');
  assert.equal(roadmap.nearestBreakthrough.targetGainMarks, 13);
  assert.equal(roadmap.nearestBreakthrough.projectedPercent, 95);
});



test('redactPreviewForScheduledTest also conceals a blind-sealed paper before Start', () => {
  const preview = {
    title: 'Blind Mock',
    question_count: 12,
    total_marks: 72,
    instructions: 'Answer all questions.',
    seal_until_start: true,
  };
  const sealed = redactPreviewForScheduledTest(preview, Date.now());
  assert.equal(sealed.questions_concealed, true);
  assert.equal(sealed.sealed, true);
  assert.equal(sealed.seal_until_start, true);
  assert.equal(sealed.is_scheduled_locked, false);
  assert.equal(sealed.question_count, null);
  assert.equal(sealed.total_marks, null);
  assert.equal(sealed.instructions, '');

  const explicit = redactPreviewForScheduledTest({ title: 'Explicit seal' }, Date.now(), { sealed: true });
  assert.equal(explicit.questions_concealed, true);
  assert.equal(explicit.sealed, true);

  const open = redactPreviewForScheduledTest({ title: 'Open paper', question_count: 3 }, Date.now());
  assert.equal(open.questions_concealed, false);
  assert.equal(open.sealed, false);
});

test('shouldSealExamBundle seals only joined attempts on blind papers', () => {
  assert.equal(shouldSealExamBundle({ sealUntilStart: true, attemptStatus: 'joined' }), true);
  assert.equal(shouldSealExamBundle({ sealUntilStart: true, attemptStatus: 'JOINED' }), true);
  assert.equal(shouldSealExamBundle({ sealUntilStart: true, attemptStatus: 'in_progress' }), false);
  assert.equal(shouldSealExamBundle({ sealUntilStart: true, attemptStatus: 'submitted' }), false);
  assert.equal(shouldSealExamBundle({ sealUntilStart: false, attemptStatus: 'joined' }), false);
});

test('isAnswerableQuestion and the navigator exclude stimuli, context blocks and zero-mark rows', () => {
  const items = [
    { id: 's1', question_type: 'section', prompt: 'Section A · Reading', marks: 0 },
    { id: 'stim1', question_type: 'long', prompt: 'Read the passage below.', source: 'A long reading passage.', marks: 0 },
    { id: 'stim2', question_type: 'content', prompt: 'Figure 1', source: 'A data table.', marks: 0 },
    { id: 'stim3', question_type: 'stimulus', prompt: 'Source pack', marks: 2 },
    ...Array.from({ length: 6 }, (_, i) => ({
      id: `q${i + 1}`,
      question_type: 'short',
      prompt: `Question ${i + 1}`,
      marks: 2,
    })),
  ];
  assert.equal(isAnswerableQuestion({ question_type: 'short', marks: 2 }), true);
  assert.equal(isAnswerableQuestion({ question_type: 'long', marks: 0 }), false);
  assert.equal(isAnswerableQuestion({ question_type: 'content', marks: 4 }), false);
  assert.equal(isAnswerableQuestion({ question_type: 'short', marks: 2, is_stimulus: true }), false);
  assert.equal(items.filter(isAnswerableQuestion).length, 6);

  const nav = buildNavigatorSections(items);
  assert.equal(nav.flatQuestions.length, 6);
  assert.equal(nav.sections.length, 1);
  assert.equal(nav.sections[0].questions.length, 6);
  assert.equal(nav.sections[0].totalMarks, 12);
});

test('buildResponsesCsv exports reconciled hundredths and audit override justifications', () => {
  const csv = buildResponsesCsv({
    assessmentTitle: 'Override Paper',
    questions: [{ id: 'q1', position: 0, label: '1', prompt: 'Explain the trend.', marks: 4 }],
    attempts: [{ id: 'att-1', student: { display_name: 'Avery' }, submitted_at: '2026-01-01T10:00:00Z' }],
    responses: [
      {
        attempt_id: 'att-1',
        question_id: 'q1',
        answer: 'It rises.',
        marks_awarded: 2.5,
        audit_overrides: { '=CMD()': { awarded: 1.5, justification: 'Teacher accepted the unit.' } },
      },
    ],
  });
  assert.ok(csv.includes('Marks awarded (hundredths)'));
  assert.ok(csv.includes('"250"'));
  assert.ok(csv.includes('Teacher accepted the unit.'));
  assert.ok(csv.includes('"\'=CMD()=1.5'), 'a formula-leading override key must be neutralized');
});
