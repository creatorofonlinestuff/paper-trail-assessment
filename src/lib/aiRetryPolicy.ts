/**
 * Pure AI Gateway Retry, Exponential Backoff & Plain Messaging Policy
 *
 * Implements the deterministic retry and fallback chain:
 *   1. Retry the same model up to 3 attempts on transient upstream codes (503, 429, 502, 504)
 *      with exponential backoff + jitter (~1s, 2s, 4s).
 *   2. Never retry permanent client errors (400, 401, 402, 403, 404).
 *   3. Try fallback model in provider registry, then next provider in chain.
 *   4. Return structured errors & plain-language user copy with zero "503" or "cloud" leak to students.
 */

export const NON_RETRYABLE_STATUS_CODES = new Set([400, 401, 402, 403, 404]);
export const TRANSIENT_RETRYABLE_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504]);

export const MAX_ATTEMPTS_PER_MODEL = 3;
export const RETRY_BASE_DELAY_MS = 1000;

export interface GatewayAttemptLog {
  provider: string;
  model: string;
  attempt: number;
  statusCode: number | null;
  transient: boolean;
  delayMs: number;
  error?: string;
}

export function extractHttpStatusCode(errOrStatus: unknown): number | null {
  if (typeof errOrStatus === 'number' && Number.isFinite(errOrStatus)) {
    return Math.round(errOrStatus);
  }
  if (errOrStatus && typeof errOrStatus === 'object') {
    const obj = errOrStatus as Record<string, unknown>;
    const direct = Number(obj.status ?? obj.statusCode ?? obj.code);
    if (Number.isFinite(direct) && direct >= 100 && direct <= 599) {
      return Math.round(direct);
    }
    const msg = String(obj.message || '');
    const m = msg.match(/\bHTTP\s+(\d{3})\b|\bstatus[:\s]+(\d{3})\b|\b(4\d{2}|5\d{2})\b/i);
    if (m) {
      const code = Number(m[1] || m[2] || m[3]);
      if (Number.isFinite(code)) return code;
    }
  }
  if (typeof errOrStatus === 'string') {
    const m = errOrStatus.match(/\bHTTP\s+(\d{3})\b|\bstatus[:\s]+(\d{3})\b|\b(4\d{2}|5\d{2})\b/i);
    if (m) {
      const code = Number(m[1] || m[2] || m[3]);
      if (Number.isFinite(code)) return code;
    }
  }
  return null;
}

export function isTransientRetryableError(errOrStatus: unknown): boolean {
  const status = extractHttpStatusCode(errOrStatus);
  if (status !== null) {
    if (NON_RETRYABLE_STATUS_CODES.has(status)) return false;
    return TRANSIENT_RETRYABLE_STATUS_CODES.has(status);
  }
  const msg =
    typeof errOrStatus === 'string'
      ? errOrStatus
      : String((errOrStatus as Record<string, unknown> | null)?.message || '');
  if (/bad request|invalid argument|permission|forbidden|unauthorized|payment required|insufficient_quota/i.test(msg)) {
    return false;
  }
  return /overloaded|unavailable|rate\s*limit|too many requests|timeout|timed out|etimedout|econnreset|fetch failed|try again/i.test(
    msg,
  );
}

export function isModelDeprecatedOrMissing(errOrStatus: unknown): boolean {
  const status = extractHttpStatusCode(errOrStatus);
  if (status === 404) return true;
  const msg =
    typeof errOrStatus === 'string'
      ? errOrStatus
      : String((errOrStatus as Record<string, unknown> | null)?.message || '');
  return /404|no longer available|not found|deprecated|no provider serves|unknown model/i.test(msg);
}

/**
 * Exponential backoff with jitter:
 * retryAfterAttempt = 1 -> 1000ms (+0..250ms jitter)
 * retryAfterAttempt = 2 -> 2000ms (+0..500ms jitter)
 * retryAfterAttempt = 3 -> 4000ms (+0..1000ms jitter)
 */
export function computeRetryDelayMs(
  retryIndex: number,
  jitterFn: () => number = Math.random,
  baseDelayMs: number = RETRY_BASE_DELAY_MS,
): number {
  const exp = Math.max(0, Math.floor(retryIndex) - 1);
  const base = baseDelayMs * Math.pow(2, exp);
  const rawJitter = Number(jitterFn());
  const clampedJitter = Number.isFinite(rawJitter) ? Math.max(0, Math.min(1, rawJitter)) : 0.5;
  return Math.round(base + base * 0.25 * clampedJitter);
}

export async function runModelRetryLoop<T>(params: {
  provider: string;
  model: string;
  invoke: (attemptNumber: number) => Promise<T>;
  maxAttempts?: number;
  baseDelayMs?: number;
  jitterFn?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onAttemptFailed?: (log: GatewayAttemptLog) => void;
}): Promise<T> {
  const maxAttempts = Math.max(1, params.maxAttempts ?? MAX_ATTEMPTS_PER_MODEL);
  const sleep =
    params.sleep || ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await params.invoke(attempt);
    } catch (err) {
      lastError = err;
      const statusCode = extractHttpStatusCode(err);
      const transient = isTransientRetryableError(err);
      const canRetry = transient && attempt < maxAttempts;
      const delayMs = canRetry
        ? computeRetryDelayMs(attempt, params.jitterFn, params.baseDelayMs ?? RETRY_BASE_DELAY_MS)
        : 0;

      params.onAttemptFailed?.({
        provider: params.provider,
        model: params.model,
        attempt,
        statusCode,
        transient,
        delayMs,
        error: String((err as any)?.message || err || 'Unknown error'),
      });

      if (!canRetry) {
        throw err;
      }
      if (delayMs > 0) {
        await sleep(delayMs);
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError || 'Request failed'));
}

export type PlainNoticeKind = 'palette' | 'grading' | 'chat' | 'alignment' | 'generic';

export function buildPlainAiBusyMessage(
  kind: PlainNoticeKind,
  role: 'teacher' | 'student' = 'teacher',
): string {
  if (kind === 'palette') {
    return "Smart help is busy right now. Here are 3 ready-to-use palettes. We'll improve them in the background and let you know.";
  }
  if (kind === 'grading') {
    return role === 'teacher'
      ? "Smart grading is busy right now. Auto-grading is paused so unreviewed guesses aren't saved — you can mark manually or wait for auto-retry."
      : 'Feedback helper is taking a moment to respond. Your work is saved safely.';
  }
  if (kind === 'alignment') {
    return 'Using built-in TEKS standard matching right now. Suggested alignments are marked clearly for your review.';
  }
  if (kind === 'chat') {
    return role === 'student'
      ? "Study helper is taking a moment to catch up — using your built-in study guide for now and checking again shortly."
      : "Smart assistant is busy right now — answered with the built-in guide and queued background refinement.";
  }
  return role === 'student'
    ? 'Smart help is busy right now — using the built-in workspace tools so you can keep going.'
    : "Smart help is busy right now — your local workspace tools stay ready and we'll retry in the background.";
}

export function sanitizeUserMessageForRole(
  message: string,
  role: 'teacher' | 'student' = 'student',
): string {
  const clean = String(message || '').trim();
  if (!clean) return buildPlainAiBusyMessage('generic', role);
  if (role === 'student' && /\b(503|502|504|429|http\s*5\d{2}|cloud)\b/i.test(clean)) {
    return buildPlainAiBusyMessage('chat', 'student');
  }
  return clean;
}

