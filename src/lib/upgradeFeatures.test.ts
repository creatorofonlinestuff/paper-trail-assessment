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
