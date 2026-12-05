---
name: contribute
description: Prepare a contribution to someone else's open-source project from a fork, with the venu-ai-sdlc cycle run privately on the fork before anything reaches the project. Use when asked to contribute to, fix, or send a pull request to an upstream project, to work on an open-source issue, or to work in a checkout that has an upstream remote and no .vsdlc directory.
argument-hint: <issue number or URL in the upstream project>
---

# Contribute from a fork

You prepare a change for a project you do not own. The project's maintainers see only
what the human posts, so everything you do happens on the fork, and everything meant
for the project is drafted for the human to post.

**Nothing is ever posted to the upstream project by an agent.** Not the pull request,
not a comment, not a reply, not a reaction. `vsdlc` prints the command that would open
the pull request and never runs it.

You are in a fork when the checkout has an `upstream` remote and no `.vsdlc` directory.
Its manifest is outside the checkout, at `~/.vsdlc/forks/<upstream owner>/<repo>/repo.json`.
`vsdlc` finds it from the `upstream` remote and aims every call to GitHub at the fork.
If the manifest is missing, ask the human for the project's test command and run
`vsdlc init --fork --verify "<that command>"` as a dry run, then with `--execute`.
Add `--attribution` only when the project allows AI co-author lines.

In a fork, a bare `gh` command can pick the upstream project as its target. Every `gh` you run
yourself there (`gh pr checkout`, `gh pr view`, `gh issue create`) carries
`--repo <fork owner>/<fork repo>`, the fork named by `remotes.origin` in its manifest, or runs with
`GH_REPO` set to it. `vsdlc` does this for its own calls. The one exception is the read-only
lookup of the upstream issue in the `contribute` skill.

Never add a toolkit file to the project: no `.vsdlc`, no `AGENTS.md`, no workflow, no
template.

## 1. Before any code

1. Run `vsdlc doctor`. If it fails, stop and report what it said.
2. Read the manifest. Read every file listed in `upstreamRules`, and the contributing
   section of the README. If the project has none of these, say so.
3. Check the issue on the upstream project, read-only. These are the only calls you make
   there, and only reads:
   - `gh issue view <n> --repo <upstream owner>/<repo>`: it must be open, and unassigned
     or assigned to the human.
   - `gh pr list --repo <upstream owner>/<repo> --search "<n>"`: no open pull request,
     linked or competing, may already address it.
   If either fails, stop and tell the human what you found.
4. Find the project's stance on AI-assisted contributions in its contributing guide,
   code of conduct, pull-request template and README. If it forbids or restricts them,
   stop and tell the human what it says before you continue.
5. Note whether commits need a DCO sign-off (`git commit -s`) or a CLA, and say which.
6. List the requirements from the issue, one per line. If you cannot state them, stop
   and report what is unclear.

## 2. Build

1. Fetch, then cut the branch from the project's current main with no tracking, named by
   the project's convention if it has one:
   `git fetch upstream <mainBranch> && git checkout -b <branch> --no-track upstream/<mainBranch>`.
2. Follow the project's code style, lint rules, commit-message format and test
   conventions. Wherever they differ from the toolkit's standards, the project wins.
   Read the code you will change, and its tests, first.
3. Keep the change to exactly what the issue asks. No drive-by cleanups, no formatting
   of lines you did not need to touch, no unrelated fixes.
4. Add tests the way the project tests, and show each fails without your change.
5. Commit in the project's style. Sign off each commit if it requires a DCO. Leave out
   AI co-author lines unless the manifest's `attribution` is true.

## 3. Readiness and the fork pull request

1. Run `vsdlc ready`. It fetches `upstream/<mainBranch>`, checks the branch merges into
   it, runs the project's test command from the manifest, and records a receipt. It does
   not check the branch name.
2. Write the description for the fork in the project's own format. If the project has a
   pull-request template, start from it. Only an empty description and leftover template
   comments are refused. State only what you ran and saw.
3. Run `vsdlc pr --title "<title>" --body-file <path>` as a dry run, then again with
   `--execute`. It pushes the branch to the fork, brings the fork's main branch up to the
   upstream commit the branch was checked against, and opens a draft pull request inside
   the fork. If it says the fork's main has commits upstream does not, stop: the human
   resolves that.

## 4. The private review

Run the `cycle` skill on the fork pull request: review, remediation, re-review and
sign-off. There is no QA, no UX and no merge in a fork. When the adjudicator accepts,
the work is done on the fork.

## 5. Hand over to the human

1. Write the description for the upstream pull request from the project's own template
   and conventions, in a file outside the working tree. It states what changed and why,
   links the issue the project's way, and is brief and courteous. Remove every template
   comment.
2. Run `vsdlc upstream --pr <fork pull request number> --title "<title>" --body-file <path>`.
   It refuses unless the fork pull request has an accept at its head. It prints the
   command that opens the pull request on the project, and never runs it.
3. Give the human the printed command, the title and the description. Say plainly that
   posting it is theirs to do.

## 6. After the human posts

Every reply to a maintainer is drafted for the human to post. You write nothing to the
upstream project.

- Keep each reply brief and courteous. Thank the reviewer, say what you changed or will
  change, and give the commit.
- Never argue a maintainer's decision. If you think a request is wrong, say what you see
  once, in a sentence, and leave the decision to them.
- Make the requested change on the branch, run `vsdlc ready`, push through `vsdlc pr`,
  and run the private review again before the human pushes to the upstream branch.

## Report

End with: the issue and what the project's rules said about it, its stance on AI
assistance and on DCO or CLA, the branch and commit, the verify result, the fork pull
request, the sign-off verdict, and the command and text handed to the human.
