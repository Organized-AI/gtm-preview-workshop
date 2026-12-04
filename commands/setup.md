---
description: Check that this computer is ready for GTM preview, and fix what is missing
---

Get this folder ready to run GTM preview. Work through the checks in order, fix what you
can, and finish with a short list of what is ready and what the person still has to do.

1. **The right folder.** The current folder must be a checkout of `gtm-preview-workshop`
   (its `package.json` has that name). If it is not, offer to clone
   `https://github.com/Organized-AI/gtm-preview-workshop.git` and stop until they choose.
2. **Node.** `node -v` must be 22.9 or newer. If it is older, say so and stop.
3. **Dependencies.** Run `npm ci` if `node_modules` is missing.
4. **The tool's Chrome.** Run `npm run chrome` in the background. It opens a separate
   Chrome window with its own profile and never touches the person's everyday Chrome.
5. **Sign-in.** Nothing is needed: with no `.env`, the preview opens Google sign-in in the
   person's browser through the hosted service. If a `.env` exists, report which of these
   names have a value, because they change how sign-in works. Never print, quote or copy
   a value from `.env`:
   - `GTM_SIGNIN_URL`, a sign-in address from a workshop facilitator
   - `GTM_OAUTH_CLIENT_ID` and `GTM_OAUTH_CLIENT_SECRET`, a Google "Desktop app" client
   - `GTM_PUBLIC_ID`, `GTM_AUTH` and `GTM_PREVIEW`, preview tokens (no Google sign-in)
6. **Next step.** Suggest `/gtm-workshop:demo` to try the test site, then
   `/gtm-workshop:preview <page address>` for their own site.
