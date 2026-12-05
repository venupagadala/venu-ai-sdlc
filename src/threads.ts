import { gh, isText, readText, run } from './files.js';
import { dryRunOrRefused } from './manifest.js';
import { state } from './ready.js';
import { refusedUpstreamVisible } from './visible.js';

// $endCursor and pageInfo are what `gh api graphql --paginate` follows to fetch every page of threads.
const QUERY = `query($owner: String!, $name: String!, $pr: Int!, $endCursor: String) {
  repository(owner: $owner, name: $name) { pullRequest(number: $pr) {
    headRefOid baseRefOid
    reviews(last: 100) { nodes { body viewerDidAuthor commit { oid } } }
    reviewThreads(first: 100, after: $endCursor) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id isResolved path line originalLine
        comments(first: 100) { nodes { body viewerDidAuthor author { login } } }
      }
    }
  } }
}`;
const REPLY = `mutation($thread: ID!, $body: String!) {
  addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $thread, body: $body }) { comment { url } }
}`;
const RESOLVE = `mutation($thread: ID!) { resolveReviewThread(input: { threadId: $thread }) { thread { isResolved } } }`;

export interface Thread {
  id: string;
  resolved: boolean;
  place: string;
  /**
   * Holds the merge while open. Only a thread this account opened through `vsdlc review` as a follow-up does not;
   * anyone else's comment counts, whatever it says.
   */
  blocking: boolean;
  comments: { author: string; body: string; mine: boolean }[];
}

/** True once the signed-in account has replied "Disputed" to the thread's finding. */
export const isDisputed = (thread: Thread): boolean => thread.comments.slice(1).some((comment) => comment.mine && comment.body.startsWith('**Disputed.**'));

/** True once the signed-in account has replied. Anyone can comment, so another account's reply answers nothing. */
export const isAnswered = (thread: Thread): boolean => thread.comments.slice(1).some((comment) => comment.mine);

const graphql = (repo: string, query: string, fields: string[]): unknown =>
  gh(repo, ['api', 'graphql', '-f', `query=${query}`, ...fields.flatMap((field) => ['-f', field])]);

/** A review as GitHub records it: every thread reply is one too. `commit` is what the review covered, if GitHub still has it. */
export interface Review {
  body: string;
  mine: boolean;
  commit: string | undefined;
}

/** A pull request's head and base commits, its latest 100 reviews, and all of its review threads. */
export function fetchThreads(repo: string, pr: number): { head: string; base: string; reviews: Review[]; threads: Thread[] } {
  // -F, not -f: gh fills {owner} and {repo} from the checkout and sends the number as a number.
  const pages = gh(repo, ['api', 'graphql', '--paginate', '--slurp', '-f', `query=${QUERY}`, '-F', 'owner={owner}', '-F', 'name={repo}', '-F', `pr=${pr}`]) as {
    data: { repository: { pullRequest: { headRefOid: string; baseRefOid: string; reviews: { nodes: RawReview[] }; reviewThreads: { nodes: RawThread[] } } } };
  }[];
  const pulls = pages.map((page) => page.data.repository.pullRequest);
  const [first] = pulls;
  if (!first) throw new Error(`GitHub returned nothing for pull request ${pr}`);
  return {
    head: first.headRefOid,
    base: first.baseRefOid,
    reviews: first.reviews.nodes.map((review) => ({ body: review.body, mine: review.viewerDidAuthor, commit: review.commit?.oid })),
    threads: pulls
      .flatMap((pull) => pull.reviewThreads.nodes)
      .map((node) => ({
        id: node.id,
        resolved: node.isResolved,
        place: `${node.path}:${node.line ?? node.originalLine}`,
        blocking: !(node.comments.nodes[0]?.viewerDidAuthor && /^\*\*\w+ · follow-up\*\*/.test(node.comments.nodes[0].body)),
        comments: node.comments.nodes.map((comment) => ({ author: comment.author?.login ?? 'unknown', body: comment.body, mine: comment.viewerDidAuthor })),
      })),
  };
}

interface RawReview {
  body: string;
  viewerDidAuthor: boolean;
  commit: { oid: string } | null;
}

interface RawThread {
  id: string;
  isResolved: boolean;
  path: string;
  line: number | null;
  originalLine: number | null;
  comments: { nodes: { body: string; viewerDidAuthor: boolean; author: { login: string } | null }[] };
}

export const pullNumber = (value: string | undefined): number | undefined => {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : undefined;
};

/** List a pull request's review threads. Exits 1 while one still holds the merge or has no reply. */
export function threads(repo: string, options: { pr?: string }): number {
  const number = pullNumber(options.pr);
  if (number === undefined) {
    console.error('give --pr <number>');
    return 2;
  }
  if (!state(repo)) return 1;
  try {
    const all = fetchThreads(repo, number).threads;
    for (const thread of all) {
      console.log(`${thread.id}  ${thread.resolved ? 'resolved' : 'open'}  ${thread.blocking ? 'blocking' : 'follow-up'}  ${thread.place}  (${thread.comments.length - 1} replies)`);
      if (thread.resolved) continue;
      for (const comment of thread.comments) console.log(`    ${comment.author}:\n${comment.body.replace(/^/gm, '      ')}`);
    }
    const open = all.filter((thread) => !thread.resolved);
    const holding = open.filter((thread) => thread.blocking).length;
    const unanswered = open.filter((thread) => !isAnswered(thread)).length;
    console.log(`${all.length} threads: ${open.length} open, ${holding} holding the merge, ${unanswered} with no reply`);
    return holding + unanswered === 0 ? 0 : 1;
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
}

export interface ReplyOptions {
  pr?: string;
  thread?: string;
  fixed?: string;
  disputed?: boolean;
  deferred?: string;
  overruled?: boolean;
  'body-file'?: string;
  execute?: boolean;
}

/** How a reply opens and whether it closes the thread, or the reason the disposition is not allowed. */
function disposition(repo: string, options: ReplyOptions, thread: Thread, head: string, base: string): { opening: string; resolve: boolean } | string {
  if (options.fixed !== undefined) {
    const sha = run('git', ['rev-parse', '--verify', '--quiet', `${options.fixed}^{commit}`], repo);
    // The pull request's own commits are those reachable from its head but not its base. If either commit is
    // missing locally the listing fails and the fix is refused.
    const onPullRequest = sha !== undefined && (run('git', ['rev-list', `${base}..${head}`], repo)?.split('\n').includes(sha) ?? false);
    return onPullRequest
      ? { opening: `**Fixed** in ${sha}.`, resolve: true }
      : `${options.fixed} is not one of the pull request's own commits (GitHub reports its head as ${head.slice(0, 7)}); push the fix, fetch the base, and allow a few seconds for GitHub to see the push`;
  }
  if (options.deferred !== undefined) {
    const issue = pullNumber(options.deferred);
    if (thread.blocking) return 'this thread holds the merge and cannot be deferred; fix it or dispute it';
    if (issue === undefined || (gh(repo, ['issue', 'view', String(issue), '--json', 'state']) as { state: string }).state !== 'OPEN') {
      return `--deferred needs the number of an open issue that carries the follow-up`;
    }
    return { opening: `**Deferred** to #${issue}.`, resolve: true };
  }
  if (options.overruled) {
    // The adjudicator's ruling that a disputed finding does not stand. It closes the thread, so it needs a dispute
    // to rule on, and the thread must be a finding this account posted: a person's comment is theirs to close.
    return thread.comments[0]?.mine && isDisputed(thread)
      ? { opening: '**Finding overruled.**', resolve: true }
      : 'only a finding this account posted and then disputed can be overruled';
  }
  return { opening: '**Disputed.**', resolve: false };
}

/** Answer one review thread as fixed, disputed or deferred, with the evidence each requires. */
export function reply(repo: string, options: ReplyOptions): number {
  const number = pullNumber(options.pr);
  const body = readText(options['body-file'] ?? '');
  const chosen = [options.fixed !== undefined, options.disputed === true, options.deferred !== undefined, options.overruled === true].filter(Boolean).length;
  if (number === undefined || !options.thread || !isText(body) || chosen !== 1) {
    console.error('give --pr <number>, --thread <id>, --body-file <path>, and exactly one of --fixed <commit>, --disputed, --deferred <issue>, --overruled');
    return 2;
  }
  const current = state(repo);
  if (!current) return 1;
  if (refusedUpstreamVisible(current.manifest, 'reply', { 'reply': body })) return 1;

  try {
    const { head, base, threads: all } = fetchThreads(repo, number);
    const thread = all.find((candidate) => candidate.id === options.thread && !candidate.resolved);
    const outcome = thread ? disposition(repo, options, thread, head, base) : `pull request ${number} has no open thread ${options.thread}`;
    if (typeof outcome === 'string') {
      console.error(`cannot reply: ${outcome}`);
      return 1;
    }
    const text = `${outcome.opening}\n\n${body.trim()}`;
    console.log(`reply on ${thread?.place}${outcome.resolve ? ', then resolve' : ', left open'}:\n${text}`);
    const stop = dryRunOrRefused(current.manifest, options.execute);
    if (stop !== undefined) return stop;

    const fields = [`thread=${options.thread}`];
    graphql(repo, REPLY, [...fields, `body=${text}`]);
    if (outcome.resolve) graphql(repo, RESOLVE, fields);
    return 0;
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
}
