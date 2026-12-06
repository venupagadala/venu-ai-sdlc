import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { commit, git, pathWithoutGh, workingRepo as baseRepo } from './testing.js';

const BODY = `## What
Adds a greeting.
## Why
Fixes #1
## How it was verified
| Requirement | Test |
|---|---|
| greets by name | greets the named user |
## Risk and rollback
None; revert the commit.
`;

/** A working repository plus a finished description and a shortcut for raising its pull request. */
function workingRepo(autonomy: string, verify = 'true') {
  const base = baseRepo(autonomy, verify);
  const bodyFile = join(base.tools, 'body.md');
  writeFileSync(bodyFile, BODY);
  const raise = (...extra: string[]) => base.vsdlc('pr', '--title', 'feat: add a greeting', '--body-file', bodyFile, ...extra);
  return { ...base, bodyFile, raise, receipt: join(base.repo, '.git/vsdlc/receipt.json') };
}

test('ready records a receipt for the commit when verify passes and the branch merges cleanly', () => {
  const { repo, vsdlc, receipt } = workingRepo('L1');
  const result = vsdlc('ready');
  assert.equal(result.code, 0, result.output);
  assert.equal(JSON.parse(readFileSync(receipt, 'utf8')).head, git(repo, 'rev-parse', 'HEAD'));
});

test('ready refuses the main branch, uncommitted changes, a conflict and a failing verify', () => {
  const onMain = workingRepo('L1');
  git(onMain.repo, 'checkout', '-q', 'main');
  assert.match(onMain.vsdlc('ready').output, /check out a working branch/);

  const dirty = workingRepo('L1');
  writeFileSync(join(dirty.repo, 'stray.txt'), 'x');
  assert.match(dirty.vsdlc('ready').output, /uncommitted changes/);

  const conflicted = workingRepo('L1');
  commit(conflicted.repo, 'app.txt', 'mine\n');
  git(conflicted.repo, 'checkout', '-q', 'main');
  commit(conflicted.repo, 'app.txt', 'theirs\n');
  git(conflicted.repo, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
  git(conflicted.repo, 'checkout', '-q', 'feat/1-greeting');
  assert.match(conflicted.vsdlc('ready').output, /conflicts with origin\/main/);

  const red = workingRepo('L1', 'false');
  assert.match(red.vsdlc('ready').output, /verify command failed/);

  for (const { vsdlc, receipt } of [onMain, dirty, conflicted, red]) {
    assert.equal(vsdlc('ready').code, 1);
    assert.equal(existsSync(receipt), false);
  }
});

test('pr refuses a commit with no receipt, including one made after ready ran', () => {
  const { repo, vsdlc, raise } = workingRepo('L1');
  assert.match(raise().output, /no receipt for this commit/);
  vsdlc('ready');
  assert.equal(raise().code, 0);
  commit(repo, 'later.txt', 'x');
  const stale = raise();
  assert.equal(stale.code, 1);
  assert.match(stale.output, /no receipt for this commit/);
});

test('pr refuses a malformed title and an unfinished description', () => {
  const { vsdlc, bodyFile } = workingRepo('L1');
  vsdlc('ready');
  writeFileSync(bodyFile, '## What\n<!-- fill in -->\n| Requirement | Test |\n|---|---|\n|  |  |\n');
  const result = vsdlc('pr', '--title', 'Added stuff', '--body-file', bodyFile);
  assert.equal(result.code, 1);
  for (const problem of [/title must read/, /missing "## Why"/, /template comments/, /at least one filled row/]) {
    assert.match(result.output, problem);
  }
  assert.equal(vsdlc('pr', '--title', 'feat: x').code, 2);
});

test('pr is a dry run by default, and at L0 refuses to execute', () => {
  const { origin, ghCalls, vsdlc, raise } = workingRepo('L0');
  vsdlc('ready');
  const dryRun = raise();
  assert.equal(dryRun.code, 0);
  assert.match(dryRun.output, /git push origin HEAD:refs\/heads\/feat\/1-greeting/);
  assert.match(dryRun.output, /gh pr create --base main --head feat\/1-greeting --title 'feat: add a greeting'/);

  const refused = raise('--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /autonomy is L0/);
  assert.equal(git(origin, 'branch', '--list', 'feat/1-greeting'), '');
  assert.deepEqual(ghCalls(), []);
});

test('pr --execute at L1 pushes the branch to origin and opens the pull request', () => {
  const { repo, origin, ghCalls, bodyFile, vsdlc, raise } = workingRepo('L1');
  vsdlc('ready');
  const result = raise('--execute');
  assert.equal(result.code, 0, result.output);
  assert.equal(git(origin, 'rev-parse', 'feat/1-greeting'), git(repo, 'rev-parse', 'HEAD'));
  assert.deepEqual(ghCalls()[0]?.args, ['pr', 'create', '--base', 'main', '--head', 'feat/1-greeting', '--title', 'feat: add a greeting', '--body-file', bodyFile]);
});

test('ready refuses a branch whose name does not match <type>/<issue>-<slug>, showing the expected form and the actual name (#10)', () => {
  for (const name of ['feature/1-greeting', 'feat/1-Hello', 'feat/1-greeting_page', 'feat/1--greeting', 'feat/1-', 'greeting', 'feat/1/greeting', 'chore/7', 'feat/1-2']) {
    const { repo, vsdlc, receipt } = workingRepo('L1');
    git(repo, 'branch', '-m', name);
    const result = vsdlc('ready');
    assert.equal(result.code, 1, name);
    assert.match(result.output, new RegExp(`not ready: branch "${name}" does not match <type>/<issue>-<slug>`), name);
    assert.match(result.output, /type one of feat, fix, docs, test, refactor, chore.*for example feat\/42-contact-form/, name);
    assert.equal(existsSync(receipt), false, name);
  }
});

test('ready accepts the branch names the standard allows, with or without an issue number (#10)', () => {
  for (const name of ['feat/1-greeting', 'fix/20-loose-ends', 'docs/contact-form', 'chore/7-a', 'refactor/3-a-b-c-4', 'test/greeting']) {
    const { repo, vsdlc } = workingRepo('L1');
    git(repo, 'branch', '-m', name);
    const result = vsdlc('ready');
    assert.equal(result.code, 0, `${name}: ${result.output}`);
  }
});

test('pr --execute prints git\'s own result line for the push, naming the branch it reached (T7)', () => {
  const { vsdlc, raise } = workingRepo('L1');
  vsdlc('ready');
  const result = raise('--execute');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /\[new branch\] +HEAD -> feat\/1-greeting/);
});

test('pr --execute exits 1, says gh could not be run, and says the branch was already pushed when the GitHub CLI is not installed (#29 AC2)', () => {
  const { repo, origin, tools, bodyFile, vsdlc, vsdlcWith } = workingRepo('L1');
  assert.equal(vsdlc('ready').code, 0);
  const result = vsdlcWith({ PATH: pathWithoutGh(tools) }, 'pr', '--title', 'feat: add a greeting', '--body-file', bodyFile, '--execute');
  assert.equal(result.code, 1);
  assert.match(result.output, /gh could not be run .*install the GitHub CLI and put it on PATH/);
  assert.match(result.output, /branch feat\/1-greeting was already pushed/);
  assert.equal(git(origin, 'rev-parse', 'feat/1-greeting'), git(repo, 'rev-parse', 'HEAD'));
});
