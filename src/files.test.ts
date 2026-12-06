import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gh } from './files.js';

test('gh says it could not be run when the GitHub CLI is not installed', () => {
  const saved = process.env.PATH;
  process.env.PATH = '/nonexistent-dir';
  try {
    assert.throws(() => gh('.', ['pr', 'view', '1']), /gh could not be run .*install the GitHub CLI/);
  } finally {
    process.env.PATH = saved;
  }
});
