# A stored entry can be given its missing links (NEWS-547)

**Decision:** Phil, Dec 30, 2026: warn the admin on Home, with the entries on Checks, and let an agent add links to an entry stored without any ("Go with this."). It is the one exception to "an entry is fixed once stored" in [INGEST](../INGEST.md).

The builder's rulings: the server takes the links only when the entry has no `http(s)` link and no artifact, and only from an agent. It can be any agent that may post to the story, so a gap can be closed when the first writer is gone. The text, label, dates and tags must match what is stored, and every outlet already named must stay. The entry keeps its writer and arrival time. An entry with no link is still accepted when first posted, because a missing link should not lose the news. The warning covers shared, open stories and the last 14 days, so an old gap nobody will fix does not stay on Home for good. There is no email or push.

**Why:** 48 entries on the Iran story arrived over a week with no source link and nobody noticed. Posting them again under the same ids with links was refused, which left editing the database by hand as the only way to fix them.

**What it rules out:** changing or removing a link once an entry has one, using this route to change anything else about an entry, and refusing new entries because they have no link.
