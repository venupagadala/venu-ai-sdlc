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
const AREAS = ['input', 'navigation', 'access', 'failure', 'layout', 'regression'];
const explore = (area: string, result = 'ok') => ({ area, result, notes: `tried ${area}; saw nothing wrong` });
const EXPLORED = AREAS.map((area) => explore(area));
const REPORT = { summary: 'Ran the CLI.', tested: 'node dist/cli.js at the head commit', results: [pass('AC1'), pass('AC2')], explored: EXPLORED };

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

test('qa refuses explored areas that are left out, repeated, unknown or incomplete, naming each (#17 AC5)', () => {
  const { qa, posts } = qaRepo('L1');
  const cases: [explored: unknown, problem: RegExp][] = [
    [undefined, /explored must be a list with one entry for each of input, navigation/],
    [EXPLORED.filter((entry) => entry.area !== 'access'), /explored: access is missing/],
    [[...EXPLORED, explore('layout')], /explored: layout is given more than once/],
    [[...EXPLORED, explore('colour')], /explored 7: area must be one of input/],
    [[...EXPLORED.slice(1), { area: 'input', result: 'fine', notes: ' ' }], /explored 6: result must be one of ok, issue, not-applicable/],
    [[...EXPLORED.slice(1), { area: 'input', result: 'ok', notes: ' ' }], /explored 6: notes must say/],
    [[...EXPLORED.slice(1), 'input'], /explored 6: must be an object/],
  ];
  for (const [explored, problem] of cases) {
    const result = qa({ ...REPORT, explored }, '--execute');
    assert.equal(result.code, 1, String(problem));
    assert.match(result.output, problem);
  }
  assert.deepEqual(posts(), []);
});

test('qa gives a fail verdict for an explored area with an issue, and says so in the comment (#17 AC5)', () => {
  const { qa, posts, head } = qaRepo('L1');
  const explored = EXPLORED.map((entry) => (entry.area === 'failure' ? explore('failure', 'issue') : entry));
  const dryRun = qa({ ...REPORT, explored });
  assert.match(dryRun.output, new RegExp(`failure\\s+issue\\n.*QA: fail at ${head}`, 's'));
  assert.equal(qa({ ...REPORT, explored: EXPLORED.map((entry) => explore(entry.area, 'not-applicable')) }).output.includes('QA: pass'), true);

  assert.equal(qa({ ...REPORT, explored }, '--execute').code, 0);
  const body: string = JSON.parse(posts()[0]?.input ?? '{}').body;
  assert.equal(body.split('\n')[0], `**QA: fail** at ${head}`);
  assert.match(body, /\*\*Explored\*\*\n\n\| Area \| Result \| Notes \|\n\| --- \| --- \| --- \|\n\| input \| ok \|/);
  assert.match(body, /\| failure \| issue \| tried failure; saw nothing wrong \|/);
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
  assert.match(passed.output, /AC1\s+pass\nAC2\s+pass\ninput\s+ok\n(.*\n)*QA: pass at /);
  for (const result of ['fail', 'blocked']) {
    const mixed = qa({ ...REPORT, results: [pass('AC1'), { ...pass('AC2'), result }] });
    assert.equal(mixed.code, 0, mixed.output);
    assert.match(mixed.output, new RegExp(`AC2\\s+${result}\\n(.*\\n)*QA: fail at ${head}`));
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

const EVIDENCE: [written: string, posted: string][] = [
  ['ran ``echo `x` <y>`` and saw it', 'ran ``echo `x` <y>`` and saw it'],
  ['a stray ` tick\nthen ran `cmd <arg> | tee` and saw <none>', 'a stray &#96; tick<br>then ran `cmd <arg> \\| tee` and saw &lt;none&gt;'],
  ['ran `a` then ``b <c>`` then ```d <e>```', 'ran `a` then ``b <c>`` then ```d <e>```'],
  ['`` x ` and <y>', '&#96;&#96; x &#96; and &lt;y&gt;'],
  ['a code span `c\nd` over two lines <e>', 'a code span &#96;c<br>d&#96; over two lines &lt;e&gt;'],
  ['an escaped \\`<none>` tick', 'an escaped &#92;&#96;&lt;none&gt;&#96; tick'],
  ['a path C:\\dir\\\nthen <more>', 'a path C:&#92;dir&#92;<br>then &lt;more&gt;'],
  ['ran ``echo "now: \\`date\\` <x>"`` fine', 'ran ``echo "now: \\`date\\` <x>"`` fine'],
  ['in `C:\\temp\\` then `type <f>` & <g>', 'in `C:\\temp\\` then `type <f>` &amp; &lt;g&gt;'],
  ['x ` y `` z <w>', 'x &#96; y &#96;&#96; z &lt;w&gt;'],
  ['src/**/*.ts, __init__.py, *args*, ~old~ and `a*b_c~`', 'src/&#42;&#42;/&#42;.ts, &#95;&#95;init&#95;&#95;.py, &#42;args&#42;, &#126;old&#126; and `a*b_c~`'],
];

test('qa leaves every character visible in evidence: code spans keep their text, an unmatched backtick is escaped (#18 AC1)', () => {
  const criteria = EVIDENCE.map((_, index) => `- **AC${index + 1}** Criterion ${index + 1}.`).join('\n');
  const { qa, posts } = qaRepo('L1', {}, `## Problem\nx\n\n## Acceptance criteria\n${criteria}\n\n## Out of scope\ny\n`);
  const results = EVIDENCE.map(([written], index) => ({ criterion: `AC${index + 1}`, result: 'pass', evidence: written }));
  assert.equal(qa({ ...REPORT, results }, '--execute').code, 0);
  const body: string = JSON.parse(posts()[0]?.input ?? '{}').body;
  EVIDENCE.forEach(([, posted], index) => assert.ok(body.includes(`| AC${index + 1} | pass | ${posted} |`), `${posted}\n${body}`));
});

test('qa shows a summary and tested line literally: <none>, <b> and a comment opener do not change the comment (#18 AC2)', () => {
  const { qa, posts } = qaRepo('L1');
  const report = { ...REPORT, summary: 'Saw <none>, then <b>bold and a <!-- opener.\n\nA stray ` here.\n\nAnd `<kept>` there & more.', tested: 'ran `cmd <x>` and <i>, with a ` stray' };
  assert.equal(qa(report, '--execute').code, 0);
  const body: string = JSON.parse(posts()[0]?.input ?? '{}').body;
  assert.ok(body.includes('Saw &lt;none&gt;, then &lt;b&gt;bold and a &lt;!-- opener.\n\nA stray &#96; here.\n\nAnd `<kept>` there &amp; more.'), body);
  assert.ok(body.includes('**Tested:** ran `cmd <x>` and &lt;i&gt;, with a &#96; stray'), body);
  assert.doesNotMatch(body, /<!--|<b>|<none>/);

  const escaped = qaRepo('L1');
  assert.equal(escaped.qa({ ...REPORT, summary: 'Ran \\`<b>` then more' }, '--execute').code, 0);
  assert.ok(JSON.parse(escaped.posts()[0]?.input ?? '{}').body.includes('Ran &#92;&#96;&lt;b&gt;&#96; then more'));
});

test('qa shows a line that starts like a list, heading, quote, rule or code block as written, and notifies nobody (#23 AC4)', () => {
  const { qa, posts } = qaRepo('L1');
  const lines = ['- not a bullet', '+ nor this', '* nor this', '1. one', '2) two', '# not a heading', '> not a quote', '---', '***', '___', '===', '    four spaces', '\ttab'];
  const summary = `${lines.join('\n')}\n\nThanks @octocat and @github/docs, see :smile: and :white_check_mark: at 12:30 in C:\\dir.\n\n- also a bullet`;
  assert.equal(qa({ ...REPORT, summary, tested: '- a list\n@octocat :+1:' }, '--execute').code, 0);
  const body: string = JSON.parse(posts()[0]?.input ?? '{}').body;
  for (const text of [
    '&#45; not a bullet\n&#43; nor this\n&#42; nor this\n1&#46; one\n2&#41; two\n&#35; not a heading\n&gt; not a quote\n&#45;--\n&#42;&#42;&#42;\n&#95;&#95;&#95;\n&#61;==\n&#32;   four spaces\n&#9;tab',
    'Thanks <span>@</span>octocat and <span>@</span>github/docs, see <span>:</span>smile: and <span>:</span>white&#95;check&#95;mark: at 12:30 in C:&#92;dir.\n\n&#45; also a bullet',
    '**Tested:** &#45; a list\n<span>@</span>octocat <span>:</span>+1:',
  ]) assert.ok(body.includes(text), `${text}\n${body}`);

  const kept = qaRepo('L1');
  assert.equal(kept.qa({ ...REPORT, summary: 'Ran `- x` and `@octocat :smile:`, then:\n`- y`' }, '--execute').code, 0);
  const sent: string = JSON.parse(kept.posts()[0]?.input ?? '{}').body;
  assert.ok(sent.includes('Ran `- x` and `@octocat :smile:`, then:\n`- y`'), sent);
});

test('qa prints every result on the dry run, and only the verdict line and the comment URL with --execute (T3)', () => {
  const { qa } = qaRepo('L1');
  const dry = qa(REPORT);
  assert.match(dry.output, /AC1 +pass\nAC2 +pass\n/);
  const executed = qa(REPORT, '--execute');
  assert.equal(executed.code, 0, executed.output);
  assert.doesNotMatch(executed.output, /AC1 +pass|regression +ok/);
  assert.match(executed.output, /^QA: pass at [0-9a-f]{40}\nhttps:\/\/example\.test\/comment\/1\n$/);
});
