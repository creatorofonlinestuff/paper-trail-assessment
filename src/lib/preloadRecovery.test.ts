import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRELOAD_RELOAD_KEY,
  PRELOAD_RELOAD_WINDOW_MS,
  isChunkLoadError,
  shouldReloadForPreloadError,
} from './preloadRecovery';

function memoryStorage(): { getItem(key: string): string | null; setItem(key: string, value: string): void } {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

test('only stale chunk errors qualify for a reload', () => {
  assert.equal(isChunkLoadError(new Error('Failed to fetch dynamically imported module: https://x/assets/jspdf.es.min-BxKV8i-z.js')), true);
  assert.equal(isChunkLoadError('error loading dynamically imported module'), true);
  assert.equal(isChunkLoadError('Loading chunk 42 failed'), true);
  assert.equal(isChunkLoadError(new Error('NetworkError when attempting to fetch resource')), false);
  assert.equal(isChunkLoadError('QuotaExceededError'), false);
  assert.equal(isChunkLoadError(null), false);
});

test('a reload happens once per window, then waits for the guard to expire', () => {
  const storage = memoryStorage();
  const error = new Error('Failed to fetch dynamically imported module: /assets/old.js');
  assert.equal(shouldReloadForPreloadError(error, storage, 1_000), true);
  assert.equal(storage.getItem(PRELOAD_RELOAD_KEY), '1000');
  assert.equal(shouldReloadForPreloadError(error, storage, 1_500), false);
  assert.equal(shouldReloadForPreloadError(error, storage, 1_000 + PRELOAD_RELOAD_WINDOW_MS), true);
});

test('non-chunk errors never reload and a guard without storage still recovers', () => {
  const storage = memoryStorage();
  assert.equal(shouldReloadForPreloadError(new Error('boom'), storage, 5_000), false);
  assert.equal(storage.getItem(PRELOAD_RELOAD_KEY), null);
  assert.equal(shouldReloadForPreloadError(new Error('Loading chunk 1 failed'), null, 5_000), true);
});
