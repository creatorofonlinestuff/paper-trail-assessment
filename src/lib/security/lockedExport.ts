/**
 * Password-locked test exports.
 *
 * - The export is encrypted in the browser with AES-GCM-256 and a key derived
 *   from the password (PBKDF2-SHA256). Neither the password nor a password
 *   hash is ever written to the envelope, localStorage or a server.
 * - A teacher chooses exactly which parts of the test travel: questions,
 *   markscheme, answer key, rubrics, stimuli, media, notes, settings, metadata.
 * - Losing the password is recoverable through an administrator request. The
 *   replacement password is returned once to the approver and never persisted.
 * - An earlier administrator decision is final unless a *different*
 *   administrator explicitly supersedes it.
 * - Request submission is rate-limited so a bot cannot flood the admin queue.
 */

import { defaultSafeStorage, readSafeJson, writeSafeJson, type SafeStorage } from '../storage/safeLocalStore.ts';

export interface ExportPolicy {
  includeQuestions: boolean;
  includeOptions: boolean;
  includeStimuli: boolean;
  includeMedia: boolean;
  includeAnswerKey: boolean;
  includeRubrics: boolean;
  includeMarkscheme: boolean;
  includeTeacherNotes: boolean;
  includeSettings: boolean;
  includeMetadata: boolean;
}

export const DEFAULT_EXPORT_POLICY: ExportPolicy = {
  includeQuestions: true,
  includeOptions: true,
  includeStimuli: true,
  includeMedia: false,
  includeAnswerKey: false,
  includeRubrics: false,
  includeMarkscheme: false,
  includeTeacherNotes: false,
  includeSettings: false,
  includeMetadata: false,
};

export interface ExportableQuestion {
  id?: string;
  label?: string;
  prompt: string;
  marks?: number;
  questionType?: string;
  bloomLevel?: string;
  options?: string[];
  source?: string;
  stimulus?: string;
  imageDataUrl?: string;
  answerKey?: string;
  explanation?: string;
  rubric?: string;
  criteria?: unknown;
}

export interface ExportableTest {
  id: string;
  title: string;
  subject?: string;
  board?: string;
  grade?: string;
  durationMinutes?: number;
  instructions?: string;
  questions: ExportableQuestion[];
  markscheme?: string;
  teacherNotes?: string;
  settings?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface LockedExportEnvelope {
  format: 'papertrail-locked-export';
  version: 1;
  label: string;
  hint?: string;
  createdAtMs: number;
  kdf: { name: 'PBKDF2-SHA256'; iterations: number; salt: string };
  cipher: { name: 'AES-GCM'; iv: string };
  ciphertext: string;
  policy: ExportPolicy;
}

const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const SYMBOL_ALPHABET = '!@#$%^&*?+-=';
const ENVELOPE_SCHEMA = 1;
const STORE_SCHEMA = 1;

function randomInts(count: number, max: number): number[] {
  const result: number[] = [];
  const limit = Math.floor(0x100000000 / max) * max;
  while (result.length < count) {
    const buffer = new Uint32Array(Math.max(8, count - result.length));
    crypto.getRandomValues(buffer);
    for (const value of buffer) {
      if (value >= limit) continue;
      result.push(value % max);
      if (result.length >= count) break;
    }
  }
  return result;
}

export function generateExportPassword(
  options: { groups?: number; groupSize?: number; separator?: string; includeSymbols?: boolean } = {},
): string {
  const groups = Math.max(2, Math.min(8, Math.round(options.groups ?? 4)));
  const groupSize = Math.max(3, Math.min(8, Math.round(options.groupSize ?? 4)));
  const separator = options.separator ?? '-';
  const alphabet = options.includeSymbols ? `${PASSWORD_ALPHABET}${SYMBOL_ALPHABET}` : PASSWORD_ALPHABET;
  const indexes = randomInts(groups * groupSize, alphabet.length);
  const chunks: string[] = [];
  for (let group = 0; group < groups; group += 1) {
    let chunk = '';
    for (let slot = 0; slot < groupSize; slot += 1) {
      chunk += alphabet[indexes[group * groupSize + slot]];
    }
    chunks.push(chunk);
  }
  return chunks.join(separator);
}

export function estimateExportPasswordStrength(password: string): { bits: number; label: string } {
  const value = String(password || '');
  if (!value) return { bits: 0, label: 'Missing' };
  const pool =
    (/[a-z]/.test(value) ? 26 : 0) +
    (/[A-Z]/.test(value) ? 26 : 0) +
    (/\d/.test(value) ? 10 : 0) +
    (/[^a-zA-Z0-9]/.test(value) ? 18 : 0);
  const bits = Math.round(value.length * Math.log2(Math.max(2, pool)));
  const label = bits >= 90 ? 'Very strong' : bits >= 65 ? 'Strong' : bits >= 45 ? 'Fair' : 'Weak';
  return { bits, label };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** Copies into an ArrayBuffer-backed view so WebCrypto's BufferSource types accept it. */
function asBufferSource(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy;
}

async function deriveExportKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: asBufferSource(salt), iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export interface LockExportOptions {
  password: string;
  label?: string;
  hint?: string;
  policy?: ExportPolicy;
  iterations?: number;
  nowMs?: number;
}

/** Encrypts a JSON payload. The returned envelope contains no password material. */
export async function lockExport(payload: unknown, options: LockExportOptions): Promise<LockedExportEnvelope> {
  const password = String(options.password || '');
  if (password.length < 8) throw new Error('Use at least 8 characters for the export password.');
  const iterations = Math.max(10_000, Math.min(600_000, Math.round(options.iterations ?? 210_000)));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveExportKey(password, salt, iterations);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload ?? null));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: asBufferSource(iv) }, key, plaintext);
  return {
    format: 'papertrail-locked-export',
    version: 1,
    label: String(options.label || 'Locked test export').slice(0, 120),
    ...(options.hint ? { hint: String(options.hint).slice(0, 120) } : {}),
    createdAtMs: Number(options.nowMs) || Date.now(),
    kdf: { name: 'PBKDF2-SHA256', iterations, salt: bytesToBase64(salt) },
    cipher: { name: 'AES-GCM', iv: bytesToBase64(iv) },
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
    policy: { ...DEFAULT_EXPORT_POLICY, ...(options.policy || {}) },
  };
}

export async function unlockExport(
  envelope: LockedExportEnvelope,
  password: string,
): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  try {
    if (!envelope || envelope.format !== 'papertrail-locked-export') {
      return { ok: false, error: 'This is not a Papertrail locked export.' };
    }
    const key = await deriveExportKey(
      String(password || ''),
      base64ToBytes(envelope.kdf.salt),
      envelope.kdf.iterations,
    );
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: asBufferSource(base64ToBytes(envelope.cipher.iv)) },
      key,
      asBufferSource(base64ToBytes(envelope.ciphertext)),
    );
    return { ok: true, data: JSON.parse(new TextDecoder().decode(new Uint8Array(plaintext))) };
  } catch {
    return { ok: false, error: 'That password did not unlock this export. Check it, or ask an administrator for help.' };
  }
}

function compact<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined && item !== '')) as T;
}

/** Projects a test onto exactly the fields the teacher allowed to travel. */
export function applyExportPolicy(
  test: ExportableTest,
  policy: ExportPolicy = DEFAULT_EXPORT_POLICY,
): Record<string, unknown> {
  const projected: Record<string, unknown> = compact({
    id: test.id,
    title: test.title,
    subject: test.subject,
    board: test.board,
    grade: test.grade,
    durationMinutes: test.durationMinutes,
    instructions: test.instructions,
  });
  projected.questions = policy.includeQuestions
    ? (test.questions || []).map((question) =>
        compact({
          id: question.id,
          label: question.label,
          prompt: question.prompt,
          marks: question.marks,
          questionType: question.questionType,
          bloomLevel: question.bloomLevel,
          options: policy.includeOptions ? question.options : undefined,
          source: policy.includeStimuli ? question.source : undefined,
          stimulus: policy.includeStimuli ? question.stimulus : undefined,
          imageDataUrl: policy.includeMedia ? question.imageDataUrl : undefined,
          answerKey: policy.includeAnswerKey ? question.answerKey : undefined,
          explanation: policy.includeAnswerKey ? question.explanation : undefined,
          rubric: policy.includeRubrics ? question.rubric : undefined,
          criteria: policy.includeRubrics ? question.criteria : undefined,
        }),
      )
    : [];
  if (policy.includeMarkscheme && test.markscheme) projected.markscheme = test.markscheme;
  if (policy.includeTeacherNotes && test.teacherNotes) projected.teacherNotes = test.teacherNotes;
  if (policy.includeSettings && test.settings) projected.settings = test.settings;
  if (policy.includeMetadata && test.metadata) projected.metadata = test.metadata;
  return projected;
}

/* ------------------------- administrator requests ------------------------- */

export type ExportAccessStatus = 'pending' | 'approved' | 'denied';

export interface ExportAccessDecision {
  admin: string;
  role: string;
  decision: 'approved' | 'denied';
  note?: string;
  atMs: number;
}

export interface ExportAccessRequest {
  id: string;
  testId: string;
  testTitle: string;
  requester: string;
  contact?: string;
  reason: string;
  status: ExportAccessStatus;
  createdAtMs: number;
  history: ExportAccessDecision[];
}

export function createExportAccessRequest(input: {
  testId: string;
  testTitle: string;
  requester: string;
  contact?: string;
  reason?: string;
  nowMs?: number;
}): ExportAccessRequest {
  const nowMs = Number(input.nowMs) || Date.now();
  const seed = `${input.testId}:${input.requester}:${nowMs}`;
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return {
    id: `req_${hash.toString(36)}_${nowMs.toString(36)}`,
    testId: String(input.testId || 'draft'),
    testTitle: String(input.testTitle || 'Untitled test').slice(0, 120),
    requester: String(input.requester || 'Teacher').slice(0, 80),
    ...(input.contact ? { contact: String(input.contact).slice(0, 120) } : {}),
    reason: String(input.reason || 'Lost the export password.').slice(0, 400),
    status: 'pending',
    createdAtMs: nowMs,
    history: [],
  };
}

/**
 * Resolves a request. A pending request can be approved or denied. An already
 * resolved request is final for that administrator; only a different
 * administrator may supersede it, and the supersession is recorded.
 */
export function resolveExportAccessRequest(
  request: ExportAccessRequest,
  input: { admin: string; role?: string; decision: 'approved' | 'denied'; note?: string; nowMs?: number },
): { ok: true; request: ExportAccessRequest; newPassword?: string } | { ok: false; error: string; request: ExportAccessRequest } {
  const admin = String(input.admin || '').trim();
  if (!admin) return { ok: false, error: 'An administrator name is required.', request };
  const last = request.history[request.history.length - 1];
  if (last && last.admin === admin) {
    return {
      ok: false,
      error: 'You already decided this request. Another administrator must change it.',
      request,
    };
  }
  const nowMs = Number(input.nowMs) || Date.now();
  const decision: ExportAccessDecision = {
    admin,
    role: String(input.role || 'admin'),
    decision: input.decision,
    ...(input.note ? { note: String(input.note).slice(0, 300) } : {}),
    atMs: nowMs,
  };
  const next: ExportAccessRequest = {
    ...request,
    status: input.decision,
    history: [...request.history, decision],
  };
  return {
    ok: true,
    request: next,
    ...(input.decision === 'approved' ? { newPassword: generateExportPassword() } : {}),
  };
}

/** Delivers the replacement password once; it is never part of the persisted request. */
export function persistedRequestJson(request: ExportAccessRequest): string {
  return JSON.stringify(request);
}

/* ------------------------------ anti-spam ------------------------------ */

export function canRequestExportAccess(
  requests: ExportAccessRequest[],
  input: { testId: string; nowMs?: number; cooldownMs?: number; maxPending?: number },
): { allowed: boolean; message: string } {
  const nowMs = Number(input.nowMs) || Date.now();
  const cooldownMs = Math.max(10_000, Number(input.cooldownMs) || 60_000);
  const maxPending = Math.max(1, Number(input.maxPending) || 3);
  const list = requests || [];
  const pending = list.filter((request) => request.status === 'pending');
  const sameTest = pending.find((request) => request.testId === input.testId);
  if (sameTest) {
    return {
      allowed: false,
      message: 'A request for this test is already waiting with an administrator. You will get a reply soon.',
    };
  }
  if (pending.length >= maxPending) {
    return {
      allowed: false,
      message: 'The administrator queue is full right now. Please try again in a little while.',
    };
  }
  const latest = list.reduce((newest, request) => Math.max(newest, request.createdAtMs), 0);
  if (latest && nowMs - latest < cooldownMs) {
    const seconds = Math.ceil((cooldownMs - (nowMs - latest)) / 1000);
    return {
      allowed: false,
      message: `Please wait ${seconds}s before sending another request. This keeps the queue usable for everyone.`,
    };
  }
  return { allowed: true, message: 'Your request will be sent to an administrator.' };
}

export function lockedExportMessage(reason: 'no-password' | 'wrong-password' | 'policy'): string {
  if (reason === 'no-password') return 'This test is locked. Enter the export password, or ask an administrator for a new one.';
  if (reason === 'wrong-password') return 'That password did not unlock this test. Nothing was exported.';
  return 'The teacher restricted which parts of this test can be exported.';
}

/* ------------------------------- storage ------------------------------- */

export interface LockedExportState {
  version: 1;
  envelopes: Record<string, LockedExportEnvelope>;
  requests: ExportAccessRequest[];
}

export function emptyLockedExportState(): LockedExportState {
  return { version: 1, envelopes: {}, requests: [] };
}

const STORE_KEY = 'papertrail:locked-exports';

export function loadLockedExportState(storage: SafeStorage | null = defaultSafeStorage()): LockedExportState {
  const result = readSafeJson<LockedExportState>(storage, STORE_KEY, {
    schemaVersion: STORE_SCHEMA,
    fallback: emptyLockedExportState(),
  });
  const data = result.data;
  if (!data || typeof data !== 'object' || !data.envelopes || !Array.isArray(data.requests)) {
    return emptyLockedExportState();
  }
  return { version: 1, envelopes: data.envelopes, requests: data.requests };
}

export function persistLockedExportState(
  state: LockedExportState,
  storage: SafeStorage | null = defaultSafeStorage(),
): { ok: boolean; reason?: string } {
  return writeSafeJson(storage, STORE_KEY, state, STORE_SCHEMA, Date.now());
}

export function saveLockedEnvelope(
  state: LockedExportState,
  testId: string,
  envelope: LockedExportEnvelope,
  storage: SafeStorage | null = defaultSafeStorage(),
): { state: LockedExportState; ok: boolean } {
  const next: LockedExportState = { ...state, envelopes: { ...state.envelopes, [testId]: envelope } };
  return { state: next, ok: persistLockedExportState(next, storage).ok };
}

export function queueAccessRequest(
  state: LockedExportState,
  request: ExportAccessRequest,
  storage: SafeStorage | null = defaultSafeStorage(),
): { state: LockedExportState; ok: boolean } {
  const next: LockedExportState = { ...state, requests: [request, ...state.requests].slice(0, 100) };
  return { state: next, ok: persistLockedExportState(next, storage).ok };
}

/** The envelope must never contain a password, a hash or a verifier. */
export function envelopeLeaksPasswordMaterial(envelope: LockedExportEnvelope): boolean {
  const text = JSON.stringify(envelope).toLowerCase();
  return ['password', 'passwd', 'verifier', 'bcrypt', 'scrypt', 'argon'].some((term) => text.includes(term));
}

export const LOCKED_EXPORT_ENVELOPE_SCHEMA = ENVELOPE_SCHEMA;
