import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { differing, run, vendoredStandards } from './files.js';
import { WORKFLOW_PATH } from './init.js';
import { loadManifest } from './manifest.js';

/** Report whether a repository is set up for the cycle. Exits 1 if any check fails. */
export function doctor(repo: string, options: { offline?: boolean }): number {
  const invalid = loadManifest(repo).problems;
  const stale = differing(repo, vendoredStandards());
  const checks: [label: string, ok: boolean, hint: string][] = [
    ['git repository', run('git', ['rev-parse', '--is-inside-work-tree'], repo) === 'true', 'run "git init"'],
    ['manifest', invalid.length === 0, invalid.join('; ')],
    ['standards current', stale.length === 0, `run "vsdlc sync": ${stale.join(', ')}`],
    ['AGENTS.md', existsSync(join(repo, 'AGENTS.md')), 'agents will not find the standards without it'],
    ['CI workflow', existsSync(join(repo, WORKFLOW_PATH)), `${WORKFLOW_PATH} is missing`],
  ];
  if (!options.offline) {
    const origin = run('git', ['remote', 'get-url', 'origin'], repo) ?? '';
    checks.push(
      ['origin on GitHub', origin.includes('github.com'), 'add a github.com remote named origin'],
      ['gh signed in', run('gh', ['auth', 'status'], repo) !== undefined, 'run "gh auth login"'],
    );
  }

  for (const [label, ok, hint] of checks) console.log(ok ? `ok    ${label}` : `FAIL  ${label}: ${hint}`);
  return checks.every(([, ok]) => ok) ? 0 : 1;
}
