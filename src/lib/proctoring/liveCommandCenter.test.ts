import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHeatmap,
  buildIntegrityAlerts,
  buildLiveCommandCenter,
  buildRosterRows,
  grantTimeExtension,
  heatLevel,
  initialsOf,
  median,
  medianAbsoluteDeviation,
  type LiveAttemptInput,
  type LiveCommandCenterInput,
} from './liveCommandCenter.ts';

const questions = [
  { id: 'q1', label: '1' },
  { id: 'q2', label: '2' },
  { id: 'q3', label: '3' },
  { id: 'q4', label: '4' },
];

const NOW = 10_000_000;

function attempt(overrides: Partial<LiveAttemptInput> & { id: string }): LiveAttemptInput {
  return {
    studentId: `student_${overrides.id}`,
    studentName: 'Avery Chen',
    status: 'in_progress',
    startedAtMs: NOW - 30 * 60_000,
    lastActivityMs: NOW - 60_000,
    secondsRemaining: 1800,
    extraMinutes: 0,
    proctorLocked: false,
    focusLossCount: 0,
    responses: [],
    ...overrides,
  };
}

function input(attempts: LiveAttemptInput[], extra: Partial<LiveCommandCenterInput> = {}): LiveCommandCenterInput {
  return { attempts, questions, nowMs: NOW, totalDurationMinutes: 60, ...extra };
}

test('descriptive stats stay deterministic', () => {
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([]), 0);
  assert.equal(medianAbsoluteDeviation([10, 10, 10]), 0);
  assert.equal(initialsOf('Avery Chen'), 'AC');
  assert.equal(initialsOf('Rao'), 'RA');
  assert.equal(initialsOf(''), 'S');
  assert.equal(heatLevel(0.1), 'low');
  assert.equal(heatLevel(0.4), 'medium');
  assert.equal(heatLevel(0.9), 'high');
});

test('roster computes pacing, flags and the next question without exposing formulas', () => {
  const rows = buildRosterRows(
    input([
      attempt({
        id: 'a1',
        studentName: 'Avery Chen',
        responses: [
          { questionId: 'q1', answered: true },
          { questionId: 'q2', answered: true },
        ],
        secondsRemaining: 120,
        focusLossCount: 2,
        extraMinutes: 5,
      }),
      attempt({ id: 'a2', studentName: 'Bilal Osman', responses: [] }),
      attempt({ id: 'a3', studentName: 'Cora Diaz', status: 'submitted', submittedAtMs: NOW - 1000, responses: [] }),
    ]),
  );
  const a1 = rows.find((row) => row.attemptId === 'a1')!;
  assert.equal(a1.initials, 'AC');
  assert.equal(a1.completionPercent, 50);
  assert.equal(a1.expectedPercent, 50);
  assert.equal(a1.pacingLabel, 'On pace');
  assert.equal(a1.currentQuestionLabel, '3');
  assert.ok(a1.flags.includes('time_low'));
  assert.ok(a1.flags.includes('focus_losses'));
  assert.ok(a1.flags.includes('extension'));

  const a2 = rows.find((row) => row.attemptId === 'a2')!;
  assert.equal(a2.pacingLabel, 'Behind');
  assert.equal(a2.pacingDelta, -50);

  const a3 = rows.find((row) => row.attemptId === 'a3')!;
  assert.ok(a3.flags.includes('submitted'));
  assert.equal(a3.pacingLabel, 'Handed in');
  assert.equal(rows[rows.length - 1].attemptId, 'a3');
});

test('error spikes are anonymised and only fire with enough graded responses', () => {
  const responses = (wrong: boolean) => ({ questionId: 'q1', answered: true, correct: !wrong, secondsSpent: 90 });
  const attempts = [
    attempt({ id: 'a1', responses: [responses(true)] }),
    attempt({ id: 'a2', responses: [responses(true)] }),
    attempt({ id: 'a3', responses: [responses(true)] }),
    attempt({ id: 'a4', responses: [responses(true)] }),
    attempt({ id: 'a5', responses: [responses(false)] }),
    attempt({ id: 'a6', responses: [{ questionId: 'q2', answered: true, correct: true, secondsSpent: 40 }] }),
  ];
  const { heatmap, errorSpikes } = buildHeatmap(input(attempts));
  const q1 = heatmap.find((cell) => cell.questionId === 'q1')!;
  assert.equal(q1.errorRate, 80);
  assert.equal(q1.spike, true);
  assert.equal(q1.medianSeconds, 90);
  assert.doesNotMatch(q1.anonymizedNote, /Avery|Chen|student_/);
  assert.equal(errorSpikes.length, 1);
  assert.equal(errorSpikes[0].severity, 'critical');
  assert.equal(errorSpikes[0].studentsAffected, 4);
  assert.doesNotMatch(errorSpikes[0].anonymizedNote, /Avery|Chen/);
});

test('Hawkes focus clusters and Wasserstein pacing drift raise readable alerts', () => {
  const clustered = [0, 50, 100, 150, 200].map((offset) => ({
    attemptId: 'a1',
    eventType: 'focus_loss',
    createdAtMs: NOW - 20_000 + offset,
  }));
  const alerts = buildIntegrityAlerts(
    input(
      [
        attempt({
          id: 'a1',
          studentName: 'Avery Chen',
          focusLossCount: 6,
          responses: [
            { questionId: 'q1', answered: true, secondsSpent: 400 },
            { questionId: 'q2', answered: true, secondsSpent: 420 },
            { questionId: 'q3', answered: true, secondsSpent: 440 },
          ],
        }),
        attempt({ id: 'a2', responses: [{ questionId: 'q1', answered: true, secondsSpent: 60 }] }),
        attempt({ id: 'a3', responses: [{ questionId: 'q1', answered: true, secondsSpent: 70 }] }),
        attempt({ id: 'a4', responses: [{ questionId: 'q1', answered: true, secondsSpent: 80 }] }),
      ],
      { proctorEvents: clustered, responseTimeBaselineSeconds: [60, 70, 80] },
    ),
  );
  const kinds = alerts.map((alert) => alert.kind);
  assert.ok(kinds.includes('pacing_outlier'));
  assert.ok(kinds.includes('paste_or_blur_burst'));
  assert.ok(kinds.includes('focus_cluster'));
  for (const alert of alerts) {
    assert.match(alert.evidence, /\d/);
    assert.ok(alert.recommendation.length > 10);
    assert.doesNotMatch(alert.anonymousSummary, /Avery|Chen/);
  }
});

test('the assembled model exposes a pulse and no raw fit parameters', () => {
  const model = buildLiveCommandCenter(
    input([
      attempt({ id: 'a1', responses: [{ questionId: 'q1', answered: true, correct: true, secondsSpent: 30 }] }),
      attempt({ id: 'a2', status: 'submitted', submittedAtMs: NOW - 5000, responses: [] }),
    ]),
  );
  assert.equal(model.roster.length, 2);
  assert.equal(model.heatmap.length, 4);
  assert.equal(model.pulse.active, 1);
  assert.equal(model.pulse.submitted, 1);
  assert.equal(model.generatedAtMs, NOW);
  assert.doesNotMatch(JSON.stringify(model), /"mu"|"alpha"|"beta"|branchingRatio/);
});

test('time extensions allow only +5m/+10m, require a reason, cap at 30m and stop after hand-in', () => {
  const live = { id: 'a1', status: 'in_progress', extraMinutes: 0, submittedAtMs: undefined };
  const granted = grantTimeExtension(live, 5, 'Ms. Rao', 'Asthma break', NOW);
  assert.equal(granted.ok, true);
  assert.equal(granted.grant?.minutes, 5);
  assert.match(String(granted.grant?.fingerprint), /^[0-9a-f]{8}$/);

  assert.equal(grantTimeExtension(live, 3, 'Ms. Rao', 'Too small', NOW).ok, false);
  assert.equal(grantTimeExtension(live, 5, 'Ms. Rao', 'no', NOW).ok, false);
  assert.equal(grantTimeExtension({ ...live, extraMinutes: 25 }, 10, 'Ms. Rao', 'Cap test', NOW).ok, false);
  assert.equal(grantTimeExtension({ ...live, status: 'submitted' }, 5, 'Ms. Rao', 'Late', NOW).ok, false);

  const first = grantTimeExtension(live, 10, 'Ms. Rao', 'Migraine pause', NOW);
  const second = grantTimeExtension({ ...live, extraMinutes: 10 }, 10, 'Ms. Rao', 'Second pause', NOW + 1);
  assert.equal(first.ok && second.ok, true);
  assert.notEqual(first.grant?.fingerprint, second.grant?.fingerprint);
});
