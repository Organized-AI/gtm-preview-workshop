---
description: Open your site with your unpublished Tag Manager draft and report what your tags sent
argument-hint: "[Tag Manager workspace address] [page address]"
---

Run GTM preview mode on the person's own container. Arguments, if given: $ARGUMENTS

**Rules.** Never publish, submit or create a version. Never print a value from `.env`,
a preview token or a Google token. Never complete a real order or a form that cannot be
undone.

1. **Collect two addresses**, from the arguments or by asking:
   - the Tag Manager workspace address, which looks like
     `https://tagmanager.google.com/#/container/accounts/…/containers/…/workspaces/…`
   - a page on their site where that container is installed
2. **Check the container is prepared** (part 4 of `GUIDE.md`). Ask the person to confirm:
   - they have Edit access and are using a workspace of their own
   - the canary tag is in that workspace, saved and not published
   - they clicked **Preview** once in Tag Manager for that workspace

   If they skipped the canary tag, leave `--canary` out of the command.
3. **Warn once** that tags in preview send real data, the same as Tag Manager's own
   Preview.
4. **Run it.** Make sure the tool's Chrome is open (`npm run chrome`, in the background),
   then run, with a long timeout because the person has to sign in:

   ```
   npm run preview -- --canary canary-1 --gtm-url "<workspace address>" --site <page address>
   ```

   Google sign-in opens in the person's normal browser. Tell them to choose their
   account, click Continue past "Google hasn't verified this app", and leave both
   permissions ticked.

   Run from here, the tool records the page it opens and then finishes. To check clicks
   as well, write a journey file (part 7 of `GUIDE.md`) with them and add
   `--journey <file>`. To browse by hand, they run the same command in their own terminal
   without `--site` and press Enter when done.
5. **Explain the result.** The last lines say whether the draft loaded and where the
   report is. Give the person the path of that `report.html` first: it is the report
   to open in a browser. Then read `report.md` next to it (the same run as text) and summarise: was the canary seen, how many
   findings, and one plain sentence per finding. If the run failed, match the message to
   the Troubleshooting table in `GUIDE.md` and give the fix.
6. **Offer next steps:** a journey for the clicks that matter, or recording a decision on
   a known finding with `npm run disposition` (part 7 of `GUIDE.md`).
