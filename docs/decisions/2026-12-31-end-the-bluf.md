# The daily BLUF card ends (NEWS-559)

**Decision:** Phil, Dec 31, 2026: "I'd like to get rid of BLUF as I'm thinking there's a better evolving summarizer developing here." He then chose to keep the past BLUFs' pages and to leave Home at three Morning cards. This ends the card set up by NEWS-418 and replaces the [Dec 18](2026-12-18-bluf-retry-and-end-of-window-alert.md) and [Dec 29](2026-12-29-bluf-retries-and-last-run-trim.md) decisions about its retries.

- The runner job, its token and its cron line go. No stored BLUF is deleted.
- Home, search and the Morning pages no longer lead to the BLUF. A past one opens by its address (`/shell/morning/bluf/<date>`), says it is no longer written, and still links to that day's other cards.
- Nothing takes its place on Home for now.

The builder's ruling: the server does not change. `bluf` stays an accepted Morning kind, so past posts still read, and one can still be corrected or removed; the dashboard's answer still carries the latest one, and the shell ignores it.

**Why:** the line at the top of a story page ([NEWS-523](2026-12-30-sitrep-bar.md)) and the story briefs ([NEWS-482](2026-12-29-story-briefs.md)) follow a story as it changes, with the entries they rest on. The BLUF was one paragraph a day with no links.

**What it rules out:** deleting stored BLUFs, and a new daily summary across stories without a new decision. Putting the stories' lines on Home was offered and not chosen for now.
