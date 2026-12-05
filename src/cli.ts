#!/usr/bin/env node
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { doctor } from './doctor.js';
import { init } from './init.js';
import { pr } from './pr.js';
import { ready } from './ready.js';
import { review } from './review.js';
import { sync } from './sync.js';

const USAGE = `usage: vsdlc <command> [dir] [options]

  init    set up a repository: manifest, standards, AGENTS.md, CI workflow, PR template
            --verify "<command>"   required: the command that must pass before merge
            --e2e "<command>"      the command that runs only the end-to-end tests
            --main <branch>        branch pull requests target (default: current branch)
            --autonomy L0|L1|L2    highest level agents may act at (default: L0)
            --no-attribution       leave AI co-author lines off commits and pull requests
  sync    update the repository's copy of the standards to this toolkit's version
  doctor  check that a repository is set up
            --offline              skip the checks that need GitHub
  ready   prove the checked-out branch is ready for review: clean, no conflict with
          its base, verify command green; records a receipt for the commit
  pr      push the branch and open its pull request; needs a receipt for the commit
            --title "<type>: <summary>"
            --body-file <path>     description following the pull-request template
  review  post review findings on a pull request as one review with inline comments;
          the pull request's head must be checked out
            --pr <number>
            --findings <path>      JSON: { summary, findings: [{ path, line, severity, kind,
                                   rule, evidence, suggestion? }] }

init, sync, pr and review are dry runs unless given --execute.
exit codes: 0 yes, 1 no, 2 usage error`;

function main(argv: string[]): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        verify: { type: 'string' },
        e2e: { type: 'string' },
        main: { type: 'string' },
        autonomy: { type: 'string' },
        'no-attribution': { type: 'boolean' },
        execute: { type: 'boolean' },
        offline: { type: 'boolean' },
        title: { type: 'string' },
        'body-file': { type: 'string' },
        pr: { type: 'string' },
        findings: { type: 'string' },
      },
    });
  } catch (error) {
    console.error(`${(error as Error).message}\n\n${USAGE}`);
    return 2;
  }
  const [command, dir = '.'] = parsed.positionals;
  const repo = resolve(dir);
  switch (command) {
    case 'init':
      return init(repo, parsed.values);
    case 'sync':
      return sync(repo, parsed.values);
    case 'doctor':
      return doctor(repo, parsed.values);
    case 'ready':
      return ready(repo);
    case 'pr':
      return pr(repo, parsed.values);
    case 'review':
      return review(repo, parsed.values);
    default:
      console.error(USAGE);
      return 2;
  }
}

process.exitCode = main(process.argv.slice(2));
