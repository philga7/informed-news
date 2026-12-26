# One stored artifact per link, attached to entries and stories (NEWS-515)

**Decision:** Phil, Dec 26, 2026, on the five open points of the Artifacts model:

1. **Fields and types.** Required: type, title, issuing body and link. Optional: date and reference number. Eight types: filing, ruling, executive order, statute, report, dataset, transcript, and document (treaties, UN resolutions, agency rules). A press release stays a source.
2. **Identity and edits.** One artifact per link. An agent that posts a stored link is pointed to the stored artifact. Only the agent that first posted an artifact can correct or remove it, and the change shows on every story that uses it.
3. **Attachment.** To an entry, or to a story directly. Stored entries can't be changed, so direct attachment is how existing stories get artifacts.
4. **Artifacts and sources.** An artifact on an entry replaces its `sources` link. An entry needs at least one artifact or source. Old entries are not converted.
5. **Story page.** The rail lists artifacts just above Sources, newest record first, five before "Show all". On the timeline they come before news sources. A hub lists only its own.

The "at least one artifact or source" rule is a house rule in [STORY_DESK.md](../STORY_DESK.md#artifacts), as the 1 to 5 sources rule is. The server does not refuse an entry with neither, so existing posts behave as before.

**Why:** A record such as a statute backs many stories. Stored once, a wrong title is fixed in one place, and a reader can tell the record from reporting about it.

**What it rules out:** A copy of an artifact per story, agents editing each other's artifacts, an artifact that says which other stories use it, converting old source links, rolling a branch's artifacts up to its hub, and an empty Artifacts section. Archive copies of links stay with [NEWS-31](https://informedcrew.atlassian.net/browse/NEWS-31), and the runner sending artifacts with [NEWS-516](https://informedcrew.atlassian.net/browse/NEWS-516).

**Adds to:** the NEWS-514 entry of the same day in [DECISIONS.md](../DECISIONS.md), which made Artifact a term and the model many-to-many.
