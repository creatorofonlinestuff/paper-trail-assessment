import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInstantStudyAsset,
  buildStudyVaultNudge,
  classifyNoteSource,
  resourceSubjectLabel,
} from './studyVault';

const NOW = new Date(2026, 4, 10, 19, 0, 0);
const at = (daysAgo: number, hour = 18) =>
  new Date(2026, 4, 10 - daysAgo, hour, 0, 0).toISOString();

test('classifyNoteSource separates school, tuition, self and unknown notes', () => {
  assert.equal(classifyNoteSource({ title: 'Tuition handout', tags: ['coaching'] }), 'tuition');
  assert.equal(classifyNoteSource({ title: 'School class notes' }), 'school');
  assert.equal(classifyNoteSource({ title: 'My revision notes', tags: ['self'] }), 'self');
  assert.equal(classifyNoteSource({ title: 'IMG_2041.jpg' }), 'unknown');
  assert.equal(classifyNoteSource({ title: 'Tuition class', tags: ['school'] }), 'tuition');
});

test('an empty vault invites the first upload instead of shaming the student', () => {
  const nudge = buildStudyVaultNudge({ now: NOW, resources: [] });
  assert.equal(nudge.kind, 'first_upload');
  assert.equal(nudge.action, 'upload_note');
  assert.equal(nudge.uploadsToday, 0);
  assert.match(nudge.title, /one messy page/i);
});

test('the evening nudge stays qualitative and never invents statistics', () => {
  const nudge = buildStudyVaultNudge({
    now: NOW,
    resources: [{ id: 'old', title: 'Old notes', created_at: at(5) }],
  });
  assert.equal(nudge.kind, 'daily_upload');
  assert.equal(nudge.uploadsToday, 0);
  assert.match(nudge.body, /5 seconds/i);
  assert.doesNotMatch(nudge.body, /\d+\s?%/);
  assert.doesNotMatch(nudge.body, /100%|80%/);
});

test('an upload today flips the nudge to a calm completion state', () => {
  const nudge = buildStudyVaultNudge({
    now: NOW,
    resources: [
      { id: '1', title: 'Kinematics', subject: 'Physics', created_at: at(0) },
      { id: '2', title: 'Cells', subject: 'Biology', created_at: at(0) },
    ],
  });
  assert.equal(nudge.kind, 'post_upload');
  assert.equal(nudge.uploadsToday, 2);
  assert.deepEqual(nudge.subjectsToday, ['Biology', 'Physics']);
  assert.equal(nudge.action, 'review_today');
});

test('school plus tuition on the same day is celebrated as a merge', () => {
  const nudge = buildStudyVaultNudge({
    now: NOW,
    resources: [
      { id: '1', title: 'School class notes', subject: 'Chemistry', created_at: at(0) },
      { id: '2', title: 'Tuition coaching notes', subject: 'Chemistry', created_at: at(0) },
    ],
  });
  assert.equal(nudge.kind, 'merge');
  assert.equal(nudge.split.school, 1);
  assert.equal(nudge.split.tuition, 1);
  assert.equal(nudge.tone, 'celebrate');
});

test('a three-day streak is detected and named', () => {
  const nudge = buildStudyVaultNudge({
    now: NOW,
    resources: [
      { id: '1', title: 'Today', created_at: at(0) },
      { id: '2', title: 'Yesterday', created_at: at(1) },
      { id: '3', title: 'Two days ago', created_at: at(2) },
      { id: '4', title: 'Old', created_at: at(9) },
    ],
  });
  assert.equal(nudge.streakDays, 3);
  assert.equal(nudge.kind, 'streak');
  assert.match(nudge.title, /3-day/);
  assert.equal(nudge.uploadsThisWeek, 3);
});

test('resources without a valid date do not count toward today or the streak', () => {
  const nudge = buildStudyVaultNudge({
    now: NOW,
    resources: [{ id: '1', title: 'No timestamp' }],
  });
  assert.equal(nudge.uploadsToday, 0);
  assert.equal(nudge.streakDays, 0);
  assert.equal(nudge.kind, 'daily_upload');
});

test('resourceSubjectLabel falls back through subject label, subject and tags', () => {
  assert.equal(resourceSubjectLabel({ subjectLabel: 'Physics HL' }), 'Physics HL');
  assert.equal(resourceSubjectLabel({ subject: 'Biology' }), 'Biology');
  assert.equal(resourceSubjectLabel({ tags: ['Chemistry'] }), 'Chemistry');
  assert.equal(resourceSubjectLabel({}), 'General');
});

test('a text upload gets a real summary, definition card and two self-check questions', () => {
  const text =
    'Osmosis is the movement of water across a semi-permeable membrane from high to low water potential. ' +
    'The rate depends on the concentration gradient and temperature. ' +
    'A 0.3 mol dm-3 solution produced a 12% change in mass in the potato cores. ' +
    'Always state the direction of water movement in your answer.';
  const asset = buildInstantStudyAsset({ title: 'Cell transport', text, subject: 'Biology', tags: ['school'] });
  assert.equal(asset.hasText, true);
  assert.equal(asset.source, 'school');
  assert.ok(asset.summaryBullets.length >= 1 && asset.summaryBullets.length <= 3);
  assert.equal(asset.likelyQuestions.length, 2);
  assert.equal(asset.cheatCard.term, 'Osmosis');
  assert.match(asset.cheatCard.definition, /semi-permeable membrane/);
  assert.ok(asset.likelyQuestions.some((question) => /What is Osmosis\?/.test(question)));
  assert.match(asset.filedUnder, /Biology → Cell transport → School notes/);
});

test('a photo without extracted text gets honest recall prompts instead of fake content', () => {
  const asset = buildInstantStudyAsset({ title: 'IMG_2041.jpg', subject: 'History', tags: ['tuition'] });
  assert.equal(asset.hasText, false);
  assert.equal(asset.source, 'tuition');
  assert.ok(asset.summaryBullets.some((line) => /saved permanently/i.test(line)));
  assert.ok(asset.summaryBullets.some((line) => /write 3 things you remember/i.test(line)));
  assert.equal(asset.likelyQuestions.length, 2);
  assert.match(asset.filedUnder, /History → IMG_2041.jpg → Tuition notes/);
});

test('badge seeds are deterministic and change with the note content', () => {
  const first = buildInstantStudyAsset({ title: 'Kinematics', text: 'Speed is distance over time.', subject: 'Physics' });
  const same = buildInstantStudyAsset({ title: 'Kinematics', text: 'Speed is distance over time.', subject: 'Physics' });
  const different = buildInstantStudyAsset({ title: 'Kinematics', text: 'Acceleration is change in velocity over time.', subject: 'Physics' });
  assert.equal(first.badgeSeed, same.badgeSeed);
  assert.notEqual(first.badgeSeed, different.badgeSeed);
  assert.match(first.badgeSeed, /^physics-kinematics-/);
});
