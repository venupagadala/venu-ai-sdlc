import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gh, shortSha } from './files.js';

test('gh says it could not be run when the GitHub CLI is not installed', () => {
  const saved = process.env.PATH;
  process.env.PATH = '/nonexistent-dir';
  try {
    assert.throws(() => gh('.', ['pr', 'view', '1']), /gh could not be run .*install the GitHub CLI/);
  } finally {
    process.env.PATH = saved;
  }
});

test('shortSha shortens a commit id and says "unknown" when GitHub reported none (#29)', () => {
  assert.equal(shortSha('0123456789abcdef'), '0123456');
  assert.equal(shortSha(undefined), 'unknown');
});
