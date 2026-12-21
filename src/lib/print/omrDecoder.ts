/**
 * Client-side OMR bubble decoder.
 *
 * A scanned or photographed answer sheet is a projective image of the printed
 * template. The four corner fiducials give four point correspondences, from
 * which we solve the 8-parameter homography H (u,v) -> (x,y):
 *
 *   x = (h0 u + h1 v + h2) / (h6 u + h7 v + 1)
 *   y = (h3 u + h4 v + h5) / (h6 u + h7 v + 1)
 *
 * The image is binarized with Otsu's threshold (maximizes between-class
 * variance), fiducial centroids are read from the four corner windows, and
 * every bubble is sampled in template coordinates - so rotation, scale and
 * perspective are corrected before a single pixel is counted.
 *
 * Pure typed-array math: no canvas dependency, so it runs in a worker, in
 * Node tests, or directly on `CanvasRenderingContext2D.getImageData()`.
 */

import type { OmrSheetModel } from './examBookletEngine.ts';

export interface Point {
  x: number;
  y: number;
}

export interface OmrImage {
  width: number;
  height: number;
  /** RGBA bytes (default) or grayscale when `channels` is 1. */
  data: Uint8ClampedArray | Uint8Array | number[];
  channels?: 1 | 4;
}

export interface OmrDecodeOptions {
  /** Minimum interior darkness for a bubble to count as filled. */
  minFill?: number;
  /** A runner-up this close to the winner marks the row ambiguous. */
  ambiguityRatio?: number;
  /** Corner window as a fraction of the image (default 0.075). */
  cornerWindowRatio?: number;
}

export interface OmrDecodeResult {
  answers: Record<string, string | null>;
  studentId: string;
  confidence: Record<string, number>;
  ambiguous: string[];
  blank: string[];
  homography: number[];
  otsuThreshold: number;
  fiducials: Array<{ id: string; x: number; y: number }>;
  elapsedMs: number;
}

function nowMs(): number {
  const performance = (globalThis as { performance?: { now?: () => number } }).performance;
  return typeof performance?.now === 'function' ? performance.now() : Date.now();
}

export function grayscale(image: OmrImage): Uint8Array {
  const { width, height, data } = image;
  if (!(width > 0) || !(height > 0)) throw new Error('An OMR image needs a positive width and height.');
  const channels = image.channels ?? 4;
  if (data.length < width * height * channels) {
    throw new Error(`OMR image data is ${data.length} values; expected at least ${width * height * channels}.`);
  }
  const gray = new Uint8Array(width * height);
  if (channels === 1) {
    for (let index = 0; index < gray.length; index += 1) gray[index] = Math.max(0, Math.min(255, Math.round(Number(data[index]) || 0)));
    return gray;
  }
  for (let index = 0, offset = 0; index < gray.length; index += 1, offset += 4) {
    gray[index] = Math.round(0.299 * Number(data[offset]) + 0.587 * Number(data[offset + 1]) + 0.114 * Number(data[offset + 2]));
  }
  return gray;
}

/** Otsu: the threshold that maximizes between-class variance. */
export function otsuThreshold(values: ArrayLike<number>): number {
  const histogram = new Array<number>(256).fill(0);
  for (let index = 0; index < values.length; index += 1) {
    const bin = Math.max(0, Math.min(255, Math.round(Number(values[index]) || 0)));
    histogram[bin] += 1;
  }
  const total = values.length;
  if (!total) return 127;
  let sum = 0;
  for (let bin = 0; bin < 256; bin += 1) sum += bin * histogram[bin];
  let sumBackground = 0;
  let weightBackground = 0;
  let best = -1;
  let bestBin = 127;
  for (let bin = 0; bin < 256; bin += 1) {
    weightBackground += histogram[bin];
    if (!weightBackground) continue;
    const weightForeground = total - weightBackground;
    if (!weightForeground) break;
    sumBackground += bin * histogram[bin];
    const meanBackground = sumBackground / weightBackground;
    const meanForeground = (sum - sumBackground) / weightForeground;
    const between = weightBackground * weightForeground * (meanBackground - meanForeground) ** 2;
    if (between > best) {
      best = between;
      bestBin = bin;
    }
  }
  // Midpoint between the two class means is robust for anti-aliased scans;
  // the raw bin index degenerates to 0 when marks are pure black.
  let backgroundSum = 0;
  let backgroundWeight = 0;
  for (let bin = 0; bin <= bestBin; bin += 1) {
    backgroundSum += bin * histogram[bin];
    backgroundWeight += histogram[bin];
  }
  if (!backgroundWeight) return 127;
  const meanBackground = backgroundSum / backgroundWeight;
  const meanForeground = (sum - backgroundSum) / (total - backgroundWeight || 1);
  return Math.max(0, Math.min(255, Math.round((meanBackground + meanForeground) / 2)));
}

function solveLinearSystem(matrix: readonly number[][], vector: readonly number[]): number[] {
  const size = vector.length;
  const augmented = matrix.map((row, index) => [...row.map(Number), Number(vector[index])]);
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(augmented[row][column]) > Math.abs(augmented[pivot][column])) pivot = row;
    }
    if (Math.abs(augmented[pivot][column]) < 1e-12) throw new Error('The homography system is singular.');
    [augmented[column], augmented[pivot]] = [augmented[pivot], augmented[column]];
    const scale = augmented[column][column];
    for (let k = column; k <= size; k += 1) augmented[column][k] /= scale;
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = augmented[row][column];
      if (!factor) continue;
      for (let k = column; k <= size; k += 1) augmented[row][k] -= factor * augmented[column][k];
    }
  }
  return augmented.map((row) => row[size]);
}

/** Solves H from four template -> image point pairs; returns [h0..h7, 1]. */
export function solveHomography(source: readonly Point[], target: readonly Point[]): number[] {
  if (source.length !== 4 || target.length !== 4) throw new Error('A homography needs exactly four point pairs.');
  const matrix: number[][] = [];
  const vector: number[] = [];
  for (let index = 0; index < 4; index += 1) {
    const { x: u, y: v } = source[index];
    const { x, y } = target[index];
    matrix.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    vector.push(x);
    matrix.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    vector.push(y);
  }
  return [...solveLinearSystem(matrix, vector), 1];
}

export function applyHomography(homography: readonly number[], point: Point): Point {
  const denominator = homography[6] * point.x + homography[7] * point.y + 1;
  if (!denominator) throw new Error('The homography maps this point to infinity.');
  return {
    x: (homography[0] * point.x + homography[1] * point.y + homography[2]) / denominator,
    y: (homography[3] * point.x + homography[4] * point.y + homography[5]) / denominator,
  };
}

function detectFiducials(
  gray: Uint8Array,
  width: number,
  height: number,
  threshold: number,
  ratio: number,
): Array<{ id: string; x: number; y: number }> {
  const windowWidth = Math.max(8, Math.floor(width * ratio));
  const windowHeight = Math.max(8, Math.floor(height * ratio));
  const regions = [
    { id: 'tl', x0: 0, y0: 0 },
    { id: 'tr', x0: width - windowWidth, y0: 0 },
    { id: 'bl', x0: 0, y0: height - windowHeight },
    { id: 'br', x0: width - windowWidth, y0: height - windowHeight },
  ];
  return regions.map((region) => {
    let sumX = 0;
    let sumY = 0;
    let count = 0;
    for (let y = region.y0; y < region.y0 + windowHeight; y += 1) {
      for (let x = region.x0; x < region.x0 + windowWidth; x += 1) {
        if (gray[y * width + x] <= threshold) {
          sumX += x;
          sumY += y;
          count += 1;
        }
      }
    }
    if (count < 8) throw new Error(`OMR fiducial ${region.id} was not found.`);
    return { id: region.id, x: sumX / count, y: sumY / count };
  });
}

function sampleFill(
  gray: Uint8Array,
  width: number,
  height: number,
  threshold: number,
  center: Point,
  radius: number,
): number {
  const sampleRadius = Math.max(0.75, radius * 0.72);
  const minX = Math.max(0, Math.floor(center.x - sampleRadius));
  const maxX = Math.min(width - 1, Math.ceil(center.x + sampleRadius));
  const minY = Math.max(0, Math.floor(center.y - sampleRadius));
  const maxY = Math.min(height - 1, Math.ceil(center.y + sampleRadius));
  let dark = 0;
  let total = 0;
  const squared = sampleRadius * sampleRadius;
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const dx = x - center.x;
      const dy = y - center.y;
      if (dx * dx + dy * dy > squared) continue;
      total += 1;
      if (gray[y * width + x] <= threshold) dark += 1;
    }
  }
  return total ? dark / total : 0;
}

function distance(left: Point, right: Point): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

/** Decodes the sheet template against one RGBA/grayscale image. */
export function decodeOmrSheet(image: OmrImage, sheet: OmrSheetModel, options: OmrDecodeOptions = {}): OmrDecodeResult {
  const started = nowMs();
  const gray = grayscale(image);
  const threshold = otsuThreshold(gray);
  const fiducials = detectFiducials(gray, image.width, image.height, threshold, options.cornerWindowRatio ?? 0.075);
  const homography = solveHomography(
    sheet.fiducials.map((fiducial) => ({ x: fiducial.x, y: fiducial.y })),
    fiducials.map((fiducial) => ({ x: fiducial.x, y: fiducial.y })),
  );
  const minFill = Math.max(0.05, Math.min(0.9, Number(options.minFill) || 0.3));
  const ambiguityRatio = Math.max(0.5, Math.min(1, Number(options.ambiguityRatio) || 0.75));

  const fills = new Map<string, number>();
  for (const bubble of sheet.bubbles) {
    const center = applyHomography(homography, { x: bubble.cx, y: bubble.cy });
    const edgeX = applyHomography(homography, { x: bubble.cx + bubble.r, y: bubble.cy });
    const edgeY = applyHomography(homography, { x: bubble.cx, y: bubble.cy + bubble.r });
    const radius = (distance(center, edgeX) + distance(center, edgeY)) / 2;
    fills.set(bubble.id, sampleFill(gray, image.width, image.height, threshold, center, radius));
  }

  const answers: Record<string, string | null> = {};
  const confidence: Record<string, number> = {};
  const ambiguous: string[] = [];
  const blank: string[] = [];
  for (const questionId of sheet.questionIds) {
    const candidates = sheet.choiceLabels.map((label) => ({ label, fill: fills.get(`${questionId}:${label}`) ?? 0 }));
    candidates.sort((left, right) => right.fill - left.fill || left.label.localeCompare(right.label));
    const [best, runnerUp] = candidates;
    if (!best || best.fill < minFill) {
      answers[questionId] = null;
      confidence[questionId] = Number((best?.fill ?? 0).toFixed(4));
      blank.push(questionId);
      continue;
    }
    answers[questionId] = best.label;
    confidence[questionId] = Number((best.fill - (runnerUp?.fill ?? 0)).toFixed(4));
    if (runnerUp && runnerUp.fill >= best.fill * ambiguityRatio) ambiguous.push(questionId);
  }

  const digits: string[] = [];
  for (let digit = 0; digit < sheet.studentIdDigits; digit += 1) {
    const candidates = sheet.studentIdChoices.map((value) => ({ value, fill: fills.get(`student:${digit}:${value}`) ?? 0 }));
    candidates.sort((left, right) => right.fill - left.fill || left.value.localeCompare(right.value));
    digits.push((candidates[0]?.fill ?? 0) >= minFill ? candidates[0].value : '?');
  }

  return {
    answers,
    studentId: digits.join(''),
    confidence,
    ambiguous,
    blank,
    homography,
    otsuThreshold: threshold,
    fiducials,
    elapsedMs: Number((nowMs() - started).toFixed(3)),
  };
}
