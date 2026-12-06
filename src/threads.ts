import { gh, isObject, isText, readText, run, shortSha } from './files.js';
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
export function threads(repo: string, options: { pr?: string; full?: boolean }): number {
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
      if (thread.resolved && !options.full) continue;
      // With --full the account is named, so a reader can tell our "fixed" reply from someone else's comment.
      for (const comment of thread.comments) {
        const who = options.full ? `${comment.author} (${comment.mine ? 'this account' : 'other'})` : comment.author;
        console.log(`    ${who}:\n${comment.body.replace(/^/gm, '      ')}`);
      }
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
      : `${options.fixed} is not one of the pull request's own commits (GitHub reports its head as ${shortSha(head)}); push the fix, fetch the base, and allow a few seconds for GitHub to see the push`;
  }
  if (options.deferred !== undefined) {
    const issue = pullNumber(options.deferred);
    if (thread.blocking) return 'this thread holds the merge and cannot be deferred; fix it or dispute it';
    if (/^\*\*(High|Medium)\b/.test(thread.comments[0]?.body ?? '')) return 'a High or Medium finding cannot be deferred; fix it or dispute it';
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

/** One answer to one thread, as the single form's flags and each entry of a replies file say it. */
export interface Answer {
  thread: string;
  outcome: 'fixed' | 'disputed' | 'deferred' | 'overruled';
  sha?: string;
  issue?: string;
  text: string;
}

const OUTCOMES = ['fixed', 'disputed', 'deferred', 'overruled'];

/** Everything wrong with a replies file's content; empty means valid. */
export function repliesProblems(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) return ['the replies file must be a JSON array of { thread, outcome, text } with at least one reply'];
  const found: string[] = [];
  const seen = new Set<string>();
  value.forEach((entry: unknown, index) => {
    const check = (ok: boolean, message: string) => {
      if (!ok) found.push(`reply ${index + 1}: ${message}`);
    };
    if (!isObject(entry)) return check(false, 'must be an object');
    check(isText(entry.thread), 'thread must be a thread id');
    check(!isText(entry.thread) || !seen.has(entry.thread), 'thread is answered twice in one file');
    if (isText(entry.thread)) seen.add(entry.thread);
    check(OUTCOMES.includes(entry.outcome as string), `outcome must be one of ${OUTCOMES.join(', ')}`);
    check(isText(entry.text), 'text must say what was done or why');
    check(entry.outcome !== 'fixed' || isText(entry.sha), 'a fixed reply needs sha, a commit on the pull request');
    check(entry.outcome !== 'deferred' || pullNumber(String(entry.issue)) !== undefined, 'a deferred reply needs issue, the number of an open issue');
  });
  return found;
}

/** Answer review threads as fixed, disputed, deferred or overruled, with the evidence each requires: one by flags, or many from a file. */
export function reply(repo: string, options: ReplyOptions & { file?: string }): number {
  const number = pullNumber(options.pr);
  let answers: Answer[];
  if (options.file !== undefined) {
    const text = readText(options.file);
    const single = [options.thread, options['body-file'], options.fixed, options.deferred].some((flag) => flag !== undefined) || options.disputed || options.overruled;
    if (number === undefined || text === undefined || single) {
      console.error('give --pr <number> and --file <path to a readable JSON file>, and none of --thread, --body-file or a disposition flag');
      return 2;
    }
    let input: unknown;
    try {
      input = JSON.parse(text);
    } catch (error) {
      console.error(`cannot reply: the replies file is not valid JSON: ${(error as Error).message}`);
      return 1;
    }
    const invalid = repliesProblems(input);
    if (invalid.length > 0) {
      for (const problem of invalid) console.error(`cannot reply: ${problem}`);
      return 1;
    }
    answers = (input as Answer[]).map((entry) => ({ ...entry, issue: entry.issue === undefined ? undefined : String(entry.issue) }));
  } else {
    const body = readText(options['body-file'] ?? '');
    const chosen = [options.fixed !== undefined, options.disputed === true, options.deferred !== undefined, options.overruled === true].filter(Boolean).length;
    if (number === undefined || !options.thread || !isText(body) || chosen !== 1) {
      console.error('give --pr <number>, --thread <id>, --body-file <path>, and exactly one of --fixed <commit>, --disputed, --deferred <issue>, --overruled; or --pr <number> --file <replies.json>');
      return 2;
    }
    const outcome = options.fixed !== undefined ? 'fixed' : options.deferred !== undefined ? 'deferred' : options.overruled ? 'overruled' : 'disputed';
    answers = [{ thread: options.thread, outcome, sha: options.fixed, issue: options.deferred, text: body }];
  }
  const current = state(repo);
  if (!current) return 1;
  for (const [index, answer] of answers.entries()) {
    if (refusedUpstreamVisible(current.manifest, 'reply', { [answers.length > 1 ? `reply ${index + 1}` : 'reply']: answer.text })) return 1;
  }

  try {
    const { head, base, threads: all } = fetchThreads(repo, number as number);
    // Every reply is checked before any is sent, so one that cannot be made stops the whole batch.
    const planned: { thread: Thread; text: string; resolve: boolean; post: boolean }[] = [];
    const refused: string[] = [];
    const skipped: string[] = [];
    for (const answer of answers) {
      const found = all.find((candidate) => candidate.id === answer.thread);
      // Only in --file mode, so a round that stopped partway can be re-run: a thread already resolved with our own
      // reply is skipped, and one our reply already sits last on is not answered a second time.
      if (options.file !== undefined && found?.resolved && found.comments.slice(1).some((comment) => comment.mine)) {
        skipped.push(`skipping ${answer.thread}: already resolved with our reply`);
        continue;
      }
      const thread = found && !found.resolved ? found : undefined;
      const flags: ReplyOptions = { fixed: answer.outcome === 'fixed' ? answer.sha : undefined, deferred: answer.outcome === 'deferred' ? answer.issue : undefined, overruled: answer.outcome === 'overruled' };
      const outcome = thread ? disposition(repo, flags, thread, head, base) : `pull request ${number} has no open thread ${answer.thread}`;
      if (typeof outcome === 'string' || !thread) refused.push(typeof outcome === 'string' ? outcome : 'no such thread');
      else {
        const last = thread.comments[thread.comments.length - 1];
        const text = `${outcome.opening}\n\n${answer.text.trim()}`;
        // The whole reply must match, so a new dispute on a thread whose last comment is our earlier one is still sent.
        const posted = options.file !== undefined && thread.comments.length > 1 && last?.mine === true && last.body.trim() === text;
        if (posted && !outcome.resolve) skipped.push(`skipping ${answer.thread}: our ${answer.outcome} reply is already the last comment`);
        else planned.push({ thread, text, resolve: outcome.resolve, post: !posted });
      }
    }
    if (refused.length > 0) {
      for (const problem of refused) console.error(`cannot reply: ${problem}`);
      return 1;
    }
    for (const note of skipped) console.log(note);
    for (const { thread, text, resolve } of planned) console.log(`reply on ${thread.place}${resolve ? ', then resolve' : ', left open'}:\n${text}`);
    const stop = dryRunOrRefused(current.manifest, options.execute);
    if (stop !== undefined) return stop;

    const sent: string[] = [];
    for (const [index, { thread, text, resolve, post }] of planned.entries()) {
      const fields = [`thread=${thread.id}`];
      let replied = false;
      try {
        if (post) graphql(repo, REPLY, [...fields, `body=${text}`]);
        // A reply that is already there (only the resolve is left) counts as sent.
        replied = true;
        if (resolve) graphql(repo, RESOLVE, fields);
      } catch (error) {
        console.error(`cannot finish thread ${thread.id}: ${(error as Error).message}`);
        console.error(`sent: ${sent.length > 0 ? sent.join(', ') : 'none'}`);
        if (replied) console.error(`reply sent, not resolved: ${thread.id}`);
        const unsent = planned.slice(replied ? index + 1 : index).map((item) => item.thread.id);
        console.error(`not sent: ${unsent.length > 0 ? unsent.join(', ') : 'none'}`);
        console.error('run the same command again: threads already answered are skipped');
        return 1;
      }
      sent.push(thread.id);
    }
    return 0;
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
}
