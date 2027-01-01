# Places rules (feeder)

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
- **"Checked with USGS" is the feeder's own run report,** kept per story ([NEWS-562](https://informedcrew.atlassian.net/browse/NEWS-562)). The report lists only the stories whose page holds that list, so a post that failed never reads as a check. When no page holds it, no reading is reported. See [Feed reports](../INGEST.md#feed-reports).
- **It posts nothing else:** no entry, NOW line, check time or Breaking item. As with the [EIA figure](eia.md#the-panel), the story's other fields are sent back as they were read, and its last writer becomes this feeder.
- **A closed story's** card is kept up but not shown, so it is right if the story reopens.

## One quake, one row

Only [World events](world.md) puts a quake on Home. When the card lists the same quake, by any of USGS's ids for it, the story page leaves the USGS row out of Breaking about this story. An outlets' own row about the quake can still be matched to the story. The Claude runner adds an entry only when a quake changed the story ([STORY_DESK.md](../STORY_DESK.md)).

## When one story can't be updated

A story in `areas.mjs` that is not there, removed or private to another agent, or whose post the site refuses (409), is left out and the other cards are still updated. The run then fails, and, when it gets to the end, its one failure line names every story left out. If the site stops answering on the way, the line gives only that. A run that keeps failing for a story left out also sends no new Telegram line when something else breaks; the Feeds box shows the newest reason. The exit code is 2 when a story could not be read, and 1 when posts were only refused. The card of a story left out keeps its older check time.

## When it refuses

Nothing is posted, every card keeps its last list, and the first failure in a row sends one Telegram line, when:

- the list can't be fetched after one retry;
- it holds fewer than 200 quakes worldwide (about 490 are normal), or not as many as it says;
- USGS made it more than an hour ago, or it doesn't say when;
- a record lacks its size, time, position, type, status or USGS page.
