import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { git, workingRepo } from './testing.js';

const MERGED_AS = 'a'.repeat(40);
const VISIBLE_ISSUE = '## Problem\nThe page is blank.\nChanges what a user sees.\n\n## Acceptance criteria\n- **AC1** It greets.\n\n## Out of scope\nNothing.\n';
const INTERNAL_ISSUE = VISIBLE_ISSUE.replace('\nChanges what a user sees.\n', '');
const thread = (firstLine: string, extra: object = {}) => ({
  id: 'T',
  isResolved: false,
  path: 'greeting.txt',
  line: 1,
  originalLine: 1,
  comments: { nodes: [{ body: firstLine, viewerDidAuthor: true, author: { login: 'reviewer' } }] },
  ...extra,
});

/** A working repository with pull request 7 open at its head; `pull` and `threads` override what GitHub reports. */
function mergeable(autonomy: string, pull: object = {}, threads: object[] = []) {
  const base = workingRepo(autonomy);
  const head = git(base.repo, 'rev-parse', 'HEAD');
  const accept = { body: `**Sign-off: accept** at ${head}\n\nAll requirements met.`, viewerDidAuthor: true, isMinimized: false };
  const report = (overrides: object, otherReplies: object = {}) =>
    base.ghReplies({
      baseRefName: { state: 'OPEN', baseRefName: 'main', headRefOid: head, mergeable: 'MERGEABLE', statusCheckRollup: [{ conclusion: 'SUCCESS' }], comments: [accept], closingIssuesReferences: [{ number: 3 }], ...overrides },
      'issue view': { body: VISIBLE_ISSUE, comments: [] },
      reviewThreads: [{ data: { repository: { pullRequest: { headRefOid: head, baseRefOid: head, reviews: { nodes: [] }, reviewThreads: { nodes: threads } } } } }],
      'issues/7/comments': { html_url: 'https://example.test/comment/1' },
      mergeCommit: { state: 'MERGED', headRefOid: head, mergeCommit: { oid: MERGED_AS } },
      ...otherReplies,
    });
  report(pull);
  const file = join(base.tools, 'text.md');
  const signoff = (verdict: string, ...extra: string[]) => {
    writeFileSync(file, 'Read the change before the reports.\n');
    return base.vsdlc('signoff', '--pr', '7', '--verdict', verdict, '--body-file', file, ...extra);
  };
  const merge = (message: string, ...extra: string[]) => {
    writeFileSync(file, message);
    return base.vsdlc('merge', '--pr', '7', '--message-file', file, ...extra);
  };
  /** Calls that changed GitHub: posted comments and merges. */
  const changes = () => base.ghCalls().filter(({ args }) => args.includes('POST') || args[1] === 'merge');
  return { ...base, head, accept, report, signoff, merge, changes };
}

const MESSAGE = 'feat: add a greeting\n\nGreets the named user.\n\nFixes #1\n';

test('signoff --execute records the verdict against the head commit as a comment', () => {
  const { head, signoff, changes } = mergeable('L1');
  const result = signoff('accept', '--execute');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /https:\/\/example\.test\/comment\/1/);
  assert.deepEqual(changes().map(({ input }) => JSON.parse(input).body), [`**Sign-off: accept** at ${head}\n\nRead the change before the reports.`]);
});

test('signoff refuses to accept a pull request that is not in a state to merge', () => {
  const cases: [pull: object, threads: object[], problem: RegExp][] = [
    [{ statusCheckRollup: [{ conclusion: 'FAILURE' }] }, [], /every check must have passed/],
    [{ statusCheckRollup: [{ conclusion: '', status: 'IN_PROGRESS' }] }, [], /every check must have passed/],
    [{ statusCheckRollup: [] }, [], /there must be at least one/],
    [{ mergeable: 'CONFLICTING' }, [], /reports it as CONFLICTING/],
    [{ baseRefName: 'release' }, [], /targets release, not main/],
    [{ state: 'CLOSED' }, [], /pull request is CLOSED/],
    [{}, [thread('**High · blocking**')], /still holds the merge/],
    [{}, [thread('**Low · follow-up**')], /has no reply from this account/],
    [{}, [thread('**Low · follow-up**', { comments: { nodes: [{ body: '**Low · follow-up**', viewerDidAuthor: true }, { body: 'lgtm', viewerDidAuthor: false }] } })], /has no reply from this account/],
  ];
  for (const [pull, threads, problem] of cases) {
    const { signoff, changes } = mergeable('L1', pull, threads);
    const result = signoff('accept', '--execute');
    assert.equal(result.code, 1, String(problem));
    assert.match(result.output, problem);
    assert.deepEqual(changes(), []);
  }
});

test('signoff accepts a legacy status check, and resolved or answered threads', () => {
  const answered = thread('**Low · follow-up**', { comments: { nodes: [{ body: '**Low · follow-up**', viewerDidAuthor: true }, { body: '**Disputed.**', viewerDidAuthor: true }] } });
  const { signoff } = mergeable('L1', { statusCheckRollup: [{ state: 'SUCCESS' }, { conclusion: 'SKIPPED' }] }, [thread('**High · blocking**', { isResolved: true }), answered]);
  assert.equal(signoff('accept').code, 0);
});

test('signoff records a reject on a failing pull request, but only for the commit checked out', () => {
  const { signoff, changes, report } = mergeable('L1', { statusCheckRollup: [{ conclusion: 'FAILURE' }] });
  assert.equal(signoff('reject', '--execute').code, 0);
  assert.match(JSON.parse(changes()[0]?.input ?? '').body, /^\*\*Sign-off: reject\*\* at /);

  report({ headRefOid: 'f'.repeat(40) });
  const moved = signoff('reject', '--execute');
  assert.equal(moved.code, 1);
  assert.match(moved.output, /check out the pull request's head \(fffffff\)/);
  assert.equal(signoff('maybe').code, 2);
  assert.equal(changes().length, 1);
});

test('merge --execute at L2 squash-merges the accepted head commit and confirms it landed', () => {
  const { head, merge, changes } = mergeable('L2');
  const result = merge(MESSAGE, '--execute');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, new RegExp(`merged as ${MERGED_AS}`));
  assert.deepEqual(changes().map(({ args }) => args), [
    ['pr', 'merge', '7', '--squash', '--delete-branch', '--match-head-commit', head, '--subject', 'feat: add a greeting (#7)', '--body', 'Greets the named user.\n\nFixes #1'],
  ]);
});

test('merge refuses without an accept at the head commit as the latest sign-off', () => {
  const { accept, merge, changes, report } = mergeable('L2');
  const stale = { ...accept, body: `**Sign-off: accept** at ${'b'.repeat(40)}\n\nOlder commit.` };
  const reject = { ...accept, body: accept.body.replace('accept', 'reject') };
  const stranger = { ...accept, viewerDidAuthor: false };
  const hidden = { ...accept, isMinimized: true };
  for (const comments of [[], [{ ...accept, body: 'Looks good to me' }], [stale], [accept, reject], [reject, stranger], [reject, hidden], [stranger]]) {
    report({ comments });
    const result = merge(MESSAGE, '--execute');
    assert.equal(result.code, 1);
    assert.match(result.output, /latest sign-off from this account must be an accept at the head commit/);
  }
  report({ comments: [reject, accept, { ...stranger, body: reject.body }, { ...accept, body: 'thanks' }] });
  assert.equal(merge(MESSAGE).code, 0);
  assert.deepEqual(changes(), []);
});

test('merge refuses a pull request that stopped being mergeable after its sign-off', () => {
  const { merge, changes } = mergeable('L2', { statusCheckRollup: [{ conclusion: 'FAILURE' }] }, [thread('A new question from a person')]);
  const result = merge(MESSAGE, '--execute');
  assert.equal(result.code, 1);
  assert.match(result.output, /every check must have passed/);
  assert.match(result.output, /still holds the merge/);
  assert.deepEqual(changes(), []);
});

test('merge refuses a message without a commit-style subject and a body', () => {
  const { merge, vsdlc } = mergeable('L2');
  assert.match(merge('Added stuff\n\nBody.\n').output, /first line must read/);
  assert.match(merge('feat: add a greeting\n').output, /needs a body/);
  assert.equal(vsdlc('merge', '--pr', '7').code, 2);
});

test('merge is a dry run by default, and below L2 refuses to execute', () => {
  const { merge, changes } = mergeable('L1');
  const dryRun = merge(MESSAGE);
  assert.equal(dryRun.code, 0);
  assert.match(dryRun.output, /squash-merge pull request 7 at \w{7} into main:\nfeat: add a greeting \(#7\)/);
  const refused = merge(MESSAGE, '--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /autonomy is L1 and this needs L2/);
  assert.deepEqual(changes(), []);
});

test('merge reports failure when GitHub refuses the merge or does not show it as merged afterwards', () => {
  const { merge, report, head } = mergeable('L2');
  report({}, { 'pr merge': { fail: 'Head branch was modified' } });
  const refused = merge(MESSAGE, '--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /Head branch was modified/);

  report({}, { mergeCommit: { state: 'OPEN', headRefOid: head, mergeCommit: null } });
  const unconfirmed = merge(MESSAGE, '--execute');
  assert.equal(unconfirmed.code, 1);
  assert.match(unconfirmed.output, /cannot confirm the merge: the pull request is OPEN/);

  report({}, { mergeCommit: {} });
  const empty = merge(MESSAGE, '--execute');
  assert.equal(empty.code, 1);
  assert.match(empty.output, /gh answered with an empty or malformed pull request for 7/);
});

/** A mergeable pull request whose repository requires the given roles; `comments` are what GitHub shows on it. */
function requiring(roles: string[], comments: (head: string) => object[], autonomy = 'L2') {
  const base = mergeable(autonomy);
  const manifestPath = join(base.repo, '.vsdlc/repo.json');
  writeFileSync(manifestPath, JSON.stringify({ ...JSON.parse(readFileSync(manifestPath, 'utf8')), require: roles }));
  base.report({ comments: [...comments(base.head), base.accept] });
  return base;
}
const said = (role: string, verdict: string, sha: string, extra: object = {}) => ({
  body: `**${role}: ${verdict}** at ${sha}\n\nReport.`,
  viewerDidAuthor: true,
  isMinimized: false,
  ...extra,
});

test('merge and an accepting signoff refuse while a required role has no passing report at the head, naming the role (#17 AC7)', () => {
  const old = 'c'.repeat(40);
  const cases: [string, (head: string) => object[]][] = [
    ['no report', () => []],
    ['a failing report', (head) => [said('QA', 'fail', head)]],
    ['a pass at an older commit', () => [said('QA', 'pass', old)]],
    ['a pass from another account', (head) => [said('QA', 'pass', head, { viewerDidAuthor: false })]],
    ['a minimized pass', (head) => [said('QA', 'pass', head, { isMinimized: true })]],
    ['a pass followed by a fail', (head) => [said('QA', 'pass', head), said('QA', 'fail', head)]],
    ['a pass that is not at the start of the comment', (head) => [{ ...said('QA', 'pass', head), body: `Note: **QA: pass** at ${head}` }]],
    ['a pass for the other role', (head) => [said('UX', 'pass', head)]],
  ];
  for (const [name, comments] of cases) {
    const { merge, signoff, changes, head } = requiring(['qa'], comments);
    const problem = new RegExp(`a passing QA report at the head commit ${head.slice(0, 7)} is required; run the qa skill`);
    for (const result of [merge(MESSAGE, '--execute'), signoff('accept', '--execute')]) {
      assert.equal(result.code, 1, name);
      assert.match(result.output, problem, name);
    }
    assert.deepEqual(changes(), [], name);
  }
});

test('merge and an accepting signoff proceed once every required role has a passing report at the head (#17 AC7)', () => {
  const { merge, signoff, changes, head } = requiring(['qa', 'ux'], (sha) => [said('QA', 'fail', sha), said('QA', 'pass', sha), said('UX', 'pass', sha)]);
  assert.equal(signoff('accept').code, 0);
  const result = merge(MESSAGE, '--execute');
  assert.equal(result.code, 0, result.output);
  assert.equal(changes().length, 1);
  assert.equal(changes()[0]?.args[1], 'merge');
  assert.ok(changes()[0]?.args.includes(head));
});

test('a repository requiring both roles names only the one that is missing, and a reject is still recorded (#17 AC7)', () => {
  const { merge, signoff, changes } = requiring(['qa', 'ux'], (head) => [said('QA', 'pass', head)]);
  const refused = merge(MESSAGE, '--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /a passing UX report at the head commit/);
  assert.doesNotMatch(refused.output, /a passing QA report/);
  assert.equal(signoff('reject', '--execute').code, 0);
  assert.match(JSON.parse(changes()[0]?.input ?? '').body, /^\*\*Sign-off: reject\*\* at /);
});

test('with no require list, failing or absent QA and UX reports do not hold the merge (#17 AC7)', () => {
  const { merge, accept, report, head } = mergeable('L2');
  report({ comments: [said('QA', 'fail', head), said('UX', 'fail', head), accept] });
  assert.equal(merge(MESSAGE).code, 0);
});

test('a required report is refused when anything sits between the verdict and the commit, or follows the commit directly (#20 AC5)', () => {
  const variants: [string, (head: string) => string][] = [
    ['text between the verdict and the commit', (head) => `**QA: pass** (retry) at ${head}`],
    ['a qualifier after the verdict', (head) => `**QA: pass**, mostly at ${head}`],
    ['a word before the verdict', (head) => `**QA: re-pass** at ${head}`],
    ['more hex digits after the commit', (head) => `**QA: pass** at ${head}a`],
    ['two spaces before at', (head) => `**QA: pass**  at ${head}`],
  ];
  for (const [name, firstLine] of variants) {
    const { merge, signoff, changes, head } = requiring(['qa'], (sha) => [{ ...said('QA', 'pass', sha), body: `${firstLine(sha)}\n\nReport.` }]);
    for (const result of [merge(MESSAGE, '--execute'), signoff('accept', '--execute')]) {
      assert.equal(result.code, 1, name);
      assert.match(result.output, new RegExp(`a passing QA report at the head commit ${head.slice(0, 7)} is required`), name);
    }
    assert.deepEqual(changes(), [], name);
  }
});

test('require asks for nothing when the role is not due: an issue that does not change what a user sees, or no single issue (#31)', () => {
  const cases: [string, object, object][] = [
    ['an issue without the line', { 'issue view': { body: INTERNAL_ISSUE, comments: [] } }, {}],
    ['no closing issue', {}, { closingIssuesReferences: [] }],
    ['two closing issues', {}, { closingIssuesReferences: [{ number: 3 }, { number: 4 }] }],
  ];
  for (const [name, replies, pull] of cases) {
    const base = requiring(['qa', 'ux'], () => []);
    base.report({ comments: [base.accept], ...pull }, replies);
    assert.equal(base.signoff('accept', '--execute').code, 0, name);
    const result = base.merge(MESSAGE, '--execute');
    assert.equal(result.code, 0, `${name}: ${result.output}`);
  }
});

test('require asks only for the roles that are due: the UX note leaves QA and a missing UX report is refused (#31)', () => {
  const note = { body: '**UX brief: not needed** nothing to look at', viewerDidAuthor: true, isMinimized: false };
  const base = requiring(['qa', 'ux'], (head) => [said('QA', 'pass', head)]);
  base.report({ comments: [said('QA', 'pass', base.head), base.accept] }, { 'issue view': { body: VISIBLE_ISSUE, comments: [note] } });
  assert.equal(base.merge(MESSAGE, '--execute').code, 0);
  const other = requiring(['qa', 'ux'], (head) => [said('QA', 'pass', head)]);
  const refused = other.merge(MESSAGE, '--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /a passing UX report at the head commit/);
});

test('signoff refuses a reasons file that starts with the tool\'s own "**Sign-off:" header, and posts nothing (T4)', () => {
  const { signoff, changes, tools, vsdlc } = mergeable('L1');
  writeFileSync(join(tools, 'own.md'), '**Sign-off: accept** at abc\n\nReasons.\n');
  const result = vsdlc('signoff', '--pr', '7', '--verdict', 'accept', '--body-file', join(tools, 'own.md'), '--execute');
  assert.equal(result.code, 1);
  assert.match(result.output, /the tool writes that header/);
  assert.deepEqual(changes(), []);
  assert.equal(signoff('accept', '--execute').code, 0);
  assert.equal(changes().length, 1);
});

test('signoff and merge print a message and exit 1 when gh answers with an empty pull request, and post and merge nothing', () => {
  const { ghReplies, signoff, merge, changes } = mergeable('L2');
  ghReplies({ 'pr view': {} });
  for (const result of [signoff('accept', '--execute'), merge(MESSAGE, '--execute')]) {
    assert.equal(result.code, 1);
    assert.match(result.output, /gh answered with an empty or malformed pull request for 7/);
    assert.doesNotMatch(result.output, /Cannot read properties/);
  }
  assert.deepEqual(changes(), []);
});

/** A repository requiring QA and UX, where pull request 7 reports `pull` and the issue read answers `issue`; returns the merge outcome. */
function gated(pull: object, issue: object = { body: VISIBLE_ISSUE, comments: [] }) {
  const base = requiring(['qa', 'ux'], () => []);
  base.report({ comments: [base.accept], ...pull }, { 'issue view': issue });
  return { base, signed: base.signoff('accept', '--execute'), merged: () => base.merge(MESSAGE, '--execute') };
}

test('with no closing reference from GitHub, the closing keywords in the pull request body decide what is due', () => {
  for (const body of ['Fixes #3', 'this closes #3.', 'RESOLVED: #3', 'Closed #3\n\nand fixes #3']) {
    const { signed } = gated({ closingIssuesReferences: [], body });
    assert.equal(signed.code, 1, body);
    assert.match(signed.output, /a passing QA report at the head commit/, body);
  }
  for (const body of ['Mentions #3 only', 'Fixes other/repo#3', 'Fixes #3 and fixes #4', undefined]) {
    const { signed } = gated({ closingIssuesReferences: [], body });
    assert.equal(signed.code, 0, `${body}: ${signed.output}`);
  }
});

test('the body fallback also reads owner/repo#n and an issue URL of this repository, case-insensitively, and no other repository', () => {
  for (const body of ['Fixes me/own#3', 'closes ME/Own#3', 'Resolves https://github.com/me/own/issues/3', 'fixes https://github.com/Me/OWN/issues/3.']) {
    const { signed } = gated({ closingIssuesReferences: [], body });
    assert.equal(signed.code, 1, body);
    assert.match(signed.output, /a passing QA report at the head commit/, body);
  }
  for (const body of ['Fixes other/own#3', 'Fixes me/other#3', 'Fixes https://github.com/someone/own/issues/3', 'Fixes https://github.com/me/own/pull/3']) {
    const { signed } = gated({ closingIssuesReferences: [], body });
    assert.equal(signed.code, 0, `${body}: ${signed.output}`);
  }
});

test('the body fallback skips code blocks, code spans and HTML comments, and #0', () => {
  const ignored = ['```\nFixes #3\n```', '~~~sh\nFixes #3\n~~~', '```\nFixes #3 (never closed)', 'Use `Fixes #3` to link', '<!-- Fixes #3 -->', '<!--\nFixes #3\n-->', 'Fixes #0'];
  for (const body of ignored) {
    const { signed } = gated({ closingIssuesReferences: [], body });
    assert.equal(signed.code, 0, `${body}: ${signed.output}`);
  }
  const { signed } = gated({ closingIssuesReferences: [], body: '```\ncode\n```\nand `x` <!-- c -->\nFixes #3' });
  assert.equal(signed.code, 1, signed.output);
});

test('the body fallback does not count a number that is a pull request or does not exist, and does not stop for it', () => {
  const cases: [string, object][] = [['a pull request', { pull_request: { url: 'x' } }], ['a missing issue', { fail: 'gh: Not Found (HTTP 404)' }]];
  for (const [name, reply] of cases) {
    const base = requiring(['qa', 'ux'], () => []);
    base.report({ comments: [base.accept], closingIssuesReferences: [], body: 'Fixes #3' }, { 'repos/me/own/issues/3': reply });
    const signed = base.signoff('accept', '--execute');
    assert.equal(signed.code, 0, `${name}: ${signed.output}`);
  }
  const base = requiring(['qa', 'ux'], () => []);
  base.report({ comments: [base.accept], closingIssuesReferences: [], body: 'Fixes #3' }, { 'repos/me/own/issues/3': { fail: 'HTTP 500' } });
  assert.equal(base.signoff('accept', '--execute').code, 1);
});

test('a closing keyword in the body is ignored when GitHub does report a closing issue', () => {
  const { signed } = gated({ closingIssuesReferences: [{ number: 3 }], body: 'Fixes #4' }, { body: INTERNAL_ISSUE, comments: [] });
  assert.equal(signed.code, 0, signed.output);
});

test('a closing reference to an issue of another repository is not this repository\'s issue', () => {
  const elsewhere = { number: 3, repository: { name: 'other', owner: { login: 'someone' } } };
  assert.equal(gated({ closingIssuesReferences: [elsewhere], body: '' }).signed.code, 0);
  const here = { number: 3, repository: { name: 'own', owner: { login: 'Me' } } };
  const { signed } = gated({ closingIssuesReferences: [here] });
  assert.equal(signed.code, 1);
  assert.match(signed.output, /a passing QA report/);
});

test('signoff and merge print a message and refuse when the issue or the closing references come back malformed', () => {
  const cases: [string, object, object, RegExp][] = [
    ['an empty issue', {}, {}, /empty or malformed issue for 3/],
    ['an issue without comments', {}, { body: VISIBLE_ISSUE }, /empty or malformed issue for 3/],
    ['no closingIssuesReferences', { closingIssuesReferences: undefined }, { body: VISIBLE_ISSUE, comments: [] }, /without closingIssuesReferences/],
  ];
  for (const [name, pull, issue, message] of cases) {
    const base = requiring(['qa', 'ux'], () => []);
    base.report({ comments: [base.accept], ...pull }, { 'issue view': issue });
    for (const result of [base.signoff('accept', '--execute'), base.merge(MESSAGE, '--execute')]) {
      assert.equal(result.code, 1, name);
      assert.match(result.output, message, name);
      assert.doesNotMatch(result.output, /Cannot read properties|is not iterable/, name);
    }
    assert.deepEqual(base.changes(), [], name);
  }
});
