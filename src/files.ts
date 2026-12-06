import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Root of the installed toolkit: the directory holding standards/ and templates/. */
export const TOOLKIT = fileURLToPath(new URL('..', import.meta.url));
export const VERSION: string = JSON.parse(readFileSync(join(TOOLKIT, 'package.json'), 'utf8')).version;
export const STANDARDS_DIR = '.vsdlc/standards';

/** Files to place in a repository: path relative to its root, mapped to content. */
export type Files = Map<string, string>;

export const template = (name: string): string => readFileSync(join(TOOLKIT, 'templates', name), 'utf8');

/** The toolkit's standards as they are vendored into a repository, with a version stamp. */
export function vendoredStandards(): Files {
  const source = join(TOOLKIT, 'standards');
  const files: Files = new Map([[`${STANDARDS_DIR}/VERSION`, `${VERSION}\n`]]);
  for (const name of readdirSync(source)) {
    files.set(`${STANDARDS_DIR}/${name}`, readFileSync(join(source, name), 'utf8'));
  }
  return files;
}

/** Paths whose content in the repository is missing or differs from the wanted content. */
export function differing(repo: string, files: Files): string[] {
  return [...files].flatMap(([path, content]) => {
    const target = join(repo, path);
    return existsSync(target) && readFileSync(target, 'utf8') === content ? [] : [path];
  });
}

export function write(repo: string, files: Files): void {
  for (const [path, content] of files) {
    const target = join(repo, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}

/** Trimmed stdout of a command, or undefined if it could not run or exited non-zero. */
export function run(command: string, args: string[], cwd: string): string | undefined {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

/** The URL a remote is configured with, as written: unlike `git remote get-url`, not rewritten by `insteadOf`. */
export const remoteUrl = (repo: string, name: string): string | undefined => run('git', ['config', '--get', `remote.${name}.url`], repo);

/** A file's text, or undefined if it cannot be read. */
export function readText(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

export const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * `gh pr view` for a pull request, checked once where it is returned: an empty or malformed answer throws a
 * plain message instead of a TypeError from whatever reads the pull request next.
 */
export function ghPull<T>(repo: string, number: number, fields: string): T {
  const pull = gh(repo, ['pr', 'view', String(number), '--json', fields]);
  const listed = fields.split(',');
  const bad = !isObject(pull) || typeof pull.state !== 'string' || typeof pull.headRefOid !== 'string'
    || (listed.includes('comments') && !Array.isArray(pull.comments))
    || (listed.includes('statusCheckRollup') && !Array.isArray(pull.statusCheckRollup));
  if (bad) throw new Error(`gh answered with an empty or malformed pull request for ${number}; run it again, or check that gh is signed in`);
  return pull as T;
}

/** What is printed when the GitHub CLI cannot be started. */
export const ghNotRun = (error: Error): string => `gh could not be run (${error.message}); install the GitHub CLI and put it on PATH`;

/** The first seven characters of a commit id GitHub reported, or "unknown" when it reported none. */
export const shortSha = (sha: unknown): string => (typeof sha === 'string' ? sha.slice(0, 7) : 'unknown');

/** Call the GitHub CLI and parse its JSON output; `input` is sent on stdin. Throws with gh's own message on failure. */
export function gh(repo: string, args: string[], input?: string): unknown {
  const result = spawnSync('gh', args, { cwd: repo, encoding: 'utf8', input });
  if (result.error) throw new Error(ghNotRun(result.error));
  if (result.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')} failed: ${(result.stderr || result.stdout).trim()}`);
  return JSON.parse(result.stdout || 'null');
}
