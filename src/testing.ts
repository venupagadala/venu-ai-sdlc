import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Shared setup for the end-to-end tests: the built CLI, run against a scratch repository whose origin is a
// local bare repository. GitHub is the one thing outside the system, so `gh` is replaced by a script that
// records each call and answers from canned replies.
const CLI = fileURLToPath(new URL('cli.js', import.meta.url));
const FAKE_GH = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const input = args.includes('--input') ? fs.readFileSync(0, 'utf8') : '';
fs.appendFileSync(process.env.GH_LOG, JSON.stringify({ args, input, target: process.env.GH_REPO, host: process.env.GH_HOST }) + '\\n');
const replies = JSON.parse(fs.readFileSync(process.env.GH_REPLIES, 'utf8'));
const key = Object.keys(replies).find((part) => args.join(' ').includes(part));
const reply = key ? replies[key] : {};
if (reply.fail) {
  process.stderr.write(reply.fail);
  process.exit(1);
}
process.stdout.write(JSON.stringify(reply));
`;

/** Every scratch folder this process made, removed when it ends so a test run leaves nothing in the temp directory. */
const made: string[] = [];
process.on('exit', () => {
  for (const path of made) rmSync(path, { recursive: true, force: true });
});

export const scratch = (): string => {
  const path = mkdtempSync(join(tmpdir(), 'vsdlc-'));
  made.push(path);
  return path;
};

export function git(repo: string, ...args: string[]): string {
  const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

/** A PATH on which `git` works and `gh` does not exist, for the commands that must say so when the GitHub CLI is missing. */
export function pathWithoutGh(tools: string): string {
  const dir = join(tools, 'no-gh');
  mkdirSync(dir, { recursive: true });
  const real = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(join(dir, 'git'), `#!/bin/sh\nexec ${real} "$@"\n`, { mode: 0o755 });
  return dir;
}

export function commit(repo: string, file: string, content: string): void {
  writeFileSync(join(repo, file), content);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', `chore: ${file}`);
}

/** The fake `gh` and the environment that points the CLI at it, with a scratch home so no test touches the real one. */
function fakeGh() {
  const tools = scratch();
  const ghLog = join(tools, 'gh.log');
  const ghReplies = join(tools, 'replies.json');
  const home = scratch();
  writeFileSync(ghReplies, '{}');
  writeFileSync(join(tools, 'gh'), FAKE_GH);
  chmodSync(join(tools, 'gh'), 0o755);
  const env: NodeJS.ProcessEnv = { ...process.env, GH_LOG: ghLog, GH_REPLIES: ghReplies, VSDLC_HOME: home, PATH: `${tools}${delimiter}${process.env.PATH}` };
  delete env.GH_REPO;
  delete env.GH_HOST;
  return {
    tools,
    home,
    env,
    /** Set what the fake gh answers: the reply whose key appears in the call's arguments. `{ fail: message }` makes that call fail. */
    ghReplies: (replies: Record<string, unknown>) => writeFileSync(ghReplies, JSON.stringify(replies)),
    /** Every call made to gh so far, with the repository `GH_REPO` named for it. */
    ghCalls: (): { args: string[]; input: string; target?: string; host?: string }[] =>
      existsSync(ghLog) ? readFileSync(ghLog, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [],
  };
}

const runCli = (env: NodeJS.ProcessEnv, repo: string, args: string[], extra: NodeJS.ProcessEnv = {}) => {
  const result = spawnSync(process.execPath, [CLI, ...args, repo], { encoding: 'utf8', env: { ...env, ...extra } });
  return { code: result.status, output: result.stdout + result.stderr };
};

/** The URL a scratch own repository's origin reads as; git reaches its local bare repository through `insteadOf`. */
export const OWN_URL = 'https://github.com/me/own.git';

/** A repository on branch feat/1-greeting, one commit ahead of origin/main, initialised with the given settings. */
export function workingRepo(autonomy: string, verify = 'true') {
  const repo = scratch();
  const origin = scratch();
  const { tools, env, ghReplies, ghCalls } = fakeGh();

  git(origin, 'init', '-q', '--bare');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'remote', 'add', 'origin', OWN_URL);
  const vsdlc = (...args: string[]) => runCli(env, repo, args);
  assert.equal(vsdlc('init', '--verify', verify, '--autonomy', autonomy, '--execute').code, 0);
  git(repo, 'config', `url.${origin}.insteadOf`, OWN_URL);
  commit(repo, 'app.txt', 'base\n');
  git(repo, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
  git(repo, 'checkout', '-q', '-b', 'feat/1-greeting');
  commit(repo, 'greeting.txt', 'hello\n');

  return { repo, origin, tools, vsdlc, vsdlcWith: (extra: NodeJS.ProcessEnv, ...args: string[]) => runCli(env, repo, args, extra), ghReplies, ghCalls };
}

/** The fork's and the project's GitHub URLs in a fork scratch setup; git reaches them through local bare repositories. */
export const FORK_URL = 'https://github.com/contributor/widgets.git';
export const UPSTREAM_URL = 'https://github.com/maintainer/widgets.git';

/**
 * A checkout of a fork: `origin` is the fork and `upstream` the project, two local bare repositories that git reaches
 * through `insteadOf` while the configured URLs read as GitHub's. The branch fix-typo is one commit ahead of
 * upstream/main. The manifest is in a scratch home, set by VSDLC_HOME for every command, and is created by
 * `init --fork` unless `initialise` is false.
 */
export function forkRepo(verify = 'true', initialise = true) {
  const repo = scratch();
  const forkBare = scratch();
  const upstreamBare = scratch();
  const seed = scratch();
  const { tools, home, env, ghReplies, ghCalls } = fakeGh();

  for (const bare of [forkBare, upstreamBare]) git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(seed, 'init', '-q', '-b', 'main');
  git(seed, 'config', 'user.email', 'test@example.com');
  git(seed, 'config', 'user.name', 'Test');
  commit(seed, 'app.txt', 'base\n');
  for (const bare of [forkBare, upstreamBare]) git(seed, 'push', '-q', bare, 'HEAD:refs/heads/main');

  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'user.name', 'Test');
  for (const [name, url, bare] of [['origin', FORK_URL, forkBare], ['upstream', UPSTREAM_URL, upstreamBare]] as const) {
    git(repo, 'remote', 'add', name, url);
    git(repo, 'config', `url.${bare}.insteadOf`, url);
  }
  git(repo, 'fetch', '-q', '--all');
  git(repo, 'remote', 'set-head', 'upstream', 'main');
  git(repo, 'checkout', '-q', '-b', 'fix-typo', '--no-track', 'upstream/main');
  commit(repo, 'typo.txt', 'fixed\n');

  const vsdlc = (...args: string[]) => runCli(env, repo, args);
  if (initialise) assert.equal(vsdlc('init', '--fork', '--verify', verify, '--execute').code, 0);
  return {
    repo,
    forkBare,
    upstreamBare,
    home,
    tools,
    vsdlc,
    /** Run a command with extra environment variables, such as an ambient GH_REPO. */
    vsdlcWith: (extra: NodeJS.ProcessEnv, ...args: string[]) => runCli(env, repo, args, extra),
    ghReplies,
    ghCalls,
    /** The manifest `init --fork` wrote. */
    manifestPath: join(home, 'forks', 'maintainer', 'widgets', 'repo.json'),
  };
}
