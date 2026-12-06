# Venu AI SDLC: design

An agentic software delivery toolkit for one developer on GitHub. It tells coding
agents how to write code, test it, raise a pull request, review it, fix the findings
and merge it, on two kinds of repository:

- **Own repositories** under `github.com/venupagadala`, where the agent may carry a
  change all the way to merged.
- **Forks of open-source projects**, where the agent prepares the work and the human
  posts everything the upstream maintainers will see; an agent never posts to the upstream project.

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
| Tooling | A small CLI that does the GitHub work and refuses unsafe actions | `src/` in this repository |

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
lives outside the checkout, at `~/.vsdlc/forks/<upstream owner, lowercased>/<repo, lowercased>/repo.json`
(`VSDLC_HOME` replaces `~/.vsdlc`), and every command finds it from the checkout's
`upstream` remote.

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
| `upstreamRules` | Forks only: the paths, relative to the checkout, of the project's contribution files that exist: contributing guide, pull-request template, code of conduct, DCO or CLA notice |
| `require` | Roles (`qa`, `ux`) whose passing report is needed to sign off or merge, when the role is due (below) |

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
- **First review covers the whole change; later rounds cover only what changed since.** Both
  are read from a bundle the supervisor stages with `vsdlc diff`, and a review is read-only
  unless the supervisor flags the change safety-critical.
- **Size the task first: two tracks.** QA and UX are due only when the pull request closes
  exactly one issue whose Problem ends with "Changes what a user sees." (UX also not when the
  issue carries the "UX brief: not needed" note; neither in a fork). One function decides this
  for both `vsdlc status` and the sign-off and merge gate, and `status` prints the result as
  `track: full` or `track: light`. The light track (anything that is not a screen, form, page or message in a product people
  use through an interface; command-line output, usage and error text, logs and documentation are
  light) is a short issue written by the supervisor, review, remediation for High, Medium or
  blocking findings, a delta re-review after any push that follows a review (as `status` prints),
  sign-off and merge, with no product owner, no QA and no UX: the saving is never a skipped review. The full track adds the `product-owner` issue, the UX brief,
  review rounds, and QA and UX review. `require` asks for a role's report only when that role is
  due. The review, the sign-off and green checks at the head are never skipped on either track.
- **The cycle stays fast.** High and Medium findings are fixed, Low findings are listed in the
  review body and filed as one issue; the tests-can-fail proof is done once, in readiness, by a
  revert-run-restore on the single test file; the remediator runs only touched tests and
  self-reviews before pushing; one `vsdlc reply --file` answers a round; the adjudicator does
  not re-run verify (the checks at head are the evidence, and `vsdlc signoff` refuses an accept
  on a failing, running or missing check); the full suite runs once more at merge. A step that
  passes about 15 minutes stops and reports what is slow.
- **A finding blocks only if it is High severity, breaks a stated requirement, or is
  outside the change's scope.** A Medium follow-up is fixed; a Low one is listed in the review
  body, not posted as a thread, and recorded as one follow-up issue.
- **Three rounds at most.** A change that has not converged after three goes to the
  human.
- **Every phase can restart from a fresh session**, using only git, the pull request
  and the manifest.

On GitHub one account cannot approve its own pull request, so sign-off on an own
repository means: checks green, no blocking thread open, adjudicator accepted. Review
findings are posted as a comment review, not an approval.

Asking the human. Agents decide too much alone when requirements or design choices are open, so
the cycle skill carries one rule that the roles point at. Only the supervisor talks to the human;
a role that reaches an unclear requirement or a design choice with two or three valid paths
returns a question block (2 to 4 options, one recommended, `wait` or `continue`) in its report.
`wait` stops that work until the human answers and a new agent of the role is dispatched with
the decision; `continue` proceeds on the recommended option and is listed under "Needs your
decision". Answers are recorded as `**Decision**` comments, which later roles treat as
requirements. Disputes stay with the adjudicator and the merge go-ahead with `autonomy`.

## 7. Autonomy

| Level | The agent may | Used for |
|---|---|---|
| L0 | Draft only; every command and text is handed to the human | Any repository on first use |
| L1 | Push branches, open pull requests, post reviews and replies | Own repositories, by choice |
| L2 | Everything in L1, plus merge after sign-off | Own repositories, the normal setting |
| Fork | Push to the fork and post on the fork (as L1, with `--execute`); draft everything addressed to upstream | Every fork, fixed at L1 |

Human-only at every level: force-push, deleting a branch that is not the agent's own,
deleting or archiving a repository, changing repository settings or secrets, and
anything posted to an upstream project.

Every command that changes something on GitHub is a dry run unless given `--execute`.

## 8. Fork mode

`vsdlc init --fork --verify "<the project's test command>"` writes the manifest and nothing
into the checkout. The manifest records the project's own test command as `verify`, the
contribution files that exist as `upstreamRules`, and `attribution` (false unless
`--attribution`). Before any code is written, the `contribute` skill has the agent read
those files and check, read-only on the upstream project:

- the project's contributing guide, code of conduct, issue and pull-request templates;
- whether a CLA or DCO sign-off is required;
- whether the issue is open, unassigned and free of a competing pull request;
- the project's stance on AI-assisted contributions, which it tells the human first.

The reads of the upstream project are `gh issue view`, `gh pr list --search` and, after the human posts,
`gh pr view <upstream pr> --comments`; nothing else.

Then:

- The branch is cut from a freshly fetched `upstream/<mainBranch>` with no tracking, and
  `vsdlc ready` checks it against that and runs the project's `verify`.
- **Every `gh` call the toolkit makes targets the fork.** In a checkout with an `upstream`
  remote, `gh` may resolve the upstream project as its target, so the CLI sets `GH_REPO`
  to `github.com/<owner>/<repo>` (host included, and `GH_HOST` is deleted) of the repository the manifest names as `remotes.origin` (own repositories too) once,
  before any command runs, and every command refuses when the checkout's actual origin is
  another repository. An in-tree `.vsdlc/repo.json` whose origin is not this checkout's belongs
  to the project forked and is not used; the fork's manifest is then looked up by the
  `upstream` remote and must be of kind `fork`.
- `vsdlc pr` pushes the branch to `origin` with an explicit refspec, brings the fork's
  main branch up to the upstream commit the branch was checked against (a plain push, so
  fast-forward only), and opens a draft pull request inside the fork. It refuses if
  `origin` and `upstream` are the same repository, or if `origin` could push anywhere but the
  fork (a second url, a `pushurl`, or a push URL off the allowlist: `owner/repo` of plain characters equal to the fork
  the manifest names, on any host, or a local path that is not the project's; every other spelling is refused). The title and
  description follow the project's own format; an empty one, leftover template comments, an `@` followed by a name
  (code spans and fences included), a link to the project's issues, pull requests or commits and an `owner/repo#n`
  or `owner/repo@sha` reference are refused, as are the same in any commit message of the branch and a bare
  `#<n>` there. `review`, `reply` and `signoff` refuse the same in a fork, in what they would post. `sync` loads the
  manifest like every other command (only `init` runs without one) and refuses in a fork.
- The full cycle runs privately on the fork (review, remediation, sign-off; no QA, UX or
  merge) before the upstream pull request exists, so maintainers see an already-reviewed
  change. A fork usually runs no checks, so an accepting sign-off needs none, but a
  failing or running one still refuses it.
- `vsdlc upstream` refuses until the fork pull request has an accept at its head, then
  prints the command that opens the upstream pull request and never runs it. The
  pull-request text, and every later reply to a maintainer, is drafted for the human to
  post.
- The project's style wins over `standards/coding.md` wherever they differ.

## 9. Tooling shape

- **Language:** TypeScript on Node 22, published to npm.
- **GitHub access:** the `gh` CLI. It already holds the login, so the toolkit stores
  no credentials.
- **Packaging:** a Claude Code plugin for the skills and agents, so they are
  namespaced and cannot collide with other skills on the machine.
- **State:** `~/.vsdlc/` for fork manifests. Nothing is shared with
  any other tool's data directory.
- **Its own tests:** the toolkit follows its own standards, including end-to-end tests
  that run the cycle against a scratch GitHub repository.

## 10. Build chunks

Each chunk ends with something usable and a short list of what was proven.

| # | Chunk | Done when | Status |
|---|---|---|---|
| 0 | Design and standards | The three standards files are agreed | Built |
| 1 | `init`, `sync`, `doctor`, the manifest schema, repository templates | A new repository created with `init` has standards, CI and a pull-request template, and an agent opening it follows them | Built |
| 2 | Readiness and raise | An agent takes a branch to an open pull request with requirement-to-test mapping | Built |
| 3 | Review and remediation | Findings appear as inline threads; fixes close them with evidence | Built |
| 4 | Sign-off, merge and the single cycle command | One command takes an issue to a merged pull request on an own repository at L2 | Built: the `cycle` skill drives the `vsdlc` commands in order |
| 5 | Fork mode | One real upstream contribution is prepared end to end | Built: `init --fork`, the fork rules of `ready` and `pr`, `upstream`, and the `contribute` skill; no real upstream contribution has been made with it yet |
| 6 | Session continuity | A new session resumes open work without re-deriving it | Delivered as `vsdlc status`, which reads the phase from GitHub; there is no session-notes store |
| 7 | Public release | README with a demo, docs, tagged release on npm | Docs done; the demo, the tag and publishing to npm are left to the owner |

From chunk 4 onward the toolkit is built using itself.

## 11. Open questions

- Final public name. `venu-ai-sdlc` is the working name.
- Whether follow-up findings become one issue each or one rolling tracking issue.
- Which stack addenda to write first (React and TypeScript, Go).
