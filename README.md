# GTM Preview Workshop

Open your website in Google Tag Manager **preview mode**, signed in with your own Google
account, and get a report of what your tags actually sent. Nothing is ever published.

**Start here: [GUIDE.md](GUIDE.md).** It walks through everything, from installing to
reading the report. Facilitators: see [FACILITATOR.md](FACILITATOR.md).

## In short

```bash
npm ci
npm run chrome     # the tool's own Chrome window, separate from yours
npm run demo       # warm-up on a deliberately broken test site: expect 8 findings
cp .env.example .env   # then choose a Google sign-in option (GUIDE.md, part 3)
npm run preview -- --canary canary-1
```

You need Node.js 22.9 or newer, Google Chrome, and a web container where you have at
least Edit access.

## From Claude Code or Codex

**Claude Code.** Install the plugin once, then open Claude Code in your checkout of this
repository:

```
claude plugin marketplace add Organized-AI/gtm-preview-workshop
claude plugin install gtm-workshop@gtm-preview-workshop
```

| Command | What it does |
|---|---|
| `/gtm-workshop:setup` | Checks Node, installs, opens the tool's Chrome, checks your sign-in settings |
| `/gtm-workshop:demo` | Runs the test site and explains the eight findings |
| `/gtm-workshop:preview` | Opens your site with your draft and explains the report |
| `/gtm-workshop:report` | Explains the most recent report |

While the plugin is on, any command or connector call that would publish a container or
create a version is refused.

**Codex and other agents.** Open this folder; [AGENTS.md](AGENTS.md) gives the agent the
same steps and rules.

Run from an agent, the preview records the page it opens and then finishes. To check
clicks, give it a journey file (GUIDE.md, part 7); to browse by hand, run
`npm run preview` in your own terminal.

## What it will never do

- Publish a container, create a version, or edit tags, triggers or variables.
- Submit forms or click anything that looks like payment, checkout, ordering or deleting.
- Use your everyday Chrome profile.
- Store your Google sign-in. It lives in memory while the command runs.

## What is in here

| Path | What it is |
|---|---|
| `GUIDE.md` | The step-by-step workshop guide |
| `runtime/local/preview.mjs` | `npm run preview`: sign-in, preview mode and the report |
| `runtime/local/google.mjs` | Google sign-in and the Tag Manager API calls |
| `runtime/local/checks.mjs` | The checks behind each finding |
| `fixture/` | The test site used by `npm run demo` |
| `commands/`, `hooks/`, `.claude-plugin/` | The Claude Code plugin |
| `AGENTS.md` | Instructions for Codex and other coding agents |
| `tests/` | `npm test` (no browser needed); `npm run test:browser` with the tool's Chrome open |
