# Vision

> **Restarted on Jan 1, 2027.** Informed News becomes a sitrep site: each tracked story is a page that opens with one large visual, with the detail folded ([decision](decisions/2027-01-01-restart-as-a-sitrep-site.md)). Who it is for, the glossary, the evidence labels and "What it does not do" still hold. The layers, hosting, API, modules and UI direction below describe the old site, v0.166.0, which stays live until the switch.

Informed News is one OSINT product in [philga7/informed-news](https://github.com/philga7/informed-news): a living intelligence dossier on the stories it tracks, kept as a shared public record that puts provenance first. This file is the target, and it says what has shipped as of Dec 26, 2026. Binding choices live in [DECISIONS.md](DECISIONS.md). Ordering lives in [ROADMAP.md](ROADMAP.md). What the product does now, in detail, is [PRODUCT_SPEC.md](PRODUCT_SPEC.md).

## Who it is for

The first readers to win are independent analysts, researchers, and specialist writers, including solo macro and risk watchers ([decision](DECISIONS.md#2026-12-26--buyer-wedge-shared-curated-catalog-and-informedcrewcom-focus-news-239)). `informedcrew.com` is a thin umbrella, and Informed News, at `news.informedcrew.com`, is its flagship ([decision](decisions/2026-12-26-flagship-dossier-and-role-split.md)). `informed-flow` stays separate and unlisted while it is dormant.

**One shared catalog.** Stories come from one shared, curated catalog. Readers will be able to suggest a story, and a suggestion joins the catalog only when it is approved; that queue is not built yet. There are no private AI beats per reader unless paying users later ask for them, at a higher tier.

**A living intelligence dossier.** Each story is a dossier that updates in place as new evidence lands: dated entries, each with an evidence label and its links.

**One job each.** Three tools stay apart:

- **`informed-news`** is the shared hub for public evidence. It holds the record, and the reusable artifacts that many entries and stories can share.
- **`informed-brain`** is the private hub for synthesis: notes and conclusions belong there, not here. It can read the shared record through the read-only MCP access ([NEWS-509](https://informedcrew.atlassian.net/browse/NEWS-509)) with an access key. Nothing attaches it to this site today.
- **The Telegram bots** are personal push alerts.

**Open to look, login to work.** Some story pages will open without a login: a showcase view that updates live, with clean link previews and RSS. Tracking several stories, alerts, the full panels and MCP stay behind a login or a paid plan ([decision](decisions/2026-12-26-public-showcase-story-pages.md)). This is not built yet. Today a signed-out reader sees the landing page with one featured story.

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

**Raw.** What the feeders and bots post: official figures, dated events and Breaking items, each with its source. The site itself fetches no news feeds or searches, and has no AI of its own ([NEWS-572](https://informedcrew.atlassian.net/browse/NEWS-572)). Signals and Places, below, add official figures and dated events.

**Scoring.** Matching only: catching duplicates, search by meaning and linking an item to a story run on local embeddings on the VPS ([NEWS-478](https://informedcrew.atlassian.net/browse/NEWS-478), [decision](decisions/2026-12-18-local-embeddings.md)). No model scores stories for topics ([decision](decisions/2027-01-01-topic-scoring-not-replaced.md)), and there is no review queue. A topic holds the stories the admin adds to it.

**Output.** Tracked stories, their briefs and the Morning cards in the app. Feeders in `feeders/`, run on the VPS and each its own ingest agent, post the Morning cards and the official figures, and the Claude runner there checks tracked stories ([DECISIONS.md](DECISIONS.md#2026-12-14--site-feeds-move-off-grok-bot-to-feeders-on-the-vps-news-414)). Its checks can post entries, tags, links, artifacts and panels ([NEWS-516](https://informedcrew.atlassian.net/browse/NEWS-516)), so the remaining Story Desk checks can move to it. Setting up a new story still happens in Grok Bot's Story Desk, until a seeder on the VPS matches it. Claude Opus writes cited briefs of a story through the same runner (NEWS-478). Anthropic is the only paid AI provider, and topic stories get no AI summary ([decision](decisions/2027-01-01-no-topic-summaries.md)).

## Hosting and data

- **Shell:** a public single-page app on Cloudflare Workers Static Assets at `news.informedcrew.com`.
- **API:** `mvp/server` on the VPS, public at `news-api.informedcrew.com`. Signed out, it returns no topics, counts, stories or claims, except the one story featured on the landing page.
- **Ingest:** tailnet-only (`srv2083376.tail564951.ts.net`). Feeders and bots post there, each with its own token.
- **Data:** Postgres on the VPS holds accounts, stories and entries, Breaking, Morning items, and artifacts (schema v17). Topics and the Brief are still JSON files on the VPS.
- **Sign-in:** invite-only accounts today. Supabase Auth is planned ([NEWS-424](https://informedcrew.atlassian.net/browse/NEWS-424)), for sign-in only: users and data stay in the VPS Postgres.

The steps are in [RUNBOOK.md](RUNBOOK.md).

## One API and one MCP

One API (`mvp/server`) sits in front of all three layers, and the shell, the feeders and the bots are its clients. One MCP address, `/mcp`, is part of it ([NEWS-509](https://informedcrew.atlassian.net/browse/NEWS-509)). It is read-only: a reader's own AI assistant can read the structured story spine (stories, entries, evidence labels and source links), and sees only shared stories, never a private one. Claude's own apps connect by a sign-in ([NEWS-545](https://informedcrew.atlassian.net/browse/NEWS-545)) and other tools by an access key, for the operator's account only for now.

## Modules

`npm run dev` runs `mvp/server` and the shell (`apps/web`), which is the only UI. Each module has its own link.

| Module | Where | State |
|---|---|---|
| Dashboard | `/` | Shipped |
| Briefs | `/shell/topics` | Shipped |
| Story Desk | `/shell/stories` | Shipped: tracked developing stories, each with a timeline and what changed since you last looked |
| Signals: official figures on followed stories, each with its source and date | On story pages first | First figure built, for one story ([NEWS-34](https://informedcrew.atlassian.net/browse/NEWS-34)) |
| Places: dated events with a source, list first, map optional | On story pages first | First list built, earthquakes on one story ([NEWS-35](https://informedcrew.atlassian.net/browse/NEWS-35)) |

Signals and Places get no navigation of their own until they have data. Later, a story about a place or a theater can opt in to live telemetry from public feeds, limited to its area ([decision](decisions/2026-12-26-opt-in-live-telemetry.md)). Cross-domain correlation has no ticket. It needs stored history from both.

## Alerts

Telegram stays for pings, and the bots send them. Each ping deep-links to the new entry on the site. The app has no alert tiers of its own and does not grow a second alert system ([decision](decisions/2026-12-23-osint-projects-review.md)).

## What it does not do

- **No unchecked social posts in a timeline.** X and Bluesky posts are never streamed into a story. A post counts only as the source of a written entry, with its label and link.
- **No simulated event animations.** The site shows what was recorded, with its source and time.
- **No private AI beats per reader**, unless paying readers ask for them at a higher tier.
- **No alert tiers**, and no hosted third-party dashboards.

The first two are in [this decision](decisions/2026-12-26-no-unchecked-posts-or-simulated-events.md). The other two are explained above.

## UI direction

Phil approved this on Nov 12, 2026, and the dashboard and story pages are built to it. Informed News is an OSINT-style news dashboard: dark and minimalist. The reference sites are [grok.com/dashboard](https://grok.com/dashboard), [cfbtrack.com](https://cfbtrack.com), and [stocknear.com](https://stocknear.com).

The site has to beat the setup Phil started from, which was Telegram pings plus developing stories kept as Grok Bot chats and Pages. It wins on three things:

1. A one-glance overview.
2. Stories that update in place, with a timeline and what changed since you last looked.
3. Visible sources and filters.

The story page's NOW box opens with a Sitrep Bar: the current state in plain English, when it was last checked, and a "How we know" drawer ([decision](decisions/2026-12-30-sitrep-bar.md)).

The home screen, the story page, the per-tracker new count, and the morning messages are recorded in [DECISIONS.md](DECISIONS.md).
