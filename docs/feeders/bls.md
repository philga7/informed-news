# BLS official figure rules (feeder)

> **This describes the old site, v0.166.0, which is still live.** Its code left `main` in the restart ([decision](../decisions/2027-01-01-restart-as-a-sitrep-site.md)) and is at [v0.166.0](https://github.com/philga7/informed-news/tree/v0.166.0). Paths such as `mvp/server` and `feeders/` are in that release. Keep the VPS checkout on `v0.166.0` until the switch to the new site: the feeders run from it.

The rules the BLS feeder (`feeders/bls/`, [NEWS-541](https://informedcrew.atlassian.net/browse/NEWS-541)) follows. Phil chose the figure and the story (the Fed story) on Dec 29, 2026 ([decision](../decisions/2026-12-29-inflation-on-the-fed-story.md)). Running it is in [RUNBOOK.md](../RUNBOOK.md#feeders).

## The figure

- **What:** the 12-month change in the Consumer Price Index for all urban consumers, for all items (`CUUR0000SA0`) and without food and energy (`CUUR0000SA0L1E`). Both are the not seasonally adjusted US indexes, which BLS's own 12-month changes come from. The feeder works the change out from the two published index levels and rounds to one decimal, as BLS does.
- **Source:** the [BLS Public Data API](https://www.bls.gov/developers/), version 1. It needs no key and allows 25 requests a day from one address. A run makes two, and up to four when it has to retry.
- **When:** monthly at 8:30 AM ET, about two weeks after the month ends ([schedule](https://www.bls.gov/schedule/news_release/cpi.htm)).
- **Terms:** BLS's [API terms](https://www.bls.gov/developers/termsOfService.htm) ask for the date the data was retrieved and a set sentence saying BLS can't vouch for it after that. The row's `source` holds the date and its `note` the sentence. Don't shorten it.

## The panel

One `figures` panel, id `<story id>:p-official`, titled "Official figures", with one row:

```json
{ "row": "US consumer prices (CPI)", "value": "up 3.7% in 12 months, core up 2.9%", "source": "BLS.gov, retrieved Dec 29, 2026", "asOf": "2026-11-30", "url": "https://www.bls.gov/news.release/cpi.htm", "staleAfterDays": 50, "note": "Core leaves out food and energy. BLS.gov cannot vouch for the data or analyses derived from these data after the data have been retrieved from BLS.gov." }
```

`asOf` is the last day of the month covered. The retrieval date is the day the feeder first read these numbers: a later run that finds the same numbers posts nothing.

How it posts is the same as the EIA feeder, from the shared `feeders/lib/official.mjs`: only this feeder writes the panel, every other field of the story is sent back as it was, nothing goes on the timeline, and a closed story gets no post ([eia.md](eia.md#the-panel)). A story has one Official figures panel with one feeder, so don't point this feeder and the EIA feeder at the same story.

## When it refuses

Nothing is posted, and one Telegram line is sent, when:

- BLS can't be reached after one retry, or refuses the request (the line gives BLS's reason, such as its daily limit);
- either series is missing, or the two end in different months;
- the newest month, or the same month a year before, has no value. BLS never collected most prices for October 2025, so there was no 12-month change for October 2026;
- an index is outside 250 to 1,000, or a change is outside -5% to 20%;
- the newest month ended more than 50 days ago. The longest normal gap is 45 days.

The page keeps the last good row, with its date, and marks it stale after the same 50 days. The last good reading is `lastGood` in `bls.json` in the state directory.
