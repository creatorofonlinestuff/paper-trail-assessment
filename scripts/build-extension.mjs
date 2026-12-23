#!/usr/bin/env node
/**
 * Packages the Manifest V3 extension into dist-extension/ with no bundler.
 * Fails loudly on a non-MV3 manifest or an accidentally committed token.
 */
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const source = join(root, 'extension');
const target = join(root, 'dist-extension');

const manifest = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8'));
if (manifest.manifest_version !== 3) {
  throw new Error('extension/manifest.json must be Manifest V3.');
}
if (!manifest.background?.service_worker || !manifest.action?.default_popup) {
  throw new Error('The extension needs a service worker and a popup.');
}
if (!manifest.content_security_policy?.extension_pages?.includes("script-src 'self'")) {
  throw new Error('The extension needs a self-only script CSP.');
}

const serialized = JSON.stringify(manifest);
if (/pt_ext_[A-Za-z0-9_-]{16,}/.test(serialized)) {
  throw new Error('A Papertrail extension token was found in manifest.json.');
}

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
cpSync(source, target, { recursive: true });
console.log(`Built dist-extension/ from extension/ (${manifest.name} v${manifest.version}).`);
