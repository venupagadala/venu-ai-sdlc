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
  ],
};

/** A working repository with pull request 7 open at its head, and a way to review it with given findings. */
function reviewable(autonomy: string) {
  const base = workingRepo(autonomy);
  base.ghReplies({ 'pr view': { headRefOid: git(base.repo, 'rev-parse', 'HEAD'), state: 'OPEN' }, reviews: { html_url: 'https://example.test/review/1' } });
  const file = join(base.tools, 'findings.json');
  const review = (content: unknown, ...extra: string[]) => {
    writeFileSync(file, JSON.stringify(content));
    return base.vsdlc('review', '--pr', '7', '--findings', file, ...extra);
  };
  const posts = () => base.ghCalls().filter((call) => call.args.includes('POST'));
  return { ...base, review, posts };
}

test('review --execute posts one review with an inline comment per finding, marked blocking or follow-up', () => {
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
  assert.equal(sent.body, 'Read the issue, the whole diff and the tests.\n\n3 findings: 2 blocking, 1 follow-up.');
  assert.deepEqual(
    sent.comments.map((comment: { body: string }) => comment.body.split('\n')[0]),
    ['**High · blocking**', '**Medium · blocking**', '**Low · follow-up**'],
  );
  assert.deepEqual({ ...sent.comments[2], body: undefined }, { path: 'greeting.txt', line: 1, side: 'RIGHT', body: undefined });
  assert.equal(
    sent.comments[2].body,
    '**Low · follow-up**\n\n**Rule:** coding 3: no magic values\n**Evidence:** 42 is unnamed\n\n```suggestion\nconst LIMIT = 42;\n```',
  );
});

test('review is a dry run by default, and at L0 refuses to execute', () => {
  const { review, posts } = reviewable('L0');
  const dryRun = review(FINDINGS);
  assert.equal(dryRun.code, 0);
  assert.match(dryRun.output, /High {3}blocking {2}greeting\.txt:1 {2}coding 4/);
  assert.match(dryRun.output, /3 findings: 2 blocking, 1 follow-up/);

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
  const { review, posts, vsdlc } = reviewable('L1');
  const result = review({ summary: ' ', findings: [{ path: 'a.ts', line: 0, severity: 'Critical', kind: 'quality', rule: 'r' }] }, '--execute');
  assert.equal(result.code, 1);
  for (const problem of [/summary must say/, /finding 1: line must be/, /finding 1: severity must be/, /finding 1: evidence must say/]) {
    assert.match(result.output, problem);
  }
  assert.equal(review({ findings: 'none' }).code, 1);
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
