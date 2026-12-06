import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { table } from './report.js';
import { git, workingRepo } from './testing.js';

const OLD = 'c'.repeat(40);
const CLOSING = '1 findings: 0 blocking, 1 follow-up.';
const ISSUE = '## Problem\nNobody greets the user.\n\n## Acceptance criteria\n- **AC1** It greets.\n\n## Out of scope\nNothing.\n';
const SEES = '## Problem\nThe page is blank.\nChanges what a user sees.\n\n## Acceptance criteria\n- **AC1** It greets.\n\n## Out of scope\nNothing.\n';
const QA_ONLY = { body: SEES, comments: [{ body: '**UX brief: not needed** nothing to look at', viewerDidAuthor: true, isMinimized: false }] };
const AREAS = ['input', 'navigation', 'access', 'failure', 'layout', 'regression'];
const UX_AREAS = ['layout', 'consistency', 'states', 'responsive', 'accessibility', 'wording'];

const comment = (body: string, extra: object = {}) => ({ body, viewerDidAuthor: true, isMinimized: false, ...extra });
const review = (body = `Read it all.\n\n${CLOSING}`, extra: object = {}) => ({ body, viewerDidAuthor: true, commit: { oid: 'HEAD' }, ...extra });
const thread = (replies: string[], extra: object = {}, first = '**High · blocking**') => ({
  id: 'T',
  isResolved: false,
  path: 'greeting.txt',
  line: 1,
  originalLine: 1,
  comments: { nodes: [{ body: first, viewerDidAuthor: true, author: { login: 'me' } }, ...replies.map((body) => ({ body, viewerDidAuthor: true, author: { login: 'me' } }))] },
  ...extra,
});

/** A QA report comment: every criterion and area passes unless `results` or `explored` say otherwise. */
const qaReport = (verdict: string, sha: string, results: string[][] = [['AC1', 'pass', 'ran it']], explored: string[][] = AREAS.map((area) => [area, 'ok', 'tried it'])) =>
  comment(`**QA: ${verdict}** at ${sha}\n\nSummary.\n\n**Tested:** the CLI\n\n${table(['Criterion', 'Result', 'Evidence'], results)}\n\n**Explored**\n\n${table(['Area', 'Result', 'Notes'], explored)}`);
const uxReport = (verdict: string, sha: string, areas: string[][] = UX_AREAS.map((area) => [area, 'ok', 'looked']), findings: string[][] = []) =>
  comment(`**UX: ${verdict}** at ${sha}\n\nSummary.\n\n**Looked at:** the page\n\n${table(['Area', 'Result', 'Notes'], areas)}${findings.length > 0 ? `\n\n${table(['Area', 'Severity', 'Seen', 'Where'], findings)}` : ''}`);
const blockedQa = (sha: string) => qaReport('fail', sha, [['AC1', 'blocked', 'no browser']], AREAS.map((area) => [area, area === 'layout' ? 'issue' : 'ok', area === 'layout' ? 'blocked: no browser' : 'tried it']));
const signoff = (verdict: string, sha: string) => comment(`**Sign-off: ${verdict}** at ${sha}\n\nReasons.`);

interface Scene {
  pull?: object;
  reviews?: object[];
  threads?: object[];
  comments?: (head: string) => object[];
  issue?: object;
  require?: string[];
}

/** A working repository whose pull request 7 is reviewed at its head and closes issue 3, changed by `scene`; `status` runs the command. */
function scene({ pull = {}, reviews = [review()], threads = [], comments = () => [], issue = QA_ONLY, require }: Scene = {}) {
  const base = workingRepo('L0');
  const head = git(base.repo, 'rev-parse', 'HEAD');
  if (require) {
    const path = join(base.repo, '.vsdlc/repo.json');
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), require }));
  }
  const at = (value: object) => JSON.parse(JSON.stringify(value).replaceAll('HEAD', head));
  base.ghReplies({
    'pr view': { state: 'OPEN', headRefOid: head, comments: at(comments(head)), closingIssuesReferences: [{ number: 3 }], mergeable: 'MERGEABLE', statusCheckRollup: [{ conclusion: 'SUCCESS' }], ...pull },
    'issue view': { body: ISSUE, comments: [], ...issue },
    reviewThreads: [{ data: { repository: { pullRequest: { headRefOid: head, baseRefOid: head, reviews: { nodes: at(reviews) }, reviewThreads: { nodes: threads } } } } }],
  });
  const status = () => {
    const result = base.vsdlc('status', '--pr', '7');
    const [first = '', second = ''] = result.output.split('\n');
    return { ...result, phase: first.replace('phase: ', ''), why: second };
  };
  return { ...base, head, status };
}

test('status prints merged or closed for a pull request that is not open, without reading its reviews (#11)', () => {
  for (const [state, phase] of [['MERGED', 'merged'], ['CLOSED', 'closed']] as const) {
    const { status, ghCalls } = scene({ pull: { state } });
    const result = status();
    assert.equal(result.code, 0, result.output);
    assert.equal(result.phase, phase);
    assert.match(result.why, new RegExp(`pull request 7 is ${phase}`));
    assert.equal(ghCalls().length, 1);
  }
});

test('status says review until this account has posted a review ending in the findings line, not for anyone\'s other review (#11)', () => {
  const cases: [string, object[]][] = [
    ['no reviews', []],
    ['a reply, which GitHub records as a review with no text', [review('')]],
    ['a person\'s review with the closing line', [review(`Looks fine.\n\n${CLOSING}`, { viewerDidAuthor: false })]],
    ['a review of this account that does not end with the line', [review('Read it all.')]],
    ['the line in the middle of a review', [review(`${CLOSING}\n\nThanks.`)]],
    ['a review whose commit is gone', [review(undefined, { commit: null })]],
  ];
  for (const [name, reviews] of cases) {
    const result = scene({ reviews }).status();
    assert.equal(result.code, 0, result.output);
    assert.equal(result.phase, 'review', name);
    assert.match(result.why, /no review from this account/);
  }
});

test('status does not take prose that ends like the findings line for a review this tool posted', () => {
  const result = scene({ reviews: [review('I count 0 findings: 0 blocking, 0 follow-up.')] }).status();
  assert.equal(result.phase, 'review');
});

test('status says remediation for an open thread with no reply or a blocking thread answered other than disputed, naming the count (#11)', () => {
  const cases: [string, object, RegExp][] = [
    ['a blocking thread with no reply', thread([]), /1 open threads need remediation: 1 with no reply, 0 blocking/],
    ['a follow-up thread with no reply', thread([], {}, '**Low · follow-up**'), /1 with no reply/],
    ['a blocking thread whose only reply is from someone else', thread([], { comments: { nodes: [{ body: '**High · blocking**', viewerDidAuthor: true }, { body: 'ok', viewerDidAuthor: false }] } }), /1 with no reply/],
    ['a blocking thread answered as fixed but left open', thread(['**Fixed** in abc.']), /0 with no reply, 1 blocking and answered other than disputed/],
  ];
  for (const [name, open, why] of cases) {
    const result = scene({ threads: [open, thread([], { isResolved: true })] }).status();
    assert.equal(result.phase, 'remediation', name);
    assert.match(result.why, why, name);
  }
});

test('status goes past threads that are resolved, disputed, or follow-ups the account answered (#11)', () => {
  const quiet = [thread(['**Disputed.**\n\nWrong.']), thread(['**Deferred** to #9.'], {}, '**Low · follow-up**'), thread([], { isResolved: true })];
  assert.equal(scene({ threads: quiet }).status().phase, 'qa-ux');
});

test('status says re-review when the head is newer than the last review, naming that commit, whoever reviewed since (#11)', () => {
  for (const reviews of [[review(undefined, { commit: { oid: OLD } })], [review(undefined, { commit: { oid: OLD } }), review(`Looks fine.\n\n${CLOSING}`, { viewerDidAuthor: false })]]) {
    const { status, head } = scene({ reviews });
    const result = status();
    assert.equal(result.phase, 're-review');
    assert.match(result.why, new RegExp(`the head ${head} is newer than the last review's commit ${OLD}`));
  }
  assert.equal(scene({ reviews: [review(undefined, { commit: { oid: OLD } }), review()] }).status().phase, 'qa-ux');
});

test('status puts an unanswered thread before a newer head, and both before any report (#11)', () => {
  const stale = [review(undefined, { commit: { oid: OLD } })];
  assert.equal(scene({ reviews: stale, threads: [thread([])] }).status().phase, 'remediation');
  assert.equal(scene({ reviews: stale, comments: (head) => [blockedQa(head)] }).status().phase, 're-review');
});

test('status says stop when a due report failed only on what could not be tested, and runs again once a later report replaces it (#11, #20 AC1)', () => {
  const stopped = scene({ comments: (head) => [blockedQa(head)] }).status();
  assert.equal(stopped.phase, 'stop');
  assert.match(stopped.why, /QA report at \w{40} failed only on what could not be tested/);

  const cleared = scene({ comments: (head) => [blockedQa(head), qaReport('pass', head)] }).status();
  assert.equal(cleared.phase, 'sign-off');
  assert.equal(scene({ comments: (head) => [qaReport('pass', head), blockedQa(head)] }).status().phase, 'stop');
});

test('status says remediation for a due report that failed for any other reason, naming the role (#11)', () => {
  const explored = (result: string, notes: string) => AREAS.map((area): string[] => [area, area === 'input' ? result : 'ok', area === 'input' ? notes : 'tried it']);
  const cases: [string, (head: string) => object[]][] = [
    ['a failing criterion', (head) => [qaReport('fail', head, [['AC1', 'fail', 'wrong']])]],
    ['an area with an issue that is not blocked', (head) => [qaReport('fail', head, undefined, explored('issue', 'saw a crash'))]],
    ['an area whose notes only mention blocked', (head) => [qaReport('fail', head, undefined, explored('issue', 'not blocked: it crashed'))]],
    ['a blocked criterion beside a failing one', (head) => [qaReport('fail', head, [['AC1', 'blocked', 'no browser'], ['AC2', 'fail', 'wrong']])]],
    ['a failing report with nothing blocked in it', (head) => [qaReport('fail', head, undefined, explored('ok', 'fine'))]],
  ];
  for (const [name, comments] of cases) {
    const result = scene({ comments }).status();
    assert.equal(result.phase, 'remediation', name);
    assert.match(result.why, /the QA report at \w{40} failed/, name);
  }
  const ux = scene({ issue: { body: SEES }, comments: (head) => [qaReport('pass', head), uxReport('fail', head, UX_AREAS.map((area) => [area, area === 'states' ? 'issue' : 'ok', 'clipped']), [['states', 'Medium', 'clipped', 'form']])] }).status();
  assert.equal(ux.phase, 'remediation');
  assert.match(ux.why, /the UX report/);
});

test('status sends the real failure to remediation when another report failed only on what could not be tested (#20 AC2)', () => {
  const real = uxReport('fail', 'HEAD', UX_AREAS.map((area) => [area, area === 'states' ? 'issue' : 'ok', 'clipped']), [['states', 'Medium', 'clipped', 'form']]);
  const result = scene({ require: ['ux'], comments: (head) => [blockedQa(head), real] }).status();
  assert.equal(result.phase, 'remediation');
  assert.match(result.why, /the UX report at \w{40} failed/);
  assert.doesNotMatch(result.why, /QA/);

  const high = uxReport('fail', 'HEAD', UX_AREAS.map((area) => [area, area === 'layout' ? 'issue' : 'ok', area === 'layout' ? 'blocked: no browser' : 'looked']), [['layout', 'High', 'a button is hidden', 'form']]);
  assert.equal(scene({ require: ['ux'], comments: () => [qaReport('pass', 'HEAD'), high] }).status().phase, 'remediation');

  const blockedUx = uxReport('fail', 'HEAD', UX_AREAS.map((area) => [area, area === 'layout' ? 'issue' : 'ok', area === 'layout' ? 'blocked: no browser' : 'looked']));
  assert.equal(scene({ require: ['ux'], comments: () => [qaReport('pass', 'HEAD'), blockedUx] }).status().phase, 'stop');
});

test('status counts a report at the head for a role that was not due, and one a finding explains as not a real failure', () => {
  const high = (head: string) => uxReport('fail', head, UX_AREAS.map((area) => [area, area === 'layout' ? 'issue' : 'ok', 'hidden']), [['layout', 'High', 'a button is hidden', 'form']]);
  for (const extra of [[], ['accept']]) {
    const result = scene({ comments: (head) => [qaReport('pass', head), high(head), ...extra.map((verdict) => signoff(verdict, head))] }).status();
    assert.equal(result.phase, 'remediation', String(extra));
    assert.match(result.why, /the UX report at \w{40} failed/);
  }
  const stale = scene({ comments: (head) => [qaReport('pass', head), high(OLD), signoff('accept', head)] }).status();
  assert.equal(stale.phase, 'qa-ux');
  assert.match(stale.why, /no UX report at the head/);
  assert.equal(scene({ comments: (head) => [qaReport('pass', head), uxReport('pass', OLD)] }).status().phase, 'sign-off');
  // QA cannot run again on a pull request that no longer closes exactly one issue, so its old fail must not hold it.
  const unlinked = scene({ pull: { closingIssuesReferences: [] }, comments: (head) => [qaReport('fail', OLD, [['AC1', 'fail', 'wrong']]), signoff('accept', head)] }).status();
  assert.equal(unlinked.phase, 'merge');

  const areas = UX_AREAS.map((area): string[] => (area === 'layout' ? [area, 'issue', 'blocked: no browser'] : area === 'states' ? [area, 'issue', 'clipped'] : [area, 'ok', 'looked']));
  const explained = uxReport('fail', 'HEAD', areas, [['states', 'Medium', 'clipped', 'form']]);
  assert.equal(scene({ require: ['ux'], comments: () => [qaReport('pass', 'HEAD'), explained] }).status().phase, 'stop');
  const unexplained = uxReport('fail', 'HEAD', areas, [['wording', 'Medium', 'vague', 'form']]);
  assert.equal(scene({ require: ['ux'], comments: () => [qaReport('pass', 'HEAD'), unexplained] }).status().phase, 'remediation');
});

test('status has no QA due, and does not stop, when a pull request closes no issue or several, whatever require names (#31)', () => {
  for (const closingIssuesReferences of [[], [{ number: 3 }, { number: 4 }]]) {
    const result = scene({ require: ['qa'], pull: { closingIssuesReferences } }).status();
    assert.equal(result.phase, 'sign-off', result.output);
    assert.match(result.output, /\ntrack: light\n$/);
  }
  assert.equal(scene({ require: ['qa'] }).status().phase, 'qa-ux');
});

test('status says sign-off, not merge, while a disputed blocking thread is open after an accept', () => {
  const comments = (head: string) => [qaReport('pass', head), signoff('accept', head)];
  const result = scene({ threads: [thread(['**Disputed.** it is right'])], comments }).status();
  assert.equal(result.phase, 'sign-off');
  assert.match(result.why, /1 blocking threads are open and disputed/);
  assert.equal(scene({ threads: [thread(['**Disputed.** it is right'], { isResolved: true })], comments }).status().phase, 'merge');
});

test('status says qa-ux when a due report is missing at the head, naming it, and ignores reports it cannot trust (#11)', () => {
  const cases: [string, (head: string) => object[], RegExp][] = [
    ['no report', () => [], /no QA report at the head/],
    ['a pass at an older commit', () => [qaReport('pass', OLD)], /no QA report at the head/],
    ['a fail at an older commit', () => [qaReport('fail', OLD)], /no QA report at the head/],
    ['a blocked-only fail at an older commit', () => [blockedQa(OLD)], /no QA report at the head/],
    ['a pass from another account', (head) => [{ ...qaReport('pass', head), viewerDidAuthor: false }], /no QA report/],
    ['a minimized pass', (head) => [{ ...qaReport('pass', head), isMinimized: true }], /no QA report/],
    ['a pass with text between the verdict and the commit', (head) => [{ ...qaReport('pass', head), body: qaReport('pass', head).body.replace('** at', '** (retry) at') }], /no QA report/],
  ];
  for (const [name, comments, why] of cases) {
    const result = scene({ comments }).status();
    assert.equal(result.phase, 'qa-ux', name);
    assert.match(result.why, why, name);
  }
  const uxMissing = scene({ issue: { body: SEES, comments: [] }, comments: (head) => [qaReport('pass', head)] }).status();
  assert.equal(uxMissing.phase, 'qa-ux');
  assert.match(uxMissing.why, /no UX report/);
});

test('status works out which reports are due from the issue and the UX note, and require does not change it (#11, #31)', () => {
  const light = { issue: { body: ISSUE } };
  assert.equal(scene(light).status().phase, 'sign-off');
  assert.equal(scene({ ...light, require: ['qa', 'ux'] }).status().phase, 'sign-off');
  const none = { pull: { closingIssuesReferences: [] } };
  assert.equal(scene(none).status().phase, 'sign-off');
  assert.equal(scene({ pull: { closingIssuesReferences: [{ number: 3 }, { number: 4 }] }, issue: { body: SEES } }).status().phase, 'sign-off');

  const seen = { issue: { body: SEES }, comments: (head: string) => [qaReport('pass', head)] };
  assert.equal(scene(seen).status().phase, 'qa-ux');
  assert.equal(scene({ ...seen, issue: { body: SEES, comments: [comment('**UX brief: not needed** nothing visible changes')] } }).status().phase, 'sign-off');
  for (const note of [comment('**UX brief: not needed** x', { viewerDidAuthor: false }), comment('**UX brief: not needed** x', { isMinimized: true }), comment('not needed')]) {
    assert.equal(scene({ ...seen, issue: { body: SEES, comments: [note] } }).status().phase, 'qa-ux');
  }
  assert.equal(scene({ ...seen, issue: { body: SEES.replace('Changes what a user sees.', 'It changes what a user sees, maybe.') } }).status().phase, 'sign-off');
});

test('status prints the track after the reason: full when QA or UX is due, light otherwise, and none for a pull request that is not open (#31)', () => {
  assert.match(scene().status().output, /^phase: qa-ux\n.*\ntrack: full\n$/);
  assert.match(scene({ issue: { body: SEES } }).status().output, /\ntrack: full\n$/);
  assert.match(scene({ issue: { body: ISSUE } }).status().output, /^phase: sign-off\n.*\ntrack: light\n$/);
  assert.match(scene({ issue: { body: ISSUE }, reviews: [] }).status().output, /^phase: review\n.*\ntrack: light\n$/);
  assert.doesNotMatch(scene({ pull: { state: 'MERGED' } }).status().output, /track/);
});

test('status reads the latest sign-off at the head: reject, insufficient, accept, or none (#11)', () => {
  const pass = (head: string) => qaReport('pass', head);
  const cases: [string, (head: string) => object[], string, RegExp][] = [
    ['no sign-off', (head) => [pass(head)], 'sign-off', /no sign-off does/],
    ['a reject at the head', (head) => [pass(head), signoff('reject', head)], 'remediation', /sign-off is a reject at \w{40}/],
    ['an insufficient at the head', (head) => [pass(head), signoff('insufficient', head)], 'sign-off', /insufficient: supply what it asks for/],
    ['an accept at the head', (head) => [pass(head), signoff('accept', head)], 'merge', /sign-off is an accept at \w{40}/],
    ['an accept at an older commit', (head) => [pass(head), signoff('accept', OLD)], 'sign-off', /no sign-off does/],
    ['an accept, then a reject', (head) => [pass(head), signoff('accept', head), signoff('reject', head)], 'remediation', /reject/],
    ['a reject, then an accept', (head) => [pass(head), signoff('reject', head), signoff('accept', head)], 'merge', /accept/],
    ['an accept from another account', (head) => [pass(head), { ...signoff('accept', head), viewerDidAuthor: false }], 'sign-off', /no sign-off does/],
  ];
  for (const [name, comments, phase, why] of cases) {
    const result = scene({ comments }).status();
    assert.equal(result.code, 0, result.output);
    assert.equal(result.phase, phase, name);
    assert.match(result.why, why, name);
  }
});

test('status needs --pr, and exits 1 with GitHub\'s message when it cannot read the pull request (#11)', () => {
  const { vsdlc, ghReplies, status, ghCalls } = scene();
  assert.equal(vsdlc('status').code, 2);
  assert.equal(vsdlc('status', '--pr', 'x').code, 2);
  assert.equal(ghCalls().length, 0);

  ghReplies({ 'pr view': { fail: 'HTTP 404: Not Found' } });
  const missing = status();
  assert.equal(missing.code, 1);
  assert.match(missing.output, /HTTP 404/);
  assert.doesNotMatch(missing.output, /phase:/);
});

test('status only reads: every call it makes to GitHub is a query (#11)', () => {
  const { status, ghCalls } = scene({ comments: (head) => [qaReport('pass', head)] });
  assert.equal(status().code, 0);
  for (const { args, input } of ghCalls()) {
    assert.ok(['pr', 'issue', 'api'].includes(args[0] ?? ''), args.join(' '));
    assert.ok(!args.includes('POST') && !args.includes('--method') && !args.join(' ').includes('mutation'), args.join(' '));
    assert.equal(input, '');
  }
});

test('status says stop, with the reason, instead of merge when the accepted pull request has a failing or running check or a conflict (#23 AC2)', () => {
  const accepted = (pull: object) => scene({ pull, comments: (head) => [qaReport('pass', head), signoff('accept', head)] }).status();
  const merge = accepted({});
  assert.equal(merge.phase, 'merge');
  const cases: [pull: object, reason: RegExp][] = [
    [{ statusCheckRollup: [{ conclusion: 'FAILURE' }] }, /a check has not passed/],
    [{ statusCheckRollup: [{ conclusion: 'SUCCESS' }, { conclusion: '', status: 'IN_PROGRESS' }] }, /checks are still running; every check must have passed first, so run this again when they finish/],
    [{ statusCheckRollup: [{ state: 'PENDING' }] }, /checks are still running/],
    [{ mergeable: 'CONFLICTING' }, /GitHub reports it as CONFLICTING/],
    [{ statusCheckRollup: [] }, /there must be at least one/],
  ];
  for (const [pull, reason] of cases) {
    const result = accepted(pull);
    assert.equal(result.phase, 'stop', JSON.stringify(pull));
    assert.match(result.why, /^the latest sign-off is an accept at \w{40}, but /);
    assert.match(result.why, reason);
  }
});

test('status does not stop for a blocked-only QA report once the pull request closes no single issue (#23 AC3)', () => {
  const blocked = (head: string) => [blockedQa(head)];
  assert.equal(scene({ comments: blocked }).status().phase, 'stop');
  for (const closingIssuesReferences of [[{ number: 3 }, { number: 4 }], []]) {
    const result = scene({ pull: { closingIssuesReferences }, comments: blocked }).status();
    assert.equal(result.phase, 'sign-off', result.output);
  }
});
