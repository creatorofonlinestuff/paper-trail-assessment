/**
 * Runs async work over a list with a hard concurrency limit and settles every
 * item (`Promise.allSettled` semantics): one failed batch never cancels the
 * others, and results keep the input order.
 */
export interface BoundedPoolOptions {
  concurrency?: number;
  signal?: AbortSignal;
}

export async function runBoundedPool<T, R>(
  items: readonly T[],
  worker: (item: T, index: number) => Promise<R>,
  options: number | BoundedPoolOptions = 4,
): Promise<Array<PromiseSettledResult<R>>> {
  const concurrency = Math.max(
    1,
    Math.min(
      items.length || 1,
      typeof options === 'number' ? options : (options.concurrency ?? 4),
    ),
  );
  const signal = typeof options === 'number' ? undefined : options.signal;
  const results: Array<PromiseSettledResult<R>> = new Array(items.length);
  let cursor = 0;

  const runner = async () => {
    while (true) {
      if (signal?.aborted) return;
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      try {
        results[index] = { status: 'fulfilled', value: await worker(items[index], index) };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => runner()));
  return results;
}
