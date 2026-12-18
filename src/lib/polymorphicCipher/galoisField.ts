/**
 * GF(2^8) arithmetic with the AES irreducible polynomial
 * x^8 + x^4 + x^3 + x + 1 (0x11B) plus the affine/S-box helpers used by the
 * polymorphic chain. All tables are built once at module load.
 */

export const GF_POLYNOMIAL = 0x11b;
export const GF_ORDER = 256;

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);

(function buildTables() {
  // Multiply by the generator 3 (x + 1) - 2 is NOT a generator for 0x11B.
  let value = 1;
  for (let i = 0; i < 255; i += 1) {
    EXP[i] = value;
    LOG[value] = i;
    const doubled = ((value << 1) ^ (value & 0x80 ? GF_POLYNOMIAL : 0)) & 0xff;
    value = (doubled ^ value) & 0xff;
  }
  for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
})();

export function gfAdd(a: number, b: number): number {
  return (a ^ b) & 0xff;
}

export function gfMul(a: number, b: number): number {
  const x = a & 0xff;
  const y = b & 0xff;
  if (x === 0 || y === 0) return 0;
  return EXP[LOG[x] + LOG[y]];
}

export function gfInv(a: number): number {
  const x = a & 0xff;
  if (x === 0) throw new Error('GF(2^8): zero has no multiplicative inverse.');
  return EXP[255 - LOG[x]];
}

export function gfPow(a: number, exponent: number): number {
  let result = 1;
  let base = a & 0xff;
  let exp = Math.max(0, Math.floor(exponent));
  while (exp > 0) {
    if (exp & 1) result = gfMul(result, base);
    base = gfMul(base, base);
    exp >>= 1;
  }
  return result;
}

function rotateLeftByte(value: number, shift: number): number {
  const s = ((shift % 8) + 8) % 8;
  return ((value << s) | (value >>> (8 - s))) & 0xff;
}

/** AES affine transform followed by the standard 0x63 constant. */
export function aesAffine(value: number): number {
  const x = value & 0xff;
  return (
    (x ^
      rotateLeftByte(x, 1) ^
      rotateLeftByte(x, 2) ^
      rotateLeftByte(x, 3) ^
      rotateLeftByte(x, 4) ^
      0x63) &
    0xff
  );
}

export function aesAffineInverse(value: number): number {
  const y = value & 0xff;
  return (
    (rotateLeftByte(y, 1) ^
      rotateLeftByte(y, 3) ^
      rotateLeftByte(y, 5) ^
      rotateLeftByte(y, 7) ^
      0x05) &
    0xff
  );
}

export const AES_SBOX = new Uint8Array(256);
export const AES_SBOX_INV = new Uint8Array(256);
for (let i = 0; i < 256; i += 1) {
  const substituted = aesAffine(i === 0 ? 0 : gfInv(i));
  AES_SBOX[i] = substituted;
  AES_SBOX_INV[substituted] = i;
}

/** Invert a square matrix over GF(2^8). Returns null when singular. */
export function gfMatrixInvert(matrix: number[][]): number[][] | null {
  const size = matrix.length;
  if (size === 0 || matrix.some((row) => row.length !== size)) return null;

  const work = matrix.map((row, rowIndex) => {
    const left = row.map((value) => value & 0xff);
    const right = new Array<number>(size).fill(0);
    right[rowIndex] = 1;
    return [...left, ...right];
  });

  for (let col = 0; col < size; col += 1) {
    let pivot = col;
    while (pivot < size && work[pivot][col] === 0) pivot += 1;
    if (pivot === size) return null;
    if (pivot !== col) {
      const swap = work[pivot];
      work[pivot] = work[col];
      work[col] = swap;
    }
    const pivotInverse = gfInv(work[col][col]);
    for (let j = 0; j < size * 2; j += 1) {
      work[col][j] = gfMul(work[col][j], pivotInverse);
    }
    for (let row = 0; row < size; row += 1) {
      if (row === col) continue;
      const factor = work[row][col];
      if (factor === 0) continue;
      for (let j = 0; j < size * 2; j += 1) {
        work[row][j] = gfAdd(work[row][j], gfMul(factor, work[col][j]));
      }
    }
  }

  return work.map((row) => row.slice(size));
}

/** AES MixColumns matrix - invertible by construction. */
export const MDS_MATRIX: number[][] = [
  [2, 3, 1, 1],
  [1, 2, 3, 1],
  [1, 1, 2, 3],
  [3, 1, 1, 2],
];
export const MDS_MATRIX_INV: number[][] = (() => {
  const inverted = gfMatrixInvert(MDS_MATRIX);
  if (!inverted) throw new Error('GF(2^8): MDS matrix must be invertible.');
  return inverted;
})();

export function gfMatrixApply(matrix: number[][], block: Uint8Array): Uint8Array {
  const size = matrix.length;
  const out = new Uint8Array(size);
  for (let row = 0; row < size; row += 1) {
    let sum = 0;
    for (let col = 0; col < size; col += 1) {
      sum = gfAdd(sum, gfMul(matrix[row][col], block[col] ?? 0));
    }
    out[row] = sum;
  }
  return out;
}
