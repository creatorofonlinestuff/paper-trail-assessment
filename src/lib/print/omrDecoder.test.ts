import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExamBooklet, type BookletModel } from './examBookletEngine';
import { applyHomography, decodeOmrSheet, otsuThreshold, solveHomography, type OmrImage } from './omrDecoder';

const MODEL: BookletModel = buildExamBooklet({
  assessmentId: 'paper-omr',
  title: 'OMR verification paper',
  subject: 'Physics',
  durationMinutes: 60,
  seed: 'omr-seed',
  sections: [
    {
      id: 's1',
      title: 'Section A',
      questions: Array.from({ length: 12 }, (_, index) => ({
        id: `q${index + 1}`,
        prompt: `Question ${index + 1}`,
        marks: 1,
        options: ['Alpha', 'Beta', 'Gamma', 'Delta'],
        correctOptionIndex: index % 4,
      })),
    },
  ],
  omr: { questionCount: 10, choiceCount: 4, studentIdDigits: 7 },
});

function syntheticImage(
  model: BookletModel,
  options: {
    answers?: Record<string, string>;
    extraAnswers?: Record<string, string>;
    studentId?: string;
    width?: number;
    height?: number;
    homography?: number[];
  } = {},
): OmrImage {
  const width = options.width ?? 600;
  const height = options.height ?? 848;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const scaleX = width / model.omr.width;
  const scaleY = height / model.omr.height;
  const homography = options.homography ?? [scaleX, 0, 0, 0, scaleY, 0, 0, 0, 1];
  const setDark = (x: number, y: number) => {
    const pixelX = Math.round(x);
    const pixelY = Math.round(y);
    if (pixelX < 0 || pixelY < 0 || pixelX >= width || pixelY >= height) return;
    const offset = (pixelY * width + pixelX) * 4;
    data[offset] = 0;
    data[offset + 1] = 0;
    data[offset + 2] = 0;
    data[offset + 3] = 255;
  };

  for (const fiducial of model.omr.fiducials) {
    const half = fiducial.size / 2;
    for (let dy = -half; dy <= half; dy += 0.5) {
      for (let dx = -half; dx <= half; dx += 0.5) {
        const point = applyHomography(homography, { x: fiducial.x + dx, y: fiducial.y + dy });
        setDark(point.x, point.y);
      }
    }
  }

  for (const bubble of model.omr.bubbles) {
    const filled =
      bubble.kind === 'answer'
        ? options.answers?.[bubble.block] === bubble.label || options.extraAnswers?.[bubble.block] === bubble.label
        : options.studentId?.[bubble.row] === bubble.label;
    const center = applyHomography(homography, { x: bubble.cx, y: bubble.cy });
    const edge = applyHomography(homography, { x: bubble.cx + bubble.r, y: bubble.cy });
    const radius = Math.hypot(edge.x - center.x, edge.y - center.y);
    const minX = Math.floor(center.x - radius - 1);
    const maxX = Math.ceil(center.x + radius + 1);
    const minY = Math.floor(center.y - radius - 1);
    const maxY = Math.ceil(center.y + radius + 1);
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const distance = Math.hypot(x - center.x, y - center.y);
        if (filled ? distance <= radius : Math.abs(distance - radius) <= 0.9) setDark(x, y);
      }
    }
  }
  return { width, height, data };
}

const EXPECTED_ANSWERS = Object.fromEntries(
  MODEL.omr.questionIds.map((id, index) => [id, MODEL.omr.choiceLabels[index % MODEL.omr.choiceLabels.length]]),
);
const STUDENT_ID = '4829106';

test('Otsu separates a bimodal histogram', () => {
  const values = [...new Array(120).fill(18), ...new Array(80).fill(226)];
  const threshold = otsuThreshold(values);
  assert.ok(threshold >= 18 && threshold < 226);
  assert.equal(otsuThreshold([]), 127);
});

test('homographies map the identity and a known projective transform', () => {
  const square = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 0, y: 100 },
    { x: 100, y: 100 },
  ];
  const identity = solveHomography(square, square);
  const mapped = applyHomography(identity, { x: 37, y: 58 });
  assert.ok(Math.abs(mapped.x - 37) < 1e-9 && Math.abs(mapped.y - 58) < 1e-9);

  const known = [1.2, 0.1, 5, -0.05, 0.9, 7, 0.0004, -0.0002, 1];
  const target = square.map((point) => applyHomography(known, point));
  const solved = solveHomography(square, target);
  const probe = applyHomography(solved, { x: 60, y: 80 });
  const expected = applyHomography(known, { x: 60, y: 80 });
  assert.ok(Math.abs(probe.x - expected.x) < 1e-6 && Math.abs(probe.y - expected.y) < 1e-6);
  assert.throws(() => solveHomography(square.slice(0, 3), target), /four point pairs/);
});

test('an upright synthetic sheet decodes answers and the student id', () => {
  const image = syntheticImage(MODEL, { answers: EXPECTED_ANSWERS, studentId: STUDENT_ID });
  const result = decodeOmrSheet(image, MODEL.omr);
  assert.deepEqual(result.answers, EXPECTED_ANSWERS);
  assert.equal(result.studentId, STUDENT_ID);
  assert.deepEqual(result.ambiguous, []);
  assert.deepEqual(result.blank, []);
  assert.ok(Object.values(result.confidence).every((value) => value > 0.3), JSON.stringify(result.confidence));
  assert.ok(result.otsuThreshold > 0 && result.otsuThreshold < 255);
});

test('a perspective-warped photo still decodes through the homography', () => {
  const homography = [0.6, 0.012, 6, -0.006, 0.6, 10, 0.000035, -0.00002, 1];
  const image = syntheticImage(MODEL, { answers: EXPECTED_ANSWERS, studentId: STUDENT_ID, homography });
  const result = decodeOmrSheet(image, MODEL.omr, { cornerWindowRatio: 0.08 });
  assert.deepEqual(result.answers, EXPECTED_ANSWERS);
  assert.equal(result.studentId, STUDENT_ID);
});

test('an empty sheet reports every row as blank', () => {
  const result = decodeOmrSheet(syntheticImage(MODEL), MODEL.omr);
  assert.equal(result.blank.length, MODEL.omr.questionIds.length);
  assert.ok(Object.values(result.answers).every((answer) => answer === null));
  assert.equal(result.studentId, '?'.repeat(MODEL.omr.studentIdDigits));
});

test('a double-marked row is decoded but flagged ambiguous', () => {
  const firstQuestion = MODEL.omr.questionIds[0];
  const image = syntheticImage(MODEL, {
    answers: { [firstQuestion]: 'A' },
    extraAnswers: { [firstQuestion]: 'B' },
  });
  const result = decodeOmrSheet(image, MODEL.omr);
  assert.ok(result.ambiguous.includes(firstQuestion));
  assert.ok(['A', 'B'].includes(String(result.answers[firstQuestion])));
});

test('malformed images are rejected with a clear message', () => {
  assert.throws(() => decodeOmrSheet({ width: 10, height: 10, data: [] }, MODEL.omr), /expected at least/);
  assert.throws(() => decodeOmrSheet({ width: 0, height: 10, data: [] }, MODEL.omr), /positive width/);
});

test('decoding a full sheet stays under the 50 ms budget', () => {
  const image = syntheticImage(MODEL, { answers: EXPECTED_ANSWERS, studentId: STUDENT_ID });
  const runs = [0, 1, 2].map(() => decodeOmrSheet(image, MODEL.omr).elapsedMs);
  const best = Math.min(...runs);
  assert.ok(best < 50, `best decode was ${best}ms`);
});
