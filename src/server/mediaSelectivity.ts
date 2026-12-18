import fs from 'node:fs';
import path from 'node:path';
import {
  decideMediaSelectivity,
  validateMediaSelectivityResult,
  type MediaSelectivityInput,
  type MediaSelectivityResult,
} from '../lib/mediaSelectivity.ts';
import { runPythonScript } from './pythonRuntime.ts';

const PYTHON_SCRIPT = path.join('python', 'media_selectivity.py');

/**
 * Run the optional Python media policy, then fall back to the pure TypeScript
 * implementation on any problem (missing runtime, timeout, bad JSON, or a
 * structurally invalid decision set). The fallback is the safe path, so a broken
 * Python engine can never corrupt a generated paper.
 */
export async function selectMediaForQuestions(
  input: MediaSelectivityInput,
  opts: { timeoutMs?: number } = {},
): Promise<{ result: MediaSelectivityResult; engine: 'python' | 'typescript' }> {
  const fallback = (): { result: MediaSelectivityResult; engine: 'typescript' } => ({
    result: decideMediaSelectivity(input),
    engine: 'typescript',
  });

  try {
    const pythonDir = path.resolve(process.cwd(), 'python');
    const scriptPath = path.resolve(process.cwd(), PYTHON_SCRIPT);
    const insidePythonDir = scriptPath.startsWith(pythonDir + path.sep);
    if (!insidePythonDir || !fs.existsSync(scriptPath)) return fallback();

    const stdout = await runPythonScript(scriptPath, input, {
      timeoutMs: opts.timeoutMs ?? 4000,
      maxOutputBytes: 200_000,
    });
    const parsed = JSON.parse(stdout);
    const validated = validateMediaSelectivityResult(parsed, input);
    return validated ? { result: validated, engine: 'python' } : fallback();
  } catch {
    return fallback();
  }
}
