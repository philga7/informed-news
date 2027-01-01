# The morning OSINT card ends (NEWS-419)

**Decision:** Phil, Jan 1, 2027: drop the OSINT card's job and its agent, and keep the past cards' pages. This ends the card set up in December and replaces the [Dec 18](2026-12-18-osint-sources-drop-reuters-and-ap.md) decision about its sources.

- The runner job, its source list, its token setting and its cron line go. No stored OSINT brief is deleted, and its spend stays in `spend.log`.
- Home, search and the Morning pages no longer lead to one. A past one opens by its address (`/shell/morning/osint/<date>`) and says it is no longer written. Morning is Weather and Market.
- The server refuses a new OSINT post, unlike the BLUF, whose posts it still takes. `osint` stays a readable kind, so stored ones can be read and removed.
- News Desk Bot's Telegram briefs do not change.

**Why:** the card cost a Claude call with web search each weekday, and story pages and the story briefs ([NEWS-482](2026-12-29-story-briefs.md)) cover the same ground with the entries they rest on.

**What it rules out:** deleting stored OSINT briefs, and bringing the job back without a new decision. At deploy its cron line is deleted, not resumed: see "Retiring the OSINT card" in the [runbook](../RUNBOOK.md#feeders).
