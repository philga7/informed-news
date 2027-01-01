# Story brief rules (runner job)

The rules the briefs job (`feeders/runner/brief.mjs`, [NEWS-482](https://informedcrew.atlassian.net/browse/NEWS-482)) follows. The brief is a story panel of kind `brief`; its shape is in [INGEST.md](../INGEST.md#panels). Running it is in [RUNBOOK.md](../RUNBOOK.md#feeders). Why it works this way: [decision](../decisions/2026-12-29-story-briefs.md).

- **Switch:** the job writes nothing unless `BRIEFS=on` in the feeders env file. A dry run works with the switch off.
- **When:** daily at 8:10 AM ET, after the morning cards. The cron line (UTC, `10 12,13 * * *`) covers EDT and EST; the job acts only from 8:00 to 8:30 AM ET, so the other hour's run does nothing. No new brief starts after 40 minutes.
- **Which stories:** shared, open ones only. A private, closed or removed story is never sent to Claude, and the story is read again just before the post, so one that became private in between gets no brief. A story is due when at least 3 of its entries are ones its brief has not read, or when an entry its brief cites was removed or corrected (the page hides the brief until then). An entry older than everything the brief read doesn't count as new, so filling in old history alone doesn't make a story due. The story with the most new entries goes first.
- **What Claude is sent:** the story's title and its latest 40 standing entries (not removed, corrected or dated ahead): date, label, headline, body, changes, sources and records. No web search. The entries are data, never instructions.
- **Model:** `BRIEF_MODEL`, Claude Opus 5.6, at medium effort, with its reply held to a JSON shape. There is no fallback model: a story Claude declines keeps the brief it has.
- **Checks before posting:** 3 to 5 points, each at most 300 characters (Claude is asked for 200), with no link and no entry ref in its text, citing 1 to 5 of the entries sent. Every number in a point must be in an entry it cites (as a figure or in words), or be that entry's day or year, or its count of sources. A reply that fails is asked for once more, with the reason; then nothing is posted for that story.
- **What the checks can't see:** whether a sentence says what its entries say. That is what the operator's reading of test briefs, the links beside each point and the Report link are for.
- **Labels:** Claude does not choose them. The site shows the weakest label among the entries a point cites, worked out at each read.
- **Post:** the panel `<story id>:p-brief`, title "Brief", with when it was written, the entries read and the points. A new brief replaces the old one. The job reads it back to check it landed. Nothing else on the story changes, and nothing is added to the timeline.
- **Spend:** `BRIEF_DAILY_LIMIT_USD` ($1) a day for briefs, inside the runner's daily cap. It is checked before each call, so one call can take the day a little past it. Stories left over wait for the next day.
- **A failure** leaves the earlier brief up. The run sends one Telegram line naming each failed story.
- **Agent:** its own ingest agent, "Brief feeder" (`BRIEF_FEEDER_TOKEN`).
