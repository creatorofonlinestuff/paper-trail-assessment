import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOneGoStimulusPrompt,
  parseSavedPromptLibrary,
  parseStimulusData,
  recommendStructures,
  savePromptStructure,
  toEditorialTableMarkdown,
  validateStimulusDraft,
  type SavedPromptStructure,
  type StimulusDraft,
} from './stimulusStudio.ts';

test('CSV, JSON and markdown tables normalize into editorial tables', () => {
  const csv = parseStimulusData('Trial,Force (N),Extension (mm)\n1,2.0,4\n2,"3,5",7', 'csv');
  assert.deepEqual(csv.table.columns, ['Trial', 'Force (N)', 'Extension (mm)']);
  assert.deepEqual(csv.table.rows[1], ['2', '3,5', '7']);

  const json = parseStimulusData('[{"year":2024,"rate":3.2},{"year":2025,"rate":3.8,"note":"est"}]', 'json');
  assert.deepEqual(json.table.columns, ['year', 'rate', 'note']);
  assert.deepEqual(json.table.rows[1], ['2025', '3.8', 'est']);

  const uneven = parseStimulusData('a,b\n1\n2,3,4', 'csv');
  assert.equal(uneven.errors.some((error) => /different number/.test(error)), true);
  assert.deepEqual(uneven.table.rows[0], ['1', '']);

  const markdown = toEditorialTableMarkdown({ columns: ['Source', 'Value'], rows: [['A | B', '12']] });
  assert.match(markdown, /\| Source \| Value \|/);
  assert.match(markdown, /A \\\| B/);
});

test('stimulus validation enforces provenance, datasets and real video sources', () => {
  const source: StimulusDraft = { kind: 'primary_source', title: 'Extract', content: 'A short passage with enough words to analyse in class.' };
  const validated = validateStimulusDraft(source);
  assert.equal(validated.ok, true);
  assert.ok(validated.warnings.some((warning) => /provenance/.test(warning)));
  assert.ok(validated.warnings.some((warning) => /author/.test(warning)));

  const emptyTable = validateStimulusDraft({ kind: 'data_table', title: 'Data', content: '' });
  assert.equal(emptyTable.ok, false);

  const fakeVideo = validateStimulusDraft({
    kind: 'primary_source',
    title: 'Talk',
    content: 'Transcript of the talk.',
    videoUrl: 'https://example.com/watch?v=abc',
  });
  assert.equal(fakeVideo.ok, false);
  assert.ok(fakeVideo.errors.some((error) => /YouTube/.test(error)));

  const thumbnailOnly = validateStimulusDraft({
    kind: 'primary_source',
    title: 'Talk',
    content: 'Transcript of the talk.',
    videoThumbnailUrl: 'https://i.ytimg.com/vi/x/hqdefault.jpg',
  });
  assert.equal(thumbnailOnly.ok, false);

  const realVideo = validateStimulusDraft({
    kind: 'primary_source',
    title: 'Talk',
    content: 'Transcript of the talk.',
    videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    videoThumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
    videoAttribution: 'Creator name',
  });
  assert.equal(realVideo.ok, true);
});

test('one-go generation asks for stimulus and linked questions in a single pass with mark rules', () => {
  const prompt = buildOneGoStimulusPrompt({
    subject: 'Physics',
    curriculum: 'IB DP',
    topic: 'Circular motion',
    kind: 'lab_setup',
    marks: 24,
    questionCount: 4,
    includeVideo: true,
  });
  assert.match(prompt.user, /in ONE pass/i);
  assert.match(prompt.user, /stimuli section/i);
  assert.match(prompt.user, /2 marks listening \+ 2 marks reading/i);
  assert.match(prompt.user, /justification/i);
  assert.match(prompt.user, /real resolvable YouTube URL/i);
  assert.match(prompt.user, /Physics/);
  assert.doesNotMatch(prompt.user, /sk-[a-zA-Z0-9]/);
  assert.equal(prompt.promptKey, 'question_nuance');
});

const baseEntry = {
  subject: 'Biology',
  curriculum: 'IB DP',
  paperLabel: 'Paper 2',
  promptTemplate: 'Cell transport with data analysis',
  sections: [{ title: 'A', questionTypes: ['data_analysis', 'short'], marks: 20 }],
};

test('the saved library dedupes by subject/curriculum/paper and preserves usage', () => {
  const first = savePromptStructure([], baseEntry, 1000);
  assert.equal(first.length, 1);
  assert.equal(first[0].totalMarks, 20);
  const used = [{ ...first[0], usageCount: 7 }];
  const second = savePromptStructure(used, { ...baseEntry, promptTemplate: 'Updated template' }, 2000);
  assert.equal(second.length, 1);
  assert.equal(second[0].usageCount, 7);
  assert.equal(second[0].promptTemplate, 'Updated template');
  assert.equal(second[0].updatedAtMs, 2000);
});

test('recommendations rank same subject and curriculum above a generic structure', () => {
  const library: SavedPromptStructure[] = [
    { id: 'a', subject: 'Economics', curriculum: 'IB DP', paperLabel: 'Data response', promptTemplate: 'Inflation', sections: [], totalMarks: 20, updatedAtMs: 1, usageCount: 1 },
    { id: 'b', subject: 'Biology', curriculum: 'IB DP', paperLabel: 'Paper 2', promptTemplate: 'Genetics', sections: [], totalMarks: 50, updatedAtMs: 2, usageCount: 2 },
    { id: 'c', subject: 'Biology', curriculum: 'IGCSE', paperLabel: 'Paper 4', promptTemplate: 'Osmosis', sections: [], totalMarks: 40, updatedAtMs: 3, usageCount: 0 },
  ];
  const ranked = recommendStructures(library, { subject: 'Biology', curriculum: 'IB DP', topic: 'genetics' });
  assert.equal(ranked[0].entry.id, 'b');
  assert.ok(ranked[0].score > ranked[1].score);
  assert.ok(ranked[0].reasons.some((reason) => /Same subject/.test(reason)));

  const empty = recommendStructures([], { subject: 'Chemistry' });
  assert.deepEqual(empty, []);
});

test('saved libraries parse defensively', () => {
  assert.deepEqual(parseSavedPromptLibrary('not json'), []);
  const parsed = parseSavedPromptLibrary(
    JSON.stringify([
      { paperLabel: 'Paper 1', subject: 'History', sections: [{ title: 'Source', marks: 15 }], totalMarks: 15 },
      { nope: true },
    ]),
  );
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].subject, 'History');
  assert.equal(parsed[0].sections[0].marks, 15);
});
