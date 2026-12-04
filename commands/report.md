---
description: Explain the most recent report in plain words, and what to do about each finding
argument-hint: "[report folder]"
---

Explain a report. Use the folder in the arguments if one is given ($ARGUMENTS);
otherwise use the most recently changed folder under `reports/`.

1. Give the path of `report.html` in that folder first: it is the report to open in a
   browser. Read `report.md` and `result.json` beside it for your summary.
2. Start with one line: the status, the number of findings, and whether the canary tag
   was seen (for a preview report).
3. For each finding give the step, what was expected, what was seen, and the most likely
   cause. Use the table in part 6 of `GUIDE.md` for what each kind means.
4. Say which findings the person can act on in Tag Manager, and which look like known or
   accepted behaviour they could record a decision on with `npm run disposition`
   (part 7 of `GUIDE.md`).

On a real site, treat each finding as a lead to confirm by hand, not as proof.
