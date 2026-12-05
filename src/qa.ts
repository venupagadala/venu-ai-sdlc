import { gh, isObject, isText, readText } from './files.js';
import { criteriaProblems, criterionNumbers } from './issue.js';
import { dryRunOrRefused } from './manifest.js';
import { state } from './ready.js';
import { pullNumber } from './threads.js';

const RESULTS = ['pass', 'fail', 'blocked'];

interface Result {
  criterion: string;
  result: string;
  evidence: string;
}

interface Report {
  summary: string;
  tested: string;
  results: Result[];
}

/** Everything wrong with a QA report's content; empty means valid. */
export function qaProblems(value: unknown): string[] {
  if (!isObject(value) || !Array.isArray(value.results)) return ['report file must be { summary, tested, results: [...] }'];
  const found: string[] = [];
  if (!isText(value.summary)) found.push('summary must say what was done and found');
  if (!isText(value.tested)) found.push('tested must say what was run (a URL or a command) and at which commit');
  value.results.forEach((entry: unknown, index) => {
    const check = (ok: boolean, message: string) => {
      if (!ok) found.push(`result ${index + 1}: ${message}`);
    };
    if (!isObject(entry)) return check(false, 'must be an object');
    check(isText(entry.criterion), 'criterion must name an acceptance criterion, such as AC1');
    check(RESULTS.includes(entry.result as string), `result must be one of ${RESULTS.join(', ')}`);
    check(isText(entry.evidence), 'evidence must say what was done and seen');
  });
  return found;
}

/** Where the report's criteria differ from the issue's: left out, not in the issue, or covered more than once. */
function coverageProblems(wanted: string[], results: Result[]): string[] {
  const reported = results.map((entry) => entry.criterion);
  return [
    ...wanted.filter((criterion) => !reported.includes(criterion)).map((criterion) => `${criterion} is in the issue but not in the report`),
    ...reported.filter((criterion) => !wanted.includes(criterion)).map((criterion) => `${criterion} is in the report but not in the issue`),
    ...wanted.filter((criterion) => reported.filter((name) => name === criterion).length > 1).map((criterion) => `${criterion} is covered more than once`),
  ];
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

/** Test a pull request's change against its issue's criteria is the agent's work; this records what it found. */
export function qa(repo: string, options: { pr?: string; report?: string; execute?: boolean }): number {
  const number = pullNumber(options.pr);
  const text = readText(options.report ?? '');
  if (number === undefined || text === undefined) {
    console.error('give --pr <number> and --report <path to a readable JSON file>');
    return 2;
  }
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch (error) {
    console.error(`cannot post: the report file is not valid JSON: ${(error as Error).message}`);
    return 1;
  }
  const invalid = qaProblems(input);
  if (invalid.length > 0) {
    for (const problem of invalid) console.error(`cannot post: ${problem}`);
    return 1;
  }
  const { summary, tested, results } = input as Report;
  const current = state(repo);
  if (!current) return 1;

  try {
    const pull = gh(repo, ['pr', 'view', String(number), '--json', 'state,headRefOid,closingIssuesReferences']) as {
      state: string;
      headRefOid: string;
      closingIssuesReferences: { number: number }[];
    };
    if (pull.state !== 'OPEN' || pull.headRefOid !== current.head || !current.clean) {
      // The results describe the commit that was tested, so that commit, and nothing else, must be what is checked out.
      console.error(`cannot post: pull request ${number} must be open with its head (${pull.headRefOid.slice(0, 7)}) checked out and no uncommitted changes`);
      return 1;
    }
    const [closing, ...others] = pull.closingIssuesReferences;
    if (!closing || others.length > 0) {
      console.error(`cannot post: pull request ${number} must close exactly one issue, and it closes ${pull.closingIssuesReferences.length}`);
      return 1;
    }

    const issue = gh(repo, ['issue', 'view', String(closing.number), '--json', 'body']) as { body: string };
    // An issue can be edited after `vsdlc issue` checked it; a criterion that lost its number would go untested.
    const malformed = criteriaProblems(issue.body).map((problem) => `issue #${closing.number}: ${problem}`);
    const wanted = criterionNumbers(issue.body).map((criterion) => `AC${criterion}`);
    const uncovered = malformed.length > 0 ? malformed : coverageProblems(wanted, results);
    if (uncovered.length > 0) {
      for (const problem of uncovered) console.error(`cannot post: ${problem}`);
      return 1;
    }

    const verdict = results.every((entry) => entry.result === 'pass') ? 'pass' : 'fail';
    for (const entry of results) console.log(`${entry.criterion.padEnd(6)} ${entry.result}`);
    console.log(`QA: ${verdict} at ${pull.headRefOid}`);
    const stop = dryRunOrRefused(current.manifest, options.execute);
    if (stop !== undefined) return stop;

    const table = results.map((entry) => `| ${cell(entry.criterion)} | ${entry.result} | ${cell(entry.evidence)} |`);
    const body = [
      `**QA: ${verdict}** at ${pull.headRefOid}`,
      summary.trim(),
      `**Tested:** ${tested.trim()}`,
      ['| Criterion | Result | Evidence |', '| --- | --- | --- |', ...table].join('\n'),
    ].join('\n\n');
    const posted = gh(repo, ['api', '--method', 'POST', `repos/{owner}/{repo}/issues/${number}/comments`, '--input', '-'], JSON.stringify({ body })) as { html_url: string };
    console.log(posted.html_url);
    return 0;
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
}
