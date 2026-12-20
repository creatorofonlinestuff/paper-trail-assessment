/**
 * Post-quantum exam vault primitives (see CRYPTO_SPEC.md).
 *
 * - Hybrid KEM: ML-KEM-1024 (FIPS 203) + X25519 combined with HKDF-SHA256.
 * - Shamir t-of-n secret sharing over GF(2^128) (GCM polynomial).
 * - Paillier additive homomorphic tallying.
 *
 * Everything runs on WebCrypto/BigInt so the same code executes in the
 * browser, in Node and in the kiosk shell. Rust parity for the field and
 * Paillier arithmetic lives in rust-integrity/src/advanced.rs.
 */

/* ---------------- hybrid KEM ---------------- */

const ML_KEM = 'ML-KEM-1024';
const X25519 = 'X25519';
const HYBRID_INFO = new TextEncoder().encode('papertrail-hybrid-kem-v1');

export interface HybridKemKeyPair {
  mlKem: CryptoKeyPair;
  x25519: CryptoKeyPair;
  x25519PublicKey: Uint8Array;
}

export interface HybridEncapsulation {
  mlKemCiphertext: Uint8Array;
  x25519PublicKey: Uint8Array;
  sharedSecret: Uint8Array;
}

/** DOM typings lag behind the WebCrypto ML-KEM surface shipped by runtimes. */
type LooseAlgorithm = Algorithm & Record<string, unknown>

interface ExtendedSubtle {
  digest(algorithm: AlgorithmIdentifier, data: BufferSource): Promise<ArrayBuffer>;
  importKey(
    format: string,
    keyData: BufferSource,
    algorithm: AlgorithmIdentifier,
    extractable: boolean,
    keyUsages: string[],
  ): Promise<CryptoKey>;
  exportKey(format: string, key: CryptoKey): Promise<ArrayBuffer>;
  generateKey(algorithm: AlgorithmIdentifier, extractable: boolean, keyUsages: string[]): Promise<CryptoKeyPair>;
  deriveBits(algorithm: LooseAlgorithm, baseKey: CryptoKey, length: number): Promise<ArrayBuffer>;
  encapsulateBits(
    algorithm: AlgorithmIdentifier,
    publicKey: CryptoKey,
  ): Promise<{ sharedKey: ArrayBuffer; ciphertext: ArrayBuffer }>;
  decapsulateBits(
    algorithm: AlgorithmIdentifier,
    privateKey: CryptoKey,
    ciphertext: BufferSource,
  ): Promise<ArrayBuffer>;
}

const subtle = crypto.subtle as unknown as ExtendedSubtle;

function bufferOf(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await subtle.digest('SHA-256', bufferOf(bytes)));
}

async function combineSharedSecrets(mlKemSecret: Uint8Array, x25519Secret: Uint8Array, saltMaterial: Uint8Array): Promise<Uint8Array> {
  const combined = new Uint8Array(mlKemSecret.length + x25519Secret.length);
  combined.set(mlKemSecret, 0);
  combined.set(x25519Secret, mlKemSecret.length);
  const salt = await sha256(saltMaterial);
  const key = await subtle.importKey('raw', bufferOf(combined), 'HKDF', false, ['deriveBits'] as string[]);
  const derived = await subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: bufferOf(salt), info: HYBRID_INFO },
    key,
    256,
  );
  return new Uint8Array(derived);
}

export async function generateHybridKemKeyPair(): Promise<HybridKemKeyPair> {
  const [mlKem, x25519] = await Promise.all([
    subtle.generateKey({ name: ML_KEM }, true, ['encapsulateBits', 'decapsulateBits']),
    subtle.generateKey({ name: X25519 }, true, ['deriveBits']),
  ]);
  const x25519PublicKey = new Uint8Array(await subtle.exportKey('raw-public', x25519.publicKey));
  return { mlKem, x25519, x25519PublicKey };
}

/** Encapsulates to ML-KEM-1024 and does an ephemeral X25519 exchange. */
export async function hybridEncapsulate(recipient: HybridKemKeyPair): Promise<HybridEncapsulation> {
  const mlKem = await subtle.encapsulateBits({ name: ML_KEM }, recipient.mlKem.publicKey);
  const ephemeral = await subtle.generateKey({ name: X25519 }, true, ['deriveBits']);
  const x25519Secret = new Uint8Array(
    await subtle.deriveBits({ name: X25519, public: recipient.x25519.publicKey }, ephemeral.privateKey, 256),
  );
  const x25519PublicKey = new Uint8Array(await subtle.exportKey('raw-public', ephemeral.publicKey));
  const saltMaterial = new Uint8Array(mlKem.ciphertext.byteLength + x25519PublicKey.length);
  saltMaterial.set(new Uint8Array(mlKem.ciphertext), 0);
  saltMaterial.set(x25519PublicKey, mlKem.ciphertext.byteLength);
  const sharedSecret = await combineSharedSecrets(new Uint8Array(mlKem.sharedKey), x25519Secret, saltMaterial);
  return { mlKemCiphertext: new Uint8Array(mlKem.ciphertext), x25519PublicKey, sharedSecret };
}

/** Decapsulates both legs and recomputes the combined secret. */
export async function hybridDecapsulate(
  recipient: HybridKemKeyPair,
  encapsulation: Pick<HybridEncapsulation, 'mlKemCiphertext' | 'x25519PublicKey'>,
): Promise<Uint8Array> {
  const mlKemSecret = new Uint8Array(
    await subtle.decapsulateBits(
      { name: ML_KEM },
      recipient.mlKem.privateKey,
      bufferOf(encapsulation.mlKemCiphertext),
    ),
  );
  const ephemeralPublic = await subtle.importKey(
    'raw-public',
    bufferOf(encapsulation.x25519PublicKey),
    { name: X25519 },
    false,
    [],
  );
  const x25519Secret = new Uint8Array(
    await subtle.deriveBits({ name: X25519, public: ephemeralPublic }, recipient.x25519.privateKey, 256),
  );
  const saltMaterial = new Uint8Array(encapsulation.mlKemCiphertext.byteLength + encapsulation.x25519PublicKey.length);
  saltMaterial.set(encapsulation.mlKemCiphertext, 0);
  saltMaterial.set(encapsulation.x25519PublicKey, encapsulation.mlKemCiphertext.byteLength);
  return combineSharedSecrets(mlKemSecret, x25519Secret, saltMaterial);
}

/* ---------------- Shamir over GF(2^128) ---------------- */

const GF_REDUCTION = 0x87n;

/** GF(2^128) multiplication modulo x^128 + x^7 + x^2 + x + 1. */
export function gf128Mul(mutA: bigint, mutB: bigint): bigint {
  let a = mutA & ((1n << 128n) - 1n);
  let b = mutB & ((1n << 128n) - 1n);
  let product = 0n;
  for (let bit = 0; bit < 128; bit++) {
    if (b & 1n) product ^= a;
    const carry = a >> 127n;
    a = (a << 1n) & ((1n << 128n) - 1n);
    if (carry) a ^= GF_REDUCTION;
    b >>= 1n;
  }
  return product;
}

/** Inverse via a^(2^128 - 2) (Fermat), the same square-and-multiply as Rust. */
export function gf128Inv(value: bigint): bigint | null {
  if (value === 0n) return null;
  const exponent = (1n << 128n) - 2n;
  let result = 1n;
  for (let bit = 127n; bit >= 0n; bit--) {
    result = gf128Mul(result, result);
    if ((exponent >> bit) & 1n) result = gf128Mul(result, value);
  }
  return result;
}

export type ShamirShare = [bigint, bigint];

/** Polynomial evaluation with Horner's rule over GF(2^128). */
export function shamirSplit(secret: bigint, threshold: number, shares: number, coefficients: bigint[]): ShamirShare[] {
  const k = Math.max(1, Math.min(threshold, shares));
  const polynomial = [secret, ...Array.from({ length: k - 1 }, (_, index) => coefficients[index] ?? 0n)];
  const result: ShamirShare[] = [];
  for (let x = 1; x <= shares; x++) {
    const point = BigInt(x);
    let value = 0n;
    for (let index = polynomial.length - 1; index >= 0; index--) {
      value = gf128Mul(value, point) ^ polynomial[index];
    }
    result.push([point, value]);
  }
  return result;
}

export function shamirReconstruct(points: ShamirShare[]): bigint | null {
  if (!points.length) return null;
  let secret = 0n;
  for (let i = 0; i < points.length; i++) {
    const [xI, yI] = points[i];
    let numerator = 1n;
    let denominator = 1n;
    for (let j = 0; j < points.length; j++) {
      if (i === j) continue;
      const [xJ] = points[j];
      numerator = gf128Mul(numerator, xJ);
      denominator = gf128Mul(denominator, xJ ^ xI);
    }
    const inverse = gf128Inv(denominator);
    if (inverse === null) return null;
    secret ^= gf128Mul(yI, gf128Mul(numerator, inverse));
  }
  return secret;
}

/* ---------------- Paillier ---------------- */

export interface PaillierPublicKey {
  n: bigint;
  nSquared: bigint;
  g: bigint;
}

export interface PaillierPrivateKey {
  public: PaillierPublicKey;
  lambda: bigint;
  mu: bigint;
}

function gcdBig(a: bigint, b: bigint): bigint {
  let left = a < 0n ? -a : a;
  let right = b < 0n ? -b : b;
  while (right) [left, right] = [right, left % right];
  return left;
}

function extendedGcd(a: bigint, b: bigint): [bigint, bigint, bigint] {
  if (b === 0n) return [a, 1n, 0n];
  const [g, x1, y1] = extendedGcd(b, a % b);
  return [g, y1, x1 - (a / b) * y1];
}

function mod(value: bigint, modulus: bigint): bigint {
  const result = value % modulus;
  return result < 0n ? result + modulus : result;
}

function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n;
  let b = mod(base, modulus);
  let e = exponent;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % modulus;
    b = (b * b) % modulus;
    e >>= 1n;
  }
  return result;
}

function modInverse(value: bigint, modulus: bigint): bigint | null {
  const [g, x] = extendedGcd(mod(value, modulus), modulus);
  if (g !== 1n) return null;
  return mod(x, modulus);
}

export function paillierKeypair(p: bigint, q: bigint): PaillierPrivateKey | null {
  if (p === q || gcdBig(p, q) !== 1n) return null;
  const n = p * q;
  const nSquared = n * n;
  const g = n + 1n;
  const pMinus = p - 1n;
  const qMinus = q - 1n;
  const lambda = (pMinus * qMinus) / gcdBig(pMinus, qMinus);
  const u = modPow(g, lambda, nSquared);
  const lU = (u - 1n) / n;
  const mu = modInverse(lU, n);
  if (mu === null) return null;
  return { public: { n, nSquared, g }, lambda, mu };
}

export function paillierEncrypt(key: PaillierPublicKey, message: bigint, randomness: bigint): bigint {
  const gM = modPow(key.g, message, key.nSquared);
  const rN = modPow(randomness, key.n, key.nSquared);
  return (gM * rN) % key.nSquared;
}

export function paillierDecrypt(key: PaillierPrivateKey, ciphertext: bigint): bigint {
  const u = modPow(ciphertext, key.lambda, key.public.nSquared);
  const lU = (u - 1n) / key.public.n;
  return (lU * key.mu) % key.public.n;
}

export function paillierAdd(key: PaillierPublicKey, left: bigint, right: bigint): bigint {
  return (left * right) % key.nSquared;
}

/** Homomorphic tally: the decryption of the product is the sum of votes. */
export function paillierTally(key: PaillierPrivateKey, votes: bigint[], randomness: bigint[]): bigint {
  let tally = 1n;
  for (let index = 0; index < votes.length; index++) {
    tally = paillierAdd(key.public, tally, paillierEncrypt(key.public, votes[index], randomness[index] ?? 1n));
  }
  return paillierDecrypt(key, tally);
}
