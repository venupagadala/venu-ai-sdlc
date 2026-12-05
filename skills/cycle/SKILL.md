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
| An issue, and no branch or pull request for it | 1. Implement |
| A branch with commits and no pull request | 2. Readiness and raise |
| An open pull request that has never been reviewed | 3. Review |
| An open thread with no reply, or a blocking thread answered any way other than disputed | 4. Remediation |
| The head commit is newer than the last review's commit | 5. Re-review, from that commit |
| The last review covers the head commit, and no sign-off does. Open blocking threads, if any, are all disputed | 6. Sign-off |
| The latest sign-off is a reject at the head commit | 4. Remediation |
| The latest sign-off is an insufficient at the head commit | Supply what it asks for, then 6. Sign-off; if you cannot, stop and hand to the human |
| The latest sign-off is an accept at the head commit | 7. Merge |

Say which phase you are starting at and why.

## The phases

| # | Phase | Who | How |
|---|---|---|---|
| 1 | Implement | the human, or the `developer` agent | The human writes it with you, or you dispatch `developer` with the issue number |
| 2 | Readiness and raise | whoever implemented | The `readiness` skill, ending in an open pull request |
| 3 | Review | `reviewer` agent | Dispatch with the pull-request number. Round 1 covers the whole change |
| 4 | Remediation | `remediator` agent | Dispatch with the pull-request number |
| 5 | Re-review | `reviewer` agent, a new one | Dispatch with the pull-request number and the commit the last round reviewed. It covers only what changed since |
| 6 | Sign-off | `adjudicator` agent | Dispatch with the pull-request number |
| 7 | Merge | you | The `merge` skill |

After phase 3 or 5:
- New findings were posted: go to 4, then 5.
- No new findings: go to 6. This includes the case where the only open threads are
  blocking findings the remediator disputed: ruling on those is the adjudicator's job.

After phase 6:
- `accept`: go to 7. The adjudicator will have closed any dispute it overruled.
- `reject`: go to 4, then 5, then 6 again. The reasons are in the sign-off comment on
  the pull request, where the remediator reads them. A finding the adjudicator upheld
  must now be fixed; it cannot be disputed a second time.
- `insufficient`: supply what it asked for if you can, then 6 again; otherwise stop.

## Rules for dispatching

- **Tell an agent only where to look:** the repository path, the pull-request number
  (the issue number, for the developer), and for a re-review the commit already
  reviewed. Never pass on how the change was written, what you think of it, or what
  an earlier agent concluded; everything a role needs is on the issue or the pull
  request. That is what keeps each role independent.
- **A new agent for every review round and for the sign-off.** Never reuse one.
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

When the cycle ends or stops, give: the issue and pull request, the phase reached, each
review round in one line (commit, findings, blocking count), how each thread was closed,
the sign-off verdict, the merge commit or the reason it stopped, and any follow-up
issues opened.
