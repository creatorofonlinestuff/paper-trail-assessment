/**
 * Cross-platform Python runtime resolution for the optional Python engines.
 *
 * The Python intelligence engines are a bonus layer, never a single point of
 * failure: PYTHON_BIN can pin an interpreter, and on Windows we also probe the
 * `py` launcher and `python` before giving up.
 */

import { spawn, spawnSync } from 'node:child_process';

export function pythonExecutableCandidates(
  platform: string = process.platform,
  configured: string | undefined = process.env.PYTHON_BIN,
): string[] {
  const raw = [
    configured,
    'python3',
    platform === 'win32' ? 'py' : '',
    'python',
  ];
  return Array.from(
    new Set(
      raw
        .map((value) => String(value || '').trim())
        .filter(Boolean),
    ),
  );
}

let cachedPythonBin: string | null | undefined;

export function resolvePythonBin(): string | null {
  if (cachedPythonBin !== undefined) return cachedPythonBin;
  for (const candidate of pythonExecutableCandidates()) {
    const probe = spawnSync(candidate, ['--version'], { timeout: 3000, windowsHide: true });
    if (!probe.error && probe.status === 0) {
      cachedPythonBin = candidate;
      return candidate;
    }
  }
  cachedPythonBin = null;
  return null;
}

export function runPythonScript(
  scriptPath: string,
  input: unknown,
  opts: { timeoutMs?: number; maxOutputBytes?: number } = {},
): Promise<string> {
  const pythonBin = resolvePythonBin();
  if (!pythonBin) {
    return Promise.reject(new Error('Python runtime is unavailable on this server.'));
  }
  const timeoutMs = opts.timeoutMs ?? 12000;
  const maxOutputBytes = opts.maxOutputBytes ?? 2_000_000;

  return new Promise<string>((resolve, reject) => {
    const proc = spawn(pythonBin, [scriptPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
    });
    let out = '';
    let err = '';
    let done = false;
    let timer: ReturnType<typeof setTimeout>;

    const finish = (callback: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      callback();
    };

    timer = setTimeout(() => {
      proc.kill('SIGKILL');
      finish(() => reject(new Error('Python script timed out.')));
    }, timeoutMs);

    proc.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
      if (out.length > maxOutputBytes) {
        proc.kill('SIGKILL');
        finish(() => reject(new Error('Python output exceeded limit.')));
      }
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8');
    });
    proc.on('error', (error) => {
      finish(() => reject(error));
    });
    proc.on('close', (code) => {
      finish(() => {
        if (code !== 0) reject(new Error(err.trim() || `Python exited with code ${code}`));
        else resolve(out);
      });
    });

    proc.stdin.write(JSON.stringify(input));
    proc.stdin.end();
  });
}
