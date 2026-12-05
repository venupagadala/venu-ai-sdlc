import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
fs.appendFileSync(process.env.GH_LOG, JSON.stringify({ args, input }) + '\\n');
const replies = JSON.parse(fs.readFileSync(process.env.GH_REPLIES, 'utf8'));
const key = Object.keys(replies).find((part) => args.join(' ').includes(part));
const reply = key ? replies[key] : {};
if (reply.fail) {
  process.stderr.write(reply.fail);
  process.exit(1);
}
process.stdout.write(JSON.stringify(reply));
`;

export const scratch = (): string => mkdtempSync(join(tmpdir(), 'vsdlc-'));

export function git(repo: string, ...args: string[]): string {
  const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

export function commit(repo: string, file: string, content: string): void {
  writeFileSync(join(repo, file), content);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', `chore: ${file}`);
}

/** A repository on branch feat/1-greeting, one commit ahead of origin/main, initialised with the given settings. */
export function workingRepo(autonomy: string, verify = 'true') {
  const repo = scratch();
  const origin = scratch();
  const tools = scratch();
  const ghLog = join(tools, 'gh.log');
  const ghReplies = join(tools, 'replies.json');
  writeFileSync(ghReplies, '{}');
  writeFileSync(join(tools, 'gh'), FAKE_GH);
  chmodSync(join(tools, 'gh'), 0o755);

  git(origin, 'init', '-q', '--bare');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'remote', 'add', 'origin', origin);
  const env = { ...process.env, GH_LOG: ghLog, GH_REPLIES: ghReplies, PATH: `${tools}${delimiter}${process.env.PATH}` };
  const vsdlc = (...args: string[]) => {
    const result = spawnSync(process.execPath, [CLI, ...args, repo], { encoding: 'utf8', env });
    return { code: result.status, output: result.stdout + result.stderr };
  };
  assert.equal(vsdlc('init', '--verify', verify, '--autonomy', autonomy, '--execute').code, 0);
  commit(repo, 'app.txt', 'base\n');
  git(repo, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
  git(repo, 'checkout', '-q', '-b', 'feat/1-greeting');
  commit(repo, 'greeting.txt', 'hello\n');

  return {
    repo,
    origin,
    tools,
    vsdlc,
    /** Set what the fake gh answers: the reply whose key appears in the call's arguments. `{ fail: message }` makes that call fail. */
    ghReplies: (replies: Record<string, unknown>) => writeFileSync(ghReplies, JSON.stringify(replies)),
    /** Every call made to gh so far. */
    ghCalls: (): { args: string[]; input: string }[] =>
      existsSync(ghLog) ? readFileSync(ghLog, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [],
  };
}
