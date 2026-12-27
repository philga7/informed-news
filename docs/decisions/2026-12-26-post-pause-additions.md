# What joins the roadmap after the infrastructure pause (NEWS-478)

**Decision:** Phil, Dec 26, 2026. Five additions queue behind the [infrastructure pause](2026-12-16-infrastructure-pause.md). Orders 4 to 6 in [ROADMAP.md](../ROADMAP.md#current-next) stay as they are, nothing here is built, and each piece starts on Phil's go.

1. **Admin story create and edit, with a one-shot seeder** ([NEWS-522](https://informedcrew.atlassian.net/browse/NEWS-522)). The admin creates and edits a story on the site. A one-shot Claude job on the VPS then does the first setup of its page. The approved "suggest a story" queue comes with it. **The bar is parity:** a seeded page carries everything Grok Bot's Story Desk sets up today, so nothing is lost when setup moves off Grok Bot:
   - the panels, the NOW summary and the baseline entries;
   - each entry's evidence label and sources;
   - tags, links to other stories, and artifacts;
   - the cadence and the watch instructions.
2. **Topic Brief scoring and summaries move into the model split** ([NEWS-478](https://informedcrew.atlassian.net/browse/NEWS-478)). Triage ([NEWS-520](https://informedcrew.atlassian.net/browse/NEWS-520)) and summaries ([NEWS-438](https://informedcrew.atlassian.net/browse/NEWS-438)) stop needing their own TypeSafe and Ollama keys, and the Topics heatmap on Home stays filled through the change.
3. **Sitrep Bar** ([NEWS-523](https://informedcrew.atlassian.net/browse/NEWS-523)) in the NOW header of the story page: the current state in plain English, `Checked <time>`, and a one-click "How we know" drawer with the evidence labels and what was checked.
4. **Opt-in live telemetry** ([NEWS-521](https://informedcrew.atlassian.net/browse/NEWS-521)), inside Signals and Places ([decision](2026-12-26-opt-in-live-telemetry.md)).
5. **Public showcase story pages** ([NEWS-524](https://informedcrew.atlassian.net/browse/NEWS-524), [decision](2026-12-26-public-showcase-story-pages.md)).

**Why:** Setting up a story still depends on Grok Bot, and the Brief on two extra model keys. The Sitrep Bar and the open pages show a new reader what a story is worth in one look.

**To settle before building:**

- **Watch instructions have no field.** A story in [INGEST.md](../INGEST.md#story) has a `cadence` and a `watch` panel, but nowhere to keep instructions for the checker.
- **What replaces Jev.** The [model split](2026-12-18-local-embeddings.md) covers matching and cited briefs of a story. It does not say what judges a headline's quality and relevance.
- **What was checked.** A check stores when it ran, not what it searched, so the drawer needs that recorded first.

**What it rules out:** Starting any of these before Phil lifts the pause, retiring Grok Bot's setup before the seeder matches it, and turning off a TypeSafe or Ollama key while the heatmap still depends on it.

**Changes when built:** [NEWS-438](https://informedcrew.atlassian.net/browse/NEWS-438) already moves the summaries and Full story to Claude, but keeps Ollama as the fallback and leaves triage on TypeSafe. The cutover ends both. Until then, today's triage and summaries stand.
