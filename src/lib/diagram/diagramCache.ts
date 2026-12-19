/** Bounded caches for rendered diagrams (content-addressed by spec hash). */

import fs from 'node:fs';
import path from 'node:path';

export interface DiagramCache {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
  has(key: string): boolean;
  delete(key: string): void;
  size(): number;
  clear(): void;
}

const KEY_PATTERN = /^[a-f0-9]{16,64}$/;

export class MemoryLruCache implements DiagramCache {
  private readonly map = new Map<string, string>();

  constructor(private readonly maxEntries = 500) {}

  get(key: string): string | undefined {
    if (!this.map.has(key)) return undefined;
    const value = this.map.get(key)!;
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key: string, value: string): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > Math.max(1, this.maxEntries)) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  has(key: string): boolean {
    return this.map.has(key);
  }

  delete(key: string): void {
    this.map.delete(key);
  }

  size(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }
}

/**
 * File-backed cache with LRU pruning by modification time. Reads touch the
 * file so frequently used diagrams survive pruning.
 */
export class FileDiagramCache implements DiagramCache {
  constructor(
    private readonly directory: string,
    private readonly maxEntries = 500,
  ) {
    fs.mkdirSync(directory, { recursive: true });
  }

  private pathFor(key: string): string {
    if (!KEY_PATTERN.test(key)) throw new Error('Invalid diagram cache key.');
    return path.join(this.directory, `${key}.svg`);
  }

  get(key: string): string | undefined {
    const file = this.pathFor(key);
    if (!fs.existsSync(file)) return undefined;
    try {
      const value = fs.readFileSync(file, 'utf8');
      const now = new Date();
      fs.utimesSync(file, now, now);
      return value;
    } catch {
      return undefined;
    }
  }

  set(key: string, value: string): void {
    const file = this.pathFor(key);
    const temp = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(temp, value, 'utf8');
    fs.renameSync(temp, file);
    this.prune();
  }

  has(key: string): boolean {
    return fs.existsSync(this.pathFor(key));
  }

  delete(key: string): void {
    fs.rmSync(this.pathFor(key), { force: true });
  }

  size(): number {
    return this.files().length;
  }

  clear(): void {
    for (const file of this.files()) fs.rmSync(file, { force: true });
  }

  private files(): string[] {
    if (!fs.existsSync(this.directory)) return [];
    return fs
      .readdirSync(this.directory)
      .filter((name) => name.endsWith('.svg'))
      .map((name) => path.join(this.directory, name));
  }

  private prune(): void {
    const files = this.files()
      .map((file) => ({ file, mtime: fs.statSync(file).mtimeMs }))
      .sort((a, b) => a.mtime - b.mtime);
    const excess = files.length - Math.max(1, this.maxEntries);
    for (let index = 0; index < excess; index += 1) {
      fs.rmSync(files[index].file, { force: true });
    }
  }
}
