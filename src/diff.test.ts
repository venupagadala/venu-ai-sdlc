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

test('diff names a path literally, so a bracketed name does not pull in the files its pattern would match', () => {
  const { repo, vsdlc } = workingRepo('L1');
  mkdirSync(join(repo, 'src'));
  commit(repo, 'src/[id].tsx', 'dynamic\n');
  commit(repo, 'src/i.tsx', 'letter\n');
  assert.equal(vsdlc('diff', '--pr', '7').code, 0);
  const patch = readFileSync(join(bundle(repo), 'src%2F[id].tsx.patch'), 'utf8');
  assert.match(patch, /\+dynamic/);
  assert.doesNotMatch(patch, /letter/);
});

/** A `git` ahead of the real one on PATH that answers `rev-parse --git-path vsdlc/diff/...` with the given line, or fails when it is empty. */
function gitAnswering(tools: string, line: string): NodeJS.ProcessEnv {
  const dir = join(tools, 'shim');
  mkdirSync(dir, { recursive: true });
  const real = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(join(dir, 'git'), `#!/bin/sh\ncase "$*" in\n  *--git-path\\ vsdlc/diff/*) ${line === '' ? 'exit 1' : `echo '${line}'; exit 0`} ;;\nesac\nexec ${real} "$@"\n`, { mode: 0o755 });
  return { PATH: `${dir}:${process.env.PATH}` };
}

test('diff refuses, and deletes nothing, when git cannot name the bundle folder or names one outside the git directory', () => {
  const { repo, tools, vsdlc, vsdlcWith } = workingRepo('L1');
  assert.equal(vsdlc('diff', '--pr', '7').code, 0);
  const failing = vsdlcWith(gitAnswering(tools, ''), 'diff', '--pr', '7');
  assert.equal(failing.code, 1);
  assert.match(failing.output, /git could not name the bundle folder/);
  // A folder that resolves to the repository itself must never reach the recursive delete.
  const outside = vsdlcWith(gitAnswering(tools, '.'), 'diff', '--pr', '7');
  assert.equal(outside.code, 1);
  assert.match(outside.output, /is not inside the git directory/);
  assert.ok(existsSync(join(repo, 'greeting.txt')) && existsSync(join(repo, '.git')) && existsSync(bundle(repo)));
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
