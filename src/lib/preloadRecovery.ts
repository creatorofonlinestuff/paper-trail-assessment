/**
 * Recovery for stale production chunks.
 *
 * After a deployment the cached entry bundle can request a hashed chunk that
 * no longer exists (`Failed to fetch dynamically imported module`). Vite emits
 * `vite:preloadError` for exactly this case; reloading once fetches the new
 * index and its matching chunks. A short session guard prevents reload loops.
 */

export const PRELOAD_RELOAD_KEY = 'papertrail:preload-reload:v1';
export const PRELOAD_RELOAD_WINDOW_MS = 60_000;

type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export function isChunkLoadError(error: unknown): boolean {
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message?: unknown }).message)
      : String(error ?? '');
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Loading chunk \d+ failed|ChunkLoadError/i.test(
    message,
  );
}

export function shouldReloadForPreloadError(
  error: unknown,
  storage: StorageLike | null = typeof sessionStorage === 'undefined' ? null : sessionStorage,
  now = Date.now(),
): boolean {
  if (!isChunkLoadError(error)) return false;
  if (!storage) return true;
  try {
    const last = Number(storage.getItem(PRELOAD_RELOAD_KEY) || 0);
    if (Number.isFinite(last) && last > 0 && now - last < PRELOAD_RELOAD_WINDOW_MS) return false;
    storage.setItem(PRELOAD_RELOAD_KEY, String(now));
    return true;
  } catch {
    return true;
  }
}
