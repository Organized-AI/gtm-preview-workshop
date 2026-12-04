---
description: Run the tool on the built-in test site (no Google account needed) and explain the findings
---

Run the warm-up on the test site that ships with this repository. It needs no Google
account and no Tag Manager container.

1. Make sure the tool's Chrome is open: run `npm run chrome` in the background if it is
   not already running.
2. Run `npm run demo`. It audits the built-in test site in the background; nothing
   appears in the Chrome window.
3. The expected last line is `FAIL: 8 findings; reports/demo/report.html`. Eight findings is
   the healthy result: the test site is broken on purpose. Any other count, or exit
   code 2, means something is wrong with the setup; say what the output shows.
4. Give the person `reports/demo/report.html` to open in a browser. Read
   `reports/demo/report.md` (the same run as text) and explain each finding in one plain sentence: which
   step, what was expected, and what was seen. Use the table in part 6 of `GUIDE.md` for
   what each kind means.
5. Suggest `/gtm-workshop:preview` for their own container.
