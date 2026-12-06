import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { shellQuote } from './pr.js';
import { originPushProblem, problems } from './manifest.js';
import { safeText } from './report.js';
import { FORK_URL, OWN_URL, UPSTREAM_URL, commit, forkRepo, git, scratch, workingRepo } from './testing.js';

const FORK = 'github.com/contributor/widgets';
const BODY = 'Fixes a typo in the greeting.\n\nI ran the project tests; they pass.\n';
const comment = (body: string) => ({ body, viewerDidAuthor: true, isMinimized: false });
const blockingThread = (replies: string[] = []) => ({
  id: 'T1',
  isResolved: false,
  path: 'typo.txt',
  line: 1,
  originalLine: 1,
  comments: { nodes: ['**High · blocking**', ...replies].map((body) => ({ body, viewerDidAuthor: true, author: { login: 'me' } })) },
});

/** A file in the checkout, committed on the current branch. */
const add = (repo: string, file: string, content = 'x\n') => {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  commit(repo, file, content);
};

/** A commit on the upstream project's main branch that the checkout's branch does not have yet. */
function advance(repo: string, remote: 'upstream' | 'origin', file: string, content: string): string {
  const branch = git(repo, 'branch', '--show-current');
  git(repo, 'checkout', '-q', '--no-track', '-b', 'scratch', `${remote}/main`);
  commit(repo, file, content);
  git(repo, 'push', '-q', remote, 'HEAD:refs/heads/main');
  const sha = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'checkout', '-q', branch);
  git(repo, 'branch', '-q', '-D', 'scratch');
  return sha;
}

/** A fork whose branch is ready, with pull request 7 open in the fork at its head, and the fake GitHub's replies for it. */
function forkScene(pull: object = {}, nodes: object[] = [], setup?: (repo: string) => void) {
  const base = forkRepo();
  setup?.(base.repo);
  assert.equal(base.vsdlc('ready').code, 0);
  const head = git(base.repo, 'rev-parse', 'HEAD');
  const accept = comment(`**Sign-off: accept** at ${head}\n\nRead the change.`);
  const replies = (overrides: object = pull, threads: object[] = nodes) =>
    base.ghReplies({
      'pr view': { state: 'OPEN', baseRefName: 'main', headRefName: 'fix-typo', headRefOid: head, mergeable: 'MERGEABLE', statusCheckRollup: [], comments: [], closingIssuesReferences: [], ...overrides },
      'pulls/7/files': [[{ filename: 'typo.txt', patch: '@@ -0,0 +1 @@\n+fixed' }]],
      'pulls/7/reviews': { html_url: 'https://example.test/review/1' },
      'issues/7/comments': { html_url: 'https://example.test/comment/1' },
      reviewThreads: [{ data: { repository: { pullRequest: { headRefOid: head, baseRefOid: head, reviews: { nodes: [] }, reviewThreads: { nodes: threads } } } } }],
    });
  replies();
  const file = join(base.tools, 'text.md');
  writeFileSync(file, 'Reasons and replies.\n');
  const findings = join(base.tools, 'findings.json');
  writeFileSync(findings, JSON.stringify({ summary: 'Read it all.', findings: [{ path: 'typo.txt', line: 1, severity: 'Low', kind: 'quality', rule: 'coding 3', evidence: 'seen' }] }));
  const body = join(base.tools, 'upstream-body.md');
  writeFileSync(body, BODY);
  const upstream = (...extra: string[]) => base.vsdlc('upstream', '--pr', '7', '--title', 'Fix a typo in the greeting', '--body-file', body, ...extra);
  return { ...base, head, accept, replies, file, findings, body, upstream };
}

test('init --fork is a dry run, then writes only the manifest under the home directory, with the project\'s contribution files (#21 AC1, AC2)', () => {
  const { repo, home, manifestPath, vsdlc } = forkRepo('npm test', false);
  for (const file of ['CONTRIBUTING.md', '.github/pull_request_template.md', '.github/PULL_REQUEST_TEMPLATE/bug.md', 'docs/Code_Of_Conduct.MD', 'DCO', 'README.md', 'docs/guide.md']) add(repo, file);
  const before = git(repo, 'status', '--porcelain', '--ignored');

  const dry = vsdlc('init', '--fork', '--verify', 'npm test');
  assert.equal(dry.code, 0, dry.output);
  assert.match(dry.output, /dry run/);
  assert.equal(existsSync(manifestPath), false);

  assert.equal(vsdlc('init', '--fork', '--verify', 'npm test', '--execute').code, 0);
  assert.deepEqual(JSON.parse(readFileSync(manifestPath, 'utf8')), {
    schema: 1,
    kind: 'fork',
    mainBranch: 'main',
    remotes: { origin: FORK_URL, upstream: UPSTREAM_URL },
    verify: 'npm test',
    autonomy: 'L1',
    attribution: false,
    upstreamRules: ['.github/PULL_REQUEST_TEMPLATE/bug.md', '.github/pull_request_template.md', 'CONTRIBUTING.md', 'DCO', 'docs/Code_Of_Conduct.MD'],
  });
  assert.deepEqual(readdirSync(home), ['forks']);
  assert.equal(git(repo, 'status', '--porcelain', '--ignored'), before);
  assert.equal(existsSync(join(repo, '.vsdlc')), false);
});

test('init --fork records attribution only when asked, takes --main over the project\'s default, and every command finds the manifest by the upstream remote (#21 AC2)', () => {
  const { manifestPath, vsdlc } = forkRepo('true', false);
  assert.equal(vsdlc('init', '--fork', '--verify', 'true', '--main', 'trunk', '--attribution', '--execute').code, 0);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.attribution, true);
  assert.equal(manifest.mainBranch, 'trunk');
  assert.deepEqual(manifest.upstreamRules, []);
  const result = vsdlc('doctor', '--offline');
  assert.equal(result.code, 0, result.output);
});

test('init --fork refuses a missing remote, the same repository twice, a remote off GitHub, an existing manifest and a .vsdlc directory, writing nothing (#21 AC1)', () => {
  const refusals: [string, (repo: string) => void, RegExp][] = [
    ['no upstream', (repo) => git(repo, 'remote', 'remove', 'upstream'), /needs both an "origin".*"upstream"/],
    ['no origin', (repo) => git(repo, 'remote', 'remove', 'origin'), /needs both an "origin"/],
    ['the same repository', (repo) => git(repo, 'config', 'remote.origin.url', 'git@github.com:Maintainer/Widgets'), /same repository/],
    ['off GitHub', (repo) => git(repo, 'config', 'remote.origin.url', 'https://gitlab.com/contributor/widgets.git'), /must both be GitHub repositories/],
    ['a .vsdlc directory', (repo) => add(repo, '.vsdlc/notes.md'), /\.vsdlc directory/],
  ];
  for (const [name, arrange, problem] of refusals) {
    const { repo, home, vsdlc } = forkRepo('true', false);
    arrange(repo);
    const result = vsdlc('init', '--fork', '--verify', 'true', '--execute');
    assert.equal(result.code, 1, `${name}: ${result.output}`);
    assert.match(result.output, problem, name);
    assert.deepEqual(readdirSync(home), [], name);
  }

  const taken = forkRepo();
  const again = taken.vsdlc('init', '--fork', '--verify', 'true', '--execute');
  assert.equal(again.code, 1);
  assert.match(again.output, /already exists/);

  const flags = forkRepo('true', false).vsdlc('init', '--fork', '--verify', 'true', '--autonomy', 'L2', '--execute');
  assert.equal(flags.code, 1);
  assert.match(flags.output, /autonomy is fixed/);
  assert.equal(forkRepo('true', false).vsdlc('init', '--fork', '--main', 'main', '--execute').code, 2);
});

test('doctor in a fork checks the manifest, the remotes and the absence of .vsdlc, and none of an own repository\'s files (#21 AC8)', () => {
  const { repo, vsdlc, ghCalls } = forkRepo();
  const ok = vsdlc('doctor');
  assert.equal(ok.code, 0, ok.output);
  for (const label of ['manifest', 'origin and upstream on GitHub', 'origin and upstream differ', 'remotes match the manifest', 'no .vsdlc directory', 'gh signed in']) assert.match(ok.output, new RegExp(`ok {4}${label}`));
  assert.doesNotMatch(ok.output, /standards|AGENTS|CI workflow/);
  assert.equal(ghCalls().every(({ target }) => target === FORK), true);

  git(repo, 'config', 'remote.origin.url', 'https://github.com/someone-else/widgets.git');
  assert.match(vsdlc('doctor', '--offline').output, /FAIL {2}manifest: .*names contributor\/widgets as the origin/);
  git(repo, 'config', 'remote.origin.url', FORK_URL);
  add(repo, '.vsdlc/stray.md');
  const stray = vsdlc('doctor', '--offline');
  assert.equal(stray.code, 1);
  assert.match(stray.output, /FAIL {2}no \.vsdlc directory/);

  const bare = forkRepo('true', false).vsdlc('doctor', '--offline');
  assert.equal(bare.code, 1);
  assert.match(bare.output, /FAIL {2}manifest: .*init --fork/);
});

test('ready in a fork fetches upstream and checks against it, runs the manifest\'s verify and leaves the branch name alone (#21 AC4)', () => {
  const { repo, vsdlc } = forkRepo();
  const newest = advance(repo, 'upstream', 'other.txt', 'upstream moved\n');
  const result = vsdlc('ready');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /merges cleanly into upstream\/main/);
  const receipt = JSON.parse(readFileSync(join(repo, '.git/vsdlc/receipt.json'), 'utf8'));
  assert.equal(receipt.base, newest);
  assert.equal(receipt.head, git(repo, 'rev-parse', 'HEAD'));
  assert.equal(git(repo, 'branch', '--show-current'), 'fix-typo');

  const red = forkRepo('false');
  assert.match(red.vsdlc('ready').output, /verify command failed/);
  assert.equal(existsSync(join(red.repo, '.git/vsdlc/receipt.json')), false);

  const conflicted = forkRepo();
  add(conflicted.repo, 'app.txt', 'mine\n');
  advance(conflicted.repo, 'upstream', 'app.txt', 'theirs\n');
  assert.match(conflicted.vsdlc('ready').output, /conflicts with upstream\/main/);
});

test('pr in a fork takes the project\'s own description format, and refuses an empty title or description, template comments, or no receipt (#21 AC5)', () => {
  const { repo, tools, vsdlc, ghCalls } = forkRepo();
  const body = join(tools, 'body.md');
  const raise = (title: string, text: string) => {
    writeFileSync(body, text);
    return vsdlc('pr', '--title', title, '--body-file', body);
  };
  assert.match(raise('Fix a typo', BODY).output, /no receipt/);
  assert.equal(vsdlc('ready').code, 0);

  const dry = raise('Fix a typo', BODY);
  assert.equal(dry.code, 0, dry.output);
  assert.match(dry.output, /git push origin HEAD:refs\/heads\/fix-typo/);
  assert.match(dry.output, new RegExp(`git push origin ${git(repo, 'rev-parse', 'upstream/main')}:refs/heads/main`));
  assert.match(dry.output, /gh pr create --draft --base main --head fix-typo --title 'Fix a typo' --body-file /);
  assert.match(dry.output, /dry run/);

  for (const [title, text, problem] of [
    [' ', BODY, /the title is empty/],
    ['Fix a typo', '\n', /the description is empty/],
    ['Fix a typo', `${BODY}<!-- describe the change -->\n`, /template comments/],
  ] as const) {
    const refused = raise(title, text);
    assert.equal(refused.code, 1, refused.output);
    assert.match(refused.output, problem);
  }
  assert.deepEqual(ghCalls(), []);
});

test('pr --execute in a fork pushes the branch, fast-forwards the fork\'s main to the upstream commit, and opens a draft pull request in the fork (#21 AC5)', () => {
  const { repo, forkBare, upstreamBare, tools, vsdlc, ghCalls } = forkRepo();
  const newest = advance(repo, 'upstream', 'other.txt', 'upstream moved\n');
  assert.equal(vsdlc('ready').code, 0);
  const body = join(tools, 'body.md');
  writeFileSync(body, BODY);
  const result = vsdlc('pr', '--title', 'Fix a typo', '--body-file', body, '--execute');
  assert.equal(result.code, 0, result.output);

  assert.equal(git(forkBare, 'rev-parse', 'refs/heads/fix-typo'), git(repo, 'rev-parse', 'HEAD'));
  assert.equal(git(forkBare, 'rev-parse', 'refs/heads/main'), newest);
  assert.equal(git(upstreamBare, 'branch', '--list', 'fix-typo'), '');
  assert.equal(git(upstreamBare, 'rev-parse', 'refs/heads/main'), newest);
  const [create, ...others] = ghCalls();
  assert.deepEqual(others, []);
  assert.deepEqual(create?.args, ['pr', 'create', '--draft', '--base', 'main', '--head', 'fix-typo', '--title', 'Fix a typo', '--body-file', body]);
  assert.equal(create?.target, FORK);
});

test('pr --execute in a fork stops when the fork\'s main cannot be fast-forwarded, and when origin is the upstream project (#21 AC5)', () => {
  const diverged = forkRepo();
  const extra = advance(diverged.repo, 'origin', 'fork-only.txt', 'only in the fork\n');
  assert.equal(diverged.vsdlc('ready').code, 0);
  const body = join(diverged.tools, 'body.md');
  writeFileSync(body, BODY);
  const result = diverged.vsdlc('pr', '--title', 'Fix a typo', '--body-file', body, '--execute');
  assert.equal(result.code, 1);
  assert.match(result.output, /has commits upstream does not/);
  assert.equal(git(diverged.forkBare, 'rev-parse', 'refs/heads/main'), extra);
  assert.deepEqual(diverged.ghCalls(), []);

  const same = forkRepo();
  assert.equal(same.vsdlc('ready').code, 0);
  git(same.repo, 'config', 'remote.origin.url', UPSTREAM_URL);
  writeFileSync(body, BODY);
  const refused = same.vsdlc('pr', '--title', 'Fix a typo', '--body-file', body, '--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /names contributor\/widgets as the origin/);
  assert.equal(git(same.upstreamBare, 'branch', '--list', 'fix-typo'), '');
});

test('every gh call the toolkit makes in a fork names the fork as its target, and an own repository is pinned to its own origin (#21 AC3)', () => {
  const { repo, vsdlc, ghCalls, replies, file, findings, body, upstream } = forkScene({}, [blockingThread()]);
  const accepted = comment(`**Sign-off: accept** at ${git(repo, 'rev-parse', 'HEAD')}\n\nok`);
  const commands: [run: () => { code: number | null; output: string }, code: number][] = [
    [() => vsdlc('review', '--pr', '7', '--findings', findings, '--execute'), 0],
    [() => vsdlc('threads', '--pr', '7'), 1],
    [() => vsdlc('reply', '--pr', '7', '--thread', 'T1', '--disputed', '--body-file', file, '--execute'), 0],
    [() => vsdlc('status', '--pr', '7'), 0],
    [() => vsdlc('pr', '--title', 'Fix a typo', '--body-file', body, '--execute'), 0],
    [() => {
      replies({}, []);
      return vsdlc('signoff', '--pr', '7', '--verdict', 'accept', '--body-file', file, '--execute');
    }, 0],
    [() => {
      replies({ comments: [accepted] }, []);
      return upstream('--execute');
    }, 0],
    [() => vsdlc('doctor'), 0],
  ];
  let seen = 0;
  for (const [run, code] of commands) {
    const result = run();
    assert.equal(result.code, code, result.output);
    assert.ok(ghCalls().length > seen, `no gh call: ${result.output}`);
    seen = ghCalls().length;
  }
  assert.deepEqual([...new Set(ghCalls().map(({ target }) => target))], [FORK]);
  assert.ok(ghCalls().some(({ args }) => args.includes('POST')));
  assert.ok(ghCalls().some(({ args }) => args[1] === 'create'));

  // An own repository is pinned too, to the repository its manifest names, once its origin is that repository.
  const own = workingRepo('L2');
  const manifest = join(own.repo, '.vsdlc/repo.json');
  git(own.repo, 'config', `url.${own.origin}.insteadOf`, 'https://github.com/me/own.git');
  git(own.repo, 'remote', 'set-url', 'origin', 'https://github.com/me/own.git');
  writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), remotes: { origin: 'git@github.com:me/own.git' } }));
  own.ghReplies({ 'pr view': { state: 'MERGED', headRefOid: 'a'.repeat(40), comments: [], statusCheckRollup: [] } });
  own.vsdlc('status', '--pr', '7');
  assert.deepEqual(own.ghCalls().map(({ target }) => target), ['github.com/me/own']);

  // An origin that is another repository than the manifest names is refused before any call.
  git(own.repo, 'remote', 'set-url', 'origin', 'https://github.com/me/other.git');
  const refused = own.vsdlc('status', '--pr', '7');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /names me\/own as the origin/);
  assert.equal(own.ghCalls().length, 1);
});

test('signoff in a fork accepts when the fork runs no checks, refuses a failing or running check, and merge refuses in a fork (#21 AC6)', () => {
  const scene = forkScene();
  const signoff = (verdict: string, ...extra: string[]) => scene.vsdlc('signoff', '--pr', '7', '--verdict', verdict, '--body-file', scene.file, ...extra);
  const posts = () => scene.ghCalls().filter(({ args }) => args.includes('POST')).length;
  assert.equal(signoff('accept', '--execute').code, 0);
  assert.equal(posts(), 1);

  for (const [rollup, problem] of [
    [[{ conclusion: 'FAILURE' }], /every check must have passed/],
    [[{ conclusion: '', status: 'IN_PROGRESS' }], /checks are still running/],
  ] as const) {
    const failing = forkScene({ statusCheckRollup: rollup });
    const refused = failing.vsdlc('signoff', '--pr', '7', '--verdict', 'accept', '--body-file', failing.file, '--execute');
    assert.equal(refused.code, 1);
    assert.match(refused.output, problem);
  }

  const message = join(scene.tools, 'message.md');
  writeFileSync(message, 'feat: fix a typo\n\nBody.\n');
  const refused = scene.vsdlc('merge', '--pr', '7', '--message-file', message, '--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /the upstream project merges; a fork pull request is only for private review/);
  assert.equal(posts(), 1);
  assert.equal(scene.ghCalls().some(({ args }) => args[1] === 'merge'), false);
});

test('issue, qa and ux refuse in a fork with a reason, and call GitHub not at all (#21 AC6)', () => {
  const { tools, vsdlc, ghCalls } = forkRepo();
  const issue = join(tools, 'issue.md');
  writeFileSync(issue, '## Problem\nx\n\n## Acceptance criteria\n- **AC1** It works.\n\n## Out of scope\ny\n');
  const areas = ['input', 'navigation', 'access', 'failure', 'layout', 'regression'];
  const report = join(tools, 'report.json');
  writeFileSync(report, JSON.stringify({ summary: 's', tested: 't', results: [{ criterion: 'AC1', result: 'pass', evidence: 'e' }], explored: areas.map((area) => ({ area, result: 'ok', notes: 'n' })) }));
  const uxReport = join(tools, 'ux.json');
  writeFileSync(uxReport, JSON.stringify({ summary: 's', looked: 'l', areas: ['layout', 'consistency', 'states', 'responsive', 'accessibility', 'wording'].map((area) => ({ area, result: 'ok', notes: 'n' })) }));
  const cases: [string[], RegExp][] = [
    [['issue', '--title', 'It works', '--body-file', issue, '--execute'], /issues live in the upstream project/],
    [['qa', '--pr', '7', '--report', report, '--execute'], /QA reports are not written in a fork/],
    [['ux', '--issue', '3', '--not-needed', 'no screens', '--execute'], /UX briefs and reports are not written in a fork/],
    [['ux', '--pr', '7', '--report', uxReport, '--execute'], /UX briefs and reports are not written in a fork/],
  ];
  for (const [args, reason] of cases) {
    const result = vsdlc(...args);
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, reason);
  }
  assert.deepEqual(ghCalls(), []);
});

test('upstream prints the command that opens the upstream pull request, only once the fork pull request has an accept at its head, and never runs it (#21 AC7)', () => {
  const { head, accept, replies, upstream, ghCalls, upstreamBare, forkBare, body } = forkScene();
  const before = [git(upstreamBare, 'for-each-ref'), git(forkBare, 'for-each-ref')];

  replies({ comments: [accept] }, []);
  for (const extra of [[], ['--execute']]) {
    const result = upstream(...extra);
    assert.equal(result.code, 0, result.output);
    const [command, note] = result.output.trim().split('\n');
    assert.equal(command, `gh pr create --repo maintainer/widgets --base main --head contributor:fix-typo --title 'Fix a typo in the greeting' --body-file ${body}`);
    assert.match(note ?? '', /never posts to the upstream project/);
    assert.equal(result.output.trim().split('\n').length, 2);
  }
  // The only calls are the reads of the fork pull request, and nothing in any of them names the upstream project.
  assert.ok(ghCalls().length > 0);
  for (const call of ghCalls()) {
    assert.equal(call.target, FORK);
    assert.deepEqual(call.args.slice(0, 2), ['pr', 'view']);
    assert.doesNotMatch(JSON.stringify(call), /maintainer/i);
  }
  assert.deepEqual([git(upstreamBare, 'for-each-ref'), git(forkBare, 'for-each-ref')], before);

  const stale = comment(`**Sign-off: accept** at ${'a'.repeat(40)}\n\nold`);
  const reject = comment(`**Sign-off: reject** at ${head}\n\nno`);
  const refusals: [string, object, RegExp][] = [
    ['no sign-off', {}, /must be an accept at the head commit/],
    ['an accept at an older commit', { comments: [stale] }, /must be an accept at the head commit/],
    ['a later reject', { comments: [accept, reject] }, /must be an accept at the head commit/],
    ['a closed pull request', { state: 'CLOSED', comments: [accept] }, /is CLOSED, not open/],
    ['another head', { headRefOid: 'b'.repeat(40), comments: [accept] }, /check out the fork pull request's head/],
  ];
  for (const [name, pull, problem] of refusals) {
    replies(pull, []);
    const result = upstream();
    assert.equal(result.code, 1, name);
    assert.match(result.output, problem, name);
    assert.doesNotMatch(result.output, /gh pr create/, name);
  }
});

test('upstream refuses an empty title or description and leftover template comments, and refuses outside a fork (#21 AC7)', () => {
  const { accept, replies, vsdlc, body, tools } = forkScene();
  replies({ comments: [accept] }, []);
  const empty = join(tools, 'empty.md');
  writeFileSync(empty, '\n');
  const comments = join(tools, 'comments.md');
  writeFileSync(comments, `${BODY}<!-- keep -->\n`);
  const run = (title: string, file: string) => vsdlc('upstream', '--pr', '7', '--title', title, '--body-file', file);
  for (const [result, problem] of [
    [run(' ', body), /the title is empty/],
    [run('Fix', empty), /the description is empty/],
    [run('Fix', comments), /template comments/],
    [run('Fix <!-- x -->', body), /template comments/],
  ] as const) {
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, problem);
    assert.doesNotMatch(result.output, /gh pr create/);
  }

  const own = workingRepo('L2');
  const result = own.vsdlc('upstream', '--pr', '7', '--title', 'Fix', '--body-file', body);
  assert.equal(result.code, 1);
  assert.match(result.output, /is for a fork/);
  assert.deepEqual(own.ghCalls(), []);
});

test('status in a fork stops after an accept, handing over to the human, and says why when a check failed or is running (#21 AC6, #23 AC2)', () => {
  const statusWith = (pull: object = {}) => {
    const base = forkScene();
    const review = { body: 'Read it.\n\n1 findings: 0 blocking, 1 follow-up.', viewerDidAuthor: true, commit: { oid: base.head } };
    base.ghReplies({
      'pr view': { state: 'OPEN', headRefOid: base.head, mergeable: 'MERGEABLE', statusCheckRollup: [], comments: [base.accept], closingIssuesReferences: [], ...pull },
      reviewThreads: [{ data: { repository: { pullRequest: { headRefOid: base.head, baseRefOid: base.head, reviews: { nodes: [review] }, reviewThreads: { nodes: [] } } } } }],
    });
    return base.vsdlc('status', '--pr', '7').output;
  };
  assert.match(statusWith(), /phase: stop\n.*accept at \w{40}: the fork pull request is done; hand the human the command from "vsdlc upstream"/);
  assert.match(statusWith({ statusCheckRollup: [{ conclusion: 'FAILURE' }] }), /phase: stop\n.*a check has not passed/);
  assert.match(statusWith({ statusCheckRollup: [{ conclusion: '', status: 'IN_PROGRESS' }] }), /phase: stop\n.*checks are still running; every check must have passed first, so run this again when they finish/);
});

const PROJECT_OWN = { schema: 1, kind: 'own', mainBranch: 'main', remotes: { origin: UPSTREAM_URL }, verify: 'true', autonomy: 'L2', attribution: true };

/** The project's own manifest, committed in the checkout as a fork of a project that uses the toolkit carries it. */
const carryProjectManifest = (repo: string, manifest: object = PROJECT_OWN) => add(repo, '.vsdlc/repo.json', JSON.stringify(manifest));

test('pr in a fork refuses every way a push could reach the upstream project: a pushurl, pushInsteadOf, insteadOf and a second url (#21 AC3, AC5)', () => {
  const elsewhere = scratch();
  git(elsewhere, 'init', '-q', '--bare');
  const redirects: [string, (repo: string, upstreamBare: string, forkBare: string) => void][] = [
    ['a pushurl', (repo, upstreamBare) => git(repo, 'config', 'remote.origin.pushurl', upstreamBare)],
    ['a pushurl elsewhere', (repo) => git(repo, 'config', 'remote.origin.pushurl', elsewhere)],
    ['pushInsteadOf', (repo, upstreamBare) => git(repo, 'config', `url.${upstreamBare}.pushInsteadOf`, FORK_URL)],
    ['insteadOf', (repo, upstreamBare, forkBare) => {
      git(repo, 'config', '--unset', `url.${forkBare}.insteadOf`);
      git(repo, 'config', '--add', `url.${upstreamBare}.insteadOf`, FORK_URL);
    }],
    ['a second url', (repo, upstreamBare) => {
      git(repo, 'config', '--unset-all', 'remote.origin.url');
      git(repo, 'config', '--add', 'remote.origin.url', upstreamBare);
      git(repo, 'config', '--add', 'remote.origin.url', FORK_URL);
    }],
    ['a second url elsewhere', (repo) => {
      git(repo, 'config', '--unset-all', 'remote.origin.url');
      git(repo, 'config', '--add', 'remote.origin.url', elsewhere);
      git(repo, 'config', '--add', 'remote.origin.url', FORK_URL);
    }],
  ];
  for (const [name, redirect] of redirects) {
    const { repo, forkBare, upstreamBare, tools, vsdlc, ghCalls } = forkRepo();
    assert.equal(vsdlc('ready').code, 0);
    const before = git(upstreamBare, 'for-each-ref');
    redirect(repo, upstreamBare, forkBare);
    const body = join(tools, 'body.md');
    writeFileSync(body, BODY);
    const result = vsdlc('pr', '--title', 'Fix a typo', '--body-file', body, '--execute');
    assert.equal(result.code, 1, `${name}: ${result.output}`);
    assert.match(result.output, /refusing to push/, name);
    assert.equal(git(upstreamBare, 'for-each-ref'), before, name);
    assert.deepEqual(ghCalls(), [], name);
    assert.match(vsdlc('doctor', '--offline').output, /FAIL {2}origin pushes only to the fork/, name);
  }
});

test('a fork of a project that uses the toolkit uses the fork\'s own manifest and pins gh to the fork; without one every command refuses and calls nothing (#21 AC3)', () => {
  const scene = forkScene({}, [], (repo) => carryProjectManifest(repo));
  assert.equal(scene.vsdlc('review', '--pr', '7', '--findings', scene.findings, '--execute').code, 0);
  assert.equal(scene.vsdlc('status', '--pr', '7').code, 0);
  assert.ok(scene.ghCalls().length > 0);
  assert.deepEqual([...new Set(scene.ghCalls().map(({ target }) => target))], [FORK]);

  const bare = forkRepo('true', false);
  carryProjectManifest(bare.repo);
  const attempts = [['ready'], ['pr', '--title', 't', '--body-file', scene.body], ['review', '--pr', '7', '--findings', scene.findings, '--execute'], ['status', '--pr', '7'], ['threads', '--pr', '7'], ['signoff', '--pr', '7', '--verdict', 'accept', '--body-file', scene.file, '--execute'], ['doctor', '--offline']];
  for (const args of attempts) {
    const result = bare.vsdlc(...args);
    assert.equal(result.code, 1, `${args[0]}: ${result.output}`);
    assert.match(result.output, /belongs to the upstream project.*init --fork/, args[0]);
  }
  assert.deepEqual(bare.ghCalls(), []);

  // init --fork accepts the project's own .vsdlc and writes nothing into the checkout; the fork's own is refused.
  const before = git(bare.repo, 'status', '--porcelain', '--ignored');
  assert.equal(bare.vsdlc('init', '--fork', '--verify', 'true', '--execute').code, 0);
  assert.equal(git(bare.repo, 'status', '--porcelain', '--ignored'), before);
  assert.equal(bare.vsdlc('doctor', '--offline').code, 0);
  const mine = forkRepo('true', false);
  carryProjectManifest(mine.repo, { ...PROJECT_OWN, remotes: { origin: FORK_URL } });
  const refused = mine.vsdlc('init', '--fork', '--verify', 'true', '--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /\.vsdlc directory/);
});

test('a manifest under the forks folder must be a fork\'s, and a fork manifest naming one repository twice is refused with no gh call (#21 AC3)', () => {
  const own = forkRepo();
  writeFileSync(own.manifestPath, JSON.stringify({ ...PROJECT_OWN, remotes: { origin: FORK_URL } }));
  const wrongKind = own.vsdlc('status', '--pr', '7');
  assert.equal(wrongKind.code, 1);
  assert.match(wrongKind.output, /is not a fork manifest/);

  const same = forkRepo();
  git(same.repo, 'config', 'remote.origin.url', UPSTREAM_URL);
  writeFileSync(same.manifestPath, JSON.stringify({ ...JSON.parse(readFileSync(same.manifestPath, 'utf8')), remotes: { origin: UPSTREAM_URL, upstream: UPSTREAM_URL } }));
  const findings = join(same.tools, 'findings.json');
  writeFileSync(findings, JSON.stringify({ summary: 's', findings: [] }));
  const refused = same.vsdlc('review', '--pr', '7', '--findings', findings, '--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /are the same repository/);
  assert.deepEqual(same.ghCalls(), []);
  assert.deepEqual(problems({ schema: 1, kind: 'fork', mainBranch: 'main', remotes: { origin: 'git@github.com:Maintainer/Widgets', upstream: UPSTREAM_URL }, verify: 'x', autonomy: 'L1', attribution: false }), ['remotes.origin and remotes.upstream are the same repository']);
});

test('pr --execute in a fork refuses when the fork has no main branch, creating nothing (#21 AC5)', () => {
  const { forkBare, tools, vsdlc, ghCalls } = forkRepo();
  assert.equal(vsdlc('ready').code, 0);
  git(forkBare, 'update-ref', '-d', 'refs/heads/main');
  const body = join(tools, 'body.md');
  writeFileSync(body, BODY);
  const result = vsdlc('pr', '--title', 'Fix a typo', '--body-file', body, '--execute');
  assert.equal(result.code, 1);
  assert.match(result.output, /the fork has no main branch/);
  assert.equal(git(forkBare, 'for-each-ref'), '');
  assert.deepEqual(ghCalls(), []);
});

test('status in a fork never makes QA or UX due, even when the issue is closed and changes what a user sees (#21 AC6)', () => {
  const { head, accept, ghReplies, vsdlc } = forkScene();
  const review = { body: 'Read it.\n\n1 findings: 0 blocking, 1 follow-up.', viewerDidAuthor: true, commit: { oid: head } };
  ghReplies({
    'pr view': { state: 'OPEN', headRefOid: head, mergeable: 'MERGEABLE', statusCheckRollup: [], comments: [accept], closingIssuesReferences: [{ number: 3 }] },
    'issue view': { body: '## Problem\nBlank.\nChanges what a user sees.\n\n## Acceptance criteria\n- **AC1** x\n\n## Out of scope\ny\n', comments: [] },
    reviewThreads: [{ data: { repository: { pullRequest: { headRefOid: head, baseRefOid: head, reviews: { nodes: [review] }, reviewThreads: { nodes: [] } } } } }],
  });
  assert.match(vsdlc('status', '--pr', '7').output, /phase: stop\n.*the fork pull request is done/);
});

test('upstream prints the pull request\'s own branch name for --head, also from a detached HEAD (#21 AC7)', () => {
  const { repo, accept, replies, upstream } = forkScene();
  replies({ comments: [accept] }, []);
  git(repo, 'checkout', '-q', '--detach');
  const result = upstream();
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /--head contributor:fix-typo /);
});

test('init --fork without --main and without upstream/HEAD refuses naming both fixes, and a dry run prints the main branch chosen (#21 AC2)', () => {
  const { repo, home, vsdlc } = forkRepo('true', false);
  git(repo, 'remote', 'set-head', 'upstream', '--delete');
  const refused = vsdlc('init', '--fork', '--verify', 'true', '--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /git remote set-head upstream -a.*--main/);
  assert.deepEqual(readdirSync(home), []);
  assert.match(vsdlc('init', '--fork', '--verify', 'true', '--main', 'trunk').output, /main branch: trunk/);
  git(repo, 'remote', 'set-head', 'upstream', 'main');
  assert.match(vsdlc('init', '--fork', '--verify', 'true').output, /main branch: main/);
});

test('shellQuote quotes an argument that starts with = so zsh does not expand it, and leaves a plain one alone (#21 AC7)', () => {
  assert.equal(shellQuote('=ls'), "'=ls'");
  assert.equal(shellQuote('a=b'), 'a=b');
  assert.equal(shellQuote('--head'), '--head');
});

test('a summary line that starts with a pipe or a footnote definition renders as the text written (#23 AC4)', () => {
  assert.doesNotMatch(safeText('a | b\n| --- | --- |\n| c | d |'), /^\|/m);
  assert.match(safeText('a | b\n| --- | --- |'), /&#124;/);
  assert.doesNotMatch(safeText('Tested it[^1].\n\n[^1]: hidden note'), /^\[/m);
  assert.match(safeText('[^1]: note'), /^&#91;\^1]: note/);
  assert.match(safeText('[link]: http://x'), /^&#91;link]/);
  assert.equal(safeText('see [docs] here'), 'see [docs] here');
});

/** A fork whose branch has one more commit with the given message, ready to be raised. */
function forkWithCommit(message: string) {
  const fork = forkRepo();
  git(fork.repo, 'commit', '-q', '--allow-empty', '-m', message);
  assert.equal(fork.vsdlc('ready').code, 0);
  const body = join(fork.tools, 'body.md');
  writeFileSync(body, BODY);
  return { ...fork, raise: (title = 'Fix a typo') => fork.vsdlc('pr', '--title', title, '--body-file', body) };
}

test('pr in a fork refuses anything that would reach the upstream project, wherever it sits, code spans and fences included (#21 AC5)', () => {
  const { tools, vsdlc, ghCalls } = forkRepo();
  assert.equal(vsdlc('ready').code, 0);
  const body = join(tools, 'body.md');
  const raise = (title: string, text: string) => {
    writeFileSync(body, text);
    return vsdlc('pr', '--title', title, '--body-file', body);
  };
  const refused: [title: string, text: string, problem: RegExp][] = [
    ['Fix a typo', `${BODY}Thanks @maintainer for the review.\n`, /@ followed by a name/],
    ['Fix a typo for @maintainer', BODY, /@ followed by a name/],
    ['Fix a typo', `${BODY}See \`@decorator\` here.\n`, /reword it without the @/],
    ['Fix a typo', `${BODY}\`\`\`\n@code\n\`\`\`\n`, /@ followed by a name/],
    ['Fix a typo', `${BODY}~~~\n@code\n~~~\n`, /@ followed by a name/],
    ['Fix a typo', `${BODY}A \\\` thanks @maintainer \\\` here.\n`, /@ followed by a name/],
    ['Fix a typo', `${BODY}Run \`npm test.\n\nThanks @maintainer\n\nand \` done\n`, /@ followed by a name/],
    ['Fix a typo', `${BODY}Thanks a -@octocat.\n`, /@ followed by a name/],
    ['Fix a typo', `${BODY}Thanks a .@octocat.\n`, /@ followed by a name/],
    ['Fix a typo', `${BODY}Thanks (+@octocat).\n`, /@ followed by a name/],
    ['Fix a typo', `${BODY}See https://github.com/Maintainer/Widgets/issues/12.\n`, /links to the upstream project/],
    ['Fix a typo', `${BODY}See https://www.GitHub.com/maintainer/widgets/pull/3.\n`, /links to the upstream project/],
    ['Fix a typo', `${BODY}See \`https://github.com/maintainer/widgets/pulls\`.\n`, /links to the upstream project/],
    ['Fix a typo', `${BODY}See github.com/maintainer/widgets/commit/abcdef1.\n`, /links to the upstream project/],
    ['Fix a typo', `${BODY}See github.com/maintainer/widgets/discussions/4.\n`, /links to the upstream project/],
    ['Fix a typo', `${BODY}Same as Maintainer/Widgets#12.\n`, /owner\/repo#n/],
    ['Fix a typo', `${BODY}Same as maintainer/widgets@abcdef1.\n`, /owner\/repo#n or owner\/repo@sha/],
    ['Fix maintainer/widgets#3', BODY, /the title has an owner\/repo#n/],
  ];
  for (const [title, text, problem] of refused) {
    const result = raise(title, text);
    assert.equal(result.code, 1, text);
    assert.match(result.output, problem, text);
  }
  const fine = raise('Fix a typo', `${BODY}Closes upstream issue 12, see src/a.ts#12, mail a@b.example, user@example.com, first.last@example.com, C# and a-b+c@d.example.\n\n~~~\ncode\n~~~\n`);
  assert.equal(fine.code, 0, fine.output);
  assert.deepEqual(ghCalls(), []);
});

test('pr in a fork refuses a commit message that links, references or numbers an upstream issue, and takes "upstream issue <n>" (#21 AC5)', () => {
  for (const [message, problem] of [
    ['fix: typo\n\nFixes maintainer/widgets#12', /owner\/repo#n/],
    ['fix: typo\n\nFixes https://github.com/maintainer/widgets/issues/12', /links to the upstream project/],
    ['fix: typo\n\nSee maintainer/widgets@abcdef1', /owner\/repo@sha/],
    ['fix: typo (#12)', /bare #<number>/],
    ['fix: typo\n\nThanks @maintainer', /@ followed by a name/],
    ['fix: typo\n\nCloses #12', /upstream issue <number>/],
  ] as const) {
    const result = forkWithCommit(message).raise();
    assert.equal(result.code, 1, message);
    assert.match(result.output, new RegExp(`commit message "${message.split('\n')[0]?.replace(/[()#]/g, '.')}`), message);
    assert.match(result.output, problem, message);
  }
  const fine = forkWithCommit('fix: typo\n\nFixes upstream issue 12; see src/a.ts#12.\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nSigned-off-by: N <a@b.c>').raise();
  assert.equal(fine.code, 0, fine.output);
  // A commit already in the project's main branch is not the branch's own.
  const old = forkRepo();
  assert.equal(old.vsdlc('ready').code, 0);
  assert.equal(git(old.repo, 'log', '--format=%s', 'upstream/main..HEAD'), 'chore: typo.txt');
});

test('review, reply and signoff in a fork refuse an upstream reference or an @ in what they would post, and call GitHub not at all (#21 AC5)', () => {
  const scene = forkScene({}, [blockingThread()]);
  const text = join(scene.tools, 'bad.md');
  const withFinding = (field: 'summary' | 'rule' | 'evidence' | 'suggestion' | 'path', value: string) => {
    const file = join(scene.tools, `findings-${field}.json`);
    const finding = { path: 'typo.txt', line: 1, severity: 'Low', kind: 'quality', rule: 'coding 3', evidence: 'seen' };
    writeFileSync(file, JSON.stringify(field === 'summary' ? { summary: value, findings: [finding] } : { summary: 's', findings: [{ ...finding, [field]: value }] }));
    return file;
  };
  const bad = ['See maintainer/widgets#12', 'Same as MAINTAINER/Widgets@abcdef1', 'https://github.com/maintainer/widgets/pull/3', 'Ask @maintainer', 'Ask `@maintainer`'];
  for (const value of bad) {
    writeFileSync(text, value);
    for (const result of [
      scene.vsdlc('reply', '--pr', '7', '--thread', 'T1', '--disputed', '--body-file', text, '--execute'),
      scene.vsdlc('signoff', '--pr', '7', '--verdict', 'reject', '--body-file', text, '--execute'),
      ...(['summary', 'rule', 'evidence', 'suggestion'] as const).map((field) => scene.vsdlc('review', '--pr', '7', '--findings', withFinding(field, value), '--execute')),
    ]) {
      assert.equal(result.code, 1, `${value}: ${result.output}`);
      assert.match(result.output, /cannot (reply|sign off|post): the /, value);
    }
  }
  assert.deepEqual(scene.ghCalls(), []);
  // The same words reworded go through.
  writeFileSync(text, 'See upstream issue 12; the maintainer asked.');
  assert.equal(scene.vsdlc('reply', '--pr', '7', '--thread', 'T1', '--disputed', '--body-file', text).code, 0);
});

test('reply --file in a fork applies the upstream text check to each reply and sends nothing when one fails', () => {
  const scene = forkScene({}, [blockingThread()]);
  const file = join(scene.tools, 'answers.json');
  const reply = (text: string) => {
    writeFileSync(file, JSON.stringify([{ thread: 'T1', outcome: 'disputed', text: 'Fine as it is.' }, { thread: 'T2', outcome: 'disputed', text }]));
    return scene.vsdlc('reply', '--pr', '7', '--file', file, '--execute');
  };
  const refused = reply('Ask @maintainer');
  assert.equal(refused.code, 1, refused.output);
  assert.match(refused.output, /cannot reply: the reply 2 has an @/);
  assert.deepEqual(scene.ghCalls(), []);
});

test('origin that is the upstream written another way is refused: a .git suffix, a file:// prefix, or a different case (AC8)', () => {
  const repo = scratch();
  const upstream = scratch();
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'remote', 'add', 'upstream', upstream);
  const setOrigin = (url: string) => {
    git(repo, 'config', '--replace-all', 'remote.origin.url', url);
  };
  git(repo, 'remote', 'add', 'origin', upstream);
  const other = scratch();
  setOrigin(other);
  assert.equal(originPushProblem(repo, FORK_URL, UPSTREAM_URL), undefined);
  for (const [name, origin, project] of [
    ['a .git suffix on the upstream', upstream, `${upstream}.git`],
    ['a .git suffix on origin', `${upstream}.git`, upstream],
    ['a file:// prefix', `file://${upstream}`, upstream],
    ['a case-only difference', upstream.toUpperCase(), upstream],
  ] as const) {
    git(repo, 'config', '--replace-all', 'remote.upstream.url', project);
    setOrigin(origin);
    assert.match(originPushProblem(repo, FORK_URL, UPSTREAM_URL) ?? '', /is the upstream project/, name);
  }
});

test('review in a fork posts a finding on a path with an @ in it, such as a scoped package (#21 AC5)', () => {
  const scene = forkScene();
  scene.ghReplies({
    'pr view': { state: 'OPEN', headRefOid: scene.head },
    'pulls/7/files': [[{ filename: 'packages/@babel/core/x.ts', patch: '@@ -0,0 +1 @@\n+fixed' }]],
    'pulls/7/reviews': { html_url: 'https://example.test/review/1' },
  });
  const file = join(scene.tools, 'scoped.json');
  writeFileSync(file, JSON.stringify({ summary: 'Read it all.', findings: [{ path: 'packages/@babel/core/x.ts', line: 1, severity: 'Low', kind: 'quality', rule: 'coding 3', evidence: 'seen' }] }));
  const result = scene.vsdlc('review', '--pr', '7', '--findings', file, '--execute');
  assert.equal(result.code, 0, result.output);
  assert.ok(scene.ghCalls().some(({ args }) => args.join(' ').includes('pulls/7/reviews')));
});

test('init --fork, doctor and every command refuse a fork checkout whose project manifest names no usable origin, and call GitHub not at all (#21 AC3)', () => {
  const projects: [string, object][] = [
    ['no origin recorded', { ...PROJECT_OWN, remotes: {} }],
    ['a GitLab origin', { ...PROJECT_OWN, remotes: { origin: 'https://gitlab.com/maintainer/widgets.git' } }],
    ['an SSH host alias of the project', { ...PROJECT_OWN, remotes: { origin: 'git@github-work:maintainer/widgets.git' } }],
  ];
  for (const [name, manifest] of projects) {
    const bare = forkRepo('true', false);
    carryProjectManifest(bare.repo, manifest);
    const files = join(bare.tools, 'files');
    mkdirSync(files);
    const text = join(files, 'text.md');
    const json = join(files, 'findings.json');
    writeFileSync(text, BODY);
    writeFileSync(json, JSON.stringify({ summary: 's', findings: [] }));
    for (const args of [['ready'], ['pr', '--title', 't', '--body-file', text], ['review', '--pr', '7', '--findings', json, '--execute'], ['status', '--pr', '7'], ['threads', '--pr', '7'], ['reply', '--pr', '7', '--thread', 'T', '--fixed', 'abc', '--body-file', text, '--execute'], ['signoff', '--pr', '7', '--verdict', 'accept', '--body-file', text, '--execute'], ['merge', '--pr', '7', '--message-file', text, '--execute'], ['upstream', '--pr', '7', '--title', 't', '--body-file', text], ['sync', '--execute'], ['doctor', '--offline']]) {
      const result = bare.vsdlc(...args);
      assert.equal(result.code, 1, `${name}: ${args[0]}: ${result.output}`);
      assert.match(result.output, /(manifest|cannot create): .*init --fork/, `${name}: ${args[0]}`);
    }
    assert.deepEqual(bare.ghCalls(), [], name);
    // With the fork's own manifest, the same checkout works and gh is pinned to the fork.
    assert.equal(bare.vsdlc('init', '--fork', '--verify', 'true', '--execute').code, 0, name);
    assert.equal(bare.vsdlc('status', '--pr', '7').code, 1);
    assert.deepEqual([...new Set(bare.ghCalls().map(({ target }) => target))], [FORK], name);
  }
});

test('an own repository\'s manifest needs an origin that gh can be pinned to, and says how to record it (#21 AC3)', () => {
  const cases: [string, object, RegExp][] = [
    ['no origin recorded', { remotes: {} }, /records no origin.*set remotes\.origin in it to this checkout's origin as a github\.com URL/],
    ['a GitLab origin', { remotes: { origin: 'https://gitlab.com/me/own.git' } }, /not a github\.com repository.*set remotes\.origin in it/],
    ['an SSH host alias', { remotes: { origin: 'git@github-work:me/own.git' } }, /not a github\.com repository/],
    ['another repository', { remotes: { origin: 'https://github.com/me/other.git' } }, /names me\/other as the origin/],
  ];
  for (const [name, change, problem] of cases) {
    const own = workingRepo('L2');
    const path = join(own.repo, '.vsdlc/repo.json');
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), ...change }));
    own.ghReplies({ 'pr view': { state: 'MERGED', headRefOid: 'a'.repeat(40), comments: [], statusCheckRollup: [] } });
    for (const args of [['status', '--pr', '7'], ['doctor', '--offline'], ['sync', '--execute'], ['ready']]) {
      const result = own.vsdlc(...args);
      assert.equal(result.code, 1, `${name}: ${args[0]}: ${result.output}`);
      assert.match(result.output, problem, `${name}: ${args[0]}`);
    }
    assert.deepEqual(own.ghCalls(), [], name);
  }
});

test('a manifest with no origin is usable only in a repository with no remotes at all, and then gh is not pinned (#21 AC3)', () => {
  const own = workingRepo('L2');
  const path = join(own.repo, '.vsdlc/repo.json');
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), remotes: {} }));
  git(own.repo, 'remote', 'remove', 'origin');
  own.ghReplies({ 'pr view': { state: 'MERGED', headRefOid: 'a'.repeat(40), comments: [], statusCheckRollup: [] } });
  assert.equal(own.vsdlc('status', '--pr', '7').code, 0);
  assert.deepEqual(own.ghCalls().map(({ target }) => target), [undefined]);
  git(own.repo, 'remote', 'add', 'upstream', UPSTREAM_URL);
  assert.match(own.vsdlc('status', '--pr', '7').output, /records no origin/);
  assert.equal(own.ghCalls().length, 1);
  // A remote of any other name counts too: the exception is for a checkout with no remotes at all.
  git(own.repo, 'remote', 'remove', 'upstream');
  git(own.repo, 'remote', 'add', 'project', UPSTREAM_URL);
  assert.match(own.vsdlc('status', '--pr', '7').output, /records no origin/);
  assert.equal(own.ghCalls().length, 1);
});

test('an ambient GH_REPO never reaches gh: not in a fork, not in an own repository, and not when nothing is pinned (#21 AC3)', () => {
  const ambient = { GH_REPO: 'maintainer/widgets', GH_HOST: 'ghe.example.test' };
  const fork = forkScene();
  assert.equal(fork.vsdlcWith(ambient, 'status', '--pr', '7').code, 0);
  const own = workingRepo('L2');
  own.ghReplies({ 'pr view': { state: 'MERGED', headRefOid: 'a'.repeat(40), comments: [], statusCheckRollup: [] } });
  assert.equal(own.vsdlcWith(ambient, 'status', '--pr', '7').code, 0);
  const none = workingRepo('L2');
  const path = join(none.repo, '.vsdlc/repo.json');
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), remotes: {} }));
  git(none.repo, 'remote', 'remove', 'origin');
  none.ghReplies({ 'pr view': { state: 'MERGED', headRefOid: 'a'.repeat(40), comments: [], statusCheckRollup: [] } });
  assert.equal(none.vsdlcWith(ambient, 'status', '--pr', '7').code, 0);
  assert.ok(fork.ghCalls().length > 0);
  assert.deepEqual([...new Set(fork.ghCalls().map(({ target }) => target))], [FORK]);
  assert.deepEqual(own.ghCalls().map(({ target }) => target), ['github.com/me/own']);
  assert.deepEqual(none.ghCalls().map(({ target }) => target), [undefined]);
  // Nor does an ambient GH_HOST, which could redirect a pinned repository to another host.
  for (const calls of [fork.ghCalls(), own.ghCalls(), none.ghCalls()]) assert.deepEqual(calls.filter(({ host }) => host !== undefined), []);
});

test('an own repository whose origin is spelled another way than its manifest records it still works: insteadOf shorthand and an SSH host alias (#21 AC3)', () => {
  const spellings: [string, (repo: string) => void][] = [
    ['gh: shorthand', (repo) => {
      git(repo, 'config', 'url.https://github.com/.insteadOf', 'gh:');
      git(repo, 'remote', 'set-url', 'origin', 'gh:me/own');
    }],
    ['an alias that only the rewrite resolves', (repo) => {
      git(repo, 'config', 'url.https://github.com/me/own.git.insteadOf', 'own-alias');
      git(repo, 'remote', 'set-url', 'origin', 'own-alias');
    }],
    ['an SSH host alias', (repo) => git(repo, 'remote', 'set-url', 'origin', 'git@github-work:Me/Own.git')],
    ['an ssh:// URL with a port', (repo) => git(repo, 'remote', 'set-url', 'origin', 'ssh://git@github.com:22/me/own')],
  ];
  for (const [name, spell] of spellings) {
    const own = workingRepo('L2');
    git(own.repo, 'config', '--unset-all', `url.${own.origin}.insteadOf`);
    spell(own.repo);
    own.ghReplies({ 'pr view': { state: 'MERGED', headRefOid: 'a'.repeat(40), comments: [], statusCheckRollup: [] } });
    const doctor = own.vsdlc('doctor', '--offline');
    assert.match(doctor.output, /ok {4}manifest/, `${name}: ${doctor.output}`);
    assert.equal(own.vsdlc('status', '--pr', '7').code, 0, name);
    assert.deepEqual(own.ghCalls().map(({ target }) => target), ['github.com/me/own'], name);
  }
});

test('origin may not push to any spelling of the upstream project: scp, userinfo, ssh://, host alias, case, slash and .git (#21 AC3, AC5)', () => {
  const spellings = [
    'git@github.com:maintainer/widgets.git',
    'git@github.com:maintainer/widgets',
    'https://x@github.com/maintainer/widgets',
    'https://user:pw@github.com/maintainer/widgets.git',
    'ssh://git@github.com/maintainer/widgets',
    'ssh://git@github.com:22/maintainer/widgets.git',
    'git@github-work:maintainer/widgets.git',
    'HTTPS://GitHub.com/Maintainer/Widgets.GIT',
    'https://github.com/maintainer/widgets/',
    'https://github.com/maintainer/widgets.git/',
    'https://github.com/maintainer/widgets/z/..',
    'https://github.com/maintaine%72/widgets',
    'git@github.com:maintaine%72/widgets',
    'git@github.com:maintainer/widgets/..',
    'https://github.com/maintainer/widgets/extra',
    'https://github.com/maintainer/widgets/contributor/widgets',
    'git@github.com:maintainer/../contributor/widgets',
  ];
  for (const spelling of spellings) {
    const { repo, upstreamBare, tools, vsdlc, ghCalls } = forkRepo();
    assert.equal(vsdlc('ready').code, 0);
    const before = git(upstreamBare, 'for-each-ref');
    git(repo, 'config', `url.${spelling}.pushInsteadOf`, FORK_URL);
    const body = join(tools, 'body.md');
    writeFileSync(body, BODY);
    const result = vsdlc('pr', '--title', 'Fix a typo', '--body-file', body, '--execute');
    assert.equal(result.code, 1, `${spelling}: ${result.output}`);
    assert.match(result.output, /refusing to push: a push to origin would go to .*which is (?:the upstream project|not the fork)/, spelling);
    assert.equal(git(upstreamBare, 'for-each-ref'), before, spelling);
    assert.deepEqual(ghCalls(), [], spelling);
    assert.match(vsdlc('doctor', '--offline').output, /FAIL {2}origin pushes only to the fork/, spelling);
  }
  // The fork itself, spelled another way, is fine.
  const { repo, vsdlc } = forkRepo();
  git(repo, 'config', 'url.git@github.com:Contributor/Widgets.git.pushInsteadOf', FORK_URL);
  assert.match(vsdlc('doctor', '--offline').output, /ok {4}origin pushes only to the fork/);
});

test('sync refuses in a fork and with a foreign in-tree manifest, leaving the project\'s .vsdlc as it was (#21 AC3)', () => {
  const bare = forkRepo('true', false);
  carryProjectManifest(bare.repo);
  const standards = join(bare.repo, '.vsdlc/standards/coding.md');
  mkdirSync(dirname(standards), { recursive: true });
  writeFileSync(standards, 'the project\'s own\n');
  git(bare.repo, 'add', '-A');
  git(bare.repo, 'commit', '-q', '-m', 'chore: project standards');
  const refused = bare.vsdlc('sync', '--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /manifest: .*init --fork/);
  assert.equal(readFileSync(standards, 'utf8'), 'the project\'s own\n');
  assert.equal(git(bare.repo, 'status', '--porcelain'), '');

  assert.equal(bare.vsdlc('init', '--fork', '--verify', 'true', '--execute').code, 0);
  const inFork = bare.vsdlc('sync', '--execute');
  assert.equal(inFork.code, 1);
  assert.match(inFork.output, /cannot: a fork has no standards/);
  assert.equal(readFileSync(standards, 'utf8'), 'the project\'s own\n');
  assert.equal(git(bare.repo, 'status', '--porcelain'), '');
});

test('every command except init loads the manifest before acting, so none acts in a checkout whose manifest is not its own (#21 AC3)', () => {
  const bare = forkRepo('true', false);
  carryProjectManifest(bare.repo);
  const dir = join(bare.tools, 'audit');
  mkdirSync(dir);
  const [text, findings, qa, issue, uxReport] = ['text.md', 'findings.json', 'qa.json', 'issue.md', 'ux.json'].map((name) => join(dir, name)) as [string, string, string, string, string];
  writeFileSync(text, BODY);
  writeFileSync(findings, JSON.stringify({ summary: 's', findings: [] }));
  const areas = ['input', 'navigation', 'access', 'failure', 'layout', 'regression'].map((area) => ({ area, result: 'ok', notes: 'tried it' }));
  writeFileSync(qa, JSON.stringify({ summary: 's', tested: 't', results: [{ criterion: 'AC1', result: 'pass', evidence: 'e' }], explored: areas }));
  writeFileSync(uxReport, JSON.stringify({ summary: 's', looked: 'http://localhost:3000 at 375px and 1280px, commit under test', areas: ['layout', 'consistency', 'states', 'responsive', 'accessibility', 'wording'].map((area) => ({ area, result: 'ok', notes: 'looked at it' })) }));
  writeFileSync(issue, '## Problem\np\n\n## Acceptance criteria\n- **AC1** a\n\n## Out of scope\nnone\n');
  const commands = [
    ['sync', '--execute'],
    ['doctor', '--offline'],
    ['issue', '--title', 'A problem', '--body-file', issue, '--execute'],
    ['ready'],
    ['pr', '--title', 't', '--body-file', text, '--execute'],
    ['review', '--pr', '7', '--findings', findings, '--execute'],
    ['qa', '--pr', '7', '--report', qa, '--execute'],
    ['ux', '--issue', '3', '--not-needed', 'no screens', '--execute'],
    ['ux', '--pr', '7', '--report', uxReport, '--execute'],
    ['status', '--pr', '7'],
    ['threads', '--pr', '7'],
    ['reply', '--pr', '7', '--thread', 'T', '--disputed', '--body-file', text, '--execute'],
    ['signoff', '--pr', '7', '--verdict', 'accept', '--body-file', text, '--execute'],
    ['upstream', '--pr', '7', '--title', 't', '--body-file', text],
    ['merge', '--pr', '7', '--message-file', text, '--execute'],
  ];
  const before = git(bare.repo, 'status', '--porcelain', '--ignored');
  for (const args of commands) {
    const result = bare.vsdlc(...args);
    assert.equal(result.code, 1, `${args.join(' ')}: ${result.output}`);
    assert.match(result.output, /(manifest|cannot create): .*init --fork/, args.join(' '));
  }
  assert.deepEqual(bare.ghCalls(), []);
  assert.equal(git(bare.repo, 'status', '--porcelain', '--ignored'), before);
});

test('upstream takes the upstream description as the human will post it: it links the issue the project\'s way and may mention people (#21 AC7)', () => {
  const { accept, replies, upstream, body } = forkScene();
  replies({ comments: [accept] }, []);
  writeFileSync(body, 'Fixes a typo in the greeting.\n\nCloses #12\n\nThanks @maintainer, see maintainer/widgets#3.\n');
  const result = upstream();
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /gh pr create --repo maintainer\/widgets/);
});

test('upstream prints a message and exits 1 when gh answers with an empty pull request, instead of crashing', () => {
  const { ghReplies, upstream } = forkScene();
  ghReplies({ 'pr view': {} });
  const result = upstream();
  assert.equal(result.code, 1);
  assert.match(result.output, /gh answered with an empty or malformed pull request for 7/);
  assert.doesNotMatch(result.output, /Cannot read properties/);
});

test('in a fork no QA or UX is ever due, even for one closing issue that changes what a user sees: the track is light (#31)', () => {
  const base = forkScene();
  base.ghReplies({
    'pr view': { state: 'OPEN', headRefOid: base.head, mergeable: 'MERGEABLE', statusCheckRollup: [], comments: [], closingIssuesReferences: [{ number: 3 }] },
    'issue view': { body: '## Problem\nThe page is blank.\nChanges what a user sees.\n\n## Acceptance criteria\n- **AC1** It greets.\n\n## Out of scope\nNothing.\n', comments: [] },
    reviewThreads: [{ data: { repository: { pullRequest: { headRefOid: base.head, baseRefOid: base.head, reviews: { nodes: [] }, reviewThreads: { nodes: [] } } } } }],
  });
  assert.match(base.vsdlc('status', '--pr', '7').output, /^phase: review\n.*\ntrack: light\n$/);
});
