import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const extensionDir = join(process.cwd(), 'extension');
const manifest = JSON.parse(readFileSync(join(extensionDir, 'manifest.json'), 'utf8'));
const popup = readFileSync(join(extensionDir, 'popup.js'), 'utf8');
const background = readFileSync(join(extensionDir, 'background.js'), 'utf8');

test('the extension is a minimal Manifest V3 package', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background.type, 'module');
  assert.ok(manifest.background.service_worker);
  assert.ok(manifest.action.default_popup);
  assert.deepEqual(manifest.permissions.sort(), ['activeTab', 'contextMenus', 'scripting', 'storage']);
});

test('the extension CSP is self-only and host access is allowlisted', () => {
  assert.match(manifest.content_security_policy.extension_pages, /script-src 'self'/);
  assert.match(manifest.content_security_policy.extension_pages, /object-src 'self'/);
  assert.ok(!manifest.host_permissions.includes('<all_urls>'));
  for (const origin of manifest.host_permissions) {
    assert.match(origin, /^https?:\/\/(paper-trail-assessment\.vercel\.app|localhost:3000)\/\*$/);
  }
});

test('no extension file hardcodes a Papertrail token', () => {
  for (const source of [JSON.stringify(manifest), popup, background]) {
    assert.doesNotMatch(source, /pt_ext_[A-Za-z0-9_-]{16,}/);
  }
});

test('the popup renders untrusted clip content with textContent, never innerHTML', () => {
  assert.doesNotMatch(popup, /innerHTML/);
  assert.match(popup, /textContent/);
  assert.match(popup, /\/api\/ext\/v1\/context/);
  assert.match(popup, /\/api\/ext\/v1\/clip/);
  assert.match(popup, /\/api\/ext\/v1\/quick-drill/);
});
