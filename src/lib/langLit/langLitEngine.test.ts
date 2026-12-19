import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLangLitGradingPrompt,
  buildLangLitPaper,
  buildLangLitPaperPrompt,
  buildLangLitStimulusPrompt,
  citeLines,
  detectBannedTropes,
  evaluateLangLitResponse,
  extractLineRange,
  lineNumberPassage,
  normalizeLangLitPaper,
  renderVisualCampaignSvg,
  validateLangLitPaper,
} from './langLitEngine.ts';
import type { LangLitPaper, LangLitTextType } from './types.ts';

const TEXT_TYPES: LangLitTextType[] = [
  'prose_fiction',
  'poetry',
  'op_ed_speech',
  'satire',
  'visual_campaign',
  'paired_texts',
];

function paperFor(textType: LangLitTextType): LangLitPaper {
  return buildLangLitPaper(
    {
      textType,
      focus: textType === 'paired_texts' ? 'comparative' : 'close_reading',
      difficulty: 'challenging',
      questionCount: 5,
    },
    { nowMs: 1_700_000_000_000 },
  );
}

test('every text type generates a valid line-numbered paper with a full marking guide', () => {
  for (const textType of TEXT_TYPES) {
    const paper = paperFor(textType);
    assert.deepEqual(validateLangLitPaper(paper), [], textType);
    assert.ok(paper.stimulus.title && paper.stimulus.author && paper.stimulus.context, textType);
    assert.ok(paper.stimulus.lines.length >= 6, textType);
    assert.equal(paper.stimulus.numberedLines.length, paper.stimulus.lines.length);
    assert.equal(paper.stimulus.numberedLines[0].showNumber, true);
    assert.equal(paper.stimulus.numberedLines[4].showNumber, true);
    assert.equal(paper.stimulus.numberedLines[1].showNumber, false);
    assert.equal(paper.markingGuide.strands.length, 4);
    assert.ok(paper.markingGuide.strands.every((strand) => strand.levels.length === 4));
    assert.ok(paper.markingGuide.exemplarThesis.length > 40);
    assert.ok(paper.markingGuide.exemplarEvidence.length >= 3);
    assert.equal(paper.markingGuide.questionSchemes.length, paper.questions.length);
    for (const scheme of paper.markingGuide.questionSchemes) {
      assert.ok(scheme.bands.length >= 3);
      assert.ok(scheme.bands.every((band) => band.descriptor.length > 40));
      assert.ok(scheme.indicativeContent.length >= 3);
      assert.ok(scheme.commonErrors.length >= 3);
    }
    assert.equal(
      paper.markingGuide.totalMarks,
      paper.questions.reduce((sum, question) => sum + question.marks, 0),
    );
    for (const question of paper.questions) {
      assert.ok(question.prompt.length >= 40, question.prompt);
      assert.ok(question.lineRange, question.id);
      assert.ok(question.lineRange!.start >= 1);
      assert.ok(question.lineRange!.end <= paper.stimulus.lines.length);
      assert.equal(detectBannedTropes(question.prompt).length, 0, question.prompt);
    }
  }
});

test('paired texts include a second numbered text and comparative questions', () => {
  const paper = paperFor('paired_texts');
  assert.equal(paper.focus, 'comparative');
  assert.ok(paper.stimulus.pairedWith);
  assert.equal(paper.stimulus.pairedWith!.numberedLines.length, paper.stimulus.pairedWith!.lines.length);
  assert.ok(paper.questions.some((question) => question.kind === 'comparative'));
  assert.ok(paper.questions.some((question) => /Text A/.test(question.prompt) && /Text B/.test(question.prompt)));
});

test('the visual campaign renders a crisp, balanced SVG', () => {
  const paper = paperFor('visual_campaign');
  const svg = paper.stimulus.visualSvg || '';
  assert.ok(svg.startsWith('<svg'));
  assert.ok(svg.endsWith('</svg>'));
  assert.equal((svg.match(/<svg/g) || []).length, 1);
  assert.equal((svg.match(/<\/svg>/g) || []).length, 1);
  assert.equal(svg.includes('undefined'), false);

  const hostile = renderVisualCampaignSvg({
    headline: '<script>alert("x")</script>',
    subhead: 'A & B',
    statistic: '<b>1 in 3</b>',
    callToAction: 'Sign <now>',
    width: 9999,
    height: 10,
  });
  assert.equal(hostile.includes('<script>'), false);
  assert.equal(hostile.includes('<b>'), false);
  assert.match(hostile, /width="900"/);
  assert.match(hostile, /height="320"/);
  assert.match(hostile, /&lt;script&gt;/);
});

test('banned generic tropes are detected and rejected by validation', () => {
  const cliche =
    "In a bustling city where technology ruled, a young woman would delve into a tapestry of memories in today's fast-paced world.";
  const found = detectBannedTropes(cliche);
  assert.ok(found.includes('bustling city'));
  assert.ok(found.includes('delve'));
  assert.ok(found.includes('tapestry'));

  const paper = paperFor('prose_fiction');
  paper.stimulus.lines[0] = 'In a bustling city where technology ruled, nothing was ever the same.';
  paper.stimulus.numberedLines = lineNumberPassage(paper.stimulus.lines);
  assert.ok(validateLangLitPaper(paper).some((issue) => issue.includes('banned generic tropes')));
});

test('line helpers number, cite and extract ranges', () => {
  const numbered = lineNumberPassage(['a', 'b', 'c', 'd', 'e', 'f'], 5);
  assert.deepEqual(
    numbered.map((line) => line.showNumber),
    [true, false, false, false, true, false],
  );
  assert.equal(citeLines({ start: 12, end: 19 }), 'Lines 12–19');
  assert.equal(citeLines({ start: 4, end: 4 }), 'Line 4');
  assert.equal(citeLines(null), 'the whole text');
  assert.equal(extractLineRange(['a', 'b', 'c', 'd'], { start: 2, end: 3 }), 'b\nc');
  assert.equal(extractLineRange(['a', 'b'], { start: 1, end: 99 }), 'a\nb');
});

test('normalization repairs numbering and rejects missing stimuli', () => {
  const original = paperFor('poetry');
  const raw = {
    ...original,
    stimulus: { ...original.stimulus, numberedLines: [] },
  };
  const normalized = normalizeLangLitPaper(raw);
  assert.ok(normalized.paper);
  assert.equal(normalized.paper!.stimulus.numberedLines.length, original.stimulus.lines.length);

  assert.equal(normalizeLangLitPaper(null).paper, null);
  assert.equal(normalizeLangLitPaper({ title: 'no stimulus' }).paper, null);
});

test('normalization flags shallow or unanchored AI output', () => {
  const original = paperFor('prose_fiction');
  const result = normalizeLangLitPaper({
    ...original,
    questions: [{ id: 'bad', prompt: 'What is the theme?', lineRange: null, marks: 1 }],
  });
  assert.ok(result.issues.some((issue) => issue.includes('too shallow')));
  assert.ok(result.issues.some((issue) => issue.includes('not anchored')));
});

test('deterministic evaluation separates evidence-based analysis from vague summary', () => {
  const paper = paperFor('poetry');
  const strong = [
    'The speaker’s syntax in Lines 1–4 tightens around the possessive "ours", which suggests that ownership is being tested rather than asserted. The enjambment across Lines 6–8 creates a pause that reveals the father’s silence as a kind of inheritance. The volta at Line 9 complicates the poem’s earlier confidence: the lamplight "leans" and the river is released, implying that letting go is not the same as losing. This ambiguity positions the reader between grief and relief.',
  ].join(' ');
  const weak = 'The author uses many techniques to show the theme. This shows that the poem is very good and relates to the theme. In conclusion it is effective.';

  const strongResult = evaluateLangLitResponse(strong, paper);
  const weakResult = evaluateLangLitResponse(weak, paper);
  assert.ok(strongResult.overall > weakResult.overall, `${strongResult.overall} vs ${weakResult.overall}`);
  assert.ok(strongResult.techniqueEffectPairs > weakResult.techniqueEffectPairs);
  assert.ok(strongResult.depthSentences > weakResult.depthSentences);
  assert.ok(weakResult.vaguePhrases >= 3);
  assert.ok(weakResult.feedback.some((item) => item.includes('line ranges')));
  assert.equal(evaluateLangLitResponse('', paper).overall < 60, true);
});

test('prompt builders carry craft rules, bans and line anchoring', () => {
  const request = { textType: 'poetry' as const, focus: 'close_reading' as const };
  const stimulusPrompt = buildLangLitStimulusPrompt(request);
  assert.match(stimulusPrompt, /unseen text/);
  assert.match(stimulusPrompt, /STRICTLY BANNED/);
  assert.match(stimulusPrompt, /bustling city/);
  assert.match(stimulusPrompt, /Return STRICT JSON/);

  const paperPrompt = buildLangLitPaperPrompt(request);
  assert.match(paperPrompt, /Lines 14–28/);
  assert.match(paperPrompt, /four strands/);
  assert.match(paperPrompt, /exemplar high-band thesis/);

  const paper = paperFor('prose_fiction');
  const gradingPrompt = buildLangLitGradingPrompt(paper, 'My response');
  assert.match(gradingPrompt, /STUDENT RESPONSE/);
  assert.match(gradingPrompt, /BEGIN RESPONSE/);
  assert.match(gradingPrompt, /strandScores/);
});
