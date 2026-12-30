import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { verifySource } from './check-release-source.mjs';

const head = 'a'.repeat(40);
const other = 'b'.repeat(40);
const tag = 'v1.0.0';
const main = { head, branch: 'main', refs: head + '\trefs/heads/main' };

test('the stable workflow only publishes tested main images', () => {
  const workflow = readFileSync(new URL('../.github/workflows/cloud-run.yml', import.meta.url), 'utf8');
  assert.match(workflow, /branches: \[main\]/);
  assert.match(workflow, /node scripts\/check-release-source\.mjs --publish/);
  assert.match(workflow, /node scripts\/container-smoke\.mjs/);
  assert.doesNotMatch(workflow, /MCP_AUTO_DEPLOY_ENABLED|gcloud\s+run\s+|deploy-cloudrun|deploy-release\.ps1/i);
});
const tagged = { ...main, tag, refs: main.refs + '\n' + other + '\trefs/tags/' + tag + '\n' + head + '\trefs/tags/' + tag + '^{}' };

test('only a clean, published main may supply a stable image', () => {
  verifySource({ ...main, eventRef: 'refs/heads/main' });
  for (const override of [{ branch: 'feature' }, { dirty: ' M src/server.ts' }, { head: other },
    { refs: '' }, { eventRef: 'refs/heads/feature' }]) {
    assert.throws(() => verifySource({ ...main, ...override }));
  }
});

test('a release requires the remote annotated tag at exactly the same commit', () => {
  verifySource(tagged);
  verifySource({ ...tagged, branch: '', eventRef: 'refs/tags/' + tag });
  for (const override of [{ branch: 'feature' }, { refs: main.refs },
    { refs: main.refs + '\n' + head + '\trefs/tags/' + tag },
    { refs: tagged.refs.replace(head + '\trefs/tags', other + '\trefs/tags') },
    { eventRef: 'refs/tags/v2.0.0' }, { eventRef: 'refs/heads/main' }]) {
    assert.throws(() => verifySource({ ...tagged, ...override }));
  }
});
