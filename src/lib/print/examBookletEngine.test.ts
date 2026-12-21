import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OMR_HEIGHT,
  OMR_WIDTH,
  buildExamBooklet,
  renderBookletHtml,
  renderOmrSheetSvg,
  type BookletInput,
} from './examBookletEngine';

const INPUT: BookletInput = {
  assessmentId: 'paper-1',
  title: 'Biology Paper 2',
  subject: 'Biology',
  code: 'BIO-P2',
  durationMinutes: 90,
  seed: 'class-2026',
  sections: [
    {
      id: 's1',
      title: 'Section A',
      instructions: 'Answer all questions.',
      questions: [
        {
          id: 'q1',
          prompt: 'Explain osmosis.',
          marks: 4,
          options: ['Water moves', 'Cells divide', 'Light is absorbed', 'Proteins fold'],
          correctOptionIndex: 0,
          stimulus: 'A potato in sucrose.',
        },
        { id: 'q2', prompt: 'Calculate the rate.', marks: 2, type: 'numeric' },
      ],
    },
    {
      id: 's2',
      title: 'Section B',
      questions: [
        {
          id: 'q3',
          prompt: '<script>alert(1)</script> Evaluate the method.',
          marks: 6,
          type: 'extended',
          diagram: { kind: 'free_body', forces: [{ label: 'N', angleDeg: 90, magnitude: 2 }] },
        },
      ],
    },
  ],
};

test('the same seed builds an identical model and HTML', () => {
  const first = buildExamBooklet({ ...INPUT, nowMs: 100 });
  const second = buildExamBooklet({ ...INPUT, nowMs: 100 });
  assert.deepEqual(first, second);
  assert.equal(renderBookletHtml(first), renderBookletHtml(second));
  assert.equal(first.seed.length, 32);
  assert.equal(first.versionLabel, `V-${first.seed.slice(0, 4).toUpperCase()}`);
  assert.equal(first.generatedAtMs, 100);
});

test('questions are numbered in print order and marks are totalled', () => {
  const model = buildExamBooklet(INPUT);
  assert.equal(model.questionCount, 3);
  assert.equal(model.totalMarks, 12);
  assert.deepEqual(model.sections.flatMap((section) => section.questions.map((question) => question.number)), [1, 2, 3]);
  assert.deepEqual(model.sections.map((section) => section.marks), [6, 6]);
  assert.deepEqual(model.pages.map((page) => page.kind), ['cover', 'section', 'section', 'omr']);
});

test('option shuffling preserves the correct answer text', () => {
  const model = buildExamBooklet(INPUT);
  const q1 = model.sections[0].questions.find((question) => question.id === 'q1')!;
  assert.ok(q1.correctOptionIndex != null);
  assert.equal(q1.options[q1.correctOptionIndex!], 'Water moves');
  assert.equal(model.answerKey.q1.correctOption, 'Water moves');
  assert.equal(Object.keys(model.answerKey).length, 1);
});

test('question shuffling is seeded and renumbered', () => {
  const shuffled = buildExamBooklet({ ...INPUT, shuffleQuestions: true });
  const plain = buildExamBooklet(INPUT);
  assert.deepEqual(
    shuffled.sections.flatMap((section) => section.questions.map((question) => question.number)),
    [1, 2, 3],
  );
  assert.notEqual(shuffled.seed, buildExamBooklet({ ...INPUT, seed: 'other' }).seed);
  assert.equal(shuffled.seed, plain.seed);
});

test('the OMR sheet has four fiducials, unique bubbles and the expected grid', () => {
  const model = buildExamBooklet(INPUT);
  assert.equal(model.omr.width, OMR_WIDTH);
  assert.equal(model.omr.height, OMR_HEIGHT);
  assert.deepEqual(model.omr.fiducials.map((fiducial) => fiducial.id), ['tl', 'tr', 'bl', 'br']);
  assert.deepEqual(model.omr.questionIds, ['q1', 'q2', 'q3']);
  assert.deepEqual(model.omr.choiceLabels, ['A', 'B', 'C', 'D']);
  assert.equal(model.omr.studentIdDigits, 7);
  const ids = model.omr.bubbles.map((bubble) => bubble.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(model.omr.bubbles.filter((bubble) => bubble.kind === 'answer').length, 3 * 4);
  assert.equal(model.omr.bubbles.filter((bubble) => bubble.kind === 'student_id').length, 7 * 10);
});

test('the OMR question count is capped with a warning', () => {
  const model = buildExamBooklet({ ...INPUT, omr: { questionCount: 2 } });
  assert.deepEqual(model.omr.questionIds, ['q1', 'q2']);
  assert.match(model.warnings[0], /OMR sheet covers the first 2 of 3/);
});

test('the HTML escapes hostile text, embeds the diagram and stays printable', () => {
  const html = renderBookletHtml(buildExamBooklet(INPUT));
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /@page \{ size: A4/);
  assert.match(html, /<svg/);
  assert.match(html, /class="line"/);
  assert.match(html, /Water moves/);
  assert.doesNotMatch(html, /correctOptionIndex/);
});

test('the OMR SVG renders fiducials, bubbles and question labels', () => {
  const model = buildExamBooklet(INPUT);
  const svg = renderOmrSheetSvg(model.omr, { title: 'Answer sheet' });
  assert.match(svg, /^<svg xmlns=/);
  assert.match(svg, /<rect x="30" y="30" width="30" height="30" fill="#111" \/>/);
  assert.match(svg, /Answer sheet/);
  assert.equal((svg.match(/<circle/g) || []).length, model.omr.bubbles.length);
  assert.match(svg, />STUDENT ID</);
});

test('empty sections and missing assessment ids are handled', () => {
  assert.throws(() => buildExamBooklet({ ...INPUT, assessmentId: '  ' }), /assessment id/);
  const empty = buildExamBooklet({ ...INPUT, sections: [] });
  assert.equal(empty.questionCount, 0);
  assert.equal(empty.totalMarks, 0);
  assert.equal(empty.omr.bubbles.every((bubble) => bubble.kind === 'student_id'), true);
});
