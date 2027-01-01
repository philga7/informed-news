# News triggers story checks, and CFP and World events leave the site (NEWS-567)

**Decision:** Phil, Jan 1, 2027: the site has no headline feed of its own. When outlets report something about a tracked story, that story is checked early. CFP goes, and so do the World events rows in What's moving. This ends the [CFP feeder](../DECISIONS.md#2026-12-14--cfp-plain-list-from-a-vps-feeder-breaking-dropped-news-416) and the feed set up in [Breaking from direct sources](2026-12-30-breaking-from-direct-sources.md).

What goes, in this change:

- CFP: the Home panel, its count on the trackers line, its time in the header, its Settings switch, the panel on story pages, its search results, its link matching and its feeder. This also settles whether CFP's list may be reused, which [NEWS-567](https://informedcrew.atlassian.net/browse/NEWS-567) asked.
- World events: the feeder, with Claude's headline writing. Its outlet list, Bluesky reading and grouping are taken from the history (`v0.164.0`) by the next step, and so is the CFP feeder's RSS reader.
- The server refuses a new CFP post. Stored items stay in the database, unseen, and can still be read back and removed by their agent, once its token is turned on again (the runbook turns it off at the deploy).

What stays: What's moving, as the stories that changed plus any Breaking item a bot posts; the Earthquakes card; the local embedding model.

What comes next, each on its own ship word:

1. A watcher reads the outlets' posts every 5 minutes and only lists the checks it would move up, for a few days. The outlets' own RSS feeds are its backup when Bluesky is down (Phil, Jan 1, 2027). Google News is not used: its terms rule out robots.
2. It is switched on. An event counts for a story when two outlets report it, it is close in meaning to the story, and at least half its posts hold one of the story's watch words, which the admin edits on the story's Edit page. Limits: 4 hours between early checks of one story, 2 a day for one story, 6 a day in all, and none when the next check is within an hour. An outlet's post never becomes an entry by itself.
3. Big news that fits no story goes to the suggestions list, at most 3 a day.

**Why:** a feed of headlines asks the reader to do the sorting, and it rarely met the stories: on Dec 28, 6 of 271 CFP items were about a tracked one. Updates on followed stories arrived only around 8 to 9 AM and 9 PM ET. In a test on 2,033 real posts, the watcher would have added at most 6 checks a day and moved each one up by about 6.5 hours.

**What it rules out:** a headline feed on the site without a new decision, and deleting the stored CFP items.

**Until the watcher is on,** news about a story nobody tracks is easier to miss.
