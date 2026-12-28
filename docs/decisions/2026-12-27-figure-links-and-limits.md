# Only feeders link a figure to its source (NEWS-532)

**Decision:** Phil, Dec 27, 2026, on slice 2 of Signals:

- A figure row can carry a link to the page it comes from, and its own freshness limit in days. Both are optional, and a figure without a limit is still marked stale after 30 days.
- Only the feeders set them. The Claude runner is not shown a figure's link or limit, and drops any that a check sends. When it changes the value, source or date of a linked figure, the link comes off.
- EIA's crude stocks figure links to the Weekly Petroleum Status Report and is stale after 14 days.

**Why:** A feeder's link is always the official page, while a link chosen during a story check could be to the wrong one. EIA publishes weekly, so a 30-day limit hid a stopped feed for weeks.

**What it rules out:** A check adding a link it found, even to a source the story already cites, and one freshness limit for every figure.

**Limits:** The site can't tell a feeder from another agent, so for agents other than the Claude runner this is a rule in [INGEST.md](../INGEST.md#panels), not a check. A holiday that delays EIA's report by more than two days can show the stale mark while the feed is fine.
