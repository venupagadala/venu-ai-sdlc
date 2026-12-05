import { gh } from './files.js';
import { section } from './issue.js';
import { CHECK_FIELDS, type Checked, type Posted, REPORT, SIGNOFF, checkProblems, ownComments, ownVisible } from './merge.js';
import type { Manifest } from './manifest.js';
import { RESULTS } from './qa.js';
import { state } from './ready.js';
import { AREA_RESULTS } from './report.js';
import { CLOSING_LINE } from './review.js';
import { fetchThreads, isAnswered, isDisputed, pullNumber } from './threads.js';
import { NOT_NEEDED } from './ux.js';

type Role = 'qa' | 'ux';

interface Pull extends Checked {
  state: string;
  headRefOid: string;
  comments: Posted[];
  closingIssuesReferences: { number: number }[];
}

interface Phase {
  name: 'review' | 'remediation' | 're-review' | 'qa-ux' | 'sign-off' | 'merge' | 'stop' | 'merged' | 'closed';
  why: string;
}

/** The last line of an issue's Problem section when the issue changes what a user sees. */
const CHANGES_WHAT_A_USER_SEES = 'Changes what a user sees.';
/** The results a report's tables can hold in their second column, and those that mean nothing went wrong. */
const RESULT_WORDS = [...RESULTS, ...AREA_RESULTS];
const FINE = ['pass', 'ok', 'not-applicable'];

/** The cells of one row of a Markdown table; a pipe escaped with a backslash stays in its cell. */
const cells = (row: string): string[] =>
  row
    .split(/(?<!\\)\|/)
    .slice(1, -1)
    .map((cell) => cell.trim());

/**
 * True when a failed report failed only on what could not be tested: in its tables, every result that is not a pass
 * (`pass`, `ok`, `not-applicable`) is `blocked`, or `issue` with notes that start "blocked:", and there is at least one.
 * In a UX report a High finding is a real failure whatever else it says, and an area a finding explains is not one,
 * as in the UX verdict.
 */
function onlyUntestable(report: string): boolean {
  const rows = report.split('\n').filter((line) => line.startsWith('|')).map(cells);
  const findings = rows.filter((row) => row.length === 4);
  if (findings.some(([, severity]) => severity === 'High')) return false;
  let blocked = 0;
  for (const [area = '', result = '', notes = ''] of rows.filter((row) => row.length === 3)) {
    if (!RESULT_WORDS.includes(result) || FINE.includes(result)) continue;
    if (result === 'blocked' || (result === 'issue' && notes.startsWith('blocked:'))) blocked++;
    else if (!findings.some(([explained]) => explained === area)) return false;
  }
  return blocked > 0;
}

/** True when the issue's Problem ends with the "changes what a user sees" line and no UX brief was ruled out on it. */
function changesWhatAUserSees(repo: string, number: number): boolean {
  const issue = gh(repo, ['issue', 'view', String(number), '--json', 'body,comments']) as { body: string; comments: Posted[] };
  const last = section(issue.body, '## Problem')?.trimEnd().split('\n').at(-1)?.trim();
  return last === CHANGES_WHAT_A_USER_SEES && !ownVisible(issue).some((comment) => comment.body.startsWith(NOT_NEEDED));
}

/** The one issue a pull request closes, which is what QA tests against; undefined when it closes none or several. */
function onlyIssue(pull: Pull): number | undefined {
  const [closing, ...others] = pull.closingIssuesReferences;
  return closing !== undefined && others.length === 0 ? closing.number : undefined;
}

/** The roles whose report is due, none in a fork: QA when the pull request closes exactly one issue, UX when required or that issue changes what a user sees. */
function dueRoles(repo: string, manifest: Manifest, pull: Pull): Role[] {
  // QA and UX do not run in a fork, whatever its pull request closes.
  if (manifest.kind === 'fork') return [];
  const only = onlyIssue(pull);
  const ux = manifest.require?.includes('ux') || (only !== undefined && changesWhatAUserSees(repo, only));
  const roles: Role[] = [];
  if (only !== undefined) roles.push('qa');
  if (ux) roles.push('ux');
  return roles;
}

const names = (roles: Role[]): string => roles.map((role) => role.toUpperCase()).join(' and ');

/** The phase of a reviewed pull request whose threads are answered and whose head was reviewed: the due reports, then the sign-off. */
function afterReview(pull: Pull, due: Role[], disputed: number): Phase {
  const head = pull.headRefOid;
  // A report counts even for a role that was not due, when it is at the head or its latest verdict is a fail: the
  // supervisor may have judged the issue visible from its criteria and run UX anyway. A failure it found must not be
  // passed over, and after a fix is pushed the role runs again, since nothing has yet confirmed the fix.
  const latest = (['qa', 'ux'] as const)
    .map((role) => ({ role, report: ownComments(pull, REPORT).filter((match) => match[1]?.toLowerCase() === role).at(-1) }))
    // QA can only run again when the pull request closes exactly one issue.
    .filter(({ role, report }) => due.includes(role) || report?.[3] === head || (report?.[2] === 'fail' && (role === 'ux' || onlyIssue(pull) !== undefined)));
  const failed = latest.filter(({ report }) => report?.[3] === head && report[2] === 'fail');
  // A blocked QA report cannot be run again once the pull request closes no single issue; it no longer counts as in play.
  const rerunnable = failed.filter(({ role }) => role === 'ux' || onlyIssue(pull) !== undefined);
  // A real failure goes to remediation even when another report only could not be tested: the human cannot help with it.
  const real = failed.filter(({ report }) => !onlyUntestable(report?.input ?? ''));
  if (real.length > 0) return { name: 'remediation', why: `the ${names(real.map(({ role }) => role))} report at ${head} failed` };
  if (rerunnable.length > 0) return { name: 'stop', why: `the ${names(rerunnable.map(({ role }) => role))} report at ${head} failed only on what could not be tested; the human clears the cause, then the role runs again` };
  const missing = latest.filter(({ report }) => report?.[3] !== head);
  if (missing.length > 0) return { name: 'qa-ux', why: `no ${names(missing.map(({ role }) => role))} report at the head ${head}` };

  const ruling = ownComments(pull, SIGNOFF).at(-1);
  if (ruling?.[2] !== head) return { name: 'sign-off', why: `reviews and due reports cover the head ${head}; no sign-off does` };
  if (ruling[1] === 'reject') return { name: 'remediation', why: `the latest sign-off is a reject at ${head}` };
  if (ruling[1] === 'insufficient') return { name: 'sign-off', why: `the latest sign-off at ${head} is insufficient: supply what it asks for, then rule again` };
  // The merge refuses while a blocking thread is open, so a dispute raised after the accept needs a new ruling.
  if (disputed > 0) return { name: 'sign-off', why: `the latest sign-off is an accept at ${head}, but ${disputed} blocking threads are open and disputed: the adjudicator rules on them` };
  return { name: 'merge', why: `the latest sign-off is an accept at ${head}` };
}

/** Where a pull request is in the cycle, read from GitHub: the first row of the cycle's table that matches. */
function phaseOf(repo: string, manifest: Manifest, number: number): Phase {
  const pull = gh(repo, ['pr', 'view', String(number), '--json', `state,headRefOid,comments,closingIssuesReferences,${CHECK_FIELDS}`]) as Pull;
  if (pull.state !== 'OPEN') return { name: pull.state === 'MERGED' ? 'merged' : 'closed', why: `pull request ${number} is ${pull.state.toLowerCase()}` };

  const { reviews, threads } = fetchThreads(repo, number);
  // Only a review this account posted through `vsdlc review` counts; a person's or a bot's does not.
  const reviewed = reviews.filter((review) => review.mine && review.commit !== undefined && CLOSING_LINE.test(review.body.trimEnd())).at(-1)?.commit;
  if (reviewed === undefined) return { name: 'review', why: 'no review from this account has been posted' };

  const open = threads.filter((thread) => !thread.resolved);
  const unanswered = open.filter((thread) => !isAnswered(thread)).length;
  const undisputed = open.filter((thread) => isAnswered(thread) && thread.blocking && !isDisputed(thread)).length;
  if (unanswered + undisputed > 0) return { name: 'remediation', why: `${unanswered + undisputed} open threads need remediation: ${unanswered} with no reply, ${undisputed} blocking and answered other than disputed` };
  if (reviewed !== pull.headRefOid) return { name: 're-review', why: `the head ${pull.headRefOid} is newer than the last review's commit ${reviewed}` };
  if (manifest.require?.includes('qa') && onlyIssue(pull) === undefined) {
    return { name: 'stop', why: `a QA report is required and pull request ${number} closes ${pull.closingIssuesReferences.length} issues, not exactly one: there is nothing to test against` };
  }
  // Every blocking thread still open at this point was answered as disputed; anything else went to remediation above.
  const disputed = open.filter((thread) => thread.blocking).length;
  const phase = afterReview(pull, dueRoles(repo, manifest, pull), disputed);
  if (phase.name !== 'merge') return phase;

  // The merge refuses a failing or running check and a conflict, so the supervisor is not sent there to be refused.
  const fork = manifest.kind === 'fork';
  const blocked = checkProblems(pull, fork);
  if (blocked.length > 0) return { name: 'stop', why: `${phase.why}, but ${blocked.join('; ')}` };
  // The upstream project merges a fork's work; the cycle ends here for the human.
  if (fork) return { name: 'stop', why: `${phase.why}: the fork pull request is done; hand the human the command from "vsdlc upstream" and the drafted text` };
  return phase;
}

/** Print the cycle phase of a pull request and why. Read-only. */
export function status(repo: string, options: { pr?: string }): number {
  const number = pullNumber(options.pr);
  if (number === undefined) {
    console.error('give --pr <number>');
    return 2;
  }
  const current = state(repo);
  if (!current) return 1;
  try {
    const { name, why } = phaseOf(repo, current.manifest, number);
    console.log(`phase: ${name}\n${why}`);
    return 0;
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
}
