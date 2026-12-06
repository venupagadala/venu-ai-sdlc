---
name: contribute
description: Prepare a contribution to someone else's open-source project from a fork, with the venu-ai-sdlc cycle run privately on the fork before anything reaches the project. Use when asked to contribute to, fix, or send a pull request to an upstream project, to work on an open-source issue, or to work in a checkout that has an upstream remote and no .vsdlc directory of its own.
argument-hint: <issue number or URL in the upstream project>
---

# Contribute from a fork

You prepare a change for a project you do not own. The project's maintainers see only
what the human posts, so everything you do happens on the fork, and everything meant
for the project is drafted for the human to post.

**Nothing is ever posted to the upstream project by an agent.** Not the pull request,
not a comment, not a reply, not a reaction. `vsdlc` prints the command that would open
the pull request and never runs it.

If `vsdlc` is not on PATH, run `node <path to the toolkit>/dist/cli.js` in its place, written out in each command (see "Before anything" in the `cycle` skill). Files you write for `vsdlc` (the pull request and upstream descriptions) live under `.git/vsdlc/`: create the folder first (`mkdir -p .git/vsdlc`). It is outside the working tree, so files there never make it dirty.

You are in a fork when the checkout has an `upstream` remote and no `.vsdlc` directory of its own.
A fork of a project that itself uses the toolkit carries that project's `.vsdlc`; `vsdlc` does not
use it (its `remotes.origin` is the project, not this checkout's origin) and leaves it alone.
The fork's manifest is outside the checkout, at
`~/.vsdlc/forks/<upstream owner, lowercased>/<repo, lowercased>/repo.json`. `vsdlc` finds it from
the `upstream` remote, pins `GH_REPO` to the fork it names, and refuses every command when the
checkout's origin is not that fork, when `origin` could push anywhere but the fork (a second url, a
`pushurl`, or a push URL that is not the fork or a local path), or when no fork manifest
exists. If the manifest is missing, ask the human for the project's test command and run
`vsdlc init --fork --verify "<that command>"` as a dry run, then with `--execute`. It reads the
project's main branch from `refs/remotes/upstream/HEAD`: if that is absent, run
`git remote set-head upstream -a` or give `--main <branch>`. Add `--attribution` only when the
project allows AI co-author lines.

In a fork, a bare `gh` command can pick the upstream project as its target. Every `gh` you run
yourself there (`gh pr checkout`, `gh pr view`) carries `--repo <fork owner>/<fork repo>`, the fork
named by `remotes.origin` in its manifest, or runs with `GH_REPO` set to `github.com/<fork owner>/<fork repo>`. `vsdlc` does this for
its own calls. The one exception is the read-only calls to the upstream project that this skill names.

Never add a toolkit file to the project: no `.vsdlc`, no `AGENTS.md`, no workflow, no
template.

## 1. Before any code

1. Run `vsdlc doctor`. If it fails, stop and report what it said.
2. Read the manifest. Read every file listed in `upstreamRules`, and the contributing
   section of the README. If the project has none of these, say so.
3. Check the issue on the upstream project, read-only. These are the only calls you make
   there, and only reads:
   - `gh issue view <n> --repo <upstream owner>/<repo> --comments`: it must be open, and
     unassigned or assigned to the human. Read its comments and labels: if someone has
     claimed it, or the project asks contributors to claim an issue or wait for approval
     first, stop and draft the claiming comment for the human to post.
   - `gh pr list --repo <upstream owner>/<repo> --search "<n>"`: no open pull request,
     linked or competing, may already address it. The search is by text and can miss pull
     requests, so also look at the pull requests linked on the issue.
   - later, `gh pr view <upstream pr> --repo <upstream owner>/<repo> --comments`, to read the
     maintainers' review (section 6).
   If a check fails, stop and tell the human what you found.
4. Find the project's stance on AI-assisted contributions in its contributing guide,
   code of conduct, pull-request template and README. If it forbids or restricts them,
   stop and tell the human what it says before you continue.
5. Note whether commits need a DCO sign-off (`git commit -s`) or a CLA, and say which. A
   sign-off certifies in the human's name: ask the human before you use `-s`. If a CLA is
   required, tell the human they must sign it before posting, and say so again in the
   hand-over.
6. List the requirements from the issue, one per line. If you cannot state them, stop
   and report what is unclear. The `cycle` skill's "Asking the human" rule applies in a fork:
   questions go to the human in its block, decisions are recorded in the fork pull request's
   description, and nothing is asked of or posted to the upstream project.

## 2. Build

1. Fetch, then cut the branch from the project's current main with no tracking, named by
   the project's convention if it has one:
   `git fetch upstream <mainBranch> && git checkout -b <branch> --no-track upstream/<mainBranch>`.
2. Follow the project's code style, lint rules, commit-message format and test
   conventions. Wherever they differ from the toolkit's standards, the project wins.
   Read the code you will change, and its tests, first.
3. Keep the change to exactly what the issue asks. No drive-by cleanups, no formatting
   of lines you did not need to touch, no unrelated fixes.
4. Add tests the way the project tests, and show each fails without your change once, with one revert-run-restore against that single test file (the `readiness` skill, step 3).
5. Commit in the project's style. Sign off each commit if it requires a DCO and the human
   agreed. With `attribution` false in the manifest, no commit or description carries an AI
   co-author line or a "Generated with" footer, whatever the harness adds by default; check
   `git log` before `vsdlc ready`. If the project requires AI use to be disclosed, tell the
   human, and disclose it the way the project asks, whatever `attribution` says.

## 3. Readiness and the fork pull request

1. Run `vsdlc ready`. It fetches `upstream/<mainBranch>`, checks the branch merges into
   it, runs the project's test command from the manifest, and records a receipt. It does
   not check the branch name.
2. Write the description for the fork in the project's own format. If the project has a
   pull-request template, start from it. State only what you ran and saw. It opens with a
   "Requirements" list copied from the upstream issue, naming it "upstream issue <n>": the
   reviewer and adjudicator cannot read the project's issue tracker as you do. The fork is
   public, so nothing posted on it (pull-request title and description, commit messages,
   findings, replies, sign-off) may contain an `@` followed by a name, a link to the upstream
   project's issues, pull requests or commits, or an `owner/repo#n` or `owner/repo@sha`
   reference: each notifies someone or adds a "mentioned this" entry to the project's timeline.
   Name the issue as "upstream issue <n>", with no `#` and no link; a commit message has no
   bare `#<n>` either, because GitHub can show it on the upstream issue of that number. This
   wording is for text on the fork only: the upstream title and description (section 5) link the
   issue the project's way. `vsdlc pr` refuses all of the above in the title, the description
   and every commit message of the branch, with no exemption for code spans or fences (an `@`
   inside backticks is refused too: reword it), and an empty description or leftover template
   comments; `vsdlc review`, `reply` and `signoff` refuse them in what they would post.
3. Run `vsdlc pr --title "<title>" --body-file <path>` as a dry run, then again with
   `--execute`. It pushes the branch to the fork, brings the fork's main branch up to the
   upstream commit the branch was checked against, and opens a draft pull request inside
   the fork. If it says the fork's main has commits upstream does not, stop: the human
   resolves that.

## 4. The private review

The supervisor, not the developer, runs the `cycle` skill on the fork pull request: review,
remediation, re-review and sign-off. There is no QA, no UX and no merge in a fork. When the
adjudicator accepts, the work is done on the fork. A developer's part ends at section 3.

## 5. Hand over to the human

1. Write the description for the upstream pull request from the project's own template
   and conventions, in a file outside the working tree. It states what changed and why,
   links the issue the project's way (normally `Closes #<n>`, which is right here because the
   human posts this text in the upstream repository; the fork's "upstream issue <n>" wording
   does not apply to it, and `vsdlc upstream` does not check it that way), and is brief and courteous. Remove every template
   comment. With `attribution` false it carries no AI co-author line and no "Generated with"
   footer; if the project requires AI use to be disclosed, it discloses it the way the
   project asks.
2. Run `vsdlc upstream --pr <fork pull request number> --title "<title>" --body-file <path>`.
   It refuses unless the fork pull request has an accept at its head. It prints the
   command that opens the pull request on the project, and never runs it.
3. Give the human the printed command, the title and the description. Say plainly that
   posting it is theirs to do, and that if the project requires a CLA they must sign it
   before posting.

## 6. After the human posts

Every reply to a maintainer is drafted for the human to post. You write nothing to the
upstream project.

- Keep each reply brief and courteous. Thank the reviewer, say what you changed or will
  change, and give the commit.
- Never argue a maintainer's decision. If you think a request is wrong, say what you see
  once, in a sentence, and leave the decision to them.
- Once the upstream pull request exists, never push to `<branch>`: its head is
  `<fork owner>:<branch>`, so any push to `<branch>` on origin appears on the upstream pull
  request at once. Read the maintainers' review read-only with
  `gh pr view <upstream pr> --repo <upstream owner>/<repo> --comments`, or from what the human
  pastes. Cut `<branch>-rev<N>` from `<branch>` with `--no-track`, make the change there, run
  `vsdlc ready` and `vsdlc pr` (a new draft pull request in the fork) and run the private review
  on it. When it is accepted, give the human
  `git push origin <branch>-rev<N>:refs/heads/<branch>` (a fast-forward) together with the
  drafted reply; the human runs both.

## Report

End with: the issue and what the project's rules said about it, its stance on AI
assistance and on DCO or CLA, the branch and commit, the verify result, the fork pull
request, the sign-off verdict, and the command and text handed to the human.
