import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCoachDigest } from './coachDigest';
import type { MistakeBankEntry } from './learningLoopEngine';

let mistakeSeq = 0;

function mistake(overrides: Partial<MistakeBankEntry> = {}): MistakeBankEntry {
  mistakeSeq += 1;
  return {
    id: `m-${mistakeSeq}`,
    subject: 'Biology',
    assessmentTitle: 'Cells test',
    label: 'Q1',
    topicOrStandard: 'Cell transport',
    promptPreview: 'Explain osmosis.',
    lostMarksNote: 'Forgot the water potential gradient.',
    practiced: false,
    savedAt: '2026-01-01T10:00:00.000Z',
    ...overrides,
  };
}

test('a brand-new student gets a calm starting point, not fake insight', () => {
  const digest = buildCoachDigest();
  assert.equal(digest.headline, 'Your first paper will start the picture.');
  assert.equal(digest.strength, null);
  assert.equal(digest.blindSpot, null);
  assert.equal(digest.nextStep.action, 'join_code');
  assert.equal(digest.tone, 'steady');
  assert.match(digest.privacy, /never with classmates/i);
});

test('an in-progress attempt becomes the next step', () => {
  const digest = buildCoachDigest({
    attempts: [
      {
        id: 'attempt-1',
        status: 'in_progress',
        assessment: { title: 'Physics Midterm', code: 'PHY7' },
      },
    ],
  });
  assert.equal(digest.nextStep.action, 'open_attempt');
  assert.equal(digest.nextStep.assessmentCode, 'PHY7');
  assert.equal(digest.nextStep.attemptId, 'attempt-1');
  assert.match(digest.nextStep.title, /Physics Midterm/);
  assert.equal(digest.headline, 'You have work in progress.');
});

test('recurring unpracticed mistakes become a named blind spot', () => {
  const digest = buildCoachDigest({
    mistakeBank: [
      mistake({ id: 'a', topicOrStandard: 'Cell transport', savedAt: '2026-01-01T10:00:00.000Z' }),
      mistake({ id: 'b', topicOrStandard: 'Cell transport', savedAt: '2026-02-01T10:00:00.000Z', lostMarksNote: 'Confused diffusion with osmosis.' }),
      mistake({ id: 'c', topicOrStandard: 'Cell transport', practiced: true, savedAt: '2026-03-01T10:00:00.000Z' }),
      mistake({ id: 'd', topicOrStandard: 'Enzymes', savedAt: '2026-03-02T10:00:00.000Z' }),
    ],
  });
  assert.ok(digest.blindSpot);
  assert.equal(digest.blindSpot!.topic, 'Cell transport');
  assert.equal(digest.blindSpot!.occurrences, 3);
  assert.equal(digest.blindSpot!.unpracticed, 2);
  assert.match(digest.blindSpot!.title, /keep losing marks/i);
  assert.equal(digest.nextStep.action, 'practice_topic');
  assert.equal(digest.nextStep.topic, 'Cell transport');
  assert.equal(digest.tone, 'focus');
});

test('mistakes that were all cleared are not reported as a blind spot', () => {
  const digest = buildCoachDigest({
    mistakeBank: [
      mistake({ id: 'a', practiced: true }),
      mistake({ id: 'b', practiced: true }),
    ],
  });
  assert.equal(digest.blindSpot, null);
  assert.equal(digest.nextStep.action, 'open_mistakes');
});

test('a rising skill becomes the strength line', () => {
  const digest = buildCoachDigest({
    skills: [
      {
        id: 's1',
        name: 'Graph interpretation',
        level: 'Confident',
        trend: 'up',
        evidenceCount: 3,
        standardMet: true,
        nextMove: 'Try one unfamiliar graph next.',
      },
    ],
  });
  assert.ok(digest.strength);
  assert.match(digest.strength!.title, /Graph interpretation is moving up/);
  assert.match(digest.strength!.detail, /Confident/);
  assert.equal(digest.tone, 'celebrate');
});

test('a strong published result is the fallback strength without peer comparison', () => {
  const digest = buildCoachDigest({
    attempts: [
      {
        id: 'a1',
        status: 'submitted',
        total_score: 18,
        total_marks: 20,
        assessment: { title: 'Chemistry Check', results_published: true },
      },
    ],
  });
  assert.ok(digest.strength);
  assert.match(digest.strength!.title, /reasoning held up/i);
  const serialized = JSON.stringify(digest);
  assert.doesNotMatch(serialized, /\brank(ing|ed)?\b|\bpercentile\b|\bclass average\b/i);
});

test('published feedback is the next step when nothing is active or weak', () => {
  const digest = buildCoachDigest({
    attempts: [
      {
        id: 'a1',
        status: 'submitted',
        total_score: 8,
        total_marks: 20,
        assessment: { title: 'History Essay', results_published: true },
      },
    ],
  });
  assert.equal(digest.nextStep.action, 'review_feedback');
  assert.match(digest.nextStep.detail, /History Essay/);
});

test('the digest is deterministic and never mutates its inputs', () => {
  const attempts = [{ id: 'a', status: 'joined', assessment: { title: 'T', code: 'C1' } }];
  const bank = [mistake({ id: 'm1' })];
  const beforeAttempts = JSON.stringify(attempts);
  const beforeBank = JSON.stringify(bank);
  const first = buildCoachDigest({ attempts, mistakeBank: bank });
  const second = buildCoachDigest({ attempts, mistakeBank: bank });
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(attempts), beforeAttempts);
  assert.equal(JSON.stringify(bank), beforeBank);
});
