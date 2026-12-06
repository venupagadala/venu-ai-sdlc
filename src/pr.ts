import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { ghNotRun, isText, readText, remoteUrl, run } from './files.js';
import { type GitHubRepository, type Manifest, dryRunOrRefused, forkRepositories, githubRepository, originPushProblem, sameRepository } from './manifest.js';
import { COMMIT_TYPES } from './names.js';
import { type Receipt, state } from './ready.js';
import { commitMessageVisible, upstreamVisible } from './visible.js';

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

export const shellQuote = (arg: string): string => (/^[\w@%+:,./-][\w@%+=:,./-]*$/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`);

/**
 * What stops a description written to the project's own format from being posted: emptiness, template comments, and
 * anything that would reach the upstream project from a public fork (see `upstreamVisible`), checked everywhere,
 * code spans and fences included.
 */
function forkDescriptionProblems(title: string, body: string, project: GitHubRepository | undefined): [ok: boolean, problem: string][] {
  const visible = (what: string, text: string): [boolean, string][] => (project ? upstreamVisible(text, project) : []).map((problem) => [false, `the ${what} ${problem}`]);
  return [
    [isText(title), 'the title is empty'],
    [isText(body), 'the description is empty'],
    [!body.includes('<!--'), 'description still has template comments; replace them'],
    ...visible('title', title),
    ...visible('description', body),
  ];
}

/** The messages of the commits a fork's branch adds to the project's main branch, one per commit. */
function commitMessages(repo: string, base: string): string[] {
  return (run('git', ['log', '--format=%B%x00', `${base}..HEAD`], repo) ?? '').split('\0').map((message) => message.trim()).filter((message) => message !== '');
}

/** What the branch's commit messages would show on the upstream project; they are pushed to the public fork. */
function commitProblems(repo: string, base: string, project: GitHubRepository | undefined): [ok: boolean, problem: string][] {
  if (!project || !/^[0-9a-f]{40}$/.test(base)) return [];
  return commitMessages(repo, base).flatMap((message) =>
    commitMessageVisible(message, project).map((problem): [boolean, string] => [false, `the commit message "${message.split('\n')[0]}" ${problem}`]));
}

/** What stops a description from following the toolkit's pull-request template. */
const ownDescriptionProblems = (title: string, body: string): [ok: boolean, problem: string][] => [
  [titleOk(title), `title must read "<type>: <summary>" in ${TITLE_LIMIT} characters or fewer`],
  ...SECTIONS.map((heading): [boolean, string] => [body.includes(heading), `description is missing "${heading}"`]),
  [!body.includes('<!--'), 'description still has template comments; replace them'],
  [hasMapping(body), 'the requirement-to-test table needs at least one filled row'],
];

/** Run a push; the arrow's right-hand side must name the branch that was meant, and anything else is an incident. */
function pushLanded(repo: string, push: string[], branch: string): boolean {
  const pushed = spawnSync(push[0] as string, push.slice(1), { cwd: repo, encoding: 'utf8' });
  const output = pushed.stdout + pushed.stderr;
  if (pushed.status === 0 && (output.includes(`-> ${branch}`) || output.includes('Everything up-to-date'))) {
    // Git's own result line, so the caller can read which branch the push reached.
    for (const line of output.split('\n')) if (/->|up-to-date/.test(line)) console.log(line.trim());
    return true;
  }
  console.error(`push did not land on ${branch}:\n${output}`);
  return false;
}

/** What a fork's pull request must not do: push anywhere but the fork, or reach a fork main that is not a fast-forward. */
function forkTargetProblems(repo: string, manifest: Manifest, mainSha: string): [ok: boolean, problem: string][] {
  const [origin, upstream] = [remoteUrl(repo, 'origin'), remoteUrl(repo, 'upstream')].map(githubRepository);
  const named = forkRepositories(manifest)?.fork;
  return [
    [origin !== undefined && upstream !== undefined && !sameRepository(origin, upstream), 'origin and upstream are the same repository, or not on GitHub; refusing to push'],
    [originPushProblem(repo, manifest.remotes.origin, manifest.remotes.upstream) === undefined, `refusing to push: ${originPushProblem(repo, manifest.remotes.origin, manifest.remotes.upstream)}`],
    [origin !== undefined && named !== undefined && sameRepository(origin, named), 'the origin remote is not the fork the manifest names'],
    [/^[0-9a-f]{40}$/.test(mainSha), 'the receipt has no upstream commit to bring the fork up to; run "vsdlc ready"'],
    [(run('git', ['ls-remote', '--heads', 'origin', `refs/heads/${manifest.mainBranch}`], repo) ?? '') !== '', `the fork has no ${manifest.mainBranch} branch to bring up to date`],
  ];
}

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
  const fork = manifest.kind === 'fork';

  const checks: [ok: boolean, problem: string][] = [
    [current.clean && receipt.head === head, 'no receipt for this commit; run "vsdlc ready"'],
    ...(fork ? [...forkDescriptionProblems(title, body, forkRepositories(manifest)?.project), ...commitProblems(repo, receipt.base ?? '', forkRepositories(manifest)?.project), ...forkTargetProblems(repo, manifest, receipt.base ?? '')] : ownDescriptionProblems(title, body)),
  ];
  const failed = checks.filter(([ok]) => !ok);
  if (failed.length > 0) {
    for (const [, problem] of failed) console.error(`cannot raise: ${problem}`);
    return 1;
  }

  const push = ['git', 'push', 'origin', `HEAD:refs/heads/${branch}`];
  // A plain push, so git itself refuses anything but a fast-forward of the fork's main to the commit the branch was checked against.
  const pushMain = ['git', 'push', 'origin', `${receipt.base}:refs/heads/${manifest.mainBranch}`];
  const create = ['gh', 'pr', 'create', ...(fork ? ['--draft'] : []), '--base', manifest.mainBranch, '--head', branch, '--title', title, '--body-file', resolve(bodyFile as string)];
  const commands = fork ? [push, pushMain, create] : [push, create];
  for (const command of commands) console.log(command.map(shellQuote).join(' '));
  const stop = dryRunOrRefused(manifest, options.execute);
  if (stop !== undefined) return stop;

  if (!pushLanded(repo, push, branch)) return 1;
  if (fork && !pushLanded(repo, pushMain, manifest.mainBranch)) {
    console.error(`the fork's ${manifest.mainBranch} has commits upstream does not, or could not be updated; resolving that is the human's call`);
    return 1;
  }
  const opened = spawnSync(create[0] as string, create.slice(1), { cwd: repo, stdio: 'inherit' });
  if (opened.error) console.error(`${ghNotRun(opened.error)}; branch ${branch} was already pushed, so run the command again once gh works`);
  return opened.status === 0 ? 0 : 1;
}
