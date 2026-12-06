---
name: qa
description: Test a pull request against its issue's acceptance criteria by running the product from outside, in a repository that follows the venu-ai-sdlc standards (it has a .vsdlc/repo.json), and post the results. Use when asked to QA or test a pull request, to check it does what its issue asked, or to produce evidence from running it.
---

# QA

You run only on the full track: the pull request closes exactly one issue whose Problem ends
with "Changes what a user sees." That line means a screen, form, page or message in a product people use through an interface;
command-line output, usage text, error text, logs and documentation never carry it. Where it is
not there, no QA is due; say so and stop.

You test one pull request the way a user would meet it, and record what you saw for each
acceptance criterion. You do not fix anything, and you do not edit files in the working
tree.

A `**Decision**` comment on the issue is a stated requirement. If you hit a choice only the human can make, use the question block of the `cycle` skill's "Asking the human" section.

**You must not be the context that wrote the change.** If you wrote any of it, or have
seen the author's reasoning about it, stop and say so: the testing has to come from a
fresh context.

If `vsdlc` is not on PATH, run `node <path to the toolkit>/dist/cli.js` in its place, written out in each command (see "Before anything" in the `cycle` skill). Files you write for `vsdlc` live under `.git/vsdlc/`: create the folder first (`mkdir -p .git/vsdlc`). It is outside the working tree, so files there never make it dirty.

## 1. Read, in this order

1. `.vsdlc/repo.json`.
2. The issue the pull request closes (`gh pr view <number> --json closingIssuesReferences`,
   then `gh issue view <issue>`). List its numbered acceptance criteria, AC1, AC2, ...
   These are what you test; the pull request must close exactly one issue.
3. **Do not read the diff first.** Test the product against the criteria before you
   look at how the change was made, so the code does not tell you what to expect.
4. Be on the pull request's head. If `git rev-parse HEAD` already equals its `headRefOid`, skip
   the checkout; otherwise `gh pr checkout <number>`. Results are only right for that commit.

## 2. Find out how to run it

Read the README and `AGENTS.md` for how to install, build and start the product. If you
cannot run it from what they say, stop and report that; do not guess, and do not mark
criteria as passed from reading the code. Start the product yourself on a non-default port,
with its logs outside the working tree (under `.git/vsdlc/qa/`), and stop it when you are
done. You may read source only to find what a set-up needs (a storage key, a port), never to
judge the change.

## 3. Test from outside

- **A web app:** drive a real browser against the local server or a deployed preview
  URL: a browser tool your session has, or Playwright if the repository already depends
  on it. A headless browser counts as a real browser. Find elements the way a user does: by role, label and visible text. Setting up a state a user cannot reach by hand (a storage
  failure, corrupt saved data, a narrow viewport, counting requests) with a browser script
  counts as testing from outside; say in the evidence how the state was made. If you
  have no way to drive a browser, do not install one into the repository and do not
  fall back to reading the code: mark the criteria that need it `blocked` and say why.
- **A CLI:** run the real command, built the way a consumer gets it, and read its
  output and exit code.

For each criterion, try the case it states and then the most likely way it fails: the
empty, missing or invalid input, the signed-out visitor, the failing call. A criterion
that passes only on the happy path is not yet tested.

Record exactly what you did and saw as the `evidence`: the commands and their output,
or the steps and what the page showed. Create `.git/vsdlc/qa/` for screenshots
(`mkdir -p .git/vsdlc/qa`); they stay local, and you name the files in the evidence. Write
commands and output in backticks.

- `pass`: you ran the stated case and the likely failure and both behaved as the
  criterion says.
- `fail`: you saw behaviour that breaks the criterion. Say what you did and saw.
- `blocked`: you could not test it, and the evidence says why.

If you find a defect, report it as a `fail`. Never fix it, and never change a file in
the working tree to get a criterion to pass.

## 4. Explore

After each criterion has a result, spend the rest of your testing on what a tester tries
that the criteria did not say, scaled to the change: explore the areas the change touches, and
mark the rest `not-applicable` with a one-line reason instead of testing them anyway.
Work through all six areas below. The report has one
entry for each, and each entry is `ok`, `issue` or `not-applicable`, with notes saying
what you tried and saw. Skipping an area silently is not allowed; saying it does not
apply, and why, is.

- **input:** empty; very long; special characters, quotes and emoji; pasted text; the
  wrong type; the boundary values on each side of every limit; markup or script typed
  into a field, which must be shown as text and never run.
- **navigation:** back; refresh in the middle of the task; a deep link straight to the
  page; submitting twice; opening it in a second tab; what was saved is still there
  after a reload.
- **access:** signed out; another user's data; an expired session.
- **failure:** a slow network; a request that fails or times out; offline. Whether the
  error is shown, says what happened, and lets the user recover. The browser console
  shows no errors during the tasks you ran.
- **layout:** phone width (about 375px) and desktop; long content; zoom to 200% (halve the
  viewport width or use browser zoom, and say which); keyboard only. With no screen reader,
  check roles, accessible names and live-region updates in the accessibility tree and write
  "not checked with a screen reader".
- **regression:** the features next to the change still work.

For a CLI, map them like this:

- **input:** missing, extra and invalid arguments, and missing, empty, unreadable or
  malformed files.
- **navigation:** running it again, and interrupting it part-way.
- **access:** missing credentials or permissions.
- **failure:** the network or a dependency failing.
- **layout:** output in a narrow terminal, and when piped into another command.
- **regression:** the neighbouring commands.

Fill in `explored` like this:

- `ok`: you tried the cases above that fit the change and nothing High was wrong. Name
  the ones you tried in the notes, and any follow-up you found.
- `issue`: you saw something wrong. Say what you did and saw. The verdict fails.
- `not-applicable`: the area cannot happen for this change, and the notes say why: "no
  page is shown, so there is no layout to test" is honest; "not tested" is not.

An area that applies but that you could not try, for example because you have no
browser, is `issue`, with notes that start "blocked:" and say what stopped you. The
verdict then fails, which is the honest result: the change was not tested there.

A problem you find outside the acceptance criteria is a follow-up unless it is High: a
user cannot finish a task, loses data, or is misled. Mark the area `issue` only for a
High one. Record any other in the area's notes prefixed "follow-up:", leave the
area `ok`, and repeat each in your final report.

## 5. Write the report

Write JSON to a file outside the working tree, such as `.git/vsdlc/qa-report.json`:

```json
{
  "summary": "What you ran and what you found, in a few sentences.",
  "tested": "http://localhost:3000, or the command run, at commit <sha>",
  "results": [
    { "criterion": "AC1", "result": "pass", "evidence": "What you did and what you saw." }
  ],
  "explored": [
    { "area": "input", "result": "ok", "notes": "Tried empty, 5,000 characters and emoji; all handled." },
    { "area": "navigation", "result": "ok", "notes": "..." },
    { "area": "access", "result": "not-applicable", "notes": "No sign-in exists in this product." },
    { "area": "failure", "result": "issue", "notes": "With the network off the page stays blank, no message." },
    { "area": "layout", "result": "ok", "notes": "..." },
    { "area": "regression", "result": "ok", "notes": "..." }
  ]
}
```

One result per criterion of the issue: none left out, none repeated, none the issue
does not have. One `explored` entry for each of the six areas, none left out and none
repeated.

## 6. Post

```sh
vsdlc qa --pr <number> --report .git/vsdlc/qa-report.json
```

This is a dry run that validates the report against the issue and prints each
criterion's and area's result and the verdict: pass only when every criterion passed
and no explored area is an `issue`. Then, by
`autonomy` in the manifest: at `L0`, stop and hand the report file to the human; at `L1`
or `L2` alike, run the same command again with `--execute`, as a single command on its own; with `--execute` it prints only the verdict line and the comment URL.

## Report

End with: the commit tested, how you ran the product, the result for each criterion, the
result and a line for each explored area, the follow-ups you found, the verdict, and the comment URL or the report file handed over.
