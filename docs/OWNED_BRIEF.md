# Owned brief (shell ↔ mvp/server)

Informed News serves the shell from **our** brief API by default — not `https://kite.kagi.com` (CC BY-NC).

## Topic Brief (default story path)

The Brief is the **topic-driven Brief** ([Epic L](https://informedcrew.atlassian.net/browse/NEWS-84)): your topics (`/topics`) → search (Google News RSS + SearXNG) → triage (keyword/mute → dedupe → Jev headline → scrape → Jev body) → Brief by topic (top 3 per topic, Ollama summaries for shown stories) → full stories (tap to expand). Stories triage drops are visible on `/filtered`. A non-empty article store makes the Brief's stories come from **triage's kept stories, grouped by your desired topics** ([NEWS-88](https://informedcrew.atlassian.net/browse/NEWS-88)) — there is no review queue and no Accept / Track step. Sections, summaries, seen stories, and the refresh timer / Refresh button are covered in **[BRIEF.md](BRIEF.md)**. The earlier story desk and claims desk were removed in [NEWS-563](https://informedcrew.atlassian.net/browse/NEWS-563).

## Default path

1. `npm run dev` starts `mvp/server` (:3001) and the shell (:5173).
2. The shell's Vite dev server proxies `/api` to `http://localhost:3001` (override with `DEV_API_BASE`).
3. Routes on the server. All need a session ([NEWS-365](https://informedcrew.atlassian.net/browse/NEWS-365)): signed out each answers `401`, except `GET /api/brief/overview`, which then answers only `{ ok, version, signedIn: false }`:

| Method | Path | Role |
|--------|------|------|
| GET | `/api/batches/latest` | Live batch metadata |
| GET | `/api/batches/:batchId` | Same for `owned-latest` |
| GET | `/api/batches/:batchId/categories` | The single **Brief** category |
| GET | `/api/batches/:batchId/categories/:categoryId/stories` | Topic Brief stories (all visible, Brief order) |
| GET | `/api/brief/overview` | Topic sections, More split, quiet topics, refresh status ([NEWS-88](https://informedcrew.atlassian.net/browse/NEWS-88)) |
| GET | `/api/categories/metadata` | Kite category metadata: the single core **Brief** category |
| GET | `/api/chaos/history` | Always `[]` (no chaos index on the owned brief; `/api/batches/:batchId/chaos` stays 404 = "not available") |

Batch id is always `owned-latest`. Category slug `world` (named **Brief**) / UUID `00000000-0000-4000-8000-000000000001` (matches Kite’s default `/world/latest` route). Session routes the Brief also calls: `POST /api/brief/seen`, `POST /api/brief/stories/:articleId/summary`, `POST /api/brief/stories/:articleId/full`, `POST /api/fetch` (Refresh) — see [MVP_API_COMPAT.md](MVP_API_COMPAT.md).

## Source data

- Prefer articles in `mvp/data/articles.json` (CFP; curated RSS from `radar-sources.json`; topic search rows; legacy xcancel rows if any remain).
- If the store is **empty**, the adapter returns a single **fixture** story so Brief still loads (first-run / smoke).
- If the store has articles, the Brief is the **topic Brief**: triage kept stories (`mvp/data/triage.json`) composed by `mvp/server/src/services/topicBrief.ts` and mapped by `topicBriefToKiteStories` in `briefAdapter.ts`, with AI summaries from `mvp/data/brief-summaries.json` ([BRIEF.md](BRIEF.md)). No kept stories → no stories, not the fixture.
- Topic Brief full stories are separately cached by kept article id in `mvp/data/brief-full-stories.json`. A hydrated `ok` record adds rich fields to the story response; missing, unavailable, and failed records remain explicit glue state for Kite's on-demand control.
- The fixture path in `briefAdapter.ts` still groups by `clusterId` and takes its extra sections from `ownedBriefFixtureEnrichments`.

### Global mute (NEWS-60)

Mute is a global veto on what shows on the Brief.

| Action | Store | Effect |
|--------|-------|--------|
| **Add mute** (`POST /api/brief/mutes`) | `mvp/data/mute-rules.json` | Keyword (+ optional source) rule; case-insensitive substring match on headline/title text; optional `source` also matches publisher domain/name. |
| **Remove mute** (`DELETE /api/brief/mutes/:id`) | same | Drops one rule by id. |

**Rule shape:** `{ id, keyword, source: string \| null, createdAt }`. Duplicate keywords with different sources are allowed.

**Match:** A cluster is muted when **any** member article matches a rule (keyword in title/text; when `source` is set on the rule, source must also match).

**Brief:** the topic Brief re-checks mute rules (and undesired topics) every time it is read, so a new rule hides matching kept stories at once. The fixture path (`ownedBriefFixture`) shows nothing when a rule matches the sample cluster.

Session CRUD: `GET /api/brief/mutes`, `POST /api/brief/mutes` `{ keyword, source? }`, `DELETE /api/brief/mutes/:id`. See [MVP_API_COMPAT.md](MVP_API_COMPAT.md).

### Manual Brief seed (NEWS-66, NEWS-98)

Operators can add a story by hand, and it shows on the topic Brief like a triaged story ([NEWS-98](https://informedcrew.atlassian.net/browse/NEWS-98)). Full behavior: [BRIEF.md](BRIEF.md#added-stories-seeds).

1. **UI:** Brief header or empty-state **Add story** → modal (title, one desired **Topic**, and at least one URL required; note optional) → `POST /api/brief/seed` from the shell (`apps/web/src/lib/brief/briefClient.ts`). Session required (log in on `/shell/sign-in` or `/shell/topics`). The server's `400` / `409` message is shown in the form.
2. **API:** `POST /api/brief/seed` with body `{ title: string; topicId: string; urls: string[]; note?: string }` → `{ ok: true, articleId, clusterId, topicId }`. `400` on a missing title / topic / URL, a topic that isn't desired, or non-http(s) URLs; `409` when a mute rule or undesired topic would hide it, or it duplicates a story kept in the 48 h window. See [MVP_API_COMPAT.md](MVP_API_COMPAT.md).
3. **Persistence:** The article is stored in `mvp/data/articles.json` as `sourceKind: 'manual'`. Identity: `canonicalUrl = manual://seed/{uuid}` → article `id`; `clusterId = id`. URLs become `citations[]`; the first also sets `publisherUrl` and is scraped once (8 s timeout) for `bodyText` only; on a failed scrape `bodyText` stays null (`bodyStatus: 'not_applicable'`). Operator note → `snippet`.
4. **On the topic Brief:** the seed also gets a kept triage record (`stage: 'manual'`, the chosen topic, no significance) in `triage.json`, so compose, summaries, full stories, seen, and retention treat it like any kept story. It is pinned first in its topic section and the Kite story carries `informed_added_by_you: true` (**Added by you** badge). Triage never re-scores it.
5. **Remove:** an expanded seed card's **Remove** → `POST /api/brief/stories/:articleId/remove` deletes its triage record (and those of stories triage dropped as its duplicates, which are re-triaged next refresh); the article row stays in `articles.json`.

Seeds saved before NEWS-98 have no topic or triage record and stay out of the topic Brief (no migration).

## Removed: story desk and claims desk

Before Epic L the Brief was a review flow: Radar (`/radar`) listed fresh headlines, the operator **Accepted** story clusters and claims onto the Brief and **Tracked** developing ones. [NEWS-88](https://informedcrew.atlassian.net/browse/NEWS-88) and [NEWS-91](https://informedcrew.atlassian.net/browse/NEWS-91) took that flow out of the product, and [NEWS-563](https://informedcrew.atlassian.net/browse/NEWS-563) removed its server code: the Radar, claims, accept, track, membership, classify and enrich routes, and their services and stores. Git history keeps the code.

- **Data files:** the server no longer reads or writes `cluster-enrichments.json`, `brief-membership.json`, `tracked-stories.json`, `claims.json`, `evidence-links.json`, `claim-membership.json`, `tracked-claims.json`, `claim-review-queue.json`, `claim-extract-processed.json` or `claim-enrichments.json`. It does not delete them: a data directory that has them keeps them until someone removes them by hand.
- **Honesty invariant (still binding):** status + evidence only, no Verified badges or verdicts ([CLAIMS_DISCERNMENT.md](CLAIMS_DISCERNMENT.md)).

## Regenerate from ingest

1. `npm run dev` (or server alone). The server refreshes on its own at startup when due and then every `REFRESH_INTERVAL_HOURS` (default 3) — see [BRIEF.md](BRIEF.md#refresh).
2. To refresh now: log in on `/topics` and press **Refresh** on the Brief, or log in against the MVP API (session cookie — e.g. `curl` to `POST /api/login`, see [MVP_API_COMPAT.md](MVP_API_COMPAT.md)) and `POST /api/fetch` (optional `limit`).
3. Reload the Brief — sections per desired topic from triage's kept stories. The fixture disappears once any article exists; a non-empty store with no kept stories shows an empty Brief (with the "Nothing new:" line when you have topics).

## Kagi data

The opt-in `KITE_API_BASE` path went away with the Kite UI (NEWS-313). The shell reads only the owned brief. [THIRD_PARTY.md](../THIRD_PARTY.md) records the CC BY-NC terms for `kite.kagi.com` data, which is not copied into this repo.

## Contract (minimal)

Stories need at least: `title`, `short_summary`, `category`, `articles[]` with `title`, `link`, `domain`, `date`.  
Perfect parity with every Kagi brief field is out of scope (NEWS-44).

Session-gated CFP article routes remain on the same server — see [MVP_API_COMPAT.md](MVP_API_COMPAT.md).

### Owned story fields from the MVP store

> **Topic Brief stories (NEWS-88 / NEWS-89)** use `title`, `short_summary`, `articles[]` / `domains` from the card's links, `primary_image` from the kept article's image (caption falls back to the headline, credit to the domain), and the `informed_*` fields listed in [MVP_API_COMPAT.md](MVP_API_COMPAT.md#topic-brief-news-88). A cached NEWS-89 full story additionally hydrates its supported rich fields (`talking_points`, timeline, suggested Q&A, deterministic perspectives / quote, and requested topic extras); no empty fields or map data are emitted. The fields below otherwise describe the fixture / cluster path.

The owned brief adapter (`mvp/server/src/services/briefAdapter.ts`) also fills a small set of **story-level** fields directly from the MVP article store:

- **`domains`**: optional array of `{ name: string }` for each story.  
  - Computed from the unique publisher domains of all member articles in the cluster.  
  - Uses `publisherDomain` when present; otherwise falls back to the hostname of the publisher or canonical URL (stripping `www.`).  
  - If URL parsing fails, the fallback hostname is the literal string `unknown` (so story `domains` is typically present whenever the cluster has member articles).
- **`quote`**: optional pull-quote text for the story, taken from the first non-empty `classification.evidenceQuotes[]` value across cluster members (newest articles are checked first; whitespace is trimmed). Only the sample stories, and articles classified before [NEWS-563](https://informedcrew.atlassian.net/browse/NEWS-563), have one.
- **`quote_author`**: when a quote is present, this field is always emitted as `null` (reserved for future use). When no usable evidence quote exists, `quote_author` and all other `quote*` fields are omitted from the story.
- **`quote_attribution`**: set when a quote is present; describes where the quote comes from.  
  - Prefers the article’s `publisherTitle` when available, otherwise falls back to the quote source domain.
- **`quote_source_url`**: set when a quote is present; URL pointing to the page the quote was taken from.  
  - Prefers `publisherUrl`, then the first `citations[0].url`, then `canonicalUrl`.
- **`quote_source_domain`**: set when a quote is present; hostname for the quote source, derived from `publisherDomain` or the `quote_source_url` (with the same `unknown` fallback on parse failure).
- **`perspectives`**: optional array of `{ text: string; sources: { name: string; url: string }[] }` describing additional viewpoints on the story.  
  - Built **deterministically (no LLM)** from cluster members: each member with a non-empty `title` or `snippet` becomes one perspective, with `sources[0]` pointing at that member’s domain and URL.  
  - Only emitted for **multi-member clusters** (stories where multiple articles share a `clusterId`); solo-member stories leave `perspectives` undefined rather than an empty array.  
  - Members that lack both title and snippet are simply skipped, so `perspectives.length` may be smaller than the raw member count.

These fields are only populated for the owned brief path; they do not attempt full parity with every Kagi story field, and they intentionally omit empty placeholders (soft-slip for live coverage).
They also include a minimal image mapping so Kite’s story hero can render a primary image when available.

#### Images (owned brief only)

- **`primary_image?: { url: string; caption: string; credit?: string; link?: string }`**: optional story hero image.
  - Selected deterministically from the **first (newest-first)** cluster member that has a non-empty `Article.imageUrl`.
  - **`url`**: `Article.imageUrl`
  - **`caption`**: `Article.imageCaption?.trim() || Article.publisherTitle || Article.title || ''`
  - **`credit`**: `Article.imageCredit || Article.publisherDomain` (omitted when empty)
  - **`link`**: `Article.publisherUrl || Article.canonicalUrl`
  - Omitted entirely when **no** cluster member has an image URL.
- **`articles[].image?: string`**: per-article image URL.
  - Set to `Article.imageUrl` when present; otherwise omitted.

**Attribution note:** `imageCredit` / `imageCaption` are **display hints**, not a license grant. The upstream page’s embedded metadata may not reflect the actual copyright holder or the terms of reuse; treat these fields as best-effort attribution only.

**Soft-slip:** live stories may lack images initially (or indefinitely) depending on publisher pages, scrape success, or blocked bodies; the adapter omits image fields rather than emitting empty placeholders.

### Extra sections on the sample story

The fixture story also carries sample sections that ship with the server (`ownedBriefFixtureEnrichments`), so an empty store shows what a full story looks like:

- **`talking_points?: string[]`**: optional bullet points for the story.
- **`timeline?: { date: string; content: string; date_iso?: string }[]`**: optional timeline entries.
- **`suggested_qna?: { question: string; answer: string }[]`**: optional Q&A prompts and answers.

The adapter omits an empty array rather than emitting it.
