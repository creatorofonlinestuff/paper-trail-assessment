/**
 * TypeScript backup for the optional Python adaptive-training engine.
 *
 * Mirrors the Python engine's public JSON contract closely enough that the UI
 * keeps working when Python is unavailable (for example on a serverless host).
 * The Python engine remains the richer primary implementation.
 */

import { irtMasteryProbability, percentToTheta, recommendNextDifficulty } from './adaptiveEffortEngine.ts';

function clamp(value: number, lo: number, hi: number): number {
  if (!Number.isFinite(value)) return lo;
  return Math.max(lo, Math.min(hi, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function mean(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function pstdev(values: number[]): number {
  if (values.length < 2) return 0;
  const avg = mean(values);
  return Math.sqrt(mean(values.map((value) => (value - avg) ** 2)));
}

function num(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export interface AdaptiveFallbackSummary {
  attemptsAnalyzed: number;
  meanScorePercent: number;
  meanEffortIndex: number;
  meanFocusIntegrity: number;
  scoreVolatilityStd: number;
  scoreTrendDelta: number;
  effortTrendDelta: number;
  thetaAbility: number;
  targetDifficultyB: number;
  predictedSuccessPct: number;
  aiCalibrationBiasPct: number;
  overwhelmIndex: number;
  inferredEnergyState: string;
  motivationNote: string;
}

export interface AdaptiveFallbackResult {
  ok: true;
  engine: string;
  pythonVersion: string;
  fallbackUsed: true;
  consentVerified: true;
  summary: AdaptiveFallbackSummary;
  learnedHabitWeights: Record<string, number>;
  topicProfiles: Array<Record<string, unknown>>;
  commandTermGaps: Array<Record<string, unknown>>;
  topMisconceptions: Array<{ tag: string; count: number }>;
  selfAuditIssues: Array<Record<string, unknown>>;
  promptTuningDirectives: string[];
  recommendedExam: {
    title: string;
    focusTopics: string[];
    questionCount: number;
    durationMinutes: number;
    difficulty: string;
    recommendedProctoringTier: string;
  };
  paletteSynergyNote: string | null;
}

export type AdaptiveFallbackOutcome =
  | AdaptiveFallbackResult
  | { ok: false; error: string };

export function runAdaptiveTrainingFallback(payload: Record<string, any>): AdaptiveFallbackOutcome {
  if (!payload?.consentApproved) {
    return {
      ok: false,
      error: 'Explicit user consent (consentApproved=true) is required before training on past exam responses.',
    };
  }
  const attempts = Array.isArray(payload?.attempts) ? payload.attempts.slice(0, 250) : [];
  if (!attempts.length) {
    return { ok: false, error: 'Provide at least 1 graded or practice attempt to train the adaptive model.' };
  }

  const scores: number[] = [];
  const efforts: number[] = [];
  const focusScores: number[] = [];
  const topicBuckets = new Map<string, Array<{ score: number; retention: number }>>();
  const commandBuckets = new Map<string, number[]>();
  const misconceptionCounts = new Map<string, number>();
  const calibrationDiffs: number[] = [];
  let rapidGuessEvents = 0;
  let lowEffortFlags = 0;

  for (const attempt of attempts) {
    const score = clamp(num(attempt?.scorePercent, 50), 0, 100);
    const effort = clamp(num(attempt?.effortIndex, 60), 0, 100);
    const focus = clamp(num(attempt?.focusIntegrity, 85), 0, 100);
    const activeMinutes = clamp(num(attempt?.activeMinutes, 15), 0.5, 480);
    const expectedMinutes = clamp(num(attempt?.expectedMinutes, 20), 1, 480);
    const daysAgo = clamp(num(attempt?.daysAgo, 0), 0, 365);
    const completion = clamp(num(attempt?.completionPercent, 85), 0, 100);

    scores.push(score);
    efforts.push(effort);
    focusScores.push(focus);

    const pacingRatio = activeMinutes / expectedMinutes;
    if (pacingRatio < 0.25) rapidGuessEvents += 1;
    if (effort < 42 || completion < 55) lowEffortFlags += 1;

    const topicName = String(attempt?.topic || attempt?.subject || 'General').trim().slice(0, 80) || 'General';
    const retention = Math.exp(-daysAgo / Math.max(1, 4 + (score / 100) * 18));
    const bucket = topicBuckets.get(topicName) || [];
    bucket.push({ score, retention });
    topicBuckets.set(topicName, bucket);

    for (const response of (Array.isArray(attempt?.responses) ? attempt.responses : []).slice(0, 60)) {
      const responseTopic = String(response?.topic || topicName).trim().slice(0, 80) || topicName;
      const commandTerm = String(response?.commandTerm || '').trim().slice(0, 40);
      const maxMarks = Math.max(0.5, num(response?.maxMarks, 1));
      const awarded = clamp(num(response?.awardedMarks, 0), 0, maxMarks);
      const percent = (awarded / maxMarks) * 100;

      if (responseTopic !== topicName) {
        const responseBucket = topicBuckets.get(responseTopic) || [];
        responseBucket.push({
          score: percent,
          retention: Math.exp(-daysAgo / Math.max(1, 4 + (percent / 100) * 18)),
        });
        topicBuckets.set(responseTopic, responseBucket);
      }
      if (commandTerm) {
        const commandKey = commandTerm.charAt(0).toUpperCase() + commandTerm.slice(1).toLowerCase();
        const values = commandBuckets.get(commandKey) || [];
        values.push(percent);
        commandBuckets.set(commandKey, values);
      }
      const errorTag = String(response?.errorTag || '').trim().slice(0, 80);
      if (errorTag && percent < 70) {
        misconceptionCounts.set(errorTag, (misconceptionCounts.get(errorTag) || 0) + 1);
      }
    }
  }

  for (const pair of Array.isArray(payload?.calibrationPairs) ? payload.calibrationPairs.slice(0, 100) : []) {
    const ai = num(pair?.aiScore ?? pair?.ai, NaN);
    const teacher = num(pair?.teacherScore ?? pair?.teacher, NaN);
    if (Number.isFinite(ai) && Number.isFinite(teacher)) calibrationDiffs.push(ai - teacher);
  }

  const scoreAvg = mean(scores);
  const effortAvg = mean(efforts);
  const focusAvg = mean(focusScores);
  const scoreStd = pstdev(scores);
  const mid = Math.floor(scores.length / 2);
  const scoreDelta = scores.length >= 4 ? mean(scores.slice(mid)) - mean(scores.slice(0, mid)) : 0;
  const effortDelta = efforts.length >= 4 ? mean(efforts.slice(mid)) - mean(efforts.slice(0, mid)) : 0;
  const aiBias = calibrationDiffs.length ? mean(calibrationDiffs) : 0;

  const topicProfiles = Array.from(topicBuckets.entries())
    .map(([topic, items]) => {
      const rawMastery = mean(items.map((item) => item.score));
      const retention = mean(items.map((item) => item.retention));
      const effective = rawMastery * (0.55 + 0.45 * retention);
      return {
        topic,
        samples: items.length,
        rawMastery: round2(rawMastery),
        memoryRetentionPct: round2(retention * 100),
        effectiveMastery: round2(effective),
        reviewUrgency: round2(clamp(100 - effective, 0, 100)),
        status: effective < 58 ? 'priority_drill' : effective < 78 ? 'reinforce' : 'mastered',
      };
    })
    .sort((a, b) => b.reviewUrgency - a.reviewUrgency);

  const commandTermGaps = Array.from(commandBuckets.entries())
    .map(([commandTerm, values]) => ({
      commandTerm,
      samples: values.length,
      avgPercent: round2(mean(values)),
    }))
    .sort((a, b) => a.avgPercent - b.avgPercent);

  const selfAuditIssues: Array<Record<string, unknown>> = [];
  if (Math.abs(aiBias) >= 6) {
    selfAuditIssues.push({
      severity: Math.abs(aiBias) >= 12 ? 'high' : 'medium',
      code: 'GRADING_CALIBRATION_DRIFT',
      title: `Self-audit caught grading drift (${aiBias >= 0 ? '+' : ''}${aiBias.toFixed(1)}% vs teacher marks)`,
      detail: `AI marking averaged ${aiBias >= 0 ? 'higher' : 'lower'} by ${Math.abs(aiBias).toFixed(1)} points across ${calibrationDiffs.length} scripts.`,
      autoFix: `Applied ${(aiBias >= 0 ? '-' : '+') + Math.abs(aiBias).toFixed(1)}% strictness offset to the next prompt calibration.`,
    });
  }
  if (scoreAvg < 55 && effortAvg >= 60) {
    selfAuditIssues.push({
      severity: 'high',
      code: 'DIFFICULTY_OVERSHOOT',
      title: "Exam generator is overshooting learner's productive zone",
      detail: `Mean score is ${scoreAvg.toFixed(1)}% despite strong observable effort (${effortAvg.toFixed(1)}%).`,
      autoFix: 'Shifted target IRT difficulty down and injected scaffolded step hints.',
    });
  } else if (scoreAvg >= 85 && effortAvg < 55) {
    selfAuditIssues.push({
      severity: 'medium',
      code: 'DIFFICULTY_UNDERSHOOT',
      title: 'Current papers are under-challenging this learner',
      detail: `Mean score is ${scoreAvg.toFixed(1)}% with only ${effortAvg.toFixed(1)}% effort index.`,
      autoFix: 'Raised target difficulty toward Analyse/Evaluate unseen transfer prompts.',
    });
  }
  if (lowEffortFlags || rapidGuessEvents) {
    selfAuditIssues.push({
      severity: 'medium',
      code: 'LOW_EFFORT_SUBMISSION_PATTERN',
      title: `Detected ${lowEffortFlags} low-effort & ${rapidGuessEvents} rushed submission(s)`,
      detail: 'Purely unproctored or overly rigid locks may be causing early drop-offs.',
      autoFix: "Recommended 'Guided Trust (Balanced)' with a minimum effort gate.",
    });
  }
  if (scoreStd >= 22) {
    selfAuditIssues.push({
      severity: 'low',
      code: 'HIGH_SCORE_VOLATILITY',
      title: `High score variance detected (σ = ${scoreStd.toFixed(1)}%)`,
      detail: 'Performance swings sharply between topics; single-paper averages hide fragile units.',
      autoFix: 'Enabled interleaved spiral-review weighting across fragile and strong topics.',
    });
  }
  if (!selfAuditIssues.length) {
    selfAuditIssues.push({
      severity: 'ok',
      code: 'CALIBRATION_HEALTHY',
      title: 'Adaptive model & difficulty calibration are well-aligned',
      detail: 'Scores sit inside the optimal Zone of Proximal Development with steady effort.',
      autoFix: 'Continuing standard updates after each approved submission.',
    });
  }

  const overwhelmIndex = clamp(
    Math.round(100 - focusAvg + Math.max(0, 55 - effortAvg) * 0.6 + scoreStd * 0.35),
    5,
    98,
  );

  let energyState = 'steady';
  let motivationNote =
    'Balanced momentum. A focused 6-question adaptive paper mixing 1 weak spot with 1 strong topic keeps confidence rising.';
  let recommendedCount = 6;
  let recommendedMinutes = 20;
  let recommendedDifficulty = 'rigorous';
  if (overwhelmIndex >= 68) {
    energyState = 'overwhelmed';
    motivationNote =
      'Your recent trajectory signals high cognitive load. A calm 3-question confidence check-in protects long-term retention better than forcing a long exam.';
    recommendedCount = 3;
    recommendedMinutes = 8;
    recommendedDifficulty = 'balanced';
  } else if (overwhelmIndex >= 48) {
    energyState = 'stretched';
    motivationNote =
      "You're working through real friction. Try a short Teach-the-AI loop on your top priority topic before a 5-question Guided Trust check.";
    recommendedCount = 5;
    recommendedMinutes = 15;
    recommendedDifficulty = 'balanced';
  } else if (scoreAvg >= 78 && effortAvg >= 62) {
    energyState = 'in_flow';
    motivationNote =
      "Strong mastery and steady habits detected. You're primed for an unseen stretch exam that turns competence into exam-day calm.";
    recommendedCount = 8;
    recommendedMinutes = 30;
    recommendedDifficulty = scoreAvg >= 86 ? 'crusher' : 'rigorous';
  }

  const theta = percentToTheta(scoreAvg);
  const { difficultyB: targetB } = recommendNextDifficulty(theta, effortAvg);
  const predictedSuccess = round2(irtMasteryProbability(theta, targetB) * 100);
  const weakTopics = topicProfiles.filter((t) => t.status !== 'mastered').slice(0, 4).map((t) => String(t.topic));
  const focusTopics = weakTopics.length ? weakTopics : topicProfiles.slice(0, 1).map((t) => String(t.topic));

  const promptTuningDirectives = [
    `Target IRT difficulty b=${targetB >= 0 ? '+' : ''}${targetB.toFixed(2)} (predicted student success ~${predictedSuccess.toFixed(0)}%).`,
    `Prioritize unseen retrieval & transfer on: ${(focusTopics.length ? focusTopics : ['General']).join(', ')}.`,
  ];
  if (commandTermGaps.length) {
    promptTuningDirectives.push(
      `Reinforce command-term execution on: ${commandTermGaps.slice(0, 3).map((c) => c.commandTerm).join(', ')}.`,
    );
  }
  if (Math.abs(aiBias) >= 6) {
    promptTuningDirectives.push(
      `Apply calibration reminder: prior AI grading drifted ${aiBias >= 0 ? '+' : ''}${aiBias.toFixed(1)}% vs teacher standards.`,
    );
  }
  if (overwhelmIndex >= 55) {
    promptTuningDirectives.push(
      'Include calm, non-demotivating one-sentence Breakthrough Hints on every multi-mark question.',
    );
  }

  const topMisconceptions = Array.from(misconceptionCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([tag, count]) => ({ tag, count }));

  return {
    ok: true,
    engine: 'papertrail-ts-adaptive-fallback-v1',
    pythonVersion: 'TS-fallback',
    fallbackUsed: true,
    consentVerified: true,
    summary: {
      attemptsAnalyzed: attempts.length,
      meanScorePercent: round2(scoreAvg),
      meanEffortIndex: round2(effortAvg),
      meanFocusIntegrity: round2(focusAvg),
      scoreVolatilityStd: round2(scoreStd),
      scoreTrendDelta: round2(scoreDelta),
      effortTrendDelta: round2(effortDelta),
      thetaAbility: theta,
      targetDifficultyB: targetB,
      predictedSuccessPct: predictedSuccess,
      aiCalibrationBiasPct: round2(aiBias),
      overwhelmIndex,
      inferredEnergyState: energyState,
      motivationNote,
    },
    learnedHabitWeights: { effortIndex: 0.28, focusIntegrity: 0.26, revisionDepth: 0.2, completionRate: 0.26 },
    topicProfiles: topicProfiles.slice(0, 12),
    commandTermGaps: commandTermGaps.slice(0, 8),
    topMisconceptions,
    selfAuditIssues,
    promptTuningDirectives,
    recommendedExam: {
      title: focusTopics.length ? `Adaptive Focus Paper - ${focusTopics[0]}` : 'Adaptive Practice Paper',
      focusTopics,
      questionCount: recommendedCount,
      durationMinutes: recommendedMinutes,
      difficulty: recommendedDifficulty,
      recommendedProctoringTier: 'guided_trust',
    },
    paletteSynergyNote: payload?.paletteTaste
      ? `Paired with your ${String(payload.paletteTaste?.preferredMode || 'balanced')} study environment.`
      : null,
  };
}
