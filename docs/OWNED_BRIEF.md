# Owned brief (shell ↔ mvp/server)

Informed News serves the shell from **our** brief API by default — not `https://kite.kagi.com` (CC BY-NC).

## Topic Brief (default story path)

The Brief shows the stories the operator added by hand in the last two days, grouped by your desired topics ([NEWS-88](https://informedcrew.atlassian.net/browse/NEWS-88), [NEWS-98](https://informedcrew.atlassian.net/browse/NEWS-98)). There is no review queue and no Accept / Track step. The search, scoring, AI summaries and full stories that used to fill it were retired on Jan 1, 2027 ([NEWS-572](https://informedcrew.atlassian.net/browse/NEWS-572)). Sections, seen stories and the clean-up timer are covered in **[BRIEF.md](BRIEF.md)**. The earlier story desk and claims desk were removed in [NEWS-563](https://informedcrew.atlassian.net/browse/NEWS-563).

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
| GET | `/api/brief/overview` | Topic sections, More split, quiet topics, notices ([NEWS-88](https://informedcrew.atlassian.net/browse/NEWS-88)) |
| GET | `/api/categories/metadata` | Kite category metadata: the single core **Brief** category |
| GET | `/api/chaos/history` | Always `[]` (no chaos index on the owned brief; `/api/batches/:batchId/chaos` stays 404 = "not available") |

Batch id is always `owned-latest`. Category slug `world` (named **Brief**) / UUID `00000000-0000-4000-8000-000000000001` (matches Kite’s default `/world/latest` route). Session routes the Brief also calls: `POST /api/brief/seen` — see [MVP_API_COMPAT.md](MVP_API_COMPAT.md).

## Source data

- Added stories are articles in `mvp/data/articles.json` with a kept record (`stage: 'manual'`) in `mvp/data/triage.json`, composed by `mvp/server/src/services/topicBrief.ts` and mapped by `topicBriefToKiteStories` in `briefAdapter.ts` ([BRIEF.md](BRIEF.md)). None → no stories.
- Rows from the retired fetching and scoring can still be in both files until they age out. They are treated as not there.

### Global mute (NEWS-60)

Mute is a global veto on what shows on the Brief.

| Action | Store | Effect |
|--------|-------|--------|
| **Add mute** (`POST /api/brief/mutes`) | `mvp/data/mute-rules.json` | Keyword (+ optional source) rule; case-insensitive substring match on headline/title text; optional `source` also matches publisher domain/name. |
| **Remove mute** (`DELETE /api/brief/mutes/:id`) | same | Drops one rule by id. |

**Rule shape:** `{ id, keyword, source: string \| null, createdAt }`. Duplicate keywords with different sources are allowed.

**Match:** A cluster is muted when **any** member article matches a rule (keyword in title/text; when `source` is set on the rule, source must also match).

**Brief:** the topic Brief re-checks mute rules (and undesired topics) every time it is read, so a new rule hides matching kept stories at once.

Session CRUD: `GET /api/brief/mutes`, `POST /api/brief/mutes` `{ keyword, source? }`, `DELETE /api/brief/mutes/:id`. See [MVP_API_COMPAT.md](MVP_API_COMPAT.md).

### Manual Brief seed (NEWS-66, NEWS-98)

Operators can add a story by hand, and it shows on the topic Brief ([NEWS-98](https://informedcrew.atlassian.net/browse/NEWS-98)). Full behavior: [BRIEF.md](BRIEF.md#added-stories-seeds).

1. **UI:** Brief header or empty-state **Add story** → modal (title, one desired **Topic**, and at least one URL required; note optional) → `POST /api/brief/seed` from the shell (`apps/web/src/lib/brief/briefClient.ts`). Session required (log in on `/shell/sign-in` or `/shell/topics`). The server's `400` / `409` message is shown in the form.
2. **API:** `POST /api/brief/seed` with body `{ title: string; topicId: string; urls: string[]; note?: string }` → `{ ok: true, articleId, clusterId, topicId }`. `400` on a missing title / topic / URL, a topic that isn't desired, or non-http(s) URLs; `409` when a mute rule or undesired topic would hide it, or it duplicates a story added in the 48 h window. See [MVP_API_COMPAT.md](MVP_API_COMPAT.md).
3. **Persistence:** The article is stored in `mvp/data/articles.json` as `sourceKind: 'manual'`. Identity: `canonicalUrl = manual://seed/{uuid}` → article `id`; `clusterId = id`. URLs become `citations[]`; the first also sets `publisherUrl` and is scraped once (8 s timeout) for `bodyText` only; on a failed scrape `bodyText` stays null (`bodyStatus: 'not_applicable'`). Operator note → `snippet`.
4. **On the topic Brief:** the seed also gets a kept record (`stage: 'manual'`, the chosen topic) in `triage.json`. The story carries `informed_added_by_you: true` (**Added by you** badge).
5. **Remove:** an expanded seed card's **Remove** → `POST /api/brief/stories/:articleId/remove` deletes its record; the article row stays in `articles.json`.

Seeds saved before NEWS-98 have no topic or triage record and stay out of the topic Brief (no migration).

## Removed: story desk and claims desk

Before Epic L the Brief was a review flow: Radar (`/radar`) listed fresh headlines, the operator **Accepted** story clusters and claims onto the Brief and **Tracked** developing ones. [NEWS-88](https://informedcrew.atlassian.net/browse/NEWS-88) and [NEWS-91](https://informedcrew.atlassian.net/browse/NEWS-91) took that flow out of the product, and [NEWS-563](https://informedcrew.atlassian.net/browse/NEWS-563) removed its server code: the Radar, claims, accept, track, membership, classify and enrich routes, and their services and stores. Git history keeps the code.

- **Data files:** the server no longer reads or writes `cluster-enrichments.json`, `brief-membership.json`, `tracked-stories.json`, `claims.json`, `evidence-links.json`, `claim-membership.json`, `tracked-claims.json`, `claim-review-queue.json`, `claim-extract-processed.json` or `claim-enrichments.json`. It does not delete them: a data directory that has them keeps them until someone removes them by hand.
- **Honesty invariant (still binding):** status + evidence only, no Verified badges or verdicts ([CLAIMS_DISCERNMENT.md](CLAIMS_DISCERNMENT.md)).

## Kagi data

The opt-in `KITE_API_BASE` path went away with the Kite UI (NEWS-313). The shell reads only the owned brief. [THIRD_PARTY.md](../THIRD_PARTY.md) records the CC BY-NC terms for `kite.kagi.com` data, which is not copied into this repo.

## Contract (minimal)

Stories need at least: `title`, `category`, `articles[]` with `title`, `link`, `domain`, `date`.  
Perfect parity with every Kagi brief field is out of scope (NEWS-44).

Session-gated article routes remain on the same server — see [MVP_API_COMPAT.md](MVP_API_COMPAT.md).

### Story fields

Each story carries `title`, `articles[]` (one entry: `title`, `link`, `domain`, `date`), `domains` and the `informed_*` fields listed in [MVP_API_COMPAT.md](MVP_API_COMPAT.md#topic-brief-news-88).
