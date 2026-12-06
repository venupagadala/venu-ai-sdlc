import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { git, workingRepo } from './testing.js';

const BRIEF = `## Flow
1. The user opens the form and types a name.

## States
Empty, saving, saved and failed.

## Wording
Button: "Save". Error: "Could not save. Try again."

## Accessibility
Tab order follows the page; the error is announced.
`;
const AREAS = ['layout', 'consistency', 'states', 'responsive', 'accessibility', 'wording'];
const look = (area: string, result = 'ok') => ({ area, result, notes: `opened ${area} at 375px and 1280px; nothing wrong` });
const REPORT = { summary: 'Opened every screen.', looked: 'http://localhost:3000 at 375px and 1280px, commit under test', areas: AREAS.map((area) => look(area)) };
const finding = (area: string, severity: string) => ({ area, severity, seen: `the ${area} is wrong`, where: 'form, error state, 375px' });

/** A working repository with issue 5 open and pull request 7 open at its head; `pull` and `issue` override what GitHub reports. */
function uxRepo(autonomy: string, pull: object = {}, issue: object = {}) {
  const base = workingRepo(autonomy);
  const head = git(base.repo, 'rev-parse', 'HEAD');
  base.ghReplies({
    'pr view': { state: 'OPEN', headRefOid: head, closingIssuesReferences: [], ...pull },
    'issue view': { state: 'OPEN', ...issue },
    'issues/7/comments': { html_url: 'https://example.test/comment/7' },
    'issues/5/comments': { html_url: 'https://example.test/comment/5' },
  });
  const file = join(base.tools, 'ux.txt');
  const write = (content: unknown) => writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  const brief = (text: string, ...extra: string[]) => {
    write(text);
    return base.vsdlc('ux', '--issue', '5', '--brief', file, ...extra);
  };
  const review = (report: unknown, ...extra: string[]) => {
    write(report);
    return base.vsdlc('ux', '--pr', '7', '--report', file, ...extra);
  };
  const notNeeded = (reason: string, ...extra: string[]) => base.vsdlc('ux', '--issue', '5', '--not-needed', reason, ...extra);
  const posts = () => base.ghCalls().filter(({ args }) => args.includes('POST'));
  const lastBody = (): string => JSON.parse(posts().at(-1)?.input ?? '{}').body;
  return { ...base, head, brief, notNeeded, review, posts, lastBody };
}

test('ux --brief refuses a brief with a missing or empty section or a template comment, naming each (#17 AC1)', () => {
  const { brief, posts } = uxRepo('L1');
  const refused = brief('## Flow\n\n## States\nx\n## Wording\n<!-- the words -->\n', '--execute');
  assert.equal(refused.code, 1);
  for (const problem of [/brief still has template comments/, /"## Flow" is empty/, /brief is missing "## Accessibility"/]) assert.match(refused.output, problem);
  for (const heading of ['Flow', 'States', 'Wording', 'Accessibility']) {
    const without = brief(BRIEF.replace(`## ${heading}`, `## Other ${heading}`), '--execute');
    assert.equal(without.code, 1, heading);
    assert.match(without.output, new RegExp(`brief is missing "## ${heading}"`));
  }
  assert.deepEqual(posts(), []);
});

test('ux is a usage error unless given exactly one complete mode (#17 AC1)', () => {
  const { vsdlc, tools, ghCalls } = uxRepo('L1');
  const file = join(tools, 'f.md');
  writeFileSync(file, BRIEF);
  for (const args of [[], ['--issue', '5'], ['--brief', file], ['--pr', '7'], ['--report', file], ['--issue', '5', '--brief', file, '--pr', '7', '--report', file], ['--issue', '5', '--report', file], ['--issue', 'x', '--brief', file], ['--issue', '5', '--brief', '/nonexistent.md']]) {
    assert.equal(vsdlc('ux', ...args).code, 2, args.join(' '));
  }
  assert.deepEqual(ghCalls(), []);
});

test('ux --brief is a dry run by default and refuses to execute at L0 (#17 AC1)', () => {
  const { brief, posts } = uxRepo('L0');
  const dryRun = brief(BRIEF);
  assert.equal(dryRun.code, 0, dryRun.output);
  assert.match(dryRun.output, /dry run/);
  const refused = brief(BRIEF, '--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /autonomy is L0/);
  assert.deepEqual(posts(), []);
});

test('ux --brief --execute at L1 posts one comment on the issue that opens with the UX brief line (#17 AC1)', () => {
  const { brief, posts, lastBody } = uxRepo('L1');
  const result = brief(BRIEF, '--execute');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /https:\/\/example\.test\/comment\/5/);
  assert.equal(posts().length, 1);
  assert.ok(posts()[0]?.args.some((arg) => arg.endsWith('issues/5/comments')));
  assert.equal(lastBody(), `**UX brief**\n\n${BRIEF.trim()}`);
});

test('ux --brief refuses an issue that is closed or missing (#17 AC1)', () => {
  const closed = uxRepo('L1', {}, { state: 'CLOSED' });
  const result = closed.brief(BRIEF, '--execute');
  assert.equal(result.code, 1);
  assert.match(result.output, /issue 5 is not open/);
  assert.deepEqual(closed.posts(), []);

  const missing = uxRepo('L1', {}, { fail: 'Could not resolve to an issue' });
  assert.match(missing.brief(BRIEF, '--execute').output, /Could not resolve to an issue/);
  assert.deepEqual(missing.posts(), []);
});

test('ux --report refuses a report without a summary, looked, or a complete area, naming each problem (#17 AC2)', () => {
  const { review, posts } = uxRepo('L1');
  const refused = review({ summary: ' ', looked: '', areas: [{ area: 'colour', result: 'maybe', notes: '' }, 'layout', look('states'), look('states')] }, '--execute');
  assert.equal(refused.code, 1);
  for (const problem of [/summary must say/, /looked must say/, /areas 1: area must be one of layout/, /areas 1: result must be one of ok, issue, not-applicable/, /areas 1: notes must say/, /areas 2: must be an object/, /areas: layout is missing/, /areas: states is given more than once/, /areas: wording is missing/]) {
    assert.match(refused.output, problem);
  }
  assert.match(review({ summary: 'x' }).output, /areas must be a list with one entry for each of layout, consistency/);
  assert.match(review([]).output, /report file must be/);
  assert.match(review('{ not json').output, /not valid JSON/);
  assert.deepEqual(posts(), []);
});

test('ux --report refuses a finding without a known area and severity, what was seen and where (#17 AC3)', () => {
  const { review, posts } = uxRepo('L1');
  const refused = review({ ...REPORT, findings: [{ area: 'colour', severity: 'Severe', seen: ' ', where: '' }, 'x'] }, '--execute');
  assert.equal(refused.code, 1);
  for (const problem of [/finding 1: area must be one of/, /finding 1: severity must be one of High, Medium, Low/, /finding 1: seen must say/, /finding 1: where must say/, /finding 2: must be an object/]) {
    assert.match(refused.output, problem);
  }
  assert.match(review({ ...REPORT, findings: 'none' }).output, /findings must be a list when present/);
  assert.deepEqual(posts(), []);
});

test('ux --report is a fail for a High finding or an unexplained issue, and a pass otherwise (#17 AC3)', () => {
  const { review, head } = uxRepo('L1');
  const withIssue = (area: string) => REPORT.areas.map((entry) => (entry.area === area ? look(area, 'issue') : entry));
  const cases: [report: object, verdict: string][] = [
    [REPORT, 'pass'],
    [{ ...REPORT, areas: REPORT.areas.map((entry) => look(entry.area, 'not-applicable')) }, 'pass'],
    [{ ...REPORT, findings: [] }, 'pass'],
    [{ ...REPORT, findings: [finding('layout', 'Low'), finding('wording', 'Medium')] }, 'pass'],
    [{ ...REPORT, findings: [finding('layout', 'High')] }, 'fail'],
    [{ ...REPORT, areas: withIssue('states') }, 'fail'],
    [{ ...REPORT, areas: withIssue('states'), findings: [finding('layout', 'Low')] }, 'fail'],
    [{ ...REPORT, areas: withIssue('states'), findings: [finding('states', 'Medium')] }, 'pass'],
    [{ ...REPORT, areas: withIssue('states'), findings: [finding('states', 'High')] }, 'fail'],
  ];
  for (const [report, verdict] of cases) {
    const result = review(report);
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, new RegExp(`UX: ${verdict} at ${head}`), JSON.stringify(report));
  }
});

test('ux --report refuses a pull request that is closed, has another head, or has uncommitted changes (#17 AC4)', () => {
  assert.match(uxRepo('L1', { state: 'MERGED' }).review(REPORT).output, /must be open with its head/);
  const moved = uxRepo('L1', { headRefOid: 'b'.repeat(40) });
  const result = moved.review(REPORT, '--execute');
  assert.equal(result.code, 1);
  assert.match(result.output, /must be open with its head \(bbbbbbb\) checked out/);
  assert.deepEqual(moved.posts(), []);

  const dirty = uxRepo('L1');
  writeFileSync(join(dirty.repo, 'greeting.txt'), 'changed\n');
  assert.match(dirty.review(REPORT, '--execute').output, /no uncommitted changes/);
  assert.deepEqual(dirty.posts(), []);
});

test('ux --report is a dry run by default and refuses to execute at L0 (#17 AC4)', () => {
  const { review, posts } = uxRepo('L0');
  assert.match(review(REPORT).output, /dry run/);
  const refused = review(REPORT, '--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /autonomy is L0/);
  assert.deepEqual(posts(), []);
});

test('ux --report --execute at L1 posts one comment that opens with the verdict and the full head commit (#17 AC4)', () => {
  const { review, posts, lastBody, head } = uxRepo('L1');
  const result = review({ ...REPORT, findings: [{ area: 'wording', severity: 'High', seen: 'the button says <none> | oops', where: 'form, 375px' }] }, '--execute');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /https:\/\/example\.test\/comment\/7/);
  assert.equal(posts().length, 1);
  assert.ok(posts()[0]?.args.some((arg) => arg.endsWith('issues/7/comments')));
  const body = lastBody();
  assert.equal(body.split('\n')[0], `**UX: fail** at ${head}`);
  assert.match(body, /Opened every screen\./);
  assert.match(body, /\*\*Looked at:\*\* http:\/\/localhost:3000 at 375px and 1280px/);
  assert.match(body, /\| Area \| Result \| Notes \|\n\| --- \| --- \| --- \|\n\| layout \| ok \| opened layout/);
  assert.match(body, /\| Area \| Severity \| Seen \| Where \|\n\| --- \| --- \| --- \| --- \|\n\| wording \| High \| the button says &lt;none&gt; \\\| oops \| form, 375px \|/);

  const passing = uxRepo('L1');
  assert.equal(passing.review(REPORT, '--execute').code, 0);
  assert.equal(passing.lastBody().split('\n')[0], `**UX: pass** at ${passing.head}`);
  assert.doesNotMatch(passing.lastBody(), /Severity/);
});

test('ux --report needs no closing issue, and reports a failure from GitHub (#17 AC4)', () => {
  const none = uxRepo('L1', { closingIssuesReferences: [] });
  assert.equal(none.review(REPORT, '--execute').code, 0);

  const { review, ghReplies, head } = uxRepo('L1');
  ghReplies({ 'pr view': { state: 'OPEN', headRefOid: head, closingIssuesReferences: [] }, 'issues/7/comments': { fail: 'HTTP 403' } });
  const result = review(REPORT, '--execute');
  assert.equal(result.code, 1);
  assert.match(result.output, /HTTP 403/);
});

test('ux --not-needed posts the note that no brief is needed on the issue, a dry run by default and refused at L0 (#20 AC4)', () => {
  const l0 = uxRepo('L0');
  const dryRun = l0.notNeeded('The change shows no text or screen.');
  assert.equal(dryRun.code, 0, dryRun.output);
  assert.match(dryRun.output, /\*\*UX brief: not needed\*\* The change shows no text or screen\.\n.*dry run/s);
  const refused = l0.notNeeded('The change shows no text or screen.', '--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /autonomy is L0/);
  assert.deepEqual(l0.posts(), []);

  const { notNeeded, posts, lastBody } = uxRepo('L1');
  const result = notNeeded('  The change shows no text or screen.  ', '--execute');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /https:\/\/example\.test\/comment\/5/);
  assert.equal(posts().length, 1);
  assert.ok(posts()[0]?.args.some((arg) => arg.endsWith('issues/5/comments')));
  assert.equal(lastBody(), '**UX brief: not needed** The change shows no text or screen.');
});

test('ux --not-needed refuses a closed issue, and is a usage error without a reason or beside --brief or --pr (#20 AC4)', () => {
  const closed = uxRepo('L1', {}, { state: 'CLOSED' });
  const refused = closed.notNeeded('No screen.', '--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /issue 5 is not open/);
  assert.deepEqual(closed.posts(), []);

  const { vsdlc, tools, ghCalls } = uxRepo('L1');
  const file = join(tools, 'f.md');
  writeFileSync(file, BRIEF);
  for (const args of [['--issue', '5', '--not-needed', ' '], ['--not-needed', 'No screen.'], ['--issue', '5', '--brief', file, '--not-needed', 'No screen.'], ['--issue', 'x', '--not-needed', 'No screen.'], ['--pr', '7', '--not-needed', 'No screen.'], ['--pr', '7', '--report', file, '--not-needed', 'No screen.'], ['--pr', '7', '--issue', '5', '--not-needed', 'No screen.']]) {
    assert.equal(vsdlc('ux', ...args).code, 2, args.join(' '));
  }
  assert.deepEqual(ghCalls().filter(({ args }) => args.includes('POST')), []);
});

test('ux shows a summary and looked-at line literally, and keeps the text of code spans in notes (#18 AC2)', () => {
  const { review, lastBody } = uxRepo('L1');
  const areas = REPORT.areas.map((entry) => (entry.area === 'wording' ? { ...entry, notes: 'it says ``a <b>`` and a ` stray\nthen `c <d>`' } : entry));
  const result = review({ ...REPORT, areas, summary: 'Saw <none> and <!-- hidden.', looked: 'http://localhost:3000 <script> with a ` stray' }, '--execute');
  assert.equal(result.code, 0, result.output);
  const body = lastBody();
  assert.ok(body.includes('Saw &lt;none&gt; and &lt;!-- hidden.'), body);
  assert.ok(body.includes('**Looked at:** http://localhost:3000 &lt;script&gt; with a &#96; stray'), body);
  assert.ok(body.includes('| wording | ok | it says ``a <b>`` and a &#96; stray<br>then `c <d>` |'), body);
  assert.doesNotMatch(body, /<!--|<script>|<none>/);
});

test('ux prints the whole body on the dry run, and only "UX brief" or the verdict and the comment URL with --execute (T3)', () => {
  const { brief, review } = uxRepo('L1');
  assert.match(brief(BRIEF).output, /\*\*UX brief\*\*\n\n## Flow/);
  const posted = brief(BRIEF, '--execute');
  assert.equal(posted.output, 'UX brief\nhttps://example.test/comment/5\n');
  assert.match(review(REPORT).output, /layout +ok\n/);
  const executed = review(REPORT, '--execute');
  assert.doesNotMatch(executed.output, /layout +ok/);
  assert.match(executed.output, /^UX: pass at [0-9a-f]{40}\nhttps:\/\/example\.test\/comment\/7\n$/);
});

test('ux --brief accepts an optional "## Open questions" section after the four, and refuses it when empty (T10)', () => {
  const { brief, lastBody, posts } = uxRepo('L1');
  assert.equal(brief(`${BRIEF}\n## Open questions\n- Should the error stay after a retry? (beyond the criteria)\n`, '--execute').code, 0);
  assert.match(lastBody(), /## Open questions\n- Should the error stay/);
  const empty = brief(`${BRIEF}\n## Open questions\n\n`, '--execute');
  assert.equal(empty.code, 1);
  assert.match(empty.output, /"## Open questions" is empty/);
  assert.equal(posts().length, 1);
});

test('ux --brief refuses "## Open questions" placed before the four required sections', () => {
  const { brief, posts } = uxRepo('L1');
  const result = brief(`## Open questions\n- Should the error stay after a retry?\n\n${BRIEF}`, '--execute');
  assert.equal(result.code, 1);
  assert.match(result.output, /must come after the four required sections/);
  assert.equal(posts().length, 0);
});

test('ux --brief refuses a second "## Open questions" section (#29 AC3)', () => {
  const { brief, posts } = uxRepo('L1');
  const result = brief(`${BRIEF}\n## Open questions\n- First?\n\n## Open questions\n- Second?\n`, '--execute');
  assert.equal(result.code, 1);
  assert.match(result.output, /"## Open questions" appears more than once/);
  assert.equal(posts().length, 0);
});

test('ux --brief refuses a section other than the four required ones and "Open questions" (#29 AC4)', () => {
  const { brief, posts } = uxRepo('L1');
  const result = brief(`${BRIEF}\n## Notes\n- Something extra\n`, '--execute');
  assert.equal(result.code, 1);
  assert.match(result.output, /"## Notes" is not a section of a brief/);
  assert.equal(posts().length, 0);
});

test('ux --pr prints a refusal, not a crash, when gh answers with an empty object (#29)', () => {
  const { review, ghReplies } = uxRepo('L1');
  ghReplies({ 'pr view': {} });
  const result = review(REPORT);
  assert.equal(result.code, 1);
  assert.match(result.output, /gh answered with an empty or malformed pull request for \d+/);
  assert.doesNotMatch(result.output, /Cannot read properties/);
});
