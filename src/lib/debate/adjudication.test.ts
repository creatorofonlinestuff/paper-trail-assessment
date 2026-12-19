import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DEBATE_RUBRIC,
  bandForPercentage,
  buildBallot,
  clampScore,
  scoreSpeech,
  speakerPointsFromPercentage,
} from './adjudication.ts';
import { addFlowNode, createFlowSheet } from './flowSheet.ts';

function score(overrides: Record<string, unknown> = {}) {
  return {
    speechId: 'bp-pm',
    speaker: 'Ada',
    teamId: 'og',
    matter: 30,
    manner: 30,
    method: 15,
    ...overrides,
  } as any;
}

test('clamps rubric scores into range', () => {
  assert.equal(clampScore(120, 40), 40);
  assert.equal(clampScore(-3, 40), 0);
  assert.equal(clampScore('12.34', 40), 12.3);
  assert.equal(clampScore('nope', 40), 0);
});

test('scores speeches into percentage, band and speaker points', () => {
  const result = scoreSpeech(score(), DEFAULT_DEBATE_RUBRIC);
  assert.equal(result.total, 75);
  assert.equal(result.percentage, 75);
  assert.equal(result.band, 'strong');
  assert.equal(result.speakerPoints, 90);

  const clamped = scoreSpeech(score({ matter: 90, manner: -5, method: 25 }));
  assert.equal(clamped.matter, 40);
  assert.equal(clamped.manner, 0);
  assert.equal(clamped.method, 20);
});

test('speaker points map 0-100% onto 60-100', () => {
  assert.equal(speakerPointsFromPercentage(0), 60);
  assert.equal(speakerPointsFromPercentage(50), 80);
  assert.equal(speakerPointsFromPercentage(100), 100);
  assert.equal(bandForPercentage(90), 'excellent');
  assert.equal(bandForPercentage(35), 'needs_work');
});

test('ballots aggregate team totals and pick a winner', () => {
  const ballot = buildBallot({
    roundId: 'round-1',
    formatId: 'bp',
    scores: [
      score({ speechId: 'bp-pm', teamId: 'og', matter: 32, manner: 30, method: 16 }),
      score({ speechId: 'bp-dpm', teamId: 'og', speaker: 'Ben', matter: 28, manner: 28, method: 14 }),
      score({ speechId: 'bp-lo', teamId: 'oo', speaker: 'Cy', matter: 26, manner: 26, method: 12 }),
    ],
  });
  assert.equal(ballot.scores.length, 3);
  assert.equal(ballot.teamTotals.og.speeches, 2);
  assert.equal(ballot.teamTotals.og.average, 74);
  assert.equal(ballot.winnerTeamId, 'og');
  assert.match(ballot.winnerReason, /og leads/);
  assert.equal(ballot.verdict.speakerPoints.length, 3);
});

test('ties produce no winner', () => {
  const ballot = buildBallot({
    roundId: 'round-1',
    formatId: 'bp',
    scores: [
      score({ speechId: 'a', teamId: 'og' }),
      score({ speechId: 'b', teamId: 'oo' }),
    ],
  });
  assert.equal(ballot.winnerTeamId, null);
  assert.match(ballot.winnerReason, /level/);
});

test('the chair verdict credits dropped arguments to the claiming side', () => {
  let sheet = createFlowSheet('round-1');
  const { sheet: withClaim, node } = addFlowNode(sheet, {
    speechId: 'bp-pm',
    speechOrder: 1,
    teamId: 'og',
    side: 'proposition',
    kind: 'claim',
    text: 'International AI regulation is necessary.',
  });
  sheet = withClaim;
  const ballot = buildBallot({
    roundId: 'round-1',
    formatId: 'bp',
    scores: [score({ speechId: 'bp-pm', teamId: 'og' })],
    flow: sheet,
  });
  const clash = ballot.verdict.clashes[0];
  assert.equal(clash.claimId, node.id);
  assert.equal(clash.status, 'dropped');
  assert.equal(clash.winnerSide, 'proposition');
  assert.match(clash.explanation, /Dropped argument/);
  assert.match(ballot.verdict.summary, /dropped argument/i);
});

test('answered clashes are weighed and explicit weighing is detected', () => {
  let sheet = createFlowSheet('round-1');
  const { sheet: withClaim, node } = addFlowNode(sheet, {
    speechId: 'bp-pm',
    speechOrder: 1,
    teamId: 'og',
    side: 'proposition',
    kind: 'claim',
    text: 'Regulation protects students.',
  });
  const impact = addFlowNode(withClaim, {
    speechId: 'bp-pm',
    speechOrder: 1,
    teamId: 'og',
    side: 'proposition',
    kind: 'impact',
    text: 'Millions of students are safer.',
    parentId: node.id,
  });
  const weigh = addFlowNode(impact.sheet, {
    speechId: 'bp-pm',
    speechOrder: 1,
    teamId: 'og',
    side: 'proposition',
    kind: 'weigh',
    text: 'Probability of harm is high even if magnitude is debated.',
    parentId: node.id,
  });
  const rebuttal = addFlowNode(weigh.sheet, {
    speechId: 'bp-lo',
    speechOrder: 2,
    teamId: 'oo',
    side: 'opposition',
    kind: 'rebuttal',
    text: 'Regulation is slow.',
    targetId: node.id,
  });

  const ballot = buildBallot({
    roundId: 'round-1',
    formatId: 'bp',
    scores: [score({ speechId: 'bp-pm', teamId: 'og' }), score({ speechId: 'bp-lo', teamId: 'oo', speaker: 'Cy' })],
    flow: rebuttal.sheet,
  });
  const clash = ballot.verdict.clashes[0];
  assert.equal(clash.status, 'answered');
  assert.equal(clash.weighing, 'probability');
  assert.equal(clash.winnerSide, 'proposition');
  assert.ok(clash.impactScore > clash.rebuttalScore);
});

test('a round without a flow sheet still produces a verdict', () => {
  const ballot = buildBallot({ roundId: 'r', formatId: 'bp', scores: [score()] });
  assert.equal(ballot.verdict.clashes.length, 0);
  assert.match(ballot.verdict.summary, /No flow sheet/);
});
