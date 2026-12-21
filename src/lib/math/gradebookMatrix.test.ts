import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGradebookMatrix,
  emptyGradebook,
  gradebookCells,
  gradebookMark,
  gradebookRows,
  gradebookSummary,
  mergeGradebookMatrices,
  parseGradebookWire,
  serializeGradebook,
} from './gradebookMatrix';

const criteria = ['A', 'B', 'C', 'D'];
const students = [
  { id: 's1', scores: { A: 4, B: 0, C: 2, D: null } },
  { id: 's2', scores: { A: 3, C: 5 } },
  { id: 's3', scores: { B: 6 } },
];

test('gradebook CSR round-trips marks and drops empty cells', () => {
  const matrix = buildGradebookMatrix(students, criteria);
  assert.deepEqual(matrix.rowIds, ['s1', 's2', 's3']);
  assert.deepEqual(matrix.colIds, criteria);
  assert.equal(matrix.values.length, 5);
  assert.equal(gradebookMark(matrix, 's1', 'A'), 4);
  assert.equal(gradebookMark(matrix, 's1', 'B'), 0);
  assert.equal(gradebookMark(matrix, 's2', 'C'), 5);
  assert.equal(gradebookMark(matrix, 's3', 'A'), 0);
  assert.equal(gradebookMark(matrix, 'missing', 'A'), 0);
  assert.deepEqual(gradebookCells(matrix).length, 5);
});

test('gradebook rows and summary aggregate per student and criterion', () => {
  const matrix = buildGradebookMatrix(students, criteria);
  const rows = gradebookRows(matrix);
  assert.deepEqual(rows.map((row) => row.studentId), ['s1', 's2', 's3']);
  assert.deepEqual(rows[0], { studentId: 's1', scores: { A: 4, C: 2 }, total: 6, returned: 2 });
  assert.deepEqual(rows[2], { studentId: 's3', scores: { B: 6 }, total: 6, returned: 1 });

  const summary = gradebookSummary(matrix);
  assert.equal(summary.students, 3);
  assert.equal(summary.criteria, 4);
  assert.equal(summary.nonZeros, 5);
  assert.equal(summary.completion, Number((5 / 12).toFixed(4)));
  assert.equal(summary.classAverage, Number((20 / 3).toFixed(4)));
  assert.deepEqual(summary.perCriterionAverage, { A: 3.5, B: 6, C: 3.5 });
  assert.deepEqual(summary.perStudentTotal, { s1: 6, s2: 8, s3: 6 });
});

test('partial gradebook pages merge without dropping existing cells', () => {
  const base = buildGradebookMatrix(students, criteria);
  const patch = buildGradebookMatrix(
    [
      { id: 's2', scores: { A: 9 } },
      { id: 's4', scores: { D: 1 } },
    ],
    criteria,
  );
  const merged = mergeGradebookMatrices(base, patch);
  assert.equal(gradebookMark(merged, 's1', 'A'), 4);
  assert.equal(gradebookMark(merged, 's2', 'A'), 9);
  assert.equal(gradebookMark(merged, 's2', 'C'), 5);
  assert.equal(gradebookMark(merged, 's4', 'D'), 1);
  assert.equal(merged.rows, 4);
});

test('corrupt gradebook payloads degrade to an empty matrix with issues', () => {
  const empty = parseGradebookWire(null);
  assert.equal(empty.ok, false);
  assert.equal(empty.matrix.rows, 0);
  assert.ok(empty.issues.length);

  const corrupt = parseGradebookWire('{"v":1,"encoding":"csr","rows":2}');
  assert.equal(corrupt.ok, false);
  assert.equal(corrupt.matrix.rows, 0);
  assert.match(corrupt.issues[0], /could not be read/);

  const valid = serializeGradebook(buildGradebookMatrix(students, criteria));
  const parsed = parseGradebookWire(valid);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.issues, []);
  assert.equal(gradebookMark(parsed.matrix, 's2', 'C'), 5);
  assert.ok(parsed.stats.reductionPercent > 0);
});

test('an empty gradebook is valid and serializes', () => {
  const matrix = emptyGradebook();
  assert.equal(matrix.rows, 0);
  assert.equal(matrix.cols, 0);
  assert.deepEqual(gradebookRows(matrix), []);
  assert.equal(gradebookSummary(matrix).classAverage, 0);
  assert.equal(parseGradebookWire(serializeGradebook(matrix)).ok, true);
});
