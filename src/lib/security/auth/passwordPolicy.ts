/**
 * Smart password policy and strength analyzer.
 *
 * Client-safe: no Node APIs. Scores entropy and rejects weak, common or
 * repetitive passwords with clear, actionable feedback.
 */

export const MIN_PASSWORD_LENGTH = 12;
export const RECOMMENDED_ENTROPY_BITS = 60;

export type PasswordStrength = 'weak' | 'fair' | 'strong' | 'excellent';

export interface PasswordCheck {
  id: string;
  label: string;
  passed: boolean;
  required: boolean;
  detail?: string;
}

export interface PasswordAnalysis {
  ok: boolean;
  score: 0 | 1 | 2 | 3 | 4;
  strength: PasswordStrength;
  entropyBits: number;
  length: number;
  checks: PasswordCheck[];
  feedback: string[];
}

export interface PasswordContext {
  email?: string;
  username?: string;
  displayName?: string;
}

/**
 * Common passwords and stems, checked after leetspeak normalization and as
 * substrings. Deliberately compact - the entropy + pattern checks catch the
 * rest, and a full dictionary belongs in a data file, not source.
 */
export const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password123', 'passw0rd', 'p@ssword', 'p@ssw0rd',
  '123456', '1234567', '12345678', '123456789', '1234567890', '12345678910',
  'qwerty', 'qwerty123', 'qwertyuiop', 'azerty', 'letmein', 'welcome',
  'welcome1', 'admin', 'admin123', 'root', 'toor', 'iloveyou', 'monkey',
  'dragon', 'sunshine', 'princess', 'football', 'baseball', 'abc123',
  'abcdef', 'abcdefg', 'abcdefgh', 'trustno1', 'master', 'shadow', 'superman',
  'batman', 'login', 'access', 'flower', 'hello', 'hello123', 'freedom',
  'whatever', 'starwars', 'computer', 'internet', 'samsung', 'google',
  'student', 'teacher', 'school', 'exam', 'papertrail', 'assessprep',
  'changeme', 'secret', 'default', 'test1234', 'temp1234', 'mysecret',
]);

const SEQUENCES = [
  'abcdefghijklmnopqrstuvwxyz',
  '01234567890',
  'qwertyuiop',
  'asdfghjkl',
  'zxcvbnm',
];

const LEET_MAP: Record<string, string> = {
  '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', $: 's', '!': 'i',
};

function normalizeLeet(value: string): string {
  return value
    .toLowerCase()
    .split('')
    .map((char) => LEET_MAP[char] ?? char)
    .join('');
}

function characterSpaceSize(password: string): number {
  let space = 0;
  if (/[a-z]/.test(password)) space += 26;
  if (/[A-Z]/.test(password)) space += 26;
  if (/[0-9]/.test(password)) space += 10;
  if (/[^A-Za-z0-9]/.test(password)) space += 33;
  return Math.max(space, 1);
}

function longestRun(value: string): number {
  let longest = 1;
  let current = 1;
  for (let i = 1; i < value.length; i += 1) {
    current = value[i] === value[i - 1] ? current + 1 : 1;
    longest = Math.max(longest, current);
  }
  return value.length === 0 ? 0 : longest;
}

/** Longest repeated block, e.g. "abcabcabc" -> 3. */
function repeatedBlockLength(value: string): number {
  const lower = value.toLowerCase();
  for (let size = Math.floor(lower.length / 2); size >= 2; size -= 1) {
    const unit = lower.slice(0, size);
    let repeats = 1;
    while (lower.slice(repeats * size, (repeats + 1) * size) === unit) repeats += 1;
    if (repeats * size >= lower.length * 0.75 && repeats >= 2) return size;
  }
  return 0;
}

function hasSequentialRun(value: string): boolean {
  const lower = value.toLowerCase();
  for (const sequence of SEQUENCES) {
    for (let i = 0; i + 4 <= sequence.length; i += 1) {
      const forward = sequence.slice(i, i + 4);
      const backward = [...forward].reverse().join('');
      if (lower.includes(forward) || lower.includes(backward)) return true;
    }
  }
  return false;
}

function containsPersonalInfo(password: string, context: PasswordContext): boolean {
  const normalizedPassword = password.toLowerCase().replace(/[^a-z0-9]/g, '');
  const nameTokens = String(context.displayName || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const candidates = [
    context.username,
    context.displayName,
    ...nameTokens,
    context.email?.split('@')[0],
    context.email,
  ];
  return candidates.some((candidate) => {
    const clean = String(candidate || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    return clean.length >= 3 && normalizedPassword.includes(clean);
  });
}

function entropyEstimate(password: string): number {
  if (!password) return 0;
  const rawBits = password.length * Math.log2(characterSpaceSize(password));
  let penalty = 1;
  if (longestRun(password) >= 3) penalty *= 0.7;
  if (repeatedBlockLength(password) > 0) penalty *= 0.55;
  if (hasSequentialRun(password)) penalty *= 0.7;
  const unique = new Set(password).size;
  if (unique <= 4) penalty *= 0.5;
  return Math.round(rawBits * penalty * 10) / 10;
}

export function analyzePassword(password: string, context: PasswordContext = {}): PasswordAnalysis {
  const value = String(password ?? '');
  const lower = value.toLowerCase();
  const normalized = normalizeLeet(value);
  const length = value.length;
  const classes = [
    /[a-z]/.test(value),
    /[A-Z]/.test(value),
    /[0-9]/.test(value),
    /[^A-Za-z0-9]/.test(value),
  ].filter(Boolean).length;
  const entropyBits = entropyEstimate(value);
  const commonHit =
    COMMON_PASSWORDS.has(lower) ||
    COMMON_PASSWORDS.has(normalized) ||
    [...COMMON_PASSWORDS].some((entry) => entry.length >= 5 && normalized.includes(entry));
  const run = longestRun(value);
  const repeatedBlock = repeatedBlockLength(value);
  const sequential = hasSequentialRun(value);
  const personal = containsPersonalInfo(value, context);

  const checks: PasswordCheck[] = [
    {
      id: 'length',
      label: `At least ${MIN_PASSWORD_LENGTH} characters`,
      passed: length >= MIN_PASSWORD_LENGTH,
      required: true,
      detail: length >= MIN_PASSWORD_LENGTH ? undefined : `Currently ${length}.`,
    },
    {
      id: 'classes',
      label: 'Mix at least 3 character sets (lower, upper, digit, symbol)',
      passed: classes >= 3,
      required: true,
      detail: `Detected ${classes} of 4.`,
    },
    {
      id: 'common',
      label: 'Not a common or dictionary password',
      passed: !commonHit,
      required: true,
      detail: commonHit ? 'This resembles a widely used password.' : undefined,
    },
    {
      id: 'repetition',
      label: 'No long runs or repeated blocks',
      passed: run < 4 && repeatedBlock === 0,
      required: true,
      detail: run >= 4 ? `"${value[0]}" repeats ${run} times.` : repeatedBlock ? 'A block repeats through most of the password.' : undefined,
    },
    {
      id: 'sequence',
      label: 'No keyboard or alphabet sequences',
      passed: !sequential,
      required: true,
      detail: sequential ? 'Avoid runs like "abcd", "1234" or "qwerty".' : undefined,
    },
    {
      id: 'personal',
      label: 'Does not contain your name, username or email',
      passed: !personal,
      required: true,
    },
    {
      id: 'entropy',
      label: `Estimated entropy of at least ${RECOMMENDED_ENTROPY_BITS} bits`,
      passed: entropyBits >= RECOMMENDED_ENTROPY_BITS,
      required: true,
      detail: `${entropyBits.toFixed(1)} bits estimated.`,
    },
  ];

  const requiredPassed = checks.filter((check) => check.required && check.passed).length;
  const requiredTotal = checks.filter((check) => check.required).length;
  const ok = requiredPassed === requiredTotal && length > 0;

  let score: PasswordAnalysis['score'] = 0;
  if (ok && entropyBits >= 100) score = 4;
  else if (ok && entropyBits >= 80) score = 3;
  else if (ok) score = 2;
  else if (requiredPassed >= requiredTotal - 2 && length >= 8) score = 1;

  const strength: PasswordStrength =
    score >= 4 ? 'excellent' : score === 3 ? 'strong' : score === 2 ? 'fair' : 'weak';

  const feedback: string[] = [];
  if (length < MIN_PASSWORD_LENGTH) feedback.push(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
  if (classes < 3) feedback.push('Mix upper case, lower case, digits and symbols.');
  if (commonHit) feedback.push('Avoid common words, names, and school or product names.');
  if (run >= 4) feedback.push('Break up repeated characters.');
  if (repeatedBlock) feedback.push('Avoid repeating the same block.');
  if (sequential) feedback.push('Avoid keyboard or alphabet sequences.');
  if (personal) feedback.push('Do not use your name, username or email.');
  if (entropyBits < RECOMMENDED_ENTROPY_BITS && length >= MIN_PASSWORD_LENGTH) {
    feedback.push('Add more unique characters or length to raise entropy.');
  }
  if (feedback.length === 0) feedback.push('Strong password. Store it in a password manager.');

  return { ok, score, strength, entropyBits, length, checks, feedback };
}

export function validatePassword(
  password: string,
  context: PasswordContext = {},
): { ok: true; analysis: PasswordAnalysis } | { ok: false; error: string; analysis: PasswordAnalysis } {
  const analysis = analyzePassword(password, context);
  if (analysis.ok) return { ok: true, analysis };
  return {
    ok: false,
    error: analysis.feedback[0] || 'Choose a stronger password.',
    analysis,
  };
}
