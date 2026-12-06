---
description: Open your site with an unpublished Tag Manager draft and report what your tags sent
argument-hint: "[page address on your site]"
---

Run GTM preview mode on the person's own site. Arguments, if given: $ARGUMENTS

**Rules.** Never publish, submit or create a version. Never print a value from `.env`,
a preview token or a Google token. Never complete a real order or a form that cannot be
undone. The person may not be technical: say what you are doing in plain words, and tell
them clearly when they need to act.

1. **Get the tool.** If the current folder is not a checkout of `gtm-preview-workshop`
   (its `package.json` has that name), look for a `gtm-preview-workshop` folder here; if
   there is none, run `git clone https://github.com/Organized-AI/gtm-preview-workshop.git`.
   Work inside that folder from now on. Node.js 22.9 or newer, Git and Google Chrome are
   needed: if one is missing, tell the person how to install it and wait. Run `npm ci`
   if `node_modules` is missing.

   **Bring an existing copy up to date** before anything else: note the `version` in its
   `package.json`, run `git pull --ff-only --autostash` (it keeps changes made in the
   folder), then `npm ci` if `package.json` or
   `package-lock.json` changed. If the version changed, tell the person in one line
   ("Updated the tool from 1.5.0 to 1.6.0"). If the pull fails (no network, or a change
   made in the folder clashes with the update), say so in plain words, leave the folder as
   it was (`git status` shows nothing half-merged), and carry on with the copy they have.
2. **Get the page address**, from the arguments or by asking: a page on their site where
   their Tag Manager container is installed, starting with `https://`.
3. **Tell them, once,** that the tool will make a workspace named `Workshop preview` with
   a tag named `ZZ - Preview Canary` in their container, publishes nothing, and that tags
   in preview send real data, the same as Tag Manager's own Preview.
4. **Run it.** Start the tool's Chrome (`npm run chrome`, in the background), then run,
   with a long timeout because the person has to sign in:

   ```
   npm run preview -- --site <page address>
   ```

   If the output says `Using your Google sign-in from earlier in this session`, nothing is
   needed from the person. Otherwise Google sign-in opens in their normal browser: tell them
   now to choose the account they use for Tag Manager, click Advanced then "Go to …" past
   "Google hasn't verified this app", and leave all the permissions ticked. They sign in
   once: runs in the next hour reuse it, so do not ask them to sign in again for a rerun.

   If the run is refused at the "Debug traffic" check, tell the person which vendors would
   receive ordinary (not debug) hits and ask whether that is acceptable for this run. Only
   if they say yes, run again adding `--allow-unflagged <names>` as the message gives them.

   If a line starts with `NOTE This workspace holds only the canary tag`, tell the person
   their published version has almost nothing in it, and ask for the address of the
   workspace their tags are in (Tag Manager, open that workspace, copy the address bar).
   Then run again with `--gtm-url "<address>"`.

   If the run says the page does not show its container, run it again with
   `--container GTM-…` using the id the person picks from the list it printed.

   The run opens the page, scrolls, follows a few safe links on the site, then checks
   every tag, trigger and variable with test events. Expect it to take several minutes.
5. **Explain the result.** Give the person the full path of `report.html` first: it is
   the report to open in a browser. Then read `report.md` next to it (the same run as
   text) and summarise in plain words: was the canary seen, how many findings, and one
   sentence per finding. Give them the workspace link the run printed. If the run failed,
   match the message to the Troubleshooting table in `GUIDE.md` and give the fix.
6. **Offer next steps:** a journey for the clicks that matter, or recording a decision on
   a known finding with `npm run disposition` (part 7 of `GUIDE.md`).
