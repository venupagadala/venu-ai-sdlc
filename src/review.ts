import { gh, isObject, isText, readText, shortSha } from './files.js';
import { dryRunOrRefused } from './manifest.js';
import { state } from './ready.js';
import { refusedUpstreamVisible } from './visible.js';

const SEVERITIES = ['High', 'Medium', 'Low'];
const KINDS = ['requirement', 'scope', 'quality'];

export interface Finding {
  path: string;
  /** A line of the new file that the pull request's diff shows. */
  line: number;
  severity: 'High' | 'Medium' | 'Low';
  /** What it breaks: a stated requirement, the change's scope, or only a quality standard. */
  kind: 'requirement' | 'scope' | 'quality';
  rule: string;
  evidence: string;
  suggestion?: string;
}

/** The last line of a review's body. Later commands read it to tell the reviews this tool posted from anyone else's. */
export const closingLine = (total: number, blocking: number): string => `${total} findings: ${blocking} blocking, ${total - blocking} follow-up.`;
export const CLOSING_LINE = /(?:^|\n)\d+ findings: \d+ blocking, \d+ follow-up\.$/;

/** A finding holds the merge if it is High, breaks a requirement, or is out of scope; the rest are follow-ups. */
export const isBlocking = (finding: Finding): boolean => finding.severity === 'High' || finding.kind !== 'quality';

/** A Low follow-up is not worth a thread: the review body lists it, and the round's Lows are filed as one issue. */
export const isListedOnly = (finding: Finding): boolean => finding.severity === 'Low' && !isBlocking(finding);

/** The review body: the summary, the Low follow-ups under their heading (path:line, one line each), and the closing line. */
export function reviewBody(summary: string, findings: Finding[]): string {
  const listed = findings.filter(isListedOnly);
  const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
  const lows = listed.length === 0 ? [] : [`**Low, not blocking**\n\n${listed.map((finding) => `- ${finding.path}:${finding.line} ${oneLine(finding.rule)}: ${oneLine(finding.evidence)}`).join('\n')}`];
  const blocking = findings.filter(isBlocking).length;
  return [summary, ...lows, closingLine(findings.length, blocking)].join('\n\n');
}

/** Everything wrong with a findings file's content; empty means valid. */
export function reviewProblems(value: unknown): string[] {
  if (!isObject(value) || !Array.isArray(value.findings)) return ['findings file must be { summary, findings: [...] }'];
  const found: string[] = [];
  if (!isText(value.summary)) found.push('summary must say what was read and checked');
  value.findings.forEach((finding: unknown, index) => {
    const check = (ok: boolean, message: string) => {
      if (!ok) found.push(`finding ${index + 1}: ${message}`);
    };
    if (!isObject(finding)) return check(false, 'must be an object');
    check(isText(finding.path), 'path must be a file in the pull request');
    check(Number.isInteger(finding.line) && (finding.line as number) > 0, 'line must be a line number');
    check(SEVERITIES.includes(finding.severity as string), `severity must be one of ${SEVERITIES.join(', ')}`);
    check(KINDS.includes(finding.kind as string), `kind must be one of ${KINDS.join(', ')}`);
    check(isText(finding.rule), 'rule must name the standard or requirement broken');
    check(isText(finding.evidence), 'evidence must say what was observed');
    check(finding.suggestion === undefined || isText(finding.suggestion), 'suggestion must be replacement code when present');
  });
  return found;
}

/** The inline comment for a finding. Its first line is what later commands read to tell blocking threads apart. */
export function commentBody(finding: Finding): string {
  const parts = [
    `**${finding.severity} · ${isBlocking(finding) ? 'blocking' : 'follow-up'}**`,
    `**Rule:** ${finding.rule}\n**Evidence:** ${finding.evidence}`,
  ];
  if (finding.suggestion) parts.push(`\`\`\`suggestion\n${finding.suggestion}\n\`\`\``);
  return parts.join('\n\n');
}

/** Lines of the new files that a pull request's diff shows, as "path:line". GitHub accepts comments only on these. */
function commentableLines(files: { filename: string; patch?: string }[]): Set<string> {
  const lines = new Set<string>();
  for (const { filename, patch = '' } of files) {
    let line = 0;
    for (const text of patch.split('\n')) {
      const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(text);
      if (hunk) line = Number(hunk[1]);
      else if (text.startsWith('+') || text.startsWith(' ')) lines.add(`${filename}:${line++}`);
    }
  }
  return lines;
}

/** Post findings on a pull request as one comment review with an inline thread per finding. */
export function review(repo: string, options: { pr?: string; findings?: string; execute?: boolean }): number {
  const number = Number(options.pr);
  const text = readText(options.findings ?? '');
  if (!Number.isInteger(number) || number <= 0 || text === undefined) {
    console.error('give --pr <number> and --findings <path to a readable JSON file>');
    return 2;
  }
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch (error) {
    console.error(`cannot post: the findings file is not valid JSON: ${(error as Error).message}`);
    return 1;
  }
  const invalid = reviewProblems(input);
  if (invalid.length > 0) {
    for (const problem of invalid) console.error(`cannot post: ${problem}`);
    return 1;
  }
  const { summary, findings } = input as { summary: string; findings: Finding[] };
  const current = state(repo);
  if (!current) return 1;
  const texts = Object.fromEntries([['summary', summary], ...findings.flatMap((finding, index) => Object.entries({ rule: finding.rule, evidence: finding.evidence, suggestion: finding.suggestion ?? '' }).map(([field, text]): [string, string] => [`${field} of finding ${index + 1}`, text]))]);
  if (refusedUpstreamVisible(current.manifest, 'post', texts)) return 1;

  try {
    const target = gh(repo, ['pr', 'view', String(number), '--json', 'headRefOid,state']) as { headRefOid: string; state: string };
    if (target.state !== 'OPEN' || target.headRefOid !== current.head) {
      // Line numbers are only right against the commit that was read.
      console.error(`cannot post: pull request ${number} must be open with its head (${shortSha(target.headRefOid)}) checked out`);
      return 1;
    }

    // One comment off the diff makes GitHub reject the whole review, so catch it before anything is sent.
    const pages = gh(repo, ['api', '--paginate', '--slurp', `repos/{owner}/{repo}/pulls/${number}/files?per_page=100`]) as { filename: string; patch?: string }[][];
    const shown = commentableLines(pages.flat());
    const offDiff = findings.filter((finding) => !shown.has(`${finding.path}:${finding.line}`));
    if (offDiff.length > 0) {
      for (const finding of offDiff) console.error(`cannot post: ${finding.path}:${finding.line} is not a line the pull request's diff shows`);
      return 1;
    }

    const blocking = findings.filter(isBlocking).length;
    for (const finding of findings) {
      console.log(`${finding.severity.padEnd(6)} ${isBlocking(finding) ? 'blocking ' : 'follow-up'} ${finding.path}:${finding.line}  ${finding.rule}${isListedOnly(finding) ? '  (listed in the body, no thread)' : ''}`);
    }
    console.log(`${findings.length} findings: ${blocking} blocking, ${findings.length - blocking} follow-up`);
    const stop = dryRunOrRefused(current.manifest, options.execute);
    if (stop !== undefined) return stop;

    const posted = gh(
      repo,
      ['api', '--method', 'POST', `repos/{owner}/{repo}/pulls/${number}/reviews`, '--input', '-'],
      JSON.stringify({
        commit_id: target.headRefOid,
        event: 'COMMENT',
        body: reviewBody(summary, findings),
        comments: findings.filter((finding) => !isListedOnly(finding)).map((finding) => ({ path: finding.path, line: finding.line, side: 'RIGHT', body: commentBody(finding) })),
      }),
    ) as { html_url: string };
    console.log(posted.html_url);
    return 0;
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
}
