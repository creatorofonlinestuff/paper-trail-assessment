/**
 * Cryptographically secure credential generation for exam security.
 *
 * Every random value comes from Node's CSPRNG (`randomInt` / `randomBytes`).
 * Math.random is never used. Generated plaintext is returned to the caller and
 * never logged or persisted by this module.
 */

import crypto from 'node:crypto';

export const PASSWORD_LENGTH_MIN = 16;
export const PASSWORD_LENGTH_MAX = 64;

const FULL_UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const FULL_LOWER = 'abcdefghijklmnopqrstuvwxyz';
const FULL_DIGITS = '0123456789';
const FULL_SYMBOLS = '!@#$%^&*()-_=+[]{};:,.?/';
const AMBIGUOUS = /[0O1lI|`'"]/g;

/** Join-code alphabet without look-alike characters. */
export const JOIN_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Small diceware-style list; longer lists raise bits per word. */
export const PASSPHRASE_WORDS = [
  'amber', 'anchor', 'apple', 'april', 'arrow', 'atlas', 'autumn', 'bamboo',
  'beacon', 'berry', 'birch', 'blossom', 'blue', 'breeze', 'bridge', 'bronze',
  'brook', 'cabin', 'candle', 'canyon', 'cedar', 'chalk', 'cherry', 'cinder',
  'cider', 'citrus', 'clover', 'coast', 'copper', 'coral', 'cotton', 'cove',
  'crane', 'creek', 'crest', 'crimson', 'crystal', 'dawn', 'delta', 'desert',
  'dewy', 'dune', 'dusk', 'eagle', 'echo', 'ember', 'emerald', 'falcon',
  'fern', 'field', 'fig', 'fjord', 'flint', 'flora', 'forest', 'frost',
  'garnet', 'ginger', 'glacier', 'glade', 'gold', 'granite', 'grape', 'grove',
  'harbor', 'hazel', 'heath', 'honey', 'horizon', 'indigo', 'iris', 'island',
  'ivory', 'jade', 'jasmine', 'juniper', 'kelp', 'lagoon', 'lake', 'lantern',
  'lark', 'laurel', 'leaf', 'lemon', 'lilac', 'lily', 'linden', 'lotus',
  'lunar', 'maple', 'marble', 'meadow', 'mesa', 'mint', 'mist', 'moon',
  'moss', 'mountain', 'myrtle', 'navy', 'nectar', 'night', 'north', 'oak',
  'oasis', 'ocean', 'olive', 'onyx', 'opal', 'orchid', 'otter', 'palm',
  'pearl', 'pebble', 'pepper', 'petal', 'pine', 'plum', 'pond', 'poppy',
  'prairie', 'quartz', 'quill', 'rain', 'raven', 'reef', 'river', 'robin',
  'rose', 'ruby', 'rust', 'saffron', 'sage', 'sand', 'scarlet', 'sea',
  'sequoia', 'shade', 'shell', 'silver', 'sky', 'slate', 'snow', 'solar',
  'sparrow', 'spice', 'spruce', 'star', 'stone', 'storm', 'stream', 'summit',
  'sunset', 'surf', 'swan', 'tamarind', 'teal', 'thorn', 'thunder', 'tide',
  'timber', 'topaz', 'trail', 'tulip', 'tundra', 'turtle', 'twilight', 'valley',
  'velvet', 'violet', 'vista', 'walnut', 'wave', 'willow', 'wind', 'winter',
  'wren', 'zephyr', 'zinnia',
];

export interface PasswordOptions {
  length?: number;
  includeUppercase?: boolean;
  includeLowercase?: boolean;
  includeNumbers?: boolean;
  includeSymbols?: boolean;
  excludeAmbiguous?: boolean;
}

export interface PasswordResult {
  password: string;
  length: number;
  poolSize: number;
  entropyBits: number;
  strength: 'weak' | 'strong' | 'unbreakable';
  crackTimeLabel: string;
  characterClasses: string[];
}

function clampLength(value: unknown): number {
  const parsed = Math.round(Number(value) || 24);
  return Math.max(PASSWORD_LENGTH_MIN, Math.min(PASSWORD_LENGTH_MAX, parsed));
}

function withoutAmbiguous(chars: string): string {
  return chars.replace(AMBIGUOUS, '');
}

function secureShuffle(items: string[]): string[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swap = crypto.randomInt(index + 1);
    [result[index], result[swap]] = [result[swap], result[index]];
  }
  return result;
}

export function estimateEntropyBits(length: number, poolSize: number): number {
  if (length <= 0 || poolSize <= 1) return 0;
  return Math.round(length * Math.log2(poolSize) * 10) / 10;
}

/** Average-case crack time at 10^12 guesses/second (offline GPU attacker). */
export function crackTimeLabel(entropyBits: number, guessesPerSecond = 1e12): string {
  const seconds = Math.pow(2, Math.max(0, entropyBits) - 1) / guessesPerSecond;
  if (seconds < 1) return 'instantly';
  if (seconds < 60) return `${Math.round(seconds)} seconds`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} minutes`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)} hours`;
  if (seconds < 31_536_000) return `${Math.round(seconds / 86_400)} days`;
  const years = seconds / 31_536_000;
  if (years < 1_000) return `${Math.round(years)} years`;
  if (years < 1_000_000) return `${Math.round(years / 1_000)} thousand years`;
  return 'millions of years';
}

export function strengthLabel(entropyBits: number): PasswordResult['strength'] {
  if (entropyBits >= 100) return 'unbreakable';
  if (entropyBits >= 60) return 'strong';
  return 'weak';
}

/** Guarantees at least one character from every requested class. */
export function generateExamPassword(options: PasswordOptions = {}): PasswordResult {
  const length = clampLength(options.length);
  const includeUppercase = options.includeUppercase !== false;
  const includeLowercase = options.includeLowercase !== false;
  const includeNumbers = options.includeNumbers !== false;
  const includeSymbols = options.includeSymbols !== false;
  const excludeAmbiguous = options.excludeAmbiguous === true;

  const classes: Array<{ name: string; chars: string }> = [];
  if (includeUppercase) classes.push({ name: 'uppercase', chars: excludeAmbiguous ? withoutAmbiguous(FULL_UPPER) : FULL_UPPER });
  if (includeLowercase) classes.push({ name: 'lowercase', chars: excludeAmbiguous ? withoutAmbiguous(FULL_LOWER) : FULL_LOWER });
  if (includeNumbers) classes.push({ name: 'numbers', chars: excludeAmbiguous ? withoutAmbiguous(FULL_DIGITS) : FULL_DIGITS });
  if (includeSymbols) classes.push({ name: 'symbols', chars: FULL_SYMBOLS });
  if (!classes.length) classes.push({ name: 'lowercase', chars: FULL_LOWER });

  const pool = classes.map((entry) => entry.chars).join('');
  const guaranteed = classes.map((entry) => entry.chars[crypto.randomInt(entry.chars.length)]);
  const remaining = Math.max(0, length - guaranteed.length);
  const filler = Array.from({ length: remaining }, () => pool[crypto.randomInt(pool.length)]);
  const password = secureShuffle([...guaranteed, ...filler]).join('');

  const entropyBits = estimateEntropyBits(length, pool.length);
  return {
    password,
    length,
    poolSize: pool.length,
    entropyBits,
    strength: strengthLabel(entropyBits),
    crackTimeLabel: crackTimeLabel(entropyBits),
    characterClasses: classes.map((entry) => entry.name),
  };
}

export interface PassphraseOptions {
  words?: number;
  separator?: string;
  capitalize?: boolean;
  injectNumber?: boolean;
  wordsList?: string[];
}

export interface PassphraseResult {
  passphrase: string;
  wordCount: number;
  entropyBits: number;
  strength: PasswordResult['strength'];
  crackTimeLabel: string;
}

export function generatePassphrase(options: PassphraseOptions = {}): PassphraseResult {
  const list = (options.wordsList && options.wordsList.length >= 32 ? options.wordsList : PASSPHRASE_WORDS).map((word) =>
    String(word).toLowerCase().replace(/[^a-z]/g, ''),
  ).filter(Boolean);
  const wordCount = Math.max(3, Math.min(8, Math.round(Number(options.words || 5))));
  const separator = String(options.separator ?? '-').slice(0, 3) || '-';
  const chosen = Array.from({ length: wordCount }, () => list[crypto.randomInt(list.length)]);
  const words = chosen.map((word, index) =>
    options.capitalize ? word.charAt(0).toUpperCase() + word.slice(1) : index === 0 && options.capitalize ? word.charAt(0).toUpperCase() + word.slice(1) : word,
  );
  const number = options.injectNumber !== false ? String(crypto.randomInt(10, 100)) : '';
  const passphrase = `${words.join(separator)}${number ? separator + number : ''}`;
  const entropyBits =
    Math.round((wordCount * Math.log2(list.length) + (number ? Math.log2(90) : 0)) * 10) / 10;
  return {
    passphrase,
    wordCount,
    entropyBits,
    strength: strengthLabel(entropyBits),
    crackTimeLabel: crackTimeLabel(entropyBits),
  };
}

export interface JoinCodeOptions {
  prefix?: string;
  segments?: number;
  segmentLength?: number;
  alphabet?: string;
}

export function generateJoinCode(options: JoinCodeOptions = {}): string {
  const alphabet = String(options.alphabet || JOIN_CODE_ALPHABET).replace(AMBIGUOUS, '');
  const segments = Math.max(1, Math.min(4, Math.round(Number(options.segments || 2))));
  const segmentLength = Math.max(3, Math.min(8, Math.round(Number(options.segmentLength || 4))));
  const prefix = String(options.prefix || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  const parts = Array.from({ length: segments }, () =>
    Array.from({ length: segmentLength }, () => alphabet[crypto.randomInt(alphabet.length)]).join(''),
  );
  return [prefix, ...parts].filter(Boolean).join('-');
}

export interface SignedJoinCode {
  code: string;
  token: string;
  expiresAtMs: number;
  issuedAtMs: number;
  signature: string;
}

export interface JoinCodeVerification {
  ok: boolean;
  reason: string;
  code: string | null;
  expiresAtMs: number | null;
}

function signPayload(payload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

/** Signs a code so it cannot be guessed or forged: code.expiry.signature. */
export function signJoinCode(
  code: string,
  secret: string,
  options: { expiresAtMs?: number; nowMs?: number; ttlMinutes?: number } = {},
): SignedJoinCode {
  if (!secret) throw new Error('A signing secret is required.');
  const nowMs = options.nowMs ?? Date.now();
  const expiresAtMs = options.expiresAtMs ?? nowMs + Math.max(1, options.ttlMinutes ?? 120) * 60_000;
  const clean = String(code || '').trim().toUpperCase();
  const expiry = Math.floor(expiresAtMs / 1000).toString(36);
  const signature = signPayload(`${clean}|${expiry}`, secret);
  return { code: clean, token: `${clean}.${expiry}.${signature}`, expiresAtMs, issuedAtMs: nowMs, signature };
}

export function verifyJoinCode(
  token: string,
  secret: string,
  options: { nowMs?: number; usedCodes?: Set<string> | string[] } = {},
): JoinCodeVerification {
  const nowMs = options.nowMs ?? Date.now();
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || !secret) {
    return { ok: false, reason: 'Malformed or unsigned code.', code: null, expiresAtMs: null };
  }
  const [code, expiryText, signature] = parts;
  const expiresAtMs = Number.parseInt(expiryText, 36) * 1000;
  if (!Number.isFinite(expiresAtMs)) {
    return { ok: false, reason: 'Malformed expiry.', code, expiresAtMs: null };
  }
  const expected = signPayload(`${code}|${expiryText}`, secret);
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) {
    return { ok: false, reason: 'Signature does not match.', code, expiresAtMs };
  }
  if (expiresAtMs <= nowMs) {
    return { ok: false, reason: 'Code has expired.', code, expiresAtMs };
  }
  const used = options.usedCodes instanceof Set ? options.usedCodes.has(code) : new Set(options.usedCodes || []).has(code);
  if (used) {
    return { ok: false, reason: 'Code was already used.', code, expiresAtMs };
  }
  return { ok: true, reason: 'Code is valid.', code, expiresAtMs };
}

export interface StudentPinBatch {
  codes: SignedJoinCode[];
  expiresAtMs: number;
  alphabet: string;
}

/** Collision-free batch: every code is unique before signing. */
export function generateStudentPinBatch(options: {
  count: number;
  secret: string;
  prefix?: string;
  expiresAtMs?: number;
  nowMs?: number;
  existingCodes?: string[];
  segments?: number;
  segmentLength?: number;
}): StudentPinBatch {
  const count = Math.max(1, Math.min(500, Math.round(Number(options.count || 10))));
  const nowMs = options.nowMs ?? Date.now();
  const expiresAtMs = options.expiresAtMs ?? nowMs + 120 * 60_000;
  const seen = new Set((options.existingCodes || []).map((code) => String(code).toUpperCase()));
  const codes: SignedJoinCode[] = [];
  let guard = 0;
  while (codes.length < count && guard < count * 50) {
    guard += 1;
    const code = generateJoinCode({ prefix: options.prefix, segments: options.segments, segmentLength: options.segmentLength });
    if (seen.has(code)) continue;
    seen.add(code);
    codes.push(signJoinCode(code, options.secret, { expiresAtMs, nowMs }));
  }
  return { codes, expiresAtMs, alphabet: JOIN_CODE_ALPHABET };
}
