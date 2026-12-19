/**
 * Atomic single-use join-code consumption.
 *
 * The store's `tryInsert` must be atomic (a primary-key insert with
 * ON CONFLICT DO NOTHING). Because consumption is recorded server-side, a code
 * can never be replayed across sessions even if the caller forgets its used set.
 */

import { verifyJoinCode } from './credentialGenerator.ts';

export interface JoinCodeRedemption {
  code: string;
  consumedBy: string;
  expiresAtMs: number;
}

export interface JoinCodeRedemptionStore {
  /** Returns true only for the caller that created the row. */
  tryInsert(record: JoinCodeRedemption): Promise<boolean>;
  get(code: string): Promise<{ consumedBy: string; usedAtMs: number } | null>;
}

export interface ConsumeJoinCodeResult {
  ok: boolean;
  statusCode: number;
  reason: string;
  code?: string;
  expiresAtMs?: number;
  consumedBy?: string;
}

export async function consumeJoinCode(input: {
  store: JoinCodeRedemptionStore;
  token: string;
  secret: string;
  consumedBy: string;
  nowMs?: number;
}): Promise<ConsumeJoinCodeResult> {
  const consumer = String(input.consumedBy || '').trim();
  if (!consumer) return { ok: false, statusCode: 401, reason: 'Sign in before redeeming a code.' };

  const verification = verifyJoinCode(input.token, input.secret, { nowMs: input.nowMs });
  if (!verification.ok || !verification.code || !verification.expiresAtMs) {
    const expired = verification.reason === 'Code has expired.';
    return {
      ok: false,
      statusCode: expired ? 410 : 403,
      reason: verification.reason,
      code: verification.code ?? undefined,
    };
  }

  const inserted = await input.store.tryInsert({
    code: verification.code,
    consumedBy: consumer,
    expiresAtMs: verification.expiresAtMs,
  });
  if (!inserted) {
    const existing = await input.store.get(verification.code);
    return {
      ok: false,
      statusCode: 409,
      reason:
        existing?.consumedBy === consumer
          ? 'You already used this code.'
          : 'This code has already been used.',
      code: verification.code,
      expiresAtMs: verification.expiresAtMs,
    };
  }

  return {
    ok: true,
    statusCode: 200,
    reason: 'Code accepted.',
    code: verification.code,
    expiresAtMs: verification.expiresAtMs,
    consumedBy: consumer,
  };
}
