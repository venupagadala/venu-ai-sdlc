import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { git, workingRepo } from './testing.js';

const FINDINGS = {
  summary: 'Read the issue, the whole diff and the tests.',
  findings: [
    { path: 'greeting.txt', line: 1, severity: 'High', kind: 'quality', rule: 'coding 4: never swallow an error', evidence: 'the catch is empty' },
    { path: 'greeting.txt', line: 1, severity: 'Medium', kind: 'requirement', rule: 'issue: greets by name', evidence: 'the name is never read' },
    { path: 'greeting.txt', line: 1, severity: 'Low', kind: 'quality', rule: 'coding 3: no magic values', evidence: '42 is unnamed', suggestion: 'const LIMIT = 42;' },
    { path: 'greeting.txt', line: 2, severity: 'Low', kind: 'scope', rule: 'pull-requests 4: every hunk serves a requirement', evidence: 'nothing asks for this line' },
  ],
};

/** A working repository with pull request 7 open at its head, and a way to review it with given findings. */
function reviewable(autonomy: string) {
  const base = workingRepo(autonomy);
  const replies = {
    'pr view': { headRefOid: git(base.repo, 'rev-parse', 'HEAD'), state: 'OPEN' },
    // Two pages, as `gh api --paginate --slurp` returns them. app.txt has two hunks with deleted and unchanged lines.
    'pulls/7/files': [
      [{ filename: 'greeting.txt', patch: '@@ -0,0 +1,2 @@\n+hello\n+world\n\\ No newline at end of file' }, { filename: 'logo.png' }],
      [{ filename: 'app.txt', patch: '@@ -1,3 +1,3 @@\n keep\n-old\n+new\n keep\n@@ -10,2 +20,3 @@\n keep\n+added\n keep' }],
    ],
    'pulls/7/reviews': { html_url: 'https://example.test/review/1' } as unknown,
  };
  base.ghReplies(replies);
  const file = join(base.tools, 'findings.json');
  const review = (content: unknown, ...extra: string[]) => {
    writeFileSync(file, JSON.stringify(content));
    return base.vsdlc('review', '--pr', '7', '--findings', file, ...extra);
  };
  const posts = () => base.ghCalls().filter((call) => call.args.includes('POST'));
  return { ...base, review, posts, replies, file };
}

test('review --execute posts one review with an inline thread per finding that is not a Low follow-up', () => {
  const { repo, review, posts } = reviewable('L1');
  const result = review(FINDINGS, '--execute');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /https:\/\/example\.test\/review\/1/);

  const [post, ...others] = posts();
  assert.deepEqual(others, []);
  assert.ok(post?.args.includes('repos/{owner}/{repo}/pulls/7/reviews'));
  const sent = JSON.parse(post?.input ?? '');
  assert.equal(sent.commit_id, git(repo, 'rev-parse', 'HEAD'));
  assert.equal(sent.event, 'COMMENT');
  // The Low follow-up is in the body, one line, and still counted; the other three stay inline threads.
  assert.equal(
    sent.body,
    'Read the issue, the whole diff and the tests.\n\n**Low, not blocking**\n\n- greeting.txt:1 coding 3: no magic values: 42 is unnamed\n\n4 findings: 3 blocking, 1 follow-up.',
  );
  assert.deepEqual(
    sent.comments.map((comment: { body: string }) => comment.body.split('\n')[0]),
    ['**High · blocking**', '**Medium · blocking**', '**Low · blocking**'],
  );
  assert.deepEqual({ ...sent.comments[0], body: undefined }, { path: 'greeting.txt', line: 1, side: 'RIGHT', body: undefined });
  assert.equal(sent.comments[0].body, '**High · blocking**\n\n**Rule:** coding 4: never swallow an error\n**Evidence:** the catch is empty');
});

test('review keeps a Medium follow-up as an inline thread and omits the Low heading when there are no Lows', () => {
  const { review, posts } = reviewable('L1');
  const medium = { path: 'greeting.txt', line: 1, severity: 'Medium', kind: 'quality', rule: 'coding 3: name it', evidence: 'unnamed' };
  assert.equal(review({ summary: 'Read it.', findings: [medium] }, '--execute').code, 0);
  const sent = JSON.parse(posts()[0]?.input ?? '');
  assert.deepEqual(sent.comments.map((comment: { body: string }) => comment.body.split('\n')[0]), ['**Medium · follow-up**']);
  assert.equal(sent.body, 'Read it.\n\n1 findings: 0 blocking, 1 follow-up.');
});

test('review is a dry run by default, and at L0 refuses to execute', () => {
  const { review, posts } = reviewable('L0');
  const dryRun = review(FINDINGS);
  assert.equal(dryRun.code, 0);
  assert.match(dryRun.output, /High {3}blocking {2}greeting\.txt:1 {2}coding 4/);
  assert.match(dryRun.output, /4 findings: 3 blocking, 1 follow-up/);

  const refused = review(FINDINGS, '--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /autonomy is L0/);
  assert.deepEqual(posts(), []);
});

test('review with no findings still posts, so an empty review is on the record', () => {
  const { review, posts } = reviewable('L1');
  assert.equal(review({ summary: 'Read everything; nothing to raise.', findings: [] }, '--execute').code, 0);
  assert.deepEqual(JSON.parse(posts()[0]?.input ?? '').comments, []);
});

test('review refuses malformed findings and names each problem', () => {
  const { review, posts, vsdlc, file } = reviewable('L1');
  const result = review({ summary: ' ', findings: [{ path: 'a.ts', line: 0, severity: 'Critical', kind: 'quality', rule: 'r' }] }, '--execute');
  assert.equal(result.code, 1);
  for (const problem of [/summary must say/, /finding 1: line must be/, /finding 1: severity must be/, /finding 1: evidence must say/]) {
    assert.match(result.output, problem);
  }
  assert.equal(review({ findings: 'none' }).code, 1);
  writeFileSync(file, '{bad');
  const unparseable = vsdlc('review', '--pr', '7', '--findings', file);
  assert.equal(unparseable.code, 1);
  assert.match(unparseable.output, /not valid JSON/);
  assert.equal(vsdlc('review', '--pr', '7').code, 2);
  assert.equal(vsdlc('review', '--pr', 'seven', '--findings', '/nonexistent').code, 2);
  assert.deepEqual(posts(), []);
});

test('review refuses a pull request that is closed or whose head is not the commit checked out', () => {
  const { repo, review, posts, ghReplies } = reviewable('L1');
  ghReplies({ 'pr view': { headRefOid: 'f'.repeat(40), state: 'OPEN' } });
  assert.match(review(FINDINGS, '--execute').output, /must be open with its head \(fffffff\) checked out/);
  ghReplies({ 'pr view': { headRefOid: git(repo, 'rev-parse', 'HEAD'), state: 'MERGED' } });
  assert.equal(review(FINDINGS, '--execute').code, 1);
  assert.deepEqual(posts(), []);
});

test('review refuses, before sending anything, a finding on a line the diff does not show', () => {
  const { review, posts } = reviewable('L1');
  const offDiff = [{ ...FINDINGS.findings[0], line: 3 }, { ...FINDINGS.findings[0], path: 'other.txt' }, { ...FINDINGS.findings[0], path: 'logo.png' }];
  const result = review({ ...FINDINGS, findings: [...FINDINGS.findings, ...offDiff] });
  assert.equal(result.code, 1);
  for (const place of [/greeting\.txt:3 is not a line/, /other\.txt:1 is not a line/, /logo\.png:1 is not a line/]) assert.match(result.output, place);
  assert.doesNotMatch(result.output, /greeting\.txt:[12] is not a line/);
  assert.deepEqual(posts(), []);
});

test('review reports GitHub refusing the review and exits 1', () => {
  const { review, replies, ghReplies } = reviewable('L1');
  ghReplies({ ...replies, 'pulls/7/reviews': { fail: 'HTTP 422: Unprocessable Entity' } });
  const result = review(FINDINGS, '--execute');
  assert.equal(result.code, 1);
  assert.match(result.output, /HTTP 422: Unprocessable Entity/);
});

test('review counts diff lines across hunks, skipping deleted lines, on every page of files', () => {
  const { review } = reviewable('L1');
  const at = (line: number) => ({ ...FINDINGS.findings[0], path: 'app.txt', line });
  assert.equal(review({ ...FINDINGS, findings: [1, 2, 3, 20, 21, 22].map(at) }).code, 0);
  const result = review({ ...FINDINGS, findings: [4, 10, 19, 23].map(at) });
  assert.equal(result.code, 1);
  for (const line of [4, 10, 19, 23]) assert.match(result.output, new RegExp(`app\\.txt:${line} is not a line`));
});

test('review and status print the same message as every other command when gh answers with an empty pull request (#31)', () => {
  const { review, ghReplies, vsdlc, posts } = reviewable('L1');
  ghReplies({ 'pr view': {} });
  for (const result of [review(FINDINGS), vsdlc('status', '--pr', '7')]) {
    assert.equal(result.code, 1);
    assert.match(result.output, /gh answered with an empty or malformed pull request for 7/);
  }
  assert.deepEqual(posts(), []);
});
