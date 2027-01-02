# Decision files

One file per decision, so pull requests never edit [DECISIONS.md](../DECISIONS.md) and never conflict there (NEWS-425). `DECISIONS.md` keeps the old log below its index. New decisions live here and stay here.

- Name it `YYYY-MM-DD-<slug>.md` (the date Phil decided, lowercase words and digits joined by hyphens).
- First line `# <title>`, with the ticket key at the end as in the old log, e.g. `# The OSINT card from a runner job (NEWS-419)`. Then **Decision**, **Why** and **What it rules out**, as in the old entries.
- Do not edit `DECISIONS.md` in a feature pull request. After a batch ships, `npm run docs:collect` regenerates the index in `DECISIONS.md`. That collect pull request is the only one that edits it.

One binding decision is not here yet, because it has no ticket key: [the site restarts as a sitrep site](../RESTART.md) (Jan 1, 2027).
