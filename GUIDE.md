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
| [4. Your container](#4-prepare-your-container) | Choose a container and workspace, add a canary tag | 10 min |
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

On the consent screen Google lists two permissions:

| Permission | Why the tool needs it |
|---|---|
| See your Google Tag Manager data | To list your accounts, containers and workspaces, and read the workspace's preview environment |
| Manage your container versions | Required by Tag Manager to build a preview of a workspace |

It does not ask for permission to publish, or to edit tags, triggers or variables. The
tool keeps the sign-in in memory only while it runs and stores nothing; Google's access
expires within an hour.

## 4. Prepare your container

1. **Choose a web container** you have at least **Edit** access to. Read-only access is
   probably not enough for preview.
2. **Choose a workspace.** A new workspace is safest: in Tag Manager, open the workspace
   menu (top left, next to the current workspace's name) → **+** → name it
   `Workshop preview`. Your colleagues' work in other workspaces is unaffected.
3. **Add the canary tag** (recommended). It proves the browser received your draft and
   not the live version. In your workspace: **Tags → New → Custom HTML**, name it
   `ZZ - Preview Canary`, paste this, and set the trigger to **All Pages**:

   ```html
   <script>
     window.__gtmPreviewCanary = 'canary-1';
     window.dataLayer = window.dataLayer || [];
     window.dataLayer.push({ event: 'gtm_preview_canary', canary: 'canary-1' });
   </script>
   ```

   Save it. **Do not click Submit or Publish.** The canary only exists in your workspace.
4. **Click Preview once** in Tag Manager for this workspace, then close the Tag Assistant
   tab it opens. This creates the workspace's preview environment, which the tool needs.
5. **Copy the address** from the browser's address bar while the workspace is open. It
   looks like
   `https://tagmanager.google.com/#/container/accounts/123…/containers/456…/workspaces/7…`.

Also note the address of a page on your site where this container is installed.

## 5. Run preview mode

With the tool's Chrome window open (`npm run chrome`):

```bash
npm run preview -- --canary canary-1
```

Leave out `--canary canary-1` if you skipped the canary tag.

What happens:

1. **Google sign-in opens in your normal browser.** Choose the Google account you use
   for Tag Manager. Google shows "Google hasn't verified this app": click **Advanced**,
   then the **Go to …** link. Leave both permissions ticked and click **Continue** again. The
   page then says "Signed in"; close it and go back to the terminal.
2. **Paste the Tag Manager address** from Part 4 when asked, and press Enter. If you press
   Enter without pasting, you can choose the account, container and workspace from a list.
3. **Type the page address** where the container is installed, for example
   `https://www.example.com/`.
4. **The tool's Chrome window opens your site in preview mode.** Browse it as a visitor
   would: open a few pages, click a button that should be tracked.
5. **Press Enter in the terminal** when you are done.

The terminal then prints one of these and where the report is:

| Message | Meaning |
|---|---|
| Preview mode confirmed: the canary tag from your unpublished workspace fired. | It worked, and it is provably your draft |
| The preview build of your workspace loaded. | It worked; add the canary tag to prove it is the draft |
| The page never loaded GTM-… | That container is not installed on the page you opened |
| Tag Manager refused the preview build | Click Preview once in Tag Manager for this workspace, then run again |
| The preview build loaded, but the canary tag did not fire | The canary tag is missing from this workspace, has another trigger, or another value. Or the site's Content Security Policy blocks inline scripts, which stops every Custom HTML tag: the report then shows a `page_error` naming `script-src` |

**Tags in preview mode send real data**, exactly as with Tag Manager's own Preview. If
your analytics must stay clean, browse lightly or use a test property.

## 6. Read the report

Open the report the terminal named, under `reports/`: `report.html`, in a browser.
`report.md` beside it holds the same run as text. The top part describes the
preview itself; below it is one row per finding. When you browse by hand, steps are named
`page-1`, `page-2` and so on, in the order you visited pages; with a journey, they are
the journey's action ids.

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
npm run preview -- --canary canary-1 --gtm-url "<your Tag Manager address>" --site https://www.example.com/ --journey my-journey.json
```

- Only `click` actions are supported. `selector` is a CSS selector.
- `expectedEvent` is a dataLayer event the click must produce.
- `requiredParams` are fields every tracking request from that click must carry.
- `pageBudget` caps how many pages the journey may visit (1–20). The page it opens counts as one,
  and so does every address change after it, including `#section` links on a one-page
  site. Allow one more than the number of clicks that change the address.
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
| `This workspace has no preview environment yet` | Do Part 4, step 4: click Preview once in Tag Manager |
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
