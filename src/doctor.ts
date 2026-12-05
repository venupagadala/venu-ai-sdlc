import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { differing, remoteUrl, run, vendoredStandards } from './files.js';
import { WORKFLOW_PATH } from './init.js';
import { forkRepositories, githubRepository, loadManifest, originPushProblem, sameRepository, strayToolkit } from './manifest.js';

/** Report whether a repository is set up for the cycle. Exits 1 if any check fails. */
export function doctor(repo: string, options: { offline?: boolean }): number {
  const { manifest, problems: invalid, external } = loadManifest(repo);
  const isRepository = run('git', ['rev-parse', '--is-inside-work-tree'], repo) === 'true';
  const checks: [label: string, ok: boolean, hint: string][] = [
    ['git repository', isRepository, 'run "git init"'],
    ['manifest', invalid.length === 0, invalid.join('; ')],
  ];
  if (external || manifest?.kind === 'fork') {
    const origin = githubRepository(remoteUrl(repo, 'origin'));
    const upstream = githubRepository(remoteUrl(repo, 'upstream'));
    const named = forkRepositories(manifest);
    checks.push(
      ['origin and upstream on GitHub', origin !== undefined && upstream !== undefined, 'a fork needs github.com remotes named origin (your fork) and upstream (the project)'],
      ['origin and upstream differ', origin === undefined || upstream === undefined || !sameRepository(origin, upstream), 'origin and upstream are the same repository'],
      ['remotes match the manifest', named === undefined || (origin !== undefined && upstream !== undefined && sameRepository(origin, named.fork) && sameRepository(upstream, named.project)), 'a remote no longer points where the manifest says; fix the remote or the manifest'],
      ['origin pushes only to the fork', originPushProblem(repo, manifest?.remotes.origin, manifest?.remotes.upstream) === undefined, originPushProblem(repo, manifest?.remotes.origin, manifest?.remotes.upstream) ?? ''],
      ['no .vsdlc directory', !strayToolkit(repo, upstream), 'nothing of the toolkit may live in a fork checkout; remove .vsdlc (the project\'s own is fine)'],
    );
  } else {
    const stale = differing(repo, vendoredStandards());
    checks.push(
      ['standards current', stale.length === 0, `run "vsdlc sync": ${stale.join(', ')}`],
      ['AGENTS.md', existsSync(join(repo, 'AGENTS.md')), 'agents will not find the standards without it'],
      ['CI workflow', existsSync(join(repo, WORKFLOW_PATH)), `${WORKFLOW_PATH} is missing`],
    );
    if (!options.offline) checks.push(['origin on GitHub', (run('git', ['remote', 'get-url', 'origin'], repo) ?? '').includes('github.com'), 'add a github.com remote named origin']);
  }
  if (!options.offline) checks.push(['gh signed in', run('gh', ['auth', 'status'], repo) !== undefined, 'run "gh auth login"']);

  for (const [label, ok, hint] of checks) console.log(ok ? `ok    ${label}` : `FAIL  ${label}: ${hint}`);
  return checks.every(([, ok]) => ok) ? 0 : 1;
}
