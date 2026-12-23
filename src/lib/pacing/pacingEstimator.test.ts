import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOARD_PACING_PROFILES,
  COMMAND_TERM_FACTORS,
  FIGURE_INSPECTION_MINUTES,
  commandTermTier,
  detectCommandTerm,
  estimateAssessmentPacing,
  pacingStatusLabel,
  resolvePacingBoard,
  type PacingQuestionInput,
} from './pacingEstimator.ts';
import { comparePaperPacing, diffPacingEstimates } from './translationPacingDiff.ts';

const question = (overrides: Partial<PacingQuestionInput> = {}): PacingQuestionInput => ({
  questionId: 'q1',
  label: '1',
  prompt: 'Describe the trend shown in the figure.',
  marks: 4,
  questionType: 'short',
  ...overrides,
});

test('every board has a usable pacing profile', () => {
  for (const [id, profile] of Object.entries(BOARD_PACING_PROFILES)) {
    assert.equal(profile.id, id);
    assert.ok(profile.minPerMark > 0.5 && profile.minPerMark < 3, id);
    assert.ok(profile.mcqMinPerQuestion > 0.5, id);
    assert.ok(profile.readingWpm >= 120 && profile.readingWpm <= 260, id);
    assert.ok(profile.standardWindowsMinutes.length >= 3, id);
  }
  assert.equal(resolvePacingBoard('IB', 'MYP 4–5'), 'ib_myp');
  assert.equal(resolvePacingBoard('IB', 'IB DP HL'), 'ib_dp');
  assert.equal(resolvePacingBoard('Cambridge', 'IGCSE'), 'igcse');
  assert.equal(resolvePacingBoard('Cambridge', 'AS & A-Level'), 'a_level');
  assert.equal(resolvePacingBoard('CBSE', 'Class 12'), 'cbse');
  assert.equal(resolvePacingBoard('Universal'), 'universal');
});

test('command terms map to four cognitive tiers', () => {
  assert.equal(detectCommandTerm('State the function of the valve.').tier, 1);
  assert.equal(detectCommandTerm('Calculate the rate of reaction.').tier, 2);
  assert.equal(detectCommandTerm('Explain why the rate increased.').tier, 3);
  assert.equal(detectCommandTerm('Evaluate the validity of the conclusion.').tier, 4);
  assert.equal(detectCommandTerm('Do something unusual.').tier, 2);
  assert.equal(commandTermTier('JUSTIFY'), 4);
  assert.ok(COMMAND_TERM_FACTORS[4] > COMMAND_TERM_FACTORS[3]);
  assert.ok(COMMAND_TERM_FACTORS[3] > COMMAND_TERM_FACTORS[2]);
  assert.ok(COMMAND_TERM_FACTORS[2] > COMMAND_TERM_FACTORS[1]);
});

test('estimation is deterministic and never negative', () => {
  const paper = [
    question({ questionId: 'a', marks: 6, prompt: 'Explain the mechanism.' }),
    question({ questionId: 'b', marks: 2, prompt: 'State one observation.' }),
    question({ questionId: 'c', marks: 0, questionType: 'section', prompt: 'Section A' }),
  ];
  const first = estimateAssessmentPacing(paper, { board: 'IB', programme: 'MYP 4–5' });
  const second = estimateAssessmentPacing(paper, { board: 'IB', programme: 'MYP 4–5' });
  assert.deepEqual(first, second);
  assert.equal(first.perQuestion.length, 2, 'sections carry no pacing weight');
  for (const entry of first.perQuestion) {
    assert.ok(entry.estimatedMinutes > 0);
    assert.ok(entry.difficultyScore >= 1 && entry.difficultyScore <= 10);
  }
  assert.ok(first.totalEstimatedMinutes > 0);
  assert.equal(first.totalEstimatedMinutes * 2, Math.round(first.totalEstimatedMinutes * 2));
});

test('a Tier 4 command term plus a figure costs more than Tier 1 recall', () => {
  const recall = estimateAssessmentPacing([question({ marks: 6, prompt: 'State two facts.' })], {
    board: 'AP',
  }).perQuestion[0];
  const evaluate = estimateAssessmentPacing(
    [question({ marks: 6, prompt: 'Evaluate the two models.', figureKind: 'data_chart' })],
    { board: 'AP' },
  ).perQuestion[0];
  assert.ok(evaluate.estimatedMinutes > recall.estimatedMinutes, `${evaluate.estimatedMinutes} > ${recall.estimatedMinutes}`);
  assert.equal(evaluate.commandTier, 4);
  assert.equal(evaluate.breakdown.figureInspectionTime, FIGURE_INSPECTION_MINUTES.data_chart);
  assert.ok(evaluate.difficultyScore > recall.difficultyScore);
});

test('MCQs use the per-question norm instead of the written minutes-per-mark', () => {
  const mcq = estimateAssessmentPacing(
    [question({ marks: 1, questionType: 'multiple_choice', options: ['A', 'B', 'C', 'D'], prompt: 'Describe the correct option.' })],
    { board: 'Cambridge', programme: 'IGCSE' },
  ).perQuestion[0];
  const written = estimateAssessmentPacing([question({ marks: 1, prompt: 'Describe osmosis.' })], {
    board: 'Cambridge',
    programme: 'IGCSE',
  }).perQuestion[0];
  assert.ok(mcq.estimatedMinutes < written.estimatedMinutes);
});

test('reading and rubric overheads are itemised and additive', () => {
  const longSource = 'word '.repeat(600);
  const withSource = estimateAssessmentPacing([question({ source: longSource, marks: 4 })], { board: 'IB' }).perQuestion[0];
  const withoutSource = estimateAssessmentPacing([question({ source: '', marks: 4 })], { board: 'IB' }).perQuestion[0];
  assert.ok(withSource.breakdown.stimulusReadingTime > withoutSource.breakdown.stimulusReadingTime + 2);

  const rubric = [
    { code: 'M1', maxMarks: 1, dependsOn: [] },
    { code: 'A1', maxMarks: 1, dependsOn: ['M1'] },
    { code: 'ECF1', maxMarks: 1, dependsOn: ['A1'] },
  ];
  const withRubric = estimateAssessmentPacing([question({ marks: 3, rubricPoints: rubric })], { board: 'IB' }).perQuestion[0];
  const withoutRubric = estimateAssessmentPacing([question({ marks: 3, rubricPoints: [] })], { board: 'IB' }).perQuestion[0];
  assert.equal(withRubric.breakdown.rubricStepOverhead, 0.5);
  assert.ok(withRubric.estimatedMinutes > withoutRubric.estimatedMinutes);
});

test('declared duration drives the pacing status', () => {
  const paper = [question({ marks: 20, prompt: 'Explain and evaluate the data.' })];
  const balancedBase = estimateAssessmentPacing(paper, { board: 'IB' });
  const balanced = estimateAssessmentPacing(paper, {
    board: 'IB',
    declaredDurationMinutes: balancedBase.totalEstimatedMinutes,
  });
  assert.equal(balanced.pacingStatus, 'balanced');
  assert.equal(pacingStatusLabel('balanced'), 'Balanced');

  const tight = estimateAssessmentPacing(paper, {
    board: 'IB',
    declaredDurationMinutes: Math.max(1, balancedBase.totalEstimatedMinutes * 0.5),
  });
  assert.equal(tight.pacingStatus, 'under_allocated');

  const roomy = estimateAssessmentPacing(paper, {
    board: 'IB',
    declaredDurationMinutes: balancedBase.totalEstimatedMinutes * 3,
  });
  assert.equal(roomy.pacingStatus, 'over_allocated');

  assert.equal(
    balanced.recommendedExamDurationMinutes,
    Math.ceil((balanced.totalEstimatedMinutes * 1.1) / 5) * 5,
  );
});

test('bottleneck and fatigue curve follow the heaviest questions', () => {
  const report = estimateAssessmentPacing(
    [
      question({ questionId: 'light', label: '1', marks: 1, prompt: 'State one value.' }),
      question({ questionId: 'heavy', label: '2', marks: 24, prompt: 'Evaluate, justify and synthesise a model.', figureKind: 'annotated_infographic', source: 'word '.repeat(500) }),
    ],
    { board: 'IB', programme: 'IB DP HL' },
  );
  assert.equal(report.perQuestion.find((entry) => entry.questionId === 'heavy')?.bottleneckFlag, true);
  assert.equal(report.perQuestion.find((entry) => entry.questionId === 'light')?.bottleneckFlag, false);
  assert.equal(report.cognitiveFatigueCurve.length, 2);
  assert.ok(
    report.cognitiveFatigueCurve[1].cumulativeMinutes > report.cognitiveFatigueCurve[0].cumulativeMinutes,
  );
  assert.ok(report.drivers[0].startsWith('2:'));
  assert.ok(report.minutesPerMark > 0);
  assert.ok(report.difficultyIndex >= 1 && report.difficultyIndex <= 10);
});

test('translation diff reports time, difficulty, window fit and auto-fit', () => {
  const sourceQuestions = [
    question({ questionId: 't1', label: '1', marks: 8, prompt: 'Evaluate the two models using the data.', figureKind: 'data_chart' }),
    question({ questionId: 't2', label: '2', marks: 4, prompt: 'Calculate the gradient.' }),
  ];
  const targetQuestions = [
    question({ questionId: 't1', label: '1', marks: 8, prompt: 'State two differences between the models.', figureKind: 'technical_diagram' }),
    question({ questionId: 't2', label: '2', marks: 4, prompt: 'Determine the gradient.' }),
  ];
  const diff = comparePaperPacing(sourceQuestions, targetQuestions, {
    sourceBoard: 'IB',
    sourceProgramme: 'MYP 4–5',
    targetBoard: 'Cambridge',
    targetProgramme: 'IGCSE',
    autoFitDurationMinutes: 20,
  });
  assert.ok(diff.deltaMinutes < 0, 'IGCSE should be faster than MYP for the same paper');
  assert.ok(diff.deltaPct < 0);
  assert.ok(diff.targetBoardStandardWindow != null);
  assert.equal(typeof diff.fitsTargetWindow, 'boolean');
  assert.ok(diff.questionShifts.length >= 1);
  assert.ok(diff.questionShifts[0].driver.length > 0);
  assert.ok(diff.autoFit);
  assert.ok(diff.autoFit!.suggestedMarkTrim >= 0);
  assert.match(diff.summary, /IB MYP .* -> IGCSE/);
});

test('an under-allocated translation is flagged against its target window', () => {
  const source = estimateAssessmentPacing([question({ marks: 30, prompt: 'Evaluate and justify.' })], { board: 'CBSE' });
  const target = estimateAssessmentPacing([question({ marks: 60, prompt: 'Evaluate, justify and synthesise.', figureKind: 'comparison_matrix' })], {
    board: 'AP',
  });
  const diff = diffPacingEstimates(source, target, { autoFitDurationMinutes: 30 });
  assert.ok(diff.deltaMinutes > 0);
  assert.equal(diff.underAllocated, target.pacingStatus === 'under_allocated');
  assert.equal(diff.fitsTargetWindow, target.totalEstimatedMinutes <= (diff.targetBoardStandardWindow ?? Infinity));
  assert.equal(diff.autoFit!.excessMinutes > 0, true);
});
