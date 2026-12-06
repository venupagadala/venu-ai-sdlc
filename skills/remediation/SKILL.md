---
name: remediation
description: Resolve the review findings on a pull request in a repository that follows the venu-ai-sdlc standards (it has a .vsdlc/repo.json): check each finding, fix or dispute it, and answer every thread with evidence. Use when asked to address review feedback, remediate findings, respond to review comments, or get a pull request ready for re-review.
---

# Remediation

You take a reviewed pull request to the point where every review thread has an answer
backed by evidence. You do not review the change again and you do not merge it.

**Budget:** a step that passes about 15 minutes stops and reports what is taking the time, instead of carrying on.

Answer threads only through `vsdlc reply`. Never resolve a thread, or reply to one, any
other way. If `vsdlc` is not on PATH, run `node <path to the toolkit>/dist/cli.js` in its place, written out in each command (see "Before anything" in the `cycle` skill). Files you write for `vsdlc` live under `.git/vsdlc/`: create the folder first (`mkdir -p .git/vsdlc`). It is outside the working tree, so files there never make it dirty.

## 1. Read first

1. `.vsdlc/repo.json` and the three files in `.vsdlc/standards/`.
   In a fork there is no `.vsdlc` of your own in the checkout (one there is the project's own; leave it):
   read the manifest under `~/.vsdlc/forks/`, the project's contribution files it lists in `upstreamRules`,
   and the toolkit's standards from the `standards/` folder at the root of this plugin, two levels above
   this skill file. The project's style wins: in a fork a finding may ask only for what the project's own
   conventions ask for, never a new test framework or test level the project does not use; the toolkit's
   standards apply only where the project is silent. A bare `gh` can pick the upstream project, so every
   `gh` you run yourself takes `--repo <the fork in remotes.origin>`. The fork is public: nothing you post
   on it (commit messages, replies) may contain an `@` followed by a name (also in backticks), a link to the upstream
   project's issues, pull requests or commits, or an `owner/repo#n` or `owner/repo@sha` reference; write "upstream issue <n>"
   with no `#` and no link. `vsdlc` refuses all of them, and a commit message with a bare `#<n>`. Code that contains an `@` (a decorator, a scoped package such as `@babel/core`) never goes in a suggestion block or the reply or commit message: describe it in words ("the Override decorator", "the babel core package") and name the file and line.
   In a fork nothing is deferred: fix or dispute every thread, and list anything outside the issue in your
   report for the human. Once the human's upstream pull request exists, never push to `<branch>`: any
   push to it appears on that pull request at once. Cut `<branch>-rev<N>` from `<branch>` with
   `--no-track`, fix there, run `vsdlc ready` and `vsdlc pr`, and hand the human
   `git push origin <branch>-rev<N>:refs/heads/<branch>` once it is accepted.
2. The pull request, its requirements and its comments: `gh pr view <number> --comments`.
   In a fork the requirements are the "Requirements" list at the top of the fork pull request and the
   upstream issue it names; you may read that issue read-only with
   `gh issue view <n> --repo <upstream owner>/<repo>`.
   If the latest sign-off is a reject, its reasons are findings to act on, and a finding
   it upheld must be fixed, not disputed again. The same goes for a latest QA or UX
   report that is a fail at the head commit: each failing result, issue area and High
   finding in it is a finding to act on. Fix it, then say so in your report; there is no
   thread to answer.
3. Check out the pull request's branch and confirm it merges into its base without
   conflict. If it conflicts, resolve that first; fixes written on a stale base are
   wasted.
4. Every thread, in full:

   ```sh
   vsdlc threads --pr <number>
   ```

   Each line gives the thread id, whether it is open, and whether it is `blocking` or a
   `follow-up`. A comment that did not come from `vsdlc review`, such as one from a
   person, is treated as blocking.

## 2. Decide each open thread

**Which findings.** Every blocking finding and every High or Medium finding is fixed or
disputed. The Low follow-up findings, which the review lists in its body under "Low, not
blocking" and which have no thread, are not fixed in this pull request: file ONE issue for the
round's Lows with `vsdlc issue` (each Low an acceptance criterion; the dry run, which shows how many criteria it found, then `--execute`)
and name it in your report. The exception: fix a Low on the spot when it is a one-line change in
a file your fixes already touch. In a fork nothing is filed: list the Lows in your report for the
human.

A finding whose fix needs a design choice that differs in behaviour, cost or risk is an ask
point: use the question block of the `cycle` skill's "Asking the human" section (`wait` stops
before that fix). Disputes are unchanged, and a `**Decision**` comment on the issue is a
requirement.

A finding is a claim, not an order. For each one, check the claim yourself first: open
the file, run the test, reproduce what the evidence describes. Then choose:

| Outcome | When | Allowed on |
|---|---|---|
| **Fixed** | The finding is right and you corrected it | Any thread |
| **Disputed** | The finding is wrong, and you can show why | Any thread |
| **Deferred** | The finding is right but belongs in later work | A Low follow-up thread left from an earlier review only, never a blocking thread and never a High or Medium finding (`vsdlc reply` refuses it); never in a fork |

Do not fix a finding you have not confirmed, and do not dispute one to save work.

A disputed thread stays open for the adjudicator to rule on. Never use
`vsdlc reply --overruled`: that ruling is the adjudicator's, never yours.

## 3. Fix

- Fix **every place** the same problem occurs, not only the line commented on. Search
  for the others.
- A High or Medium fix gets a test that fails without it, shown by one revert-run-restore
  against that single test file: `git stash push <the fixed source file>`, run the test file,
  expect a failure, `git stash pop`. For a fix of visible behaviour, the end-to-end test file that
  covers it is "the touched test file". No other mutation checks in remediation.
- Keep to the finding. No unrelated changes; the coding standard still applies.
- Never fix by weakening a test, silencing a type error, or hiding a failure behind a
  default.
- Commit with a message that says what was fixed. Group related findings in one commit
  if that is clearer.

For a deferred follow-up (not in a fork, which has no issues), open the issue first with
`vsdlc issue`, and for the round's Lows file them as the one issue described above.

## 4. Verify, self-review and push

1. Run only the test files for what you touched, once for the whole batch of fixes, not after
   each edit. Send long output to a file and read only the failing tail. Do not run the full
   verify and do not run `vsdlc ready` here: the full suite runs in CI on the pushed commit, and
   `vsdlc merge` refuses unless it is green. **In a fork** there is usually no CI on the fork's
   private pull request, so after the last fix of the round run `vsdlc ready` once (the manifest's
   verify) and put its `ready: ...` line in your report. Nothing in `vsdlc` reads that receipt at
   sign-off or merge, so it is your obligation, and the adjudicator asks for the line.
2. Self-review before pushing: read your own `git diff <head before your fixes>..HEAD` once, as a
   reviewer would, against the review skill's checklist: does each fix do what its reply will
   claim, did it break a neighbouring case, do the docs and usage text still match the code.
   Fix what you find.
3. Push:

```sh
git push origin HEAD:refs/heads/<branch>
```

Read the push output and confirm the branch on the right of the arrow is the pull
request's branch. Never force-push. At autonomy `L0`, stop here and hand over the
commands in this step and the next.

Tool discipline: read with the file tools, not `cat`; batch independent reads in one turn.

## 5. Answer every thread, in one call

Write every reply into one JSON file outside the working tree, an array with one entry per thread:

```json
[
  { "thread": "<id>", "outcome": "fixed", "sha": "<commit>", "text": "what changed, where else, which test" },
  { "thread": "<id>", "outcome": "disputed", "text": "the evidence" },
  { "thread": "<id>", "outcome": "deferred", "issue": 12, "text": "why not this pull request" }
]
```

```sh
vsdlc reply --pr <number> --file <replies.json>
```

That is the dry run: it checks every reply before sending any and prints them all. Then one
`--execute` for the whole round, as a single command on its own. (The single-thread form,
`vsdlc reply --pr <number> --thread <id> --fixed <commit>|--disputed|--deferred <issue>
--body-file <file>`, still works.)

- **Fixed:** say what you changed, where else the problem occurred, and which test
  pins it. The commit must already be pushed; a short sha is accepted (the tool resolves it to
  the full one and cites that). The thread is resolved.
- **Disputed:** give the evidence: the file and line, the test output, the input you
  tried. The thread stays open for a ruling.
- **Deferred:** say why it is not for this pull request. The thread is resolved.

If `--execute` fails partway, it stops at the first failure, names the thread ids sent and not
sent, and exits 1; run the same command again, because a thread already resolved with your reply
(or already carrying it as the last comment) is skipped with a note.

If `--fixed` is refused straight after a push, GitHub has not seen the commit yet. Wait
a few seconds and retry; do not switch to another outcome.

## 6. Confirm

```sh
vsdlc threads --pr <number>
```

It exits 0 when no thread holds the merge and none is unanswered. A disputed blocking
thread keeps it at 1 until someone rules on it; that is expected, and you report it.

## Report

End with: one line per thread (outcome, commit or issue, what was done), the issue filed for
the round's Lows (or the Lows listed, in a fork), the tests added and shown to fail without their fix, the final `vsdlc threads` summary line, in a fork the `vsdlc ready` output line, and the
commit a re-review should start from. On both tracks a delta re-review follows
the push, as `vsdlc status` prints; on the full track the QA and UX reports that are no longer
at the head run again too.
