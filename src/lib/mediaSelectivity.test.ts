import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decideMediaSelectivity,
  normalizeSelectivityMode,
  toSelectivityQuestion,
  validateMediaSelectivityResult,
  type MediaSelectivityInput,
} from './mediaSelectivity';

function question(index: number, overrides: Record<string, any> = {}) {
  return toSelectivityQuestion(
    {
      prompt: `Question ${index}`,
      question_type: 'structured',
      marks: 4,
      ...overrides,
    },
    index,
  );
}

function input(overrides: Partial<MediaSelectivityInput> = {}): MediaSelectivityInput {
  return {
    mode: 'mock_exam',
    includeDiagrams: true,
    includeYouTube: true,
    maxDiagrams: 6,
    maxVideos: 3,
    questions: [],
    ...overrides,
  };
}

test('normalizeSelectivityMode maps product language to a policy mode', () => {
  assert.equal(normalizeSelectivityMode('Full Mock Exam'), 'mock_exam');
  assert.equal(normalizeSelectivityMode('high-stakes mock exam'), 'mock_exam');
  assert.equal(normalizeSelectivityMode('Study guide'), 'study_guide');
  assert.equal(normalizeSelectivityMode('revision worksheet'), 'study_guide');
  assert.equal(normalizeSelectivityMode('practice drill'), 'practice');
  assert.equal(normalizeSelectivityMode('', 'mock_exam'), 'mock_exam');
  assert.equal(normalizeSelectivityMode('something else', 'practice'), 'practice');
});

test('mock exams never force a diagram or video onto a paper that did not ask for one', () => {
  const result = decideMediaSelectivity(
    input({
      mode: 'mock_exam',
      questions: [question(0), question(1, { marks: 9 }), question(2, { marks: 12 })],
    }),
  );
  assert.equal(result.forceDiagramIndex, null);
  assert.equal(result.forceVideoIndex, null);
  assert.ok(result.decisions.every((d) => !d.attachDiagram && !d.attachVideo));
});

test('mock exams keep genuinely requested media and drop decorative media', () => {
  const result = decideMediaSelectivity(
    input({
      mode: 'mock_exam',
      questions: [
        question(0, { diagram_topic: 'ray diagram', prompt: 'Draw the ray diagram shown below.' }),
        question(1, { diagram_topic: 'decorative leaf', prompt: 'Define osmosis.' }),
        question(2, { youtube_search_query: 'titration walkthrough', prompt: 'Watch the titration clip and identify the endpoint.' }),
        question(3, { youtube_search_query: 'unrelated song', prompt: 'Solve 2x + 3 = 11.' }),
      ],
    }),
  );
  assert.equal(result.decisions[0].attachDiagram, true);
  assert.equal(result.decisions[1].attachDiagram, false);
  assert.equal(result.decisions[2].attachVideo, true);
  assert.equal(result.decisions[3].attachVideo, false);
});

test('study guides may receive one illustrative diagram and one video, on different questions', () => {
  const result = decideMediaSelectivity(
    input({
      mode: 'study_guide',
      questions: [question(0, { marks: 2 }), question(1, { marks: 6 }), question(2, { marks: 8 })],
    }),
  );
  assert.notEqual(result.forceDiagramIndex, null);
  assert.notEqual(result.forceVideoIndex, null);
  assert.notEqual(result.forceDiagramIndex, result.forceVideoIndex);
  for (const d of result.decisions) {
    assert.equal(d.attachDiagram && d.attachVideo, false, 'never both media on one question');
  }
});

test('caps are respected and higher-priority questions win', () => {
  const result = decideMediaSelectivity(
    input({
      mode: 'practice',
      maxDiagrams: 1,
      maxVideos: 1,
      questions: [
        question(0, { diagram_topic: 'graph', prompt: 'Read the graph.' }),
        question(1, { diagram_topic: 'circuit', prompt: 'Analyse the circuit diagram.', marks: 8 }),
        question(2, { youtube_search_query: 'cell division video', prompt: 'Watch the video on mitosis.' }),
      ],
    }),
  );
  const diagrams = result.decisions.filter((d) => d.attachDiagram);
  const videos = result.decisions.filter((d) => d.attachVideo);
  assert.equal(diagrams.length, 1);
  assert.equal(diagrams[0].index, 1);
  assert.equal(videos.length, 1);
});

test('non-gradable section rows are always skipped', () => {
  const result = decideMediaSelectivity(
    input({
      mode: 'study_guide',
      questions: [question(0, { question_type: 'section', prompt: 'Section A', diagram_topic: 'big diagram' })],
    }),
  );
  assert.equal(result.decisions[0].attachDiagram, false);
  assert.equal(result.forceDiagramIndex, null);
});

test('validateMediaSelectivityResult rejects untrusted malformed policy output', () => {
  const base = input({ questions: [question(0), question(1)] });
  const good = decideMediaSelectivity(base);
  assert.ok(validateMediaSelectivityResult(good, base));

  const bothMedia = {
    ...good,
    decisions: good.decisions.map((d) => ({ ...d, attachDiagram: true, attachVideo: true })),
  };
  assert.equal(validateMediaSelectivityResult(bothMedia, base), null);

  const duplicateIndex = {
    ...good,
    decisions: good.decisions.map((d) => ({ ...d, index: 0 })),
  };
  assert.equal(validateMediaSelectivityResult(duplicateIndex, base), null);

  const unknownIndex = {
    ...good,
    decisions: [good.decisions[0], { ...good.decisions[1], index: 99 }],
  };
  assert.equal(validateMediaSelectivityResult(unknownIndex, base), null);

  const wrongVersion = { ...good, version: 2 };
  assert.equal(validateMediaSelectivityResult(wrongVersion, base), null);

  const overCap = {
    ...good,
    decisions: good.decisions.map((d) => ({ ...d, attachDiagram: true, attachVideo: false })),
  };
  assert.equal(validateMediaSelectivityResult(overCap, { ...base, maxDiagrams: 1 }), null);
});
