# venu-ai-sdlc

Standards, agent procedures and a small command-line tool, `vsdlc`, for building software
on GitHub with coding agents: lean code, end-to-end tests, and a full pull-request cycle
from an issue to a merged change. It works on two kinds of repository:

- **Your own**, where an agent may carry a change all the way to merged.
- **A fork of someone else's project**, where the cycle runs privately on the fork and
  everything the project's maintainers will see is the human's to post.

`vsdlc` does the parts that must not be left to an agent's judgement and refuses unsafe
ones: it reads the pull request's real base from GitHub, checks the checks, and never
pushes anywhere but where it says. Every command that changes GitHub is a dry run unless
given `--execute`. There are no runtime dependencies; it needs Node 22, `git` and the
[GitHub CLI](https://cli.github.com) signed in with `gh auth login`.

## Install

```sh
git clone https://github.com/venupagadala/venu-ai-sdlc
cd venu-ai-sdlc
npm install && npm run build && npm link
```

The skills and agents that drive the cycle are a Claude Code plugin:

```
/plugin install venu-ai-sdlc --marketplace venupagadala/venu-ai-sdlc
```

The plugin is not yet published to npm; install from the clone.

## Set up your own repository

```sh
cd <your repository>
vsdlc init --verify "<command that must pass before merge>"
vsdlc init --verify "<command that must pass before merge>" --execute
vsdlc doctor
```

`init` writes the manifest (`.vsdlc/repo.json`), a copy of the standards, `AGENTS.md`
(with a `CLAUDE.md` that points at it), a CI workflow that runs the verify command, and
pull-request and issue templates. Files the repository already has are kept. Options:

| Flag | Meaning |
|---|---|
| `--verify "<command>"` | Required. The one command that must pass before merge. The toolkit runs it and never guesses it. |
| `--e2e "<command>"` | The command that runs only the end-to-end tests. |
| `--main <branch>` | The branch pull requests target (default: the current branch). |
| `--autonomy L0\|L1\|L2` | See "Autonomy" (default `L0`). |
| `--no-attribution` | Leave AI co-author lines off commits and pull requests. |
| `--require qa,ux` | Roles whose passing report is needed to sign off and merge. |

`vsdlc sync` updates the copied standards to a newer toolkit version, as a dry run until
`--execute`. `vsdlc doctor` checks the setup (`--offline` skips the checks that need
GitHub).

## Set up a fork

In a clone with an `origin` remote (your fork) and an `upstream` remote (the project),
both on GitHub:

```sh
vsdlc init --fork --verify "<the project's test command>"
vsdlc init --fork --verify "<the project's test command>" --execute
```

This writes one file, `~/.vsdlc/forks/<upstream owner>/<repo>/repo.json`, and nothing in
the checkout: no standards, `AGENTS.md`, workflow or templates. `VSDLC_HOME` replaces
`~/.vsdlc`. The manifest records the project's contribution files that exist (contributing
guide, pull-request template, code of conduct, DCO or CLA notice) as `upstreamRules`;
`--main <branch>` overrides the upstream default branch; `--attribution` allows AI co-author
lines, which are off otherwise. Autonomy is fixed. It refuses when either remote is
missing or not on GitHub, when both are the same repository, when the manifest exists, or
when the checkout has a `.vsdlc` directory. Every other command finds the manifest from the
`upstream` remote, and a checkout that has its own `.vsdlc/repo.json` is an own repository
whatever its remotes.

In a fork, every call to GitHub is made on the fork: `vsdlc` sets `GH_REPO` once, so the
`gh` CLI cannot resolve the upstream project as its target. Run your own `gh` commands there
with `--repo <fork>`. `ready` checks the branch against a freshly fetched
`upstream/<main>`; `pr` opens a draft pull request inside the fork; `merge`, `issue`, `qa`
and `ux` refuse; `upstream` prints, and never runs, the command that opens the pull request
on the project. Nothing is ever posted to the upstream project by an agent.

## The cycle

The `cycle` skill runs these in order for one issue or pull request, dispatching each role
to its own agent. You can also run any step by hand. Each `vsdlc` command below is a dry run
until `--execute`, and `--pr` takes a pull-request number. A command that posts to a pull
request needs its head checked out.

| # | Step | Command | Role |
|---|---|---|---|
| 1 | Define the work | `vsdlc issue --title "<summary>" --body-file <path>` | `define` skill, `product-owner` agent |
| 2 | UX brief, if the issue changes what a user sees | `vsdlc ux --issue <n> --brief <path>` or `--not-needed "<reason>"` | `ux-engineer` agent |
| 3 | Develop | none; the `readiness` skill | `developer` agent (in a fork, `contribute`) |
| 4 | Prove it ready | `vsdlc ready` | developer |
| 5 | Open the pull request | `vsdlc pr --title "<type>: <summary>" --body-file <path>` | developer |
| 6 | Review | `vsdlc review --pr <n> --findings <path>` | `reviewer` agent |
| 7 | Answer the threads | `vsdlc threads --pr <n>`, `vsdlc reply --pr <n> --thread <id> --body-file <path>` with one of `--fixed <commit>`, `--disputed`, `--deferred <issue>`, `--overruled` | `remediator` agent |
| 8 | QA | `vsdlc qa --pr <n> --report <path>` | `qa-engineer` agent |
| 9 | UX review | `vsdlc ux --pr <n> --report <path>` | `ux-engineer` agent |
| 10 | Where is it? | `vsdlc status --pr <n>` | the supervisor |
| 11 | Sign-off | `vsdlc signoff --pr <n> --verdict accept\|reject\|insufficient --body-file <path>` | `adjudicator` agent |
| 12 | Merge | `vsdlc merge --pr <n> --message-file <path>` | the supervisor, `merge` skill |

What each command checks:

- **`issue`** refuses a description without "## Problem", "## Acceptance criteria" (numbered
  AC1, AC2, ... in order) and "## Out of scope". Every later role cites those numbers.
- **`ready`** needs a working branch named `<type>/<issue>-<slug>` (type one of feat, fix,
  docs, test, refactor, chore; the issue number optional), a clean tree, no conflict with
  the base and a green verify command. It records a receipt for that exact commit in `.git/`.
- **`pr`** needs the receipt and a description with What, Why, How it was verified (with a
  requirement-to-test table) and Risk and rollback. It pushes with an explicit
  `HEAD:refs/heads/<branch>` refspec, reads the output to confirm where it landed, and opens
  the pull request.
- **`review`** posts one review whose findings are inline comments, each marked blocking
  (High, or breaks a requirement, or out of scope) or follow-up.
- **`threads`** exits 1 while a thread holds the merge or has no reply. A fix needs a commit
  on the pull request; a deferral needs an open issue and is refused on a blocking thread.
- **`qa`** needs a result for each criterion of the one issue the pull request closes and an
  exploration entry for each of input, navigation, access, failure, layout and regression.
  **`ux`** reviews the built screens for layout, consistency, states, responsive,
  accessibility and wording. Both post a pass or a fail at the head commit.
- **`status`** prints `phase: <name>` and why, read from GitHub and changing nothing: review,
  remediation, re-review, qa-ux, sign-off, merge, stop, merged or closed. It says `stop`
  instead of `merge` when a check has failed or is still running, or there is a conflict.
- **`signoff`** records a ruling against the head commit. An accept is refused unless the
  checks are green, there is no conflict and every thread is closed or answered.
- **`merge`** squash-merges only when the latest sign-off is an accept at the current head,
  re-checks all of that, and needs autonomy `L2`.

In a fork the steps are `contribute` instead of 1 to 3, then 4 and 5 (the pull request is a
draft inside the fork, in the project's own description format), 6, 7, 10 and 11, and then:

| Step | Command | Role |
|---|---|---|
| Hand over | `vsdlc upstream --pr <fork pr> --title "<title>" --body-file <path>` | the supervisor |

`upstream` refuses unless the fork pull request is open, its head is checked out and this
account's latest sign-off is an accept at that head. It prints the `gh pr create --repo ...`
command for the human to run, with or without `--execute`, and does nothing else. The
`contribute` skill reads the project's rules and the issue first, follows the project's
style and commit conventions over the toolkit's, and drafts every reply to a maintainer for
the human to post.

## Autonomy

`autonomy` in the manifest is the most an agent may do without asking.

| Level | The agent may |
|---|---|
| `L0` | Draft only; every command and text is handed to the human. Any repository on first use. |
| `L1` | Push branches, open pull requests, post reviews and replies. A fork is fixed here. |
| `L2` | Everything in `L1`, plus merge after sign-off. |

## Requiring QA or UX

List a role in the manifest, or write it with `vsdlc init --require qa,ux`:

```json
{ "require": ["qa", "ux"] }
```

For each listed role, `signoff --verdict accept` and `merge` refuse unless the latest
visible report of that kind from the signed-in account is a pass at the head commit.
A due report that fails goes back to remediation whether or not `require` names the role.

## What is human-only

At every level: force-pushing, deleting a branch that is not the agent's own, deleting or
archiving a repository, changing repository settings or secrets, and anything posted to an
upstream project. `vsdlc` never force-pushes and never pushes to `upstream`.

## Agent skills

- `define`: turn an idea into issues with numbered acceptance criteria.
- `ux`: write the UX brief before the build and review the built screens after it.
- `cycle`: run the whole cycle for one issue or pull request.
- `readiness`: take a finished branch to an open pull request.
- `review`: review a pull request and post the findings.
- `qa`: test a pull request against its issue's criteria and post the results.
- `remediation`: check each finding, fix or dispute it, and answer every thread.
- `signoff`: rule on whether a reviewed pull request may merge.
- `merge`: write the squash message and merge an accepted pull request.
- `contribute`: prepare a contribution to someone else's project from a fork.

## Read

- [DESIGN.md](DESIGN.md): what this is, how it is structured, and the build chunks.
- [standards/coding.md](standards/coding.md): how agents write code.
- [standards/testing.md](standards/testing.md): what must be tested and how.
- [standards/pull-requests.md](standards/pull-requests.md): branches, commits, review and merge.
