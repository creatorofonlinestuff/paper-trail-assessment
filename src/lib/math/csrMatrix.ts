/**
 * Compressed Sparse Row (CSR) matrix codec.
 *
 * Sparse gradebooks and criterion matrices are mostly empty: a 100-student x
 * 50-question gradebook at 10% density has 500 non-zero cells but 5000 nested
 * JSON objects. CSR stores only the non-zeros plus one row pointer per row.
 *
 * Wire envelope (versioned, JSON-safe):
 *   { v: 1, encoding: 'csr', rows, cols, rowIds, colIds,
 *     values, colIndices, rowPtr }
 *
 * - Row slicing is O(1): `rowSlice(i)` returns a descriptor over rowPtr.
 * - Cell lookup is O(log nnz_i): binary search inside the row's column range.
 * - Column indices inside each row are kept sorted, which the builder enforces.
 */

export const CSR_ENCODING = 'csr' as const;
export const CSR_VERSION = 1 as const;

export interface CsrMatrix {
  v: typeof CSR_VERSION;
  encoding: typeof CSR_ENCODING;
  rows: number;
  cols: number;
  rowIds: string[];
  colIds: string[];
  values: number[];
  colIndices: number[];
  rowPtr: number[];
}

export interface CsrEntry {
  row: number;
  col: number;
  value: number;
}

export interface CsrRowSlice {
  row: number;
  rowId: string;
  start: number;
  end: number;
  length: number;
  values: ArrayLike<number>;
  colIndices: ArrayLike<number>;
}

export interface CsrStats {
  rows: number;
  cols: number;
  nonZeros: number;
  density: number;
  bytes: number;
  denseJsonBytes: number;
  reductionPercent: number;
}

function assertNonNegativeInteger(value: number, label: string): number {
  const rounded = Math.trunc(Number(value));
  if (!Number.isFinite(rounded) || rounded < 0) throw new Error(`${label} must be a non-negative integer.`);
  return rounded;
}

/**
 * Build a CSR matrix from coordinate entries. Duplicate coordinates sum, zero
 * values are dropped, and every row's column indices are sorted.
 */
export function buildCsr(
  entries: readonly CsrEntry[],
  options: { rows: number; cols: number; rowIds?: string[]; colIds?: string[] } = { rows: 0, cols: 0 },
): CsrMatrix {
  const rows = assertNonNegativeInteger(options.rows, 'rows');
  const cols = assertNonNegativeInteger(options.cols, 'cols');
  const byCoordinate = new Map<number, number>();
  for (const entry of entries || []) {
    const row = Math.trunc(Number(entry?.row));
    const col = Math.trunc(Number(entry?.col));
    const value = Number(entry?.value);
    if (!Number.isFinite(value) || value === 0) continue;
    if (row < 0 || row >= rows || col < 0 || col >= cols) {
      throw new Error(`Entry (${row}, ${col}) is outside the ${rows}x${cols} matrix.`);
    }
    const key = row * Math.max(1, cols) + col;
    byCoordinate.set(key, (byCoordinate.get(key) || 0) + value);
  }

  const sorted = [...byCoordinate.entries()]
    .map(([key, value]) => ({ row: Math.floor(key / Math.max(1, cols)), col: key % Math.max(1, cols), value }))
    .filter((entry) => entry.value !== 0)
    .sort((left, right) => left.row - right.row || left.col - right.col);

  const rowPtr = new Array<number>(rows + 1).fill(0);
  const colIndices: number[] = [];
  const values: number[] = [];
  for (const entry of sorted) {
    colIndices.push(entry.col);
    values.push(entry.value);
    rowPtr[entry.row + 1] += 1;
  }
  for (let row = 0; row < rows; row += 1) rowPtr[row + 1] += rowPtr[row];

  const rowIds = options.rowIds ? options.rowIds.slice(0, rows).map(String) : Array.from({ length: rows }, (_, index) => `r${index}`);
  const colIds = options.colIds ? options.colIds.slice(0, cols).map(String) : Array.from({ length: cols }, (_, index) => `c${index}`);
  while (rowIds.length < rows) rowIds.push(`r${rowIds.length}`);
  while (colIds.length < cols) colIds.push(`c${colIds.length}`);

  return { v: CSR_VERSION, encoding: CSR_ENCODING, rows, cols, rowIds, colIds, values, colIndices, rowPtr };
}

export function fromCellMap(
  cells: ReadonlyMap<string, number> | Record<string, number>,
  rowIds: string[],
  colIds: string[],
): CsrMatrix {
  const entries: CsrEntry[] = [];
  const rowIndex = new Map(rowIds.map((id, index) => [id, index]));
  const colIndex = new Map(colIds.map((id, index) => [id, index]));
  const iterable = cells instanceof Map ? cells.entries() : Object.entries(cells);
  for (const [key, value] of iterable) {
    const [rowKey, colKey] = String(key).split('|');
    const row = rowIndex.get(rowKey);
    const col = colIndex.get(colKey);
    if (row === undefined || col === undefined) continue;
    entries.push({ row, col, value: Number(value) });
  }
  return buildCsr(entries, { rows: rowIds.length, cols: colIds.length, rowIds, colIds });
}

export function validateCsr(matrix: CsrMatrix): string[] {
  const issues: string[] = [];
  if (!matrix || typeof matrix !== 'object') return ['Matrix is missing.'];
  if (matrix.v !== CSR_VERSION) issues.push(`Unsupported CSR version ${matrix.v}.`);
  if (matrix.encoding !== CSR_ENCODING) issues.push('Encoding is not csr.');
  if (!Array.isArray(matrix.rowPtr) || matrix.rowPtr.length !== matrix.rows + 1) issues.push('rowPtr length must be rows + 1.');
  if (!Array.isArray(matrix.colIndices) || !Array.isArray(matrix.values)) issues.push('values and colIndices are required.');
  else {
    if (matrix.colIndices.length !== matrix.values.length) issues.push('values and colIndices must have equal length.');
    if (matrix.rowPtr[matrix.rows] !== matrix.values.length) issues.push('rowPtr must terminate at nnz.');
    for (let row = 0; row < matrix.rows; row += 1) {
      if (matrix.rowPtr[row] > matrix.rowPtr[row + 1]) issues.push(`rowPtr is not monotonic at row ${row}.`);
      for (let cursor = matrix.rowPtr[row] + 1; cursor < matrix.rowPtr[row + 1]; cursor += 1) {
        if (matrix.colIndices[cursor] <= matrix.colIndices[cursor - 1]) issues.push(`colIndices must be sorted in row ${row}.`);
      }
      for (let cursor = matrix.rowPtr[row]; cursor < matrix.rowPtr[row + 1]; cursor += 1) {
        if (matrix.colIndices[cursor] < 0 || matrix.colIndices[cursor] >= matrix.cols) issues.push(`Column out of range in row ${row}.`);
      }
    }
  }
  return issues;
}

export function encodeCsr(matrix: CsrMatrix): string {
  const issues = validateCsr(matrix);
  if (issues.length) throw new Error(issues.join(' '));
  return JSON.stringify({
    v: matrix.v,
    encoding: matrix.encoding,
    rows: matrix.rows,
    cols: matrix.cols,
    rowIds: matrix.rowIds,
    colIds: matrix.colIds,
    values: matrix.values,
    colIndices: matrix.colIndices,
    rowPtr: matrix.rowPtr,
  });
}

export function decodeCsr(text: string): CsrMatrix {
  const parsed = typeof text === 'string' ? JSON.parse(text) : text;
  const matrix: CsrMatrix = {
    v: parsed?.v,
    encoding: parsed?.encoding,
    rows: Number(parsed?.rows) || 0,
    cols: Number(parsed?.cols) || 0,
    rowIds: Array.isArray(parsed?.rowIds) ? parsed.rowIds.map(String) : [],
    colIds: Array.isArray(parsed?.colIds) ? parsed.colIds.map(String) : [],
    values: Array.isArray(parsed?.values) ? parsed.values.map(Number) : [],
    colIndices: Array.isArray(parsed?.colIndices) ? parsed.colIndices.map(Number) : [],
    rowPtr: Array.isArray(parsed?.rowPtr) ? parsed.rowPtr.map(Number) : [],
  };
  const issues = validateCsr(matrix);
  if (issues.length) throw new Error(`Invalid CSR payload: ${issues.join(' ')}`);
  return matrix;
}

/** O(1): returns a descriptor over the row's contiguous CSR segment. */
export function rowSlice(matrix: CsrMatrix, row: number): CsrRowSlice {
  if (!Number.isInteger(row) || row < 0 || row >= matrix.rows) throw new RangeError('Row out of range.');
  const start = matrix.rowPtr[row];
  const end = matrix.rowPtr[row + 1];
  return {
    row,
    rowId: matrix.rowIds[row] ?? `r${row}`,
    start,
    end,
    length: end - start,
    values: matrix.values,
    colIndices: matrix.colIndices,
  };
}

/** Alias used by the gradebook: student i's row without copying. */
export function getStudentRow(matrix: CsrMatrix, studentIndex: number): CsrRowSlice {
  return rowSlice(matrix, studentIndex);
}

/** O(log nnz_i): binary search the row's sorted column indices. */
export function getCell(matrix: CsrMatrix, row: number, col: number): number {
  if (row < 0 || row >= matrix.rows || col < 0 || col >= matrix.cols) return 0;
  let low = matrix.rowPtr[row];
  let high = matrix.rowPtr[row + 1] - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const value = matrix.colIndices[mid];
    if (value === col) return matrix.values[mid];
    if (value < col) low = mid + 1;
    else high = mid - 1;
  }
  return 0;
}

export function getCellById(matrix: CsrMatrix, rowId: string, colId: string): number {
  const row = matrix.rowIds.indexOf(rowId);
  const col = matrix.colIds.indexOf(colId);
  if (row < 0 || col < 0) return 0;
  return getCell(matrix, row, col);
}

export function toDense(matrix: CsrMatrix): number[][] {
  return Array.from({ length: matrix.rows }, (_, row) => {
    const dense = new Array<number>(matrix.cols).fill(0);
    for (let cursor = matrix.rowPtr[row]; cursor < matrix.rowPtr[row + 1]; cursor += 1) {
      dense[matrix.colIndices[cursor]] = matrix.values[cursor];
    }
    return dense;
  });
}

/**
 * Verbose nested-object baseline used to prove the wire reduction: one object
 * per student with a key for every question, including zero scores. That is the
 * shape a naive gradebook API returns, and it grows with rows x cols rather than
 * with the number of actual marks.
 */
export function denseJsonBytes(matrix: CsrMatrix): number {
  const verbose = Array.from({ length: matrix.rows }, (_, row) => {
    const scores: Record<string, number> = {};
    for (let col = 0; col < matrix.cols; col += 1) {
      scores[matrix.colIds[col] ?? `c${col}`] = getCell(matrix, row, col);
    }
    return { student_id: matrix.rowIds[row] ?? `r${row}`, scores };
  });
  return new TextEncoder().encode(JSON.stringify(verbose)).length;
}

export function csrStats(matrix: CsrMatrix): CsrStats {
  const bytes = new TextEncoder().encode(encodeCsr(matrix)).length;
  const denseBytes = denseJsonBytes(matrix);
  const nonZeros = matrix.values.length;
  return {
    rows: matrix.rows,
    cols: matrix.cols,
    nonZeros,
    density: matrix.rows && matrix.cols ? Number((nonZeros / (matrix.rows * matrix.cols)).toFixed(4)) : 0,
    bytes,
    denseJsonBytes: denseBytes,
    reductionPercent:
      denseBytes > 0 && nonZeros > 0 ? Number((((denseBytes - bytes) / denseBytes) * 100).toFixed(2)) : 0,
  };
}
