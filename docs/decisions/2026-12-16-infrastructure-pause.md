# Infrastructure pause during two weeks of daily use (NEWS-483)

**Decision:** Phil, Dec 16, 2026 (about 4:18 PM ET). New hosting and CI work stops while Phil uses the site every day for two weeks. The two weeks run from Dec 17 to about Dec 31, 2026.

- **Paused:** Supabase Auth ([NEWS-424](https://informedcrew.atlassian.net/browse/NEWS-424)), [NEWS-431](https://informedcrew.atlassian.net/browse/NEWS-431), [NEWS-433](https://informedcrew.atlassian.net/browse/NEWS-433), the idea of copying backups to R2, and any new hosting or CI work unless something breaks.
- **Still fits:** small fixes with a short ticket, and [NEWS-435](https://informedcrew.atlassian.net/browse/NEWS-435) (the shell deploy waits for the live API's version).
- **What comes next:** Phil keeps a list of what annoys him, what he skips and what he wishes were there. That list drives the next tickets.

**Why:** The work was running ahead of use. About 100 releases were out, but Phil was not using the site daily yet, and the two weeks before had gone to hosting and production hardening for a site with no readers.

**What it rules out:** Starting a paused item before Phil lifts the pause, "about Dec 31" included: the date is an estimate, not a trigger. The OSINT model split's VPS, schema and image work waits on the same pause ([decision](2026-12-18-local-embeddings.md)).
