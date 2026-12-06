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
  return { ...base, head, reply, mutations, setIssue: (issueState: string) => base.ghReplies(replies(issueState)), setBase: (sha: string) => base.ghReplies(replies('OPEN', sha)) };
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
