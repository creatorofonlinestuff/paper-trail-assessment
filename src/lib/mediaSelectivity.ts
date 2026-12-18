/**
 * Selective media policy for generated papers.
 *
 * Mock exams should only receive a figure or video when the question genuinely
 * needs one. Study guides and casual practice may receive one illustrative
 * diagram/video, but never both on the same question.
 *
 * This module is pure TypeScript so it can run in the browser, in tests, and as
 * the fallback when the optional Python policy engine is unavailable.
 */

export type MediaSelectivityMode = 'mock_exam' | 'study_guide' | 'practice';

export interface MediaSelectivityQuestion {
  index: number;
  marks: number;
  questionType: string;
  prompt: string;
  source: string;
  stimulusText: string;
  diagramTopic: string;
  needsDiagram: boolean;
  imagePrompt: string;
  youtubeUrl: string;
  youtubeQuery: string;
}

export interface MediaSelectivityInput {
  mode: MediaSelectivityMode;
  includeDiagrams: boolean;
  includeYouTube: boolean;
  maxDiagrams: number;
  maxVideos: number;
  questions: MediaSelectivityQuestion[];
}

export interface MediaSelectivityDecision {
  index: number;
  attachDiagram: boolean;
  attachVideo: boolean;
  diagramPriority: number;
  videoPriority: number;
  reason: string;
}

export interface MediaSelectivityResult {
  version: 1;
  mode: MediaSelectivityMode;
  decisions: MediaSelectivityDecision[];
  forceDiagramIndex: number | null;
  forceVideoIndex: number | null;
}

const DIAGRAM_REFERENCE = /\b(figure|diagram|graph|chart|image|photograph|map|circuit|table|shown below|as shown|illustrat\w*)\b/i;
const VIDEO_REFERENCE = /\b(video|clip|watch|film|animation|documentary|listening|audio)\b/i;
const NON_GRADABLE = /^(section|heading|content|instructions?|divider|page[-_]?break)$/i;

export function normalizeSelectivityMode(
  value: unknown,
  fallback: MediaSelectivityMode = 'practice',
): MediaSelectivityMode {
  const text = String(value ?? '')
    .trim()
    .toLowerCase();
  if (!text) return fallback;
  if (/study|guide|revision|flashcard|homework|worksheet|tutor/.test(text)) return 'study_guide';
  if (/mock|exam|test|assessment|paper|seb|proctored|summative/.test(text)) return 'mock_exam';
  if (/practice|drill|warmup|warm-up|exercise/.test(text)) return 'practice';
  return fallback;
}

export function toSelectivityQuestion(question: any, index: number): MediaSelectivityQuestion {
  const q = question && typeof question === 'object' ? question : {};
  return {
    index,
    marks: Math.max(0, Math.min(100, Number(q.marks || 0) || 0)),
    questionType: String(q.question_type || q.type || '').trim(),
    prompt: String(q.prompt || q.question || '').trim(),
    source: String(q.source || '').trim(),
    stimulusText: String(q.stimulus_text || '').trim(),
    diagramTopic: String(q.diagram_topic || '').trim(),
    needsDiagram: q.needs_diagram === true,
    imagePrompt: String(q.image_prompt || '').trim(),
    youtubeUrl: String(q.youtube_url || '').trim(),
    youtubeQuery: String(q.youtube_search_query || q.youtube_query || '').trim(),
  };
}

function isGradable(q: MediaSelectivityQuestion): boolean {
  if (q.questionType && NON_GRADABLE.test(q.questionType)) return false;
  return Boolean(q.prompt || q.stimulusText || q.diagramTopic || q.imagePrompt || q.youtubeQuery);
}

function allText(q: MediaSelectivityQuestion): string {
  return [q.prompt, q.source, q.stimulusText].filter(Boolean).join(' ');
}

function clampCap(value: unknown, hardMax: number): number {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(hardMax, Math.trunc(n)));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function decideMediaSelectivity(input: MediaSelectivityInput): MediaSelectivityResult {
  const mode: MediaSelectivityMode =
    input.mode === 'mock_exam' || input.mode === 'study_guide' ? input.mode : 'practice';
  const includeDiagrams = input.includeDiagrams !== false;
  const includeYouTube = input.includeYouTube !== false;
  const maxDiagrams = includeDiagrams ? clampCap(input.maxDiagrams, 12) : 0;
  const maxVideos = includeYouTube ? clampCap(input.maxVideos, 8) : 0;
  const questions = Array.isArray(input.questions) ? input.questions : [];

  const scored = questions.map((q) => {
    const text = allText(q);
    const diagramExplicit = q.needsDiagram || Boolean(q.diagramTopic) || Boolean(q.imagePrompt);
    const videoExplicit = Boolean(q.youtubeUrl) || Boolean(q.youtubeQuery);
    const diagramScore = round2(
      (q.needsDiagram ? 4 : 0) +
        (q.diagramTopic ? 2.5 : 0) +
        (q.imagePrompt ? 1.5 : 0) +
        (DIAGRAM_REFERENCE.test(text) ? 3 : 0) +
        (q.stimulusText ? 0.5 : 0) +
        Math.min(q.marks, 10) / 10,
    );
    const videoScore = round2(
      (q.youtubeUrl ? 4 : 0) +
        (q.youtubeQuery ? 2.5 : 0) +
        (VIDEO_REFERENCE.test(text) ? 3 : 0) +
        (q.stimulusText ? 0.5 : 0) +
        Math.min(q.marks, 10) / 10,
    );
    return { q, text, diagramExplicit, videoExplicit, diagramScore, videoScore };
  });

  const decisions = new Map<number, MediaSelectivityDecision>();
  for (const item of scored) {
    const { q } = item;
    if (!isGradable(q)) {
      decisions.set(q.index, {
        index: q.index,
        attachDiagram: false,
        attachVideo: false,
        diagramPriority: 0,
        videoPriority: 0,
        reason: 'non-gradable row',
      });
      continue;
    }

    let allowDiagram = false;
    let allowVideo = false;
    if (mode === 'mock_exam') {
      allowDiagram =
        item.diagramExplicit &&
        (q.needsDiagram || DIAGRAM_REFERENCE.test(item.text) || q.marks >= 6);
      allowVideo =
        Boolean(q.youtubeUrl) ||
        (item.videoExplicit && (VIDEO_REFERENCE.test(item.text) || q.marks >= 8));
    } else if (mode === 'study_guide') {
      allowDiagram = item.diagramExplicit || item.diagramScore >= 3.5 || DIAGRAM_REFERENCE.test(item.text);
      allowVideo = item.videoExplicit || item.videoScore >= 3.5 || VIDEO_REFERENCE.test(item.text);
    } else {
      allowDiagram = item.diagramExplicit || item.diagramScore >= 4.5;
      allowVideo = item.videoExplicit || item.videoScore >= 4.5;
    }

    if (allowDiagram && allowVideo) {
      if (item.videoScore > item.diagramScore) allowDiagram = false;
      else allowVideo = false;
    }

    decisions.set(q.index, {
      index: q.index,
      attachDiagram: allowDiagram && maxDiagrams > 0,
      attachVideo: allowVideo && maxVideos > 0,
      diagramPriority: round2(item.diagramScore),
      videoPriority: round2(item.videoScore),
      reason: !allowDiagram && !allowVideo ? 'no genuine media need' : 'question-level media intent',
    });
  }

  const applyCap = (kind: 'diagram' | 'video', cap: number) => {
    if (cap <= 0) return;
    const attached = [...decisions.values()]
      .filter((d) => (kind === 'diagram' ? d.attachDiagram : d.attachVideo))
      .sort((a, b) =>
        kind === 'diagram'
          ? b.diagramPriority - a.diagramPriority || a.index - b.index
          : b.videoPriority - a.videoPriority || a.index - b.index,
      );
    for (const extra of attached.slice(cap)) {
      if (kind === 'diagram') extra.attachDiagram = false;
      else extra.attachVideo = false;
      extra.reason = 'over media cap';
    }
  };
  applyCap('diagram', maxDiagrams);
  applyCap('video', maxVideos);

  const usedIndexes = new Set(
    [...decisions.values()]
      .filter((d) => d.attachDiagram || d.attachVideo)
      .map((d) => d.index),
  );
  let forceDiagramIndex: number | null = null;
  let forceVideoIndex: number | null = null;
  const anyDiagram = [...decisions.values()].some((d) => d.attachDiagram);
  const anyVideo = [...decisions.values()].some((d) => d.attachVideo);

  if (mode !== 'mock_exam') {
    const byMarks = scored
      .filter((item) => isGradable(item.q))
      .sort((a, b) => b.q.marks - a.q.marks || a.q.index - b.q.index);
    if (includeDiagrams && maxDiagrams > 0 && !anyDiagram) {
      const pick = byMarks.find((item) => !usedIndexes.has(item.q.index));
      if (pick) {
        forceDiagramIndex = pick.q.index;
        usedIndexes.add(pick.q.index);
      }
    }
    if (includeYouTube && maxVideos > 0 && !anyVideo) {
      const pick = byMarks.find((item) => !usedIndexes.has(item.q.index));
      if (pick) forceVideoIndex = pick.q.index;
    }
  }

  return {
    version: 1,
    mode,
    decisions: [...decisions.values()].sort((a, b) => a.index - b.index),
    forceDiagramIndex,
    forceVideoIndex,
  };
}

/** Strictly validate untrusted output (e.g. from the Python engine) before trusting it. */
export function validateMediaSelectivityResult(
  raw: any,
  input: MediaSelectivityInput,
): MediaSelectivityResult | null {
  if (!raw || typeof raw !== 'object' || raw.version !== 1) return null;
  if (!Array.isArray(raw.decisions)) return null;
  const expected = new Set((input.questions || []).map((q) => q.index));
  if (raw.decisions.length !== expected.size) return null;
  const seen = new Set<number>();
  let diagramCount = 0;
  let videoCount = 0;
  const clean: MediaSelectivityDecision[] = [];
  for (const d of raw.decisions) {
    if (!d || typeof d !== 'object') return null;
    const index = Number(d.index);
    if (!Number.isInteger(index) || !expected.has(index) || seen.has(index)) return null;
    seen.add(index);
    if (typeof d.attachDiagram !== 'boolean' || typeof d.attachVideo !== 'boolean') return null;
    if (d.attachDiagram && d.attachVideo) return null;
    if (d.attachDiagram) diagramCount += 1;
    if (d.attachVideo) videoCount += 1;
    clean.push({
      index,
      attachDiagram: d.attachDiagram,
      attachVideo: d.attachVideo,
      diagramPriority: Number(d.diagramPriority || 0) || 0,
      videoPriority: Number(d.videoPriority || 0) || 0,
      reason: String(d.reason || '').slice(0, 160),
    });
  }
  if (diagramCount > clampCap(input.maxDiagrams, 12)) return null;
  if (videoCount > clampCap(input.maxVideos, 8)) return null;
  const forceDiagramIndex =
    Number.isInteger(raw.forceDiagramIndex) && expected.has(Number(raw.forceDiagramIndex))
      ? Number(raw.forceDiagramIndex)
      : null;
  const forceVideoIndex =
    Number.isInteger(raw.forceVideoIndex) && expected.has(Number(raw.forceVideoIndex))
      ? Number(raw.forceVideoIndex)
      : null;
  return {
    version: 1,
    mode: normalizeSelectivityMode(raw.mode, input.mode),
    decisions: clean.sort((a, b) => a.index - b.index),
    forceDiagramIndex,
    forceVideoIndex,
  };
}
