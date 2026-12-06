---
name: readiness
description: Take a finished branch to an open pull request in a repository that follows the venu-ai-sdlc standards (it has a .vsdlc/repo.json). Use when asked to make a branch ready for review, check PR readiness, write a pull-request description, or raise or open a pull request.
---

# Readiness and raise

You take the checked-out branch from "the code is written" to "the pull request is
open". You do not review the change and you do not merge it.

**Budget:** a step that passes about 15 minutes stops and reports what is taking the time, instead of carrying on.

If `vsdlc` is not on PATH, run `node <path to the toolkit>/dist/cli.js` in its place, written out in each command (see "Before anything" in the `cycle` skill). Files you write for `vsdlc` live under `.git/vsdlc/`: create the folder first (`mkdir -p .git/vsdlc`). It is outside the working tree, so files there never make it dirty.

The `vsdlc` command enforces the mechanical parts. When it refuses, fix the cause; never
work around it, and never run `git push` or `gh pr create` yourself in its place.

In a fork, the `contribute` skill governs, and these steps change: the manifest is the one
under `~/.vsdlc/forks/` that `vsdlc` finds from the `upstream` remote, the diff is against
`upstream/<mainBranch>`, the title and description follow the project's own conventions and
pull-request template instead of the toolkit's four sections (an empty one, or one with
template comments left in, is refused), and `vsdlc pr` opens a draft pull request inside the
fork. The description opens with a "Requirements" list copied from the upstream issue and named
"upstream issue <n>". The fork is public: nothing on it (description, commit messages) may contain an
`@` followed by a name (also in backticks), a link to the upstream project's issues, pull requests or
commits, an `owner/repo#n` or `owner/repo@sha` reference, or, in a commit message, a bare `#<n>`; `vsdlc pr`
refuses all of them; so in a fork write "upstream issue <n>" in place of `Fixes #<n>` below, with no `#`
and no link. With `attribution` false, add no AI co-author line or
"Generated with" footer.

## 1. Read first

1. `.vsdlc/repo.json`. If it is missing, stop and say so: the repository has not been
   set up with `vsdlc init`.
2. `.vsdlc/standards/coding.md`, `testing.md` and `pull-requests.md`.
3. The issue or request this branch answers: `gh issue view <n> --json title,body,comments`. Read the
   body and the comments; a comment that opens with `**UX brief**` is part of the requirements
   (the latest one counts). List its requirements, one per line. If
   the issue numbers its acceptance criteria (AC1, AC2, ...), those are the
   requirements: use the numbers everywhere below. If you cannot state the
   requirements, stop and ask. A `**Decision**` comment is a requirement too. If a criterion
   can be read two ways, or a design choice that differs in behaviour, cost or risk arises, use the
   question block of the `cycle` skill's "Asking the human" section: a `wait` question stops you
   before you write code for that part.
4. The whole change: `git diff origin/<mainBranch>...HEAD`.

## 2. Map the change

Build two tables. Both must be complete before you continue.

- **Requirement to test.** For each requirement, cited by its number when it has one
  ("AC2: ..."), the test that proves it, by name. Criteria that one test covers may share a
  row ("AC1, AC2: ..."). A requirement with no test means a test is missing: write it.
- **Hunk to requirement.** For each changed hunk, the requirement it serves. A hunk
  that serves none is out of scope: remove it from the branch.

## 3. Prove the tests can fail

This is the one place the proof is done for new code; review, remediation and sign-off rely
on your report of it and do not repeat it. For the test of each requirement, do one
revert-run-restore: revert the change it covers, run that single test file (for example
`npm run build && node --test dist/<file>.test.js`, never the whole suite), see the test fail,
restore the change. A mutation that does not compile proves nothing: it must build and then
fail the test. For a TypeScript project the revert is any edit that builds. For a project with
no build step, stash the source file instead: `git stash push <the source file>`, run the single
test file, expect a failure, then `git stash pop`. Report how many mutations you applied and how many survived. A test that still
passes is not testing the change; fix the test and run it again.

Work fast: run only the affected test file while you build, and the full verify once, in
step 5.

Name the branch `<type>/<issue>-<slug>`, the slug being two to four lowercase words from the
issue title joined by hyphens. Commits end with the co-author line the harness supplies for your
model when the manifest's `attribution` is true, and carry none when it is false.

## 4. Self-check

Answer the five questions in section 6 of the coding standard. Act on any answer that
calls for a change, then commit.

## 5. Run the readiness check

```sh
vsdlc ready
```

It requires a working branch, a clean tree, no conflict with the base, and a green
verify command, and it records a receipt for the exact commit. Any new commit after
this needs it run again.

If verify fails because of something the branch did not cause, report that; do not
skip, retry into green, or edit the check.

## 6. Write the description

Start from `.github/pull_request_template.md` and write the result to a file outside
the working tree, such as `.git/vsdlc/pr-body.md`. Fill every section and remove every
template comment:

- **What:** two or three sentences.
- **Why:** the reason, with `Fixes #<n>` when it closes an issue (in a fork: "upstream issue <n>").
- **How it was verified:** the commands you ran and their results, the
  requirement-to-test table from step 2, which tests you proved can fail, and before
  and after screenshots for any visible change.
- **Risk and rollback:** what could break and how to undo it.
- **Decisions taken** (only when there were any): every `continue` choice, as the question, the
  option taken and why.

State only what you ran and saw. If something was not verified, say so.

## 7. Raise

```sh
vsdlc pr --title "<type>: <summary>" --body-file .git/vsdlc/pr-body.md
```

This is a dry run: it checks the receipt, title and description, and prints the push
and create commands. In your own repository it opens a normal (non-draft) pull request, because
readiness is complete by then; in a fork it opens a draft. Then act according to `autonomy` in the manifest:

| Autonomy | What you do |
|---|---|
| `L0` | Stop. Give the human the title, the description file and the printed commands. |
| `L1`, `L2` | Run the same command again with `--execute`, as a single command on its own. |

After `--execute`, report the pull-request URL it printed. `--execute` also prints git's own
result line for the push (`<old>..<new>  HEAD -> <branch>` or `[new branch]`); read the branch on
the right of the arrow. If it names any branch other than the working branch, stop and report it;
do not try to repair it.

## Report

End with: the branch and commit, the verify result, the two tables, the mutations applied
and how many survived, the tests proven to fail without the change, anything left unverified, and the pull-request URL or the
commands handed over.
