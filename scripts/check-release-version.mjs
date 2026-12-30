import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const readJson = path => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'));

export function validateReleaseVersion(manifest, lock, plugin, tag) {
  const { version } = manifest;
  assert(typeof version === 'string' && version.length, 'Missing package.json version');
  assert.equal(lock.version, version, 'package-lock.json version must match package.json');
  assert.equal(lock.packages?.['']?.version, version, 'Root package in package-lock.json must match package.json');
  assert.equal(plugin.version, version, 'Plugin manifest version must match package.json');
  if (tag !== undefined) {
    assert.match(tag, /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/, 'Expected a stable vMAJOR.MINOR.PATCH tag');
    assert.equal(tag, 'v' + version, 'Release tag must match package.json');
  }
  return version;
}

export function checkReleaseVersion(tag) {
  return validateReleaseVersion(
    readJson('package.json'), readJson('package-lock.json'), readJson('plugin/plytix-catalog/plugin.json'), tag,
  );
}

// Inspect the version passed to App, since unrelated SDK versions are bundled too.
export function assertWorkspaceVersion(html, version) {
  const app = /name:\s*["']Plytix Catalog Workspace["'],\s*version:\s*["']([^"']+)["']/.exec(html);
  assert.equal(app?.[1], version, 'Rebuild the workspace with npm run build before packaging');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { tag: { type: 'string' } } });
  console.log('Verified release version ' + checkReleaseVersion(values.tag));
}
