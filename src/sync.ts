import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { VERSION, differing, vendoredStandards, write } from './files.js';
import { MANIFEST_PATH } from './manifest.js';

/** Bring a repository's vendored standards up to this toolkit's version. Exits 1 while changes are pending. */
export function sync(repo: string, options: { execute?: boolean }): number {
  if (!existsSync(join(repo, MANIFEST_PATH))) {
    console.error(`${MANIFEST_PATH} is missing; run "vsdlc init" first`);
    return 1;
  }
  const standards = vendoredStandards();
  const stale = differing(repo, standards);
  if (stale.length === 0) {
    console.log(`standards are current (${VERSION})`);
    return 0;
  }
  for (const path of stale) console.log(`update  ${path}`);
  if (!options.execute) {
    console.log('dry run: nothing written; re-run with --execute');
    return 1;
  }
  write(repo, new Map(stale.map((path) => [path, standards.get(path) as string])));
  console.log(`standards updated to ${VERSION}; review with "git diff" and commit`);
  return 0;
}
