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
/plugin marketplace add venupagadala/venu-ai-sdlc
/plugin install venu-ai-sdlc@venu-ai-sdlc
```

The `vsdlc` CLI is not yet on npm; install it from the clone as above.

When `vsdlc` is not on PATH (you did not run `npm link`), run `node <path to the toolkit>/dist/cli.js`
in its place, written out in each command: a shell variable holding the two words does not work in
zsh. Files you write for `vsdlc` (issue text, findings, reports) go under `.git/vsdlc/`: create it
first with `mkdir -p .git/vsdlc`. It is outside the working tree, so files there never make it dirty.

In Claude Code, start a skill by name, for example `/venu-ai-sdlc:cycle 42` to carry issue 42
(or an open pull request) through the cycle, or `/venu-ai-sdlc:contribute 123` to prepare a
contribution for issue 123 of the upstream project from a fork.

## Publishing

For the owner, when the package is to go to npm. `prepublishOnly` builds and runs the full
verify first, and `files` limits the package to `dist` (without tests), the skills, agents,
standards, templates, `.claude-plugin`, README, DESIGN and LICENSE; check it with
`npm pack --dry-run`.

```sh
npm login
npm publish
```

## Set up your own repository

```sh
cd <your repository>
vsdlc init --verify "<command that must pass before merge>"
vsdlc init --verify "<command that must pass before merge>" --execute
vsdlc doctor
```

`init` writes the manifest (`.vsdlc/repo.json`), a copy of the standards, `AGENTS.md`
(with a `CLAUDE.md` that points at it), a CI workflow that runs the verify command, and
pull-request and issue templates. Files the repository already has are kept, never rewritten:
`init` prints a `keep` line for each and says what to add by hand. `AGENTS.md`: a line that points
agents at `.vsdlc/standards/` (the three standards files). `CLAUDE.md`: nothing if it reaches
`AGENTS.md`, otherwise the line `@AGENTS.md`. `.github/workflows/verify.yml` (the file it would
otherwise write: a workflow that runs the verify command on pull requests and on pushes to the main
branch): nothing, as long as it runs the verify command. The pull-request template: nothing. An issue
template the repository already has is kept too. Options:

| Flag | Meaning |
|---|---|
| `--verify "<command>"` | Required. The one command that must pass before merge. The toolkit runs it and never guesses it. |
| `--e2e "<command>"` | The command that runs only the end-to-end tests. It is recorded in the manifest only; no `vsdlc` command, skill or agent reads it today. |
| `--main <branch>` | The branch pull requests target. It defaults to the checked-out branch, also in a repository with no commits yet; give it only when no branch is checked out (a detached HEAD). |
| `--autonomy L0\|L1\|L2` | See "Autonomy" (default `L0`). |
| `--no-attribution` | Leave AI co-author lines off commits and pull requests. |
| `--require qa,ux` | Roles whose passing report is needed to sign off and merge, when that role is due (see "Requiring QA or UX"). |

`vsdlc sync` updates the copied standards to a newer toolkit version, as a dry run until
`--execute`; like every command but `init` it needs a usable manifest, and it refuses in a fork. `vsdlc doctor` checks the setup: that this is a git repository, that the manifest is usable,
that the standards are current, that `AGENTS.md` and the CI workflow file exist (not what they say,
so the standards pointer is not checked), and, unless `--offline`, that `origin` is on GitHub and `gh`
is signed in. It does not run the verify command. In a fork it checks the remotes instead.

## Set up a fork

`gh repo fork <owner>/<repo> --clone` creates the fork and a clone with exactly the remotes
needed: `origin` is your fork and `upstream` is the project. In such a clone, with both on
GitHub:

```sh
vsdlc init --fork --verify "<the project's test command>"
vsdlc init --fork --verify "<the project's test command>" --execute
```

This writes one file, `~/.vsdlc/forks/<upstream owner, lowercased>/<repo, lowercased>/repo.json`,
and nothing in the checkout: no standards, `AGENTS.md`, workflow or templates. `VSDLC_HOME`
replaces `~/.vsdlc`. The manifest records the project's contribution files that exist
(contributing guide, pull-request template, code of conduct, DCO or CLA notice) as
`upstreamRules`; the project's main branch is read from `refs/remotes/upstream/HEAD`, and
without that (run `git remote set-head upstream -a`) it needs `--main <branch>`, which also
overrides it; the dry run prints the branch chosen. `--attribution` allows AI co-author lines,
which are off otherwise. Autonomy is fixed. It refuses when either remote is missing or not on
GitHub, when both are the same repository, when the manifest exists, or when the checkout has a
`.vsdlc` directory that is not the project's own (a fork of a project that uses the toolkit carries
that project's `.vsdlc`, whose `remotes.origin` is the project). Every other command finds the
manifest from the `upstream` remote.

Every command pins `GH_REPO` to `github.com/<owner>/<repo>` of the repository its manifest names as `remotes.origin` (the host is part of the pin, and an ambient `GH_HOST` is removed), in a
fork and in an own repository, and refuses when the checkout's actual origin is another
repository, compared as the same `owner/repo` whatever the spelling (an `insteadOf` shorthand or an SSH
host alias of the same repository is fine). A manifest is used only when `remotes.origin` is a github.com
URL, so `gh` can be pinned to it; one with no origin is used only in a checkout with no remotes at all, and an ambient `GH_REPO` is never passed on. To fix an own manifest that records no GitHub origin, set `remotes.origin` in
`.vsdlc/repo.json` (`init` refuses once it exists). A `.vsdlc/repo.json` that is not usable here belongs to someone
else (the project you forked): it is not used, and the fork's manifest is looked up from the
`upstream` remote; without one every command refuses and tells you to run `vsdlc init --fork`. A
manifest under the forks folder must be of kind `fork`. Run your own `gh` commands in a fork
with `--repo <fork>`. `pr` and `vsdlc doctor` also refuse a fork whose `origin` could push
anywhere but the fork: a second url, a `pushurl`, or an `insteadOf` or `pushInsteadOf` rule. The one push
URL must be on an allowlist: `owner/repo` of plain characters (two segments, no `..`, no `%` escapes) naming the
fork the manifest records, on any host (an SSH host alias works), or a local path that is not the project's. `ready` checks the branch against a freshly fetched
`upstream/<main>`; `pr` opens a draft pull request inside the fork; `merge`, `issue`, `qa`
and `ux` refuse; `upstream` prints, and never runs, the command that opens the pull request
on the project. Nothing is ever posted to the upstream project by an agent. The fork is public, so what
`vsdlc` posts there may not notify or show on the project: `pr` refuses, in the title, the description and
every commit message of the branch, an `@` followed by a name (also in backticks), a link to the project's
issues, pull requests or commits and an `owner/repo#n` or `owner/repo@sha` reference, and in a commit message a
bare `#<n>`; `review`, `reply` and `signoff` refuse the same in what they would post. Write "upstream issue
<n>" there; the upstream description you hand to the human, which `upstream` does not check this way, links
the issue the project's way.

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
| 6 | Stage the diff, then review | `vsdlc diff --pr <n> [--since <sha>]`, then `vsdlc review --pr <n> --findings <path>` | the supervisor stages the bundle; `reviewer` agent |
| 7 | Answer the threads | `vsdlc threads --pr <n>`, then `vsdlc reply --pr <n> --file <replies.json>` for the whole round, or `--thread <id> --body-file <path>` with one of `--fixed <commit>`, `--disputed`, `--deferred <issue>`, `--overruled` for one | `remediator` agent |
| 8 | QA | `vsdlc qa --pr <n> --report <path>` | `qa-engineer` agent |
| 9 | UX review | `vsdlc ux --pr <n> --report <path>` | `ux-engineer` agent |
| 10 | Where is it? (also prints the track) | `vsdlc status --pr <n>` | the supervisor |
| 11 | Sign-off | `vsdlc signoff --pr <n> --verdict accept\|reject\|insufficient --body-file <path>` | `adjudicator` agent |
| 12 | Merge | `vsdlc merge --pr <n> --message-file <path>` | the supervisor, `merge` skill |

What each command checks:

- **`issue`** refuses a description without "## Problem", "## Acceptance criteria" (numbered
  AC1, AC2, ... in order) and "## Out of scope". Every later role cites those numbers. Other
  headings, such as "## Assumptions", are ignored. Both the dry run and `--execute` print the
  criteria count (`18 criteria: AC1 to AC18`) and whether the "Changes what a user sees." line is
  the last line of Problem.
- **`ready`** needs a working branch named `<type>/<issue>-<slug>` (type one of feat, fix,
  docs, test, refactor, chore; the issue number optional), a clean tree, no conflict with
  the base and a green verify command. It records a receipt for that exact commit in `.git/`.
- **`pr`** needs the receipt and a description with What, Why, How it was verified (with a
  requirement-to-test table) and Risk and rollback. It pushes with an explicit
  `HEAD:refs/heads/<branch>` refspec, reads the output to confirm where it landed, and opens
  the pull request. In your own repository it is a normal pull request; in a fork it is a draft.
  `--execute` prints git's own result line for each push (`<old>..<new>  HEAD -> <branch>` or
  `[new branch]`), so the caller can read the branch it reached.
- **`diff`** writes the pull request's diff as a bundle under `.git/vsdlc/diff/<n>/`: `stat.txt`,
  `index.txt` (a `<path>`, a tab and the patch file name per changed path) and one `.patch` per changed path, from the merge base with the main branch (upstream's, in a
  fork) to HEAD, or from `--since <sha>`. It is local, replaces the folder's previous contents,
  and prints the folder and the file count.
- **`review`** posts one review whose findings are inline comments, each marked blocking
  (High, or breaks a requirement, or out of scope) or follow-up. A Low follow-up is not a
  thread: the review body lists it under "Low, not blocking" (path:line, one line each), and the
  closing line still counts it.
- **`threads`** exits 1 while a thread holds the merge or has no reply. A fix needs a commit
  on the pull request; a deferral needs an open issue and is refused on a blocking thread and on a High or Medium finding.
  **`reply --file`** answers many threads in one call, from a JSON array of `{ thread,
  outcome (fixed|disputed|deferred|overruled), sha, issue, text }`. It validates every reply
  before sending any, the fork text check applies to each, and one dry run plus one
  `--execute` covers the round. If a send fails partway it stops there, lists the thread ids sent
  and not sent and exits 1 (a thread whose reply is already there and only the resolve failed is
  listed as "reply sent, not resolved"); running the same file again skips a thread already
  resolved with our reply instead of answering it twice. On a thread that is still open, an
  identical reply already last (a repeated dispute) is not posted again, and where the outcome
  resolves the thread (fixed, deferred, overruled) nothing is re-posted and the thread is resolved.
  `threads --full` also prints each thread's finding and every reply, resolved threads included,
  with each author marked "this account" or "other".
- **`qa`** needs a result for each criterion of the one issue the pull request closes and an
  exploration entry for each of input, navigation, access, failure, layout and regression.
  **`ux`** reviews the built screens for layout, consistency, states, responsive,
  accessibility and wording. Both post a pass or a fail at the head commit. With `--execute` they
  print only the verdict line and the comment URL; the dry run prints the results. A UX brief may
  carry an optional fifth section "## Open questions".
- **`status`** prints `phase: <name>` and why, read from GitHub and changing nothing: review,
  remediation, re-review, qa-ux, sign-off, merge, stop, merged or closed, then `track: light` or
  `track: full` (not once merged or closed). It says `stop`
  instead of `merge` when a check has failed or is still running, or there is a conflict.
- **`signoff`** records a ruling against the head commit. An accept is refused unless the
  checks are green, there is no conflict and every thread is closed or answered.
- **`merge`** squash-merges only when the latest sign-off is an accept at the current head,
  re-checks all of that, and needs autonomy `L2`.

### How the cycle stays fast

- Size the task first. The **light track** is for anything that does not change what a user sees
  (documentation, chores, refactors, small fixes, command-line output, usage and error text, logs,
  review follow-ups): a short issue written with `vsdlc issue` and no `product-owner`, review,
  remediation only for High, Medium or blocking findings, a delta re-review after any push that
  follows a review, sign-off, merge, with no QA and no UX. The **full track** is for a change to
  what a user sees, meaning a screen, form, page or message in a product people use through an
  interface: `product-owner` issue ending its Problem with "Changes what a user sees.", UX
  brief, review rounds, QA and UX review, sign-off, merge. The line on the issue is the switch,
  and `vsdlc status` prints the track. The review, the sign-off and green checks at the head are
  never skipped.
- High and Medium findings are fixed; Low findings are listed in the review body and filed as
  one issue, not fixed in the pull request.
- Readiness is the one place the "tests can fail" proof is done: one revert-run-restore per
  requirement's test, against that single test file. Nothing downstream repeats it.
- Reviews are read-only, from the `vsdlc diff` bundle: no build, no full suite, no scratch
  repositories. Later rounds read only the delta (`--since`). Only a change the supervisor
  flags safety-critical (it pushes, merges, posts to GitHub or decides what is allowed) gets
  guards broken by experiment.
- The remediator runs only the touched test files once per batch, reads its own diff before
  pushing, and answers the round with one `reply --file`. In a fork (usually no CI) it runs
  `vsdlc ready` once after the last fix, and sign-off asks for that line.
- Sign-off rules from the bundle, the threads and the checks at the head; it does not re-run
  verify and mutates nothing (only a change flagged safety-critical may have its guards broken, in a scratch copy). The full suite runs in CI on the pushed commit and
  `vsdlc merge` refuses unless it is green.
- A step that passes about 15 minutes stops and reports what is taking the time.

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
the human to post. Once the human's upstream pull request exists, a revision goes on a new
branch `<branch>-rev<N>` with its own draft pull request and review; the human pushes it to
`<branch>` only after it is accepted, because any push to `<branch>` appears upstream at once.

## Asking you

Agents ask when a requirement can be read two ways, or when there are two or three reasonable
ways to build something that differ in behaviour, cost or risk (where data lives, what happens
on an error, a dependency, a public name or format). They do not ask what the repository, its
standards or the issue already answer, or choices that are internal and invisible.

Each question has 2 to 4 options with the recommended one first and marked "(Recommended)", and
says whether the work waits. `wait`: the answer changes what is built, where it goes or is hard
to undo, so the work stops until you answer. `continue`: a small, reversible choice; the agent
proceeds on the recommended option and lists it under "Needs your decision" in the report. Your
answer is recorded on the issue as a `**Decision**` comment (in a fork, on the fork pull request).
If nobody answers a `wait` question, the cycle stops. Disputes still go to the adjudicator, and
the merge go-ahead is still set by `autonomy`. The rule is the `cycle` skill's "Asking the
human" section.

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

A role is due only when the pull request closes exactly one issue and that issue's Problem ends
with the line "Changes what a user sees."; UX is also not due when the issue carries this
account's `**UX brief: not needed**` note, and in a fork neither is ever due. The issue is the one GitHub
links as closed by the pull request in this repository (an issue of another repository does not count); when
GitHub links none, as for a pull request that does not target the default branch, the closing keywords
(`close`, `fix`, `resolve` and their forms) followed by `#<n>` in the pull request body decide. The same rule
serves `status` and the merge gate.

For each listed role that is due, `signoff --verdict accept` and `merge` refuse unless the latest
visible report of that kind from the signed-in account is a pass at the head commit. When the
role is not due (the light track), `require` asks for nothing.
A due report that fails goes back to remediation whether or not `require` names the role.
`vsdlc status --pr <n>` prints `track: full` when QA or UX is due and `track: light` otherwise.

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
