import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { readText } from './files.js';
import { dryRunOrRefused } from './manifest.js';
import { COMMIT_TYPES } from './names.js';
import { type Receipt, state } from './ready.js';

const TITLE = new RegExp(`^(${COMMIT_TYPES.join('|')}): \\S`);
export const TITLE_LIMIT = 72;
/** True for a commit-style subject: "<type>: <summary>" within the length limit. */
export const titleOk = (title: string): boolean => TITLE.test(title) && title.length <= TITLE_LIMIT;
const SECTIONS = ['## What', '## Why', '## How it was verified', '## Risk and rollback'];

/** True when the requirement-to-test table has a row, other than its header, with both cells filled. */
function hasMapping(body: string): boolean {
  return body.split('\n').some((line) => {
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    return cells.length === 2 && cells[0] !== 'Requirement' && cells.every((cell) => cell !== '' && !/^-+$/.test(cell));
  });
}

const shellQuote = (arg: string): string => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`);

/** Push the checked-out branch and open its pull request, once it has a receipt and a complete description. */
export function pr(repo: string, options: { title?: string; 'body-file'?: string; execute?: boolean }): number {
  const { title, 'body-file': bodyFile } = options;
  const body = bodyFile && readText(bodyFile);
  if (!title || !body) {
    console.error('give --title "<type>: <summary>" and --body-file <path to a readable description>');
    return 2;
  }
  const current = state(repo);
  if (!current) return 1;
  const { manifest, branch, head } = current;
  const receipt = JSON.parse(readText(current.receiptPath) ?? '{}') as Partial<Receipt>;

  const checks: [ok: boolean, problem: string][] = [
    [manifest.kind === 'own', 'fork mode is not built yet'],
    [current.clean && receipt.head === head, 'no receipt for this commit; run "vsdlc ready"'],
    [titleOk(title), `title must read "<type>: <summary>" in ${TITLE_LIMIT} characters or fewer`],
    ...SECTIONS.map((heading): [boolean, string] => [body.includes(heading), `description is missing "${heading}"`]),
    [!body.includes('<!--'), 'description still has template comments; replace them'],
    [hasMapping(body), 'the requirement-to-test table needs at least one filled row'],
  ];
  const failed = checks.filter(([ok]) => !ok);
  if (failed.length > 0) {
    for (const [, problem] of failed) console.error(`cannot raise: ${problem}`);
    return 1;
  }

  const push = ['git', 'push', 'origin', `HEAD:refs/heads/${branch}`];
  const create = ['gh', 'pr', 'create', '--base', manifest.mainBranch, '--head', branch, '--title', title, '--body-file', resolve(bodyFile as string)];
  for (const command of [push, create]) console.log(command.map(shellQuote).join(' '));
  const stop = dryRunOrRefused(manifest, options.execute);
  if (stop !== undefined) return stop;

  const pushed = spawnSync(push[0] as string, push.slice(1), { cwd: repo, encoding: 'utf8' });
  const pushOutput = pushed.stdout + pushed.stderr;
  // The right-hand side of the arrow is the branch that actually changed; anything else is an incident.
  if (pushed.status !== 0 || !pushOutput.includes(`-> ${branch}`)) {
    console.error(`push did not land on ${branch}:\n${pushOutput}`);
    return 1;
  }
  return spawnSync(create[0] as string, create.slice(1), { cwd: repo, stdio: 'inherit' }).status === 0 ? 0 : 1;
}
