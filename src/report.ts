import { gh, isObject, isText, readText } from './files.js';
import type { State } from './ready.js';
import { pullNumber } from './threads.js';

/** What a role's review of one area can conclude. Shared by the QA exploration and the UX review. */
const AREA_RESULTS = ['ok', 'issue', 'not-applicable'];

export interface Area {
  area: string;
  result: string;
  notes: string;
}

/** Everything wrong with a list that must give each required area one result with notes; empty means valid. */
export function areaProblems(value: unknown, label: string, required: string[]): string[] {
  if (!Array.isArray(value)) return [`${label} must be a list with one entry for each of ${required.join(', ')}`];
  const found: string[] = [];
  value.forEach((entry: unknown, index) => {
    const check = (ok: boolean, message: string) => {
      if (!ok) found.push(`${label} ${index + 1}: ${message}`);
    };
    if (!isObject(entry)) return check(false, 'must be an object');
    check(required.includes(entry.area as string), `area must be one of ${required.join(', ')}`);
    check(AREA_RESULTS.includes(entry.result as string), `result must be one of ${AREA_RESULTS.join(', ')}`);
    check(isText(entry.notes), 'notes must say what was tried and seen, or why the area does not apply');
  });
  const named = value.flatMap((entry: unknown) => (isObject(entry) && typeof entry.area === 'string' ? [entry.area] : []));
  for (const area of required) {
    const count = named.filter((name) => name === area).length;
    if (count === 0) found.push(`${label}: ${area} is missing`);
    if (count > 1) found.push(`${label}: ${area} is given more than once`);
  }
  return found;
}

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Text made safe for a table cell: GitHub would otherwise drop "<none>" as a tag, and a pipe or newline would
 * break the row. Text in backticks is left alone, since GitHub shows it literally.
 */
const cell = (text: string): string =>
  text
    .trim()
    .split(/(`[^`\n]*`)/)
    .map((part, index) => (index % 2 === 0 ? escapeHtml(part) : part))
    .join('')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, '<br>');

/** A Markdown table whose cells are made safe. */
export const table = (header: string[], rows: string[][]): string =>
  [`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`)].join('\n');

/** The pull-request number and parsed report an agent gave, or the exit code after saying what is wrong. */
export function loadReport(pr: string | undefined, report: string | undefined): { number: number; value: unknown } | number {
  const number = pullNumber(pr);
  const text = readText(report ?? '');
  if (number === undefined || text === undefined) {
    console.error('give --pr <number> and --report <path to a readable JSON file>');
    return 2;
  }
  try {
    return { number, value: JSON.parse(text) };
  } catch (error) {
    console.error(`cannot post: the report file is not valid JSON: ${(error as Error).message}`);
    return 1;
  }
}

export interface Pull {
  state: string;
  headRefOid: string;
  closingIssuesReferences: { number: number }[];
}

/** The pull request, if it is open with its head checked out and nothing uncommitted; otherwise says why not and returns undefined. */
export function pullAtHead(repo: string, current: State, number: number): Pull | undefined {
  const pull = gh(repo, ['pr', 'view', String(number), '--json', 'state,headRefOid,closingIssuesReferences']) as Pull;
  if (pull.state === 'OPEN' && pull.headRefOid === current.head && current.clean) return pull;
  // A report describes the commit that was examined, so that commit, and nothing else, must be what is checked out.
  console.error(`cannot post: pull request ${number} must be open with its head (${pull.headRefOid.slice(0, 7)}) checked out and no uncommitted changes`);
  return undefined;
}

/** Post a comment on an issue or pull request and print where it landed. */
export function postComment(repo: string, number: number, body: string): void {
  const posted = gh(repo, ['api', '--method', 'POST', `repos/{owner}/{repo}/issues/${number}/comments`, '--input', '-'], JSON.stringify({ body })) as { html_url: string };
  console.log(posted.html_url);
}
