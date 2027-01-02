# EIA official figure rules (feeder)

> **This describes the old site, v0.166.0, which is still live.** Its code left `main` in the restart ([decision](../decisions/2027-01-01-restart-as-a-sitrep-site.md)) and is at [v0.166.0](https://github.com/philga7/informed-news/tree/v0.166.0). Paths such as `mvp/server` and `feeders/` are in that release. Keep the VPS checkout on `v0.166.0` until the switch to the new site: the feeders run from it.

The rules the EIA feeder (`feeders/eia/`, [NEWS-34](https://informedcrew.atlassian.net/browse/NEWS-34), slices 1 and 2) follows. Phil chose the figure, the story (the Iran conflict hub) and the separate panel on Dec 27, 2026 ([decision](../decisions/2026-12-27-official-figures-panel.md)). Running it is in [RUNBOOK.md](../RUNBOOK.md#feeders).

## The figure

- **What:** US commercial crude oil stocks, which leave out the Strategic Petroleum Reserve (EIA series `WCESTUS1`), and the change from the week before.
- **Source:** [ir.eia.gov/wpsr/psw00.csv](https://ir.eia.gov/wpsr/psw00.csv), table 0 of EIA's own [Weekly Petroleum Status Report](https://www.eia.gov/petroleum/supply/weekly/). It needs no key. EIA closes the file from about 9:20 AM ET on release day until the report is out, and answers 403 in that gap, so the feeder runs in the afternoon.
- **When:** normally Wednesdays at 10:30 AM ET, for the week that ended the Friday before; later in a [holiday week](https://www.eia.gov/petroleum/supply/weekly/schedule.php).
- **Terms:** EIA's data is in the public domain, and EIA asks to be named with the publication date ([reuse](https://www.eia.gov/about/copyrights_reuse.php)). The row's `source` does that. EIA's spot prices come from another company, so they are not used.

## The panel

One `figures` panel, id `<story id>:p-official`, titled "Official figures", with one row:

```json
{ "row": "US commercial crude oil stocks", "value": "423.3M barrels, up 0.8M on the week", "source": "EIA, published Dec 23, 2026", "asOf": "2026-12-18", "url": "https://www.eia.gov/petroleum/supply/weekly/", "staleAfterDays": 14 }
```

`asOf` is the Friday the week ended. A change that rounds to 0.0M reads "little changed on the week". `url` is the report's own page, so the source name on the story page opens it ([NEWS-532](https://informedcrew.atlassian.net/browse/NEWS-532)).

- **Only this feeder writes it.** The Claude runner is shown its rows but can't change them, and a story's own Figures panel is untouched.
- **A panel is posted inside its story,** and a story post replaces the story's own fields. So the feeder reads the story, sends every field back as it was, and posts straight after. It posts only when the row changed, about once a week, which keeps small the chance of undoing another agent's post made in that same moment.
- **The story's last writer** (`writtenBy` in the ingest read) becomes the EIA feeder. Who created the story, and so who checks it, does not change.
- **It adds no entry,** no NOW line and no check time. A new weekly number alone is not news on the timeline.
- **A closed story** gets no post.

## When it refuses

Nothing is posted, and one Telegram line is sent, when:

- the file can't be fetched after one retry, is empty, or has other columns;
- it holds fewer than 52 US weeks (about 314 are normal), or lacks the week before the newest;
- either of the last two values is missing, withheld, or outside 100 to 1,000 million barrels;
- the newest week ended more than 17 days ago, so EIA has stopped updating it.

The page keeps the last good row, with its date, and marks it stale once the week ended more than 14 days ago. The next week normally comes out 12 days after a week ends, and a day or two later around most holidays, so a missed report shows within days. A longer holiday delay can show the mark briefly while the feed is fine. The last good reading, with the number of weeks read, is `lastGood` in `eia.json` in the state directory.
