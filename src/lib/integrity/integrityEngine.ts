/**
 * Integrity engine loader.
 *
 * Prefers the compiled Rust/Wasm package when it exists
 * (`rust-integrity/pkg/rust_integrity.js`) and always falls back to the fully
 * tested TypeScript engine. Nothing here throws into the exam UI.
 */

import {
  buildChain as tsBuildChain,
  scoreAnomaly as tsScoreAnomaly,
  verifyChain as tsVerifyChain,
  type AnomalyReport,
  type KeystrokeSample,
} from './keystrokeChain.ts';

export interface IntegrityEngine {
  name: 'rust-wasm' | 'typescript';
  buildChain(snapshots: string[]): Promise<string[]>;
  verifyChain(snapshots: string[], expected: string[]): Promise<boolean>;
  scoreAnomaly(samples: KeystrokeSample[]): AnomalyReport;
}

export const typescriptIntegrityEngine: IntegrityEngine = {
  name: 'typescript',
  buildChain: tsBuildChain,
  verifyChain: tsVerifyChain,
  scoreAnomaly: tsScoreAnomaly,
};

let cachedEngine: Promise<IntegrityEngine> | null = null;

export function loadIntegrityEngine(): Promise<IntegrityEngine> {
  if (!cachedEngine) {
    cachedEngine = (async (): Promise<IntegrityEngine> => {
      try {
        const base = ((import.meta as any).env?.BASE_URL as string) || '/';
        const module: any = await import(/* @vite-ignore */ `${base}rust-integrity/pkg/rust_integrity.js`);
        if (module?.default) await module.default();
        if (typeof module.build_chain_js === 'function') {
          return {
            name: 'rust-wasm',
            buildChain: async (snapshots: string[]) => module.build_chain_js(snapshots) as string[],
            verifyChain: async (snapshots: string[], expected: string[]) =>
              Boolean(module.verify_chain_js(snapshots, expected)),
            // The hash chain is the CPU-heavy part; anomaly scoring is O(n) and stays in TS.
            scoreAnomaly: tsScoreAnomaly,
          };
        }
      } catch {
        // Wasm not built in this environment - the TypeScript engine is sufficient.
      }
      return typescriptIntegrityEngine;
    })();
  }
  return cachedEngine;
}

export function resetIntegrityEngineCache(): void {
  cachedEngine = null;
}
