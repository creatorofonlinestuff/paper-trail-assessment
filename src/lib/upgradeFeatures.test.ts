import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  DEFAULT_SEB_QUIT_PASSWORD,
  generateSebConfigXml,
  isRunningInSeb,
} from './sebUtils';
import { hashSebQuitPassword } from './sebHash';
import {
  buildBatchDiagramSummaryCsv,
  buildBatchDiagramSummaryMarkdown,
  buildLivePreviewLabels,
  coerceLabelToLatexPreview,
} from './diagramBlocks';
import {
  RUBRIC_TEMPLATES,
  filterRubricTemplates,
  mergeRubricTemplatesWithCustom,
  parseUploadedRubricText,
} from './rubricTemplates';
import { buildRubricPackageZip } from './rubricExport';
import {
  buildPaperExportFilename,
  buildPapersWordHtml,
  cleanPaperExportText,
} from './paperExport';
import {
  defaultTeacherAvatar,
  deriveMonogram,
  normalizeTeacherAvatar,
} from './teacherAvatar';

test('SEB detection and config embed quitURL, showTaskBar, and real SHA-256 hashedQuitPassword', () => {
  assert.equal(isRunningInSeb({ userAgent: 'Mozilla/5.0 SEB/3.7.0', search: '' }), true);
  assert.equal(isRunningInSeb({ userAgent: 'Mozilla/5.0 Chrome/120', search: '?seb=1' }), true);
  assert.equal(isRunningInSeb({ userAgent: 'Mozilla/5.0 Chrome/120', search: '' }), false);

  const hash = hashSebQuitPassword(DEFAULT_SEB_QUIT_PASSWORD);
  const xml = generateSebConfigXml({
    title: 'Physics Term 1',
    startUrl: 'https://example.edu/?exam=PHYS101',
    quitUrl: 'https://example.edu/api/seb/quit',
    quitPasswordHash: hash,
    showTaskBar: true,
    allowTrackedQuit: true,
    rejoinLock: true,
  });
  assert.match(xml, /<key>allowQuit<\/key>\s*<true\/>/);
  assert.match(xml, /<key>hashedQuitPassword<\/key>\s*<string>[a-f0-9]{64}<\/string>/i);
  assert.match(xml, /<key>quitURL<\/key>\s*<string>https:\/\/example\.edu\/api\/seb\/quit<\/string>/);
  assert.match(xml, /<key>showTaskBar<\/key>\s*<true\/>/);
});

test('Batch diagram summary builds unified CSV and Markdown report', () => {
  const items = [
    {
      id: '1',
      fileName: 'circuit.png',
      dataUrl: 'data:image/png;base64,AAAA',
      status: 'done' as const,
      analysis: {
        overview: 'Series resistor-capacitor circuit',
        diagram_type: 'circuit',
        labels: [
          { label: 'V = 12V', role: 'voltage source' },
          { label: 'R_1 = 4 ohm', role: 'resistor' },
        ],
        extracted_text: ['Battery 12V', 'Switch S1'],
        connections: ['Battery -> Switch S1 -> Resistor R1'],
      },
    },
    {
      id: '2',
      fileName: 'cell.png',
      dataUrl: 'data:image/png;base64,BBBB',
      status: 'error' as const,
      analysis: null,
      error: 'Unreadable image',
    },
  ];

  const csv = buildBatchDiagramSummaryCsv(items as any);
  assert.ok(csv.includes('circuit.png'));
  assert.ok(csv.includes('V = 12V'));
  assert.ok(csv.includes('Series resistor-capacitor circuit'));

  const md = buildBatchDiagramSummaryMarkdown(items as any);
  assert.ok(md.includes('circuit.png'));
  assert.ok(md.includes('Battery 12V'));
});

test('Diagram preferences live preview converts plain formulas to LaTeX cleanly', () => {
  const latex = coerceLabelToLatexPreview('H2O + CO2 -> H2CO3');
  assert.ok(latex.includes('$') && latex.includes('\\to') && latex.includes('H_2O'));

  const rowsLatex = buildLivePreviewLabels(
    [
      { label: 'v = d/t', role: 'velocity formula' },
      { label: 'F = ma', role: 'force equation' },
    ],
    'latex',
  );
  assert.equal(rowsLatex.length, 2);
  assert.ok(rowsLatex[0].formatted.includes('\\frac{d}{t}'));

  const rowsPlain = buildLivePreviewLabels(
    [{ label: '$x^2 + y^2 = r^2$', role: 'circle' }],
    'plain',
  );
  assert.equal(rowsPlain.length, 1);
  assert.ok(!rowsPlain[0].formatted.includes('$'));
});

test('Rubric package ZIP contains combined PDF, individual PDFs/CSVs, summary CSV, manifest, and README', async () => {
  const sample = RUBRIC_TEMPLATES.slice(0, 2);
  const avatar = defaultTeacherAvatar('Dr. Maya Lin');
  const { zipBytes, filename, fileList } = await buildRubricPackageZip(sample, {
    includeGradingSlip: true,
    teacherAvatar: avatar,
  });

  assert.equal(filename, 'tea-rubric-package-2.zip');
  assert.ok(zipBytes.length > 500);
  assert.ok(fileList.includes('print-all-rubrics-packet.pdf'));
  assert.ok(fileList.includes('all-rubrics-summary.csv'));
  assert.ok(fileList.includes('manifest.json'));
  assert.ok(fileList.includes('README.txt'));

  const loaded = await JSZip.loadAsync(zipBytes);
  const manifestText = await loaded.file('manifest.json')!.async('string');
  const manifest = JSON.parse(manifestText);
  assert.equal(manifest.templateCount, 2);
  assert.equal(manifest.preparedBy.displayName, 'Dr. Maya Lin');
});

test('parseUploadedRubricText imports JSON, CSV, and plain text rubrics and TEA code search matches', () => {
  const csvSample = [
    'Rubric Title,Subject,Standard Code,Trait / Criterion,Score Band,Numeric Points,Performance Level,Official Band Descriptor',
    'Lab Analysis,Sciences,TEKS 8.2E,Data Processing,2,2,Complete,Plots accurate graph with units.',
    'Lab Analysis,Sciences,TEKS 8.2E,Data Processing,0,0,Missing,No graph provided.',
  ].join('\n');

  const parsedCsv = parseUploadedRubricText('lab-analysis.csv', csvSample);
  assert.equal(parsedCsv.title, 'Lab Analysis');
  assert.equal(parsedCsv.totalPoints, 2);
  assert.equal(parsedCsv.traits[0].bands.length, 2);

  const merged = mergeRubricTemplatesWithCustom([], [parsedCsv], {
    [parsedCsv.id]: {
      teaCodes: ['TEKS §112.20(b)(2)(E)'],
      learningObjectives: ['Analyze data to formulate reasonable explanations'],
      tags: ['graphing'],
    },
  });
  const hits = filterRubricTemplates(merged, { query: '112.20' });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, parsedCsv.id);
});

test('Teacher avatar normalization and paper export Word HTML include educator stamp', () => {
  assert.equal(deriveMonogram('Elena Vance'), 'EV');
  const avatar = normalizeTeacherAvatar(
    { displayName: 'Elena Vance', roleTitle: 'Head of Physics', institution: 'Northbridge Academy' },
    'Fallback',
  );
  assert.equal(avatar.displayName, 'Elena Vance');

  const cleaned = cleanPaperExportText('Solve **$x^2 = 9$** carefully.');
  assert.ok(!cleaned.includes('**'));

  const fname = buildPaperExportFilename(
    [{ paper: { title: 'MYP Physics Term 1' }, questions: [], questionCount: 0, totalMarks: 20 }],
    'pdf',
  );
  assert.match(fname, /myp-physics-term-1.*\.pdf$/);

  const html = buildPapersWordHtml(
    [
      {
        paper: { title: 'MYP Physics Term 1', subject_name: 'Physics', duration_minutes: 45 },
        questions: [{ label: '1', prompt: 'Define velocity.', marks: 2, question_type: 'short_answer' }],
        questionCount: 1,
        totalMarks: 2,
      },
    ],
    { teacherAvatar: avatar, studentMode: true, showAnswerLines: true },
  );
  assert.ok(html.includes('Elena Vance'));
  assert.ok(html.includes('MYP Physics Term 1'));
  assert.ok(html.includes('Define velocity.'));
});

import { computeAttemptLifecycleState } from './paperUtils';
import {
  buildAssessmentPlanKey,
  getSavedPlansForAssessment,
  removeSavedStudyPlan,
  saveStudyPlanVersion,
  toggleStudyPlanPin,
  toggleStudyPlanTopicCheck,
} from './studyPlans';
import {
  DEFAULT_EXACT_TEMPLATE_ROWS,
  IB_FAST_PAPER_GLOBAL_CONTEXTS,
  buildNuancedExamDirective,
  computeExactTemplateTotals,
} from './examBlueprint';
import { buildAssessmentOverviewMatrixPdfBytes } from './matrixPdfExport';

test('SEB config XML keeps URLFilterEnable false and enables JS + reload so assessments load cleanly', () => {
  const xml = generateSebConfigXml({
    title: 'Chemistry SL Mock',
    startUrl: 'https://papertrail.example/?code=CHEM22&seb=1',
    quitUrl: 'https://papertrail.example/api/seb/quit',
    quitPasswordHash: hashSebQuitPassword(DEFAULT_SEB_QUIT_PASSWORD),
  });
  assert.match(xml, /<key>URLFilterEnable<\/key>\s*<false\/>/);
  assert.match(xml, /<key>enableJavaScript<\/key>\s*<true\/>/);
  assert.match(xml, /<key>browserWindowAllowReload<\/key>\s*<true\/>/);
});

test('Untimed attempts stay in_progress even when ends_at is in the past', () => {
  const past = new Date(Date.now() - 3600_000).toISOString();
  const stateUntimedFlag = computeAttemptLifecycleState({
    status: 'in_progress',
    ends_at: past,
    is_untimed: true,
    duration_minutes: 60,
  });
  assert.equal(stateUntimedFlag, 'in_progress');

  const stateZeroDuration = computeAttemptLifecycleState({
    status: 'in_progress',
    ends_at: past,
    duration_minutes: 0,
  });
  assert.equal(stateZeroDuration, 'in_progress');
});

test('studyPlans saves incremented versions per test, persists checkboxes & pins, and supports removal', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
  };
  const uid = 'stu-unit-test';
  const key = buildAssessmentPlanKey('assess-42', 'Biology Unit 4');
  const { saved: v1 } = saveStudyPlanVersion(
    uid,
    {
      assessmentKey: key,
      assessmentId: 'assess-42',
      assessmentTitle: 'Biology Unit 4',
      subject: 'Biology',
      plan: {
        summary: 'Review enzyme kinetics',
        focus_areas: [{ topic: 'Enzyme inhibition', why: 'Missed 2 marks', action: 'Practice Lineweaver-Burk' }],
        flashcards: [{ front: 'Competitive inhibitor', back: 'Binds active site' }],
      },
    },
    mockStorage,
  );
  const { saved: v2 } = saveStudyPlanVersion(
    uid,
    {
      assessmentKey: key,
      assessmentId: 'assess-42',
      assessmentTitle: 'Biology Unit 4',
      subject: 'Biology',
      plan: {
        summary: 'Deep dive into cellular respiration',
        focus_areas: [{ topic: 'Oxidative phosphorylation', why: 'Missed ETC', action: 'Sketch ETC' }],
      },
    },
    mockStorage,
  );
  assert.equal(v1.version, 1);
  assert.equal(v2.version, 2);
  assert.equal(getSavedPlansForAssessment(uid, key, mockStorage).length, 2);

  toggleStudyPlanTopicCheck(uid, v2.id, '0:Oxidative phosphorylation', mockStorage);
  toggleStudyPlanPin(uid, v1.id, mockStorage);
  const updated = getSavedPlansForAssessment(uid, key, mockStorage);
  assert.equal(updated.find((p) => p.id === v1.id)?.pinned, true);
  assert.equal(updated.find((p) => p.id === v2.id)?.checkedTopics.includes('0:Oxidative phosphorylation'), true);

  removeSavedStudyPlan(uid, v1.id, mockStorage);
  assert.equal(getSavedPlansForAssessment(uid, key, mockStorage).length, 1);
});

test('examBlueprint computes exact criterion totals and includes Fairness and development directive', () => {
  assert.equal(IB_FAST_PAPER_GLOBAL_CONTEXTS[0], 'Fairness and development');
  const totals = computeExactTemplateTotals(DEFAULT_EXACT_TEMPLATE_ROWS);
  assert.equal(totals.questionCount, 4);
  assert.equal(totals.totalMarks, 25);
  assert.deepEqual(totals.criteria, { A: 7, B: 6, C: 6, D: 6 });

  const directive = buildNuancedExamDirective({
    mode: 'exact_template',
    globalContext: 'Fairness and development',
    syllabusNotes: 'Equitable vaccine distribution models and statistical bias.',
    exactRows: DEFAULT_EXACT_TEMPLATE_ROWS,
  });
  assert.ok(directive.includes('Fairness and development'));
  assert.ok(directive.includes('EXACT CUSTOM TEMPLATE MODE'));
  assert.ok(directive.includes('vaccine distribution'));
});

test('matrixPdfExport generates valid PDF bytes for assessment overview matrix', async () => {
  const { bytes, filename } = await buildAssessmentOverviewMatrixPdfBytes(
    [
      {
        id: 'p-1',
        title: 'MYP Mathematics Criterion A–D',
        code: 'MATH09',
        subject_name: 'Mathematics',
        status: 'open',
        duration_minutes: 60,
        question_count: 8,
        total_marks: 32,
        delivery_mode: 'seb',
      },
    ],
    {
      teacherAvatar: defaultTeacherAvatar('Dr. Maya Lin'),
      heading: 'Northbridge Academy Overview',
    },
  );
  assert.ok(filename.endsWith('.pdf'));
  assert.ok(bytes instanceof Uint8Array);
  assert.ok(bytes.length > 500);
  const header = Buffer.from(bytes.slice(0, 4)).toString('ascii');
  assert.equal(header, '%PDF');
});

import { SAMPLE_TEA_TREND_ATTEMPTS, buildSubjectTrendsModel } from './subjectTrends';

test('SEB detection treats ?seb_ticket= handoff links as locked SEB mode', () => {
  assert.equal(isRunningInSeb({ userAgent: 'Mozilla/5.0 Chrome/120', search: '?seb_ticket=AB12CD34EF56' }), true);
});

test('buildSubjectTrendsModel groups TEA subject marks chronologically and calculates improvement deltas', () => {
  const empty = buildSubjectTrendsModel([]);
  assert.equal(empty.isEmpty, true);
  assert.equal(empty.totalGraded, 0);

  const model = buildSubjectTrendsModel(SAMPLE_TEA_TREND_ATTEMPTS);
  assert.equal(model.isEmpty, false);
  assert.equal(model.totalGraded, SAMPLE_TEA_TREND_ATTEMPTS.length);
  assert.equal(model.subjects.length, 3);
  const math = model.subjects.find((s) => s.subject === 'Mathematics')!;
  assert.equal(math.firstPct, 58);
  assert.equal(math.latestPct, 85);
  assert.equal(math.deltaPct, 27);
  assert.equal(math.direction, 'improving');
  assert.ok(model.overallDeltaPct > 0);
  assert.equal(model.bestSubject?.subject, 'Individuals & Societies');
});

import {
  getDateRangeCutoffMs,
  readSubjectColorMap,
  writeSubjectColorMap,
} from './subjectTrends';

test('buildSubjectTrendsModel filters by date range (30d, 3m, semester, all) and applies custom color mapping', () => {
  const anchor = Date.UTC(2026, 11, 6, 12, 0, 0); // Dec 6, 2026
  const all = buildSubjectTrendsModel(SAMPLE_TEA_TREND_ATTEMPTS, { dateRange: 'all', nowMs: anchor });
  const sem = buildSubjectTrendsModel(SAMPLE_TEA_TREND_ATTEMPTS, { dateRange: 'semester', nowMs: anchor });
  const last30 = buildSubjectTrendsModel(SAMPLE_TEA_TREND_ATTEMPTS, { dateRange: '30d', nowMs: anchor });

  assert.ok(all.totalGraded > sem.totalGraded); // May diagnostic excluded from Fall semester
  assert.ok(sem.totalGraded > last30.totalGraded);
  assert.equal(getDateRangeCutoffMs('all', anchor), null);

  const custom = buildSubjectTrendsModel(SAMPLE_TEA_TREND_ATTEMPTS, {
    dateRange: 'all',
    nowMs: anchor,
    colorMap: { Mathematics: '#4338CA', Sciences: '#BE185D' },
  });
  assert.equal(custom.subjects.find((s) => s.subject === 'Mathematics')?.color, '#4338CA');
  assert.equal(custom.subjects.find((s) => s.subject === 'Sciences')?.color, '#BE185D');

  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
  };
  writeSubjectColorMap('stu-color-1', { Mathematics: '#4338ca', Bad: 'not-a-hex' }, mockStorage);
  const loaded = readSubjectColorMap('stu-color-1', mockStorage);
  assert.deepEqual(loaded, { Mathematics: '#4338CA' });
});

import { isSebHandshakeValid, reconstructCloudRunHttpsUrl } from '../middleware/seb';
import { computeSebRequestHash } from './sebHash';
import { normalizePalette } from './storageUtils';
import { USER_PALETTES } from './paperUtils';

test('buildSubjectTrendsModel supports Custom Range inclusive filtering and inverted date swap', () => {
  const oct = buildSubjectTrendsModel(SAMPLE_TEA_TREND_ATTEMPTS, {
    dateRange: 'custom',
    customStart: '2026-10-01',
    customEnd: '2026-10-31',
  });
  assert.equal(oct.totalGraded, 2);

  const swapped = buildSubjectTrendsModel(SAMPLE_TEA_TREND_ATTEMPTS, {
    dateRange: 'custom',
    customStart: '2026-10-31',
    customEnd: '2026-10-01',
  });
  assert.equal(swapped.totalGraded, 2);

  const emptyRange = buildSubjectTrendsModel(SAMPLE_TEA_TREND_ATTEMPTS, {
    dateRange: 'custom',
    customStart: '2025-01-01',
    customEnd: '2025-02-01',
  });
  assert.equal(emptyRange.isEmptyAfterFilter, true);
  assert.equal(emptyRange.totalGraded, 0);
});

test('isSebHandshakeValid reconstructs Cloud Run HTTPS URL, supports teacher bypass, UA fallback, and clear debug reasons', () => {
  const makeReq = (headers: Record<string, string>, host = 'papertrail.run.app', originalUrl = '/api/cloud/attempts/start') =>
    ({
      protocol: 'http', // Simulate Cloud Run proxy stripping TLS internally
      originalUrl,
      url: originalUrl,
      headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
      get: (name: string) => (name.toLowerCase() === 'host' ? host : headers[name] || ''),
      header: (name: string) => {
        const hit = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
        return hit ? headers[hit] : '';
      },
    }) as any;

  const bek = 'a'.repeat(64);
  const httpsUrl = 'https://papertrail.run.app/api/cloud/attempts/start';
  assert.equal(reconstructCloudRunHttpsUrl(makeReq({})), httpsUrl);

  // 1. Valid SHA-256 hash matches Cloud Run HTTPS URL even when req.protocol is http
  const validHash = computeSebRequestHash(httpsUrl, bek);
  const okRes = isSebHandshakeValid(
    makeReq({ 'X-SafeExamBrowser-RequestHash': validHash }),
    { browserExamKey: bek, requireHash: true },
  );
  assert.equal(okRes.valid, true);

  // 2. Teacher bypass toggle ("Allow Standard Browser (Testing Mode)") allows standard Chrome
  const bypassRes = isSebHandshakeValid(
    makeReq({ 'User-Agent': 'Mozilla/5.0 Chrome/120' }),
    { browserExamKey: bek, requireHash: true, allowStandardBrowser: true },
  );
  assert.equal(bypassRes.valid, true);
  assert.equal(bypassRes.mode, 'testing_bypass');

  // 3. When requireHash is false, SEB User-Agent / X-SEB-Client fallback works even if a key is saved
  const fallbackRes = isSebHandshakeValid(
    makeReq({ 'X-SEB-Client': '1' }),
    { browserExamKey: bek, requireHash: false },
  );
  assert.equal(fallbackRes.valid, true);

  // 4. Mismatch returns exact structured URL_HASH_MISMATCH debug reason
  const badRes = isSebHandshakeValid(
    makeReq({ 'X-SafeExamBrowser-RequestHash': 'f'.repeat(64) }),
    { browserExamKey: bek, requireHash: true },
  );
  assert.equal(badRes.valid, false);
  assert.equal(badRes.debug?.code, 'URL_HASH_MISMATCH');
  assert.ok(badRes.reason?.includes('URL Hash Mismatch'));
  assert.equal(badRes.debug?.reconstructedUrl, httpsUrl);

  // 5. Missing header returns MISSING_REQUEST_HASH debug reason
  const missingRes = isSebHandshakeValid(
    makeReq({ 'User-Agent': 'Mozilla/5.0 Chrome/120' }),
    { browserExamKey: bek, requireHash: true },
  );
  assert.equal(missingRes.valid, false);
  assert.equal(missingRes.debug?.code, 'MISSING_REQUEST_HASH');
  assert.ok(missingRes.reason?.includes('Missing RequestHash'));
});

test('normalizePalette defaults to espresso-gold and maps legacy light/obsidian themes to curated luxury palettes', () => {
  assert.equal(normalizePalette(undefined), 'espresso-gold');
  assert.equal(normalizePalette('roseberry-mint'), 'espresso-gold');
  assert.equal(normalizePalette('iris-obsidian'), 'prussian-jade-dark');
  assert.equal(normalizePalette('velvet-moss-dark'), 'velvet-moss-dark');
  assert.equal(normalizePalette('coastal-copper-mix'), 'coastal-copper-mix');
  assert.equal(USER_PALETTES[0].id, 'espresso-gold');
});

import { computeSebViewportState } from '../hooks/useSebViewport';

test('computeSebViewportState maps compact, medium, and wide SEB viewports with responsive bounds', () => {
  const compact = computeSebViewportState(640, 600);
  assert.equal(compact.tier, 'compact');
  assert.equal(compact.isShortHeight, true);
  assert.equal(compact.paddingX, 12);
  assert.ok(compact.containerMinWidth <= 320);

  const medium = computeSebViewportState(900, 640);
  assert.equal(medium.tier, 'medium');
  assert.equal(medium.isShortHeight, true);
  assert.equal(medium.paddingX, 20);
  assert.equal(medium.containerMaxWidth, 880);

  const wide = computeSebViewportState(1440, 900);
  assert.equal(wide.tier, 'wide');
  assert.equal(wide.isShortHeight, false);
  assert.equal(wide.paddingX, 28);
  assert.equal(wide.containerMaxWidth, 980);
});

test('isSebHandshakeValid accepts verified dynamic SEB launch tickets and populates full diagnostic fields on mismatch', () => {
  const makeReq = (headers: Record<string, string>) =>
    ({
      protocol: 'http',
      originalUrl: '/api/cloud/attempts/start',
      url: '/api/cloud/attempts/start',
      headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
      get: (name: string) =>
        name.toLowerCase() === 'host'
          ? 'papertrail-tea-practice-811449942796.asia-southeast1.run.app'
          : headers[name] || '',
      header: (name: string) => {
        const hit = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
        return hit ? headers[hit] : '';
      },
    }) as any;

  const staticBek = 'a'.repeat(64);
  const dynamicClientHash = '98cbe3929e2ce2'.padEnd(64, '0');

  // Dynamic per-student launch ticket inside real SEB should be accepted even with StrictHash on
  const dynRes = isSebHandshakeValid(
    makeReq({
      'User-Agent': 'Mozilla/5.0 SEB/3.7',
      'X-SafeExamBrowser-ConfigKeyHash': dynamicClientHash,
    }),
    {
      code: 'F822AFVJ',
      browserExamKey: staticBek,
      requireHash: true,
      isDynamicSebTicket: true,
    },
  );
  assert.equal(dynRes.valid, true);
  assert.equal(dynRes.mode, 'seb_dynamic_ticket');

  // Non-strict mode in real SEB with stale hash must never reject
  const nonStrictRes = isSebHandshakeValid(
    makeReq({
      'User-Agent': 'Mozilla/5.0 SEB/3.7',
      'X-SafeExamBrowser-RequestHash': dynamicClientHash,
    }),
    {
      code: 'F822AFVJ',
      browserExamKey: staticBek,
      requireHash: false,
    },
  );
  assert.equal(nonStrictRes.valid, true);

  // Strict non-ticket mismatch exposes full clientHash, expectedHash, and configUrl
  const mismatchRes = isSebHandshakeValid(
    makeReq({
      'User-Agent': 'Mozilla/5.0 SEB/3.7',
      'X-SafeExamBrowser-RequestHash': dynamicClientHash,
    }),
    {
      code: 'F822AFVJ',
      browserExamKey: staticBek,
      requireHash: true,
      isDynamicSebTicket: false,
    },
  );
  assert.equal(mismatchRes.valid, false);
  assert.equal(mismatchRes.debug?.clientHash, dynamicClientHash);
  assert.ok((mismatchRes.debug?.expectedHash || '').length === 64);
  assert.equal(
    mismatchRes.debug?.configUrl,
    'https://papertrail-tea-practice-811449942796.asia-southeast1.run.app/api/seb/config/F822AFVJ',
  );

  // Localhost requests keep http:// instead of forcing https:// on local SEB previews
  const localReq = {
    protocol: 'http',
    originalUrl: '/api/cloud/attempts/start',
    url: '/api/cloud/attempts/start',
    headers: {},
    get: (name: string) => (name.toLowerCase() === 'host' ? 'localhost:3000' : ''),
    header: () => '',
  } as any;
  assert.equal(reconstructCloudRunHttpsUrl(localReq), 'http://localhost:3000/api/cloud/attempts/start');

  // Unverified spoofed Referer query params must NEVER grant isDynamicSebTicket bypass or standard-browser bypass
  const spoofedRes = isSebHandshakeValid(
    makeReq({
      'User-Agent': 'Mozilla/5.0 SEB/3.7',
      Referer: 'https://papertrail-tea-practice-811449942796.asia-southeast1.run.app/?seb_ticket=FORGED123',
      'X-SafeExamBrowser-RequestHash': dynamicClientHash,
    }),
    {
      code: 'F822AFVJ',
      browserExamKey: staticBek,
      requireHash: true,
    },
  );
  assert.equal(spoofedRes.valid, false);
  assert.equal(spoofedRes.debug?.isDynamicSebTicket, false);

  const nonStrictSpoofedChrome = isSebHandshakeValid(
    makeReq({
      'User-Agent': 'Mozilla/5.0 Chrome/130.0',
      Referer: 'http://localhost:3000/?seb=1&seb_ticket=FORGED999',
    }),
    {
      code: 'F822AFVJ',
      requireHash: false,
    },
  );
  assert.equal(nonStrictSpoofedChrome.valid, false);
  assert.equal(nonStrictSpoofedChrome.debug?.code, 'NOT_SEB_BROWSER');
});


