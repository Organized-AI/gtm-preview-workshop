# Workshop guide: GTM preview mode, from setup to report

By the end you will have opened your own website in Google Tag Manager preview mode,
signed in with your own Google account, and read a report of what your tags sent.
Nothing is ever published to your container.

Plan on about 45 minutes. Parts 1 and 2 can be done before the workshop.

| Part | What you do | Time |
|---|---|---|
| [1. Install](#1-install) | Node, Chrome and this repository | 10 min |
| [2. Warm-up](#2-warm-up-the-demo) | Run the tool on a test site that is broken on purpose | 5 min |
| [3. Google sign-in](#3-google-sign-in) | Nothing to set up; alternatives if you want them | 1 min |
| [4. Your container](#4-your-container) | Nothing to prepare: the tool makes its workspace and canary tag | 0 min |
| [5. Preview](#5-run-preview-mode) | `npm run preview` | 10 min |
| [6. The report](#6-read-the-report) | What each finding means | 5 min |

## What "preview mode" means here

When you click **Preview** in Tag Manager, your browser is sent a special build of the
container: your workspace's unpublished changes instead of the live version. Everyone
else visiting the site still gets the live version.

This tool asks Tag Manager for that same build, as you, and opens your site with it in a
separate Chrome window. It then records the tracking requests your tags send, page by
page. It does not show Tag Assistant's debug panel; the report takes its place.

## 1. Install

You need:

- **Node.js 22.9 or newer.** Check with `node -v`. Download from [nodejs.org](https://nodejs.org).
- **Google Chrome.** The tool opens its own Chrome window with a separate profile
  (`~/.gtm-preview-chrome`). Your everyday Chrome, its tabs and its profile are never touched.
- **git**, or download this repository as a ZIP from GitHub (green **Code** button → **Download ZIP**).

```bash
git clone https://github.com/Organized-AI/gtm-preview-workshop.git
cd gtm-preview-workshop
npm ci
```

macOS is the most tested. Windows and Linux are supported but less tested; tell your
facilitator if Chrome does not start.

## 2. Warm-up: the demo

This runs the tool against a small test site included in the repository. It needs no
Google account.

```bash
npm run chrome
npm run demo
```

`npm run chrome` opens the tool's own Chrome window (it may appear behind other windows).
Leave it open for the rest of the workshop.

The demo audits a built-in test site in the background: nothing appears in the Chrome
window, which is used only when you preview your own site. The demo should end with:

```
FAIL: 8 findings; reports/demo/report.html
```

That is the expected result: the test site has eight problems built in. Open
`reports/demo/report.html` in a browser to see them. [Part 6](#6-read-the-report) explains each kind.

## 3. Google sign-in

**There is nothing to set up.** When you run the preview, a Google sign-in page opens in
your normal browser. Sign in with the Google account you use for Tag Manager, and the
tool can then preview any web container that account can edit.

The sign-in goes through a small service at `gtm-preview.organizedai.vip`, run by the
workshop's authors. It asks Google for the two permissions listed below, hands your
computer an access token that lasts one hour, and keeps nothing about you.

Google shows **"Google hasn't verified this app"** on the way. Click **Advanced**, then
**Go to gtm-preview.organizedai.vip**, and continue.

The options below are for people who would rather not use that service. Each goes in a
file named `.env` in the repository folder (`cp .env.example .env`). Never commit `.env`
or share it; it is already excluded from git.

### Option A: a sign-in from your facilitator

Put the address they give you in `GTM_SIGNIN_URL`, or the client ID and client secret in
`GTM_OAUTH_CLIENT_ID` and `GTM_OAUTH_CLIENT_SECRET`.

### Option B: your own Google Cloud project

Use this after the workshop, or if you want your own setup. In the
[Google Cloud console](https://console.cloud.google.com):

1. Create a project (top bar → project picker → **New project**).
2. **APIs & Services → Library**: search for **Tag Manager API** and click **Enable**.
3. Open **Google Auth Platform** (called "OAuth consent screen" in older consoles):
   - **Branding**: an app name (for example "GTM preview") and your email address.
   - **Audience**: user type **External**, status **Testing**. Under **Test users**, add
     the Google account you will sign in with.
   - **Data access**: add the scopes
     `https://www.googleapis.com/auth/tagmanager.readonly` and
     `https://www.googleapis.com/auth/tagmanager.edit.containerversions`.
4. **Clients → Create client**, application type **Desktop app**. Copy the **Client ID**
   and **Client secret** into `.env`.

Keep the app in **Testing**. That is enough for you and up to 100 test users.

### Option C: preview tokens you already have

If you can already get a workspace's preview tokens another way (for example from a Tag
Manager MCP connector in Claude), skip Google sign-in entirely: set `GTM_PUBLIC_ID`,
`GTM_AUTH` and `GTM_PREVIEW` in `.env`, and pass `--site` when you run the preview.

### What you are agreeing to

On the consent screen Google lists three permissions:

| Permission | Why the tool needs it |
|---|---|
| See your Google Tag Manager data | To find the container your page loads and read the workspace's preview environment |
| Manage your container versions | Required by Tag Manager to build a preview of a workspace |
| Manage your Google Tag Manager containers | To make the `Workshop preview` workspace and its canary tag for you |

It does not ask for permission to publish. The only changes it makes are in a workspace
named `Workshop preview`, which it creates; your other workspaces are not touched. The
tool keeps the sign-in in memory only and writes it nowhere. After you sign in, a small
background helper holds it in memory so the runs in the next hour do not ask again; it
stops by itself when Google's access expires (within an hour). To forget it sooner, run
`npm run sign-out`.

## 4. Your container

Nothing to prepare. You need **Edit** access to the web container your site loads, and
the address of a page on your site where it is installed. On the first run the tool:

1. finds the container from the page (if the page hides it, it uses your only web
   container, or asks you to add `--container GTM-…`);
2. makes a workspace named `Workshop preview`, or reuses it on later runs;
3. adds a tag named `ZZ - Preview Canary` to that workspace, which proves the browser
   received your draft and not the live version;
4. builds the workspace's preview. Nothing is submitted or published.

To preview changes you are making, make them in the `Workshop preview` workspace. To use
a workspace of your own instead, add `--gtm-url` with its address (see Part 7); the tool
then changes nothing, and adding the canary tag there is up to you.

## 5. Run preview mode

With the tool's Chrome window open (`npm run chrome`):

```bash
npm run preview -- --site https://www.example.com/
```

What happens:

1. **Google sign-in opens in your normal browser.** Choose the Google account you use
   for Tag Manager. Google shows "Google hasn't verified this app": click **Advanced**,
   then the **Go to …** link. Leave all the permissions ticked and click **Continue** again.
   The page then says "Signed in"; close it and go back to the terminal.
2. **The terminal names the container and workspace** it uses, with a link to the
   workspace in Tag Manager.
3. **The tool checks before it sends anything:** the site, the web container's draft,
   the server container (if your web container sends to one), and which vendors would
   receive hits. If a vendor would receive ordinary hits rather than debug hits, the run
   stops and names it; add `--allow-unflagged <name>` (or `--allow-unflagged=<name>`) to accept that for one run.
4. **The tool's Chrome window opens your site in preview mode**, with Tag Assistant and,
   if you have one, the server container's preview. It loads the page, scrolls, and
   follows up to six safe links on your site (never sign-in, cart, checkout or download
   links; forms are never submitted), taking screenshots at each step.
5. **It then checks every tag, trigger and variable** with test events. Google Analytics
   test events go to a placeholder ID, never your property. This takes a few minutes.

If a line starts with `NOTE This workspace holds only the canary tag`, your published
version is nearly empty and your tags sit in a workspace you have not published. Run
again with `--gtm-url` and that workspace's address (Part 7). Add `--quick` for the
earlier single-page run you browse by hand.

The terminal prints messages such as these, and where the report is:

| Message | Meaning |
|---|---|
| Preview mode confirmed: the canary tag from your unpublished workspace fired. | It worked, and it is provably your draft |
| The preview build of your workspace loaded. | It worked; add the canary tag to prove it is the draft |
| The page never loaded GTM-… | That container is not installed on the page you opened |
| Tag Manager refused the preview build | Open the workspace in Tag Manager and click Preview once, then run again |
| The preview build loaded, but the canary tag did not fire | The canary tag is missing from this workspace, has another trigger, or another value. Or the site's Content Security Policy blocks inline scripts, which stops every Custom HTML tag: the report then shows a `page_error` naming `script-src` |

**Tags in preview mode send real data**, exactly as with Tag Manager's own Preview. If
your analytics must stay clean, browse lightly or use a test property.

## 6. Read the report

Open the report the terminal named, under `reports/`: `report.html`, in a browser.
`report.md` beside it holds the same run as text. It has:

- **Step by step:** each step's screenshots of your site, Tag Assistant and the server
  preview, with the events and tags that fired.
- **Component explorer:** every tag, trigger, variable and client in the draft, with what
  happened to it: verified, failed, blocked by missing configuration, or not tested.
- **Container audit:** proposed cleanups (duplicates, unused items). It only proposes;
  nothing in your workspace is changed.
- **Debug traffic:** which vendors received hits and whether they were marked as debug.
- **What this run does not show:** the limits, so a run is never read as full sign-off.

With `--quick`, a journey file or the demo, the report has the same design, with a
screenshot after each step and one entry per finding as below. Steps are then named `page-1`, `page-2` and so on, or by the journey's
action ids.

Not every kind can appear on your own site. Some depend on a journey file, and some on
conventions only the demo site follows.

| Finding | What it means | On your site? |
|---|---|---|
| `request_failed` | A tracking request failed or returned an error. Usual causes: a blocked request, a wrong endpoint, or the vendor rejected it | Yes |
| `duplicate_hits` | The same request was sent more than once on one page. Usually two tags or two triggers doing the same job | Yes |
| `page_error` | The page logged a JavaScript error, sometimes from a Custom HTML tag | Yes; not always caused by Tag Manager |
| `llm_stream_incomplete` | A streamed AI chat response on the page ended early or failed | Yes, if the site has an AI chat |
| `expected_event_missing` | A click did not produce the dataLayer event the journey expects | With a journey |
| `parameters_missing` | A tracking request lacked a field the journey requires | With a journey |
| `blocked_by_consent` | An event needed consent that was denied at the time | Demo only: it relies on a marker the demo site adds |
| `tag_fired_nothing_sent` | Tag Assistant says a tag fired, but no request went out | Demo only: it needs Tag Assistant's data |
| `unobservable` | A tag only fires on the live container; informational | Demo only, for the same reason |

Tracking requests are recognised for GA4, Google Ads, Floodlight, Meta and TikTok. If your
site sends to a server-side tagging server, set `SGTM_ORIGIN` in `.env` to its address,
for example `https://metrics.example.com`. If the tagging server shares your site's own
domain, include its path, for example `https://www.example.com/metrics`.

**What the report keeps.** Only measurement fields such as event name, value, currency
and transaction id. Full addresses, cookies, headers, form values, personal data and your
Google sign-in are left out.

## 7. Going further

### Use a workspace of your own

Add `--gtm-url` with the workspace's address from your browser's address bar. The tool
then previews that workspace as it is and changes nothing in it. Add the canary tag
yourself if you want the proof (copy it from the `Workshop preview` workspace), and pass
`--canary canary-1`.

```bash
npm run preview -- --gtm-url "https://tagmanager.google.com/#/container/accounts/…/containers/…/workspaces/…" --site https://www.example.com/ --canary canary-1
```

### Repeatable journeys

Instead of browsing by hand, list the clicks in a file and the tool makes them for you,
then checks each one:

```json
{
  "pageBudget": 6,
  "actions": [
    { "id": "open-contact", "type": "click", "selector": "a[href='/contact']" },
    { "id": "request-quote", "type": "click", "selector": "#quote", "expectedEvent": "generate_lead" },
    { "id": "view-plan", "type": "click", "selector": "#plan", "requiredParams": ["value", "currency"] }
  ]
}
```

```bash
npm run preview -- --site https://www.example.com/ --journey my-journey.json
```

- Only `click` actions are supported. `selector` is a CSS selector.
- `expectedEvent` is a dataLayer event the click must produce.
- `requiredParams` are fields every tracking request from that click must carry.
- `pageBudget` caps how many pages the journey may visit (1–20). The page it opens counts as one,
  and so does every address change after it, including `#section` links on a one-page
  site. Allow one more than the number of clicks that change the address.
- `settleAfterMs` (optional, 0–30000, default 5000) is how long the tool keeps recording
  after the last click. GA4 sends events in batches a few seconds later, so a shorter wait
  can miss what the last click sent.
- Clicks run in order on whatever the page shows at that moment. If a click hides part of
  the page, put the clicks that need that part first.
- Journeys never submit forms, leave the site, or click anything that looks like
  payment, checkout, ordering, deleting or removing.

### Marking findings you have decided on

When a finding is known and accepted, record it so it stops failing future runs. It still
appears in every report, marked with your decision.

```bash
GTM_PUBLIC_ID=GTM-XXXXXXX npm run disposition -- set <key> accepted "why"
GTM_PUBLIC_ID=GTM-XXXXXXX npm run disposition -- list
GTM_PUBLIC_ID=GTM-XXXXXXX npm run disposition -- clear <key>
```

The `<key>` is in the report's Key column. The states are `accepted`, `false_positive`,
`expected` and `wont_fix`. Decisions are stored only on your computer, in `.gtm-preview/`.

## 8. Clean up

- **In Tag Manager:** delete the `ZZ - Preview Canary` tag, or the whole
  `Workshop preview` workspace.
- **In your Google account:** to remove the tool's access entirely, open
  [myaccount.google.com/permissions](https://myaccount.google.com/permissions) and remove
  the app.
- **On your computer:** close the tool's Chrome window. Delete `~/.gtm-preview-chrome` to
  remove its profile, and `reports/` and `.gtm-preview/` to remove reports and decisions.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Sign-in could not be completed | Run the command again; a sign-in page left open for more than ten minutes expires |
| Google says "Access blocked" or "app is in testing" | The account you chose is not a test user. Use the email you gave the facilitator, or add it under Audience → Test users (Option B) |
| Google says `redirect_uri_mismatch` or the client was rejected | The client must be type **Desktop app**, not Web application |
| `The Tag Manager API is not enabled` | Option B: enable the Tag Manager API in your project and wait a minute |
| `Preview needs at least Edit access` | Ask the container's admin for Edit access, or use another container |
| `This workspace has no preview environment yet` | Open the workspace in Tag Manager, click Preview once, then run again |
| `Tag Manager would not add a workspace` | A free container has room for three workspaces. Delete one you no longer need, or use `--gtm-url` with one of yours |
| `The page does not show which container it loads` | Add `--container GTM-…` with your container's id |
| `The workspace does not compile` | Open the workspace in Tag Manager; it shows the error. Fix it and run again |
| `Dedicated Chrome ownership unverified` | Something else is using port 9222. Close it, then `npm run chrome` |
| `Google Chrome was not found` | Install Chrome from google.com/chrome |
| Nothing happened after sign-in | Make sure you went back to the terminal; it may be waiting for the Tag Manager address |
| `Tag Manager's request limit was reached` | Wait a minute and run again |

## Limits

- This is not Tag Assistant: there is no list of tags fired, triggers or variables. The
  report shows what was actually sent over the network.
- Custom loaders are supported: if your site loads Tag Manager from your own domain or
  through Stape's custom loader, the tool recognises the container by its content. To do
  that it fetches each script on the page itself, which can make pages load a little slower.
- Server containers cannot be previewed with this tool, only web containers.
- Tag Manager's API is believed to serve the workspace as of its latest preview build. If
  recent changes don't show, click Preview once more in Tag Manager and run again.
