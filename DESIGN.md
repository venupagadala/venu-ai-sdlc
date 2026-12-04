# Venu AI SDLC: design

An agentic software delivery toolkit for one developer on GitHub. It tells coding
agents how to write code, test it, raise a pull request, review it, fix the findings
and merge it, on two kinds of repository:

- **Own repositories** under `github.com/venupagadala`, where the agent may carry a
  change all the way to merged.
- **Forks of open-source projects**, where the agent prepares the work and the human
  approves everything the upstream maintainers will see.

It has nothing to do with Jira, Bitbucket or any employer's tooling, and it must never
read from or write to them.

## 1. Goals

1. **One set of standards for every repository.** A new repository gets the coding,
   testing and pull-request standards on day one, and agents working in it follow them
   without being told again.
2. **Lean code.** Agents write the smallest change that meets the requirement. See
   `standards/coding.md`.
3. **Tested end to end.** Every user-facing flow has an end-to-end test, and every
   behaviour change carries a test that fails without it. See `standards/testing.md`.
4. **A full pull-request cycle run by agents**: readiness, raise, review, remediation,
   sign-off, merge. See `standards/pull-requests.md`.
5. **Good open-source citizenship.** Contributions to other projects follow that
   project's rules first and these standards second.
6. **Built in chunks.** Each chunk is usable on its own and is built through the
   toolkit's own cycle as soon as that cycle exists.

Not goals: multiple developers, multiple agent vendors, cost dashboards, deploy and
infrastructure automation, Windows support. Any of these can be added later; none may
shape the first design.

## 2. Provenance

This is a clean-room build. It borrows ideas from an earlier team toolkit (role
separation, autonomy levels, a per-repository manifest, evidence-based findings), and
every file here is written fresh. No skill text, code or configuration is copied from
that toolkit.

## 3. The three layers

| Layer | What it is | Where it lives |
|---|---|---|
| Standards | Plain-language rules for code, tests and pull requests | `standards/` in this repository |
| Procedures | Skills and role agents that carry out the cycle | `skills/` and `agents/` in this repository |
| Tooling | A small CLI that does the GitHub work and refuses unsafe actions | `cli/` in this repository |

Standards say what good looks like. Procedures say what to do, in order. Tooling does
the parts that must not be left to an agent's judgement: reading the pull request's
real base branch, checking that the checks are green, refusing a push to an upstream.

A rule that matters is enforced in tooling, not only stated in prose. Prose is
followed most of the time; a command that refuses is followed every time.

## 4. How the standards reach a repository

**Standards are vendored into each repository, never installed for the whole machine.**

- `vsdlc init` writes into the target repository:
  - `.vsdlc/repo.json`, the manifest (section 5);
  - `.vsdlc/standards/`, a copy of the standards stamped with the toolkit version;
  - `AGENTS.md` and a `CLAUDE.md` that points at it, so any agent that opens the
    repository reads the standards first;
  - a pull-request template and a CI workflow that runs the verification command.
- `vsdlc sync` updates the vendored copy to a newer toolkit version and shows the
  difference before writing.

Reasons for vendoring over a machine-wide install:

- A machine-wide rule would also load in unrelated work repositories on the same
  machine. Vendoring makes the opt-in explicit per repository.
- The standards travel with the code. A contributor, a CI job and a fresh clone all
  see the same rules.
- The stamp records which version a repository follows, so a standards change is a
  visible pull request in that repository.

Forks are different: nothing is written into someone else's project. A fork's manifest
and notes live outside the checkout, under `~/.vsdlc/forks/<owner>/<repo>/`.

## 5. The repository manifest

`.vsdlc/repo.json` is the only place the procedures learn about a repository. A
missing manifest means the cycle stops and says so.

| Field | Meaning |
|---|---|
| `kind` | `own` or `fork` |
| `mainBranch` | The branch pull requests target |
| `remotes.origin` / `remotes.upstream` | Push target, and for forks the project being contributed to |
| `verify` | The single command that must pass before merge: lint, types, unit, end-to-end |
| `e2e` | The command that runs only the end-to-end suite |
| `autonomy` | Highest level allowed in this repository (section 7) |
| `attribution` | Whether commits and pull requests carry an AI co-author line |
| `upstreamRules` | Forks only: paths of the project's contributing guide, templates, CLA or DCO requirement, and its own lint and test commands |

`verify` is a command the repository owns. The toolkit runs it and never guesses it.

## 6. The cycle and its roles

| Phase | Role | Model tier | What it produces |
|---|---|---|---|
| Implement | Developer | mid | The change, with its tests |
| Readiness | Developer | mid | Proof the branch is ready: `verify` green, each requirement mapped to a test, pull-request text |
| Raise | Supervisor | n/a | The pull request |
| Review | Reviewer | top | Findings as inline comments, each with severity and the rule it breaks |
| Remediation | Remediator | mid | Fixes with tests, a reply on every thread |
| Sign-off | Adjudicator | top | Accept, reject or insufficient, from reading the change before the reports |
| Merge | Supervisor | n/a | A squash merge with a written message |

Rules that hold in every phase:

- **No agent reviews its own work.** The reviewer and adjudicator run in a fresh
  context that has not seen the developer's reasoning, and they cannot edit files.
- **Review runs on the strongest model.** Writing roles run on a cheaper one.
- **First review covers the whole change; later rounds cover only what changed since.**
- **A finding blocks only if it is High severity, breaks a stated requirement, or is
  outside the change's scope.** Everything else is recorded as a follow-up issue.
- **Three rounds at most.** A change that has not converged after three goes to the
  human.
- **Every phase can restart from a fresh session**, using only git, the pull request
  and the manifest.

On GitHub one account cannot approve its own pull request, so sign-off on an own
repository means: checks green, no blocking thread open, adjudicator accepted. Review
findings are posted as a comment review, not an approval.

## 7. Autonomy

| Level | The agent may | Used for |
|---|---|---|
| L0 | Draft only; every command and text is handed to the human | Any repository on first use |
| L1 | Push branches, open pull requests, post reviews and replies | Own repositories, by choice |
| L2 | Everything in L1, plus merge after sign-off | Own repositories, the normal setting |
| Fork | Push to the fork only; draft everything addressed to upstream | Every fork, fixed |

Human-only at every level: force-push, deleting a branch that is not the agent's own,
deleting or archiving a repository, changing repository settings or secrets, and
anything posted to an upstream project.

Every command that changes something on GitHub is a dry run unless given `--execute`.

## 8. Fork mode

Before any code is written the agent reads and records, in the fork's manifest:

- the project's contributing guide, code of conduct, issue and pull-request templates;
- whether a CLA or DCO sign-off is required;
- the project's own build, lint and test commands (these replace `verify`);
- whether the issue is open, unassigned and free of a competing pull request;
- the project's stance on AI-assisted contributions, which sets `attribution`.

Then:

- The branch is cut from a freshly fetched `upstream/<mainBranch>` with no tracking.
- Pushes go to `origin` (the fork) with an explicit refspec. The tooling refuses any
  push whose target is `upstream`.
- The full cycle runs privately on the fork before the upstream pull request exists,
  so maintainers see an already-reviewed change.
- The pull-request text, and every later reply to a maintainer, is drafted for the
  human to post or approve word for word.
- The project's style wins over `standards/coding.md` wherever they differ.

## 9. Tooling shape

- **Language:** TypeScript on Node 22, published to npm.
- **GitHub access:** the `gh` CLI. It already holds the login, so the toolkit stores
  no credentials.
- **Packaging:** a Claude Code plugin for the skills and agents, so they are
  namespaced and cannot collide with other skills on the machine.
- **State:** `~/.vsdlc/` for fork manifests and session notes. Nothing is shared with
  any other tool's data directory.
- **Its own tests:** the toolkit follows its own standards, including end-to-end tests
  that run the cycle against a scratch GitHub repository.

## 10. Build chunks

Each chunk ends with something usable and a short list of what was proven.

| # | Chunk | Done when |
|---|---|---|
| 0 | Design and standards (this commit) | The three standards files are agreed |
| 1 | `init`, `sync`, `doctor`, the manifest schema, repository templates | A new repository created with `init` has standards, CI and a pull-request template, and an agent opening it follows them |
| 2 | Readiness and raise | An agent takes a branch to an open pull request with requirement-to-test mapping |
| 3 | Review and remediation | Findings appear as inline threads; fixes close them with evidence |
| 4 | Sign-off, merge and the single cycle command | One command takes an issue to a merged pull request on an own repository at L2 |
| 5 | Fork mode | One real upstream contribution is prepared end to end |
| 6 | Session continuity | A new session resumes open work without re-deriving it |
| 7 | Public release | README with a demo, docs, tagged release on npm |

From chunk 4 onward the toolkit is built using itself.

## 11. Open questions

- Final public name. `venu-ai-sdlc` is the working name.
- Whether follow-up findings become one issue each or one rolling tracking issue.
- Which stack addenda to write first (React and TypeScript, Go).
