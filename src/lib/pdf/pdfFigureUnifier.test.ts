import test from 'node:test';
import assert from 'node:assert/strict';
import { PDF_CONTENT_POLICIES } from './pdfThemeTokens.ts';
import {
  figureVisibleForPolicy,
  fitFigureBox,
  normalizeFigureAsset,
  normalizeFigureAssets,
  planKeepTogetherBlocks,
  prepareFigureForPdf,
  rasterizeSvgDataUrl,
  sanitizeSvgForPrint,
} from './pdfFigureUnifier.ts';
import { generateFormattedAssessmentPdf } from '../assessmentPdfExport.ts';

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('inline SVG is sanitized and normalised into one canonical asset', () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 160">
    <script>alert(1)</script>
    <foreignObject><div>html</div></foreignObject>
    <rect width="10" height="10" onload="evil()" />
    <a href="javascript:evil()">x</a>
    <circle cx="5" cy="5" r="4" />
  </svg>`;
  const asset = normalizeFigureAsset({ id: 'fig-1', source: svg, caption: 'A labelled plot', role: 'chart' });
  assert.equal(asset.kind, 'inline_svg');
  assert.equal(asset.mime, 'image/svg+xml');
  assert.equal(asset.width, 320);
  assert.equal(asset.height, 160);
  assert.equal(asset.aspectRatio, 2);
  assert.equal(asset.printable, true);
  assert.equal(asset.caption, 'A labelled plot');
  assert.equal(asset.role, 'chart');
  assert.ok(asset.issues.some((issue) => /script/.test(issue)));

  const decoded = decodeURIComponent(asset.dataUrl.replace('data:image/svg+xml;charset=utf-8,', ''));
  assert.equal(decoded.includes('<script'), false);
  assert.equal(decoded.includes('foreignObject'), false);
  assert.equal(decoded.includes('onload'), false);
  assert.equal(decoded.includes('javascript:'), false);
  assert.match(decoded, /<circle/);

  const sanitized = sanitizeSvgForPrint(svg, { stripTeacherOnly: true });
  assert.ok(sanitized.removed.length >= 3);
});

test('teacher-only SVG layers are stripped for student copies', () => {
  const svg =
    '<svg viewBox="0 0 100 50"><g data-teacher-only="true"><text>SECRET MODEL ANSWER</text></g><text>Prompt</text></svg>';
  const asset = normalizeFigureAsset({ source: svg });
  assert.equal(decodeURIComponent(asset.dataUrl).includes('SECRET MODEL ANSWER'), true);
  const student = sanitizeSvgForPrint(svg, { stripTeacherOnly: true });
  assert.equal(student.svg.includes('SECRET MODEL ANSWER'), false);
  assert.match(student.svg, /Prompt/);
  assert.ok(student.removed.includes('teacher-only group'));
});

test('raster data URLs are accepted, remote URLs are not printable', () => {
  const raster = normalizeFigureAsset({ source: PNG, width: 800, height: 400 });
  assert.equal(raster.kind, 'raster_data_url');
  assert.equal(raster.mime, 'image/png');
  assert.equal(raster.printable, true);

  const jpeg = normalizeFigureAsset({
    source: 'data:image/jpg;base64,AAAA',
    width: 10,
    height: 10,
  });
  assert.equal(jpeg.mime, 'image/jpeg');

  const remote = normalizeFigureAsset({ source: 'https://example.com/figure.png' });
  assert.equal(remote.kind, 'remote_url');
  assert.equal(remote.printable, false);
  assert.ok(remote.issues.some((issue) => /inlined/.test(issue)));

  const empty = normalizeFigureAsset({ source: '' });
  assert.equal(empty.kind, 'unsupported');
  assert.equal(empty.printable, false);

  const batch = normalizeFigureAssets([{ source: PNG }, { source: 'https://x.test/a.png' }]);
  assert.equal(batch.assets.length, 2);
  assert.ok(batch.issues.length >= 1);
});

test('student policy hides teacher-only and markscheme figures', () => {
  const teacherOnly = normalizeFigureAsset({ source: PNG, teacherOnly: true });
  const markscheme = normalizeFigureAsset({ source: PNG, role: 'markscheme' });
  const stimulus = normalizeFigureAsset({ source: PNG, role: 'stimulus' });
  const student = PDF_CONTENT_POLICIES.student_copy;
  const teacher = PDF_CONTENT_POLICIES.teacher_copy;
  assert.equal(figureVisibleForPolicy(teacherOnly, student), false);
  assert.equal(figureVisibleForPolicy(teacherOnly, teacher), true);
  assert.equal(figureVisibleForPolicy(markscheme, student), false);
  assert.equal(figureVisibleForPolicy(markscheme, teacher), true);
  assert.equal(figureVisibleForPolicy(stimulus, student), true);
});

test('figure boxes preserve aspect ratio and stay inside the container', () => {
  const wide = fitFigureBox({ aspectRatio: 2 }, { x: 10, y: 20, width: 400, height: 200 });
  assert.equal(wide.scaledWidth, 400);
  assert.equal(wide.scaledHeight, 200);
  assert.equal(wide.x, 10);
  assert.equal(wide.y, 20);

  const square = fitFigureBox({ aspectRatio: 1 }, { width: 400, height: 200 });
  assert.equal(square.scaledWidth, 200);
  assert.equal(square.scaledHeight, 200);
  assert.equal(square.x, 100);
  assert.equal(square.y, 0);

  const padded = fitFigureBox({ aspectRatio: 1 }, { width: 400, height: 200 }, 10);
  assert.equal(padded.scaledWidth, 180);
  assert.ok(padded.x >= 10 && padded.x + padded.scaledWidth <= 390);
  assert.ok(padded.y >= 0 && padded.y + padded.scaledHeight <= 200);
});

test('keep-together planning never splits a figure from its stem', () => {
  const result = planKeepTogetherBlocks({
    pageContentHeight: 400,
    questions: [
      { questionId: 'q1', stemHeight: 100, captionHeight: 10, figureHeights: [150] },
      { questionId: 'q2', stemHeight: 100, captionHeight: 10, figureHeights: [150] },
      { questionId: 'q3', stemHeight: 300, captionHeight: 20, figureHeights: [200] },
    ],
  });
  assert.equal(result.blocks[0].pageBreakBefore, false);
  assert.equal(result.blocks[1].pageBreakBefore, true);
  assert.equal(result.blocks[1].yStart, 0);
  assert.deepEqual(result.blocks[2].figureHeights, [200]);
  assert.equal(result.blocks[2].overflow, true);
  assert.ok(result.pages >= 2);
  assert.ok(result.issues.some((issue) => /taller than/.test(issue)));
});

test('preparing a figure respects policy, DPI and format', async () => {
  const raster = normalizeFigureAsset({ source: PNG, width: 800, height: 400 });
  const prepared = await prepareFigureForPdf(raster, {
    targetWidthPt: 320,
    policy: PDF_CONTENT_POLICIES.student_copy,
  });
  assert.equal(prepared.ok, true);
  assert.equal(prepared.format, 'PNG');
  assert.equal(prepared.widthPt, 320);
  assert.equal(prepared.heightPt, 160);

  const svg = normalizeFigureAsset({ source: '<svg viewBox="0 0 200 100"><rect/></svg>' });
  const withoutRasterizer = await prepareFigureForPdf(svg, {
    targetWidthPt: 300,
    policy: PDF_CONTENT_POLICIES.student_copy,
  });
  assert.equal(withoutRasterizer.ok, false);
  assert.ok(withoutRasterizer.issues.some((issue) => /rasterizer/.test(issue)));

  const calls: number[] = [];
  const withRasterizer = await prepareFigureForPdf(svg, {
    targetWidthPt: 300,
    policy: PDF_CONTENT_POLICIES.student_copy,
    rasterizer: async (_url, width) => {
      calls.push(width);
      return 'data:image/png;base64,AAAA';
    },
  });
  assert.equal(withRasterizer.ok, true);
  assert.equal(withRasterizer.format, 'PNG');
  assert.equal(calls[0], 600, 'rasterizes at 2x DPI');

  const hidden = await prepareFigureForPdf(
    normalizeFigureAsset({ source: PNG, teacherOnly: true }),
    { targetWidthPt: 100, policy: PDF_CONTENT_POLICIES.student_copy },
  );
  assert.equal(hidden.ok, false);
});

test('the browser rasterizer degrades to null outside a DOM', async () => {
  assert.equal(await rasterizeSvgDataUrl('data:image/svg+xml;charset=utf-8,<svg/>', 400), null);
});

test('a paper with a raster figure still exports a valid student and teacher PDF', async () => {
  const assessment = { title: 'Figure Paper', subject_name: 'Science', grade: '10', duration_minutes: 30, code: 'FIG1' };
  const questions = [
    { label: '1', prompt: 'Study the figure and describe the trend.', marks: 4, image_data_url: PNG, media_caption: 'A calibrated plot.' },
  ];
  const student = await generateFormattedAssessmentPdf(assessment, questions, { preset: 'student_copy' });
  const teacher = await generateFormattedAssessmentPdf(assessment, questions, { preset: 'teacher_copy' });
  for (const output of [student, teacher]) {
    assert.ok(output.bytes.length > 500);
    assert.match(Buffer.from(output.bytes).toString('latin1'), /^%PDF-/);
  }
  assert.match(student.filename, /student-copy\.pdf$/);
  assert.match(teacher.filename, /teacher-copy\.pdf$/);
});

test('teacher PDFs carry override notes while student PDFs strip them', async () => {
  const assessment = { title: 'Override Paper', subject_name: 'Science', grade: '10', duration_minutes: 30, code: 'OVR1' };
  const questions = [
    { label: '1', prompt: 'Explain the trend in the data.', marks: 4, answer_key: 'SECRET-ANSWER-KEY' },
  ];
  const overrides = { '1': { M1: { awarded: 1.5, justification: 'Accepted a valid unit.' } } };
  const teacher = await generateFormattedAssessmentPdf(assessment, questions, {
    preset: 'teacher_copy',
    auditOverridesByQuestion: overrides,
  });
  const student = await generateFormattedAssessmentPdf(assessment, questions, {
    preset: 'student_copy',
    auditOverridesByQuestion: overrides,
  });
  const teacherText = Buffer.from(teacher.bytes).toString('latin1');
  const studentText = Buffer.from(student.bytes).toString('latin1');
  assert.ok(teacherText.includes('Adjusted by teacher'));
  assert.ok(teacherText.includes('Accepted a valid unit.'));
  assert.ok(teacherText.includes('SECRET-ANSWER-KEY'));
  assert.equal(studentText.includes('Adjusted by teacher'), false);
  assert.equal(studentText.includes('Accepted a valid unit.'), false);
  assert.equal(studentText.includes('SECRET-ANSWER-KEY'), false);
  assert.match(studentText, /^%PDF-/);
});
