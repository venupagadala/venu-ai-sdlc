import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathWithoutGh, workingRepo as baseRepo } from './testing.js';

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

const withCriteria = (criteria: string) => BODY.replace(/- \*\*AC1\*\*[^]*?\n\n## Out of scope/, `${criteria}\n\n## Out of scope`);

test('issue refuses a criteria list indented with a mix of tabs and spaces, naming the mixed indentation (#14 AC2)', () => {
  const { create, ghCalls } = workingRepo('L1');
  const lists = [
    '- **AC1** One.\n  - a detail\n\t- another detail\n- **AC2** Two.',
    '- **AC1** One.\n \t- tab after a space\n- **AC2** Two.',
    '  - **AC1** One.\n\t- **AC2** Two.',
  ];
  for (const list of lists) {
    const result = create(withCriteria(list), undefined, '--execute');
    assert.equal(result.code, 1, list);
    assert.match(result.output, /acceptance criteria are indented with a mix of tabs and spaces/, list);
    assert.doesNotMatch(result.output, /must open with|not in order|says nothing/, list);
  }
  assert.deepEqual(ghCalls(), []);
});

test('issue accepts a criteria list indented with tabs only, or spaces only (#14 AC2)', () => {
  const { create } = workingRepo('L1');
  for (const list of ['- **AC1** One.\n\t- a detail\n- **AC2** Two.', '\t- **AC1** One.\n\t\t- a detail\n\t- **AC2** Two.', '  - **AC1** One.\n    - a detail\n  - **AC2** Two.']) {
    assert.equal(create(withCriteria(list)).code, 0, list);
  }
});

test('issue does not count list items inside a fenced code block as criteria (#14 AC3)', () => {
  const { create } = workingRepo('L1');
  const lists = [
    '- **AC1** One, shown as:\n\n```text\n- an example, not a criterion\n- AC9 neither\n```\n- **AC2** Two.',
    '  - **AC1** One.\n  - **AC2** Two, shown as:\n\n~~~\n- less indented than the criteria\n~~~\n',
    '- **AC1** One.\n````md\n```\n- still inside the longer fence\n```\n- and this\n````\n- **AC2** Two.',
  ];
  for (const list of lists) {
    const result = create(withCriteria(list));
    assert.equal(result.code, 0, `${list}\n${result.output}`);
  }
  const after = create(withCriteria('- **AC1** One.\n```\n- inside\n```\n- not a criterion because it is not numbered'));
  assert.equal(after.code, 1);
  assert.match(after.output, /item 2 must open with "AC2": "not a criterion because it is not numbered"/);
  assert.doesNotMatch(after.output, /inside/);
});

test('issue reads fences as GitHub does: four spaces of indent is no fence, and a closing fence takes no info string (#23 AC5)', () => {
  const { create } = workingRepo('L1');
  const indented = create(withCriteria('- **AC1** One.\n    ```\n- not a criterion because it is not numbered'));
  assert.equal(indented.code, 1);
  assert.match(indented.output, /item 2 must open with "AC2"/);
  assert.equal(create(withCriteria('- **AC1** One.\n   ```\n- inside a fence indented three spaces\n   ```\n- **AC2** Two.')).code, 0);

  const closed = create(withCriteria('- **AC1** One.\n```\n- inside\n``` text\n- still inside, the info string made that no closing fence\n```\n- **AC2** Two.'));
  assert.equal(closed.code, 0, closed.output);
  assert.equal(create(withCriteria('- **AC1** One.\n~~~\n- inside\n~~~~  \n- **AC2** Two.')).code, 0);
});

test('issue prints how many criteria it found and whether the "Changes what a user sees." line is there, on the dry run and with --execute (T2)', () => {
  const { create } = workingRepo('L1');
  const plain = create(BODY);
  assert.equal(plain.code, 0, plain.output);
  assert.match(plain.output, /"Greet the user by name"\n2 criteria: AC1 to AC2\nChanges what a user sees\. line not found at the end of Problem\n/);
  const visible = create(BODY.replace('\n## Acceptance', '\nChanges what a user sees.\n\n## Acceptance'), undefined, '--execute');
  assert.match(visible.output, /2 criteria: AC1 to AC2\nChanges what a user sees\. line found at the end of Problem\n/);
  const one = create(BODY.replace(/- \*\*AC2\*\*.*\n/, ''));
  assert.match(one.output, /1 criterion: AC1\n/);
});

test('issue --execute exits 1 and says gh could not be run when the GitHub CLI is not installed (#29 AC1)', () => {
  const { tools, bodyFile, vsdlcWith } = workingRepo('L1');
  writeFileSync(bodyFile, BODY);
  const result = vsdlcWith({ PATH: pathWithoutGh(tools) }, 'issue', '--title', 'Greet the user by name', '--body-file', bodyFile, '--execute');
  assert.equal(result.code, 1);
  assert.match(result.output, /gh could not be run .*install the GitHub CLI and put it on PATH/);
});
