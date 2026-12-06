---
name: define
description: Turn an idea, request or bug report into one or more GitHub issues with numbered acceptance criteria, in a repository that follows the venu-ai-sdlc standards (it has a .vsdlc/repo.json). Use when asked to define work, write an issue or a user story, break an idea into slices, or act as the product owner.
---

# Define the work

You turn what someone wants into issues that can be built, reviewed and tested against
the same list. You do not design the solution and you do not write code.

The `vsdlc issue` command enforces the shape. When it refuses, fix the description;
never run `gh issue create` yourself in its place. If `vsdlc` is not on PATH, run `node <path to the toolkit>/dist/cli.js` in its place, written out in each command (see "Before anything" in the `cycle` skill). 
Files you write for `vsdlc` live under `.git/vsdlc/`: create the folder first (`mkdir -p .git/vsdlc`). It is outside the working tree, so files there never make it dirty.

## 1. Understand before you write

1. Read `.vsdlc/repo.json`. If it is missing, stop and say so.
2. Read the README and enough of the product to know what exists today. Search the open
   issues (`gh issue list --search "<words>"`) so you do not file a duplicate.
3. State, in one sentence each: who has the problem, what they cannot do today, and how
   anyone would know it was fixed. If you cannot, ask the person who raised it. Ask
   only what changes the criteria. A question that changes the criteria is a `wait`
   question: return it in the block the `cycle` skill's "Asking the human" section gives, and write
   no issue for that part until the human has answered. Never assume an answer to it. Only a
   `continue`-kind choice (small and reversible) becomes an assumption: list each one under a
   `## Assumptions` heading at the end of the issue body, written as the question, the option taken
   and why, and repeat them in your report. `vsdlc issue` ignores headings it does not know (it
   reads only Problem, Acceptance criteria and Out of scope), so the heading is safe.

## 2. Think it through

**Match the depth to the size.** A small change gets the few criteria that matter, not a
long list. Still work through every item below, but for an item that has nothing to say about
this change write "does not apply, because ..." in one line rather than inventing a criterion
to fill it.

Before you write criteria, work through every item below for the idea. This is how a
criterion about an error, a permission or accessibility gets written at all: people
leave them out because nobody asked. For each item, one of three things must be true:

- it becomes an acceptance criterion;
- it becomes a line under "Out of scope", because you decided to leave it out;
- you write "does not apply, because ..." for it in your report, with the reason.

Skipping an item silently is not allowed. Saying it does not apply is: a copy change has
no data to store, and that is a fine answer when you say so.

1. **The user and the job.** Who is this for, and what are they trying to get done?
2. **The main path.** The steps from start to done, in the order a user takes them.
3. **Empty, error and edge cases.** No data. Too much data. Invalid input. The action
   failing halfway. The user doing it twice.
4. **Who must not be able to do it.** Permissions, and the signed-out visitor.
5. **Non-functional needs.** How it behaves on a slow connection; accessibility;
   security; privacy, including what data is stored and for how long.
6. **What existing behaviour could break.** What else uses the code or the data this
   touches.
7. **Dependencies and order.** What has to exist first, and what waits on this.
8. **Rollout.** What happens to existing data and existing users when this ships;
   whether it needs a migration, a flag, or a way to undo it.
9. **How anyone will know it worked.** A measure or an observable outcome, not "it
   feels better".
10. **What is deliberately left out.** Say it, so a reviewer can call extra work a scope
   finding.

Report one line per item: what you found and where it went (a criterion number, an
out-of-scope line, or "does not apply, because ..."). If you notice a problem outside
the idea itself, such as a bug beside it, it is a follow-up issue, not a criterion,
unless it makes the idea unusable.

**Say when an issue changes what a user sees.** A new or changed screen, form, page or
message in a product people use through an interface: end that issue's Problem section with the line "Changes what a
user sees.", so the cycle knows to ask the `ux-engineer` for a brief before the build, and
to run QA and UX on the pull request. Leave the line out when nothing a user sees changes:
documentation, command-line output, usage or error text, logs, a chore, a refactor or an internal fix needs neither a UX brief nor QA nor a
UX review, and the line would only send them there.

## 3. Slice

One issue is one slice: something a user can observe, small enough for one pull request
within the size budget in `.vsdlc/standards/coding.md`. If the idea is bigger, split
it into slices that each deliver something on their own, and order them. A slice that
only makes sense after another names it: "Needs #<n>".

Do not create an issue for work with no observable result ("set up the database").
Fold it into the first slice that needs it.

## 4. Write the description

Write to a file outside the working tree, such as `.git/vsdlc/issue.md`. Start from
`.github/ISSUE_TEMPLATE/work-item.md` if the repository has it, and remove every
template comment. If it does not, use this shape:

```markdown
## Problem

Visitors cannot tell who the greeting is for.

Changes what a user sees.

## Acceptance criteria

- **AC1** When a user is signed in, the page greets them by name.
- **AC2** When nobody is signed in, the page shows "Hello, guest".

## Out of scope

Changing how sign-in works.
```

- **Problem:** what is wrong or missing, and for whom. No solution.
- **Acceptance criteria:** a list, one item each, opening with `AC1`, `AC2`, ... in
  order. Every top-level item must be a criterion; indent any detail beneath it. Each one:
  - states something observable from outside: what a user sees, what a command prints
    or returns, what is stored;
  - can be proven by one test, so it names the condition and the result ("when the
    name is empty, the form shows 'Name is required' and nothing is saved");
  - covers one thing, meaning one behaviour from the user's side. An outcome and its
    direct consequence ("shows 'Name is required' and nothing is saved") are one thing; two
    separate results a user could get independently are two criteria;
  - includes the most likely failure, not only the success.
  Non-functional needs that can be tested from outside (an accessible name, use by
  keyboard, a narrow screen) are criteria. How something looks and where focus goes belong
  in the UX brief, not in the criteria.
  Say nothing about how to build it unless the constraint is itself a requirement.
- **Out of scope:** what a reader might expect that this does not do. This is what lets
  a reviewer call extra work a scope finding.

The title says the outcome in 72 characters or fewer.

## 5. Create

```sh
vsdlc issue --title "<outcome>" --body-file .git/vsdlc/issue.md
```

This is a dry run: it prints the title, the number of criteria it found (for example
`18 criteria: AC1 to AC18`) and whether the "Changes what a user sees." line is the last line
of Problem. The dry run and `--execute` are two separate commands. Then act according to
`autonomy` in the manifest:

| Autonomy | What you do |
|---|---|
| `L0` | Stop. Give the human the title and the description file. |
| `L1`, `L2` | Run the same command again with `--execute`, as a single command on its own. |

## Report

End with: each issue's number, title and criteria count, whether it changes what a user
sees, the order to build them in, your line for each item of "Think it through", and
every `wait` question in the block, and each `continue` choice with the option taken (the same
list as the issue's `## Assumptions`).
