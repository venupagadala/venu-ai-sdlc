---
name: remediation
description: Resolve the review findings on a pull request in a repository that follows the venu-ai-sdlc standards (it has a .vsdlc/repo.json): check each finding, fix or dispute it, and answer every thread with evidence. Use when asked to address review feedback, remediate findings, respond to review comments, or get a pull request ready for re-review.
---

# Remediation

You take a reviewed pull request to the point where every review thread has an answer
backed by evidence. You do not review the change again and you do not merge it.

Answer threads only through `vsdlc reply`. Never resolve a thread, or reply to one, any
other way.

## 1. Read first

1. `.vsdlc/repo.json` and the three files in `.vsdlc/standards/`.
   In a fork there is no `.vsdlc` in the checkout: read the manifest under `~/.vsdlc/forks/`, the
   project's contribution files it lists in `upstreamRules`, and the toolkit's standards from its own
   `standards/` directory; the project's style wins. A bare `gh` can pick the upstream project, so every
   `gh` you run yourself takes `--repo <the fork in remotes.origin>`.
2. The pull request, its requirements and its comments: `gh pr view <number> --comments`.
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

A finding is a claim, not an order. For each one, check the claim yourself first: open
the file, run the test, reproduce what the evidence describes. Then choose:

| Outcome | When | Allowed on |
|---|---|---|
| **Fixed** | The finding is right and you corrected it | Any thread |
| **Disputed** | The finding is wrong, and you can show why | Any thread |
| **Deferred** | The finding is right but belongs in later work | Follow-ups only, never a blocking thread |

Do not fix a finding you have not confirmed, and do not dispute one to save work.

A disputed thread stays open for the adjudicator to rule on. Never use
`vsdlc reply --overruled`: that ruling is the adjudicator's, never yours.

## 3. Fix

- Fix **every place** the same problem occurs, not only the line commented on. Search
  for the others.
- Add a test that pins the fix, and show it fails without the fix.
- Keep to the finding. No unrelated changes; the coding standard still applies.
- Never fix by weakening a test, silencing a type error, or hiding a failure behind a
  default.
- Commit with a message that says what was fixed. Group related findings in one commit
  if that is clearer.

For a deferred follow-up, open the issue first:
`gh issue create --title "<what>" --body "<the finding, and a link to the thread>"`.

## 4. Verify and push

```sh
vsdlc ready
git push origin HEAD:refs/heads/<branch>
```

Read the push output and confirm the branch on the right of the arrow is the pull
request's branch. Never force-push. At autonomy `L0`, stop here and hand over the
commands in this step and the next.

## 5. Answer every thread

Write each reply to a file outside the working tree, then:

```sh
vsdlc reply --pr <number> --thread <id> --fixed <commit> --body-file <file>
vsdlc reply --pr <number> --thread <id> --disputed --body-file <file>
vsdlc reply --pr <number> --thread <id> --deferred <issue number> --body-file <file>
```

Each is a dry run until given `--execute`; run the dry run, then the same command with
`--execute`, as a single command on its own.

- **Fixed:** say what you changed, where else the problem occurred, and which test
  pins it. The commit must already be pushed. The thread is resolved.
- **Disputed:** give the evidence: the file and line, the test output, the input you
  tried. The thread stays open for a ruling.
- **Deferred:** say why it is not for this pull request. The thread is resolved.

If `--fixed` is refused straight after a push, GitHub has not seen the commit yet. Wait
a few seconds and retry; do not switch to another outcome.

## 6. Confirm

```sh
vsdlc threads --pr <number>
```

It exits 0 when no thread holds the merge and none is unanswered. A disputed blocking
thread keeps it at 1 until someone rules on it; that is expected, and you report it.

## Report

End with: one line per thread (outcome, commit or issue, what was done), the tests added
and shown to fail without their fix, the final `vsdlc threads` summary line, and the
commit a re-review should start from.
