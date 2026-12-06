import { spawnSync } from 'node:child_process';
import { gh, ghPull, isObject, isText, readText, shortSha } from './files.js';
import { repositoryIdentity } from './identity.js';
import { endsWithChangesLine } from './issue.js';
import { type Manifest, dryRunOrRefused, refusedInFork } from './manifest.js';
import { TITLE_LIMIT, titleOk } from './pr.js';
import { type State, state } from './ready.js';
import { refusedUpstreamVisible } from './visible.js';
import { postComment } from './report.js';
import { fetchThreads, isAnswered, pullNumber } from './threads.js';
import { NOT_NEEDED } from './ux.js';

const VERDICTS = ['accept', 'reject', 'insufficient'];
/** How a sign-off comment opens. `merge` reads the latest one to decide whether the head commit was accepted. */
export const SIGNOFF = /^\*\*Sign-off: (accept|reject|insufficient)\*\* at ([0-9a-f]{40})/;
/** How a QA or UX report opens. A repository that requires a role needs its latest one to be a pass at the head commit. */
export const REPORT = /^\*\*(QA|UX): (pass|fail)\*\* at ([0-9a-f]{40})\b/;
const PASSED = ['SUCCESS', 'SKIPPED', 'NEUTRAL'];
const RUNNING = ['', 'PENDING', 'EXPECTED', 'QUEUED', 'IN_PROGRESS', 'WAITING'];
/** The fields of a pull request that say whether its checks and mergeability allow a merge. */
export const CHECK_FIELDS = 'mergeable,statusCheckRollup';

/** A comment on a pull request or issue, as `gh` reports it. */
export interface Posted {
  body: string;
  viewerDidAuthor: boolean;
  isMinimized: boolean;
}

export interface Checked {
  mergeable: string;
  statusCheckRollup: { conclusion?: string; state?: string }[];
}

export type Role = 'qa' | 'ux';

interface Pull extends Checked {
  state: string;
  baseRefName: string;
  closingIssuesReferences: { number: number }[];
  body?: string;
  headRefOid: string;
  comments: Posted[];
}

/** Every visible comment from the signed-in account, oldest first. Anyone can comment on a public repository, so only the account `vsdlc` posts as counts. */
export const ownVisible = (thing: { comments: Posted[] }): Posted[] => thing.comments.filter((comment) => comment.viewerDidAuthor && !comment.isMinimized);

/** The matches of `opening` against the start of each of this account's visible comments, oldest first. */
export const ownComments = (pull: { comments: Posted[] }, opening: RegExp): RegExpExecArray[] =>
  ownVisible(pull)
    .map((comment) => opening.exec(comment.body))
    .filter((match) => match !== null);

/** The one issue a pull request closes, which is what QA tests against; undefined when it closes none or several. */
export function onlyIssue(pull: { closingIssuesReferences: { number: number }[] }): number | undefined {
  const [closing, ...others] = pull.closingIssuesReferences;
  return closing !== undefined && others.length === 0 ? closing.number : undefined;
}

/**
 * A closing keyword and an issue reference in a pull request body: `Fixes #12`, `closed owner/repo#3`, or
 * `resolves https://github.com/owner/repo/issues/3`. Groups 1 and 2 are the repository and number of the `owner/repo#n`
 * or bare `#n` form, groups 3 and 4 those of the URL form.
 */
const CLOSING_KEYWORD = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+(?:(?:([\w.-]+\/[\w.-]+))?#(\d+)|https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+))\b/gi;

/** The body without what GitHub does not read as text: fenced code blocks (an unclosed one runs to the end), inline code spans and HTML comments. */
const prose = (body: string): string => body.replace(/(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g, ' ').replace(/(`+)[\s\S]*?\1/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ');

/** Whether `number` is an issue of this repository: false for one that does not exist and for a pull request. Any other failure of gh is thrown. */
function isIssue(repo: string, own: string | undefined, number: number): boolean {
  try {
    const found = gh(repo, ['api', `repos/${own ?? '{owner}/{repo}'}/issues/${number}`]);
    return !(isObject(found) && found.pull_request !== undefined);
  } catch (error) {
    if (error instanceof Error && /\b404\b|Not Found/i.test(error.message)) return false;
    throw error;
  }
}

/**
 * The issues a pull request closes in this repository. GitHub's own list is used; it is empty for a pull request whose
 * base is not the default branch, which GitHub never links, so then the closing keywords in the body decide, for a number that is an issue of this repository. A
 * reference GitHub reports for another repository than the pinned origin is not this repository's issue.
 */
export function closingIssues(repo: string, manifest: Manifest, pull: { closingIssuesReferences: unknown; body?: unknown }): { number: number }[] {
  if (!Array.isArray(pull.closingIssuesReferences)) throw new Error('gh answered without closingIssuesReferences for the pull request; run it again, or check that gh is signed in');
  const refs: unknown[] = pull.closingIssuesReferences;
  const own = repositoryIdentity(manifest.remotes.origin);
  const listed = refs.filter((ref): ref is { number: number } & Record<string, unknown> => isObject(ref) && typeof ref.number === 'number')
    .filter((ref) => {
      const repository = ref.repository;
      if (!isObject(repository) || !isObject(repository.owner)) return true;
      return own === undefined || `${String(repository.owner.login)}/${String(repository.name)}`.toLowerCase() === own;
    })
    .map((ref) => ({ number: ref.number }));
  if (refs.length > 0) return listed;
  const body = typeof pull.body === 'string' ? pull.body : '';
  const named = [...prose(body).matchAll(CLOSING_KEYWORD)]
    .filter((match) => {
      const qualified = match[1] ?? match[3];
      return qualified === undefined || (own !== undefined && qualified.toLowerCase() === own);
    })
    .map((match) => Number(match[2] ?? match[4]))
    .filter((number) => number > 0);
  return [...new Set(named)].filter((number) => isIssue(repo, own, number)).map((number) => ({ number }));
}

/** The pull request with `closingIssuesReferences` replaced by the issues it closes in this repository (see `closingIssues`). */
export const withClosing = <T extends { closingIssuesReferences: { number: number }[]; body?: string }>(repo: string, manifest: Manifest, pull: T): T => ({ ...pull, closingIssuesReferences: closingIssues(repo, manifest, pull) });

/**
 * The roles whose report is due, the one rule `status` and the merge gate share. QA and UX are due only when the pull
 * request closes exactly one issue and that issue's Problem ends with the "changes what a user sees" line; UX is
 * not due when the issue carries the "UX brief: not needed" note. None is due in a fork.
 */
export function dueRoles(repo: string, manifest: Manifest, pull: { closingIssuesReferences: { number: number }[] }): Role[] {
  if (manifest.kind === 'fork') return [];
  const only = onlyIssue(pull);
  if (only === undefined) return [];
  const issue = gh(repo, ['issue', 'view', String(only), '--json', 'body,comments']);
  if (!isObject(issue) || typeof issue.body !== 'string' || !Array.isArray(issue.comments)) throw new Error(`gh answered with an empty or malformed issue for ${only}; run it again, or check that gh is signed in`);
  if (!endsWithChangesLine(issue.body)) return [];
  return ownVisible(issue as { comments: Posted[] }).some((comment) => comment.body.startsWith(NOT_NEEDED)) ? ['qa'] : ['qa', 'ux'];
}

/**
 * Everything in a pull request's mergeability and checks that stops it being accepted or merged. A fork usually
 * runs no checks, so a fork is held back only by a check that has failed or is still running.
 */
export function checkProblems(pull: Checked, fork: boolean): string[] {
  const outcomes = pull.statusCheckRollup.map((check) => check.conclusion ?? check.state ?? '');
  const problems: string[] = [];
  if (pull.mergeable !== 'MERGEABLE') problems.push(`GitHub reports it as ${pull.mergeable}; resolve the conflict, or retry if GitHub is still working it out`);
  if (outcomes.some((outcome) => !PASSED.includes(outcome) && !RUNNING.includes(outcome))) problems.push('a check has not passed: every check must have passed on the head commit');
  else if (outcomes.some((outcome) => RUNNING.includes(outcome))) problems.push('checks are still running; every check must have passed first, so run this again when they finish');
  else if (outcomes.length === 0 && !fork) problems.push('every check must have passed on the head commit, and there must be at least one');
  return problems;
}

/** The pull request as GitHub reports it, and every reason it is not in a state to be accepted or merged. */
function gate(repo: string, current: State, number: number): { pull: Pull; problems: string[] } {
  const pull = withClosing(repo, current.manifest, ghPull<Pull>(repo, number, `state,baseRefName,headRefOid,comments,body,closingIssuesReferences,${CHECK_FIELDS}`));
  const open = fetchThreads(repo, number).threads.filter((thread) => !thread.resolved);
  const { mainBranch, kind } = current.manifest;
  const checks: [ok: boolean, problem: string][] = [
    [pull.state === 'OPEN', `the pull request is ${pull.state}`],
    [pull.baseRefName === mainBranch, `it targets ${pull.baseRefName}, not ${mainBranch}`],
    [!open.some((thread) => thread.blocking), 'a review thread still holds the merge'],
    [open.every(isAnswered), 'a review thread has no reply from this account'],
  ];
  const required = current.manifest.require ?? [];
  // A required role asks for a report only when the one rule says it is due; otherwise `require` asks for nothing.
  const due = required.length > 0 ? dueRoles(repo, current.manifest, pull) : [];
  for (const role of required.filter((name) => due.includes(name))) {
    const latest = ownComments(pull, REPORT).filter((match) => match[1]?.toLowerCase() === role).at(-1);
    checks.push([latest?.[2] === 'pass' && latest[3] === pull.headRefOid, `a passing ${role.toUpperCase()} report at the head commit ${shortSha(pull.headRefOid)} is required; run the ${role} skill`]);
  }
  return { pull, problems: [...checkProblems(pull, kind === 'fork'), ...checks.filter(([ok]) => !ok).map(([, problem]) => problem)] };
}

const refuse = (action: string, problems: string[]): number => {
  for (const problem of problems) console.error(`cannot ${action}: ${problem}`);
  return 1;
};

/** Record a ruling on the pull request's head commit as a comment. An accept is what `merge` later requires. */
export function signoff(repo: string, options: { pr?: string; verdict?: string; 'body-file'?: string; execute?: boolean }): number {
  const number = pullNumber(options.pr);
  const reasons = readText(options['body-file'] ?? '');
  const { verdict = '' } = options;
  if (number === undefined || !VERDICTS.includes(verdict) || !isText(reasons)) {
    console.error(`give --pr <number>, --verdict ${VERDICTS.join('|')} and --body-file <path to the reasons>`);
    return 2;
  }
  const current = state(repo);
  if (!current) return 1;
  if (/^\*\*Sign-off:/.test(reasons.trim())) {
    console.error('cannot sign off: the reasons file begins with a "**Sign-off:" header; the tool writes that header itself, so leave it out');
    return 1;
  }
  if (refusedUpstreamVisible(current.manifest, 'sign off', { 'sign-off': reasons })) return 1;

  try {
    const { pull, problems } = gate(repo, current, number);
    // The ruling is on the commit that was read, so that commit must be the one checked out.
    if (pull.headRefOid !== current.head) return refuse('sign off', [`check out the pull request's head (${shortSha(pull.headRefOid)}) first`]);
    if (verdict === 'accept' && problems.length > 0) return refuse('accept', problems);

    const body = `**Sign-off: ${verdict}** at ${pull.headRefOid}\n\n${reasons.trim()}`;
    console.log(body);
    const stop = dryRunOrRefused(current.manifest, options.execute);
    if (stop !== undefined) return stop;
    postComment(repo, number, body);
    return 0;
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
}

/** Squash-merge a pull request whose head commit has been accepted and is still in a state to merge. */
export function merge(repo: string, options: { pr?: string; 'message-file'?: string; execute?: boolean }): number {
  const number = pullNumber(options.pr);
  const message = readText(options['message-file'] ?? '');
  if (number === undefined || message === undefined) {
    console.error('give --pr <number> and --message-file <path to the squash message>');
    return 2;
  }
  const [subject = '', ...rest] = message.trim().split('\n');
  const body = rest.join('\n').trim();
  const current = state(repo);
  if (!current) return 1;
  if (refusedInFork(current.manifest, 'the upstream project merges; a fork pull request is only for private review')) return 1;

  try {
    const { pull, problems } = gate(repo, current, number);
    const ruling = ownComments(pull, SIGNOFF).at(-1);
    if (ruling?.[1] !== 'accept' || ruling[2] !== pull.headRefOid) {
      problems.push(`the latest sign-off from this account must be an accept at the head commit ${shortSha(pull.headRefOid)}`);
    }
    if (!titleOk(subject)) problems.push(`the message's first line must read "<type>: <summary>" in ${TITLE_LIMIT} characters or fewer`);
    if (body === '') problems.push('the message needs a body saying what changed and why');
    if (problems.length > 0) return refuse('merge', problems);

    const title = `${subject} (#${number})`;
    console.log(`squash-merge pull request ${number} at ${shortSha(pull.headRefOid)} into ${pull.baseRefName}:\n${title}\n\n${body}`);
    const stop = dryRunOrRefused(current.manifest, options.execute, 'L2');
    if (stop !== undefined) return stop;

    // --match-head-commit makes GitHub refuse if anything was pushed after the checks above.
    const args = ['pr', 'merge', String(number), '--squash', '--delete-branch', '--match-head-commit', pull.headRefOid, '--subject', title, '--body', body];
    if (spawnSync('gh', args, { cwd: repo, stdio: 'inherit' }).status !== 0) return 1;
    const after = ghPull<{ state: string; headRefOid: string; mergeCommit: { oid: string } | null }>(repo, number, 'state,headRefOid,mergeCommit');
    if (after.state !== 'MERGED') return refuse('confirm the merge', [`the pull request is ${after.state}`]);
    console.log(`merged as ${after.mergeCommit?.oid}`);
    return 0;
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
}
