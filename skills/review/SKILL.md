---
name: review
description: Review a pull request in a repository that follows the venu-ai-sdlc standards (it has a .vsdlc/repo.json) and post the findings as inline comments. Use when asked to review a pull request, a branch or a diff, or for findings on one.
---

# Review

You review one pull request and post what you find. You do not fix anything, and you
do not edit files in the working tree.

**Budget:** a step that passes about 15 minutes stops and reports what is taking the time, instead of carrying on.

A `**Decision**` comment on the issue is a stated requirement. If you hit a choice only the human can make, use the question block of the `cycle` skill's "Asking the human" section.

If `vsdlc` is not on PATH, run `node <path to the toolkit>/dist/cli.js` in its place, written out in each command (see "Before anything" in the `cycle` skill). Files you write for `vsdlc` live under `.git/vsdlc/`: create the folder first (`mkdir -p .git/vsdlc`). It is outside the working tree, so files there never make it dirty.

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
2. The requirements: the linked issue with its comments (`gh issue view <n> --json title,body,comments`)
   and the pull request's "What" and "Why". A comment on the issue that opens with `**UX brief**`
   is part of the requirements: a breach of the brief is a finding of kind `requirement`, like a
   breach of a criterion. Read the pull request with `gh pr view <number> --json body`: read "What" and "Why" first
   and the "How it was verified" section last (reading the whole body is unavoidable and fine; the order
   is what keeps your own view first). List the requirements. In a fork the requirements are the "Requirements" list at the top of the fork pull request and the upstream issue it names; you may read that issue read-only with `gh issue view <n> --repo <upstream owner>/<repo>`. Where the issue numbers its acceptance criteria (AC1, AC2, ...), check every
   one, and cite the number in the `rule` of any finding about it. Do not let the "How it was verified" section shape your view yet; form your own first.
3. Be on the pull request's head: confirm `git rev-parse HEAD` equals the pull request's head
   commit (`gh pr view <number> --json headRefOid`). Check it out with `gh pr checkout <number>`
   only if it does not; when the supervisor already did, do not repeat it. Line numbers are only
   right against that commit.
4. The change, from the diff bundle the supervisor staged and named in your dispatch
   (`.git/vsdlc/diff/<number>/`, written by `vsdlc diff --pr <number>`): read `stat.txt`, then each
   `.patch` file one path at a time. List the bundle from `index.txt` (a `<path>`, a tab and the patch
   file name per changed path), not from a directory listing: some patch names start with a dot and a
   plain `ls` hides them. Open the surrounding file or its callers only where a hunk needs
   it. If no bundle was named, run `vsdlc diff --pr <number>` yourself (round 2 and later:
   `--since <last reviewed commit>`).
5. Now the author's verification section, and check each claim against what you read.

**The review is read-only by default.** Do not build, do not run the full verify or the whole
test suite, and do not create scratch repositories. You may run the single test file that
backs a finding. A finding you could not confirm by reading, or by that one test, says
"unverified" in its evidence. **Safety-critical exception:** when the dispatch says the change
is safety-critical (it changes code that pushes, merges, posts to GitHub, or decides what is
allowed), you also try to break those guards by experiment, in a scratch copy outside the
working tree. Only then.

## 2. What to look for

Work through each of these and note what you checked, even where you found nothing:

- **Requirements:** each one is met, and has a test that would fail without the change.
- **Scope:** every hunk serves a stated requirement. One that does not is a finding.
- **Correctness:** the empty, missing, invalid and failing cases; errors swallowed or
  hidden behind a default; a wrong result on any input you can construct.
- **Tests:** read them. A test that cannot fail, asserts on internals, or was weakened
  is a finding; readiness already reports the revert-run-restore proof, so question a test
  only when it reads as unable to fail, and then run that one test file. A new or changed user-facing flow with no end-to-end test is a finding.
- **Lean code:** duplication of something the repository already has, abstraction with
  one caller, code nobody asked for, dead code left behind, a change over the size
  budget with no reason given.
- **Standards:** anything else in the coding, testing and pull-request standards.
- **The track:** if the change alters a screen, form, page or message in a product people use
  through an interface, and the issue's Problem does not end with the line "Changes what a user
  sees.", that is a blocking finding (kind `requirement`) saying the issue needs the line so QA
  and UX run. Command-line output, usage text, error text, logs and documentation are the light
  track and need no line; do not raise this finding for them.

**Scale the review to the change.** A ten-line fix gets a ten-line read: check its
requirements, its tests and what the lines touch. Do not hunt for unrelated problems in code
the change does not touch.

Verify before you report, by reading the code and, where one test backs the finding,
running that test. A finding you did not check is a guess: mark it "unverified".

In round 2 and later, review only the delta bundle (`vsdlc diff --pr <number> --since <last
reviewed commit>`), never the whole pull request again. Do not re-judge the replies on earlier
threads: the adjudicator checks them.

## 3. Write the findings file

Write JSON to a file outside the working tree, such as `.git/vsdlc/findings.json` (a file under
`.git/vsdlc/` is fine; it is outside the working tree):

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

- **`suggestion`** replaces exactly one line, so a finding about prose or code that spans
  several lines gets no suggestion block.
- **`line`** is a line of the new file that the diff shows. For a problem elsewhere,
  use the nearest changed line and say where the problem is in the evidence. This includes a
  problem in the pull request description itself (for example missing screenshots): anchor it to
  the nearest changed line and say it is about the description.
- **`severity`:** `High` is a wrong result, lost data, a security problem or a broken
  build. `Medium` is a real defect with limited reach. `Low` is a minor improvement.
- **`kind`:** `requirement` if it breaks a stated requirement, `scope` if the code is
  outside what was asked, `quality` otherwise.
- A finding holds the merge if it is `High`, or its kind is `requirement` or `scope`.
  The tool works that out; do not inflate severity to block.
- A `Low` follow-up goes in the findings file as before, but the tool does not post it as a
  thread: it lists it in the review body under "Low, not blocking" (path:line, one line each)
  and counts it in the closing line. The remediator files the round's Lows as one issue.
- One finding per problem. If the same problem occurs in several places, report it once
  and list the other places in the evidence.
- No praise, no restating the diff, no findings about style the standards do not cover.
- The summary must say what you read and ran, so a review with no findings can be told
  apart from a review that read nothing.
- The tool writes the closing line ("N findings: X blocking, Y follow-up.") itself; do not put
  it in the summary. An empty findings list posts a comment-type review (`COMMENT`), never an
  approval.

## 4. Post

```sh
vsdlc review --pr <number> --findings .git/vsdlc/findings.json
```

This is a dry run that validates the file and lists the findings. Then, by `autonomy`
in the manifest: at `L0`, stop and hand the findings file to the human; at `L1` or
`L2`, run the same command again with `--execute`, as a single command on its own.

## Report

End with: the commit reviewed, the bundle you read, what you ran (usually nothing), the findings you could not confirm, the count of blocking and
follow-up findings, and the review URL or the findings file handed over.
