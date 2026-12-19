import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BP_FORMAT,
  DEBATE_FORMATS,
  MUN_FORMAT,
  PUBLIC_FORUM_FORMAT,
  WSC_FORMAT,
  WSDC_FORMAT,
  bellCuesForSpeech,
  createCustomFormat,
  getDebateFormat,
  normalizeFormatId,
  opposingTeamIds,
  teamById,
} from './formats.ts';

test('every format has well-formed teams and speeches', () => {
  for (const format of DEBATE_FORMATS) {
    assert.ok(format.teams.length >= 2, format.id);
    const teamIds = new Set(format.teams.map((team) => team.id));
    const speechIds = new Set<string>();
    format.speeches.forEach((speech, index) => {
      assert.equal(speech.order, index + 1, `${format.id} speech order`);
      assert.ok(!speechIds.has(speech.id), `duplicate speech ${speech.id}`);
      speechIds.add(speech.id);
      assert.ok(teamIds.has(speech.teamId), `${speech.id} team exists`);
      assert.ok(speech.durationSeconds > 0);
    });
  }
});

test('format presets match their real-world structure', () => {
  assert.equal(WSDC_FORMAT.speeches.length, 8);
  assert.equal(WSDC_FORMAT.speeches[0].durationSeconds, 8 * 60);
  assert.equal(WSDC_FORMAT.speeches[6].kind, 'reply');
  assert.equal(BP_FORMAT.speeches.length, 8);
  assert.deepEqual(BP_FORMAT.teams.map((team) => team.id), ['og', 'oo', 'cg', 'co']);
  assert.equal(PUBLIC_FORUM_FORMAT.speeches.filter((speech) => speech.kind === 'crossfire').length, 3);
  assert.equal(PUBLIC_FORUM_FORMAT.poi.enabled, false);
});

test('bell cues: single at the first minute and one minute left, double at time', () => {
  const eightMinute = bellCuesForSpeech(WSDC_FORMAT.speeches[0]);
  assert.deepEqual(
    eightMinute.map((cue) => [cue.atSeconds, cue.kind]),
    [
      [60, 'single'],
      [420, 'single'],
      [480, 'double'],
    ],
  );

  const twoMinute = bellCuesForSpeech(PUBLIC_FORUM_FORMAT.speeches.find((speech) => speech.durationSeconds === 120)!);
  assert.deepEqual(
    twoMinute.map((cue) => [cue.atSeconds, cue.kind]),
    [
      [60, 'single'],
      [120, 'double'],
    ],
  );
});

test('team helpers resolve teams and opponents', () => {
  assert.equal(teamById(BP_FORMAT, 'og')?.name, 'Opening Government');
  assert.deepEqual(opposingTeamIds(BP_FORMAT, 'og').sort(), ['co', 'oo']);
  assert.deepEqual(opposingTeamIds(BP_FORMAT, 'cg').sort(), ['co', 'oo']);
  assert.equal(teamById(BP_FORMAT, 'nope'), null);
});

test('unknown format ids fall back to British Parliamentary', () => {
  assert.equal(getDebateFormat('unknown').id, 'bp');
});

test('format aliases map free-form labels onto real formats', () => {
  assert.equal(normalizeFormatId('Lok Sabha'), 'indian-parliament');
  assert.equal(normalizeFormatId('MUN'), 'mun');
  assert.equal(normalizeFormatId('British Parliament'), 'bp');
  assert.equal(normalizeFormatId("World Scholar's Cup"), 'wsc');
  assert.equal(normalizeFormatId('WSDC'), 'wsdc');
  assert.equal(normalizeFormatId('Public Forum'), 'public_forum');
  assert.equal(normalizeFormatId(''), 'bp');
  assert.equal(normalizeFormatId('something else'), 'bp');
});

test('the expanded preset list covers school and parliamentary circuits', () => {
  assert.deepEqual(DEBATE_FORMATS.map((item) => item.id), [
    'wsdc',
    'bp',
    'public_forum',
    'wsc',
    'mun',
    'indian-parliament',
    'custom',
  ]);
  assert.equal(getDebateFormat('wsc').speeches.length, 6);
  assert.equal(getDebateFormat('lok sabha').id, 'indian-parliament');
  assert.equal(getDebateFormat('Model United Nations').id, 'mun');
});

test('every format ships an authentic adjudication profile', () => {
  for (const format of DEBATE_FORMATS) {
    assert.ok(format.adjudication.focus.length > 0, format.id);
    assert.ok(format.adjudication.prompt.length > 20, format.id);
    assert.ok(format.adjudication.rubric.matterMax > 0, format.id);
    assert.ok(format.adjudication.rubric.mannerMax > 0, format.id);
    assert.ok(format.adjudication.speakerPointRange.max > format.adjudication.speakerPointRange.min, format.id);
    assert.ok(format.adjudication.poiRule.length > 5, format.id);
    assert.ok(format.adjudication.crossfireRule.length > 5, format.id);
  }
});

test('each format keeps its defining rules', () => {
  assert.equal(WSDC_FORMAT.speeches.filter((speech) => speech.kind === 'reply').length, 2);
  assert.equal(WSDC_FORMAT.speeches.filter((speech) => speech.kind === 'reply').every((speech) => !speech.poiOffered), true);
  assert.equal(BP_FORMAT.teams.length, 4);
  assert.equal(PUBLIC_FORUM_FORMAT.speeches.filter((speech) => speech.kind === 'crossfire').length, 3);
  assert.equal(WSC_FORMAT.poi.enabled, false);
  assert.equal(MUN_FORMAT.poi.enabled, false);
  assert.equal(getDebateFormat('custom').adjudication.model, 'custom');
  assert.equal(normalizeFormatId('school rules'), 'custom');
});

test('createCustomFormat validates and normalizes school rules', () => {
  const format = createCustomFormat({
    id: 'My School Format',
    name: 'My School',
    teams: [
      { id: 'a', name: 'A', shortName: 'a', side: 'proposition' },
      { id: 'b', name: 'B', shortName: 'b', side: 'opposition' },
    ],
    speeches: [
      { label: 'First', teamId: 'a', durationSeconds: 99_999, poiOffered: true },
      { label: 'Second', teamId: 'b', durationSeconds: 10 },
    ],
    prepMinutes: 99,
    adjudication: { rubric: { matterMax: 50, mannerMax: 30, methodMax: 20 } },
  });
  assert.equal(format.id, 'my-school-format');
  assert.equal(format.speeches[0].durationSeconds, 1800);
  assert.equal(format.speeches[1].durationSeconds, 30);
  assert.equal(format.speeches[0].order, 1);
  assert.equal(format.prepMinutes, 60);
  assert.equal(format.poi.enabled, true);
  assert.equal(format.adjudication.rubric.matterMax, 50);

  assert.throws(() => createCustomFormat({ name: 'x', teams: [], speeches: [] }), /two teams/);
  assert.throws(
    () =>
      createCustomFormat({
        name: 'x',
        teams: [
          { id: 'a', name: 'A', shortName: 'A', side: 'proposition' },
          { id: 'b', name: 'B', shortName: 'B', side: 'opposition' },
        ],
        speeches: [{ label: 'x', teamId: 'zzz', durationSeconds: 60 }],
      }),
    /unknown team/,
  );
});
