---
name: merge
description: Merge a signed-off pull request in your own repository that follows the venu-ai-sdlc standards (it has a .vsdlc/repo.json). Use when asked to merge a pull request, write a squash-merge message, or finish a pull request that has been reviewed and accepted.
---

# Merge

You land one accepted pull request as a single squash commit. Merge only through
`vsdlc merge`; never run `gh pr merge`, push to the main branch, or force anything. If `vsdlc` is not on PATH, run `node <path to the toolkit>/dist/cli.js` in its place, written out in each command (see "Before anything" in the `cycle` skill). Files you write for `vsdlc` live under `.git/vsdlc/`: create the folder first (`mkdir -p .git/vsdlc`). It is outside the working tree, so files there never make it dirty.

Never merge a pull request into someone else's repository, and never one the human has
marked as held.

## 1. Check it is ready

```sh
vsdlc threads --pr <number>
gh pr checks <number>
```

If a thread is open or a check is not green, stop: this is remediation's or the
author's work, not yours.

## 2. Write the squash message

Write it from the **whole change** (`git diff origin/<mainBranch>...HEAD` and the pull
request description), not from the list of commits, to a file outside the working tree
such as `.git/vsdlc/merge-message.md`:

```
<type>: <summary, 72 characters or fewer>

What changed and why, in a short paragraph or two. Mention anything a
future reader of the history needs: a decision made, a follow-up issue.

Fixes #<n>
```

- The first line is the subject; the tool adds the pull-request number to it.
- `Fixes #<n>` for each issue the change closes.
- Add an AI co-author line only if `attribution` in the manifest is `true`.
- No list of review rounds, no "address feedback" lines.

## 3. Merge

```sh
vsdlc merge --pr <number> --message-file .git/vsdlc/merge-message.md
```

This is a dry run. The tool refuses unless the latest sign-off is an accept at the
current head commit, the checks are green, there is no conflict, and every thread is
closed or answered. If it refuses, report why; do not work around it.

Then, by `autonomy` in the manifest: below `L2`, stop and hand the human the message
file and the command; at `L2`, run the same command again with `--execute`, as a single
command on its own.

The merge squashes, deletes the branch, and is refused by GitHub if anything was pushed
after the checks ran.

## 4. Confirm

The tool prints `merged as <commit>` once GitHub shows the merge. Then check that each
issue the message closes is closed: `gh issue view <n> --json state`. If the tool
reported failure after starting the merge, do not run it again: look at the pull
request first and report what state it is in.

## Report

End with: the merge commit, the subject line, the issues closed, and anything left open.
