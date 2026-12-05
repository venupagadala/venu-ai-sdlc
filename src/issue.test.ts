import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { workingRepo as baseRepo } from './testing.js';

const BODY = `## Problem
Visitors cannot tell who the greeting is for.

## Acceptance criteria
- **AC1** The page greets the signed-in user by name.
- **AC2** A visitor who is not signed in sees "Hello, guest".

## Out of scope
Changing how sign-in works.
`;

/** A working repository plus a shortcut for creating an issue from a description. */
function workingRepo(autonomy: string) {
  const base = baseRepo(autonomy);
  const bodyFile = join(base.tools, 'issue.md');
  const create = (body: string, title = 'Greet the user by name', ...extra: string[]) => {
    writeFileSync(bodyFile, body);
    return base.vsdlc('issue', '--title', title, '--body-file', bodyFile, ...extra);
  };
  return { ...base, bodyFile, create };
}

test('issue refuses a description with a missing section, template comments or an overlong title, naming each', () => {
  const { create, vsdlc, ghCalls } = workingRepo('L1');
  const result = create('## Problem\n<!-- fill in -->\n## Acceptance criteria\n- AC1 works\n', 'x'.repeat(73), '--execute');
  assert.equal(result.code, 1);
  for (const problem of [/title must be 1 to 72 characters/, /missing "## Out of scope"/, /template comments/]) {
    assert.match(result.output, problem);
  }
  assert.doesNotMatch(result.output, /missing "## Problem"|missing "## Acceptance criteria"|numbered|must open with/);
  assert.match(create(BODY.replace('## Problem', '## Background'), undefined, '--execute').output, /missing "## Problem"/);
  assert.match(create(BODY.replace('## Acceptance criteria', 'Acceptance criteria'), undefined, '--execute').output, /missing "## Acceptance criteria"/);
  assert.match(create(BODY, '  ', '--execute').output, /title must be 1 to 72 characters/);
  assert.equal(vsdlc('issue', '--title', 'x').code, 2);
  assert.deepEqual(ghCalls(), []);
});

test('issue refuses sections and criteria that say nothing', () => {
  const { create, ghCalls } = workingRepo('L1');
  const empty = create('## Problem\n\n## Acceptance criteria\n\n- **AC1** \n- **AC2:**\n\n## Out of scope\n', undefined, '--execute');
  assert.equal(empty.code, 1);
  for (const problem of [/"## Problem" is empty/, /"## Out of scope" is empty/, /AC1 says nothing/, /AC2 says nothing/]) {
    assert.match(empty.output, problem);
  }
  assert.doesNotMatch(empty.output, /"## Acceptance criteria" is empty/);
  assert.deepEqual(ghCalls(), []);
});

test('issue refuses criteria that are absent, unnumbered, out of order, or numbered outside their section', () => {
  const { create, ghCalls } = workingRepo('L1');
  const none = create(BODY.replaceAll(/- \*\*AC\d\*\* .*\n/g, 'It should work.\n'), undefined, '--execute');
  assert.equal(none.code, 1);
  assert.match(none.output, /no acceptance criteria/);

  const unnumbered = create(BODY.replace('- **AC2** ', '- '), undefined, '--execute');
  assert.equal(unnumbered.code, 1);
  assert.match(unnumbered.output, /item 2 must open with "AC2": "A visitor who/);

  const gap = create(BODY.replace('AC2', 'AC3'), undefined, '--execute');
  assert.equal(gap.code, 1);
  assert.match(gap.output, /item 2 is AC3, not AC2/);

  const indented = create('## Problem\nNo greeting.\n## Acceptance criteria\n\n  - AC1 greets\n  - AC3 stores nothing\n  - see the logs\n## Out of scope\nSign-in.\n', undefined, '--execute');
  assert.equal(indented.code, 1);
  for (const problem of [/item 2 is AC3, not AC2/, /item 3 must open with "AC3": "see the logs"/]) assert.match(indented.output, problem);

  const elsewhere = create(BODY.replaceAll(/- \*\*AC\d\*\* .*\n/g, 'It should work.\n').replace('Changing how', '- AC1 Changing how'), undefined, '--execute');
  assert.match(elsewhere.output, /no acceptance criteria/);
  assert.deepEqual(ghCalls(), []);
});

test('issue accepts criteria under any list marker, with detail indented beneath them', () => {
  const { create } = workingRepo('L1');
  const criteria = ['1. **AC1:** greets by name\n   - including names with accents', '* AC2 - guests see "Hello, guest"', '+ [ ] AC3. nothing is stored', '- AC4) the page loads', '5) AC5 it is fast', '- [X] AC6 it is done'];
  const result = create(`## Problem\r\nNo greeting.\r\n## Acceptance criteria\r\n${criteria.join('\r\n')}\r\n## Out of scope\r\nSign-in.\r\n`);
  assert.equal(result.code, 0, result.output);
  const indented = create(`## Problem\nNo greeting.\n## Acceptance criteria\n\n  - AC1 greets\n    - by first name\n  - AC2 stores nothing\n## Out of scope\nSign-in.\n`);
  assert.equal(indented.code, 0, indented.output);
});

test('issue is a dry run by default, and at L0 refuses to execute', () => {
  const { create, ghCalls } = workingRepo('L0');
  const dryRun = create(BODY);
  assert.equal(dryRun.code, 0, dryRun.output);
  assert.match(dryRun.output, /gh issue create: "Greet the user by name"/);
  assert.match(dryRun.output, /dry run/);

  const refused = create(BODY, undefined, '--execute');
  assert.equal(refused.code, 1);
  assert.match(refused.output, /autonomy is L0/);
  assert.deepEqual(ghCalls(), []);
});

test('issue --execute at L1 creates the issue, and reports a failure from GitHub', () => {
  const { create, ghCalls, ghReplies, bodyFile } = workingRepo('L1');
  const result = create(BODY, undefined, '--execute');
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(ghCalls()[0]?.args, ['issue', 'create', '--title', 'Greet the user by name', '--body-file', bodyFile]);

  ghReplies({ 'issue create': { fail: 'issues are disabled' } });
  const failed = create(BODY, undefined, '--execute');
  assert.equal(failed.code, 1);
  assert.match(failed.output, /issues are disabled/);
});
