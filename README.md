# venu-ai-sdlc

Standards and agent procedures for building software on GitHub with coding agents:
lean code, end-to-end tests, and a full pull-request cycle from readiness to merge.
For personal repositories and open-source contributions from forks.

Status: early. The `vsdlc` command can set a repository up with the standards; the
pull-request cycle is not built yet. See the build chunks in the design.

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

## Read

- [DESIGN.md](DESIGN.md): what this is, how it is structured, and the build chunks.
- [standards/coding.md](standards/coding.md): how agents write code.
- [standards/testing.md](standards/testing.md): what must be tested and how.
- [standards/pull-requests.md](standards/pull-requests.md): branches, commits, review and merge.
