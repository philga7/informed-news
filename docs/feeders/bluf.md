# BLUF card rules (runner job)

The rules the BLUF job (`feeders/runner/bluf.mjs`, [NEWS-418](https://informedcrew.atlassian.net/browse/NEWS-418)) follows. It replaces informed-news Bot's "BLUF card for informed-news live" routine. The item's shape is [INGEST.md](../INGEST.md#morning) (a BLUF card carries no `data`). Running it is in [RUNBOOK.md](../RUNBOOK.md#feeders).

- **When:** cron every 10 minutes; the job itself acts only from 6:30 to 7:59 AM ET, daily, and posts once a day. (The ticket said 7:39; Phil moved the end to 7:59 on Dec 14 so the fallback gets two more tries.)
- **Id:** `bluf:YYYY-MM-DD` (the ET date), `card` `bluf`, `postedAt` with the ET offset, `body` only.
- **Inputs:** the day's Weather, OSINT and Market cards, read back by id (`GET /api/ingest/morning/<id>`, as `<card>:<date>` or the bots' `grok:morning:<card>:<date>`, with corrections `:c1` to `:c3`; the newest unremoved one wins), and the stories whose latest entry is from the last 24 hours (from `GET /api/ingest/story`; it carries each story's latest entry only).
- **Expected cards:** Weather every day; OSINT on weekdays; Market on NYSE trading days (`feeders/lib/nyse.mjs`).
  - Before 7:30 AM ET, if an expected card is missing, the job waits: it posts nothing and exits 0, and the next run tries again.
  - From 7:30 AM ET it goes ahead, using the latest card on file (up to 7 days back) for any still missing, and saying in the prompt that it is from an earlier day.
- **Already posted today** (in its state file, or a `bluf:<date>` on the site, even a removed one): no second post.
- **Fallback tries:** with 10-minute ticks, the 7:30, 7:40 and 7:50 runs use the latest card on file for a missing one, so a failure at 7:30 still leaves two tries.
- **Writing:** Claude, with no web search, from those inputs only: 3 sentences or fewer, at most 320 characters (about 300), plain text, no links.
- **Checks before posting:** an empty reply, more than 3 sentences, over 320 characters, or a link (`http`, `www.`, a bare domain such as `reuters.com`, or a markdown link) is refused. Abbreviations (U.S., Gov., St., vs., months, …) and decimals don't end a sentence.
- **One retry in the same run** ([NEWS-471](https://informedcrew.atlassian.net/browse/NEWS-471)): a refused reply is asked for once more, with the same instructions plus the measured result and why (for example "the BLUF is 362 characters (at most 320)"). Its earlier text is not sent back. Nothing is trimmed or cut to fit: a cut could drop a fact or leave a sentence hanging. No retry when the daily spend cap is reached, or when less than about a minute of the run's 5-minute Claude deadline is left; the reply then counts as refused.
- **A refused reply** (after its retry) is not posted, exit 4, and the next tick in the window tries again. The Telegram line `informed-news bluf failed: <reason>; nothing posted for <day> yet` goes only when the window is ending with nothing posted: on a run that starts at 7:50 AM ET or later (the last scheduled tick), or on a `--any-time` run. Earlier runs write the reason to the log only, so a day that recovers on a later run sends no line. The line still goes at most once a day (`alertedDay` in the state file).
- **A failed Claude call** (Claude down, refused, or timed out) is different: it sends its Telegram line on the first failure, as before, since those usually repeat on every tick.
- **Spend:** the runner's daily spend cap counts the BLUF's calls too, the retry included. At the cap the job posts nothing and the cap line says so.
- **Agent:** its own ingest agent, "BLUF feeder" (`BLUF_FEEDER_TOKEN`), matching one agent per feeder.
