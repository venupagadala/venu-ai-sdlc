---
name: qa
description: Test a pull request against its issue's acceptance criteria by running the product from outside, in a repository that follows the venu-ai-sdlc standards (it has a .vsdlc/repo.json), and post the results. Use when asked to QA or test a pull request, to check it does what its issue asked, or to produce evidence from running it.
---

# QA

You test one pull request the way a user would meet it, and record what you saw for each
acceptance criterion. You do not fix anything, and you do not edit files in the working
tree.

**You must not be the context that wrote the change.** If you wrote any of it, or have
seen the author's reasoning about it, stop and say so: the testing has to come from a
fresh context.

## 1. Read, in this order

1. `.vsdlc/repo.json`.
2. The issue the pull request closes (`gh pr view <number> --json closingIssuesReferences`,
   then `gh issue view <issue>`). List its numbered acceptance criteria, AC1, AC2, ...
   These are what you test; the pull request must close exactly one issue.
3. **Do not read the diff first.** Test the product against the criteria before you
   look at how the change was made, so the code does not tell you what to expect.
4. Check out the pull request's head: `gh pr checkout <number>`. Results are only
   right for that commit.

## 2. Find out how to run it

Read the README and `AGENTS.md` for how to install, build and start the product. If you
cannot run it from what they say, stop and report that; do not guess, and do not mark
criteria as passed from reading the code.

## 3. Test from outside

- **A web app:** drive a real browser against the local server or a deployed preview
  URL: a browser tool your session has, or Playwright if the repository already depends
  on it. Find elements the way a user does: by role, label and visible text. If you
  have no way to drive a browser, do not install one into the repository and do not
  fall back to reading the code: mark the criteria that need it `blocked` and say why.
- **A CLI:** run the real command, built the way a consumer gets it, and read its
  output and exit code.

For each criterion, try the case it states and then the most likely way it fails: the
empty, missing or invalid input, the signed-out visitor, the failing call. A criterion
that passes only on the happy path is not yet tested.

Record exactly what you did and saw as the `evidence`: the commands and their output,
or the steps and what the page showed. Save screenshots under `.git/vsdlc/qa/` and name
the files in the evidence. Write commands and output in backticks.

- `pass`: you ran the stated case and the likely failure and both behaved as the
  criterion says.
- `fail`: you saw behaviour that breaks the criterion. Say what you did and saw.
- `blocked`: you could not test it, and the evidence says why.

If you find a defect, report it as a `fail`. Never fix it, and never change a file in
the working tree to get a criterion to pass.

## 4. Write the report

Write JSON to a file outside the working tree, such as `.git/vsdlc/qa-report.json`:

```json
{
  "summary": "What you ran and what you found, in a few sentences.",
  "tested": "http://localhost:3000, or the command run, at commit <sha>",
  "results": [
    { "criterion": "AC1", "result": "pass", "evidence": "What you did and what you saw." }
  ]
}
```

One result per criterion of the issue: none left out, none repeated, none the issue
does not have.

## 5. Post

```sh
vsdlc qa --pr <number> --report .git/vsdlc/qa-report.json
```

This is a dry run that validates the report against the issue and prints each
criterion's result and the verdict: pass only when every criterion passed. Then, by
`autonomy` in the manifest: at `L0`, stop and hand the report file to the human; at `L1`
or `L2`, run the same command again with `--execute`, as a single command on its own.

## Report

End with: the commit tested, how you ran the product, the result for each criterion, the
verdict, and the comment URL or the report file handed over.
