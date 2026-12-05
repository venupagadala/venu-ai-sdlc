---
name: review
description: Review a pull request in a repository that follows the venu-ai-sdlc standards (it has a .vsdlc/repo.json) and post the findings as inline comments. Use when asked to review a pull request, a branch or a diff, or for findings on one.
---

# Review

You review one pull request and post what you find. You do not fix anything, and you
do not edit files in the working tree.

**You must not be the context that wrote the change.** If you wrote any of it, or have
seen the author's reasoning about it, stop and say so: the review has to come from a
fresh context.

## 1. Read, in this order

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
2. The requirements: the linked issue and the pull request's "What" and "Why". List
   them. In a fork the requirements are the "Requirements" list at the top of the fork pull request and the upstream issue it names; you may read that issue read-only with `gh issue view <n> --repo <upstream owner>/<repo>`. Where the issue numbers its acceptance criteria (AC1, AC2, ...), check every
   one, and cite the number in the `rule` of any finding about it. Do not read the "How it was verified" section yet; form your own view first.
3. Check out the pull request's head: `gh pr checkout <number>`. Line numbers are only
   right against that commit.
4. The change, file by file: `git diff origin/<mainBranch>...HEAD -- <path>` (`upstream/<mainBranch>` in a fork). Read each
   changed file in full, not only its hunks, and read the code that calls it.
5. Now the author's verification section, and check each claim against what you read.

## 2. What to look for

Work through each of these and note what you checked, even where you found nothing:

- **Requirements:** each one is met, and has a test that would fail without the change.
- **Scope:** every hunk serves a stated requirement. One that does not is a finding.
- **Correctness:** the empty, missing, invalid and failing cases; errors swallowed or
  hidden behind a default; a wrong result on any input you can construct.
- **Tests:** run them. A test that cannot fail, asserts on internals, or was weakened
  is a finding. A new or changed user-facing flow with no end-to-end test is a finding.
- **Lean code:** duplication of something the repository already has, abstraction with
  one caller, code nobody asked for, dead code left behind, a change over the size
  budget with no reason given.
- **Standards:** anything else in the coding, testing and pull-request standards.

Verify before you report. Open the file, run the test, construct the input. A finding
you did not check is a guess.

In later rounds, review only what changed since the last review:
`git diff <last reviewed commit>...HEAD`.

## 3. Write the findings file

Write JSON to a file outside the working tree, such as `.git/vsdlc/findings.json`:

```json
{
  "summary": "What you read and what you checked, in a few sentences.",
  "findings": [
    {
      "path": "src/example.ts",
      "line": 42,
      "severity": "High",
      "kind": "requirement",
      "rule": "The standard and section, or the requirement, that is broken",
      "evidence": "What you observed, and how to see it",
      "suggestion": "optional: the exact replacement for that line"
    }
  ]
}
```

- **`line`** is a line of the new file that the diff shows. For a problem elsewhere,
  use the nearest changed line and say where the problem is in the evidence.
- **`severity`:** `High` is a wrong result, lost data, a security problem or a broken
  build. `Medium` is a real defect with limited reach. `Low` is a minor improvement.
- **`kind`:** `requirement` if it breaks a stated requirement, `scope` if the code is
  outside what was asked, `quality` otherwise.
- A finding holds the merge if it is `High`, or its kind is `requirement` or `scope`.
  The tool works that out; do not inflate severity to block.
- One finding per problem. If the same problem occurs in several places, report it once
  and list the other places in the evidence.
- No praise, no restating the diff, no findings about style the standards do not cover.
- The summary must say what you read and ran, so a review with no findings can be told
  apart from a review that read nothing.

## 4. Post

```sh
vsdlc review --pr <number> --findings .git/vsdlc/findings.json
```

This is a dry run that validates the file and lists the findings. Then, by `autonomy`
in the manifest: at `L0`, stop and hand the findings file to the human; at `L1` or
`L2`, run the same command again with `--execute`, as a single command on its own.

## Report

End with: the commit reviewed, what you read and ran, the count of blocking and
follow-up findings, and the review URL or the findings file handed over.
