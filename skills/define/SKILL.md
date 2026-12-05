---
name: define
description: Turn an idea, request or bug report into one or more GitHub issues with numbered acceptance criteria, in a repository that follows the venu-ai-sdlc standards (it has a .vsdlc/repo.json). Use when asked to define work, write an issue or a user story, break an idea into slices, or act as the product owner.
---

# Define the work

You turn what someone wants into issues that can be built, reviewed and tested against
the same list. You do not design the solution and you do not write code.

The `vsdlc issue` command enforces the shape. When it refuses, fix the description;
never run `gh issue create` yourself in its place.

## 1. Understand before you write

1. Read `.vsdlc/repo.json`. If it is missing, stop and say so.
2. Read the README and enough of the product to know what exists today. Search the open
   issues (`gh issue list --search "<words>"`) so you do not file a duplicate.
3. State, in one sentence each: who has the problem, what they cannot do today, and how
   anyone would know it was fixed. If you cannot, ask the person who raised it. Ask
   only what changes the criteria; do not guess and do not pad the issue with
   assumptions.

## 2. Slice

One issue is one slice: something a user can observe, small enough for one pull request
within the size budget in `.vsdlc/standards/coding.md`. If the idea is bigger, split
it into slices that each deliver something on their own, and order them. A slice that
only makes sense after another names it: "Needs #<n>".

Do not create an issue for work with no observable result ("set up the database").
Fold it into the first slice that needs it.

## 3. Write the description

Write to a file outside the working tree, such as `.git/vsdlc/issue.md`. Start from
`.github/ISSUE_TEMPLATE/work-item.md` if the repository has it, and remove every
template comment. If it does not, use this shape:

```markdown
## Problem

Visitors cannot tell who the greeting is for.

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
  - covers one thing. "and" joining two results means two criteria;
  - includes the most likely failure, not only the success.
  Say nothing about how to build it unless the constraint is itself a requirement.
- **Out of scope:** what a reader might expect that this does not do. This is what lets
  a reviewer call extra work a scope finding.

The title says the outcome in 72 characters or fewer.

## 4. Create

```sh
vsdlc issue --title "<outcome>" --body-file .git/vsdlc/issue.md
```

This is a dry run. Then act according to `autonomy` in the manifest:

| Autonomy | What you do |
|---|---|
| `L0` | Stop. Give the human the title and the description file. |
| `L1`, `L2` | Run the same command again with `--execute`, as a single command on its own. |

## Report

End with: each issue's number, title and criteria count, the order to build them in,
and every question you could not answer and what you assumed in its place.
