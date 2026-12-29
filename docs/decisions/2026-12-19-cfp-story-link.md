# A CFP item may name its story (NEWS-442)

*Replaced in part on Dec 27, 2026: the site may now match items to stories itself ([matching and search by meaning](2026-12-27-matching-and-search-by-meaning.md)). That works on live since Dec 28, 2026, so the feeder's own matching (NEWS-490) is removed. The rest stands.*

**Decision:** Phil, Dec 19, 2026 (the grill). The points marked *provisional* were built this way in PR #495 and are still open for Phil. A `cfp_item` takes an optional `storyId`, as a `breaking` item does. The change is additive: a nullable `story_id` column on the CFP items table (schema v14), and the story rail's associations gain a `cfp` list beside `breaking`.

- **Contract.** The story must exist, with the same refusal Breaking gives for an unknown story. A private story of another agent answers as missing, and a new item on a removed story is refused, as for Breaking. The feeder matches only open, shared, unremoved stories (NEWS-490); the site accepts any existing story the writer may see that is not removed, with Breaking's refusals. *Provisional:* refusing a removed story.
- **Fixed once stored.** Unchanged. The same post is `unchanged`; a different `storyId` is a 409. Existing rows stay null, with no back-fill.
- **Read.** A story's rail returns its CFP items newest first by `roundupAt`. Private, hidden and removed-story rules are Breaking's: another user's private story shows none unless admin, and a story the reader hid shows none. A removed item stays in its place as a removal stub (`removed: { text }`), as on Home. *Provisional:* the stub is shown to every viewer and carries no `roundupAt`; the rail returns up to 100 items with no time window; the Home CFP block applies no story filters to linked items.
- **No hub roll-up.** A hub returns only items whose `storyId` is the hub itself.
- **Home.** The Home CFP block is unchanged: its rows carry no story link. CFP is a shared feed, so an item linked to a private or hidden story still shows on Home (its row carries no story id); only the story page, the ingest read-back and soft remove apply the story's privacy.

**Why:** The story page can then show what CFP says about the story, the way it shows Breaking. Three tickets keep it small: this server half, the shell panel (NEWS-489) and the feeder's matching (NEWS-490).

**What it rules out:** A back-fill of old items. A roll-up of branch items into a hub. Matching inside the site. Any change to Breaking. A story link on the Home CFP rows.
