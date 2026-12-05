import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { shellQuote } from './pr.js';
import { problems } from './manifest.js';
import { safeText } from './report.js';
import { FORK_URL, UPSTREAM_URL, commit, forkRepo, git, scratch, workingRepo } from './testing.js';

const FORK = 'contributor/widgets';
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
  own.ghReplies({ 'pr view': { state: 'MERGED' } });
  own.vsdlc('status', '--pr', '7');
  assert.deepEqual(own.ghCalls().map(({ target }) => target), ['me/own']);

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

test('pr in a fork refuses an @mention, a link to the project\'s issues or pull requests and an owner/repo#n reference, but takes a mention in a code span (#21 AC5)', () => {
  const { tools, vsdlc } = forkRepo();
  assert.equal(vsdlc('ready').code, 0);
  const body = join(tools, 'body.md');
  const raise = (title: string, text: string) => {
    writeFileSync(body, text);
    return vsdlc('pr', '--title', title, '--body-file', body);
  };
  for (const [title, text, problem] of [
    ['Fix a typo', `${BODY}Thanks @maintainer for the review.\n`, /@mention/],
    ['Fix a typo for @maintainer', BODY, /@mention/],
    ['Fix a typo', `${BODY}See https://github.com/Maintainer/Widgets/issues/12.\n`, /links to the upstream project/],
    ['Fix a typo', `${BODY}See https://github.com/maintainer/widgets/pull/3.\n`, /links to the upstream project/],
    ['Fix a typo', `${BODY}Same as maintainer/widgets#12.\n`, /owner\/repo#n/],
  ] as const) {
    const refused = raise(title, text);
    assert.equal(refused.code, 1, text);
    assert.match(refused.output, problem, text);
  }
  const fine = raise('Fix a typo', `${BODY}Closes upstream issue 12, see \`@decorator\` and mail a@b.example.\n\n\`\`\`\n@code\n\`\`\`\n`);
  assert.equal(fine.code, 0, fine.output);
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
