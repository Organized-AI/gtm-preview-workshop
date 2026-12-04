# Instructions for coding agents (Codex and others)

This repository opens a website in Google Tag Manager preview mode and reports what its
tags sent. `GUIDE.md` is the full walkthrough; follow it when the person asks to set up,
run or explain the tool.

## Rules

- Never publish a container, submit a workspace or create a version, by any route.
- Never print, quote or copy a value from `.env`, a preview token or a Google token.
- Never complete a real order, or submit a form that cannot be undone.
- Use only the tool's own Chrome (`npm run chrome`). Never close or drive the person's
  everyday Chrome.

## Commands

| Task | Command |
|---|---|
| Install | `npm ci` (Node.js 22.9 or newer) |
| Open the tool's Chrome | `npm run chrome` (leave it running) |
| Warm-up on the test site | `npm run demo` (expect `FAIL: 8 findings`) |
| Preview your own container | `npm run preview -- --canary canary-1 --gtm-url "<workspace address>" --site <page address>` |
| Record a decision on a finding | `GTM_PUBLIC_ID=GTM-XXXXXXX npm run disposition -- set <key> accepted "why"` |
| Tests | `npm test` |

Run from an agent, `npm run preview` has no keyboard: it needs `--gtm-url` and `--site`,
records the page it opens, and finishes. Add `--journey <file>` to check clicks (part 7 of
`GUIDE.md`). To browse by hand, the person runs it in their own terminal.

Google sign-in opens in the person's normal browser and waits for them, so give the
command a long timeout.

## Before a preview run

Ask the person to confirm part 4 of `GUIDE.md`: Edit access, a workspace of their own, the
canary tag saved and not published, and one click on **Preview** in Tag Manager. Remind
them that tags in preview send real data.

## After a run

The command names `report.html`: give the person that path to open in a browser. Read `report.md` beside it (the same run as text) and explain each finding in one sentence, using
the table in part 6 of `GUIDE.md`. On a real site a finding is a lead to confirm by hand.
