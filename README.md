# venu-ai-sdlc

Standards and agent procedures for building software on GitHub with coding agents:
lean code, end-to-end tests, and a full pull-request cycle from readiness to merge.
For personal repositories and open-source contributions from forks.

Status: early. Built so far: repository setup, the readiness check, raising a pull
request and posting a review. Remediation and merge are next. See the build chunks in the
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
verify command, and a pull-request template. Files the repository already has are kept.
`vsdlc sync` updates the copied standards to a newer toolkit version.

On a working branch:

```sh
vsdlc ready
vsdlc pr --title "feat: add a greeting" --body-file .git/vsdlc/pr-body.md
vsdlc pr --title "feat: add a greeting" --body-file .git/vsdlc/pr-body.md --execute
```

`ready` checks the branch is clean, merges into its base without conflict and passes the
verify command, then records a receipt for that exact commit. `pr` refuses a commit with
no receipt or an unfinished description, prints the push and create commands, and runs
them with `--execute` if the manifest's `autonomy` is `L1` or higher.

To post a review of pull request 12, with its head checked out:

```sh
vsdlc review --pr 12 --findings .git/vsdlc/findings.json
```

Each finding becomes an inline comment marked blocking or follow-up: a finding holds
the merge if it is High severity, breaks a stated requirement, or is out of scope.

## Agent skills

The procedures agents follow are packaged as a Claude Code plugin:

```
/plugin install venu-ai-sdlc --marketplace venupagadala/venu-ai-sdlc
```

- `readiness`: take a finished branch to an open pull request.
- `review`: review a pull request and post the findings, run by the `reviewer` agent.

## Read

- [DESIGN.md](DESIGN.md): what this is, how it is structured, and the build chunks.
- [standards/coding.md](standards/coding.md): how agents write code.
- [standards/testing.md](standards/testing.md): what must be tested and how.
- [standards/pull-requests.md](standards/pull-requests.md): branches, commits, review and merge.
