# OSINT card rules (runner job)

The rules the OSINT job (`feeders/runner/osint.mjs`, [NEWS-419](https://informedcrew.atlassian.net/browse/NEWS-419)) follows. It replaces the OSINT card step in News Desk Bot's `osint-intel-brief-to-telegram`. The item's shape is [INGEST.md](../INGEST.md#morning), OSINT `data`. Running it is in [RUNBOOK.md](../RUNBOOK.md#feeders).

- **When:** weekdays, about 6:10 AM ET, before the BLUF reads it, with a second try at 6:25 if the first run posted nothing. The cron line (UTC, minutes 10 and 25 of hours 10 and 11) covers EST and EDT; the job acts only from 6:05 to 6:30 AM ET. Weekends: nothing, exit 0 (`--dry-run --any-time` lets a manual dry run through; `--any-time` alone skips only the time window, never the weekend).
- **Id:** `osint:YYYY-MM-DD` (the ET date), `card` `osint`, `postedAt` with the ET offset, `body`, and `data.watch`.
- **Writing:** Claude with web search, limited to the fixed source list below (the search tool's `allowed_domains`, and the list is in the prompt).
  - `body`: one or two sentences, about 120 to 150 characters.
  - `watch`: one Watch line, starting lowercase (the card shows it after "Watch:").
  - No links.
- **Checks before posting:** a body outside 110 to 160 characters, with more than two sentences, or with a link; a Watch line that is missing, over 200 characters, starts with a capital, or starts with "watch" (the card adds "Watch:"). A domain such as `centcom.mil` in the text counts as a link. A reply that fails is asked again once, told only what was wrong (not its own earlier text), if the spend cap still allows; a second miss posts nothing and sends one Telegram line (exit 4).
- **Already posted today** (its state file, or `osint:<date>` or News Desk's `grok:morning:osint:<date>` on the site, even removed): no second post.
- **Spend:** the runner's shared daily cap. At the cap the job posts nothing and the cap line says so.
- **Agent:** its own ingest agent, "OSINT feeder" (`OSINT_FEEDER_TOKEN`).

## The fixed source list

Agreed with Phil on Dec 14, 2026: News Desk's current feeds. It is config, `feeders/osint/sources.json` (bare domains with an optional path, no scheme), not code: change the file to change the list.

| Group | Sources |
|---|---|
| Defense | defenseone.com, breakingdefense.com, thedrive.com/the-war-zone, warontherocks.com, defense.gov, dvidshub.net |
| Geopolitics | csis.org, cfr.org, brookings.edu, thediplomat.com, al-monitor.com, timesofisrael.com |
| Investigations and cyber | bellingcat.com, cisa.gov, krebsonsecurity.com |
| Government | whitehouse.gov, federalreserve.gov |

**Only sites Anthropic's web search can read.** The search tool refuses the whole request (HTTP 400 `invalid_request_error`, "The following domains are not accessible to our user agent: [...]") when the list names a site that blocks Anthropic's crawler, so one such site stops the card every day. Reuters and AP were on the Dec 14 list as two wire services and were dropped on Dec 18 for this reason ([NEWS-474](https://informedcrew.atlassian.net/browse/NEWS-474)); a test keeps them out. Before adding a site, run the job with `--dry-run --any-time`: a blocked site shows in the failure line, which carries Anthropic's message since [NEWS-470](https://informedcrew.atlassian.net/browse/NEWS-470).
