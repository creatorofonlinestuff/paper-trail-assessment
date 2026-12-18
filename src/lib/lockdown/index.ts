import type {
  CustomLockdownPolicy,
  LockdownBadge,
  LockdownContext,
  LockdownDecision,
  LockdownMode,
  LockdownStrategy,
} from './types.ts';
import {
  CustomLockdownStrategy,
  NormalLockdownStrategy,
  SebLockdownStrategy,
} from './strategies.ts';

export * from './types.ts';
export {
  CustomLockdownStrategy,
  NormalLockdownStrategy,
  SebLockdownStrategy,
  createDeviceHandshake,
  verifyDeviceHandshake,
} from './strategies.ts';

/** Maps stored delivery-mode strings onto the three lockdown modes. */
export function normalizeLockdownMode(value: unknown): LockdownMode {
  const raw = String(value ?? '')
    .trim()
    .toLowerCase();
  if (['seb', 'safe_exam_browser', 'safe-exam-browser', 'safeexambrowser'].includes(raw)) return 'seb';
  if (['custom', 'external', 'kiosk', 'lockdown_app', 'custom_lockdown'].includes(raw)) return 'custom';
  return 'normal';
}

export function createLockdownStrategies(
  policy: CustomLockdownPolicy = {},
): Record<LockdownMode, LockdownStrategy> {
  return {
    normal: new NormalLockdownStrategy(),
    seb: new SebLockdownStrategy(),
    custom: new CustomLockdownStrategy(policy),
  };
}

export async function evaluateLockdown(
  mode: unknown,
  context: LockdownContext = {},
  policy: CustomLockdownPolicy = {},
): Promise<LockdownDecision> {
  const normalized = normalizeLockdownMode(mode);
  const strategy = createLockdownStrategies(policy)[normalized];
  return strategy.evaluate(context);
}

/** Student-facing badge for encrypted-at-rest/in-transit exam content. */
export function encryptionStatusBadge(sealed: boolean): LockdownBadge {
  return sealed
    ? { label: 'Exam content sealed · AES-256-GCM', tone: 'success' }
    : { label: 'Encryption inactive', tone: 'warning' };
}
