import { gh, isObject, isText, readText } from './files.js';
import type { State } from './ready.js';
import { pullNumber } from './threads.js';

/** What a role's review of one area can conclude. Shared by the QA exploration and the UX review. */
export const AREA_RESULTS = ['ok', 'issue', 'not-applicable'];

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

/**
 * Outside a code span GitHub reads `&`, `<` and `>` as HTML, a backslash as an escape, and `*`, `_` and `~` as
 * emphasis, which swallows them from glob patterns and names like __init__; as entities all of them show as written.
 */
const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\\*_~]/g, (character) => `&#${character.charCodeAt(0)};`);

/**
 * Text made safe to render within one block, read left to right as GitHub reads it. Outside a code span, `&`, `<`, `>`
 * and backslashes are escaped, and a backtick after a backslash is text. A code span opens at a run of backticks and
 * closes at the next run of the same length, whatever lies between; it is copied unchanged, because GitHub shows it
 * literally. A run with no partner is escaped, so it cannot pair with a backtick elsewhere.
 */
function safeInline(text: string): string {
  let safe = '';
  let at = 0;
  while (at < text.length) {
    if (text.startsWith('\\`', at)) {
      safe += '&#92;&#96;';
      at += 2;
      continue;
    }
    const run = /^`+/.exec(text.slice(at))?.[0];
    if (run === undefined) {
      safe += escapeHtml(text[at] ?? '');
      at++;
      continue;
    }
    // The closing run must be exactly as long: not part of a longer one.
    const close = new RegExp(`(?<!\`)${run}(?!\`)`).exec(text.slice(at + run.length));
    if (!close) {
      safe += '&#96;'.repeat(run.length);
      at += run.length;
      continue;
    }
    const end = at + run.length + close.index + run.length;
    safe += text.slice(at, end);
    at = end;
  }
  return safe;
}

/** Text outside a table, made safe paragraph by paragraph: a code span cannot reach across a blank line. */
export const safeText = (text: string): string =>
  text
    .trim()
    .split(/(\n\s*\n)/)
    .map((paragraph, index) => (index % 2 === 0 ? safeInline(paragraph) : paragraph))
    .join('');

/**
 * Text made safe for a table cell. Each line is made safe on its own, because the lines are joined with <br> and a
 * backtick on one must not pair with one on another; a pipe would break the row.
 */
const cell = (text: string): string =>
  text
    .trim()
    .split(/\r?\n/)
    .map((line) => safeInline(line).replace(/\|/g, '\\|'))
    .join('<br>');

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
