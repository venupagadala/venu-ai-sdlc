import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { type Files, run, template, vendoredStandards, write } from './files.js';
import { MANIFEST_PATH, problems } from './manifest.js';

const ISSUE_TEMPLATE_PATH = '.github/ISSUE_TEMPLATE/work-item.md';

/** The names in a directory, or none if it is not one. */
export const namesIn = (dir: string): string[] => (existsSync(dir) && statSync(dir).isDirectory() ? readdirSync(dir) : []);

/** A Markdown or YAML form file GitHub offers as a template; the folder's config file is not one. GitHub ignores letter case. */
export const isTemplateFile = (name: string): boolean => /\.(md|ya?ml)$/.test(name.toLowerCase()) && !['config.yml', 'config.yaml'].includes(name.toLowerCase());

/**
 * True if the repository has an issue template in any place GitHub reads one from. GitHub ignores letter case in
 * these names, so they are compared lower-cased, which also holds on a case-sensitive filesystem.
 */
function hasIssueTemplate(repo: string): boolean {
  return ['.github', '.', 'docs'].some((base) =>
    namesIn(join(repo, base)).some((name) => {
      const lower = name.toLowerCase();
      return lower === 'issue_template.md' || (lower === 'issue_template' && namesIn(join(repo, base, name)).some(isTemplateFile));
    }),
  );
}
export const WORKFLOW_PATH = '.github/workflows/verify.yml';

/**
 * What a repository that already has one of these files adds to it by hand. `doctor` checks only that AGENTS.md and the
 * workflow exist, not what they say; a kept file is never rewritten.
 */
const KEPT_ADVICE: Record<string, string> = {
  'AGENTS.md': 'add a line that points agents at .vsdlc/standards/: coding.md, testing.md and pull-requests.md',
  'CLAUDE.md': 'nothing to add if it reaches AGENTS.md; otherwise add the line "@AGENTS.md"',
  '.github/pull_request_template.md': 'nothing to add; "vsdlc pr" checks the description for What, Why, How it was verified and Risk and rollback',
  [WORKFLOW_PATH]: 'nothing to add if it runs the verify command on pull requests and on pushes to the main branch, which is what init would write; doctor does not check it',
};

export interface InitOptions {
  verify?: string;
  e2e?: string;
  main?: string;
  autonomy?: string;
  'no-attribution'?: boolean;
  require?: string;
  execute?: boolean;
}

/** A CI workflow that runs the verify command, with setup steps only for tooling seen in the repository. */
function workflow(repo: string, mainBranch: string, verify: string): string {
  const has = (file: string) => existsSync(join(repo, file));
  const steps = ['- uses: actions/checkout@v4'];
  if (has('package.json')) {
    steps.push('- uses: actions/setup-node@v4\n        with:\n          node-version: lts/*');
    steps.push(`- run: ${has('package-lock.json') ? 'npm ci' : 'npm install'}`);
  }
  if (has('go.mod')) {
    steps.push('- uses: actions/setup-go@v5\n        with:\n          go-version-file: go.mod');
  }
  // JSON string syntax is valid YAML, so any command survives quoting.
  steps.push(`- run: ${JSON.stringify(verify)}`);
  return `name: verify
on:
  pull_request:
  push:
    branches: [${JSON.stringify(mainBranch)}]
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      ${steps.join('\n      ')}
`;
}

export function init(repo: string, options: InitOptions): number {
  if (run('git', ['rev-parse', '--is-inside-work-tree'], repo) !== 'true') {
    console.error(`${repo} is not a git repository; run "git init" there first`);
    return 1;
  }
  if (existsSync(join(repo, MANIFEST_PATH))) {
    console.error(`${MANIFEST_PATH} already exists; use "vsdlc sync" to update the standards`);
    return 1;
  }

  const origin = run('git', ['remote', 'get-url', 'origin'], repo);
  const manifest = {
    schema: 1,
    kind: 'own',
    mainBranch: options.main ?? run('git', ['branch', '--show-current'], repo),
    remotes: origin ? { origin } : {},
    verify: options.verify,
    e2e: options.e2e,
    autonomy: options.autonomy ?? 'L0',
    attribution: !options['no-attribution'],
    require: options.require?.split(','),
  };
  const invalid = problems(JSON.parse(JSON.stringify(manifest)));
  if (invalid.length > 0) {
    console.error(`cannot write a manifest:\n  ${invalid.join('\n  ')}`);
    console.error('give --verify "<command>" (and --main <branch> if no branch is checked out)');
    return 2;
  }

  // Standards and manifest are ours; anything else that already exists belongs to the repository and is kept.
  const optional: Files = new Map([
    ['AGENTS.md', template('AGENTS.md')],
    ['CLAUDE.md', '@AGENTS.md\n'],
    ['.github/pull_request_template.md', template('pull_request_template.md')],
    [WORKFLOW_PATH, workflow(repo, manifest.mainBranch as string, manifest.verify as string)],
  ]);
  const kept = [...optional.keys()].filter((path) => existsSync(join(repo, path)));
  for (const path of kept) optional.delete(path);
  // A second issue template would compete with the one the repository chose.
  const ownIssueTemplate = hasIssueTemplate(repo);
  if (!ownIssueTemplate) optional.set(ISSUE_TEMPLATE_PATH, template('issue_template.md'));
  const files: Files = new Map([
    [MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`],
    ...vendoredStandards(),
    ...optional,
  ]);

  for (const path of files.keys()) console.log(`create  ${path}`);
  for (const path of kept) console.log(`keep    ${path} (already exists; ${KEPT_ADVICE[path] ?? 'nothing to add'})`);
  if (ownIssueTemplate) console.log('keep    the issue template the repository already has');
  if (!options.execute) {
    console.log('dry run: nothing written; re-run with --execute');
    return 0;
  }
  write(repo, files);
  console.log(`initialised ${repo}`);
  return 0;
}
