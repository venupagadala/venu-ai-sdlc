import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isObject, isText } from './files.js';

export const MANIFEST_PATH = '.vsdlc/repo.json';

const KINDS = ['own', 'fork'];
const LEVELS = ['L0', 'L1', 'L2'];
const KEYS = ['schema', 'kind', 'mainBranch', 'remotes', 'verify', 'e2e', 'autonomy', 'attribution', 'require'];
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

  const remotes = value.remotes;
  if (!isObject(remotes)) {
    found.push('remotes must be an object');
  } else {
    for (const [name, url] of Object.entries(remotes)) {
      check(name === 'origin' || name === 'upstream', `unknown remote "${name}"`);
      check(isText(url), `remotes.${name} must be a URL`);
    }
    check(value.kind !== 'fork' || isText(remotes.upstream), 'a fork must name remotes.upstream');
  }
  return found;
}

/** The manifest on disk, or the reasons it cannot be used (missing, unparseable, invalid). */
export function loadManifest(repo: string): { manifest?: Manifest; problems: string[] } {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(join(repo, MANIFEST_PATH), 'utf8'));
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    return { problems: [missing ? `${MANIFEST_PATH} is missing; run "vsdlc init"` : `${MANIFEST_PATH} is not valid JSON`] };
  }
  const found = problems(value);
  return found.length > 0 ? { problems: found } : { manifest: value as Manifest, problems: [] };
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
