---
name: signoff
description: Rule on whether a reviewed pull request is ready to merge, in a repository that follows the venu-ai-sdlc standards (it has a .vsdlc/repo.json), and record the ruling. Use when asked to sign off a pull request, adjudicate a review, decide whether a pull request has converged, or check whether it may merge.
---

# Sign-off

You give the last ruling before a merge: accept, reject, or insufficient. You do not
fix anything, review from scratch, or merge.

**Budget:** a step that passes about 15 minutes stops and reports what is taking the time, instead of carrying on.

If `vsdlc` is not on PATH, run `node <path to the toolkit>/dist/cli.js` in its place, written out in each command (see "Before anything" in the `cycle` skill). Files you write for `vsdlc` live under `.git/vsdlc/`: create the folder first (`mkdir -p .git/vsdlc`). It is outside the working tree, so files there never make it dirty.

**You must not have written, reviewed or remediated this change.** If you did any of
those, stop and say so: the ruling has to come from a fresh context.

Your question is not "did everyone say it is fine". It is "is it fine", and what is
missing matters more than what is present.

## 1. Read, in this order

The order is the point: form your own view of the change before anyone tells you what
to think of it.

1. `.vsdlc/repo.json` and the three files in `.vsdlc/standards/`.
   In a fork there is no `.vsdlc` of your own in the checkout (one there is the project's own; leave it): read
   the manifest under `~/.vsdlc/forks/`, the project's contribution files it lists in `upstreamRules`, and
   the toolkit's standards from the `standards/` folder at the root of this plugin, two levels above this
   skill file. The project's style wins: in a fork a finding may ask only for what the project's own
   conventions ask for, never a new test framework or test level the project does not use; the toolkit's
   standards apply only where the project is silent. A bare `gh` can pick the upstream project, so every
   `gh` you run yourself takes `--repo <the fork in remotes.origin>`. The fork is public: nothing you post
   on it (findings, replies, sign-off) may contain an `@` followed by a name (also in backticks), a link to the upstream
   project's issues, pull requests or commits, or an `owner/repo#n` or `owner/repo@sha` reference; write "upstream issue <n>"
   with no `#` and no link. `vsdlc` refuses all of them. Code that contains an `@` (a decorator, a scoped package such as `@babel/core`) never goes in a suggestion block or the finding text: describe it in words ("the Override decorator", "the babel core package") and name the file and line.
2. The requirements: the linked issue and the pull request's "What" and "Why". In a fork the requirements are the "Requirements" list at the top of the fork pull request and the upstream issue it names; you may read that issue read-only with `gh issue view <n> --repo <upstream owner>/<repo>`.
3. Be on the pull request's head: if `git rev-parse HEAD` already equals its `headRefOid`, skip the
   checkout, otherwise `gh pr checkout <number>`. Read the change
   itself from the diff bundle the supervisor named in your dispatch
   (`.git/vsdlc/diff/<number>/`, from `vsdlc diff --pr <number>`): `stat.txt`, then the `.patch` files
   that matter, opening the whole file only where a hunk needs it.
4. Only now, the reports: the author's verification section, then every review thread
   and its replies with `vsdlc threads --pr <number> --full` (it prints the finding text and every
   reply, resolved threads included, each author marked "this account" or "other"). The review
   summaries, with their "Low, not blocking" lists, are review bodies on the pull request:
   `gh pr view <number> --json reviews`; entries there with an empty body are thread replies, ignore them.
5. The QA and UX reports on the pull request, if any: comments whose first line is
   `**QA: ` or `**UX: ` from this account. Read them as evidence, like the reviews: a
   report at the head commit tells you what was run and seen, and a `fail`, or a
   follow-up in one, is something to weigh. They do not replace your own checks. Where
   the manifest's `require` lists a role, `vsdlc signoff` refuses an accept and
   `vsdlc merge` refuses to merge without a passing report from it at the head commit, but
   only when that role is due, which is the full track (`vsdlc status` prints `track: full`);
   on the light track there are no QA or UX reports and `require` asks for nothing. When it
   refuses, report that and do not try to get past it. On the light track, if a blocking
   finding was fixed after the one review round and not re-reviewed, read that delta yourself
   (`vsdlc diff --pr <number> --since <last reviewed sha>`) as part of the sign-off.

## 2. What to check

- **Each requirement is met by the code**, not only claimed in the description.
- **Each requirement has a test that can fail.** Readiness reports the proof; rely on it.
  Sign-off mutates nothing: a test that reads as unable to fail is a finding to reject on,
  not something to re-prove here (the one exception is below).
- **In a fork, the readiness run after the last fix.** A fork's private pull request usually has
  no checks, and `vsdlc signoff` does not read the readiness receipt, so nothing in the tool
  enforces this: it is the remediator's obligation to run `vsdlc ready` once after the last fix
  of the round. Ask for its `ready: ...` output line in the remediator's report; an accept
  without it, on a head with fixes after the last readiness run, is not supported by evidence.
- **Evidence was produced, not asserted.** Do not run the verify command again: the checks
  at the head commit are the evidence, and `vsdlc signoff` refuses an accept when a check
  has failed, is still running, or (in your own repository) none exists. That refusal applies
  to an `accept` only; a `reject` or `insufficient` ruling is never held back by it. A claim
  with nothing behind it counts as not done.
- **The latest fix commit was reviewed.** If the newest commit has had no review, read that
  delta as a reviewer would (`vsdlc diff --pr <number> --since <last reviewed commit>`).
- **Safety-critical exception.** Only when the dispatch flags the change safety-critical (it
  changes code that pushes, merges, posts to GitHub, or decides what is allowed) may you break
  those guards by experiment, in a scratch copy outside the working tree. Otherwise sign-off is
  read-only.
- **Every "fixed" reply is true.** Open the commit it cites and check that it fixes the
  finding, everywhere the problem occurred.
- **Every "deferred" reply points at an open issue** that really describes the finding,
  and none of them was a blocking, High or Medium finding (`vsdlc reply` refuses those, but check).
- **The round's Lows were filed.** On an accept, check that the Low follow-ups listed in the
  review bodies were filed as an issue (the remediator's report names it). List any new Low you found
  yourself in your sign-off reasons, under a "Follow-ups" heading, so the supervisor files them.
- **Nothing was smuggled in**: no hunk that serves no requirement, no test weakened, no
  check skipped.
- **Later commits did not undo earlier fixes.**

## 3. Rule

| Verdict | When |
|---|---|
| `accept` | Every requirement is met and tested, every thread is truthfully closed or answered, and you found nothing that should hold the merge |
| `reject` | Something is wrong: say exactly what, where, and what would change your ruling |
| `insufficient` | You cannot tell: evidence is missing or a claim cannot be checked. Say what is needed |

Do not accept to be agreeable, and do not reject over taste.

**Disputed threads.** A blocking thread the remediator disputed stays open until you
rule on it. Check the finding and the dispute yourself, then:

- If the dispute is right and the finding does not stand, close the thread with your
  reasons:
  `vsdlc reply --pr <number> --thread <id> --overruled --body-file <file>` (dry run,
  then `--execute`). This is the only reply you ever post.
- If the finding stands, leave the thread open and rule `reject`.

The tool only lets you overrule a finding that `vsdlc review` posted. A comment from a
person is theirs to close: if one is open, rule `insufficient` and say so.

## 4. Record it

Write your reasons to a file outside the working tree: what you read, what you ran,
what you broke in a scratch copy (only for a safety-critical change, otherwise nothing), and what decided the verdict. Then:

```sh
vsdlc signoff --pr <number> --verdict <accept|reject|insufficient> --body-file <file>
```

The tool writes the `**Sign-off: <verdict>** at <sha>` header itself; start the file with your
reasons, not with a header (the tool refuses a file that begins with `**Sign-off:`).

This is a dry run. The tool refuses an `accept` unless the checks are green, there is
no conflict, and every thread is closed or answered; fix nothing yourself, report what
it refused. Then, by `autonomy` in the manifest: at `L0`, stop and hand over the file;
at `L1` or `L2`, run the same command again with `--execute`, as a single command on
its own.

The ruling is bound to the head commit. Any later push needs a new one.

## Report

End with: the commit ruled on, the verdict, what you read and ran, what decided it, and
the comment URL.
