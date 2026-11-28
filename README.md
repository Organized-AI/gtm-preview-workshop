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
cp .env.example .env   # then add the two Google sign-in values (GUIDE.md, part 3)
npm run preview -- --canary canary-1
```

You need Node.js 22.9 or newer, Google Chrome, and a web container where you have at
least Edit access.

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
| `tests/` | `npm test` (no browser needed); `npm run test:browser` with the tool's Chrome open |
