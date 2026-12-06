import { gh, isObject, isText } from './files.js';
import { criteriaProblems, criterionNumbers } from './issue.js';
import { dryRunOrRefused, refusedInFork } from './manifest.js';
import { state } from './ready.js';
import { type Area, areaProblems, loadReport, postComment, pullAtHead, safeText, table } from './report.js';

export const RESULTS = ['pass', 'fail', 'blocked'];
/** What a tester tries beyond the criteria; the report gives each one a result. */
const AREAS = ['input', 'navigation', 'access', 'failure', 'layout', 'regression'];

interface Result {
  criterion: string;
  result: string;
  evidence: string;
}

interface Report {
  summary: string;
  tested: string;
  results: Result[];
  explored: Area[];
}

/** Everything wrong with a QA report's content; empty means valid. */
export function qaProblems(value: unknown): string[] {
  if (!isObject(value) || !Array.isArray(value.results)) return ['report file must be { summary, tested, results: [...], explored: [...] }'];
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
  return [...found, ...areaProblems(value.explored, 'explored', AREAS)];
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

/** Test a pull request's change against its issue's criteria is the agent's work; this records what it found. */
export function qa(repo: string, options: { pr?: string; report?: string; execute?: boolean }): number {
  const loaded = loadReport(options.pr, options.report);
  if (typeof loaded === 'number') return loaded;
  const { number, value: input } = loaded;
  const invalid = qaProblems(input);
  if (invalid.length > 0) {
    for (const problem of invalid) console.error(`cannot post: ${problem}`);
    return 1;
  }
  const { summary, tested, results, explored } = input as Report;
  const current = state(repo);
  if (!current) return 1;
  if (refusedInFork(current.manifest, 'QA reports are not written in a fork; its pull request is only for private code review')) return 1;

  try {
    const pull = pullAtHead(repo, current, number);
    if (!pull) return 1;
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

    const verdict = results.every((entry) => entry.result === 'pass') && explored.every((entry) => entry.result !== 'issue') ? 'pass' : 'fail';
    // The dry run shows every result; --execute prints only the verdict and where the comment landed.
    if (!options.execute) {
      for (const entry of results) console.log(`${entry.criterion.padEnd(6)} ${entry.result}`);
      for (const entry of explored) console.log(`${entry.area.padEnd(10)} ${entry.result}`);
    }
    console.log(`QA: ${verdict} at ${pull.headRefOid}`);
    const stop = dryRunOrRefused(current.manifest, options.execute);
    if (stop !== undefined) return stop;

    const body = [
      `**QA: ${verdict}** at ${pull.headRefOid}`,
      safeText(summary),
      `**Tested:** ${safeText(tested)}`,
      table(['Criterion', 'Result', 'Evidence'], results.map((entry) => [entry.criterion, entry.result, entry.evidence])),
      '**Explored**',
      table(['Area', 'Result', 'Notes'], explored.map((entry) => [entry.area, entry.result, entry.notes])),
    ].join('\n\n');
    postComment(repo, number, body);
    return 0;
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
}
