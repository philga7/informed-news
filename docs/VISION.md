# Vision

Informed News is one OSINT product in [philga7/informed-news](https://github.com/philga7/informed-news): a niche news and intelligence tool that puts provenance first. This file is the target, and it says what has shipped as of Dec 26, 2026. Binding choices live in [DECISIONS.md](DECISIONS.md). Ordering lives in [ROADMAP.md](ROADMAP.md). What the product does now, in detail, is [PRODUCT_SPEC.md](PRODUCT_SPEC.md).

## Who it is for

The first readers to win are independent analysts, researchers, and specialist writers, including solo macro and risk watchers ([decision](DECISIONS.md#2026-12-26--buyer-wedge-shared-curated-catalog-and-informedcrewcom-focus-news-239)). `informedcrew.com` is a thin umbrella, and `news.informedcrew.com` is its flagship. `informed-flow` stays separate and unlisted while it is dormant.

**One shared catalog.** Stories come from one shared, curated catalog. Readers will be able to suggest a story, and a suggestion joins the catalog only when it is approved; that queue is not built yet. There are no private AI beats per reader unless paying users later ask for them, at a higher tier.

**A living intelligence dossier.** Each story is a dossier that updates in place as new evidence lands: dated entries, each with an evidence label and its links. `informed-news` is the shared hub for public evidence. `informed-brain` is the private hub for synthesis: notes and conclusions belong there, not here. The two stay separate, and nothing attaches `informed-brain` to this site today.

## Glossary

The eight terms used on the site and in the docs ([decision](DECISIONS.md#2026-12-26--glossary-reusable-artifacts-and-the-living-dossier-boundary-news-514)). [STORY_DESK.md](STORY_DESK.md#glossary) carries the same table for the agents that check stories.

| Term | What it means |
|---|---|
| **Story** | One tracked subject: a timeline of entries, a NOW line and a status. Never "situation" |
| **Hub / Branch** | A hub is a story with narrower stories under it. A branch is one of those: a story of its own that belongs to one hub |
| **Entry** | One dated development on a story's timeline, with one evidence label and its links. Never rewritten; a correction is a new entry |
| **Source** | Secondary news reporting that an entry cites, named by its outlet |
| **Artifact** | A primary record: a court filing, ruling, executive order, statute, official report, dataset, transcript or other official document (a treaty, a UN resolution, an agency rule). One artifact can back many entries and stories |
| **Link (`Related`)** | A deliberate pointer from one story to another, with a one-line reason |
| **Tag (`Also in`)** | A topic word on entries. Stories that share a tag are listed under Also in |
| **Panel** | A structured block on a story page, such as fronts, seats, claims, figures, actors or watch |

Each artifact is stored once, whatever stories use it, and attached to entries or to a story directly ([decision](decisions/2026-12-26-artifacts-model.md)). A press release is a source. Entries posted before artifacts existed keep their primary records in their sources.

## Three layers

The shape follows the [Menon Lab stack](https://themenonlab.blog/blog/osint-shadowbroker-crucix-thinkcreate-intel-stack): raw, then scoring, then output. Only the shape is borrowed. No external Crucix, Shadowbroker or IRONSIGHT dashboard is hosted ([decision](decisions/2026-12-23-osint-projects-review.md)).

**Raw.** RSS and topic search (Google News RSS and local SearXNG). The operator's topics drive sources and filtering. The raw layer has no AI. Watcher query expansion, if it is built, is a scoring step on [NEWS-84](https://informedcrew.atlassian.net/browse/NEWS-84), not part of ingest. Signals and Places, below, add official figures and dated events.

**Scoring.** Jev scores stories in triage, and the Filtered view shows what was left out and why. There is no review queue. Today's triage order is [TRIAGE.md](TRIAGE.md): config blocklist, mute and keywords, duplicate grouping (including duplicate-of-already-kept) on the keyword survivors, a Jev headline check, survivor scrape, then a Jev body check. Nothing in that path calls Ollama. Next, matching (catching duplicates, search by meaning, linking an item to a story) runs on local embeddings on the VPS ([NEWS-478](https://informedcrew.atlassian.net/browse/NEWS-478), [decision](decisions/2026-12-18-local-embeddings.md)).

**Output.** Briefs, tracked stories and the Morning cards in the app. Ollama writes Brief verbiage for stories that are shown. Feeders in `feeders/`, run on the VPS and each its own ingest agent, post the Morning cards and the CFP list, and the Claude runner there checks tracked stories ([DECISIONS.md](DECISIONS.md#2026-12-14--site-feeds-move-off-grok-bot-to-feeders-on-the-vps-news-414)). The remaining Story Desk checks move to the runner after it is benchmarked ([NEWS-510](https://informedcrew.atlassian.net/browse/NEWS-510)). Later, Claude Opus writes cited briefs of a story through the same runner (NEWS-478).

## Hosting and data

- **Shell:** a public single-page app on Cloudflare Workers Static Assets at `news.informedcrew.com`.
- **API:** `mvp/server` on the VPS, public at `news-api.informedcrew.com`. Signed out, it returns no topics, counts, stories or claims, except the one story featured on the landing page.
- **Ingest:** tailnet-only (`srv2083376.tail564951.ts.net`). Feeders and bots post there, each with its own token.
- **Data:** Postgres on the VPS holds accounts, stories and entries, Breaking, Morning items, CFP roundups, and artifacts (schema v17). Topics and the Brief are still JSON files on the VPS.
- **Sign-in:** invite-only accounts today. Supabase Auth is planned ([NEWS-424](https://informedcrew.atlassian.net/browse/NEWS-424)), for sign-in only: users and data stay in the VPS Postgres.

The steps are in [RUNBOOK.md](RUNBOOK.md).

## One API and one MCP

One API (`mvp/server`) sits in front of all three layers, and the shell, the feeders and the bots are its clients. One MCP server will sit beside it ([NEWS-509](https://informedcrew.atlassian.net/browse/NEWS-509)). It is read-only: a reader's own AI assistant can read the structured story spine (stories, entries, evidence labels and source links), and sees only what that reader can see on the site. It is not built yet.

## Modules

`npm run dev` runs `mvp/server` and the shell (`apps/web`), which is the only UI. Each module has its own link.

| Module | Where | State |
|---|---|---|
| Dashboard | `/` | Shipped |
| Briefs | `/shell/topics` | Shipped |
| Story Desk | `/shell/stories` | Shipped: tracked developing stories, each with a timeline and what changed since you last looked |
| Signals: official figures on followed stories, each with its source and date | On story pages first | Upcoming ([NEWS-34](https://informedcrew.atlassian.net/browse/NEWS-34)) |
| Places: dated events with a source, list first, map optional | Not settled | Upcoming ([NEWS-35](https://informedcrew.atlassian.net/browse/NEWS-35)) |

Signals and Places get no navigation of their own until they have data. Cross-domain correlation has no ticket. It needs stored history from both.

## Alerts

Telegram stays for pings, and the bots send them. Each ping deep-links to the new entry on the site. The app has no alert tiers of its own and does not grow a second alert system ([decision](decisions/2026-12-23-osint-projects-review.md)).

## UI direction

Phil approved this on Nov 12, 2026, and the dashboard and story pages are built to it. Informed News is an OSINT-style news dashboard: dark and minimalist. The reference sites are [grok.com/dashboard](https://grok.com/dashboard), [cfbtrack.com](https://cfbtrack.com), and [stocknear.com](https://stocknear.com).

The site has to beat the setup Phil started from, which was Telegram pings plus developing stories kept as Grok Bot chats and Pages. It wins on three things:

1. A one-glance overview.
2. Stories that update in place, with a timeline and what changed since you last looked.
3. Visible sources and filters.

The home screen, the story page, the per-tracker new count, CFP, and the morning messages are recorded in [DECISIONS.md](DECISIONS.md).
