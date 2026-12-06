import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { ghNotRun, readText } from './files.js';
import { dryRunOrRefused, loadManifest, refusedInFork } from './manifest.js';
import { TITLE_LIMIT } from './pr.js';

const SECTIONS = ['## Problem', '## Acceptance criteria', '## Out of scope'];
const ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/;
/** An opening fence is indented at most three spaces and a backtick fence has no backtick in its info string; a closing fence has no info string. */
const FENCE = /^ {0,3}(`{3,}(?!.*`)|~{3,})(.*)$/;
/** The line an issue carries when it changes what a user sees; the cycle asks the UX role for a brief on it. */
export const CHANGES_WHAT_A_USER_SEES = 'Changes what a user sees.';
const CRITERION = /^\*{0,2}AC(\d+)\b[\s:.*)-]*(.*)$/;

/** The lines under a heading, up to the next heading of the same level; undefined if the heading is absent. */
export function section(body: string, heading: string): string | undefined {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trimEnd() === heading);
  if (start < 0) return undefined;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  return rest.slice(0, end < 0 ? undefined : end).join('\n');
}

/** True when the last trimmed line of the Problem section is the "changes what a user sees" line. */
export function endsWithChangesLine(body: string): boolean {
  return section(body, '## Problem')?.trimEnd().split('\n').at(-1)?.trim() === CHANGES_WHAT_A_USER_SEES;
}

/** The lines outside fenced code blocks: a list inside a fence is an example, not part of the list. */
function outsideFences(lines: string[]): string[] {
  let open: string | undefined;
  return lines.filter((line) => {
    const [, fence, info = ''] = FENCE.exec(line) ?? [];
    if (open === undefined) {
      open = fence;
      return fence === undefined;
    }
    if (fence !== undefined && fence[0] === open[0] && fence.length >= open.length && info.trim() === '') open = undefined;
    return false;
  });
}

/** The outermost list items under the criteria heading, each matched against the "AC<n>" opening. */
function acceptanceCriteria(body: string): { items: string[]; criteria: (RegExpExecArray | null)[]; mixedIndent: boolean } {
  // The least-indented list items under the heading are the criteria; deeper lines belong to the item above them.
  const listed = outsideFences((section(body, '## Acceptance criteria') ?? '').split('\n')).flatMap((line) => {
    const match = ITEM.exec(line);
    return match ? [{ indent: match[1] ?? '', text: match[2] ?? '' }] : [];
  });
  // Tabs and spaces cannot be compared as widths, so a list that uses both is refused rather than guessed at.
  const mixedIndent = listed.some((item) => item.indent.includes('\t')) && listed.some((item) => item.indent.includes(' '));
  const outermost = Math.min(...listed.map((item) => item.indent.length));
  const items = listed.filter((item) => item.indent.length === outermost).map((item) => item.text);
  return { items, criteria: items.map((item) => CRITERION.exec(item)), mixedIndent };
}

/** The numbers of the "AC<n>" criteria a description lists, in order, repeats included. */
export const criterionNumbers = (body: string): number[] =>
  acceptanceCriteria(body).criteria.flatMap((criterion) => (criterion ? [Number(criterion[1])] : []));

/** Template comments left in a text, and each of the headings it lacks or leaves empty. `noun` is what the text is called. */
export function sectionProblems(text: string, noun: string, headings: string[]): string[] {
  const found: string[] = [];
  if (text.includes('<!--')) found.push(`${noun} still has template comments; replace them`);
  for (const heading of headings) {
    const content = section(text, heading);
    if (content === undefined) found.push(`${noun} is missing "${heading}"`);
    else if (content.trim() === '') found.push(`"${heading}" is empty`);
  }
  return found;
}

/** Everything that stops a description from being work an agent can be held to; empty means none. */
export function issueProblems(title: string, body: string): string[] {
  const found: string[] = [];
  if (title.trim() === '' || title.length > TITLE_LIMIT) found.push(`title must be 1 to ${TITLE_LIMIT} characters`);
  return [...found, ...sectionProblems(body, 'description', SECTIONS), ...criteriaProblems(body)];
}

/** Everything wrong with a description's list of acceptance criteria; empty means each is numbered in order and says something. */
export function criteriaProblems(body: string): string[] {
  const found: string[] = [];
  const { items, criteria, mixedIndent } = acceptanceCriteria(body);
  if (mixedIndent) return ['acceptance criteria are indented with a mix of tabs and spaces; indent with one or the other'];
  if (items.length === 0) found.push('no acceptance criteria: write each as a list item that opens with "AC1", "AC2", ...');
  criteria.forEach((criterion, index) => {
    const wanted = `AC${index + 1}`;
    if (!criterion) found.push(`acceptance criteria item ${index + 1} must open with "${wanted}": "${items[index]}"`);
    else if (Number(criterion[1]) !== index + 1) found.push(`acceptance criteria must be numbered AC1, AC2, ... in order; item ${index + 1} is AC${criterion[1]}, not ${wanted}`);
    else if (criterion[2]?.trim() === '') found.push(`${wanted} says nothing; state what can be observed`);
  });
  return found;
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
  if (manifest && refusedInFork(manifest, 'issues live in the upstream project; the human files or claims them, so a fork has none to create')) return 1;
  if (!manifest || found.length > 0) {
    for (const problem of found) console.error(`cannot create: ${problem}`);
    return 1;
  }

  const create = ['issue', 'create', '--title', title, '--body-file', resolve(bodyFile as string)];
  console.log(`gh ${create.slice(0, 2).join(' ')}: "${title}"`);
  const numbers = criterionNumbers(body);
  console.log(numbers.length === 1 ? '1 criterion: AC1' : `${numbers.length} criteria: AC${numbers[0]} to AC${numbers.at(-1)}`);
  console.log(`${CHANGES_WHAT_A_USER_SEES} line ${endsWithChangesLine(body) ? 'found at the end of Problem' : 'not found at the end of Problem'}`);
  const stop = dryRunOrRefused(manifest, options.execute);
  if (stop !== undefined) return stop;
  const created = spawnSync('gh', create, { cwd: repo, stdio: 'inherit' });
  if (created.error) console.error(ghNotRun(created.error));
  return created.status === 0 ? 0 : 1;
}
