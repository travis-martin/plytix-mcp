import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkReleaseVersion } from './check-release-version.mjs';

// Only the published tip can produce a stable image. A release additionally
// requires an annotated tag pointing at that exact commit on the same remote.
export function verifySource({ head, branch, dirty, refs, tag, eventRef }) {
  assert.match(head, /^[a-f0-9]{40}$/);
  assert(!dirty, 'Release from a clean checkout');
  const remote = new Map(refs.split(/\r?\n/).filter(Boolean).map(line => {
    const [id, ref] = line.split('\t');
    return [ref, id];
  }));
  assert.equal(remote.get('refs/heads/main'), head, 'HEAD must match the published origin/main tip');
  if (eventRef && tag) {
    assert.equal(eventRef, 'refs/tags/' + tag, 'CI must be checking the requested tag');
  } else {
    assert.equal(branch, 'main', 'Use the main branch for stable releases');
    if (eventRef) assert.equal(eventRef, 'refs/heads/main', 'Only a main push can publish');
  }
  if (tag) {
    assert.equal(remote.get('refs/tags/' + tag + '^{}'), head, 'Push an annotated release tag for the main commit');
  }
}

const file = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === file) {
  const { values } = parseArgs({ options: { publish: { type: 'boolean' }, tag: { type: 'string' } } });
  assert(Boolean(values.publish) !== (values.tag !== undefined), 'Use --publish or --tag vMAJOR.MINOR.PATCH');
  const version = checkReleaseVersion(values.tag);
  const git = (...args) => execFileSync('git', args, {
    cwd: resolve(dirname(file), '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  const head = git('rev-parse', 'HEAD');
  const tags = values.tag ? ['refs/tags/' + values.tag, 'refs/tags/' + values.tag + '^{}'] : [];
  verifySource({
    head, tag: values.tag, branch: git('branch', '--show-current'), dirty: git('status', '--porcelain'),
    refs: git('ls-remote', 'origin', 'refs/heads/main', ...tags),
    eventRef: process.env.GITHUB_ACTIONS === 'true' ? process.env.GITHUB_REF : undefined,
  });
  console.log('Verified ' + (values.tag ?? 'main v' + version) + ' at ' + head);
}
