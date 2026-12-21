/**
 * Live AI transport for the Builder studios.
 *
 * - One AbortController per logical request; a newer request or unmount aborts
 *   the old one so stale output can never overwrite newer teacher edits.
 * - Bounded exponential backoff with jitter on 429/502/503 (max 3 attempts).
 * - Strict Zod validation of the returned payload with bounded JSON repair.
 * - Actionable diagnostics instead of silent fallbacks.
 */

import type { z } from 'zod';
import { computeRetryDelayMs, isTransientRetryableError } from '../aiRetryPolicy.ts';
import { repairJsonText } from './studioSchemas.ts';

export interface StudioDiagnostic {
  path: string;
  message: string;
}

export class StudioGenerationError extends Error {
  readonly issues: StudioDiagnostic[];
  readonly status: number | null;
  constructor(message: string, options: { issues?: StudioDiagnostic[]; status?: number | null } = {}) {
    super(message);
    this.name = 'StudioGenerationError';
    this.issues = options.issues || [];
    this.status = options.status ?? null;
  }
}

export function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { name?: string }).name === 'AbortError');
}

function abortError(): Error {
  const error = new Error('Generation cancelled.');
  error.name = 'AbortError';
  return error;
}

export interface StudioGenerateOptions<T> {
  schema: z.ZodType<T>;
  mode: 'stimulus' | 'diagram';
  system: string;
  user: string;
  seed?: string;
  signal?: AbortSignal;
  endpoint?: string;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  jitter?: () => number;
  maxAttempts?: number;
}

export interface StudioGenerateResult<T> {
  data: T;
  repaired: boolean;
  attempts: number;
  raw: string;
}

const DEFAULT_SLEEP = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Sends the prompt, retries only transient failures, validates the payload and
 * returns the typed draft. The caller owns the AbortController.
 */
export async function generateStudioPayload<T>(options: StudioGenerateOptions<T>): Promise<StudioGenerateResult<T>> {
  const fetchImpl = options.fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
  if (!fetchImpl) throw new StudioGenerationError('This browser cannot reach the AI service.');
  const sleep = options.sleep || DEFAULT_SLEEP;
  const maxAttempts = Math.max(1, Math.min(3, Math.round(options.maxAttempts ?? 3)));
  const endpoint = options.endpoint || '/api/ai/studio-generate';

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (options.signal?.aborted) throw abortError();
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
        body: JSON.stringify({
          mode: options.mode,
          system: options.system,
          user: options.user,
          seed: options.seed,
        }),
        signal: options.signal,
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        const status = response.status;
        const error = new StudioGenerationError(
          status === 429
            ? 'The AI service is rate-limiting right now. Retrying shortly.'
            : `AI generation failed (${status}). ${detail.slice(0, 200)}`.trim(),
          { status },
        );
        if (isTransientRetryableError(status) && attempt < maxAttempts) {
          await sleep(computeRetryDelayMs(attempt, options.jitter));
          continue;
        }
        throw error;
      }

      const body = await response.json().catch(() => null);
      if (body === null) throw new StudioGenerationError('The AI service returned an unreadable response.');
      const rawPayload = body && typeof body === 'object' && 'payload' in body ? (body as { payload: unknown }).payload : body;
      const raw = typeof rawPayload === 'string' ? rawPayload : JSON.stringify(rawPayload);
      const candidate = repairJsonText(rawPayload);
      const parsed = options.schema.safeParse(candidate);
      if (!parsed.success) {
        const issues = parsed.error.issues.slice(0, 8).map((issue) => ({
          path: issue.path.map(String).join('.') || '(root)',
          message: issue.message,
        }));
        throw new StudioGenerationError(
          `The generated ${options.mode} did not match the expected shape. ${issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ')}`,
          { issues },
        );
      }
      return {
        data: parsed.data,
        repaired: candidate !== rawPayload && typeof rawPayload === 'string',
        attempts: attempt,
        raw,
      };
    } catch (error: any) {
      if (isAbortError(error) || options.signal?.aborted) throw isAbortError(error) ? error : abortError();
      if (error instanceof StudioGenerationError) throw error;
      if (attempt < maxAttempts && isTransientRetryableError(error)) {
        await sleep(computeRetryDelayMs(attempt, options.jitter));
        continue;
      }
      throw new StudioGenerationError(error?.message || 'Could not reach the AI service.', { status: error?.status ?? null });
    }
  }
  throw new StudioGenerationError('AI generation failed after retries.');
}

/** Hard ceiling for one studio generation round-trip (including retries of a single attempt). */
export const STUDIO_REQUEST_TIMEOUT_MS = 25_000;

/** Small controller helper so studios can cancel on unmount and re-trigger. */
export class StudioRequestController {
  private controller: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private timedOut = false;

  begin(timeoutMs: number = STUDIO_REQUEST_TIMEOUT_MS): AbortSignal {
    this.cancel();
    this.controller = new AbortController();
    this.timedOut = false;
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      this.timer = setTimeout(() => {
        this.timedOut = true;
        this.controller?.abort();
      }, timeoutMs);
    }
    return this.controller.signal;
  }

  cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.controller?.abort();
    this.controller = null;
  }

  get active(): boolean {
    return Boolean(this.controller && !this.controller.signal.aborted);
  }

  get didTimeOut(): boolean {
    return this.timedOut;
  }
}
