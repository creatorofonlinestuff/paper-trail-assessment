import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyEffortQuadrant,
  computeAdaptiveQuestionWeights,
  computeEffortMicroMetrics,
  computePaperRigorReport,
  countReasoningMarkers,
  detectHighEffortLowPerformanceTopics,
  evaluateAdaptiveProfile,
  irtMasteryProbability,
  normalizeCompositeWeights,
  percentToTheta,
  recommendNextDifficulty,
  structureRawPaperLocally,
} from './adaptiveEffortEngine';

test('normalizeCompositeWeights normalizes mastery/effort and micro-weights to 1.0', () => {
  const norm = normalizeCompositeWeights({
    masteryWeight: 3,
    effortWeight: 1,
    micro: {
      timeEfficiency: 2,
      revisionDepth: 2,
      evidenceDensity: 4,
      focusIntegrity: 1,
      persistence: 1,
    },
    recencyLambda: 1.5, // clamped to 0.95
  });
  assert.ok(Math.abs(norm.masteryWeight - 0.75) < 1e-6);
  assert.ok(Math.abs(norm.effortWeight - 0.25) < 1e-6);
  const mSum =
    norm.micro.timeEfficiency +
    norm.micro.interactionRate +
    norm.micro.blockDwell +
    norm.micro.revisionDepth +
    norm.micro.evidenceDensity +
    norm.micro.focusIntegrity +
    norm.micro.persistence;
  assert.ok(Math.abs(mSum - 1) < 1e-6);
  assert.equal(norm.recencyLambda, 0.95);
});

test('computeEffortMicroMetrics flags rapid guessing and rewards sustained genuine effort', () => {
  const rapidGuess = computeEffortMicroMetrics({
    id: 'a1',
    label: 'Quiz 1',
    scorePercent: 30,
    activeMinutes: 2,
    expectedMinutes: 30,
    revisionCount: 0,
    responseWordCount: 18,
    totalMarks: 20,
    reasoningMarkerCount: 0,
    focusLossCount: 5,
    focusAwaySeconds: 90,
    answeredQuestions: 3,
    totalQuestions: 6,
  });
  assert.equal(rapidGuess.rapidGuessFlag, true);
  assert.ok(rapidGuess.effortIndex < 40, `Expected low effortIndex, got ${rapidGuess.effortIndex}`);

  const highEffort = computeEffortMicroMetrics({
    id: 'a2',
    label: 'Quiz 2',
    scorePercent: 62,
    activeMinutes: 28,
    expectedMinutes: 30,
    revisionCount: 14,
    responseWordCount: 310,
    totalMarks: 20,
    reasoningMarkerCount: 12,
    focusLossCount: 1,
    focusLossPardoned: 1,
    focusAwaySeconds: 0,
    answeredQuestions: 6,
    totalQuestions: 6,
    hardQuestionsAttempted: 2,
    hardQuestionsTotal: 2,
    retryDeltaPercent: 12,
  });
  assert.equal(highEffort.rapidGuessFlag, false);
  assert.ok(highEffort.effortIndex >= 85, `Expected high effortIndex, got ${highEffort.effortIndex}`);
});

test('classifyEffortQuadrant distinguishes all four actionable quadrants', () => {
  assert.equal(classifyEffortQuadrant(84, 80).id, 'breakthrough_mastery');
  assert.equal(classifyEffortQuadrant(88, 42).id, 'coasting_underchallenged');
  assert.equal(classifyEffortQuadrant(54, 78).id, 'high_effort_growth');
  assert.equal(classifyEffortQuadrant(41, 35).id, 'disengaged_risk');
});

test('IRT probability and next-difficulty recommendation calibrate near ZPD (~72%)', () => {
  const theta = percentToTheta(70);
  const rec = recommendNextDifficulty(theta, 70, 0.72);
  const prob = irtMasteryProbability(theta, rec.difficultyB);
  assert.ok(prob >= 0.65 && prob <= 0.79, `Expected prob near 0.72, got ${prob}`);

  const stretch = recommendNextDifficulty(percentToTheta(92), 90);
  assert.ok(stretch.tier === 'Toughest' || stretch.tier === 'Crusher');
});

test('evaluateAdaptiveProfile weights recent & higher-stakes attempts more strongly and detects positive trend', () => {
  const profile = evaluateAdaptiveProfile([
    {
      id: '1',
      label: 'FA 1',
      scorePercent: 48,
      stakes: 'FA',
      bloomLevel: 'Remember',
      timestampMs: 1000,
      activeMinutes: 10,
      expectedMinutes: 20,
      revisionCount: 1,
      responseWordCount: 60,
      totalMarks: 10,
      focusLossCount: 2,
      focusAwaySeconds: 45,
      answeredQuestions: 4,
      totalQuestions: 5,
    },
    {
      id: '2',
      label: 'SA 1',
      scorePercent: 84,
      stakes: 'SA',
      bloomLevel: 'Evaluate',
      timestampMs: 2000,
      activeMinutes: 38,
      expectedMinutes: 40,
      revisionCount: 12,
      responseWordCount: 280,
      totalMarks: 20,
      reasoningMarkerCount: 10,
      focusLossCount: 0,
      focusAwaySeconds: 0,
      answeredQuestions: 5,
      totalQuestions: 5,
    },
  ]);
  assert.ok(profile.ewmaMastery > 70, `Expected EWMA mastery > 70, got ${profile.ewmaMastery}`);
  assert.ok(profile.masteryTrendDelta > 30);
  assert.ok(profile.effortTrendDelta > 15);
  assert.equal(profile.evaluatedAttempts.length, 2);
});

test('countReasoningMarkers detects connectives, equations, and S.I. units', () => {
  const count = countReasoningMarkers(
    'Because the velocity reaches $v = 12 m/s$, therefore the kinetic energy increases; however friction opposes motion.',
  );
  assert.ok(count >= 4, `Expected >= 4 markers, got ${count}`);
});

test('computePaperRigorReport scores rigorous papers higher than shallow recall papers', () => {
  const shallow = computePaperRigorReport([
    { question_type: 'short', prompt: 'State the capital.', marks: 1, bloom_level: 'Remember', answer_key: '' },
    { question_type: 'short', prompt: 'List two colors.', marks: 1, bloom_level: 'Remember', answer_key: '' },
  ]);
  const elite = computePaperRigorReport([
    {
      question_type: 'long',
      prompt: 'Evaluate the validity of the data in Source A and justify your conclusion.',
      source: 'Empirical table measuring coastal erosion from 1995 to 2025 across 4 stations.',
      marks: 8,
      bloom_level: 'Evaluate',
      answer_key: 'Award M1 for trend quantification, A1 for anomaly identification, E2 for balanced critique.',
    },
    {
      question_type: 'long',
      prompt: 'Derive the equilibrium expression and prove the limiting case.',
      image_data_url: 'data:image/png;base64,abc',
      marks: 6,
      bloom_level: 'Analyse',
      answer_key: 'Step 1: state conservation law. Step 2: differentiate and set to zero.',
    },
    {
      question_type: 'short',
      prompt: 'Outline two assumptions and contrast their impact.',
      marks: 4,
      bloom_level: 'Create',
      answer_key: 'Assumption 1 (closed system), Assumption 2 (constant temperature) with comparative link.',
    },
  ]);
  assert.ok(elite.rigorScore > shallow.rigorScore + 40);
  assert.equal(elite.higherOrderShare, 100);
});

test('structureRawPaperLocally cleanly separates Instructions, Text, Sections, and Questions', () => {
  const raw = `IB Biology Paper 2
Instructions: Answer all questions in Section A. Show all working and units.
Section A: Enzyme Kinetics
Text: Catalase breaks down hydrogen peroxide into water and oxygen gas. Temperature shifts reaction velocity.
1. Define the term active site. [2 marks]
2. Evaluate how pH changes affect enzyme denaturation. [6 marks]
3. Which molecule is the substrate? [1 mark]
A. Water
B. Oxygen
C. Hydrogen peroxide
D. Catalase`;

  const parsed = structureRawPaperLocally(raw, { subject: 'Biology', criteriaNames: ['Criterion A'] });
  assert.equal(parsed.title, 'IB Biology Paper 2');
  assert.ok(parsed.items.some((it) => it.block_category === 'instruction'));
  assert.ok(parsed.items.some((it) => it.block_category === 'section'));
  assert.ok(parsed.items.some((it) => it.block_category === 'text'));
  const qs = parsed.items.filter((it) => it.block_category === 'question');
  assert.equal(qs.length, 3);
  assert.equal(qs[0].marks, 2);
  assert.equal(qs[1].marks, 6);
  assert.equal(qs[2].question_type, 'multiple_choice');
  assert.equal(qs[2].options.length, 4);
});

test('computeEffortMicroMetrics incorporates interactionsPerMin and per-question block dwell balance', () => {
  const balanced = computeEffortMicroMetrics({
    id: 'blk-1',
    label: 'Block Paper',
    scorePercent: 76,
    activeMinutes: 30,
    expectedMinutes: 30,
    interactionsPerMin: 9.5,
    questionBlocks: [
      { questionId: 'q1', label: '1', topic: 'Kinetics', marks: 4, dwellSeconds: 480, targetSeconds: 480, interactions: 72 },
      { questionId: 'q2', label: '2', topic: 'Equilibrium', marks: 6, dwellSeconds: 700, targetSeconds: 720, interactions: 95 },
    ],
    revisionCount: 8,
    responseWordCount: 160,
    totalMarks: 10,
    focusLossCount: 0,
    focusAwaySeconds: 0,
    answeredQuestions: 2,
    totalQuestions: 2,
  });
  assert.equal(balanced.interactionsPerMin, 9.5);
  assert.equal(balanced.rushedBlockCount, 0);
  assert.ok(balanced.interactionRate >= 90);
  assert.ok(balanced.blockDwell >= 90);

  const rushed = computeEffortMicroMetrics({
    id: 'blk-2',
    label: 'Rushed Paper',
    scorePercent: 30,
    activeMinutes: 4,
    expectedMinutes: 30,
    interactionsPerMin: 0.8,
    questionBlocks: [
      { questionId: 'q1', label: '1', topic: 'Kinetics', marks: 4, dwellSeconds: 40, targetSeconds: 480, interactions: 1 },
      { questionId: 'q2', label: '2', topic: 'Equilibrium', marks: 6, dwellSeconds: 50, targetSeconds: 720, interactions: 1 },
    ],
    revisionCount: 0,
    responseWordCount: 15,
    totalMarks: 10,
    focusLossCount: 2,
    focusAwaySeconds: 60,
    answeredQuestions: 2,
    totalQuestions: 2,
  });
  assert.equal(rushed.rushedBlockCount, 2);
  assert.ok(rushed.blockDwell < 25);
  assert.ok(rushed.interactionRate < 25);
});

test('computeAdaptiveQuestionWeights conserves total marks and cushions high-effort developing topics', () => {
  const result = computeAdaptiveQuestionWeights([
    {
      questionId: 'q1',
      label: '1a',
      topic: 'Stoichiometry',
      subject: 'Chemistry',
      marks: 6,
      dwellSeconds: 600,
      targetSeconds: 540,
      interactions: 80,
      scorePercent: 40,
      historicalTopicMastery: 48,
      bloomLevel: 'Analyse',
    },
    {
      questionId: 'q2',
      label: '1b',
      topic: 'Atomic Structure',
      subject: 'Chemistry',
      marks: 6,
      dwellSeconds: 520,
      targetSeconds: 540,
      interactions: 70,
      scorePercent: 88,
      historicalTopicMastery: 80,
      bloomLevel: 'Evaluate',
    },
  ]);

  assert.equal(result.totalBaseMarks, 12);
  assert.ok(Math.abs(result.totalAdjustedMarks - 12) <= 0.2);
  assert.ok(result.items[0].adjustedWeightMarks < result.items[0].baseMarks);
  assert.ok(result.items[1].adjustedWeightMarks > result.items[1].baseMarks);
  assert.ok(result.adaptiveWeightedPercent > result.rawWeightedPercent);
});

test('detectHighEffortLowPerformanceTopics flags struggling high-effort topics with scaffolded questions', () => {
  const flagged = detectHighEffortLowPerformanceTopics([
    {
      topic: 'Enzyme Kinetics',
      subject: 'Biology',
      effortScore: 86,
      scorePercent: 44,
      dwellSeconds: 520,
      interactionsPerMin: 9.2,
      bloomLevel: 'Evaluate',
      samplePrompt: 'Evaluate how competitive inhibition alters Km and Vmax.',
      marks: 6,
    },
    {
      topic: 'Enzyme Kinetics',
      subject: 'Biology',
      effortScore: 82,
      scorePercent: 50,
      dwellSeconds: 490,
      interactionsPerMin: 8.6,
      bloomLevel: 'Analyse',
      marks: 4,
    },
    {
      topic: 'Cell Membrane',
      subject: 'Biology',
      effortScore: 84,
      scorePercent: 90,
      dwellSeconds: 300,
      interactionsPerMin: 8.0,
      bloomLevel: 'Apply',
      marks: 4,
    },
  ]);

  assert.equal(flagged.length, 1);
  assert.equal(flagged[0].topic, 'Enzyme Kinetics');
  assert.equal(flagged[0].severity, 'high');
  assert.equal(flagged[0].attemptCount, 2);
  assert.ok(flagged[0].scaffoldedQuestions.length >= 2);
  assert.ok(flagged[0].formativeFeedback.includes('Enzyme Kinetics'));
});

test('structureRawPaperLocally extracts YouTube video timestamps, diagram prompts, and nested sub-questions', () => {
  const raw = `ESS Unit 3 Paper
Section A: Energy Flow
Source A: Producers fixed 14,200 kJ of energy.
Video: https://www.youtube.com/watch?v=lnAKICtJIA4 [0:30-2:15] Field clip
[Diagram: Labeled trophic pyramid showing producers and consumers]
1a. Define NPP. [1 mark]
(b) Calculate NPP when respiration is 6,100 kJ. [2 marks]`;

  const parsed = structureRawPaperLocally(raw, { subject: 'ESS' });
  const videoBlock = parsed.items.find((it) => it.youtube_url);
  assert.ok(videoBlock, 'Expected an item with extracted youtube_url');
  assert.equal(videoBlock?.youtube_start, 30);
  assert.equal(videoBlock?.youtube_end, 135);

  const diagBlock = parsed.items.find((it) => it.diagram_prompt);
  assert.ok(diagBlock, 'Expected an item with extracted diagram_prompt');
  assert.ok(diagBlock?.diagram_prompt?.includes('trophic pyramid'));

  const qs = parsed.items.filter((it) => it.block_category === 'question');
  assert.equal(qs.length, 2);
  assert.equal(qs[0].label, '1a');
  assert.equal(qs[0].marks, 1);
  assert.equal(qs[1].label, '1(b)');
  assert.equal(qs[1].marks, 2);
});

test('structureRawPaperLocally supports text-only reading mode without forcing gradable questions', () => {
  const raw = `Literature Reading Booklet
Section A: Primary Extract
1. First numbered stanza of the poem.
2. Second numbered stanza of the poem.`;

  const parsed = structureRawPaperLocally(raw, { subject: 'English', textOnlyMode: true });
  const qs = parsed.items.filter((it) => it.block_category === 'question');
  assert.equal(qs.length, 0);
  assert.ok(parsed.items.some((it) => it.block_category === 'section'));
  assert.ok(parsed.items.some((it) => it.block_category === 'text'));
});


