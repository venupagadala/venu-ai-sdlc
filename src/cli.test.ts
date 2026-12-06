import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { problems } from './manifest.js';
import { scratch } from './testing.js';

// End-to-end: every test drives the built CLI through its entry point against a scratch git repository.
const CLI = fileURLToPath(new URL('cli.js', import.meta.url));

function scratchRepo(): string {
  const repo = scratch();
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
  return repo;
}

function vsdlc(repo: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [CLI, ...args, repo], { encoding: 'utf8' });
  return { code: result.status, output: result.stdout + result.stderr };
}

const initialised = (): string => {
  const repo = scratchRepo();
  assert.equal(vsdlc(repo, 'init', '--verify', 'npm test', '--execute').code, 0);
  return repo;
};

test('init without --verify is a usage error and writes nothing', () => {
  const repo = scratchRepo();
  const result = vsdlc(repo, 'init', '--execute');
  assert.equal(result.code, 2);
  assert.match(result.output, /verify must be a command/);
  assert.equal(existsSync(join(repo, '.vsdlc')), false);
});

test('init is a dry run unless given --execute', () => {
  const repo = scratchRepo();
  const result = vsdlc(repo, 'init', '--verify', 'npm test');
  assert.equal(result.code, 0);
  assert.match(result.output, /create {2}\.vsdlc\/repo\.json/);
  assert.equal(existsSync(join(repo, '.vsdlc')), false);
});

test('init --execute sets up a repository that doctor accepts', () => {
  const repo = initialised();
  const manifest = JSON.parse(readFileSync(join(repo, '.vsdlc/repo.json'), 'utf8'));
  assert.deepEqual(manifest, {
    schema: 1,
    kind: 'own',
    mainBranch: 'main',
    remotes: {},
    verify: 'npm test',
    autonomy: 'L0',
    attribution: true,
  });
  assert.equal(readFileSync(join(repo, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n');
  const issueTemplate = readFileSync(join(repo, '.github/ISSUE_TEMPLATE/work-item.md'), 'utf8');
  for (const heading of ['## Problem', '## Acceptance criteria', '## Out of scope', '**AC1**']) assert.ok(issueTemplate.includes(heading), heading);
  assert.match(readFileSync(join(repo, '.github/workflows/verify.yml'), 'utf8'), /- run: "npm test"/);
  for (const file of ['coding.md', 'testing.md', 'pull-requests.md', 'VERSION']) {
    assert.ok(existsSync(join(repo, '.vsdlc/standards', file)), file);
  }
  assert.equal(vsdlc(repo, 'doctor', '--offline').code, 0);
});

test('init --require writes the roles into the manifest, and refuses any other value (AC6)', () => {
  const repo = scratchRepo();
  assert.equal(vsdlc(repo, 'init', '--verify', 'npm test', '--require', 'qa,ux', '--execute').code, 0);
  assert.deepEqual(JSON.parse(readFileSync(join(repo, '.vsdlc/repo.json'), 'utf8')).require, ['qa', 'ux']);
  assert.equal(vsdlc(repo, 'doctor', '--offline').code, 0);

  for (const bad of ['qa,review', 'qa,qa', '']) {
    const refused = scratchRepo();
    const result = vsdlc(refused, 'init', '--verify', 'npm test', '--require', bad, '--execute');
    assert.equal(result.code, 2, bad);
    assert.match(result.output, /require must list qa, ux or both, without repeats/);
    assert.equal(existsSync(join(refused, '.vsdlc')), false);
  }
});

test('init adds setup steps only for tooling present in the repository', () => {
  const repo = scratchRepo();
  writeFileSync(join(repo, 'package.json'), '{}');
  vsdlc(repo, 'init', '--verify', 'npm run verify', '--execute');
  const workflow = readFileSync(join(repo, '.github/workflows/verify.yml'), 'utf8');
  assert.match(workflow, /setup-node/);
  assert.match(workflow, /- run: npm install/);
  assert.doesNotMatch(workflow, /setup-go/);
});

test('init keeps files the repository already has', () => {
  const repo = scratchRepo();
  writeFileSync(join(repo, 'AGENTS.md'), 'mine\n');
  const result = vsdlc(repo, 'init', '--verify', 'npm test', '--execute');
  assert.match(result.output, /keep {4}AGENTS\.md/);
  assert.equal(readFileSync(join(repo, 'AGENTS.md'), 'utf8'), 'mine\n');
});

test('init adds an issue template unless the repository has one anywhere GitHub reads it from', () => {
  const added = '.github/ISSUE_TEMPLATE/work-item.md';
  for (const own of ['.github/ISSUE_TEMPLATE/work-item.md', '.github/ISSUE_TEMPLATE/bug.yml', '.github/ISSUE_TEMPLATE.md', 'docs/ISSUE_TEMPLATE/bug.md', 'ISSUE_TEMPLATE.md']) {
    const repo = scratchRepo();
    mkdirSync(join(repo, own, '..'), { recursive: true });
    writeFileSync(join(repo, own), 'mine\n');
    const result = vsdlc(repo, 'init', '--verify', 'npm test', '--execute');
    assert.match(result.output, /keep {4}the issue template the repository already has/, own);
    assert.doesNotMatch(result.output, /work-item/, own);
    if (own !== added) assert.equal(existsSync(join(repo, added)), false, own);
    assert.equal(readFileSync(join(repo, own), 'utf8'), 'mine\n', own);
  }

  const configOnly = scratchRepo();
  mkdirSync(join(configOnly, '.github/ISSUE_TEMPLATE'), { recursive: true });
  writeFileSync(join(configOnly, '.github/ISSUE_TEMPLATE/config.yml'), 'blank_issues_enabled: false\n');
  writeFileSync(join(configOnly, '.github/ISSUE_TEMPLATE/.gitkeep'), '');
  vsdlc(configOnly, 'init', '--verify', 'npm test', '--execute');
  assert.deepEqual(readdirSync(join(configOnly, '.github/ISSUE_TEMPLATE')).sort(), ['.gitkeep', 'config.yml', 'work-item.md']);
});

test('init refuses a repository that is already initialised', () => {
  const result = vsdlc(initialised(), 'init', '--verify', 'other', '--execute');
  assert.equal(result.code, 1);
  assert.match(result.output, /already exists/);
});

test('init refuses a directory that is not a git repository', () => {
  const dir = scratch();
  assert.equal(vsdlc(dir, 'init', '--verify', 'npm test', '--execute').code, 1);
});

test('sync reports drifted standards, and restores them only with --execute', () => {
  const repo = initialised();
  const coding = join(repo, '.vsdlc/standards/coding.md');
  const original = readFileSync(coding, 'utf8');
  assert.equal(vsdlc(repo, 'sync').code, 0);

  writeFileSync(coding, 'edited\n');
  const dryRun = vsdlc(repo, 'sync');
  assert.equal(dryRun.code, 1);
  assert.match(dryRun.output, /update {2}\.vsdlc\/standards\/coding\.md/);
  assert.equal(readFileSync(coding, 'utf8'), 'edited\n');
  assert.equal(vsdlc(repo, 'doctor', '--offline').code, 1);

  assert.equal(vsdlc(repo, 'sync', '--execute').code, 0);
  assert.equal(readFileSync(coding, 'utf8'), original);
});

test('doctor fails a repository with no manifest and says how to fix it', () => {
  const result = vsdlc(scratchRepo(), 'doctor', '--offline');
  assert.equal(result.code, 1);
  assert.match(result.output, /FAIL {2}manifest: .*vsdlc init/);
});

test('an unknown command or option is a usage error', () => {
  assert.equal(vsdlc(scratchRepo(), 'deploy').code, 2);
  assert.equal(vsdlc(scratchRepo(), 'init', '--force').code, 2);
});

test('manifest validation names every problem', () => {
  const valid = { schema: 1, kind: 'own', mainBranch: 'main', remotes: {}, verify: 'x', autonomy: 'L2', attribution: false };
  assert.deepEqual(problems(valid), []);
  assert.deepEqual(problems({ ...valid, extra: 1 }), ['unknown key "extra"']);
  assert.deepEqual(problems({ ...valid, kind: 'fork' }), ['a fork must name remotes.upstream', 'a fork must name remotes.origin']);
  assert.deepEqual(problems({ ...valid, autonomy: 'L3', verify: ' ' }), [
    'verify must be a command',
    'autonomy must be one of L0, L1, L2',
  ]);
  assert.deepEqual(problems([]), ['manifest must be a JSON object']);
  const refusal = ['require must list qa, ux or both, without repeats'];
  assert.deepEqual(problems({ ...valid, require: ['ux', 'qa'] }), []);
  for (const require of [['deploy'], ['qa', 'qa'], 'qa', [1], []]) assert.deepEqual(problems({ ...valid, require }), refusal);
});

test('init finds an issue template whatever the letter case of its folder, file name or extension (#14 AC1)', () => {
  // GitHub ignores case; on a case-sensitive filesystem such as CI's, an exact-case lookup would miss each of these.
  for (const own of ['.github/issue_template.md', '.github/issue_template/bug.md', '.github/ISSUE_TEMPLATE/Bug.MD', '.github/Issue_Template/bug.YML', 'docs/Issue_Template.MD', 'issue_template/form.Yaml']) {
    const repo = scratchRepo();
    mkdirSync(join(repo, own, '..'), { recursive: true });
    writeFileSync(join(repo, own), 'mine\n');
    const result = vsdlc(repo, 'init', '--verify', 'npm test', '--execute');
    assert.match(result.output, /keep {4}the issue template the repository already has/, own);
    assert.equal(existsSync(join(repo, '.github/ISSUE_TEMPLATE/work-item.md')), false, own);
  }
});

test('init treats config.yaml like config.yml, in any letter case, so a folder holding only it still gets a template (#14 AC4)', () => {
  for (const config of ['config.yml', 'config.yaml', 'Config.YAML']) {
    const repo = scratchRepo();
    mkdirSync(join(repo, '.github/ISSUE_TEMPLATE'), { recursive: true });
    writeFileSync(join(repo, '.github/ISSUE_TEMPLATE', config), 'blank_issues_enabled: false\n');
    const result = vsdlc(repo, 'init', '--verify', 'npm test', '--execute');
    assert.doesNotMatch(result.output, /keep {4}the issue template/, config);
    assert.deepEqual(readdirSync(join(repo, '.github/ISSUE_TEMPLATE')).sort(), [config, 'work-item.md'].sort(), config);
  }
});

test('--help and -h print the usage and exit 0, alone or after a command (T1)', () => {
  const repo = scratchRepo();
  for (const args of [['--help'], ['-h'], ['issue', '--help'], ['threads', '-h'], ['init', '--verify', 'npm test', '--help']]) {
    const result = spawnSync(process.execPath, [CLI, ...args], { cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 0, args.join(' '));
    assert.match(result.stdout, /^usage: vsdlc <command>/, args.join(' '));
    assert.doesNotMatch(result.stderr, /Unknown option/);
  }
  assert.equal(existsSync(join(repo, '.vsdlc')), false);
});

test('init names what to add to each file it keeps, and nothing is written for them (T8)', () => {
  const repo = scratchRepo();
  for (const path of ['AGENTS.md', '.github/workflows/verify.yml']) {
    mkdirSync(join(repo, path, '..'), { recursive: true });
    writeFileSync(join(repo, path), 'mine\n');
  }
  const result = vsdlc(repo, 'init', '--verify', 'npm test', '--execute');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /keep {4}AGENTS\.md \(already exists; add a line that points agents at \.vsdlc\/standards\/: coding\.md, testing\.md and pull-requests\.md\)/);
  assert.match(result.output, /keep {4}\.github\/workflows\/verify\.yml \(already exists; nothing to add if it runs the verify command on pull requests and on pushes to the main branch, which is what init would write; doctor does not check it\)/);
  assert.doesNotMatch(result.output, /by hand/);
  assert.equal(readFileSync(join(repo, 'AGENTS.md'), 'utf8'), 'mine\n');
});
