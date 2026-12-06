---
name: cycle
description: Run the whole venu-ai-sdlc pull-request cycle for one issue or one pull request, from implementation through review, remediation and sign-off to merge in a repository you own, or to the hand-over of an upstream pull request from a fork. Use when asked to run the cycle, take an issue or a branch to merged, drive a pull request to done, or review-and-fix end to end.
argument-hint: <issue number, pull-request number, or nothing for the current branch>
---

# The cycle

You are the supervisor. You take one issue, or one pull request, as far toward merged
as the repository's `autonomy` allows. You sequence the phases and hand each one to the
role that owns it. You do not review, remediate or rule yourself: each of those needs a
context that has not seen the others' reasoning.

One cycle handles one pull request. Finish or stop it before starting another.

## Size the task first

Match the cycle to the task. Extra roles on a small task cost time and tokens and add nothing.

- **Light track.** Anything that does not change what a user sees (defined below):
  documentation, chores, refactors, small fixes, command-line output, usage and error text, logs,
  follow-ups from a review. You write a short issue directly with `vsdlc issue`: a Problem and the
  few criteria that matter, with no `product-owner` agent and no UX brief. Then `developer`,
  review, remediation only if there are High, Medium or blocking findings, a delta re-review
  after any push that follows a review (as `vsdlc status` prints), sign-off, merge. The saving is
  no product owner, no UX and no QA, never a skipped review.
- **Full track.** A change to what a user sees: a screen, form, page or message in a product people use through an interface. The `product-owner` writes the issue and ends
  its Problem with "Changes what a user sees."; then the UX brief, `developer`, review and
  remediation rounds, QA and UX review, sign-off, merge.
- **The line on the issue is the switch.** QA and UX are due only when the pull request closes
  exactly one issue whose Problem ends with that line, and `vsdlc status` prints the track
  (`track: light` or `track: full`). Do not add roles to a light task "to be safe", and do not
  drop them from a full one to save time.
- **Never skipped on either track:** the review, the sign-off, and green checks at the head
  before merge.

## Before anything

0. **Running `vsdlc`.** When it is not on PATH (`npm link` was not run), run
   `node <path to the toolkit>/dist/cli.js` in its place, written out in each command; a shell
   variable holding the two words does not work in zsh. Files you write for it live under
   `.git/vsdlc/`: create the folder first (`mkdir -p .git/vsdlc`). It is outside the working tree,
   so files there never make it dirty. Every role you dispatch is told this too.
1. Run `vsdlc doctor`. If it fails, stop and report what it said.
2. Read `.vsdlc/repo.json`. In a fork there is none of your own in the checkout (one there is the
   project's; `vsdlc` ignores it): `vsdlc` finds the manifest under `~/.vsdlc/forks/` from the
   `upstream` remote, and its `kind` is `fork`.
   Then read "In a fork" below; it changes what the phases are.
3. Read the three files in `.vsdlc/standards/`. In a fork read the project's own rules
   instead, as the `contribute` skill says.

## Find where you are

The cycle can be picked up from any point, in any session. Work out the phase from the
repository and GitHub, never from memory.

**No pull request yet.** Take the first row that matches:

| What you find | Start at |
|---|---|
| A full-track issue (its Problem ends with "Changes what a user sees."), with no UX brief and no "not needed" note on it, and no branch or pull request for it (not in a fork) | 1. UX brief |
| An issue, and no branch or pull request for it (light track: no UX brief, no QA or UX later) | 2. Implement |
| A branch with commits and no pull request | 3. Readiness and raise |

The UX brief, or the note that none is needed, is a comment from this account on the
issue whose first line is `**UX brief**` or `**UX brief: not needed**`
(`gh issue view <n> --json comments`).

**An existing pull request.** Run `vsdlc status --pr <n>` and go to the phase it
prints. It only reads. It prints `phase: <name>`, on the next line why, naming the
commit, the threads or the role involved, and then `track: light` or `track: full` (not once the
pull request is merged or closed). It exits 0 whenever it could read the pull
request, and 1 when GitHub refused.

| `phase:` | It means | Go to |
|---|---|---|
| `review` | This account has not posted a review. Only a review `vsdlc review` posted counts, found by its closing "N findings: X blocking, Y follow-up." line; a person's or a bot's review does not, and neither does a thread reply | 4. Review |
| `remediation` | An open thread has no reply, or a blocking thread was answered any way other than disputed; or a due report failed for a real reason; or the latest sign-off is a reject at the head. The reason says which | 5. Remediation, naming the report when a report failed |
| `re-review` | The head is newer than the last review's commit, which it prints | 6. Re-review, from that commit |
| `stop` | One of: a due report is a fail at the head only because something could not be tested; the latest sign-off is an accept at the head but a check has failed or is still running, or there is a conflict (a running check: run `status` again when it finishes) | In a fork, when the reason says "the fork pull request is done", run the `contribute` hand-over; otherwise stop. Stop and hand to the human with the reason `status` printed; see "After phase 7" and "When to stop and hand to the human". For a running check, wait and run `status` again; for a failed check or a conflict, the cause is not yours to fix unless the change caused it, in which case go to 5 |
| `qa-ux` | A due report is missing at the head, or is for an older commit; only on the full track | 7. QA and UX review, for the role it names |
| `sign-off` | The review, the threads and every due report cover the head, and no sign-off does; or the latest sign-off at the head is `insufficient`; or it is an `accept` at the head but a blocking thread is open and disputed, which the merge would refuse | 8. Sign-off. For an insufficient one, first supply what it asks for: evidence that already exists, such as a command's output or a link, which you may supply; anything that needs a commit goes through 5, then 6, then 7 again for every report no longer at the head, never a commit by you |
| `merge` | The latest sign-off is an accept at the head, every check has passed and nothing conflicts | 9. Merge |
| `merged`, `closed` | The pull request is no longer open | Nothing to run; report it |

`status` takes the first match in that order of precedence: threads first, then the head
against the last review, then the due reports, then the sign-off. A report that failed
only on what could not be tested does not hide a real failure: when one due report is
blocked and another failed for a real reason, it prints `remediation` for the real one.

**Does the issue change what a user sees?** Decide it when you size the task: it does only if the
change is a screen, form, page or message in a product people use through an interface.
Command-line output, usage text, error text, logs and documentation do not: they are the light
track, covered by tests and review. The issue then ends its Problem with "Changes what a user sees."; that line is what
`vsdlc` reads, and the reviewer raises a blocking finding when a visible change lacks it. A
`**UX brief: not needed**` note on the issue settles it as no for the brief and for the UX
review. Decide it once and keep to it.

**Which reports are due.** QA and UX are due only when the pull request closes exactly one
issue and that issue's Problem ends with the "Changes what a user sees." line: `vsdlc qa` tests
against that one issue's criteria, and refuses anything else. UX is additionally not due when
the issue carries a "not needed" note. In a fork neither is ever due. When GitHub links no closing issue (a pull request that does not target the
default branch), the closing keywords in the pull request body (`Fixes #n`) stand in for it. `status`, `vsdlc signoff`
and `vsdlc merge` all apply this one rule. Every report that is due gates the cycle: a fail goes
back to remediation whether or not `require` names the role. `require` only decides what
`vsdlc signoff` and `vsdlc merge` refuse without, and only for a role that is due; on a
light-track pull request it asks for nothing. A pull request that closes no issue or several
has no QA or UX due, and `status` does not stop for it.

After an accept, a dispute raised on a blocking thread (or a thread left open) means the
merge would refuse, so `status` prints `sign-off`: the adjudicator rules on the disputed
threads, then the cycle goes on. After an accept with a failing or running check, or a
conflict, `status` prints `stop` with the reason, instead of sending you to a merge that
will be refused.

Say which phase you are starting at and why.

## The phases

| # | Phase | Who | How |
|---|---|---|---|
| 0 | Issue | `product-owner` agent on the full track; you, with `vsdlc issue`, on the light track | Size the task first (above) |
| 1 | UX brief | `ux-engineer` agent | Full track only, when the issue changes what a user sees. Dispatch with the issue number; it posts the brief on the issue |
| 2 | Implement | the human, or the `developer` agent | The human writes it with you, or you dispatch `developer` with the issue number. A UX brief on the issue is part of the requirements; the developer reads it with `gh issue view <n> --comments` |
| 3 | Readiness and raise | whoever implemented | The `readiness` skill, ending in an open pull request |
| 4 | Review | `reviewer` agent | Both tracks, scaled to the change. Run `vsdlc diff --pr <number>` first and dispatch with the pull-request number and the bundle folder. Round 1 covers the whole change |
| 5 | Remediation | `remediator` agent | Dispatch with the pull-request number, and for a failing report, say which one: QA or UX |
| 6 | Re-review | `reviewer` agent, a new one | Both tracks, after any push that follows a review. Run `vsdlc diff --pr <number> --since <last reviewed sha>` first and dispatch with the pull-request number and that bundle folder. It covers only what changed since |
| 7 | QA and UX review (full track only) | `qa-engineer` agent when QA is due, and `ux-engineer` agent when UX is due | Dispatch each with the pull-request number, one after the other, on the head commit. Run both even when the first fails, so remediation gets everything at once |
| 8 | Sign-off | `adjudicator` agent | Both tracks. Run `vsdlc diff --pr <number>` (or `--since <last reviewed sha>` when the latest fix commit has had no review) and dispatch with the pull-request number and the bundle folder |
| 9 | Merge | you | The `merge` skill |

After phase 4 or 6:
- New findings were posted: go to 5, then 6.
- No new findings: go to 7, or straight to 8 when no report is due (the light track). This includes the case where the only open threads are
  blocking findings the remediator disputed: ruling on those is the adjudicator's job.

After phase 1:
- The brief is on the issue: go to 2.
- The `ux-engineer` reported that the issue changes nothing a user sees: record it, so
  no later session asks again, then go to 2 with no brief. Run
  `vsdlc ux --issue <n> --not-needed "<its reason, in one line>"`, a dry run, then at
  `L1` or `L2` again with `--execute`. At `L0`, give the human that command.
- It stopped for any other reason without posting: stop and hand to the human.

After phase 7:
- Every report that is due is a pass at the head commit: go to 8.
- A report is a fail because something could not be tested (a criterion is `blocked`,
  or an area's notes start "blocked:") and nothing else is wrong: stop and hand to the
  human. There is nothing for the remediator to fix. `status` prints `stop` for it.
  When the human says the cause is cleared (a browser is installed, the product runs),
  dispatch that role again, a new agent on the same head commit, as in phase 7. Nothing
  needs to be pushed. Its new report is the latest for that role and replaces the old
  one, so `status` stops saying `stop`: it prints `sign-off`, or `remediation` if the
  new report failed for a real reason, or `stop` again if it is still blocked.
- One report is blocked and another failed for a real reason: go to 5 with the real
  failure. The blocked role runs again with the rest, at the new head, in 7.
- Any other fail: go to 5 with that report as the input. When the
  remediator has pushed, go to 6 to review the new commits, then run the failed role
  again at the new head, in 7. A role that passed at an older commit runs again too,
  because its report no longer matches the head.

After phase 8:
- `accept`: before the merge, file ONE issue (`vsdlc issue`, a dry run then `--execute`) for the
  follow-ups that QA, UX and the adjudicator reported and that no issue already carries, or say
  in your report that there were none. Then go to 9 (in a fork there is no 9; see "In a fork").
  The adjudicator will have closed any dispute it overruled.
- `reject`: go to 5, then 6, then 7 for every report no longer at the head, then 8
  again. The reasons are in the sign-off comment on the pull request, where the
  remediator reads them. A finding the adjudicator upheld must now be fixed; it cannot
  be disputed a second time.
- `insufficient`: supply what it asks for if you can, then 8 again; otherwise stop. You
  may supply evidence that already exists, such as a command's output or a link.
  Anything that needs a commit goes through 5, then 6, then 7 again for every report no
  longer at the head, never a commit by you.

## In a fork

A fork is a clone of someone else's project, with an `origin` remote (your fork) and an
`upstream` remote (the project). The `contribute` skill is the whole workflow; this
cycle supplies the review of the fork pull request.

- The cycle runs implement, readiness, review, remediation, re-review and sign-off, on
  the draft pull request `vsdlc pr` opened inside the fork. `vsdlc status --pr <n>` works
  there. Every `gh` call `vsdlc` makes is aimed at the fork.
- It never runs QA, UX or merge. The fork pull request is only for private review;
  `vsdlc qa`, `vsdlc ux`, `vsdlc issue` and `vsdlc merge` refuse in a fork.
- A fork usually has no checks. A failing or running check still stops the sign-off.
- In the phase table, `merge` does not exist: after an accept at the head, `status`
  prints `stop`. That is the end of the cycle. Run the `contribute` skill's hand-over:
  write the upstream description, run `vsdlc upstream`, and give the human the printed
  command and the drafted text. Nothing is posted to the upstream project by an agent.
- Replies to a maintainer afterwards are drafted for the human to post. Once the human's upstream
  pull request exists, never push to `<branch>`: any push to it appears on that pull request at
  once. A revision is a new branch `<branch>-rev<N>` with its own draft pull request and its own
  cycle; when it is accepted the human gets
  `git push origin <branch>-rev<N>:refs/heads/<branch>` with the drafted reply, and runs both.
- Nothing posted on the fork (pull-request text, commit messages, findings, replies, sign-off) may
  contain an `@` followed by a name (also in backticks), a link to the upstream project's issues,
  pull requests or commits, or an `owner/repo#n` or `owner/repo@sha` reference, and a commit message
  no bare `#<n>`; the tooling refuses all of them, code spans included. The issue is "upstream
  issue <n>" on the fork; the upstream description the human posts links it the project's way. QA and UX are never due in a fork, whatever the
  pull request closes.
- In a fork, a bare `gh` command can pick the upstream project as its target. Every `gh` you run
  yourself there (`gh pr checkout`, `gh pr view`) carries `--repo <fork owner>/<fork repo>`, the fork
  named by `remotes.origin` in its manifest, or runs with `GH_REPO` set to `github.com/<fork owner>/<fork repo>`. `vsdlc` does this for
  its own calls. The exceptions are the read-only calls to the upstream project that the `contribute`
  skill names, such as `gh issue view <n> --repo <upstream owner>/<repo>` and
  `gh pr view <upstream pr> --repo <upstream owner>/<repo> --comments`.

## How the cycle stays fast

The decided rules (2026-12-05): High and Medium findings are fixed and Low findings are deferred
to one issue; the remediator self-reviews before pushing; the full test suite runs once, at
merge (CI on the pushed commit, then `vsdlc merge`), plus the readiness run; the tests-can-fail
proof is done once, in readiness; reviews are read-only from a diff bundle; later rounds read only
the delta; one `vsdlc reply --file` call answers a whole round.

## Rules for dispatching

- **Tell an agent only where to look:** the repository path, the pull-request number
  (the issue number, for the developer and for the UX brief), for a reviewer or the adjudicator the
  diff bundle folder (below) and the safety-critical flag, and for a re-review the commit already
  reviewed. Never pass on how the change was written, what you think of it, or what
  an earlier agent concluded; everything a role needs is on the issue or the pull
  request. That is what keeps each role independent.
- **A new agent for every review round, every QA or UX run and for the sign-off.** Never
  reuse one.
- **One agent in the checkout at a time.** They share the working tree and its build
  output. Wait for one to finish before starting the next.
- **Before each dispatch**, check out the pull request's head and confirm the working tree
  is clean. Rebuild only when the head commit changed since the last build and the next phase
  runs code (QA and UX do; a read-only review or sign-off does not).
- **Stage the diff bundle.** Before dispatching a reviewer or the adjudicator, run
  `vsdlc diff --pr <number>` (round 1) or `vsdlc diff --pr <number> --since <last reviewed sha>`
  (later rounds), and name the printed folder in the dispatch. The bundle is `stat.txt`, `index.txt`
  (a `<path>` and `<patch file name>` line per changed path) and one `.patch` per changed path; the reviewer reads it instead of the whole pull request, and a
  later round reads only the delta.
- **State the safety-critical flag.** You, the supervisor, set it in the dispatch: yes when the
  change touches code that pushes, merges, posts to GitHub, or decides what is allowed, otherwise no.
  Only when it is yes do the reviewer and the adjudicator try to break those guards by experiment.
- **Budget.** A step that passes about 15 minutes stops and reports what is taking the time,
  instead of carrying on. The three-round cap below is unchanged.
- **After any push**, wait until `gh pr view <n> --json headRefOid` shows the new
  commit and the checks have finished before the next phase. GitHub takes a few
  seconds to see a push.
- Read each agent's report and check it against the pull request: the review, replies
  or sign-off it says it posted must be there. An agent that reports having handed the
  work to another agent has done nothing; look at the pull request before
  re-dispatching.

## Asking the human

The toolkit's agents do not decide alone when two or three valid paths are open. This is the one
full statement; every other file points here.

**When to ask.**
1. A requirement can be read two ways, or the criteria do not cover a case that changes what is built.
2. There are two or three reasonable ways to build something that differ in behaviour, cost or
   risk: where data lives, what happens on an error, a dependency, a public name or format.

**When not to ask.** The repository, its standards or the issue already answer it; there is a
conventional default; or the choice is internal and invisible (naming a local helper, file layout
inside existing conventions). Asking about those wastes the human's time. Disputes stay with the
adjudicator, and the merge go-ahead stays as `autonomy` sets it.

**The form.** One question that stands on its own without the conversation; 2 to 4 options, each
with one line on what it means and what it costs; the recommended option first, marked
"(Recommended)", with the reason in one sentence; and one word saying whether the work waits:
`wait` or `continue`.

**Wait or continue.** `wait` when the answer changes what is built, where it goes (a branch, a
repository, a public interface), or is hard to undo. `continue` for a small, reversible choice:
proceed on the recommended option and list the question, the option taken and why under "Needs
your decision" in the report.

**Who asks.** Only the supervisor talks to the human. A role agent (product-owner, ux-engineer,
developer, remediator, qa-engineer, reviewer, adjudicator) that hits an ask point of kind `wait`
stops, changes nothing further, and puts the question in its final report in this exact block so
the supervisor can lift it out:

```
**Question for the human** (wait)
<the question>
1. <option> (Recommended): <what it means; why>
2. <option>: <what it means>
```

For kind `continue` it uses the same block marked `(continue)`, takes option 1, and carries on.
The supervisor asks the human, with the harness's question tool when there is one and otherwise in
plain text in the same form, and then dispatches a NEW agent of that role with the answer stated in
the dispatch ("The human decided: ..."). This is the one exception to "Tell an agent only where
to look": a human's decision is a requirement.

**Record the answer** where the next role will read it: a comment on the issue beginning
`**Decision**`, followed by the question and the chosen option (in a fork, in the fork pull
request's description, never on the upstream project). The developer reads those comments with the
issue; the reviewer and adjudicator treat a recorded decision as a stated requirement.

**Nobody answers.** A `wait` question with no human available stops the cycle; the report is the
question. Never turn a `wait` question into an assumption.

## When to stop and hand to the human

Stop, report, and wait when any of these happens:

- Three review rounds have run and a blocking thread is still open.
- A step has passed about 15 minutes: report what is taking the time.
- A QA or UX report is still a fail after two rounds of remediation.
- A QA or UX agent stopped without posting a report, or its report fails only because
  something could not be tested: it had no browser, or the product would not run.
- The same finding has come back after being answered as fixed.
- A check is red for a reason the change did not cause.
- The adjudicator upheld a finding and the remediator still has not fixed it.
- A `wait` question is open and no human has answered it (see "Asking the human").
- A tool refused something and the cause is not yours to fix: a permission, a missing
  credential, a push that landed on the wrong branch.
- `autonomy` does not allow the next step: at `L0`, every command that changes GitHub;
  at `L1`, the merge. A fork is fixed at `L1`.

In a fork, add: the upstream project's own rules forbid or restrict AI-assisted
contributions, the issue is taken or already has a pull request, or `vsdlc pr` says the
fork's main has commits upstream does not.

Never get past a refusal by running `git` or `gh` directly in place of `vsdlc`, and
never force-push, at any autonomy level.

## Report

When the cycle ends or stops, give: the issue and pull request, the phase reached, the UX
brief if one was written, each review round in one line (commit, findings, blocking
count), how each thread was closed, the QA and UX verdicts at the head commit, the
sign-off verdict, the merge commit or the reason it stopped, and any follow-up issues
opened (or that there were none). End with a "Needs your decision" block: every `continue` question
with the option taken, and any UX brief "Open questions" item not yet answered (see "Asking the
human").
