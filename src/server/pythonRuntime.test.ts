import test from 'node:test';
import assert from 'node:assert/strict';
import { pythonExecutableCandidates } from './pythonRuntime.ts';

test('python candidates prefer PYTHON_BIN and dedupe', () => {
  const candidates = pythonExecutableCandidates('linux', 'python3');
  assert.deepEqual(candidates, ['python3', 'python']);
});

test('python candidates include the Windows py launcher', () => {
  const candidates = pythonExecutableCandidates('win32', '');
  assert.deepEqual(candidates, ['python3', 'py', 'python']);
});

test('python candidates honour a custom interpreter path on Windows', () => {
  const candidates = pythonExecutableCandidates('win32', 'C:/Python312/python.exe');
  assert.equal(candidates[0], 'C:/Python312/python.exe');
  assert.ok(candidates.includes('py'));
});
