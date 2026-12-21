/**
 * Module-boundary guard: reports import cycles under the given roots.
 *
 * Usage: npx tsx scripts/check-module-cycles.ts src/lib src/components/ui
 *
 * It resolves relative imports (including dynamic ones and index barrels) and
 * skips type-only imports, which are erased at runtime. Exit code 1 means a
 * runtime cycle was found; the printed chain is the cycle in import order.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';

const roots = process.argv.slice(2).filter((value) => !value.startsWith('--'));
if (!roots.length) roots.push('src');
const cwd = process.cwd();
const extensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs'];
const skip = new Set(['node_modules', 'dist', '.git', '.papertrail', '.playwright-mcp']);

function walk(directory: string, out: string[]): void {
  for (const entry of readdirSync(directory)) {
    if (skip.has(entry)) continue;
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry) && !/\.d\.ts$/.test(entry)) out.push(full);
  }
}

function resolveSpecifier(from: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(from), specifier);
  const candidates = [
    base,
    ...extensions.map((ext) => base + ext),
    ...extensions.map((ext) => join(base, `index${ext}`)),
  ];
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // keep trying
    }
  }
  return null;
}

function importsOf(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  const specifiers: string[] = [];
  for (const line of source.split(/\r?\n/)) {
    if (/^\s*(import|export)\s+type\b/.test(line)) continue;
    const match = line.match(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/);
    if (match) specifiers.push(match[1]);
  }
  return specifiers;
}

const files: string[] = [];
for (const root of roots) {
  try {
    if (statSync(root).isDirectory()) walk(root, files);
  } catch {
    console.error(`[cycles] skipping missing root ${root}`);
  }
}

const graph = new Map<string, string[]>();
for (const file of files) {
  const dependencies = importsOf(file)
    .map((specifier) => resolveSpecifier(file, specifier))
    .filter((dependency): dependency is string => Boolean(dependency));
  graph.set(file, [...new Set(dependencies)]);
}

const colors = new Map<string, 0 | 1 | 2>();
const stack: string[] = [];
const cycles: string[][] = [];

function visit(file: string): void {
  colors.set(file, 1);
  stack.push(file);
  for (const dependency of graph.get(file) ?? []) {
    const color = colors.get(dependency) ?? 0;
    if (color === 0) visit(dependency);
    else if (color === 1) {
      const start = stack.indexOf(dependency);
      cycles.push([...stack.slice(start), dependency]);
    }
  }
  stack.pop();
  colors.set(file, 2);
}

for (const file of [...graph.keys()].sort()) {
  if ((colors.get(file) ?? 0) === 0) visit(file);
}

const seen = new Set<string>();
const unique = cycles.filter((cycle) => {
  const body = cycle.slice(0, -1);
  const rotations = body.map((_, index) => [...body.slice(index), ...body.slice(0, index)].join('>'));
  const key = rotations.sort()[0];
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
});

const short = (file: string) => relative(cwd, file).split('\\').join('/');
if (unique.length) {
  console.error(`[cycles] ${unique.length} runtime import cycle(s) found:`);
  for (const cycle of unique.slice(0, 40)) console.error(`  ${cycle.map(short).join(' -> ')}`);
  process.exit(1);
}
console.log(`[cycles] clean: ${files.length} modules, 0 runtime cycles under ${roots.map(short).join(', ')}`);
