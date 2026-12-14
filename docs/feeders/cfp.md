# CFP plain list (feeder)

The rules the CFP feeder (`feeders/cfp/`, [NEWS-416](https://informedcrew.atlassian.net/browse/NEWS-416)) follows. The item's shape is [INGEST.md](../INGEST.md#cfp_item). Running it is in [RUNBOOK.md](../RUNBOOK.md#feeders). Decided by Phil on Dec 14, 2026 ([DECISIONS.md](../DECISIONS.md#2026-12-14--cfp-plain-list-from-a-vps-feeder-breaking-dropped-news-416)).

- **Source:** the Citizen Free Press RSS feed, `https://citizenfreepress.com/feed/`, every 15 minutes.
- **One `cfp_item` per new feed item:** `title` (entities decoded), `url` (the item's link), `roundupAt` (its publish time, with the ET offset) and `sourceName` "Citizen Free Press". No `topic`, no `status`, and no footer (`cfp_day_note`). Topic tags and confirmed/working labels can come later if Phil wants them.
- **Stable ids** from the RSS guid: `cfp:<post number>` (the guid is `https://citizenfreepress.com/?p=825603`, so the id is `cfp:825603`). A guid with no post number gets `cfp:g-` and 16 hex characters of its SHA-256. A re-post is `unchanged` (200), never a duplicate.
- **Seen list:** the feeder keeps the ids it has posted in its state file (`cfp.json`). It keeps the newest 5,000. The feeder needs `FEEDERS_STATE_DIR` and exits 2 without it. An item already seen is skipped. A 200 `unchanged` counts as seen, and so does a 409, which is left as is.
- **First run:** the feed holds about 1,900 items, back to 2021. With no seen list yet, only the items from the last 24 hours post, and every older item is marked seen without posting. That first run also sets a floor (`since` in the state file): no item published before it is ever posted, so a short or cached feed followed by the full one can't bring the archive back. A body cut off partway (no closing `</channel></rss>`) is a failure.
- **Batches:** more than 100 new items go in batches of 100 (the ingest limit).
- **Bad items:** an item that breaks the ingest rules (no title, a link that isn't http or https) is logged, marked seen and skipped, so it can't block the items after it.
- **Failure:** a feed that can't be fetched after one retry, a page that isn't RSS or has no readable items (such as a challenge page), or a post the site refuses, sends one Telegram line and exits non-zero. Nothing is marked seen by a failed run, so the next run tries again.
- **Breaking** items are not part of this feeder (Phil's default, Dec 14, 2026).
- The CFP block on Home shows the items newest first.
