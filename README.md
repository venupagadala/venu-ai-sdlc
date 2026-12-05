# venu-ai-sdlc

Standards and agent procedures for building software on GitHub with coding agents:
lean code, end-to-end tests, and a full pull-request cycle from readiness to merge.
For personal repositories and open-source contributions from forks.

Status: early. Built so far: repository setup, defining work as an issue, the readiness check, raising a pull
request, posting a review, answering its threads, QA and UX reports that can gate the merge, sign-off,
merge, and the `cycle` skill that runs them in order. Fork mode for open-source contributions is next. See the build chunks in the
design.

## Use

```sh
npm install && npm run build && npm link
cd <your repository>
vsdlc init --verify "<command that must pass before merge>"
vsdlc init --verify "<command that must pass before merge>" --execute
vsdlc doctor
```

`init` is a dry run until given `--execute`. It writes the manifest
(`.vsdlc/repo.json`), a copy of the standards, `AGENTS.md`, a CI workflow that runs the
verify command, and pull-request and issue templates. Files the repository already has are kept.
`--require qa,ux` adds a `require` list to the manifest: see below. `vsdlc sync` updates the copied standards to a newer toolkit version.

To define a piece of work:

```sh
vsdlc issue --title "Greet the user by name" --body-file .git/vsdlc/issue.md
vsdlc issue --title "Greet the user by name" --body-file .git/vsdlc/issue.md --execute
```

`issue` refuses a description without a Problem, an Out of scope section and acceptance
criteria numbered AC1, AC2, ... in order. Readiness and review cite those numbers, so
every role checks the same list.

On a working branch:

```sh
vsdlc ready
vsdlc pr --title "feat: add a greeting" --body-file .git/vsdlc/pr-body.md
vsdlc pr --title "feat: add a greeting" --body-file .git/vsdlc/pr-body.md --execute
```

`ready` checks the branch is named `<type>/<issue>-<slug>` as the pull-request standard says
(the issue number optional, the type one of feat, fix, docs, test, refactor, chore, the slug
lowercase letters, digits and hyphens; not checked for a fork), is clean, merges into its base
without conflict and passes the verify command, then records a receipt for that exact commit. `pr` refuses a commit with
no receipt or an unfinished description, prints the push and create commands, and runs
them with `--execute` if the manifest's `autonomy` is `L1` or higher.

To post a review of pull request 12, with its head checked out:

```sh
vsdlc review --pr 12 --findings .git/vsdlc/findings.json
```

Each finding becomes an inline comment marked blocking or follow-up: a finding holds
the merge if it is High severity, breaks a stated requirement, or is out of scope.

To record QA results for pull request 12, with its head checked out:

```sh
vsdlc qa --pr 12 --report .git/vsdlc/qa-report.json
```

The report holds a summary, what was tested, one result (pass, fail or blocked, with
evidence) for each acceptance criterion of the one issue the pull request closes, and an
`explored` entry (ok, issue or not-applicable, with notes) for each of input, navigation,
access, failure, layout and regression. `qa` refuses a report that leaves out, repeats or
invents a criterion or an area, prints each result and a verdict (pass only when every
criterion passed and no area is an issue), and with `--execute` posts it as a comment whose
first line is `**QA: pass**` or `**QA: fail**` and the head commit.

The UX role does two jobs. Before the build, for an issue that changes what a user sees:

```sh
vsdlc ux --issue 11 --brief .git/vsdlc/ux-brief.md
```

The brief needs non-empty "## Flow", "## States", "## Wording" and "## Accessibility"
sections; `--execute` posts it on the issue as a comment that opens `**UX brief**`. When the
issue changes nothing a user sees, record that instead, so no later session asks again:

```sh
vsdlc ux --issue 11 --not-needed "The change shows no text or screen."
```

It posts a comment that opens `**UX brief: not needed**` on the open issue, a dry run until
`--execute`, and refused at `L0` like every write. Give exactly one of `--brief` and
`--not-needed`. After
the build, with the pull request's head checked out:

```sh
vsdlc ux --pr 12 --report .git/vsdlc/ux-report.json
```

The report holds a summary, what was looked at, a result (ok, issue or not-applicable,
with notes) for each of layout, consistency, states, responsive, accessibility and wording,
and optional findings with a severity. The verdict is fail when any finding is High, or an
area is an issue that no finding explains. It posts as `**UX: pass**` or `**UX: fail**` and
the head commit. The pull request does not need to close an issue.

To make a role a condition of merging, list it in the manifest, or write it with
`vsdlc init --require qa,ux`:

```json
{ "require": ["qa", "ux"] }
```

For each listed role, `signoff --verdict accept` and `merge` refuse unless the latest visible
comment of that kind from the signed-in account is a pass at the head commit. Without
`require` they behave as before.

To see which phase of the cycle a pull request is in, read from GitHub and changing nothing:

```sh
vsdlc status --pr 12
```

It prints `phase: <name>`, one of review, remediation, re-review, qa-ux, sign-off, merge, stop,
merged or closed, and a line saying why: the commit, the threads or the role involved. A
review counts only if this account posted it with `vsdlc review`, found by its closing
findings line; a person's or a bot's does not. The `cycle` skill says what to do in each phase.

To see the review threads and answer them:

```sh
vsdlc threads --pr 12
vsdlc reply --pr 12 --thread <id> --fixed <commit> --body-file reply.md
vsdlc reply --pr 12 --thread <id> --disputed --body-file reply.md
vsdlc reply --pr 12 --thread <id> --deferred <issue> --body-file reply.md
```

`threads` exits 1 while any thread holds the merge or has no reply. `--fixed` needs a
commit that is on the pull request and resolves the thread; `--deferred` needs an open
issue and is refused on a blocking thread; `--disputed` leaves the thread open, and
`--overruled` is the adjudicator's ruling that closes a disputed thread. Only replies from
the signed-in account count as answers.

To rule on a pull request and merge it:

```sh
vsdlc signoff --pr 12 --verdict accept --body-file reasons.md
vsdlc merge --pr 12 --message-file message.md
```

`signoff` records accept, reject or insufficient against the head commit; an accept is
refused unless the checks are green, there is no conflict and every thread is closed or
answered. `merge` squash-merges only when the latest sign-off is an accept at the
current head, checks all of that again, and needs `autonomy` `L2`.

## Agent skills

The procedures agents follow are packaged as a Claude Code plugin:

```
/plugin install venu-ai-sdlc --marketplace venupagadala/venu-ai-sdlc
```

- `define`: turn an idea into issues with numbered acceptance criteria, after working through what the idea leaves open, run by the `product-owner` agent.
- `ux`: write the UX brief before the build and review the built screens in a browser after it, run by the `ux-engineer` agent.
- `cycle`: run the whole cycle for one issue or pull request, dispatching each role in turn.
- `readiness`: take a finished branch to an open pull request, also used by the `developer` agent.
- `review`: review a pull request and post the findings, run by the `reviewer` agent.
- `qa`: test a pull request against its issue's criteria by running the product, explore what the criteria left out, and post the results, run by the `qa-engineer` agent.
- `remediation`: check each finding, fix or dispute it, and answer every thread, run by the `remediator` agent.
- `signoff`: rule on whether a reviewed pull request may merge, run by the `adjudicator` agent.
- `merge`: write the squash message and merge an accepted pull request.

## Read

- [DESIGN.md](DESIGN.md): what this is, how it is structured, and the build chunks.
- [standards/coding.md](standards/coding.md): how agents write code.
- [standards/testing.md](standards/testing.md): what must be tested and how.
- [standards/pull-requests.md](standards/pull-requests.md): branches, commits, review and merge.
