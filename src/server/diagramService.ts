/**
 * Scalable diagram generation.
 *
 * - Strict bounded specs: "endless questions" become many small, capped jobs.
 * - Content-addressed cache: identical specs are rendered once, then served
 *   from a bounded LRU memory/file cache.
 * - Per-item error isolation: one bad question can never fail a whole batch.
 * - Token bucket quota: abusive clients are throttled before work is queued.
 */

import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { DIAGRAM_LIMITS, diagramSpecSchema, type DiagramSpec } from '../lib/diagram/diagramSpec.ts';
import { renderDiagram } from '../lib/diagram/renderDiagram.ts';
import { FileDiagramCache, MemoryLruCache, type DiagramCache } from '../lib/diagram/diagramCache.ts';
import { validateContract, type ContractIssue } from '../lib/contracts/apiContracts.ts';

export interface DiagramResult {
  ok: boolean;
  index?: number;
  hash?: string;
  svg?: string;
  bytes?: number;
  cached: boolean;
  error?: string;
  issues?: ContractIssue[];
}

export interface DiagramStats {
  hits: number;
  misses: number;
  errors: number;
  entries: number;
}

export interface DiagramBatchResult {
  ok: boolean;
  results: DiagramResult[];
  stats: DiagramStats;
  elapsedMs: number;
}

function canonicalize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalize(item)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export function hashDiagramSpec(spec: DiagramSpec): string {
  return crypto.createHash('sha256').update(canonicalize(spec)).digest('hex');
}

export class DiagramService {
  private readonly cache: DiagramCache;
  private readonly maxSvgBytes: number;
  private readonly now: () => number;
  private hits = 0;
  private misses = 0;
  private errors = 0;

  constructor(options: { cache: DiagramCache; maxSvgBytes?: number; now?: () => number }) {
    this.cache = options.cache;
    this.maxSvgBytes = Math.max(10_000, options.maxSvgBytes ?? DIAGRAM_LIMITS.maxSvgBytes);
    this.now = options.now ?? Date.now;
  }

  generate(spec: unknown): DiagramResult {
    const validation = validateContract(diagramSpecSchema, spec);
    if (!validation.ok) {
      this.errors += 1;
      return { ok: false, cached: false, error: 'Invalid diagram specification.', issues: validation.issues };
    }
    const hash = hashDiagramSpec(validation.data);
    const cached = this.cache.get(hash);
    if (cached) {
      this.hits += 1;
      return { ok: true, hash, svg: cached, bytes: new TextEncoder().encode(cached).length, cached: true };
    }
    try {
      const rendered = renderDiagram(validation.data);
      if (rendered.bytes > this.maxSvgBytes) {
        this.errors += 1;
        return { ok: false, hash, cached: false, error: `Diagram exceeds the ${this.maxSvgBytes} byte budget.` };
      }
      this.cache.set(hash, rendered.svg);
      this.misses += 1;
      return { ok: true, hash, svg: rendered.svg, bytes: rendered.bytes, cached: false };
    } catch {
      this.errors += 1;
      return { ok: false, hash, cached: false, error: 'Could not render this diagram.' };
    }
  }

  async generateBatch(
    specs: unknown[],
    options: { concurrency?: number } = {},
  ): Promise<DiagramBatchResult> {
    const started = this.now();
    const list = (Array.isArray(specs) ? specs : []).slice(0, DIAGRAM_LIMITS.maxBatchSize);
    const results: DiagramResult[] = new Array(list.length);
    const queue = list.map((spec, index) => ({ spec, index }));
    const workerCount = Math.max(1, Math.min(8, Math.round(options.concurrency ?? DIAGRAM_LIMITS.batchConcurrency)));

    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        for (;;) {
          const item = queue.shift();
          if (!item) return;
          results[item.index] = { index: item.index, ...this.generate(item.spec) };
        }
      }),
    );

    return {
      ok: results.every((result) => result.ok),
      results,
      stats: this.stats(),
      elapsedMs: Math.max(0, this.now() - started),
    };
  }

  stats(): DiagramStats {
    return { hits: this.hits, misses: this.misses, errors: this.errors, entries: this.cache.size() };
  }
}

export class TokenBucket {
  private tokens: number;
  private lastRefillMs: number;
  private readonly capacity: number;
  private readonly refillPerSecond: number;
  private readonly now: () => number;

  constructor(options: { capacity: number; refillPerSecond: number; now?: () => number }) {
    this.capacity = Math.max(1, options.capacity);
    this.refillPerSecond = Math.max(0.01, options.refillPerSecond);
    this.now = options.now ?? Date.now;
    this.tokens = this.capacity;
    this.lastRefillMs = this.now();
  }

  private refill(): void {
    const now = this.now();
    const elapsedSeconds = Math.max(0, (now - this.lastRefillMs) / 1000);
    this.tokens = Math.min(this.capacity, this.tokens + elapsedSeconds * this.refillPerSecond);
    this.lastRefillMs = now;
  }

  tryConsume(cost = 1): boolean {
    this.refill();
    const needed = Math.max(0, cost);
    if (this.tokens < needed) return false;
    this.tokens -= needed;
    return true;
  }

  available(): number {
    this.refill();
    return Math.round(this.tokens * 100) / 100;
  }
}

export function createDiagramService(env: Record<string, string | undefined> = process.env): DiagramService {
  const directory =
    env.PT_DIAGRAM_CACHE_DIR ||
    (env.VERCEL ? path.join(os.tmpdir(), 'papertrail-diagram-cache') : path.join('.data', 'diagram-cache'));
  let cache: DiagramCache;
  try {
    cache = new FileDiagramCache(directory, DIAGRAM_LIMITS.maxCacheEntries);
  } catch {
    cache = new MemoryLruCache(DIAGRAM_LIMITS.maxCacheEntries);
  }
  return new DiagramService({ cache });
}
