import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { git, workingRepo } from './testing.js';

const ISSUE = `## Problem
Nobody tests it.

## Acceptance criteria
- **AC1** The page greets the user.
- **AC2** A guest sees "Hello, guest".

## Out of scope
Sign-in.
`;
const pass = (criterion: string) => ({ criterion, result: 'pass', evidence: `ran the command for ${criterion}; saw the greeting` });
const REPORT = { summary: 'Ran the CLI.', tested: 'node dist/cli.js at the head commit', results: [pass('AC1'), pass('AC2')] };

/** A working repository with pull request 7 open at its head, closing issue 3; `pull` and `issueBody` override what GitHub reports. */
function qaRepo(autonomy: string, pull: object = {}, issueBody = ISSUE) {
  const base = workingRepo(autonomy);
  const head = git(base.repo, 'rev-parse', 'HEAD');
  base.ghReplies({
    'pr view': { state: 'OPEN', headRefOid: head, closingIssuesReferences: [{ number: 3 }], ...pull },
    'issue view': { body: issueBody },
    'issues/7/comments': { html_url: 'https://example.test/comment/1' },
  });
  const file = join(base.tools, 'report.json');
  const qa = (report: unknown, ...extra: string[]) => {
    writeFileSync(file, typeof report === 'string' ? report : JSON.stringify(report));
    return base.vsdlc('qa', '--pr', '7', '--report', file, ...extra);
  };
  const posts = () => base.ghCalls().filter(({ args }) => args.includes('POST'));
  return { ...base, head, qa, posts };
}

test('qa refuses a report without a summary, a tested line, or a complete result, naming each problem (AC1)', () => {
  const { qa, posts } = qaRepo('L1');
  const refused = qa({ summary: ' ', tested: '', results: [{ criterion: '', result: 'maybe', evidence: '' }, 'AC2'] });
  assert.equal(refused.code, 1);
  for (const problem of [/summary must say/, /tested must say/, /result 1: criterion must name/, /result 1: result must be one of pass, fail, blocked/, /result 1: evidence must say/, /result 2: must be an object/]) {
    assert.match(refused.output, problem);
  }
  assert.match(qa({ summary: 'x' }).output, /report file must be \{ summary, tested, results/);
  assert.match(qa('{ not json').output, /not valid JSON/);
  assert.equal(qa('{ not json').code, 1);
  assert.deepEqual(posts(), []);
});

test('qa exits 2 when --pr or a readable --report is missing (AC1)', () => {
  const { vsdlc } = qaRepo('L1');
  assert.equal(vsdlc('qa', '--report', '/nonexistent.json').code, 2);
  assert.equal(vsdlc('qa', '--pr', '7', '--report', '/nonexistent.json').code, 2);
});

test('qa refuses a pull request that is closed, or whose head is not checked out (AC2)', () => {
  assert.match(qaRepo('L1', { state: 'MERGED' }).qa(REPORT).output, /must be open with its head/);
  const moved = qaRepo('L1', { headRefOid: 'b'.repeat(40) });
  const result = moved.qa(REPORT, '--execute');
  assert.equal(result.code, 1);
  assert.match(result.output, /must be open with its head \(bbbbbbb\) checked out/);
  assert.deepEqual(moved.posts(), []);
});

test('qa refuses a pull request that closes no issue or more than one (AC2)', () => {
  for (const closingIssuesReferences of [[], [{ number: 3 }, { number: 4 }]]) {
    const { qa, posts } = qaRepo('L1', { closingIssuesReferences });
    const result = qa(REPORT, '--execute');
    assert.equal(result.code, 1);
    assert.match(result.output, new RegExp(`must close exactly one issue, and it closes ${closingIssuesReferences.length}`));
    assert.deepEqual(posts(), []);
  }
});

test('qa refuses a report that leaves out, invents or repeats a criterion (AC3)', () => {
  const { qa, posts } = qaRepo('L1');
  const cases: [results: object[], problem: RegExp][] = [
    [[pass('AC1')], /AC2 is in the issue but not in the report/],
    [[pass('AC1'), pass('AC2'), pass('AC3')], /AC3 is in the report but not in the issue/],
    [[pass('AC1'), pass('AC2'), pass('AC2')], /AC2 is covered more than once/],
  ];
  for (const [results, problem] of cases) {
    const result = qa({ ...REPORT, results }, '--execute');
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, problem);
  }
  assert.deepEqual(posts(), []);
});

test('qa refuses when the issue has no criteria, or one that is unnumbered or repeated (AC3)', () => {
  const none = qaRepo('L1', {}, '## Problem\nx\n').qa(REPORT);
  assert.equal(none.code, 1);
  assert.match(none.output, /issue #3: no acceptance criteria/);

  const unnumbered = qaRepo('L1', {}, ISSUE.replace('- **AC2** ', '- ')).qa({ ...REPORT, results: [pass('AC1')] }, '--execute');
  assert.equal(unnumbered.code, 1);
  assert.match(unnumbered.output, /issue #3: acceptance criteria item 2 must open with "AC2"/);

  const repeated = qaRepo('L1', {}, ISSUE.replace('AC2', 'AC1'));
  assert.match(repeated.qa({ ...REPORT, results: [pass('AC1')] }, '--execute').output, /issue #3: .*item 2 is AC1, not AC2/);
  assert.deepEqual(repeated.posts(), []);
});

test('qa refuses a checkout with uncommitted changes (AC2)', () => {
  const { qa, repo, posts } = qaRepo('L1');
  writeFileSync(join(repo, 'greeting.txt'), 'changed\n');
  const result = qa(REPORT, '--execute');
  assert.equal(result.code, 1);
  assert.match(result.output, /no uncommitted changes/);
  assert.deepEqual(posts(), []);
});

test('qa prints each criterion with its result and a verdict that is pass only when all pass (AC4)', () => {
  const { qa, head } = qaRepo('L1');
  const passed = qa(REPORT);
  assert.equal(passed.code, 0, passed.output);
  assert.match(passed.output, /AC1\s+pass\nAC2\s+pass\nQA: pass at /);
  for (const result of ['fail', 'blocked']) {
    const mixed = qa({ ...REPORT, results: [pass('AC1'), { ...pass('AC2'), result }] });
    assert.equal(mixed.code, 0, mixed.output);
    assert.match(mixed.output, new RegExp(`AC2\\s+${result}\\nQA: fail at ${head}`));
  }
});

test('qa is a dry run by default, and at L0 refuses to execute (AC5)', () => {
  const { qa, ghCalls } = qaRepo('L0');
  const dryRun = qa(REPORT);
  assert.equal(dryRun.code, 0, dryRun.output);
  assert.match(dryRun.output, /dry run/);
  const refused = qa(REPORT, '--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /autonomy is L0/);
  assert.deepEqual(ghCalls().filter(({ args }) => args.includes('POST')), []);
});

test('qa --execute at L1 posts one comment on the pull request that opens with the verdict and the full head commit (AC5)', () => {
  const { qa, posts, head } = qaRepo('L1');
  const result = qa({ ...REPORT, results: [pass('AC1'), { criterion: 'AC2', result: 'fail', evidence: 'ran `a && b <x>`; saw a | pipe & <none>\nand a second line' }] }, '--execute');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /https:\/\/example\.test\/comment\/1/);
  const [call, ...rest] = posts();
  assert.equal(rest.length, 0);
  assert.ok(call?.args.some((arg) => arg.endsWith('issues/7/comments')));
  const body: string = JSON.parse(call?.input ?? '{}').body;
  assert.equal(body.split('\n')[0], `**QA: fail** at ${head}`);
  assert.match(body, /Ran the CLI\./);
  assert.match(body, /\*\*Tested:\*\* node dist\/cli\.js at the head commit/);
  assert.match(body, /\| AC2 \| fail \| ran `a && b <x>`; saw a \\\| pipe &amp; &lt;none&gt;<br>and a second line \|/);
});

test('qa --execute reports a failure from GitHub and exits 1 (AC5)', () => {
  const { qa, ghReplies, head } = qaRepo('L1');
  ghReplies({
    'pr view': { state: 'OPEN', headRefOid: head, closingIssuesReferences: [{ number: 3 }] },
    'issue view': { body: ISSUE },
    'issues/7/comments': { fail: 'HTTP 403' },
  });
  const result = qa(REPORT, '--execute');
  assert.equal(result.code, 1);
  assert.match(result.output, /HTTP 403/);
});
