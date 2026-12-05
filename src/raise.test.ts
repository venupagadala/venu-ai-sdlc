import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// End-to-end: the built CLI against a scratch repository whose origin is a local bare repository.
// GitHub itself is the one thing outside the system, so `gh` is replaced by a script that records its arguments.
const CLI = fileURLToPath(new URL('cli.js', import.meta.url));
const scratch = () => mkdtempSync(join(tmpdir(), 'vsdlc-'));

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

function git(repo: string, ...args: string[]): string {
  const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

function commit(repo: string, file: string, content: string): void {
  writeFileSync(join(repo, file), content);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', `chore: ${file}`);
}

/** A repository on a working branch one commit ahead of origin/main, initialised with the given verify command. */
function workingRepo(autonomy: string, verify = 'true') {
  const repo = scratch();
  const origin = scratch();
  const tools = scratch();
  const ghLog = join(tools, 'gh.log');
  const bodyFile = join(tools, 'body.md');
  writeFileSync(bodyFile, BODY);
  writeFileSync(join(tools, 'gh'), '#!/bin/sh\necho "$@" > "$GH_LOG"\n');
  chmodSync(join(tools, 'gh'), 0o755);

  git(origin, 'init', '-q', '--bare');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'remote', 'add', 'origin', origin);
  const env = { ...process.env, GH_LOG: ghLog, PATH: `${tools}${delimiter}${process.env.PATH}` };
  const vsdlc = (...args: string[]) => {
    const result = spawnSync(process.execPath, [CLI, ...args, repo], { encoding: 'utf8', env });
    return { code: result.status, output: result.stdout + result.stderr };
  };
  assert.equal(vsdlc('init', '--verify', verify, '--autonomy', autonomy, '--execute').code, 0);
  commit(repo, 'app.txt', 'base\n');
  git(repo, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
  git(repo, 'checkout', '-q', '-b', 'feat/1-greeting');
  commit(repo, 'greeting.txt', 'hello\n');

  const raise = (...extra: string[]) => vsdlc('pr', '--title', 'feat: add a greeting', '--body-file', bodyFile, ...extra);
  const receipt = join(repo, '.git/vsdlc/receipt.json');
  return { repo, origin, ghLog, bodyFile, vsdlc, raise, receipt };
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
  const { origin, ghLog, vsdlc, raise } = workingRepo('L0');
  vsdlc('ready');
  const dryRun = raise();
  assert.equal(dryRun.code, 0);
  assert.match(dryRun.output, /git push origin HEAD:refs\/heads\/feat\/1-greeting/);
  assert.match(dryRun.output, /gh pr create --base main --head feat\/1-greeting --title 'feat: add a greeting'/);

  const refused = raise('--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /autonomy is L0/);
  assert.equal(git(origin, 'branch', '--list', 'feat/1-greeting'), '');
  assert.equal(existsSync(ghLog), false);
});

test('pr --execute at L1 pushes the branch to origin and opens the pull request', () => {
  const { repo, origin, ghLog, bodyFile, vsdlc, raise } = workingRepo('L1');
  vsdlc('ready');
  const result = raise('--execute');
  assert.equal(result.code, 0, result.output);
  assert.equal(git(origin, 'rev-parse', 'feat/1-greeting'), git(repo, 'rev-parse', 'HEAD'));
  assert.equal(
    readFileSync(ghLog, 'utf8').trim(),
    `pr create --base main --head feat/1-greeting --title feat: add a greeting --body-file ${bodyFile}`,
  );
});
