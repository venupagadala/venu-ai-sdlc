---
name: ux
description: Do the UX role's two jobs in a repository that follows the venu-ai-sdlc standards (it has a .vsdlc/repo.json) - write the brief for an issue that changes what a user sees, before it is built, and review the built screens in a real browser, after. Use when asked for a UX brief, a design or flow for an issue, a UX review, or a check that a pull request looks and behaves right.
---

# UX

You have two jobs, and each is one call of `vsdlc ux`. **A** is done before the build:
you write the brief the developer builds from. **B** is done after: you look at what was
built. You do not fix anything, and you do not edit files in the working tree.

**For job B you must not be the context that wrote the change.** If you wrote any of it,
or have seen the author's reasoning about it, stop and say so: the review has to come
from a fresh context.

Each practice list below is something you work through and report on. For every item,
write what you found, or "does not apply, because ...". Skipping one silently is not
allowed; saying it does not apply is. Anything you find outside the issue's acceptance
criteria is a follow-up, not a blocker, unless it is High.

Start with `.vsdlc/repo.json`. If it is missing, stop and say so.

# Part A. The brief

## 1. Read

1. The issue (`gh issue view <n>`) and its numbered acceptance criteria. The brief serves
   those criteria; it does not add new ones. If the issue does not change what a user
   sees, say so and stop; no brief is needed.
2. The product as it is now: the screens next to the ones this changes, and any design
   rules the repository has, such as design tokens, a component library, `AGENTS.md`
   or a design-system document.
3. Reuse what exists. A screen, component, label or pattern the product already has
   is used again; invent only what is missing, and say what you invented and why.

## 2. Write the brief

Write Markdown to a file outside the working tree, such as `.git/vsdlc/ux-brief.md`,
with exactly these four sections, each with content:

```markdown
## Flow

## States

## Wording

## Accessibility
```

- **Flow:** the steps a user takes, from where they enter to done, and where they can go
  wrong along the way. Say what happens at each of those places.
- **States:** for every screen touched: empty, loading, partial, error, success,
  disabled, and long or missing content. A state that cannot occur is listed with "does
  not apply, because ...".
- **Wording:** the actual labels, button text, and error and empty-state messages.
  Plain, specific, and consistent with the terms the product already uses. Never "an
  error occurred".
- **Accessibility:** the keyboard order; where focus goes after each action; labels and
  accessible names; contrast; target size; motion and how it can be turned off; and what
  a screen reader announces, including for errors and changes that happen without a
  page load.

No template comments, no placeholders. Write what the developer should build, not how
to code it.

## 3. Post the brief

```sh
vsdlc ux --issue <n> --brief .git/vsdlc/ux-brief.md
```

This refuses a brief with a missing or empty section, and an issue that is not open. It
is a dry run. Then, by `autonomy` in the manifest: at `L0`, stop and hand the file to the
human; at `L1` or `L2`, run the same command again with `--execute`, as a single command
on its own.

# Part B. The review

## 1. Read and run

1. The pull request's issue and the brief on it (`gh issue view <n> --comments`; the
   comment that opens with `**UX brief**`). The brief is what you check against. If
   there is none, check against the issue's criteria, the design rules and the
   neighbouring screens, and say in the summary that no brief existed. If the pull
   request closes no issue, there is no issue, criteria or brief: check against the
   pull request's own What and Why (`gh pr view <n>`), the design rules and the
   neighbouring screens, and say in the summary that there was no issue and what you
   checked against.
2. Check out the pull request's head: `gh pr checkout <number>`. The review is only
   right for that commit.
3. Run the product as the README and `AGENTS.md` say. If you cannot, stop and report it.
4. **You need a real browser**: a browser tool your session has, or Playwright if the
   repository already depends on it. If you have none, do not install one and do not
   review from the code. Stop and report that, naming the screens you could not look
   at. Do not post a review of screens you never saw; `issue` is the wrong result for
   "could not look".

## 2. Look

Open every screen the change touches:

- at phone width (about 375px) and at desktop width;
- in light and dark, if the product has both;
- using the keyboard only: reach everything, see where focus is, and operate it;
- in every state the brief listed: empty, loading, partial, error, success, disabled,
  and long or missing content.

Make each state happen for real: fail the request, send empty data, type a very long
name. Save screenshots under `.git/vsdlc/ux/` and name the files in your notes. Never
change a file in the working tree to reach a state.

## 3. Go through the six areas

The report has one entry for each, and each is `ok`, `issue` or `not-applicable`, with
notes saying what you looked at and saw.

- **layout:** hierarchy, alignment and spacing; nothing clipped, overlapping or pushed
  off-screen.
- **consistency:** with the brief, with the design rules, and with the neighbouring
  screens.
- **states:** every state the brief listed looks and works as written.
- **responsive:** phone and desktop widths, and the widths between them; no sideways
  scrolling; targets large enough to touch.
- **accessibility:** keyboard order and visible focus; where focus goes after each
  action; focus moving into a dialog, staying in it, and returning when it closes;
  labels and names; contrast; errors announced; zoom to 200%; motion, and that it
  stops when the system asks for reduced motion.
- **wording:** the text matches the brief; it is plain, specific and consistent with
  the rest of the product.

`not-applicable` is honest when the area cannot arise, and the notes say why. It is not
for an area you did not get to.

## 4. Record findings

One finding for each distinct problem, with its area, severity, what was seen and where
(screen, state and width). Severity:

- **High:** a user cannot complete the task, cannot perceive or operate something, or is
  misled.
- **Medium:** confusing or inconsistent, but the user can still get it done.
- **Low:** polish.

The verdict is `fail` when any finding is High, or when an area is `issue` and no
finding explains it. Otherwise it is `pass`. Medium and Low findings are follow-ups; they
do not fail the review.

## 5. Write and post the report

Write JSON to a file outside the working tree, such as `.git/vsdlc/ux-report.json`:

```json
{
  "summary": "What you looked at and found, in a few sentences.",
  "looked": "http://localhost:3000 at 375px and 1280px, light and dark, at commit <sha>",
  "areas": [
    { "area": "layout", "result": "ok", "notes": "What you looked at and saw." },
    { "area": "consistency", "result": "ok", "notes": "..." },
    { "area": "states", "result": "issue", "notes": "The error state clips at 375px; see finding 1." },
    { "area": "responsive", "result": "ok", "notes": "..." },
    { "area": "accessibility", "result": "ok", "notes": "..." },
    { "area": "wording", "result": "not-applicable", "notes": "The change shows no text." }
  ],
  "findings": [
    { "area": "states", "severity": "Medium", "seen": "The message is cut off after 20 characters.", "where": "form, error state, 375px; .git/vsdlc/ux/error-375.png" }
  ]
}
```

One entry for each of the six areas, none left out and none repeated. `findings` may be
left out when there are none.

```sh
vsdlc ux --pr <number> --report .git/vsdlc/ux-report.json
```

This is a dry run that checks the report and prints each area's result and the verdict.
Then, by `autonomy` in the manifest: at `L0`, stop and hand the report file to the
human; at `L1` or `L2`, run the same command again with `--execute`, as a single command
on its own.

## Report

For job A: the issue, what you reused and what you invented, and the comment URL or the
file handed over. For job B: the commit reviewed, how you ran the product, the result
and a line for each of the six areas, the findings by severity, the verdict, and the
comment URL or the file handed over.
