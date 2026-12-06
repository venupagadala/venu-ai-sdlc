import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { isObject, isText, remoteUrl, run } from './files.js';
import { repositoryIdentity } from './identity.js';

export const MANIFEST_PATH = '.vsdlc/repo.json';
const GITHUB_REPOSITORY = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-][\w.-]*)\/([\w-][\w.-]*?)(?:\.git)?\/?$/i;

export interface GitHubRepository {
  owner: string;
  repo: string;
}

/** The owner and name a GitHub clone URL (https or ssh) points at, or undefined for any other URL. */
export function githubRepository(url: unknown): GitHubRepository | undefined {
  const match = typeof url === 'string' ? GITHUB_REPOSITORY.exec(url) : null;
  return match?.[1] !== undefined && match[2] !== undefined ? { owner: match[1], repo: match[2] } : undefined;
}

export const sameRepository = (a: GitHubRepository, b: GitHubRepository): boolean => `${a.owner}/${a.repo}`.toLowerCase() === `${b.owner}/${b.repo}`.toLowerCase();

/** Where a fork's manifest lives: outside every checkout, under the toolkit's home directory (VSDLC_HOME overrides it). */
export const forkManifestPath = ({ owner, repo }: GitHubRepository): string =>
  join(process.env.VSDLC_HOME ?? join(homedir(), '.vsdlc'), 'forks', owner.toLowerCase(), repo.toLowerCase(), 'repo.json');

const KINDS = ['own', 'fork'];
const LEVELS = ['L0', 'L1', 'L2'];
const KEYS = ['schema', 'kind', 'mainBranch', 'remotes', 'verify', 'e2e', 'autonomy', 'attribution', 'require', 'upstreamRules'];
/** The roles whose passing report a merge can be made to wait for. */
const ROLES = ['qa', 'ux'];

export interface Manifest {
  schema: 1;
  kind: 'own' | 'fork';
  mainBranch: string;
  remotes: { origin?: string; upstream?: string };
  /** The single command that must pass before merge. Owned by the repository, never guessed. */
  verify: string;
  e2e?: string;
  autonomy: 'L0' | 'L1' | 'L2';
  attribution: boolean;
  /** Roles whose report must pass at the head commit before sign-off or merge. */
  require?: ('qa' | 'ux')[];
  /** Forks only: paths, relative to the checkout, of the project's contribution files. */
  upstreamRules?: string[];
}

/** Everything wrong with a manifest value; empty means valid. */
export function problems(value: unknown): string[] {
  if (!isObject(value)) return ['manifest must be a JSON object'];
  const found: string[] = [];
  const check = (ok: boolean, message: string) => {
    if (!ok) found.push(message);
  };

  for (const key of Object.keys(value)) check(KEYS.includes(key), `unknown key "${key}"`);
  check(value.schema === 1, 'schema must be 1');
  check(KINDS.includes(value.kind as string), `kind must be one of ${KINDS.join(', ')}`);
  check(isText(value.mainBranch), 'mainBranch must be a branch name');
  check(isText(value.verify), 'verify must be a command');
  check(value.e2e === undefined || isText(value.e2e), 'e2e must be a command when present');
  check(LEVELS.includes(value.autonomy as string), `autonomy must be one of ${LEVELS.join(', ')}`);
  check(typeof value.attribution === 'boolean', 'attribution must be true or false');

  const roles = value.require;
  check(
    roles === undefined || (Array.isArray(roles) && roles.length > 0 && roles.every((role) => ROLES.includes(role)) && new Set(roles).size === roles.length),
    `require must list ${ROLES.join(', ')} or both, without repeats`,
  );

  const rules = value.upstreamRules;
  check(rules === undefined || (value.kind === 'fork' && Array.isArray(rules) && rules.every(isText)), 'upstreamRules must be a list of paths, and only a fork has one');

  const remotes = value.remotes;
  if (!isObject(remotes)) {
    found.push('remotes must be an object');
  } else {
    for (const [name, url] of Object.entries(remotes)) {
      check(name === 'origin' || name === 'upstream', `unknown remote "${name}"`);
      check(isText(url), `remotes.${name} must be a URL`);
    }
    if (value.kind === 'fork') found.push(...forkRemoteProblems(remotes));
  }
  return found;
}

/** What is wrong with the remotes of a fork: both must be named, on GitHub, and different repositories. */
function forkRemoteProblems(remotes: Record<string, unknown>): string[] {
  const found: string[] = [];
  const [upstream, origin] = ['upstream', 'origin'].map((name) => {
    const repository = githubRepository(remotes[name]);
    if (!isText(remotes[name])) found.push(`a fork must name remotes.${name}`);
    else if (!repository) found.push(`remotes.${name} must be a GitHub repository URL`);
    return repository;
  });
  if (upstream && origin && sameRepository(upstream, origin)) found.push('remotes.origin and remotes.upstream are the same repository');
  return found;
}

/** The manifest at a path, or the reasons it cannot be used; `missing` is set when there is no file there. */
function readManifest(path: string, absent: string): { manifest?: Manifest; problems: string[]; missing: boolean } {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    return { problems: [missing ? absent : `${path} is not valid JSON`], missing };
  }
  const found = problems(value);
  return found.length > 0 ? { problems: found, missing: false } : { manifest: value as Manifest, problems: [], missing: false };
}

const repositoryName = ({ owner, repo }: GitHubRepository): string => `${owner}/${repo}`;


/**
 * The manifest for a checkout, or the reasons it cannot be used. A manifest is usable only when `gh` can be pinned to
 * the repository it names as `remotes.origin` (a github.com URL) and this checkout's origin is that same repository,
 * by identity rather than spelling: either the origin as configured or as git resolves it (`insteadOf`) matches, so a
 * `gh:` shorthand or an SSH host alias works. The one manifest without an origin that is usable belongs to a brand-new
 * repository with no remotes at all. A repository's own `.vsdlc/repo.json` that is not
 * usable here belongs to someone else (a fork carries its project's), and the fork's manifest is looked up under the
 * home directory by the `upstream` remote. `external` says the home directory was consulted.
 */
export function loadManifest(repo: string): { manifest?: Manifest; problems: string[]; external: boolean } {
  const checkout = [remoteUrl(repo, 'origin'), run('git', ['remote', 'get-url', 'origin'], repo)].flatMap((url) => repositoryIdentity(url) ?? []);
  const upstreamUrl = remoteUrl(repo, 'upstream') ?? run('git', ['remote', 'get-url', 'upstream'], repo);
  const upstream = githubRepository(upstreamUrl);
  const inTree = readManifest(join(repo, MANIFEST_PATH), `${MANIFEST_PATH} is missing; run "vsdlc init"`);
  const fix = (where: string): string => `to use ${where}, set remotes.origin in it to this checkout's origin as a github.com URL (vsdlc init refuses once a manifest exists)`;
  /** Why the manifest cannot be used for this checkout; empty when it can. */
  const unusable = (found: Manifest, where: string): string[] => {
    const recorded = found.remotes.origin;
    if (recorded === undefined) {
      return lines(run('git', ['remote'], repo)).length === 0 ? [] : [`${where} records no origin, so gh cannot be pinned to a repository; ${fix(where)}`];
    }
    const named = githubRepository(recorded);
    if (named === undefined) return [`${where} names ${recorded} as the origin, which is not a github.com repository, so gh cannot be pinned to it; ${fix(where)}`];
    return checkout.includes(repositoryIdentity(recorded) as string) ? [] : [`${where} names ${repositoryName(named)} as the origin, but this checkout's origin is ${remoteUrl(repo, 'origin') ?? 'missing'}`];
  };

  let foreign = '';
  if (!inTree.missing) {
    if (!inTree.manifest) return { problems: inTree.problems, external: false };
    const wrong = unusable(inTree.manifest, MANIFEST_PATH);
    if (wrong.length === 0) return { manifest: inTree.manifest, problems: [], external: false };
    if (!upstream) return { problems: wrong, external: false };
    foreign = wrong.join('; ');
  } else if (!upstream) {
    return { problems: inTree.problems, external: false };
  }
  const path = forkManifestPath(upstream as GitHubRepository);
  const hint = `run "vsdlc init --fork --verify <command>" for a fork, or "vsdlc init" for your own repository`;
  const { manifest, problems: found } = readManifest(path, `${foreign ? `${MANIFEST_PATH} here belongs to the upstream project or names no repository this checkout's origin matches (${foreign}), and ` : ''}${path} is missing; ${hint}`);
  if (!manifest) return { problems: found, external: true };
  const wrong = [...(manifest.kind === 'fork' ? [] : [`${path} is not a fork manifest`]), ...unusable(manifest, path)];
  return wrong.length > 0 ? { problems: wrong, external: true } : { manifest, problems: [], external: true };
}

/**
 * True when the checkout holds a `.vsdlc` directory that is not the toolkit's doing in this fork: one whose manifest
 * names the upstream project as its origin, by identity, or no origin at all, is the project's own and is left alone;
 * anything else is refused.
 */
export function strayToolkit(repo: string, project: GitHubRepository | undefined): boolean {
  if (!existsSync(join(repo, '.vsdlc'))) return false;
  const own = readManifest(join(repo, MANIFEST_PATH), '').manifest;
  if (own === undefined) return true;
  const origin = own.remotes.origin;
  return origin !== undefined && repositoryIdentity(origin) !== (project && repositoryIdentity(repositoryName(project)));
}

const lines = (output: string | undefined): string[] => (output ?? '').split('\n').filter((line) => line !== '');

/** The `owner/repo` an https, ssh:// or scp-form URL names, only when its path is exactly two plain segments; else undefined. */
function strictIdentity(url: string): string | undefined {
  const scheme = /^[a-z][a-z0-9+.-]*:\/\/[^/]*\/(.*)$/i.exec(url);
  const scp = scheme ? null : /^(?:[^@/\s]+@)?[^@/:\s]{2,}:(?!\/)(.*)$/.exec(url);
  const path = scheme?.[1] ?? scp?.[1];
  if (path === undefined) return undefined;
  const segments = path.replace(/\/$/, '').replace(/\.git$/, '').split('/');
  const plain = segments.length === 2 && segments.every((segment) => /^[A-Za-z0-9._-]+$/.test(segment) && segment !== '.' && segment !== '..');
  return plain ? segments.join('/').toLowerCase() : undefined;
}

/** The real path of a local path, or the path itself when it does not exist (yet). */
function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * What a local repository's URL is compared by: without a `file://` prefix, a trailing slash or a `.git` suffix, lowercased
 * (a case-insensitive disk makes `W` and `w` one place), as the real path where the path exists and as written where it
 * does not. Both are returned, so `W` and `W.git` meet whichever of them exists.
 */
function localKeys(url: string): string[] {
  const path = url.replace(/^file:\/\//i, '').replace(/\/+$/, '');
  const bare = path.replace(/\.git$/i, '');
  return [...new Set([path, bare, realPath(path), realPath(bare)].map((candidate) => candidate.replace(/\.git$/i, '').toLowerCase()))];
}

const isLocal = (url: string): boolean => /^(?:file:\/\/)?\//i.test(url);

/**
 * Why a push to `origin` cannot be trusted to land in the fork, or undefined when it can. `git push origin` goes where
 * git resolves it, not where `remote.origin.url` reads: a second url, a `pushurl`, and `insteadOf` or `pushInsteadOf`
 * rules can each send it to the upstream project. So `origin` must have one url and no pushurl, resolve to one push
 * url, and that url is accepted only by an allowlist, because spellings of the upstream (`..`, `%` escapes) cannot be
 * enumerated: either its path is exactly `owner/repo` of plain characters and that is the fork the manifest names
 * (`forkUrl`; any host, so an SSH alias works), or it is a local path that is not the real path of anything upstream
 * resolves to. Anything else is refused.
 */
export function originPushProblem(repo: string, forkUrl?: string, upstreamUrl?: string): string | undefined {
  const git = (...args: string[]) => lines(run('git', args, repo));
  if (git('config', '--get-all', 'remote.origin.url').length !== 1) return 'remote.origin.url must have exactly one value';
  if (git('config', '--get-all', 'remote.origin.pushurl').length > 0) return 'remote.origin.pushurl is set; a push could go somewhere other than the fork';
  const pushes = git('remote', 'get-url', '--push', '--all', 'origin');
  if (pushes.length !== 1) return 'origin must resolve to exactly one push URL';
  const push = pushes[0] as string;
  const fork = forkUrl === undefined ? undefined : repositoryIdentity(forkUrl);
  const named = /^file:/i.test(push) ? undefined : strictIdentity(push);
  if (named !== undefined && named === fork) return undefined;
  if (isLocal(push)) {
    const upstream = [...git('remote', 'get-url', '--all', 'upstream'), ...git('remote', 'get-url', '--push', '--all', 'upstream'), ...(upstreamUrl ? [upstreamUrl] : [])];
    const there = localKeys(push);
    if (!upstream.some((url) => isLocal(url) && localKeys(url).some((key) => there.includes(key)))) return undefined;
    return `a push to origin would go to ${push}, which is the upstream project`;
  }
  return `a push to origin would go to ${push}, which is not the fork the manifest names (owner/repo of plain characters) or a local path`;
}

/** The fork and the project it contributes to, or undefined for an own repository. */
export function forkRepositories(manifest: Manifest | undefined): { fork: GitHubRepository; project: GitHubRepository } | undefined {
  const fork = githubRepository(manifest?.remotes.origin);
  const project = githubRepository(manifest?.remotes.upstream);
  return manifest?.kind === 'fork' && fork && project ? { fork, project } : undefined;
}

/** The `github.com/owner/repo` of the manifest's origin, which `gh` is told to use for every call (host included, so GH_HOST cannot redirect it); undefined when it is not on GitHub. */
export function ghTarget(manifest: Manifest | undefined): string | undefined {
  const origin = githubRepository(manifest?.remotes.origin);
  return origin && `github.com/${repositoryName(origin)}`;
}

/** True, after saying why, when the manifest is a fork's and the command is one a fork does not have. */
export function refusedInFork(manifest: Manifest, reason: string): boolean {
  if (manifest.kind !== 'fork') return false;
  console.error(`cannot: ${reason}`);
  return true;
}

/**
 * The gate every command that changes GitHub passes through: 0 after a dry run, 1 when the manifest's
 * autonomy is below what the action needs, undefined when the caller should go ahead.
 */
export function dryRunOrRefused(manifest: Manifest, execute: boolean | undefined, needs: 'L1' | 'L2' = 'L1'): number | undefined {
  if (!execute) {
    console.log('dry run: nothing sent to GitHub; re-run with --execute');
    return 0;
  }
  if (manifest.autonomy < needs) {
    console.error(`autonomy is ${manifest.autonomy} and this needs ${needs}: hand the above to the human, or raise "autonomy" in .vsdlc/repo.json`);
    return 1;
  }
  return undefined;
}
