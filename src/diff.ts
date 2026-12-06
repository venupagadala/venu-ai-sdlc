import { spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { run } from './files.js';
import { state } from './ready.js';
import { pullNumber } from './threads.js';

/** A changed path as a file name: separators and percent signs are escaped, so two paths never share a patch file. */
export const patchName = (path: string): string => `${path.replace(/%/g, '%25').replace(/\//g, '%2F')}.patch`;

/**
 * Write a pull request's diff as a bundle a reviewer can read one path at a time: `stat.txt`, `index.txt` (a line per path) and one `.patch` per
 * changed path, in `.git/vsdlc/diff/<n>/`. It is local: the range is the merge base with the main branch (upstream's, in a
 * fork) up to HEAD, or `--since <sha>` up to HEAD. The folder's previous contents are replaced.
 */
export function diff(repo: string, options: { pr?: string; since?: string }): number {
  const number = pullNumber(options.pr);
  if (number === undefined) {
    console.error('give --pr <number> [--since <sha>]');
    return 2;
  }
  const current = state(repo);
  if (!current) return 1;
  const { manifest } = current;
  const git = (...args: string[]) => run('git', args, repo);

  let range: string;
  if (options.since !== undefined) {
    const since = git('rev-parse', '--verify', '--quiet', `${options.since}^{commit}`);
    if (since === undefined) {
      console.error(`cannot diff: ${options.since} is not a commit in this checkout`);
      return 1;
    }
    range = `${since}..HEAD`;
  } else {
    const remote = manifest.kind === 'fork' ? 'upstream' : 'origin';
    const base = [`${remote}/${manifest.mainBranch}`, manifest.mainBranch].find((name) => git('rev-parse', '--verify', '--quiet', `${name}^{commit}`) !== undefined);
    const mergeBase = base === undefined ? undefined : git('merge-base', base, 'HEAD');
    if (mergeBase === undefined) {
      console.error(`cannot diff: no merge base with ${remote}/${manifest.mainBranch}; fetch it first`);
      return 1;
    }
    range = `${mergeBase}..HEAD`;
  }

  const stat = git('diff', '--stat', '--no-renames', range, '--');
  const names = git('diff', '--name-only', '-z', '--no-renames', range, '--');
  if (stat === undefined || names === undefined) {
    console.error(`cannot diff: git could not read ${range}`);
    return 1;
  }
  const paths = names.split('\0').filter((path) => path !== '');

  const gitPath = git('rev-parse', '--git-path', `vsdlc/diff/${number}`);
  const gitDir = git('rev-parse', '--absolute-git-dir');
  if (gitPath === undefined || gitDir === undefined) {
    console.error('cannot diff: git could not name the bundle folder');
    return 1;
  }
  const folder = resolve(repo, gitPath);
  // The folder is deleted recursively next, so it must be below the git directory. Compare real paths: the checkout may sit behind a symlink.
  if (!resolve(realpathSync(repo), gitPath).startsWith(`${realpathSync(gitDir)}${sep}`)) {
    console.error(`cannot diff: ${folder} is not inside the git directory ${gitDir}`);
    return 1;
  }
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'stat.txt'), `${stat}\n`);
  for (const path of paths) {
    const patch = spawnSync('git', ['diff', '--no-renames', range, '--', `:(literal)${path}`], { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 28 });
    if (patch.status !== 0) {
      rmSync(folder, { recursive: true, force: true });
      console.error(`cannot diff: git could not read the change to ${path}: ${patch.error?.message ?? patch.stderr.trim()}`);
      return 1;
    }
    writeFileSync(join(folder, patchName(path)), patch.stdout);
  }
  writeFileSync(join(folder, 'index.txt'), paths.map((path) => `${path}\t${patchName(path)}\n`).join(''));
  console.log(`${folder}\n${paths.length + 2} files: stat.txt, index.txt and ${paths.length} ${paths.length === 1 ? 'patch' : 'patches'}, ${range.replace('..', ' to ')}`);
  return 0;
}
