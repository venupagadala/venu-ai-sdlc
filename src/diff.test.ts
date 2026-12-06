import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { commit, forkRepo, git, workingRepo } from './testing.js';

const bundle = (repo: string, n = 7) => join(repo, '.git', 'vsdlc', 'diff', String(n));

test('diff writes stat.txt and one patch per changed path against the merge base, and prints the folder and the file count', () => {
  const { repo, vsdlc } = workingRepo('L1');
  mkdirSync(join(repo, 'src'));
  commit(repo, 'src/a.txt', 'one\n');
  commit(repo, 'b b.txt', 'two\n');
  const result = vsdlc('diff', '--pr', '7');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, new RegExp(`${bundle(repo).replace(/\\/g, '\\\\')}\\n4 files`));
  assert.deepEqual(readdirSync(bundle(repo)).sort(), ['b b.txt.patch', 'greeting.txt.patch', 'src%2Fa.txt.patch', 'stat.txt']);
  assert.match(readFileSync(join(bundle(repo), 'stat.txt'), 'utf8'), /3 files changed|4 files changed/);
  assert.match(readFileSync(join(bundle(repo), 'src%2Fa.txt.patch'), 'utf8'), /\+one/);
  assert.doesNotMatch(readFileSync(join(bundle(repo), 'greeting.txt.patch'), 'utf8'), /\+one/);
});

test('diff --since covers only what changed after that commit, and replaces the folder\'s previous contents', () => {
  const { repo, vsdlc } = workingRepo('L1');
  const reviewed = git(repo, 'rev-parse', 'HEAD');
  assert.equal(vsdlc('diff', '--pr', '7').code, 0);
  writeFileSync(join(bundle(repo), 'stale.patch'), 'left over');
  commit(repo, 'later.txt', 'later\n');
  const result = vsdlc('diff', '--pr', '7', '--since', reviewed);
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(readdirSync(bundle(repo)).sort(), ['later.txt.patch', 'stat.txt']);
  assert.match(result.output, /2 files/);
  assert.equal(vsdlc('diff', '--pr', '7', '--since', 'nonsense').code, 1);
  assert.equal(vsdlc('diff').code, 2);
});

test('diff works in a fork against upstream/main and calls GitHub not at all', () => {
  const { repo, vsdlc, ghCalls } = forkRepo();
  const result = vsdlc('diff', '--pr', '3');
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(readdirSync(bundle(repo, 3)).sort(), ['stat.txt', 'typo.txt.patch']);
  assert.deepEqual(ghCalls(), []);
});

test('the scratch folders the test helpers make are removed when the process ends', () => {
  const script = "import { scratch, workingRepo } from './testing.js'; workingRepo('L0'); console.log(JSON.stringify([scratch(), scratch()]));";
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: new URL('.', import.meta.url), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const paths: string[] = JSON.parse(result.stdout.trim().split('\n').pop() ?? '[]');
  assert.equal(paths.length, 2);
  for (const path of paths) assert.equal(existsSync(path), false, `${path} was left behind`);
});
