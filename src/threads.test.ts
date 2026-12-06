import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { commit, git, workingRepo } from './testing.js';

const comment = (body: string, viewerDidAuthor = true) => ({ body, viewerDidAuthor, author: { login: 'reviewer' } });
const rawThread = (id: string, firstLine: string, extra: object = {}) => ({
  id,
  isResolved: false,
  path: 'greeting.txt',
  line: 1,
  originalLine: 1,
  comments: { nodes: [comment(`${firstLine}\n\n**Rule:** a rule\n**Evidence:** seen`)] },
  ...extra,
});
const BLOCKING = rawThread('T_blocking', '**High · blocking**');
const FOLLOW_UP = rawThread('T_follow_up', '**Low · follow-up**');

/** A working repository with pull request 7 open at its head, carrying the given review threads. */
function remediable(autonomy: string, nodes: object[] = [BLOCKING, FOLLOW_UP]) {
  const base = workingRepo(autonomy);
  const head = git(base.repo, 'rev-parse', 'HEAD');
  const replies = (issueState = 'OPEN', baseRefOid = git(base.repo, 'rev-parse', 'origin/main')) => ({
    // Two pages, as `gh api graphql --paginate --slurp` returns them.
    reviewThreads: [nodes.slice(0, 1), nodes.slice(1)].map((page) => ({
      data: { repository: { pullRequest: { headRefOid: head, baseRefOid, reviews: { nodes: [] }, reviewThreads: { nodes: page } } } },
    })),
    'issue view': { state: issueState },
  });
  base.ghReplies(replies());
  const bodyFile = join(base.tools, 'reply.md');
  writeFileSync(bodyFile, 'Covered every place it occurred.\n');
  const reply = (...args: string[]) => base.vsdlc('reply', '--pr', '7', '--body-file', bodyFile, ...args);
  /** The mutations sent, as [name, body or undefined]. */
  const mutations = () =>
    base.ghCalls().flatMap(({ args }) => {
      const name = /mutation[^{]*\{\s*(\w+)/.exec(args.join(' '))?.[1];
      return name ? [[name, args.find((arg) => arg.startsWith('body='))?.slice(5)]] : [];
    });
  const pages = (list: object[]) =>
    [list.slice(0, 1), list.slice(1)].map((page) => ({
      data: { repository: { pullRequest: { headRefOid: head, baseRefOid: git(base.repo, 'rev-parse', 'origin/main'), reviews: { nodes: [] }, reviewThreads: { nodes: page } } } },
    }));
  /** Replace the threads the fake GitHub shows; `first` entries are matched before the rest, so a `{ fail }` one can break a single call. */
  const setThreads = (list: object[], first: Record<string, unknown> = {}) => base.ghReplies({ ...first, reviewThreads: pages(list), 'issue view': { state: 'OPEN' } });
  return { ...base, head, reply, mutations, setThreads, setIssue: (issueState: string) => base.ghReplies(replies(issueState)), setBase: (sha: string) => base.ghReplies(replies('OPEN', sha)) };
}

test('threads lists every thread with the open ones in full, and exits 1 while one holds the merge', () => {
  const { vsdlc } = remediable('L1');
  const result = vsdlc('threads', '--pr', '7');
  assert.equal(result.code, 1);
  assert.match(result.output, /T_blocking {2}open {2}blocking {2}greeting\.txt:1 {2}\(0 replies\)/);
  assert.match(result.output, /T_follow_up {2}open {2}follow-up/);
  assert.match(result.output, / {6}\*\*Evidence:\*\* seen/);
  assert.match(result.output, /2 threads: 2 open, 1 holding the merge, 2 with no reply/);
});

test('threads exits 1 for an unanswered follow-up, and 0 once every thread is resolved or answered', () => {
  assert.equal(remediable('L1', [FOLLOW_UP]).vsdlc('threads', '--pr', '7').code, 1);
  const strangerReplied = { ...FOLLOW_UP, comments: { nodes: [...FOLLOW_UP.comments.nodes, comment('lgtm', false)] } };
  assert.match(remediable('L1', [strangerReplied]).vsdlc('threads', '--pr', '7').output, /1 open, 0 holding the merge, 1 with no reply/);
  const answered = { ...FOLLOW_UP, comments: { nodes: [...FOLLOW_UP.comments.nodes, comment('**Disputed.**')] } };
  const done = remediable('L1', [{ ...BLOCKING, isResolved: true }, answered]).vsdlc('threads', '--pr', '7');
  assert.equal(done.code, 0, done.output);
  assert.match(done.output, /T_blocking {2}resolved/);
});

test('threads treats a comment that is not a tool finding as holding the merge', () => {
  const human = rawThread('T_human', 'Why is this here?', { line: null, originalLine: 4 });
  const forged = { ...FOLLOW_UP, id: 'T_forged', comments: { nodes: [comment('**Low · follow-up**', false)] } };
  const result = remediable('L1', [human, forged]).vsdlc('threads', '--pr', '7');
  assert.match(result.output, /T_human {2}open {2}blocking {2}greeting\.txt:4/);
  assert.match(result.output, /T_forged {2}open {2}blocking/);
});

test('reply --fixed cites the commit, replies, then resolves the thread', () => {
  const { head, reply, mutations } = remediable('L1');
  const result = reply('--thread', 'T_blocking', '--fixed', 'HEAD', '--execute');
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(mutations(), [
    ['addPullRequestReviewThreadReply', `**Fixed** in ${head}.\n\nCovered every place it occurred.`],
    ['resolveReviewThread', undefined],
  ]);
});

test('reply --fixed refuses a commit that is not one of the pull request\'s own', () => {
  const { repo, reply, mutations } = remediable('L1');
  commit(repo, 'later.txt', 'not pushed\n');
  for (const commitish of ['HEAD', 'origin/main', 'nonsense']) {
    const result = reply('--thread', 'T_blocking', '--fixed', commitish, '--execute');
    assert.equal(result.code, 1);
    assert.match(result.output, /is not one of the pull request's own commits/);
  }
  assert.deepEqual(mutations(), []);
});

test('reply --deferred resolves a follow-up against an open issue, and refuses a blocking thread or a closed issue', () => {
  const { reply, mutations, setIssue } = remediable('L1');
  assert.match(reply('--thread', 'T_blocking', '--deferred', '12', '--execute').output, /cannot be deferred/);
  setIssue('CLOSED');
  assert.match(reply('--thread', 'T_follow_up', '--deferred', '12', '--execute').output, /needs the number of an open issue/);
  assert.deepEqual(mutations(), []);

  setIssue('OPEN');
  assert.equal(reply('--thread', 'T_follow_up', '--deferred', '12', '--execute').code, 0);
  assert.deepEqual(mutations(), [
    ['addPullRequestReviewThreadReply', '**Deferred** to #12.\n\nCovered every place it occurred.'],
    ['resolveReviewThread', undefined],
  ]);
});

test('reply --disputed replies and leaves the thread open', () => {
  const { reply, mutations } = remediable('L1');
  assert.equal(reply('--thread', 'T_blocking', '--disputed', '--execute').code, 0);
  assert.deepEqual(mutations(), [['addPullRequestReviewThreadReply', '**Disputed.**\n\nCovered every place it occurred.']]);
});

test('reply refuses an unknown or resolved thread, and needs exactly one disposition', () => {
  const { reply, mutations, vsdlc } = remediable('L1', [{ ...BLOCKING, isResolved: true }]);
  for (const thread of ['T_blocking', 'T_missing']) {
    assert.match(reply('--thread', thread, '--disputed', '--execute').output, /has no open thread/);
  }
  assert.equal(reply('--thread', 'T_blocking').code, 2);
  assert.equal(reply('--thread', 'T_blocking', '--disputed', '--fixed', 'HEAD').code, 2);
  assert.equal(vsdlc('reply', '--pr', '7', '--thread', 'T_blocking', '--disputed').code, 2);
  assert.equal(vsdlc('threads').code, 2);
  assert.deepEqual(mutations(), []);
});

test('reply is a dry run by default, and at L0 refuses to execute', () => {
  const { reply, mutations } = remediable('L0');
  const dryRun = reply('--thread', 'T_blocking', '--disputed');
  assert.equal(dryRun.code, 0);
  assert.match(dryRun.output, /reply on greeting\.txt:1, left open:\n\*\*Disputed\.\*\*/);
  assert.match(reply('--thread', 'T_blocking', '--disputed', '--execute').output, /autonomy is L0/);
  assert.deepEqual(mutations(), []);
});

test('reply --fixed refuses when the checkout does not have the pull request\'s base commit', () => {
  const { reply, mutations, setBase } = remediable('L1');
  setBase('f'.repeat(40));
  const result = reply('--thread', 'T_blocking', '--fixed', 'HEAD', '--execute');
  assert.equal(result.code, 1);
  assert.match(result.output, /is not one of the pull request's own commits/);
  assert.deepEqual(mutations(), []);
});

test('reply --overruled closes a thread this account disputed, and refuses any other', () => {
  const withReply = (reply: object) => ({ ...BLOCKING, comments: { nodes: [...BLOCKING.comments.nodes, reply] } });
  const disputed = remediable('L1', [withReply(comment('**Disputed.**\n\nThe input is validated upstream.'))]);
  assert.equal(disputed.reply('--thread', 'T_blocking', '--overruled', '--execute').code, 0);
  assert.deepEqual(disputed.mutations(), [
    ['addPullRequestReviewThreadReply', '**Finding overruled.**\n\nCovered every place it occurred.'],
    ['resolveReviewThread', undefined],
  ]);

  const fromAPerson = { ...BLOCKING, comments: { nodes: [comment('Why is this here?', false), comment('**Disputed.**')] } };
  for (const nodes of [[BLOCKING], [withReply(comment('**Disputed.**', false))], [withReply(comment('I disagree'))], [fromAPerson]]) {
    const { reply, mutations } = remediable('L1', nodes);
    assert.match(reply('--thread', 'T_blocking', '--overruled', '--execute').output, /only a finding this account posted and then disputed can be overruled/);
    assert.deepEqual(mutations(), []);
  }
});

test('reply --file answers several threads in one call: one dry run prints every reply, one --execute sends them all', () => {
  const { head, tools, vsdlc, mutations } = remediable('L1');
  const file = join(tools, 'answers.json');
  writeFileSync(file, JSON.stringify([
    { thread: 'T_blocking', outcome: 'fixed', sha: 'HEAD', text: 'Handled every place.' },
    { thread: 'T_follow_up', outcome: 'deferred', issue: 12, text: 'Tracked.' },
  ]));
  const dry = vsdlc('reply', '--pr', '7', '--file', file);
  assert.equal(dry.code, 0, dry.output);
  assert.match(dry.output, /reply on greeting\.txt:1, then resolve:\n\*\*Fixed\*\* in [0-9a-f]{40}\.[\s\S]*\*\*Deferred\*\* to #12\./);
  assert.deepEqual(mutations(), []);

  assert.equal(vsdlc('reply', '--pr', '7', '--file', file, '--execute').code, 0);
  assert.deepEqual(mutations(), [
    ['addPullRequestReviewThreadReply', `**Fixed** in ${head}.\n\nHandled every place.`],
    ['resolveReviewThread', undefined],
    ['addPullRequestReviewThreadReply', '**Deferred** to #12.\n\nTracked.'],
    ['resolveReviewThread', undefined],
  ]);
});

test('reply --file validates every reply before sending any, and takes none of the single form\'s flags', () => {
  const { tools, vsdlc, mutations } = remediable('L1');
  const file = join(tools, 'answers.json');
  const send = (replies: unknown, ...extra: string[]) => {
    writeFileSync(file, JSON.stringify(replies));
    return vsdlc('reply', '--pr', '7', '--file', file, '--execute', ...extra);
  };
  const good = { thread: 'T_follow_up', outcome: 'disputed', text: 'Not a problem.' };
  // The second reply names a thread that does not exist: the first must not be sent either.
  assert.match(send([good, { thread: 'T_missing', outcome: 'disputed', text: 'x' }]).output, /has no open thread T_missing/);
  // A blocking thread cannot be deferred, even when it comes second.
  assert.match(send([good, { thread: 'T_blocking', outcome: 'deferred', issue: 12, text: 'x' }]).output, /cannot be deferred/);
  assert.match(send([{ thread: 'T_blocking', outcome: 'fixed', text: 'x' }]).output, /a fixed reply needs sha/);
  assert.match(send([good, good]).output, /answered twice/);
  assert.match(send([{ ...good, outcome: 'nonsense' }]).output, /outcome must be one of/);
  assert.equal(send([]).code, 1);
  assert.equal(send([good], '--disputed').code, 2);
  assert.deepEqual(mutations(), []);
  assert.equal(send([good]).code, 0);
  assert.equal(mutations().length, 1);
});

const MEDIUM_FOLLOW_UP = rawThread('T_medium', '**Medium · follow-up**');

test('reply refuses to defer a High or Medium finding, single or from a file, and still defers a Low one', () => {
  const { tools, vsdlc, reply, mutations } = remediable('L1', [MEDIUM_FOLLOW_UP, rawThread('T_high', '**High · follow-up**'), FOLLOW_UP]);
  assert.match(reply('--thread', 'T_medium', '--deferred', '12', '--execute').output, /High or Medium finding cannot be deferred/);
  const file = join(tools, 'answers.json');
  writeFileSync(file, JSON.stringify([{ thread: 'T_high', outcome: 'deferred', issue: 12, text: 'later' }]));
  assert.match(vsdlc('reply', '--pr', '7', '--file', file, '--execute').output, /High or Medium finding cannot be deferred/);
  assert.deepEqual(mutations(), []);
  assert.equal(reply('--thread', 'T_follow_up', '--deferred', '12', '--execute').code, 0);
});

test('reply --file stops at the first failed send, names what was and was not sent, and a re-run skips what is already answered', () => {
  const second = rawThread('T_second', '**Low · follow-up**');
  const { tools, vsdlc, setThreads, mutations } = remediable('L1', [FOLLOW_UP, second]);
  const file = join(tools, 'answers.json');
  writeFileSync(file, JSON.stringify([
    { thread: 'T_follow_up', outcome: 'deferred', issue: 12, text: 'Tracked.' },
    { thread: 'T_second', outcome: 'deferred', issue: 12, text: 'Tracked too.' },
  ]));
  setThreads([FOLLOW_UP, second], { 'thread=T_second': { fail: 'rate limited' } });
  const failed = vsdlc('reply', '--pr', '7', '--file', file, '--execute');
  assert.equal(failed.code, 1);
  assert.match(failed.output, /rate limited/);
  assert.match(failed.output, /sent: T_follow_up\n/);
  assert.match(failed.output, /not sent: T_second\n/);
  assert.equal(mutations().length, 3); // the first thread's two, and the second's failed reply

  // GitHub now shows the first thread resolved with our reply; the re-run sends only the second.
  const answered = { ...FOLLOW_UP, isResolved: true, comments: { nodes: [...FOLLOW_UP.comments.nodes, comment('**Deferred** to #12.\n\nTracked.')] } };
  setThreads([answered, second]);
  const rerun = vsdlc('reply', '--pr', '7', '--file', file, '--execute');
  assert.equal(rerun.code, 0, rerun.output);
  assert.match(rerun.output, /skipping T_follow_up: already resolved with our reply/);
  assert.deepEqual(mutations().slice(3), [
    ['addPullRequestReviewThreadReply', '**Deferred** to #12.\n\nTracked too.'],
    ['resolveReviewThread', undefined],
  ]);
});

test('reply --file on an open thread: an identical disputed reply is not posted twice, a different one is, and a posted reply whose resolve failed is resolved without posting again', () => {
  const dispute = (text: string) => ({ thread: 'T_blocking', outcome: 'disputed', text });
  const answered = (reply: string) => ({ ...BLOCKING, comments: { nodes: [...BLOCKING.comments.nodes, comment(reply)] } });
  const { tools, vsdlc, setThreads, mutations } = remediable('L1', [BLOCKING]);
  const file = join(tools, 'answers.json');

  // (a) our identical dispute is already the last comment: nothing is posted.
  writeFileSync(file, JSON.stringify([dispute('Not so.')]));
  setThreads([answered('**Disputed.**\n\nNot so.')]);
  const same = vsdlc('reply', '--pr', '7', '--file', file, '--execute');
  assert.equal(same.code, 0, same.output);
  assert.match(same.output, /skipping T_blocking: our disputed reply is already the last comment/);
  assert.deepEqual(mutations(), []);

  // (b) a different dispute on the same thread is posted.
  writeFileSync(file, JSON.stringify([dispute('New evidence.')]));
  assert.equal(vsdlc('reply', '--pr', '7', '--file', file, '--execute').code, 0);
  assert.deepEqual(mutations(), [['addPullRequestReviewThreadReply', '**Disputed.**\n\nNew evidence.']]);

  // (c) the reply posted but the resolve failed: say so, then the re-run resolves without posting again.
  const follow = rawThread('T_follow_up', '**Low · follow-up**');
  writeFileSync(file, JSON.stringify([{ thread: 'T_follow_up', outcome: 'deferred', issue: 12, text: 'Tracked.' }]));
  setThreads([follow], { resolveReviewThread: { fail: 'rate limited' } });
  const before = mutations().length;
  const failed = vsdlc('reply', '--pr', '7', '--file', file, '--execute');
  assert.equal(failed.code, 1);
  assert.match(failed.output, /reply sent, not resolved: T_follow_up\n/);
  assert.match(failed.output, /not sent: none\n/);
  assert.equal(mutations().length - before, 2);
  setThreads([{ ...follow, comments: { nodes: [...follow.comments.nodes, comment('**Deferred** to #12.\n\nTracked.')] } }]);
  assert.equal(vsdlc('reply', '--pr', '7', '--file', file, '--execute').code, 0);
  assert.deepEqual(mutations().slice(before + 2), [['resolveReviewThread', undefined]]);
});

test('threads --full also prints resolved threads with every reply, each author marked "this account" or "other"; the default output is unchanged (T5)', () => {
  const mine = comment('**Fixed** in abc1234.\n\nDone.', true);
  const theirs = { body: 'Looks wrong still', viewerDidAuthor: false, author: { login: 'someone' } };
  const resolved = rawThread('T_done', '**High · blocking**', { isResolved: true });
  resolved.comments.nodes.push(mine, theirs);
  const { vsdlc, setThreads } = remediable('L1', [resolved]);
  setThreads([resolved]);
  const plain = vsdlc('threads', '--pr', '7');
  assert.doesNotMatch(plain.output, /Fixed|this account/);
  const full = vsdlc('threads', '--pr', '7', '--full');
  assert.equal(full.code, 0, full.output);
  assert.match(full.output, /reviewer \(this account\):\n {6}\*\*High · blocking\*\*/);
  assert.match(full.output, /reviewer \(this account\):\n {6}\*\*Fixed\*\* in abc1234\./);
  assert.match(full.output, /someone \(other\):\n {6}Looks wrong still/);
});

test('reply --file whose only step left is resolving reports "reply sent, not resolved", not "not sent", when the resolve fails (T9)', () => {
  const follow = rawThread('T_follow_up', '**Low · follow-up**');
  const answered = { ...follow, comments: { nodes: [...follow.comments.nodes, comment('**Deferred** to #12.\n\nTracked.')] } };
  const { tools, vsdlc, setThreads } = remediable('L1', [answered]);
  const file = join(tools, 'answers.json');
  writeFileSync(file, JSON.stringify([{ thread: 'T_follow_up', outcome: 'deferred', issue: 12, text: 'Tracked.' }]));
  setThreads([answered], { resolveReviewThread: { fail: 'rate limited' } });
  const failed = vsdlc('reply', '--pr', '7', '--file', file, '--execute');
  assert.equal(failed.code, 1);
  assert.match(failed.output, /reply sent, not resolved: T_follow_up\n/);
  assert.match(failed.output, /not sent: none\n/);
});
