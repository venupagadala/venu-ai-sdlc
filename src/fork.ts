import { existsSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { gh, isText, readText, remoteUrl, run, shortSha, write } from './files.js';
import { isTemplateFile, namesIn } from './init.js';
import { forkManifestPath, forkRepositories, githubRepository, problems, sameRepository, strayToolkit } from './manifest.js';
import { SIGNOFF, ownComments, type Posted } from './merge.js';
import { shellQuote } from './pr.js';
import { state } from './ready.js';
import { pullNumber } from './threads.js';

/** The names of a project's contribution files, in any letter case, with or without an extension. */
const CONTRIBUTION_FILE = /^(contributing|code_of_conduct|pull_request_template|dco|cla)(\.\w+)?$/i;

/** Paths, relative to the checkout, of the contribution files the project has: in its root, `.github` and `docs`. */
export function contributionFiles(repo: string): string[] {
  const found: string[] = [];
  for (const base of ['.', '.github', 'docs']) {
    for (const name of namesIn(join(repo, base)).filter((candidate) => CONTRIBUTION_FILE.test(candidate))) {
      const path = base === '.' ? name : `${base}/${name}`;
      // A template folder holds one file per template.
      if (statSync(join(repo, path)).isDirectory()) found.push(...namesIn(join(repo, path)).filter(isTemplateFile).map((file) => `${path}/${file}`));
      else found.push(path);
    }
  }
  return found.sort();
}

export interface ForkOptions {
  verify?: string;
  main?: string;
  attribution?: boolean;
  autonomy?: string;
  require?: string;
  e2e?: string;
  'no-attribution'?: boolean;
  execute?: boolean;
}

const refuseFork = (reason: string): number => {
  console.error(`cannot set up a fork: ${reason}`);
  return 1;
};

/** Write a fork's manifest under the home directory and nothing into the checkout; a dry run unless executed. */
export function initFork(repo: string, options: ForkOptions): number {
  if (run('git', ['rev-parse', '--is-inside-work-tree'], repo) !== 'true') return refuseFork(`${repo} is not a git repository`);
  if (options.autonomy || options.require || options.e2e || options['no-attribution']) {
    return refuseFork('a fork takes only --verify, --main and --attribution; its autonomy is fixed and QA and UX do not run there');
  }
  const origin = remoteUrl(repo, 'origin');
  const upstream = remoteUrl(repo, 'upstream');
  if (!origin || !upstream) return refuseFork(`the checkout needs both an "origin" (your fork) and an "upstream" (the project) remote`);
  const fork = githubRepository(origin);
  const project = githubRepository(upstream);
  if (!fork || !project) return refuseFork(`origin and upstream must both be GitHub repositories: ${origin}, ${upstream}`);
  if (sameRepository(fork, project)) return refuseFork('origin and upstream are the same repository');
  if (strayToolkit(repo, project)) return refuseFork('the checkout has a .vsdlc directory that is not the project\'s own; nothing of the toolkit may be written into a fork');
  const path = forkManifestPath(project);
  if (existsSync(path)) return refuseFork(`${path} already exists`);

  const mainBranch = options.main ?? run('git', ['symbolic-ref', '--short', 'refs/remotes/upstream/HEAD'], repo)?.replace(/^upstream\//, '');
  if (!mainBranch) return refuseFork('the project\'s main branch is not known: run "git remote set-head upstream -a", or give --main <branch>');
  const upstreamRules = contributionFiles(repo);
  const manifest = {
    schema: 1,
    kind: 'fork',
    mainBranch,
    remotes: { origin, upstream },
    verify: options.verify,
    autonomy: 'L1',
    attribution: options.attribution === true,
    upstreamRules,
  };
  const invalid = problems(JSON.parse(JSON.stringify(manifest)));
  if (invalid.length > 0) {
    console.error(`cannot write a manifest:\n  ${invalid.join('\n  ')}`);
    console.error('give --verify "<the project\'s test command>"');
    return 2;
  }

  console.log(`create  ${path}`);
  console.log(`main branch: ${mainBranch}`);
  console.log(`contribution files found: ${upstreamRules.length > 0 ? upstreamRules.join(', ') : 'none'}`);
  if (!options.execute) {
    console.log('dry run: nothing written; re-run with --execute');
    return 0;
  }
  write(dirname(path), new Map([[basename(path), `${JSON.stringify(manifest, null, 2)}\n`]]));
  console.log(`initialised the fork of ${project.owner}/${project.repo}`);
  return 0;
}

/**
 * Print the command that opens the upstream pull request, once the fork's pull request has an accept at its head.
 * It never runs it, with or without --execute: anything posted to the upstream project is the human's to post.
 */
export function upstream(repo: string, options: { pr?: string; title?: string; 'body-file'?: string; execute?: boolean }): number {
  const number = pullNumber(options.pr);
  const { title, 'body-file': bodyFile } = options;
  const body = readText(bodyFile ?? '');
  if (number === undefined || title === undefined || body === undefined || bodyFile === undefined) {
    console.error('give --pr <number of the fork pull request>, --title "<title>" and --body-file <path to the upstream description>');
    return 2;
  }
  const current = state(repo);
  if (!current) return 1;
  const repositories = forkRepositories(current.manifest);
  if (!repositories) {
    console.error('cannot hand over: "vsdlc upstream" is for a fork; in your own repository there is no upstream project');
    return 1;
  }

  try {
    const pull = gh(repo, ['pr', 'view', String(number), '--json', 'state,headRefName,headRefOid,comments']) as { state: string; headRefName: string; headRefOid: string; comments: Posted[] };
    const ruling = ownComments(pull, SIGNOFF).at(-1);
    const checks: [ok: boolean, problem: string][] = [
      [pull.state === 'OPEN', `the fork pull request is ${pull.state}, not open`],
      [pull.headRefOid === current.head, `check out the fork pull request's head (${shortSha(pull.headRefOid)}) first`],
      [ruling?.[1] === 'accept' && ruling[2] === pull.headRefOid, `the latest sign-off from this account must be an accept at the head commit ${shortSha(pull.headRefOid)}`],
      [isText(title), 'the title is empty'],
      [isText(body), 'the description is empty'],
      [!title.includes('<!--') && !body.includes('<!--'), 'the title or description still has template comments; replace them'],
    ];
    const failed = checks.filter(([ok]) => !ok);
    for (const [, problem] of failed) console.error(`cannot hand over: ${problem}`);
    if (failed.length > 0) return 1;

    const { fork, project } = repositories;
    const command = ['gh', 'pr', 'create', '--repo', `${project.owner}/${project.repo}`, '--base', current.manifest.mainBranch, '--head', `${fork.owner}:${pull.headRefName}`, '--title', title, '--body-file', resolve(bodyFile)];
    console.log(command.map(shellQuote).join(' '));
    console.log(`vsdlc never posts to the upstream project${options.execute ? ', with or without --execute: run the command above yourself' : ': posting that pull request is yours to do'}.`);
    return 0;
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
}
