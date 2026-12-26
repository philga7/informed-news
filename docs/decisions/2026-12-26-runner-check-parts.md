# What a runner check may add besides entries (NEWS-516)

**Decision:** Phil, Dec 26, 2026, on the four open points of the runner upgrade:

1. **Quiet checks.** A check with no new entries may still update a stored panel, such as an out-of-date figure. New links and artifacts need a new entry in the same check.
2. **Links.** Claude may link to any shared story, at most 2 new links in a check, without asking. The two stories must be connected directly; a shared topic is not enough.
3. **Tags.** Claude never makes up a tag. It uses the story's own, or one already on another shared story.
4. **A bad part.** A bad tag, link, artifact or panel is dropped and logged, and the rest is posted. A bad entry, NOW line or status refuses the whole reply, and so does an entry left with no source or artifact.

The builder's rulings: Claude sends only the panel rows that changed and names the ones to drop, and the runner merges them into the stored panel, so a row is never lost by being left out. A new panel needs a new entry too, and a check with a new entry is asked to add the panels the story lacks (the first dry run, on a hub with no panels, added none). Private stories are never shown to Claude as links, nor their tags.

**Why:** A story moved off Grok Bot's Story Desk should keep its whole dossier current. The limits fall where a mistake is hard to undo: no post takes off a link or an artifact on a story, and a made-up tag breaks Also in.

**What it rules out:** Links posted on a shared topic alone, new tags from the runner, a whole check lost to one bad panel, and closing stories from a check (unchanged, NEWS-417).
