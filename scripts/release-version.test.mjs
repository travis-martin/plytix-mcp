import assert from 'node:assert/strict';
import test from 'node:test';
import { assertWorkspaceVersion, validateReleaseVersion } from './check-release-version.mjs';

const version = '1.2.3';
const manifest = { version };
const lock = { version, packages: { '': { version } } };
const plugin = { version };

test('source versions agree before building, with or without a matching tag', () => {
  assert.equal(validateReleaseVersion(manifest, lock, plugin), version);
  assert.equal(validateReleaseVersion(manifest, lock, plugin, 'v1.2.3'), version);
});

test('rejects stale or missing source versions', () => {
  assert.throws(() => validateReleaseVersion({}, lock, plugin), /Missing package/);
  assert.throws(() => validateReleaseVersion(manifest, { ...lock, version: '1.0.0' }, plugin), /package-lock/);
  assert.throws(() => validateReleaseVersion(manifest, { version }, plugin), /Root package/);
  assert.throws(() => validateReleaseVersion(manifest, lock, { version: '1.0.0' }), /Plugin manifest/);
});

test('release tags must be stable, canonical and equal to the package version', () => {
  for (const tag of ['', '1.2.3', 'v01.2.3', 'v1.2.3-rc.1', 'v1.2.3+remote.abc', 'v1.2.4']) {
    assert.throws(() => validateReleaseVersion(manifest, lock, plugin, tag), /tag/);
  }
});

test('packaging rejects a stale or absent App version even if the SDK version matches', () => {
  const script = 'const sdk={name:"SDK",version:"1.2.3"},app=new A({name:"Plytix Catalog Workspace",version:"1.2.2"});';
  assert.throws(() => assertWorkspaceVersion(script, version), /Rebuild the workspace/);
  assert.throws(() => assertWorkspaceVersion('', version), /Rebuild the workspace/);
  assertWorkspaceVersion(script.replace('1.2.2', version), version);
});
