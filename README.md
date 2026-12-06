# venu-ai-sdlc

A pull-request cycle for coding agents on GitHub: from an issue to a reviewed, tested, merged
change, with a human deciding what matters.

It is two things that work together:

- **`vsdlc`**, a small command-line tool that does the parts that must not be left to an agent's
  judgement. It reads the pull request's real base from GitHub, checks the branch, the tests,
  the review threads and the sign-off, and refuses anything unsafe.
- **Skills and agents** for Claude Code, one per role: product owner, UX, developer, reviewer,
  remediator, QA and adjudicator.

It works on two kinds of repository:

- **Your own**, where an agent may carry a change all the way to merged.
- **A fork of someone else's project**, where the cycle runs privately on your fork and
  everything the maintainers will see is yours to post.

## Install

You need Node 22 or newer, `git`, and the [GitHub CLI](https://cli.github.com) signed in with
`gh auth login`. There are no runtime dependencies.

```sh
npm install -g venu-ai-sdlc
```

Then add the skills and agents in Claude Code:

```
/plugin marketplace add venupagadala/venu-ai-sdlc
/plugin install venu-ai-sdlc@venu-ai-sdlc
```

## Quick start

### Your own repository

```sh
cd <your repository>
vsdlc init --verify "<command that must pass before merge>"
vsdlc init --verify "<command that must pass before merge>" --execute
vsdlc doctor
```

The first `init` is a dry run that prints what it would write; the second writes it: a manifest
(`.vsdlc/repo.json`), a copy of the standards, `AGENTS.md`, a CI workflow that runs your verify
command, and pull-request and issue templates. Files you already have are kept.

Then, in Claude Code, hand it an issue or an open pull request:

```
/venu-ai-sdlc:cycle 42
```

### A fork

```sh
gh repo fork <owner>/<repo> --clone
cd <repo>
vsdlc init --fork --verify "<the project's test command>" --execute
```

This writes one file under `~/.vsdlc/` and nothing in the checkout. Then:

```
/venu-ai-sdlc:contribute 123
```

The agent reads the project's rules, builds and reviews the change in a draft pull request
inside your fork, and finishes by printing the command that opens the pull request on the
project. You run it. Nothing is ever posted to the upstream project by an agent.

## The cycle

The `cycle` skill runs these in order and gives each role to its own agent. You can also run any
step by hand.

| Step | Command | Who |
|---|---|---|
| Define the work | `vsdlc issue` | product owner |
| UX brief | `vsdlc ux --issue` | UX |
| Build, then prove it ready | `vsdlc ready` | developer |
| Open the pull request | `vsdlc pr` | developer |
| Review | `vsdlc diff`, `vsdlc review` | reviewer |
| Answer the findings | `vsdlc threads`, `vsdlc reply` | remediator |
| Test and UX review | `vsdlc qa`, `vsdlc ux --pr` | QA, UX |
| Sign-off | `vsdlc signoff` | adjudicator |
| Merge | `vsdlc merge` | supervisor |

`vsdlc status --pr <n>` says which step a pull request is at, and why. `vsdlc --help` lists every
command and option.

Every command that changes GitHub is a dry run until you add `--execute`.

### Two tracks

Small work should not pay for a big process.

- **Light**: anything that does not change what a user sees (docs, chores, refactors, small
  fixes, command-line output). A short issue, the build, a review, sign-off, merge.
- **Full**: a change to a screen, form, page or message in a product. Adds the product owner,
  the UX brief, QA and the UX review.

The switch is one line on the issue, "Changes what a user sees.", and `vsdlc status` prints the
track. The review, the sign-off and green checks are never skipped on either track.

## You stay in the loop

**Agents ask instead of guessing.** When a requirement can be read two ways, or there are two or
three reasonable designs, the agent asks one question with 2 to 4 options and its recommended
one first. Big choices wait for your answer; small, reversible ones proceed on the
recommendation and are listed for you in the report. Your answer is recorded on the issue.

**You set how far agents may go**, with `autonomy` in the manifest:

| Level | The agent may |
|---|---|
| `L0` | Draft only; every command and text is handed to you. The default. |
| `L1` | Push branches, open pull requests, post reviews and replies. A fork is fixed here. |
| `L2` | Everything in `L1`, plus merge after sign-off. |

**Some things are always yours**, at every level: force-pushing, deleting a branch that is not
the agent's own, deleting or archiving a repository, changing repository settings or secrets,
and anything posted to an upstream project. `vsdlc` never force-pushes and never pushes to
`upstream`.

## Skills

| Skill | What it does |
|---|---|
| `cycle` | Runs the whole cycle for one issue or pull request. |
| `contribute` | Prepares a contribution to someone else's project from a fork. |
| `define` | Turns an idea into issues with numbered acceptance criteria. |
| `ux` | Writes the UX brief before the build and reviews the built screens after it. |
| `readiness` | Takes a finished branch to an open pull request. |
| `review` | Reviews a pull request and posts the findings. |
| `remediation` | Checks each finding, fixes or disputes it, and answers every thread. |
| `qa` | Tests a pull request against its issue's criteria and posts the results. |
| `signoff` | Rules on whether a reviewed pull request may merge. |
| `merge` | Writes the squash message and merges an accepted pull request. |

Start one by name in Claude Code, for example `/venu-ai-sdlc:review`.

## Read more

- [docs/reference.md](docs/reference.md): every option, check and refusal, fork mode in full,
  requiring QA or UX, and building from source.
- [DESIGN.md](DESIGN.md): what this is, how it is structured, and the build chunks.
- [standards/coding.md](standards/coding.md): how agents write code.
- [standards/testing.md](standards/testing.md): what must be tested and how.
- [standards/pull-requests.md](standards/pull-requests.md): branches, commits, review and merge.

## License

[MIT](LICENSE)
