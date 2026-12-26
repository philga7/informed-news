# Borrow from the OSINT projects, host none of them (NEWS-239)

**Decision:** Phil, Dec 23, 2026, on the review of Crucix, Shadowbroker, IRONSIGHT and God's Eye View ([write-up](https://claude.ai/artifact/7qpQ9ay5zGKB3dXWFrnNEH)):

1. **Code reuse.** Small pieces of MIT code (IRONSIGHT, God's Eye View) may be reused when the ticket names them and the license notice is kept. AGPL code (Crucix, Shadowbroker) is never copied, and neither are models, icons, bundled data or wording from any of the four.
2. **No sidecars.** None of the four is hosted beside Informed News. Small feeders of our own in `feeders/` do the work ([NEWS-34](https://informedcrew.atlassian.net/browse/NEWS-34), [NEWS-35](https://informedcrew.atlassian.net/browse/NEWS-35)).
3. **Read-only access for other tools.** A link in both directions means other tools can read from Informed News ([NEWS-509](https://informedcrew.atlassian.net/browse/NEWS-509)), not that it hosts or restyles theirs.
4. **No alert tiers.** The names FLASH, PRIORITY and ROUTINE are not used, and VISION no longer describes the app scoring them.

**Why:** Story pages already have a Figures panel that a small feeder can post to, so no sidecar or new page is needed. In the projects reviewed, a failed feed can look healthy and some items carry no link to cite. Offering a modified AGPL project over a network would mean publishing that version's source.

**What it rules out:** Running any of the four as a service, copying AGPL code, reusing MIT code that the ticket does not name, and Crucix's tier names.

**Replaces:** the Nov 16 "study only" rule for God's Eye View, and, in [DECISIONS.md](../DECISIONS.md), the part of the 2026-10-23 entry "One API, one MCP, and bot reachability is open" that has the app score FLASH, PRIORITY and ROUTINE. The rest of that entry stands. The build order is in [ROADMAP.md](../ROADMAP.md#current-next).
