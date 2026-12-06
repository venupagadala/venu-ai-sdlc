import { gh, isObject, isText, readText } from './files.js';
import { section, sectionProblems } from './issue.js';
import { dryRunOrRefused, refusedInFork } from './manifest.js';
import { state } from './ready.js';
import { type Area, areaProblems, loadReport, postComment, pullAtHead, safeText, table } from './report.js';
import { pullNumber } from './threads.js';

const AREAS = ['layout', 'consistency', 'states', 'responsive', 'accessibility', 'wording'];
const SEVERITIES = ['High', 'Medium', 'Low'];
const BRIEF_SECTIONS = ['## Flow', '## States', '## Wording', '## Accessibility'];
/** A fifth section a brief may carry; when present it must say something. */
const OPEN_QUESTIONS = '## Open questions';

/** True when the optional Open questions heading appears before any of the four required sections. */
function openQuestionsFirst(text: string): boolean {
  const lines = text.split(/\r?\n/).map((line) => line.trimEnd());
  const open = lines.indexOf(OPEN_QUESTIONS);
  return open >= 0 && BRIEF_SECTIONS.some((heading) => lines.indexOf(heading) > open);
}

/** Headings a brief carries that are not one of its allowed sections, and a second "Open questions". */
function briefHeadingProblems(text: string): string[] {
  const headings = text.split(/\r?\n/).filter((line) => line.startsWith('## ')).map((line) => line.trimEnd());
  const allowed = [...BRIEF_SECTIONS, OPEN_QUESTIONS];
  const found = headings.filter((heading) => !allowed.includes(heading)).map((heading) => `"${heading}" is not a section of a brief; use only ${allowed.join(', ')}`);
  if (headings.filter((heading) => heading === OPEN_QUESTIONS).length > 1) found.push(`"${OPEN_QUESTIONS}" appears more than once`);
  return found;
}

interface Finding {
  area: string;
  severity: string;
  seen: string;
  where: string;
}

interface Report {
  summary: string;
  looked: string;
  areas: Area[];
  findings?: Finding[];
}

/** Everything wrong with a UX report's content; empty means valid. */
export function uxProblems(value: unknown): string[] {
  if (!isObject(value)) return ['report file must be { summary, looked, areas: [...], findings?: [...] }'];
  const found: string[] = [];
  if (!isText(value.summary)) found.push('summary must say what was done and found');
  if (!isText(value.looked)) found.push('looked must say what was opened (a URL or a command), at which widths, and at which commit');
  found.push(...areaProblems(value.areas, 'areas', AREAS));
  if (value.findings === undefined) return found;
  if (!Array.isArray(value.findings)) return [...found, 'findings must be a list when present'];
  value.findings.forEach((entry: unknown, index) => {
    const check = (ok: boolean, message: string) => {
      if (!ok) found.push(`finding ${index + 1}: ${message}`);
    };
    if (!isObject(entry)) return check(false, 'must be an object');
    check(AREAS.includes(entry.area as string), `area must be one of ${AREAS.join(', ')}`);
    check(SEVERITIES.includes(entry.severity as string), `severity must be one of ${SEVERITIES.join(', ')}`);
    check(isText(entry.seen), 'seen must say what was observed');
    check(isText(entry.where), 'where must say which screen, state and width');
  });
  return found;
}

/** Fail when anything High was found, or an area says "issue" and no finding explains it. */
function verdictOf({ areas, findings = [] }: Report): 'pass' | 'fail' {
  const unexplained = areas.some((entry) => entry.result === 'issue' && !findings.some((finding) => finding.area === entry.area));
  return unexplained || findings.some((finding) => finding.severity === 'High') ? 'fail' : 'pass';
}

/** How the comment recording that an issue needs no UX brief opens. `status` looks for it. */
export const NOT_NEEDED = '**UX brief: not needed**';

/**
 * Post on an open issue, before the build, either the brief (once it covers flow, states, wording and accessibility)
 * or the note that none is needed, which settles the question for every later session.
 */
function brief(repo: string, options: { issue?: string; brief?: string; 'not-needed'?: string; execute?: boolean }): number {
  const number = pullNumber(options.issue);
  const text = readText(options.brief ?? '');
  const reason = options['not-needed'];
  const body = reason === undefined ? (text === undefined ? undefined : `**UX brief**\n\n${text.trim()}`) : isText(reason) ? `${NOT_NEEDED} ${reason.trim()}` : undefined;
  if (number === undefined || body === undefined || (options.brief !== undefined && reason !== undefined)) {
    console.error('give --issue <number> and exactly one of --brief <path to a readable Markdown file> or --not-needed "<reason>"');
    return 2;
  }
  const found = text === undefined || reason !== undefined ? [] : sectionProblems(text, 'brief', section(text, OPEN_QUESTIONS) === undefined ? BRIEF_SECTIONS : [...BRIEF_SECTIONS, OPEN_QUESTIONS]);
  if (text !== undefined && reason === undefined && openQuestionsFirst(text)) found.push(`"${OPEN_QUESTIONS}" must come after the four required sections`);
  if (text !== undefined && reason === undefined) found.push(...briefHeadingProblems(text));
  if (found.length > 0) {
    for (const problem of found) console.error(`cannot post: ${problem}`);
    return 1;
  }
  const current = state(repo);
  if (!current) return 1;
  if (refusedInFork(current.manifest, 'UX briefs and reports are not written in a fork; its pull request is only for private code review')) return 1;

  try {
    if ((gh(repo, ['issue', 'view', String(number), '--json', 'state']) as { state: string }).state !== 'OPEN') {
      console.error(`cannot post: issue ${number} is not open`);
      return 1;
    }
    // The dry run shows the body; --execute prints only what was posted and where.
    console.log(options.execute ? 'UX brief' : body);
    const stop = dryRunOrRefused(current.manifest, options.execute);
    if (stop !== undefined) return stop;
    postComment(repo, number, body);
    return 0;
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
}

/** Record a review of the built screens on a pull request's head commit. */
function review(repo: string, options: { pr?: string; report?: string; execute?: boolean }): number {
  const loaded = loadReport(options.pr, options.report);
  if (typeof loaded === 'number') return loaded;
  const { number, value: input } = loaded;
  const invalid = uxProblems(input);
  if (invalid.length > 0) {
    for (const problem of invalid) console.error(`cannot post: ${problem}`);
    return 1;
  }
  const report = input as Report;
  const current = state(repo);
  if (!current) return 1;
  if (refusedInFork(current.manifest, 'UX briefs and reports are not written in a fork; its pull request is only for private code review')) return 1;

  try {
    const pull = pullAtHead(repo, current, number);
    if (!pull) return 1;
    const verdict = verdictOf(report);
    if (!options.execute) for (const entry of report.areas) console.log(`${entry.area.padEnd(14)} ${entry.result}`);
    console.log(`UX: ${verdict} at ${pull.headRefOid}`);
    const stop = dryRunOrRefused(current.manifest, options.execute);
    if (stop !== undefined) return stop;

    const { findings = [] } = report;
    const body = [
      `**UX: ${verdict}** at ${pull.headRefOid}`,
      safeText(report.summary),
      `**Looked at:** ${safeText(report.looked)}`,
      table(['Area', 'Result', 'Notes'], report.areas.map((entry) => [entry.area, entry.result, entry.notes])),
      ...(findings.length > 0 ? [table(['Area', 'Severity', 'Seen', 'Where'], findings.map((finding) => [finding.area, finding.severity, finding.seen, finding.where]))] : []),
    ].join('\n\n');
    postComment(repo, number, body);
    return 0;
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
}

/** The UX role's two jobs, one per call: `--issue` with `--brief` or `--not-needed` before the build, `--pr` with `--report` after it. */
export function ux(repo: string, options: { issue?: string; brief?: string; 'not-needed'?: string; pr?: string; report?: string; execute?: boolean }): number {
  const beforeBuild = options.issue !== undefined || options.brief !== undefined || options['not-needed'] !== undefined;
  const afterBuild = options.pr !== undefined || options.report !== undefined;
  if (beforeBuild === afterBuild) {
    console.error('give either --issue <number> with --brief <file> or --not-needed "<reason>", or --pr <number> --report <file>, not both and not neither');
    return 2;
  }
  return beforeBuild ? brief(repo, options) : review(repo, options);
}
