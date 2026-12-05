---
name: cycle
description: Run the whole venu-ai-sdlc pull-request cycle for one issue or one pull request, from implementation through review, remediation and sign-off to merge, in a repository you own that has a .vsdlc/repo.json. Use when asked to run the cycle, take an issue or a branch to merged, drive a pull request to done, or review-and-fix end to end.
argument-hint: <issue number, pull-request number, or nothing for the current branch>
---

# The cycle

You are the supervisor. You take one issue, or one pull request, as far toward merged
as the repository's `autonomy` allows. You sequence the phases and hand each one to the
role that owns it. You do not review, remediate or rule yourself: each of those needs a
context that has not seen the others' reasoning.

One cycle handles one pull request. Finish or stop it before starting another.

## Before anything

1. Run `vsdlc doctor`. If it fails, stop and report what it said.
2. Read `.vsdlc/repo.json`. If `kind` is `fork`, stop: this cycle is for your own
   repositories.
3. Read the three files in `.vsdlc/standards/`.

## Find where you are

The cycle can be picked up from any point, in any session. Work out the phase from the
repository and GitHub, never from memory:

Find the commit the last review covered, and read the open threads:

```sh
gh api "repos/{owner}/{repo}/pulls/<n>/reviews" --jq '[.[] | select(.body != "")][-1].commit_id'
vsdlc threads --pr <n>
```

The filter matters: GitHub records every thread reply as a review with an empty body, so
without it the "last review" would be the latest reply. Take the first row that matches:

| What you find | Start at |
|---|---|
| An issue that changes what a user sees, with no UX brief and no "not needed" note on it, and no branch or pull request for it | 1. UX brief |
| An issue, and no branch or pull request for it | 2. Implement |
| A branch with commits and no pull request | 3. Readiness and raise |
| An open pull request that has never been reviewed | 4. Review |
| An open thread with no reply, or a blocking thread answered any way other than disputed | 5. Remediation |
| The head commit is newer than the last review's commit | 6. Re-review, from that commit |
| The latest QA or UX report is a fail at the head commit only because something could not be tested: every result that is not a pass is `blocked`, or an area whose notes start "blocked:" | Stop and hand to the human |
| The latest QA or UX report is a fail at the head commit for any other reason | 5. Remediation, with that report |
| The last review covers the head commit, and no sign-off does. Open blocking threads, if any, are all disputed, and a report that is due is missing at the head commit | 7. QA and UX review |
| The last review covers the head commit, and no sign-off does. Open blocking threads, if any, are all disputed, and every report that is due is in at the head commit, or none is due | 8. Sign-off |
| The latest sign-off is a reject at the head commit | 5. Remediation |
| The latest sign-off is an insufficient at the head commit | Supply what it asks for, then 8. Sign-off; if you cannot, stop and hand to the human |
| The latest sign-off is an accept at the head commit | 9. Merge |

**Finding a report.** The latest QA report is the latest visible comment on the pull
request from this account whose first line starts `**QA: `, and the UX report likewise
with `**UX: `. A first line reads `**QA: pass** at <sha>` or `**QA: fail** at <sha>`. A
report counts only if its sha is the head commit: any later push makes it out of date.

```sh
gh pr view <n> --json comments --jq '[.comments[] | select(.viewerDidAuthor and (.isMinimized | not)) | .body | split("\n")[0] | select(startswith("**QA: "))] | last'
```

Use `**UX: ` for the UX report. The UX brief is the same kind of lookup on the issue
(`gh issue view <n> --json comments`), for a comment whose first line is `**UX brief**`,
or `**UX brief: not needed**` where phase 1 decided against one.

**Does the issue change what a user sees?** It does if its Problem ends with the line
"Changes what a user sees." or, failing that, if its criteria describe a screen,
message, form or visible output. A `**UX brief: not needed**` note on the issue settles
it as no, for the brief and for the UX review alike. Decide it once and keep to it.

**Which reports are due.** QA is due when the pull request closes exactly one issue:
`vsdlc qa` tests against that issue's criteria and refuses anything else. UX is due
when the issue changes what a user sees, or `require` in the manifest includes `ux`.
Every report that is due gates the cycle: a fail goes back to remediation whether or
not `require` names the role. `require` only decides what `vsdlc signoff` and
`vsdlc merge` refuse without.

If `require` includes `qa` and the pull request does not close exactly one issue, stop
and hand to the human: the report the merge needs cannot be written.

Say which phase you are starting at and why.

## The phases

| # | Phase | Who | How |
|---|---|---|---|
| 1 | UX brief | `ux-engineer` agent | Only when the issue changes what a user sees. Dispatch with the issue number; it posts the brief on the issue |
| 2 | Implement | the human, or the `developer` agent | The human writes it with you, or you dispatch `developer` with the issue number. A UX brief on the issue is part of the requirements; the developer reads it with `gh issue view <n> --comments` |
| 3 | Readiness and raise | whoever implemented | The `readiness` skill, ending in an open pull request |
| 4 | Review | `reviewer` agent | Dispatch with the pull-request number. Round 1 covers the whole change |
| 5 | Remediation | `remediator` agent | Dispatch with the pull-request number, and for a failing report, say which one: QA or UX |
| 6 | Re-review | `reviewer` agent, a new one | Dispatch with the pull-request number and the commit the last round reviewed. It covers only what changed since |
| 7 | QA and UX review | `qa-engineer` agent when QA is due, and `ux-engineer` agent when UX is due | Dispatch each with the pull-request number, one after the other, on the head commit. Run both even when the first fails, so remediation gets everything at once |
| 8 | Sign-off | `adjudicator` agent | Dispatch with the pull-request number |
| 9 | Merge | you | The `merge` skill |

After phase 4 or 6:
- New findings were posted: go to 5, then 6.
- No new findings: go to 7, or straight to 8 when no report is due. This includes the case where the only open threads are
  blocking findings the remediator disputed: ruling on those is the adjudicator's job.

After phase 1:
- The brief is on the issue: go to 2.
- The `ux-engineer` reported that the issue changes nothing a user sees: record it, so
  no later session asks again, then go to 2 with no brief. At `L1` or `L2`:
  `gh issue comment <n> --body "**UX brief: not needed** <its reason, in one line>"`.
  At `L0`, give the human that command.
- It stopped for any other reason without posting: stop and hand to the human.

After phase 7:
- Every report that is due is a pass at the head commit: go to 8.
- A report is a fail because something could not be tested (a criterion is `blocked`,
  or an area's notes start "blocked:") and nothing else is wrong: stop and hand to the
  human. There is nothing for the remediator to fix.
- Any other fail: go to 5 with that report as the input. When the
  remediator has pushed, go to 6 to review the new commits, then run the failed role
  again at the new head, in 7. A role that passed at an older commit runs again too,
  because its report no longer matches the head.

After phase 8:
- `accept`: go to 9. The adjudicator will have closed any dispute it overruled.
- `reject`: go to 5, then 6, then 7 for every report no longer at the head, then 8
  again. The reasons are in the sign-off comment on the pull request, where the
  remediator reads them. A finding the adjudicator upheld must now be fixed; it cannot
  be disputed a second time.
- `insufficient`: supply what it asks for if you can, then 8 again; otherwise stop.

## Rules for dispatching

- **Tell an agent only where to look:** the repository path, the pull-request number
  (the issue number, for the developer and for the UX brief), and for a re-review the commit already
  reviewed. Never pass on how the change was written, what you think of it, or what
  an earlier agent concluded; everything a role needs is on the issue or the pull
  request. That is what keeps each role independent.
- **A new agent for every review round, every QA or UX run and for the sign-off.** Never
  reuse one.
- **One agent in the checkout at a time.** They share the working tree and its build
  output. Wait for one to finish before starting the next.
- **Before each dispatch**, check out the pull request's head, confirm the working tree
  is clean, and rebuild, so the agent reads and runs the commit it will be judged on.
- **After any push**, wait until `gh pr view <n> --json headRefOid` shows the new
  commit and the checks have finished before the next phase. GitHub takes a few
  seconds to see a push.
- Read each agent's report and check it against the pull request: the review, replies
  or sign-off it says it posted must be there. An agent that reports having handed the
  work to another agent has done nothing; look at the pull request before
  re-dispatching.

## When to stop and hand to the human

Stop, report, and wait when any of these happens:

- Three review rounds have run and a blocking thread is still open.
- A QA or UX report is still a fail after two rounds of remediation.
- A QA or UX agent stopped without posting a report, or its report fails only because
  something could not be tested: it had no browser, or the product would not run.
- The same finding has come back after being answered as fixed.
- A check is red for a reason the change did not cause.
- The adjudicator upheld a finding and the remediator still has not fixed it.
- A tool refused something and the cause is not yours to fix: a permission, a missing
  credential, a push that landed on the wrong branch.
- `autonomy` does not allow the next step: at `L0`, every command that changes GitHub;
  at `L1`, the merge.

Never get past a refusal by running `git` or `gh` directly in place of `vsdlc`, and
never force-push, at any autonomy level.

## Report

When the cycle ends or stops, give: the issue and pull request, the phase reached, the UX
brief if one was written, each review round in one line (commit, findings, blocking
count), how each thread was closed, the QA and UX verdicts at the head commit, the
sign-off verdict, the merge commit or the reason it stopped, and any follow-up issues
opened.
