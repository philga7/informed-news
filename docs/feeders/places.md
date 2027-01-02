# Places rules (feeder)

> **This describes the old site, v0.166.0, which is still live.** Its code left `main` in the restart ([decision](../decisions/2027-01-01-restart-as-a-sitrep-site.md)) and is at [v0.166.0](https://github.com/philga7/informed-news/tree/v0.166.0). Paths such as `mvp/server` and `feeders/` are in that release. Keep the VPS checkout on `v0.166.0` until the switch to the new site: the feeders run from it.

The rules the Places feeder (`feeders/places/`, [NEWS-556](https://informedcrew.atlassian.net/browse/NEWS-556)) follows. Phil chose the card, the story, the area and the size on Dec 30, 2026 ([decision](../decisions/2026-12-30-earthquakes-card.md)). Running it is in [RUNBOOK.md](../RUNBOOK.md#feeders).

## The list

- **Source:** USGS's own list of [earthquakes of 4.5 or more in the past 30 days](https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_month.geojson), read every 30 minutes. It needs no key, and no AI is used.
- **Area:** each story's box is a few numbers in `feeders/places/areas.mjs`. A story with none gets no card. The first is Iran and the Strait of Hormuz: latitude 24 to 40, longitude 44 to 64. A box can't cross the 180° line.
- **Terms:** most USGS information is in the public domain, and USGS asks for credit ([terms](https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits)). Each row names and links USGS.

## The card

One `quakes` panel, id `<story id>:p-quakes`, titled "Earthquakes · <area>". Its shape is in [INGEST.md](../INGEST.md#panels).

- **USGS's words only.** The place, the size and the time are USGS's. A reading no one has checked yet is marked, and `type` is sent only when USGS doesn't call it an earthquake. Nothing here says what caused a quake.
- **It follows USGS.** The whole list is worked out again on each run, so a revised size, a withdrawn quake or one past 30 days changes the card. It posts only when the list changed.
- **At most 100 rows,** the newest. `total` still counts the rest.
- **"Checked with USGS" is the feeder's own run report.** It reports a reading only once the page holds that list, so a post that failed never reads as a check.
- **It posts nothing else:** no entry, NOW line, check time or Breaking item. As with the [EIA figure](eia.md#the-panel), the story's other fields are sent back as they were read, and its last writer becomes this feeder.
- **A closed story's** card is kept up but not shown, so it is right if the story reopens.

The Claude runner adds an entry only when a quake changed the story ([STORY_DESK.md](../STORY_DESK.md)).

## When it refuses

Nothing is posted, the card keeps its last list, and the first failure in a row sends one Telegram line, when:

- the list can't be fetched after one retry;
- it holds fewer than 200 quakes worldwide (about 490 are normal), or not as many as it says;
- USGS made it more than an hour ago, or it doesn't say when;
- a record lacks its size, time, position, type, status or USGS page.
