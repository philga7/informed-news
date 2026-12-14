# BLUF card rules (runner job)

The rules the BLUF job (`feeders/runner/bluf.mjs`, [NEWS-418](https://informedcrew.atlassian.net/browse/NEWS-418)) follows. It replaces informed-news Bot's "BLUF card for informed-news live" routine. The item's shape is [INGEST.md](../INGEST.md#morning) (a BLUF card carries no `data`). Running it is in [RUNBOOK.md](../RUNBOOK.md#feeders).

- **When:** cron every 10 minutes; the job itself acts only from 6:30 to 7:39 AM ET, daily, and posts once a day.
- **Id:** `bluf:YYYY-MM-DD` (the ET date), `card` `bluf`, `postedAt` with the ET offset, `body` only.
- **Inputs:** the day's Weather, OSINT and Market cards, read back by id (`GET /api/ingest/morning/<id>`, as `<card>:<date>` or the bots' `grok:morning:<card>:<date>`), and the stories whose latest entry is from the last 24 hours (from `GET /api/ingest/story`; it carries each story's latest entry only).
- **Expected cards:** Weather every day; OSINT on weekdays; Market on NYSE trading days (`feeders/lib/nyse.mjs`).
  - Before 7:30 AM ET, if an expected card is missing, the job waits: it posts nothing and exits 0, and the next run tries again.
  - From 7:30 AM ET it goes ahead, using the latest card on file (up to 7 days back) for any still missing, and saying in the prompt that it is from an earlier day.
- **Already posted today** (in its state file, or `bluf:<date>` already on the site): no second post.
- **Writing:** Claude, with no web search, from those inputs only: 3 sentences or fewer, at most 320 characters (about 300), plain text, no links.
- **Checks before posting:** more than 3 sentences, over 320 characters, or a link (`http`, `www.`, or a markdown link) is not posted: one Telegram line, exit 4.
- **Spend:** the runner's daily spend cap counts the BLUF's call too. At the cap the job posts nothing and the cap line says so.
- **Agent:** its own ingest agent, "BLUF feeder" (`BLUF_FEEDER_TOKEN`), matching one agent per feeder.
