import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { run } from './files.js';
import { type Manifest, loadManifest } from './manifest.js';
import { COMMIT_TYPES } from './names.js';

/** The pull-request standard's branch name: `<type>/<issue>-<slug>`, the issue number optional, the slug with at least one letter. */
const BRANCH = new RegExp(`^(${COMMIT_TYPES.join('|')})/(\\d+-)?(?=[a-z0-9-]*[a-z])[a-z0-9]+(-[a-z0-9]+)*$`);

/** Proof that the verify command passed on one exact commit. Kept inside the git directory, never committed. */
export interface Receipt {
  head: string;
  base: string;
  verify: string;
}

export interface State {
  manifest: Manifest;
  branch: string;
  head: string;
  clean: boolean;
  receiptPath: string;
}

/** What the cycle needs to know about the checkout, or undefined after saying why the manifest is unusable. */
export function state(repo: string): State | undefined {
  const { manifest, problems } = loadManifest(repo);
  if (!manifest) {
    console.error(`manifest: ${problems.join('; ')}`);
    return undefined;
  }
  const git = (...args: string[]) => run('git', args, repo);
  return {
    manifest,
    branch: git('branch', '--show-current') ?? '',
    head: git('rev-parse', 'HEAD') ?? '',
    clean: git('status', '--porcelain') === '',
    receiptPath: resolve(repo, git('rev-parse', '--git-path', 'vsdlc/receipt.json') ?? ''),
  };
}

/** Prove the checked-out branch is ready for review and record a receipt for its commit. */
export function ready(repo: string): number {
  const current = state(repo);
  if (!current) return 1;
  const { manifest, branch, head } = current;

  // A fork's work is measured against the project it contributes to, not against the fork.
  const remote = manifest.kind === 'fork' ? 'upstream' : 'origin';
  const hasRemote = run('git', ['remote', 'get-url', remote], repo) !== undefined;
  const base = hasRemote ? `${remote}/${manifest.mainBranch}` : manifest.mainBranch;
  const fetched = !hasRemote || run('git', ['fetch', remote, manifest.mainBranch], repo) !== undefined;
  const baseSha = run('git', ['rev-parse', base], repo);
  const mergesCleanly = run('git', ['merge-tree', '--write-tree', 'HEAD', base], repo) !== undefined;

  const checks: [ok: boolean, problem: string][] = [
    [branch !== '' && branch !== manifest.mainBranch, `check out a working branch; "${branch}" is not one`],
    [manifest.kind !== 'own' || BRANCH.test(branch), `branch "${branch}" does not match <type>/<issue>-<slug> (type one of ${COMMIT_TYPES.join(', ')}; issue number optional; slug of lowercase letters, digits and hyphens), for example feat/42-contact-form`],
    [current.clean, 'commit or remove uncommitted changes; the receipt covers one exact commit'],
    [fetched, `could not fetch ${manifest.mainBranch} from ${remote}`],
    [baseSha !== undefined && mergesCleanly, `conflicts with ${base}; merge it in and resolve them`],
  ];
  const failed = checks.filter(([ok]) => !ok);
  if (failed.length > 0) {
    for (const [, problem] of failed) console.error(`not ready: ${problem}`);
    return 1;
  }

  console.log(`running verify: ${manifest.verify}`);
  if (spawnSync(manifest.verify, { cwd: repo, shell: true, stdio: 'inherit' }).status !== 0) {
    console.error('not ready: the verify command failed');
    return 1;
  }

  const receipt: Receipt = { head, base: baseSha as string, verify: manifest.verify };
  mkdirSync(dirname(current.receiptPath), { recursive: true });
  writeFileSync(current.receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
  console.log(`ready: ${head.slice(0, 7)} on ${branch} passed verify and merges cleanly into ${base}`);
  return 0;
}
