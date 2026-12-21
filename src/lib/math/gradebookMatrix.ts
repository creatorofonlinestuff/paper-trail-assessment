/**
 * Sparse gradebook built on the CSR codec.
 *
 * A class gradebook is a students x criteria matrix that is mostly empty -
 * unmarked work, absent students, optional criteria. Storing it as CSR keeps
 * the wire small (>70% smaller than nested JSON at 10% density) while row
 * slices stay O(1) for the per-student grade view.
 *
 * Partial loads are first-class: `mergeGradebookMatrices` overlays a later
 * page on an earlier one without dropping cells the page omitted, and
 * `parseGradebookWire` never throws - corrupt payloads return an empty matrix
 * plus human-readable issues so the rest of the screen still renders.
 */

import {
  buildCsr,
  csrStats,
  decodeCsr,
  encodeCsr,
  getCellById,
  rowSlice,
  validateCsr,
  type CsrMatrix,
  type CsrStats,
} from './csrMatrix.ts';

export interface GradebookStudent {
  id: string;
  scores: Record<string, number | null | undefined>;
}

export interface GradebookCell {
  studentId: string;
  criterionId: string;
  value: number;
}

export interface GradebookRow {
  studentId: string;
  scores: Record<string, number>;
  total: number;
  returned: number;
}

export interface GradebookSummary {
  students: number;
  criteria: number;
  nonZeros: number;
  completion: number;
  classAverage: number;
  perCriterionAverage: Record<string, number>;
  perStudentTotal: Record<string, number>;
}

export interface GradebookParseResult {
  ok: boolean;
  matrix: CsrMatrix;
  issues: string[];
  stats: CsrStats;
}

export function emptyGradebook(): CsrMatrix {
  return buildCsr([], { rows: 0, cols: 0, rowIds: [], colIds: [] });
}

export function buildGradebookMatrix(students: readonly GradebookStudent[], criterionIds: readonly string[]): CsrMatrix {
  const rowIds = students.map((student) => String(student.id));
  const colIds = [...new Set(criterionIds.map(String))];
  const colIndex = new Map(colIds.map((id, index) => [id, index]));
  const entries: Array<{ row: number; col: number; value: number }> = [];
  students.forEach((student, row) => {
    for (const [criterionId, raw] of Object.entries(student.scores || {})) {
      const col = colIndex.get(String(criterionId));
      const value = Number(raw);
      if (col === undefined || !Number.isFinite(value) || value === 0) continue;
      entries.push({ row, col, value });
    }
  });
  return buildCsr(entries, { rows: rowIds.length, cols: colIds.length, rowIds, colIds });
}

export function gradebookCells(matrix: CsrMatrix): GradebookCell[] {
  const cells: GradebookCell[] = [];
  for (let row = 0; row < matrix.rows; row += 1) {
    const slice = rowSlice(matrix, row);
    for (let cursor = slice.start; cursor < slice.end; cursor += 1) {
      cells.push({
        studentId: slice.rowId,
        criterionId: matrix.colIds[matrix.colIndices[cursor]] ?? `c${matrix.colIndices[cursor]}`,
        value: matrix.values[cursor],
      });
    }
  }
  return cells;
}

export function gradebookRows(matrix: CsrMatrix): GradebookRow[] {
  return Array.from({ length: matrix.rows }, (_, row) => {
    const slice = rowSlice(matrix, row);
    const scores: Record<string, number> = {};
    let total = 0;
    for (let cursor = slice.start; cursor < slice.end; cursor += 1) {
      const criterionId = matrix.colIds[matrix.colIndices[cursor]] ?? `c${matrix.colIndices[cursor]}`;
      scores[criterionId] = matrix.values[cursor];
      total += matrix.values[cursor];
    }
    return { studentId: slice.rowId, scores, total, returned: slice.length };
  });
}

export function gradebookSummary(matrix: CsrMatrix): GradebookSummary {
  const rows = gradebookRows(matrix);
  const perCriterionTotals: Record<string, number> = {};
  const perCriterionCounts: Record<string, number> = {};
  for (const row of rows) {
    for (const [criterionId, value] of Object.entries(row.scores)) {
      perCriterionTotals[criterionId] = (perCriterionTotals[criterionId] || 0) + value;
      perCriterionCounts[criterionId] = (perCriterionCounts[criterionId] || 0) + 1;
    }
  }
  const slots = matrix.rows * matrix.cols;
  const nonZeros = matrix.values.length;
  const totalMarks = rows.reduce((sum, row) => sum + row.total, 0);
  return {
    students: matrix.rows,
    criteria: matrix.cols,
    nonZeros,
    completion: slots ? Number((nonZeros / slots).toFixed(4)) : 0,
    classAverage: matrix.rows ? Number((totalMarks / matrix.rows).toFixed(4)) : 0,
    perCriterionAverage: Object.fromEntries(
      Object.keys(perCriterionCounts)
        .sort()
        .map((id) => [id, Number((perCriterionTotals[id] / perCriterionCounts[id]).toFixed(4))]),
    ),
    perStudentTotal: Object.fromEntries(rows.map((row) => [row.studentId, row.total])),
  };
}

/**
 * Overlays `patch` on `base`. Rows and columns are unioned; a cell present in
 * the patch wins, and every base cell the patch omitted is preserved. This is
 * what makes a partially-loaded gradebook safe to display.
 */
export function mergeGradebookMatrices(base: CsrMatrix, patch: CsrMatrix): CsrMatrix {
  const rowIds = [...new Set([...base.rowIds, ...patch.rowIds])];
  const colIds = [...new Set([...base.colIds, ...patch.colIds])];
  const rowIndex = new Map(rowIds.map((id, index) => [id, index]));
  const colIndex = new Map(colIds.map((id, index) => [id, index]));
  const cells = new Map<string, number>();
  for (const cell of [...gradebookCells(base), ...gradebookCells(patch)]) {
    const row = rowIndex.get(cell.studentId);
    const col = colIndex.get(cell.criterionId);
    if (row === undefined || col === undefined) continue;
    cells.set(`${row}|${col}`, cell.value);
  }
  return buildCsr(
    [...cells.entries()].map(([key, value]) => {
      const [row, col] = key.split('|').map(Number);
      return { row, col, value };
    }),
    { rows: rowIds.length, cols: colIds.length, rowIds, colIds },
  );
}

export function parseGradebookWire(text: string | null | undefined): GradebookParseResult {
  const issues: string[] = [];
  if (!text) {
    const matrix = emptyGradebook();
    return { ok: false, matrix, issues: ['No gradebook payload was provided.'], stats: csrStats(matrix) };
  }
  try {
    const matrix = decodeCsr(text);
    issues.push(...validateCsr(matrix));
    return { ok: issues.length === 0, matrix, issues, stats: csrStats(matrix) };
  } catch (error) {
    const matrix = emptyGradebook();
    issues.push(`The gradebook payload could not be read: ${(error as Error)?.message || 'unknown error'}. Showing an empty matrix.`);
    return { ok: false, matrix, issues, stats: csrStats(matrix) };
  }
}

export function serializeGradebook(matrix: CsrMatrix): string {
  return encodeCsr(matrix);
}

export function gradebookMark(matrix: CsrMatrix, studentId: string, criterionId: string): number {
  return getCellById(matrix, studentId, criterionId);
}
