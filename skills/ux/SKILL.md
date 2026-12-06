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

Start with `.vsdlc/repo.json`. If it is missing, stop and say so. If `vsdlc` is not on PATH, run `node <path to the toolkit>/dist/cli.js` in its place, written out in each command (see "Before anything" in the `cycle` skill). Files you write for `vsdlc` live under `.git/vsdlc/`: create the folder first (`mkdir -p .git/vsdlc`). It is outside the working tree, so files there never make it dirty.

For the brief, "the practice lists" are its four sections (Flow, States, Wording,
Accessibility) and the state list under States. For the review they are the six areas.

# Part A. The brief

## 1. Read

1. The issue (`gh issue view <n>`) and its numbered acceptance criteria. The brief serves
   those criteria; it does not add new ones. If the issue does not change what a user
   sees, say so and stop; no brief is needed.
2. The product as it is now: the screens next to the ones this changes, and any design
   rules the repository has, such as design tokens, a component library, `AGENTS.md`
   or a design-system document.
3. Reuse what exists. A screen, component, label or pattern the product already has
   is used again; invent only what is missing, and say what you invented and why. When the
   repository has no design rules, reuse what the existing pages already do (spacing, colours,
   labels, patterns) and say in the brief and your report what you reused and what you
   invented.

## 2. Write the brief

Write Markdown to a file outside the working tree, such as `.git/vsdlc/ux-brief.md`,
with these four sections, each with content, and optionally a fifth, `## Open questions`,
after them:

```markdown
## Flow

## States

## Wording

## Accessibility

## Open questions
```

- **Flow:** the steps a user takes, from where they enter to done, and where they can go
  wrong along the way. Say what happens at each of those places.
- **States:** for every screen touched: empty, loading, partial, error, success,
  disabled, and long or missing content. A state that cannot occur is listed with "does
  not apply, because ...". A state the brief must cover that no acceptance criterion
  mentions is still written here, marked "beyond the criteria", and raised under "Open
  questions" so the human can decide whether it needs a criterion.
- **Wording:** the actual labels, button text, and error and empty-state messages.
  Plain, specific, and consistent with the terms the product already uses. Never "an
  error occurred".
- **Accessibility:** the keyboard order; where focus goes after each action; labels and
  accessible names; contrast; target size (at least 24 CSS px, 44 preferred for primary
  actions); motion and how it can be turned off; and what
  a screen reader announces, including for errors and changes that happen without a
  page load.

- **Open questions** (optional): what the criteria leave open and the brief could not settle,
  one per line, including each state marked "beyond the criteria". The tool accepts the
  section only when it has content; leave it out when there is nothing to ask. An item that
  changes what is built is also returned as a `wait` question in your report, in the block of the
  `cycle` skill's "Asking the human" section, so the supervisor asks before the build starts; the
  rest stay in the brief and the cycle relays them in its report.

No template comments, no placeholders. Write what the developer should build, not how
to code it.

## 3. Post the brief

```sh
vsdlc ux --issue <n> --brief .git/vsdlc/ux-brief.md
```

This refuses a brief with a missing or empty section (the four, and "Open questions" when
present), and an issue that is not open. It is a dry run, printing the whole brief. The dry run
and `--execute` are two separate commands. Nothing stops a second `--execute`: it posts a
second comment and the first stays. The developer builds from the latest brief, so open a
replacement by saying it replaces the earlier one; do not post twice by accident. Then, by `autonomy` in the manifest: at `L0`, stop and hand the file to the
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
2. Be on the pull request's head. If `git rev-parse HEAD` already equals the pull request's
   `headRefOid`, skip the checkout; otherwise `gh pr checkout <number>`. The review is only
   right for that commit.
3. Run the product as the README and `AGENTS.md` say. Start it yourself on a non-default
   port, with its logs outside the working tree (under `.git/vsdlc/ux/`), and stop it when you
   are done. If you cannot run it, stop and report it. You may read source only to find what
   a set-up needs (a storage key, a port), never to judge the change.
4. **You need a real browser**: a browser tool your session has, or Playwright if the
   repository already depends on it. A headless browser counts as a real browser. If you have none, do not install one and do not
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
name. Setting up a state a user cannot reach by hand (a storage failure, corrupt saved data,
a narrow viewport, counting requests) with a browser script counts as testing from outside;
say in the evidence how the state was made. Create `.git/vsdlc/ux/` for screenshots
(`mkdir -p .git/vsdlc/ux`); they stay local, and you name the files in your notes. Never
change a file in the working tree to reach a state. A state in the brief that cannot occur
(loading on a synchronous page) is reported as not applicable, with the reason.

## 3. Go through the six areas

Job B runs only on the full track: the pull request closes exactly one issue whose Problem ends
with "Changes what a user sees." and the issue has no "UX brief: not needed" note. That line means a screen, form, page or
message in a product people use through an interface; command-line output, usage text, error text,
logs and documentation are never UX work. Scale the
look to the change: examine the areas the change touches, and mark the rest `not-applicable`
with a one-line reason instead of examining them anyway.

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
  labels and names; contrast; errors announced; zoom to 200% (halve the viewport width or use
  browser zoom, and say which); motion, and that it stops when the system asks for reduced
  motion. With no screen reader, check roles, accessible names and live-region updates in the
  accessibility tree and write "not checked with a screen reader".
- **wording:** the text matches the brief; it is plain, specific and consistent with
  the rest of the product.

`not-applicable` is honest when the area cannot arise, and the notes say why. It is not
for an area you did not get to.

## 4. Record findings

One finding for each distinct problem, with its area, severity, what was seen and where
(screen, state and width). Mark an area that has any finding `issue` and an area with none
`ok` (the tool does not enforce this pairing, except as the verdict below says). Severity:

- **High:** a user cannot complete the task, cannot perceive or operate something, or is
  misled.
- **Medium:** confusing or inconsistent, but the user can still get it done.
- **Low:** polish.

The verdict, as `vsdlc ux` computes it, is `fail` when any finding is High, or when an area is
`issue` and no finding explains it (so an `issue` area needs a finding under the same area name).
Otherwise it is `pass`. Medium and Low findings are follow-ups; they do not fail the review.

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
human; at `L1` and `L2` alike, run the same command again with `--execute`, as a single
command on its own. With `--execute` it prints only the verdict line and the comment URL.

## Report

For job A: the issue, what you reused and what you invented, the "Open questions" you raised,
and the comment URL or the file handed over. For job B: the commit reviewed, how you ran the product, the result
and a line for each of the six areas, the findings by severity, the verdict, and the
comment URL or the file handed over.
