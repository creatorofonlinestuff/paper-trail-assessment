/**
 * Versioned, self-healing localStorage layer.
 *
 * Every read/write is wrapped: corrupted JSON, schema drift, private-mode
 * exceptions and quota errors degrade to a caller-provided fallback instead of
 * crashing the app or blanking a screen. Corrupt values are quarantined (one
 * bounded slot per key) so they can be inspected without growing storage.
 */

export interface SafeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SafeEnvelope<T = unknown> {
  schemaVersion: number;
  savedAt: number;
  data: T;
}

export type SafeReadReason =
  | 'ok'
  | 'missing'
  | 'corrupt'
  | 'version_mismatch'
  | 'migrated'
  | 'backup_restored'
  | 'unavailable';

export interface SafeReadResult<T> {
  data: T;
  recovered: boolean;
  reason: SafeReadReason;
  storedVersion: number | null;
}

export interface SafeReadOptions<T> {
  schemaVersion: number;
  fallback: T;
  migrate?: (data: unknown, fromVersion: number) => T | null;
  quarantineMaxChars?: number;
  nowMs?: number;
  /** Set false when stale data must never be resurrected (e.g. derived caches). */
  restoreFromBackup?: boolean;
}

export function defaultSafeStorage(): SafeStorage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function quarantine(storage: SafeStorage, key: string, raw: string, maxChars: number): void {
  try {
    storage.setItem(`${key}::corrupt`, raw.slice(0, Math.max(200, maxChars)));
  } catch {
    // quarantine is best-effort
  }
  try {
    storage.removeItem(key);
  } catch {
    // ignore
  }
}

function isEnvelope(value: unknown): value is SafeEnvelope {
  return Boolean(
    value &&
      typeof value === 'object' &&
      typeof (value as SafeEnvelope).schemaVersion === 'number' &&
      'data' in (value as Record<string, unknown>),
  );
}

export const BACKUP_KEY_SUFFIX = '::backup';

export function backupKeyFor(key: string): string {
  return `${key}${BACKUP_KEY_SUFFIX}`;
}

/**
 * Reads the mirrored backup slot. Returns null unless it holds a valid
 * envelope at the expected schema version (or a successful migration).
 */
function readBackup<T>(storage: SafeStorage, key: string, options: SafeReadOptions<T>): { data: T; storedVersion: number | null } | null {
  let raw: string | null = null;
  try {
    raw = storage.getItem(backupKeyFor(key));
  } catch {
    return null;
  }
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const envelope = isEnvelope(parsed) ? parsed : null;
  const storedVersion = envelope ? envelope.schemaVersion : 0;
  const data = envelope ? envelope.data : parsed;
  if (storedVersion === options.schemaVersion) {
    return { data: data as T, storedVersion };
  }
  if (options.migrate) {
    try {
      const migrated = options.migrate(data, storedVersion);
      if (migrated != null) return { data: migrated, storedVersion };
    } catch {
      return null;
    }
  }
  return null;
}

export function readSafeJson<T>(storage: SafeStorage | null, key: string, options: SafeReadOptions<T>): SafeReadResult<T> {
  const fallbackResult = (reason: SafeReadReason, recovered: boolean, storedVersion: number | null = null): SafeReadResult<T> => ({
    data: options.fallback,
    recovered,
    reason,
    storedVersion,
  });
  if (!storage) return fallbackResult('unavailable', false);

  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return fallbackResult('unavailable', false);
  }
  if (!raw) {
    const backup = options.restoreFromBackup === false ? null : readBackup(storage, key, options);
    if (backup) {
      writeSafeJson(storage, key, backup.data, options.schemaVersion, options.nowMs);
      return { data: backup.data, recovered: true, reason: 'backup_restored', storedVersion: backup.storedVersion };
    }
    return fallbackResult('missing', false);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const backup = options.restoreFromBackup === false ? null : readBackup(storage, key, options);
    if (backup) {
      writeSafeJson(storage, key, backup.data, options.schemaVersion, options.nowMs);
      return { data: backup.data, recovered: true, reason: 'backup_restored', storedVersion: backup.storedVersion };
    }
    quarantine(storage, key, raw, options.quarantineMaxChars ?? 4000);
    return fallbackResult('corrupt', true);
  }

  const envelope = isEnvelope(parsed) ? parsed : null;
  const storedVersion = envelope ? envelope.schemaVersion : 0;
  const data = envelope ? envelope.data : parsed;

  if (storedVersion === options.schemaVersion) {
    return { data: data as T, recovered: false, reason: 'ok', storedVersion };
  }

  if (options.migrate) {
    try {
      const migrated = options.migrate(data, storedVersion);
      if (migrated != null) {
        writeSafeJson(storage, key, migrated, options.schemaVersion, options.nowMs);
        return { data: migrated, recovered: true, reason: 'migrated', storedVersion };
      }
    } catch {
      // fall through to quarantine
    }
  }

  const backup = options.restoreFromBackup === false ? null : readBackup(storage, key, options);
  if (backup) {
    writeSafeJson(storage, key, backup.data, options.schemaVersion, options.nowMs);
    return { data: backup.data, recovered: true, reason: 'backup_restored', storedVersion: backup.storedVersion };
  }

  quarantine(storage, key, raw, options.quarantineMaxChars ?? 4000);
  return fallbackResult('version_mismatch', true, storedVersion);
}

export function writeSafeJson<T>(
  storage: SafeStorage | null,
  key: string,
  data: T,
  schemaVersion: number,
  nowMs = Date.now(),
): { ok: boolean; reason?: string } {
  if (!storage) return { ok: false, reason: 'Storage is unavailable.' };
  const envelope: SafeEnvelope<T> = { schemaVersion, savedAt: nowMs, data };
  const serialized = JSON.stringify(envelope);
  try {
    storage.setItem(key, serialized);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: /quota/i.test(message) ? 'Storage is full.' : 'Could not save to storage.' };
  }
  try {
    storage.setItem(backupKeyFor(key), serialized);
  } catch {
    // The backup mirror is best-effort: a full quota must never fail the primary write.
  }
  return { ok: true };
}

export function readQuarantined(storage: SafeStorage | null, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(`${key}::corrupt`);
  } catch {
    return null;
  }
}

export function clearQuarantined(storage: SafeStorage | null, key: string): void {
  try {
    storage?.removeItem(`${key}::corrupt`);
  } catch {
    // ignore
  }
}

export function removeSafe(storage: SafeStorage | null, key: string): void {
  try {
    storage?.removeItem(key);
  } catch {
    // ignore
  }
}
