import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCsr,
  csrStats,
  decodeCsr,
  denseJsonBytes,
  encodeCsr,
  fromCellMap,
  getCell,
  getCellById,
  getStudentRow,
  rowSlice,
  toDense,
  validateCsr,
} from './csrMatrix';

function gradebook() {
  const rowIds = Array.from({ length: 40 }, (_, index) => `student-${index}`);
  const colIds = Array.from({ length: 20 }, (_, index) => `criterion-${index}`);
  const cells = new Map<string, number>();
  for (let row = 0; row < 40; row += 1) {
    cells.set(`${rowIds[row]}|${colIds[row % 20]}`, 4 + (row % 5));
    if (row % 3 === 0) cells.set(`${rowIds[row]}|${colIds[(row + 7) % 20]}`, 2);
  }
  return { rowIds, colIds, cells };
}

test('CSR build drops zeros, sums duplicates and sorts column indices', () => {
  const matrix = buildCsr(
    [
      { row: 0, col: 2, value: 3 },
      { row: 0, col: 0, value: 2 },
      { row: 0, col: 2, value: 4 },
      { row: 1, col: 1, value: 0 },
      { row: 2, col: 3, value: 7 },
    ],
    { rows: 3, cols: 4 },
  );
  assert.deepEqual(matrix.values, [2, 7, 7]);
  assert.deepEqual(matrix.colIndices, [0, 2, 3]);
  assert.deepEqual(matrix.rowPtr, [0, 2, 2, 3]);
  assert.deepEqual(validateCsr(matrix), []);
  assert.deepEqual(matrix.rowIds, ['r0', 'r1', 'r2']);
  assert.deepEqual(matrix.colIds, ['c0', 'c1', 'c2', 'c3']);
});

test('CSR rejects coordinates outside the declared shape', () => {
  assert.throws(() => buildCsr([{ row: 3, col: 0, value: 1 }], { rows: 2, cols: 2 }), /outside/);
  assert.throws(() => buildCsr([{ row: 0, col: -1, value: 1 }], { rows: 2, cols: 2 }), /outside/);
});

test('CSR row slices are descriptors over the same backing arrays', () => {
  const { rowIds, colIds, cells } = gradebook();
  const matrix = fromCellMap(cells, rowIds, colIds);
  const slice = rowSlice(matrix, 0);
  assert.equal(slice.rowId, 'student-0');
  assert.equal(slice.length, slice.end - slice.start);
  assert.equal(slice.values, matrix.values);
  assert.equal(slice.colIndices, matrix.colIndices);
  assert.deepEqual(getStudentRow(matrix, 0), slice);
  assert.throws(() => rowSlice(matrix, -1), RangeError);
  assert.throws(() => rowSlice(matrix, matrix.rows), RangeError);
});

test('CSR cell lookup matches the dense matrix exactly', () => {
  const { rowIds, colIds, cells } = gradebook();
  const matrix = fromCellMap(cells, rowIds, colIds);
  const dense = toDense(matrix);
  for (let row = 0; row < matrix.rows; row += 1) {
    for (let col = 0; col < matrix.cols; col += 1) {
      assert.equal(getCell(matrix, row, col), dense[row][col]);
    }
  }
  assert.equal(getCell(matrix, -1, 0), 0);
  assert.equal(getCell(matrix, 0, 999), 0);
  assert.equal(getCellById(matrix, 'student-0', 'criterion-0'), dense[0][0]);
  assert.equal(getCellById(matrix, 'missing', 'criterion-0'), 0);
});

test('CSR encode/decode is lossless and validated', () => {
  const { rowIds, colIds, cells } = gradebook();
  const matrix = fromCellMap(cells, rowIds, colIds);
  const wire = encodeCsr(matrix);
  const restored = decodeCsr(wire);
  assert.deepEqual(restored, matrix);

  const corrupt = { ...matrix, rowPtr: [...matrix.rowPtr] };
  corrupt.rowPtr[corrupt.rows] = corrupt.values.length + 5;
  assert.ok(validateCsr(corrupt as any).some((issue) => /terminate/.test(issue)));
  assert.throws(() => decodeCsr(JSON.stringify(corrupt)), /Invalid CSR payload/);
  assert.throws(() => encodeCsr(corrupt as any), /rowPtr/);
});

test('CSR validation catches unsorted and out-of-range columns', () => {
  const matrix = buildCsr([{ row: 0, col: 1, value: 1 }, { row: 0, col: 3, value: 2 }], { rows: 1, cols: 4 });
  const unsorted = { ...matrix, colIndices: [3, 1] };
  assert.ok(validateCsr(unsorted).some((issue) => /sorted/.test(issue)));
  const outOfRange = { ...matrix, colIndices: [1, 9] };
  assert.ok(validateCsr(outOfRange).some((issue) => /out of range/.test(issue)));
});

test('CSR gradebook wire reduction exceeds 70% at 10% density', () => {
  const rows = 100;
  const cols = 50;
  const rowIds = Array.from({ length: rows }, (_, index) => `s${index}`);
  const colIds = Array.from({ length: cols }, (_, index) => `q${index}`);
  const cells = new Map<string, number>();
  for (let row = 0; row < rows; row += 1) {
    for (let offset = 0; offset < 5; offset += 1) {
      cells.set(`${rowIds[row]}|${colIds[(row * 5 + offset) % cols]}`, 1 + ((row + offset) % 9));
    }
  }
  const matrix = fromCellMap(cells, rowIds, colIds);
  const stats = csrStats(matrix);
  assert.equal(stats.nonZeros, 500);
  assert.equal(stats.density, 0.1);
  assert.equal(stats.denseJsonBytes, denseJsonBytes(matrix));
  assert.ok(stats.reductionPercent > 70, `reduction ${stats.reductionPercent}%`);
  assert.equal(validateCsr(matrix).length, 0);
});
