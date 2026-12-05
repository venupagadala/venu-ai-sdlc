import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { readText } from './files.js';
import { dryRunOrRefused, loadManifest } from './manifest.js';
import { TITLE_LIMIT } from './pr.js';

const SECTIONS = ['## Problem', '## Acceptance criteria', '## Out of scope'];

/** The numbers of the criteria under "## Acceptance criteria", in the order written: lines that open with "AC<n>". */
function criteria(body: string): number[] {
  const section = body.split(/^## Acceptance criteria\s*$/m)[1]?.split(/^## /m)[0] ?? '';
  return [...section.matchAll(/^\s*(?:[-*]\s+)?(?:\[[ x]\]\s+)?\*{0,2}AC(\d+)\b/gm)].map((match) => Number(match[1]));
}

/** Everything that stops a description from being work an agent can be held to; empty means none. */
export function issueProblems(title: string, body: string): string[] {
  const numbers = criteria(body);
  const checks: [ok: boolean, problem: string][] = [
    [title.trim() !== '' && title.length <= TITLE_LIMIT, `title must be ${TITLE_LIMIT} characters or fewer`],
    ...SECTIONS.map((heading): [boolean, string] => [new RegExp(`^${heading}\\s*$`, 'm').test(body), `description is missing "${heading}"`]),
    [!body.includes('<!--'), 'description still has template comments; replace them'],
    [numbers.length > 0, 'no acceptance criteria: start each with "AC1", "AC2", ... so later work can cite it'],
    [numbers.every((number, index) => number === index + 1), `acceptance criteria must be numbered AC1, AC2, ... in order; found ${numbers.map((number) => `AC${number}`).join(', ')}`],
  ];
  return checks.filter(([ok]) => !ok).map(([, problem]) => problem);
}

/** Create an issue, once its description states the problem, numbered acceptance criteria and what is out of scope. */
export function issue(repo: string, options: { title?: string; 'body-file'?: string; execute?: boolean }): number {
  const { title, 'body-file': bodyFile } = options;
  const body = bodyFile && readText(bodyFile);
  if (!title || !body) {
    console.error('give --title "<summary>" and --body-file <path to a readable description>');
    return 2;
  }
  const { manifest, problems } = loadManifest(repo);
  const found = manifest ? issueProblems(title, body) : problems;
  if (manifest && manifest.kind !== 'own') found.push('fork mode is not built yet');
  if (!manifest || found.length > 0) {
    for (const problem of found) console.error(`cannot create: ${problem}`);
    return 1;
  }

  const create = ['issue', 'create', '--title', title, '--body-file', resolve(bodyFile as string)];
  console.log(`gh ${create.slice(0, 2).join(' ')}: "${title}"`);
  const stop = dryRunOrRefused(manifest, options.execute);
  if (stop !== undefined) return stop;
  return spawnSync('gh', create, { cwd: repo, stdio: 'inherit' }).status === 0 ? 0 : 1;
}
