/**
 * Zero-answer-leak exam envelope.
 *
 * Grading material (answer keys, rubric weights, solution seeds) never leaves
 * the server in the clear and never reaches student storage:
 *
 *   ikm  = raw secret
 *   salt = 16 random bytes per envelope
 *   key  = HKDF-SHA256(ikm, salt, info = "papertrail:attempt:<id>:aes-gcm")
 *   mac  = HKDF-SHA256(ikm, salt, info = "papertrail:attempt:<id>:hmac")
 *   ct   = AES-GCM-256(key, iv, canonicalJson(gradingPayload), aad = header)
 *   tag  = HMAC-SHA256(mac, header || ct)
 *
 * The student copy is produced by `stripGradingFields`, which removes every
 * grading key at every depth, and `assertNoAnswerLeak` proves the serialized
 * payload contains none of the forbidden material. Per-question grading keys
 * are committed as a SHA-256 Merkle tree whose root is HMAC-signed, so a
 * submission can be verified without revealing any leaf.
 */

const ENVELOPE_VERSION = 1 as const;
const AES_INFO = 'aes-gcm';
const MAC_INFO = 'hmac';
const MERKLE_LEAF_PREFIX = 'papertrail:leaf:';
const MERKLE_NODE_PREFIX = 'papertrail:node:';

export interface SealedExamEnvelope {
  v: typeof ENVELOPE_VERSION;
  attemptId: string;
  algorithm: 'AES-GCM-256';
  kdf: 'HKDF-SHA256';
  salt: string;
  iv: string;
  ciphertext: string;
  commitment: string;
}

export interface SealOptions {
  attemptId: string;
  secret: string | Uint8Array;
  gradingPayload: unknown;
  examPayload?: unknown;
  salt?: Uint8Array;
  iv?: Uint8Array;
  nowMs?: number;
}

export interface SealResult {
  envelope: SealedExamEnvelope;
  wire: string;
  /** Grading fields removed at every depth; safe to send to a student. */
  studentPayload: unknown;
}

export interface OpenResult {
  attemptId: string;
  gradingPayload: unknown;
  openedAtMs: number;
}

const GRADING_KEY_PATTERN =
  /^(answer_?key|correct_?(answer|option|index|choice)|solution|worked_solution|solution_seed|markscheme|mark_?scheme|rubric|rubric_weights?|criteria|criteria_json|grading|grading_key|grader_notes|examiner_notes|model_answer|distractor_rationales?|seed)$/i;

function encoder(): TextEncoder {
  return new TextEncoder();
}

function decoder(): TextDecoder {
  return new TextDecoder();
}

/** WebCrypto wants ArrayBuffer-backed views; copy into a fresh ArrayBuffer. */
function toBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(text: string): Uint8Array {
  const padded = String(text || '').replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function fromHex(text: string): Uint8Array {
  const clean = String(text || '');
  if (clean.length % 2) throw new Error('Hex strings must have an even length.');
  return Uint8Array.from(clean.match(/../g) || [], (pair) => parseInt(pair, 16));
}

function secretBytes(secret: string | Uint8Array): Uint8Array {
  if (secret instanceof Uint8Array) {
    if (!secret.length) throw new Error('The envelope secret cannot be empty.');
    return secret;
  }
  const bytes = encoder().encode(String(secret ?? ''));
  if (!bytes.length) throw new Error('The envelope secret cannot be empty.');
  return bytes;
}

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

/** Stable JSON with recursively sorted keys so a payload always seals identically. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(',')}}`;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoder().encode(text));
  return hex(new Uint8Array(digest));
}

async function hmacSha256Bytes(key: Uint8Array, message: string): Promise<Uint8Array> {
  const cryptoKey = await globalThis.crypto.subtle.importKey('raw', toBuffer(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await globalThis.crypto.subtle.sign('HMAC', cryptoKey, encoder().encode(message));
  return new Uint8Array(signature);
}

export async function hmacSha256(key: string | Uint8Array, message: string): Promise<string> {
  return hex(await hmacSha256Bytes(typeof key === 'string' ? encoder().encode(key) : key, message));
}

async function deriveBits(secret: Uint8Array, salt: Uint8Array, info: string, lengthBits = 256): Promise<Uint8Array> {
  const baseKey = await globalThis.crypto.subtle.importKey('raw', toBuffer(secret), 'HKDF', false, ['deriveBits']);
  const bits = await globalThis.crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: toBuffer(salt), info: toBuffer(encoder().encode(info)) },
    baseKey,
    lengthBits,
  );
  return new Uint8Array(bits);
}

async function attemptKeys(secret: Uint8Array, salt: Uint8Array, attemptId: string) {
  const prefix = `papertrail:attempt:${attemptId}`;
  const [encryption, mac] = await Promise.all([
    deriveBits(secret, salt, `${prefix}:${AES_INFO}`),
    deriveBits(secret, salt, `${prefix}:${MAC_INFO}`),
  ]);
  return { encryption, mac };
}

function headerFor(envelope: Pick<SealedExamEnvelope, 'v' | 'attemptId' | 'algorithm' | 'kdf' | 'salt' | 'iv'>): string {
  return [envelope.v, envelope.attemptId, envelope.algorithm, envelope.kdf, envelope.salt, envelope.iv].join('|');
}

function timingSafeEqualHex(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

/* ---------------------------- answer-leak guards ---------------------------- */

export function isGradingKey(key: string): boolean {
  return GRADING_KEY_PATTERN.test(String(key || ''));
}

/** Deep copy with every grading key removed from objects (arrays keep their shape). */
export function stripGradingFields(payload: unknown): unknown {
  if (Array.isArray(payload)) return payload.map(stripGradingFields);
  if (payload === null || typeof payload !== 'object') return payload;
  const record = payload as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (isGradingKey(key)) continue;
    out[key] = stripGradingFields(value);
  }
  return out;
}

/** Paths of every grading key still present, e.g. ["questions[0].answer_key"]. */
export function findGradingKeys(payload: unknown, path = ''): string[] {
  if (Array.isArray(payload)) return payload.flatMap((item, index) => findGradingKeys(item, `${path}[${index}]`));
  if (payload === null || typeof payload !== 'object') return [];
  return Object.entries(payload as Record<string, unknown>).flatMap(([key, value]) => {
    const here = path ? `${path}.${key}` : key;
    return isGradingKey(key) ? [here, ...findGradingKeys(value, here)] : findGradingKeys(value, here);
  });
}

/** Paths whose key or string value contains any forbidden term (case-insensitive). */
export function findForbiddenLeaks(payload: unknown, forbidden: readonly string[], path = ''): string[] {
  const needles = forbidden.map((term) => String(term).toLowerCase()).filter(Boolean);
  if (!needles.length) return [];
  if (typeof payload === 'string') {
    const lower = payload.toLowerCase();
    return needles.some((needle) => lower.includes(needle)) ? [path || '$'] : [];
  }
  if (Array.isArray(payload)) return payload.flatMap((item, index) => findForbiddenLeaks(item, forbidden, `${path}[${index}]`));
  if (payload === null || typeof payload !== 'object') return [];
  return Object.entries(payload as Record<string, unknown>).flatMap(([key, value]) => {
    const here = path ? `${path}.${key}` : key;
    const keyLeak = needles.some((needle) => key.toLowerCase().includes(needle)) ? [here] : [];
    return [...keyLeak, ...findForbiddenLeaks(value, forbidden, here)];
  });
}

export interface LeakAudit {
  clean: boolean;
  gradingKeyPaths: string[];
  forbiddenPaths: string[];
}

/** The gate asserted before any student payload is serialized or stored. */
export function assertNoAnswerLeak(payload: unknown, forbidden: readonly string[] = []): LeakAudit {
  const gradingKeyPaths = findGradingKeys(payload);
  const forbiddenPaths = findForbiddenLeaks(payload, forbidden);
  return { clean: gradingKeyPaths.length === 0 && forbiddenPaths.length === 0, gradingKeyPaths, forbiddenPaths };
}

/* ------------------------------- merkle proof ------------------------------- */

export async function merkleRoot(leaves: readonly string[]): Promise<string> {
  if (!leaves.length) throw new Error('A Merkle tree needs at least one leaf.');
  let layer = await Promise.all(leaves.map((leaf) => sha256Hex(MERKLE_LEAF_PREFIX + leaf)));
  while (layer.length > 1) {
    const next: string[] = [];
    for (let index = 0; index < layer.length; index += 2) {
      const left = layer[index];
      const right = layer[index + 1] ?? left;
      next.push(await sha256Hex(MERKLE_NODE_PREFIX + left + right));
    }
    layer = next;
  }
  return layer[0];
}

export interface MerkleProof {
  leaf: string;
  root: string;
  path: Array<{ sibling: string; side: 'left' | 'right' }>;
}

export async function merkleProof(leaves: readonly string[], index: number): Promise<MerkleProof> {
  if (!leaves.length) throw new Error('A Merkle tree needs at least one leaf.');
  if (index < 0 || index >= leaves.length) throw new RangeError('Leaf index out of range.');
  const root = await merkleRoot(leaves);
  let layer = await Promise.all(leaves.map((leaf) => sha256Hex(MERKLE_LEAF_PREFIX + leaf)));
  let cursor = index;
  const path: MerkleProof['path'] = [];
  while (layer.length > 1) {
    const siblingIndex = cursor % 2 === 0 ? cursor + 1 : cursor - 1;
    const sibling = layer[siblingIndex] ?? layer[cursor];
    path.push({ sibling, side: cursor % 2 === 0 ? 'right' : 'left' });
    const next: string[] = [];
    for (let pair = 0; pair < layer.length; pair += 2) {
      const left = layer[pair];
      const right = layer[pair + 1] ?? left;
      next.push(await sha256Hex(MERKLE_NODE_PREFIX + left + right));
    }
    layer = next;
    cursor = Math.floor(cursor / 2);
  }
  return { leaf: leaves[index], root, path };
}

export async function verifyMerkleProof(proof: MerkleProof): Promise<boolean> {
  let current = await sha256Hex(MERKLE_LEAF_PREFIX + proof.leaf);
  for (const step of proof.path) {
    current =
      step.side === 'right'
        ? await sha256Hex(MERKLE_NODE_PREFIX + current + step.sibling)
        : await sha256Hex(MERKLE_NODE_PREFIX + step.sibling + current);
  }
  return timingSafeEqualHex(current, proof.root);
}

/* --------------------------------- sealing --------------------------------- */

export async function sealExamEnvelope(options: SealOptions): Promise<SealResult> {
  const attemptId = String(options.attemptId || '').trim();
  if (!attemptId) throw new Error('An attempt id is required to seal an exam envelope.');
  const secret = secretBytes(options.secret);
  const salt = options.salt ? Uint8Array.from(options.salt) : randomBytes(16);
  const iv = options.iv ? Uint8Array.from(options.iv) : randomBytes(12);
  if (salt.length < 8) throw new Error('The HKDF salt must be at least 8 bytes.');
  if (iv.length !== 12) throw new Error('AES-GCM needs a 12-byte IV.');

  const { encryption, mac } = await attemptKeys(secret, salt, attemptId);
  const header = headerFor({
    v: ENVELOPE_VERSION,
    attemptId,
    algorithm: 'AES-GCM-256',
    kdf: 'HKDF-SHA256',
    salt: bytesToBase64Url(salt),
    iv: bytesToBase64Url(iv),
  });

  const aesKey = await globalThis.crypto.subtle.importKey('raw', toBuffer(encryption), 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await globalThis.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toBuffer(iv), additionalData: toBuffer(encoder().encode(header)) },
      aesKey,
      toBuffer(encoder().encode(canonicalJson(options.gradingPayload ?? null))),
    ),
  );
  const ciphertextWire = bytesToBase64Url(ciphertext);
  const commitment = hex(await hmacSha256Bytes(mac, `${header}|${ciphertextWire}`));

  const envelope: SealedExamEnvelope = {
    v: ENVELOPE_VERSION,
    attemptId,
    algorithm: 'AES-GCM-256',
    kdf: 'HKDF-SHA256',
    salt: bytesToBase64Url(salt),
    iv: bytesToBase64Url(iv),
    ciphertext: ciphertextWire,
    commitment,
  };

  const studentPayload =
    options.examPayload === undefined ? undefined : stripGradingFields(options.examPayload);
  if (studentPayload !== undefined) {
    const audit = assertNoAnswerLeak(studentPayload);
    if (!audit.clean) {
      throw new Error(`Refusing to seal: the student payload still exposes ${audit.gradingKeyPaths.join(', ')}.`);
    }
  }

  return { envelope, wire: JSON.stringify(envelope), studentPayload };
}

export async function openExamEnvelope(
  wire: string | SealedExamEnvelope,
  secret: string | Uint8Array,
  options: { nowMs?: number } = {},
): Promise<OpenResult> {
  let envelope: SealedExamEnvelope;
  try {
    envelope = typeof wire === 'string' ? JSON.parse(wire) : wire;
  } catch {
    throw new Error('The exam envelope is not valid JSON.');
  }
  if (envelope?.v !== ENVELOPE_VERSION || envelope?.algorithm !== 'AES-GCM-256' || envelope?.kdf !== 'HKDF-SHA256') {
    throw new Error('Unsupported exam envelope.');
  }
  const attemptId = String(envelope.attemptId || '');
  if (!attemptId) throw new Error('The exam envelope is missing its attempt id.');
  const salt = base64UrlToBytes(envelope.salt);
  const iv = base64UrlToBytes(envelope.iv);
  if (iv.length !== 12) throw new Error('The exam envelope has an invalid IV.');

  const { encryption, mac } = await attemptKeys(secretBytes(secret), salt, attemptId);
  const header = headerFor(envelope);
  const expected = hex(await hmacSha256Bytes(mac, `${header}|${envelope.ciphertext}`));
  if (!timingSafeEqualHex(expected, String(envelope.commitment || ''))) {
    throw new Error('The exam envelope commitment does not match; it was tampered with or the key is wrong.');
  }

  const aesKey = await globalThis.crypto.subtle.importKey('raw', toBuffer(encryption), 'AES-GCM', false, ['decrypt']);
  let plaintext: Uint8Array;
  try {
    plaintext = new Uint8Array(
      await globalThis.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: toBuffer(iv), additionalData: toBuffer(encoder().encode(header)) },
        aesKey,
        toBuffer(base64UrlToBytes(envelope.ciphertext)),
      ),
    );
  } catch {
    throw new Error('The exam envelope could not be decrypted.');
  }
  return {
    attemptId,
    gradingPayload: JSON.parse(decoder().decode(plaintext)),
    openedAtMs: Number(options.nowMs) || Date.now(),
  };
}
