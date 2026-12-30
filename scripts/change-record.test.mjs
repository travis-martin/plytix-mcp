import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateChangeRecord, validateCommitHistory } from './change-record.mjs';

const policy = JSON.parse(readFileSync(new URL('../.change-record-policy.json', import.meta.url), 'utf8'));
const valid = `feat(history): retain committed knowledge revisions\n\nChange-Id: change-20261118-history\nReason: Preserve source-linked revisions for rollback.\nSources: reviewed issue 123\nValidation: fixture replay passed on local and GCS stores\nRollback: Revert the code commit; restore data through a reviewed new revision.`;
test('same factual record is accepted on Unix and Windows', () => {
  assert.deepEqual(validateChangeRecord(valid, policy), []);
  assert.deepEqual(validateChangeRecord(valid.replaceAll('\n', '\r\n'), policy), []);
});
test('empty, duplicate, body-only and placeholder evidence cannot satisfy the standard', () => {
  for (const message of [valid.replace('Sources: reviewed issue 123', 'Sources:'), valid + '\nReason: duplicate', valid.replace('Validation:', 'Validation draft:'), valid.replace('reviewed issue 123', 'replace-with-evidence'), 'fix: update history\n\n' + valid.split('\n\n')[1]]) {
    assert.ok(validateChangeRecord(message, policy).length > 0, message);
  }
});
test('template is deliberately invalid until meaningful review evidence is entered', () => {
  assert.ok(validateChangeRecord(readFileSync(new URL('../.gitmessage', import.meta.url), 'utf8'), policy).length > 0);
});
test('only the seven original December commits qualify, even when a new commit shares a prefix and message', () => {
  const legacy = policy.legacy_commit_exceptions;
  assert.equal(legacy.length, 7);
  assert.equal(new Set(legacy).size, 7);
  const future = legacy[0].slice(0, 12) + 'a'.repeat(28);
  const merge = 'b'.repeat(40);
  const oldMessage = 'Document Codex Plytix fallback and safe modification workflow';
  const result = validateCommitHistory([...legacy, merge, future], id => id === merge ? valid : oldMessage, policy);
  assert.equal(result.exempted, 7);
  assert.equal(result.checked, 2);
  assert.equal(result.failures.length, 1);
  assert.ok(result.failures[0].startsWith(future.slice(0, 12)));
  assert.match(result.failures[0], /Missing nonempty Change-Id/);
  assert.ok(validateChangeRecord(oldMessage, policy).length > 0);
});
test('rejects abbreviated historical exceptions', () => {
  const shortened = { ...policy, legacy_commit_exceptions: ['4700a94'] };
  assert.throws(() => validateCommitHistory([], () => valid, shortened), /full Git commit IDs/);
});
