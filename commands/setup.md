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
5. **Sign-in settings.** If `.env` is missing, copy `.env.example` to `.env`. Then report
   which sign-in option is filled in by checking which names have a value. Never print,
   quote or copy a value from `.env`. The options are:
   - `GTM_SIGNIN_URL`, a sign-in address from a workshop facilitator
   - `GTM_OAUTH_CLIENT_ID` and `GTM_OAUTH_CLIENT_SECRET`, a Google "Desktop app" client
   - `GTM_PUBLIC_ID`, `GTM_AUTH` and `GTM_PREVIEW`, preview tokens (no Google sign-in)

   If none is filled in, point the person to part 3 of `GUIDE.md` and ask them to edit
   `.env` themselves. Do not ask them to paste a secret into the chat.
6. **Next step.** Suggest `/gtm-workshop:demo` to try the test site, then
   `/gtm-workshop:preview` for their own container.
