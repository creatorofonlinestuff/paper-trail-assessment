import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGdinaProfile,
  buildMasteryProfile,
  generateSevenDayPlan,
  masteryStatus,
  observationsFromPublishedResults,
  type SkillObservation,
} from './diagnosticStudyPlan.ts';

const NOW = Date.parse('2026-05-01T09:00:00Z');

const skills: SkillObservation[] = [
  {
    skillId: 'stoichiometry:calculate',
    strand: 'Stoichiometry',
    commandTerm: 'calculate',
    pKnown: 0.22,
    lastPracticedHoursAgo: 96,
    attempts: 3,
    correct: 0,
  },
  {
    skillId: 'cell-transport:explain',
    strand: 'Cell transport',
    commandTerm: 'explain',
    pKnown: 0.9,
    lastPracticedHoursAgo: 2,
    attempts: 5,
    correct: 5,
  },
  {
    skillId: 'genetics:justify',
    strand: 'Genetics',
    commandTerm: 'justify',
    pKnown: 0.5,
    lastPracticedHoursAgo: 30,
    attempts: 2,
    correct: 1,
  },
];

test('mastery profile blends BKT retention and G-DINA, weakest first, without raw parameter names', () => {
  const profile = buildMasteryProfile(skills, NOW);
  assert.equal(profile.length, 3);
  assert.equal(profile[0].skillId, 'stoichiometry:calculate');
  assert.equal(profile[profile.length - 1].skillId, 'cell-transport:explain');
  assert.equal(profile[profile.length - 1].status, 'secure');
  assert.ok(profile[0].forgettingRisk > 0);
  assert.ok(profile[0].priority > profile[profile.length - 1].priority);
  for (const item of profile) {
    assert.ok(item.blendedMastery >= 0 && item.blendedMastery <= 1);
    assert.doesNotMatch(item.rationale, /pKnown|pSlip|pGuess|gdina/i);
  }
  assert.equal(masteryStatus(0.95), 'secure');
  assert.equal(masteryStatus(0.1), 'not_yet');
});

test('G-DINA profile is guarded when the paper is too thin and finite when it is usable', () => {
  const thin = buildGdinaProfile([
    { id: 'q1', commandTerm: 'explain', criterionNames: ['Analysis'], correct: true },
    { id: 'q2', commandTerm: 'explain', criterionNames: ['Analysis'], correct: false },
  ]);
  assert.equal(thin.used, false);
  assert.match(thin.note, /Not enough graded items/);

  const rich = buildGdinaProfile(
    Array.from({ length: 8 }, (_, index) => ({
      id: `q${index + 1}`,
      commandTerm: index % 2 ? 'explain' : 'calculate',
      criterionNames: index % 3 ? ['Analysis'] : ['Analysis', 'Knowledge'],
      correct: index % 3 !== 0,
    })),
  );
  assert.ok(rich.attributes.length >= 2);
  for (const value of Object.values(rich.mastery)) {
    assert.ok(Number.isFinite(value) && value >= 0 && value <= 1);
  }
});

test('the 7-day plan is deterministic, capped per day, spaced and restful at the end', () => {
  const input = { studentId: 'student_1', subject: 'Biology', nowMs: NOW, skills, targetDrillsPerDay: 3 };
  const plan = generateSevenDayPlan(input);
  assert.equal(plan.days.length, 7);
  assert.ok(plan.totalDrills > 0);
  for (const day of plan.days) {
    assert.ok(day.drills.length <= 3, `day ${day.day} is capped`);
    assert.equal(day.minutes, day.drills.reduce((sum, drill) => sum + drill.minutes, 0));
  }
  assert.ok(plan.days[6].drills.length <= 1, 'day 7 is a light rest day');
  const repeats = plan.days.flatMap((day) => day.drills).filter((drill) => drill.kind === 'spaced_review');
  assert.ok(repeats.length >= 1, 'at least one spaced review is scheduled');
  for (const drill of repeats) {
    assert.ok(drill.day >= 3, 'spaced review never lands on the first two days');
  }
  const again = generateSevenDayPlan(input);
  assert.deepEqual(again, plan);
  assert.doesNotMatch(plan.summary, /pKnown|tau|decayExponent|G-DINA posterior/);
  assert.match(plan.calculatedNote, /continuous-time Bayesian knowledge estimate/);
});

test('published results become grouped skill observations with honest elapsed time', () => {
  const observations = observationsFromPublishedResults(
    [
      {
        id: 'q1',
        marks: 6,
        marks_awarded: 3,
        criteria: [{ name: 'Analysis' }],
        bloom_level: 'explain',
      },
      {
        id: 'q2',
        marks: 4,
        marks_awarded: 4,
        criteria: [{ name: 'Analysis' }],
        bloom_level: 'explain',
      },
      { id: 'q3', marks: 2, correct: false, bloom_level: 'calculate', criteria: [{ name: 'Knowledge' }] },
      { id: 'q4', marks: 0, prompt: 'Section divider' },
    ],
    { submittedAtMs: NOW - 48 * 3_600_000, nowMs: NOW },
  );
  const analysis = observations.find((item) => item.skillId === 'analysis:explain')!;
  assert.equal(analysis.attempts, 2);
  assert.equal(analysis.correct, 2);
  assert.ok(analysis.pKnown > 0.5 && analysis.pKnown < 0.9);
  assert.ok((analysis.lastPracticedHoursAgo || 0) >= 72);
  assert.equal(observations.some((item) => item.strand === 'General' && item.commandTerm === 'respond'), false);
});

test('an empty diagnostic still returns a calm maintenance plan', () => {
  const plan = generateSevenDayPlan({ studentId: 's', subject: 'Maths', nowMs: NOW, skills: [] });
  assert.equal(plan.days.length, 7);
  assert.equal(plan.totalDrills, 0);
  assert.match(plan.headline, /maintenance/i);
});
