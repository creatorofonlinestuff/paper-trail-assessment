import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSubjectTree,
  collectSubjectDescendantIds,
  computeCriteriaTargetTotal,
  computeDynamicStructureTotals,
  createDefaultCriterionTargets,
  createInitialDynamicSections,
  filterResourcesByHierarchy,
  formatSubjectBreadcrumb,
  getSubSubjects,
  getSubjectAncestry,
  getTopicsForParent,
  materializeDynamicStructureQuestions,
  resizeCriterionTargets,
  resizeSectionDrafts,
  resizeSectionQuestions,
  syncQuestionTotalAcrossSections,
  updateCriterionTarget,
  updateDynamicQuestionSlot,
  type SubjectEntity,
} from './subjectHierarchy';

const sampleSubjects: SubjectEntity[] = [
  { id: 'subj-sci', name: 'Sciences', parent_id: null, node_level: 'subject', sort_order: 1 },
  { id: 'sub-bio', name: 'Biology', parent_id: 'subj-sci', node_level: 'sub_subject', sort_order: 1 },
  { id: 'sub-chem', name: 'Chemistry', parent_id: 'subj-sci', node_level: 'sub_subject', sort_order: 2 },
  { id: 'top-photo', name: 'Photosynthesis', parent_id: 'sub-bio', node_level: 'topic', sort_order: 1 },
  { id: 'top-gen', name: 'Genetics', parent_id: 'sub-bio', node_level: 'topic', sort_order: 2 },
  { id: 'top-kinetics', name: 'Reaction Kinetics', parent_id: 'sub-chem', node_level: 'topic', sort_order: 1 },
  { id: 'subj-math', name: 'Mathematics', parent_id: null, node_level: 'subject', sort_order: 2 },
];

test('buildSubjectTree constructs nested 3-level hierarchy with breadcrumbs', () => {
  const tree = buildSubjectTree(sampleSubjects);
  assert.equal(tree.length, 2);
  assert.equal(tree[0].name, 'Sciences');
  assert.equal(tree[0].resolvedLevel, 'subject');
  assert.equal(tree[0].children.length, 2);
  assert.equal(tree[0].children[0].name, 'Biology');
  assert.equal(tree[0].children[0].resolvedLevel, 'sub_subject');
  assert.equal(tree[0].children[0].children.length, 2);
  assert.equal(tree[0].children[0].children[0].name, 'Photosynthesis');
  assert.equal(tree[0].children[0].children[0].resolvedLevel, 'topic');
  assert.equal(
    tree[0].children[0].children[0].breadcrumb,
    'Sciences › Biology › Photosynthesis',
  );
});

test('collectSubjectDescendantIds and ancestry helpers resolve full subtrees safely', () => {
  const sciTree = collectSubjectDescendantIds(sampleSubjects, 'subj-sci');
  assert.deepEqual(sciTree.sort(), [
    'sub-bio',
    'sub-chem',
    'subj-sci',
    'top-gen',
    'top-kinetics',
    'top-photo',
  ]);
  const bioAncestry = getSubjectAncestry(sampleSubjects, 'top-gen');
  assert.equal(bioAncestry.subjectId, 'subj-sci');
  assert.equal(bioAncestry.subSubjectId, 'sub-bio');
  assert.equal(bioAncestry.topicId, 'top-gen');
  assert.equal(bioAncestry.breadcrumb, 'Sciences › Biology › Genetics');
  assert.equal(getSubSubjects(sampleSubjects, 'subj-sci').length, 2);
  assert.equal(getTopicsForParent(sampleSubjects, 'subj-sci', 'sub-bio').length, 2);
  assert.equal(
    formatSubjectBreadcrumb(sampleSubjects, {
      subjectId: 'subj-sci',
      subSubjectId: 'sub-chem',
      topicId: 'top-kinetics',
    }),
    'Sciences › Chemistry › Reaction Kinetics',
  );
});

test('filterResourcesByHierarchy filters directly and via parent folders across all 3 levels', () => {
  const folders = [
    { id: 'f-bio', subject_id: 'subj-sci', sub_subject_id: 'sub-bio', topic_id: 'top-photo' },
    { id: 'f-chem', subject_id: 'subj-sci', sub_subject_id: 'sub-chem', topic_id: null },
  ];
  const resources = [
    { id: 'r1', folder_id: 'f-bio', subject_id: 'subj-sci', sub_subject_id: 'sub-bio', topic_id: 'top-photo' },
    { id: 'r2', folder_id: null, subject_id: 'subj-sci', sub_subject_id: 'sub-bio', topic_id: 'top-gen' },
    { id: 'r3', folder_id: 'f-chem', subject_id: 'subj-sci', sub_subject_id: 'sub-chem', topic_id: 'top-kinetics' },
    { id: 'r4', folder_id: null, subject_id: 'subj-math', sub_subject_id: null, topic_id: null },
  ];

  assert.deepEqual(
    filterResourcesByHierarchy(resources, folders, sampleSubjects, { subjectId: 'subj-sci' }).map((r) => r.id),
    ['r1', 'r2', 'r3'],
  );
  assert.deepEqual(
    filterResourcesByHierarchy(resources, folders, sampleSubjects, {
      subjectId: 'subj-sci',
      subSubjectId: 'sub-bio',
    }).map((r) => r.id),
    ['r1', 'r2'],
  );
  assert.deepEqual(
    filterResourcesByHierarchy(resources, folders, sampleSubjects, {
      subjectId: 'subj-sci',
      subSubjectId: 'sub-bio',
      topicId: 'top-gen',
    }).map((r) => r.id),
    ['r2'],
  );
});

test('dynamic section and question resizing generates labeled rows and computes accurate mark totals', () => {
  let sections = createInitialDynamicSections(2, 2);
  assert.equal(sections.length, 2);
  assert.equal(sections[0].questions[0].label, '1.1');
  assert.equal(sections[1].questions[1].label, '2.2');

  sections = resizeSectionDrafts(sections, 3, 2);
  assert.equal(sections.length, 3);
  assert.equal(sections[2].title, 'Section C');
  assert.equal(sections[2].questions[0].label, '3.1');

  sections = resizeSectionQuestions(sections, 0, 4);
  assert.equal(sections[0].questions.length, 4);
  assert.equal(sections[0].questions[3].label, '1.4');

  sections = updateDynamicQuestionSlot(sections, 0, 1, {
    promptHint: 'Compare light-dependent and light-independent stages.',
    marks: 6,
  });

  const totals = computeDynamicStructureTotals(sections);
  assert.equal(totals.sectionCount, 3);
  assert.equal(totals.totalQuestions, 8);
  assert.equal(totals.sectionTotals[0].marks, 12);
  assert.equal(totals.totalMarks, 28);

  const synced = syncQuestionTotalAcrossSections(sections, 11);
  assert.equal(computeDynamicStructureTotals(synced).totalQuestions, 11);

  const materialized = materializeDynamicStructureQuestions(sections);
  assert.equal(materialized.filter((item) => item.question_type === 'section').length, 3);
  assert.equal(materialized.filter((item) => item.question_type !== 'section').length, 8);
  assert.equal(materialized[2].marks, 6);
  assert.match(materialized[2].prompt, /light-dependent/);
});

test('unlimited dynamic builder scales cleanly beyond 20 sections, 50 per section, and 100 total questions', () => {
  let large = createInitialDynamicSections(22, 2);
  assert.equal(large.length, 22);
  assert.equal(large[21].questions[0].label, '22.1');

  large = resizeSectionQuestions(large, 0, 55);
  assert.equal(large[0].questions.length, 55);
  assert.equal(large[0].questions[54].label, '1.55');

  const synced120 = syncQuestionTotalAcrossSections(createInitialDynamicSections(4, 5), 120);
  const totals = computeDynamicStructureTotals(synced120);
  assert.equal(totals.totalQuestions, 120);
});

test('customizable criterion targets support any count, board defaults, points-only zero mode, and custom point totals', () => {
  let crits = createDefaultCriterionTargets(3, 'Cambridge');
  assert.equal(crits.length, 3);
  assert.equal(computeCriteriaTargetTotal(crits), 30);

  crits = resizeCriterionTargets(crits, 5, 'IB');
  assert.equal(crits.length, 5);
  crits = updateCriterionTarget(crits, 0, { name: 'Proof Rigor', maxMarks: 14.5 });
  assert.equal(crits[0].name, 'Proof Rigor');
  assert.equal(crits[0].maxMarks, 14.5);

  const empty = resizeCriterionTargets(crits, 0, 'CBSE');
  assert.equal(empty.length, 0);
  assert.equal(computeCriteriaTargetTotal(empty), 0);
});

