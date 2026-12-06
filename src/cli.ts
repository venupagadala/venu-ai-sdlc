#!/usr/bin/env node
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { diff } from './diff.js';
import { doctor } from './doctor.js';
import { initFork, upstream } from './fork.js';
import { init } from './init.js';
import { issue } from './issue.js';
import { ghTarget, loadManifest } from './manifest.js';
import { merge, signoff } from './merge.js';
import { pr } from './pr.js';
import { qa } from './qa.js';
import { ready } from './ready.js';
import { review } from './review.js';
import { status } from './status.js';
import { sync } from './sync.js';
import { reply, threads } from './threads.js';
import { ux } from './ux.js';

const USAGE = `usage: vsdlc <command> [dir] [options]

  init    set up a repository: manifest, standards, AGENTS.md, CI workflow, PR and issue templates
            --verify "<command>"   required: the command that must pass before merge
            --e2e "<command>"      the command that runs only the end-to-end tests
            --main <branch>        branch pull requests target (default: current branch)
            --autonomy L0|L1|L2    highest level agents may act at (default: L0)
            --no-attribution       leave AI co-author lines off commits and pull requests
            --require qa,ux        roles whose passing report is needed to sign off or merge, when that role
                                   is due: the pull request closes exactly one issue whose Problem ends with
                                   "Changes what a user sees." Otherwise it asks for nothing
          in a fork, a clone with origin (your fork) and upstream (the project) remotes on GitHub:
            --fork --verify "<the project's test command>" [--main <branch>] [--attribution]
                                   writes only ~/.vsdlc/forks/<upstream owner, lowercased>/<repo, lowercased>/repo.json,
                                   never the checkout; the project's contribution files are recorded;
                                   autonomy is fixed. The main branch is upstream/HEAD ("git remote
                                   set-head upstream -a") unless --main is given; the dry run prints it
  sync    update the repository's copy of the standards to this toolkit's version; needs a usable
          manifest and refuses in a fork
  doctor  check that a repository is set up
            --offline              skip the checks that need GitHub
  issue   create an issue; its description needs "## Problem", "## Acceptance criteria"
          with criteria numbered AC1, AC2, ... and "## Out of scope"
            --title "<summary>" --body-file <path>
  ready   prove the checked-out branch is ready for review: named <type>/<issue>-<slug>
          (issue number optional), clean, no conflict with its base, verify command green;
          records a receipt for the commit. In a fork: checked against upstream, any branch name
  pr      push the branch and open its pull request; needs a receipt for the commit
            --title "<type>: <summary>"
            --body-file <path>     description following the pull-request template
          in a fork: the title and description are the project's own format (neither empty, no
          template comments); neither they nor any commit message of the branch may have an @ followed
          by a name (backticks included), a link to the project's issues, pull requests or commits,
          or an owner/repo#n or owner/repo@sha reference, and a commit message no bare #n; refuses when
          origin could push anywhere but the fork (a second url, a pushurl, or a push
          URL that is not the fork or a local path); also brings the fork's main branch up to the upstream commit the
          branch was checked against (fast-forward only), and opens a draft pull request in the fork
  review  post review findings on a pull request as one review with inline comments;
          a Low follow-up finding is not an inline thread: it is listed in the review body under
          "Low, not blocking"; the pull request's head must be checked out
            --pr <number>
            --findings <path>      JSON: { summary, findings: [{ path, line, severity, kind,
                                   rule, evidence, suggestion? }] }
  qa      post the QA agent's results for a pull request's issue criteria as one comment;
          the pull request's head must be checked out and it must close exactly one issue
            --pr <number>
            --report <path>        JSON: { summary, tested, results: [{ criterion, result
                                   (pass|fail|blocked), evidence }], explored: [{ area, result
                                   (ok|issue|not-applicable), notes }] }, one result per criterion
                                   and one explored entry for each of input, navigation, access,
                                   failure, layout, regression
  ux      the UX role's two jobs, one per call
            --issue <number> --brief <path>   post the brief on an issue before the build; Markdown
                                   with "## Flow", "## States", "## Wording", "## Accessibility"
            --issue <number> --not-needed "<reason>"   post that the issue needs no brief
            --pr <number> --report <path>     post the review of the built screens; the pull
                                   request's head must be checked out; JSON: { summary, looked,
                                   areas: [{ area, result (ok|issue|not-applicable), notes }],
                                   findings?: [{ area, severity (High|Medium|Low), seen, where }] },
                                   one area each of layout, consistency, states, responsive,
                                   accessibility, wording
  status  print the cycle phase of a pull request and why, read from GitHub; read-only
          (review, remediation, re-review, qa-ux, sign-off, merge, stop, merged or closed), then
          "track: full" when QA or UX is due, else "track: light" (not printed once merged or closed)
            --pr <number>
  diff    write the pull request's diff as a bundle for review, read only locally: .git/vsdlc/diff/<n>/
          holds stat.txt, index.txt (one line per changed path: path, tab, patch file name) and one .patch per changed path, from the merge base with the main branch
          (upstream's, in a fork) to HEAD; replaces the folder's previous contents; prints it and the file count
            --pr <number>
            --since <sha>          only what changed from that commit to HEAD (a later review round)
  threads list a pull request's review threads, with the full text of the open ones;
          exits 1 while a thread holds the merge or has no reply
            --pr <number>
            --full                 also print the finding and every reply of resolved threads, each author
                                   marked "this account" or "other"
  reply   answer review threads. One thread, with exactly one of:
            --fixed <commit>       a commit on the pull request fixes it; resolves the thread
            --disputed             the finding is wrong; leaves the thread open
            --deferred <issue>     an open issue carries it; Low follow-ups only (not blocking, High or Medium); resolves the thread
            --overruled            the adjudicator's ruling that a disputed finding does not stand; resolves the thread
            --pr <number> --thread <id> --body-file <path>
          or several in one call: --pr <number> --file <replies.json>, a JSON array of
            { thread, outcome: fixed|disputed|deferred|overruled, sha (fixed), issue (deferred), text };
          every reply is checked before any is sent; one dry run prints them all, one --execute sends them.
          A failed send stops the run (exit 1, sent and not-sent thread ids listed); running the file
          again skips threads already resolved with our reply
  signoff record a ruling on a pull request whose head is checked out; an accept needs
          green checks, no conflict and every review thread closed or answered
            --pr <number> --verdict accept|reject|insufficient --body-file <path>
  upstream  fork only: print, and never run, the command that opens the pull request on the
          upstream project; needs an accept at the fork pull request's head, which is checked out
            --pr <number of the fork pull request> --title "<t>" --body-file <path>
  merge   squash-merge a pull request that has an accept at its head commit; needs
          autonomy L2
            --pr <number> --message-file <path>   first line "<type>: <summary>", then the body

init, sync, issue, pr, review, qa, ux, reply, signoff and merge are dry runs unless given --execute.
Every call to GitHub is made on the repository the manifest names as origin (GH_REPO=github.com/owner/repo; GH_HOST is dropped), and every command
refuses when the checkout's origin is another repository (compared by owner/repo, whatever the spelling) or
when the manifest records no github.com origin to pin it to (a manifest with no origin is used only in a checkout with no remotes). In a fork that is the fork, never the upstream
project; merge, issue, qa and ux refuse there; review, reply and signoff refuse text that links or refers to the
upstream project or has an @ mention; nothing is ever posted to the upstream project.
--help or -h, alone or after a command, prints this text and exits 0.
exit codes: 0 yes, 1 no, 2 usage error`;

function main(argv: string[]): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        verify: { type: 'string' },
        e2e: { type: 'string' },
        main: { type: 'string' },
        autonomy: { type: 'string' },
        'no-attribution': { type: 'boolean' },
        fork: { type: 'boolean' },
        attribution: { type: 'boolean' },
        execute: { type: 'boolean' },
        offline: { type: 'boolean' },
        title: { type: 'string' },
        'body-file': { type: 'string' },
        pr: { type: 'string' },
        findings: { type: 'string' },
        report: { type: 'string' },
        issue: { type: 'string' },
        brief: { type: 'string' },
        'not-needed': { type: 'string' },
        require: { type: 'string' },
        thread: { type: 'string' },
        fixed: { type: 'string' },
        disputed: { type: 'boolean' },
        deferred: { type: 'string' },
        overruled: { type: 'boolean' },
        verdict: { type: 'string' },
        'message-file': { type: 'string' },
        since: { type: 'string' },
        file: { type: 'string' },
        full: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    console.error(`${(error as Error).message}\n\n${USAGE}`);
    return 2;
  }
  if (parsed.values.help) {
    console.log(USAGE);
    return 0;
  }
  const [command, dir = '.'] = parsed.positionals;
  const repo = resolve(dir);
  // A checkout with an upstream remote can make `gh` pick the upstream project as its target, and a fork carries
  // its project's own files. Naming the manifest's repository once here, before any command runs, points every
  // `gh` call of this process and its children at it; the manifest is only returned for a matching origin.
  const target = ghTarget(loadManifest(repo).manifest);
  // With nothing to pin, an ambient GH_REPO must not pass through to `gh` either.
  if (target) process.env.GH_REPO = target;
  else delete process.env.GH_REPO;
  // The pinned target names its host, and an ambient GH_HOST must not override it.
  delete process.env.GH_HOST;
  switch (command) {
    case 'init':
      return parsed.values.fork ? initFork(repo, parsed.values) : init(repo, parsed.values);
    case 'sync':
      return sync(repo, parsed.values);
    case 'doctor':
      return doctor(repo, parsed.values);
    case 'issue':
      return issue(repo, parsed.values);
    case 'ready':
      return ready(repo);
    case 'pr':
      return pr(repo, parsed.values);
    case 'review':
      return review(repo, parsed.values);
    case 'qa':
      return qa(repo, parsed.values);
    case 'ux':
      return ux(repo, parsed.values);
    case 'status':
      return status(repo, parsed.values);
    case 'diff':
      return diff(repo, parsed.values);
    case 'threads':
      return threads(repo, parsed.values);
    case 'reply':
      return reply(repo, parsed.values);
    case 'signoff':
      return signoff(repo, parsed.values);
    case 'upstream':
      return upstream(repo, parsed.values);
    case 'merge':
      return merge(repo, parsed.values);
    default:
      console.error(USAGE);
      return 2;
  }
}

process.exitCode = main(process.argv.slice(2));
