# MVP API compat surface (NEWS-43)

While the product UI is the shell (`apps/web`), **`mvp/server`** is the API behind it. This document freezes the compat surface. The old Radar and claims desk, with its classify and enrich routes, was removed in [NEWS-563](https://informedcrew.atlassian.net/browse/NEWS-563); each of those addresses is now a plain `404`. So are the refresh, scoring, summary and full-story, and Like / Not relevant routes ([NEWS-572](https://informedcrew.atlassian.net/browse/NEWS-572), [below](#retired-routes)). Optional xcancel ingest was retired ([NEWS-123](https://informedcrew.atlassian.net/browse/NEWS-123)); X/Twitter history, when needed, is via [birdclaw](BIRDCLAW.md) locally — not an in-pipeline scrape.

The owned brief (session, [NEWS-365](https://informedcrew.atlassian.net/browse/NEWS-365)) is documented separately in [OWNED_BRIEF.md](OWNED_BRIEF.md).

## Demo (always)

With `npm run dev` (or `npm run server`):

```bash
curl -s http://127.0.0.1:3001/health
# {"status":"ok","app":"mvp-server"}
```

Session + article JSON:

```bash
curl -s -c /tmp/mvp-cookies -X POST http://127.0.0.1:3001/api/login \
  -H 'Content-Type: application/json' \
  -d "{\"password\":\"$MVP_PASSWORD\"}"

curl -s -b /tmp/mvp-cookies http://127.0.0.1:3001/api/articles
# { "articles": [ ... ], "meta": { ... } }

# Optional: one article by id when the store is non-empty
curl -s -b /tmp/mvp-cookies "http://127.0.0.1:3001/api/articles/<id>"
```

The shell calls these routes directly (Vite proxies `/api` in dev). Hit the API on `:3001` directly (default `PORT`).

## Frozen routes

| Method | Path | Auth | Role |
|--------|------|------|------|
| GET | `/health` | Public | Liveness; `{ status: "ok", app: "mvp-server" }` |
| GET | `/` | Public | Short server banner JSON |
| POST | `/api/login` | Public | Session cookie. Body `{ "email", "password" }` signs in a user account (Postgres store; `503` when it is not configured or cannot be reached, `401` for an unknown email or wrong password alike). Body `{ "password" }` alone checks `MVP_PASSWORD` / `MVP_PASSWORD_HASH` as before and signs in as the `OPERATOR_EMAIL` account when one is named (`401` when that account is missing or disabled; no account when the database cannot be reached) ([NEWS-254](https://informedcrew.atlassian.net/browse/NEWS-254)). Response `{ ok, user }` for an account, `{ ok }` for a session with no account, as before |
| POST | `/api/logout` | Public | Ends this session on the server and clears the cookie; always `{ ok: true }`. A copy of the cookie then gets `401` on every session route; the account's other sessions go on ([NEWS-371](https://informedcrew.atlassian.net/browse/NEWS-371)). When the database cannot be reached within 3 seconds, or the server has none, only the cookie is cleared. No session, or a cookie with a bad signature, records nothing |
| GET | `/api/me` | Session | `{ ok, user, admin }`: the signed-in account (`id`, `email`, `displayName`), or null for a session with no account. `admin` is true only for the admin ([NEWS-445](https://informedcrew.atlassian.net/browse/NEWS-445)): the account with the `OPERATOR_EMAIL` address, or, with accounts off, the site password's session. A disabled account, or one whose password changed since sign-in, is refused (`401`) on its next request. So is a session that was signed out, one older than 7 days, and one made before NEWS-371 ([NEWS-371](https://informedcrew.atlassian.net/browse/NEWS-371)). `503` when the database cannot be reached ([NEWS-254](https://informedcrew.atlassian.net/browse/NEWS-254)), which includes an account check with no answer in 3 seconds ([NEWS-499](https://informedcrew.atlassian.net/browse/NEWS-499)) |
| GET | `/api/articles` | Session | Newest-first list + meta. New rows are stories added by hand (`sourceKind: 'manual'`); older `cfp`, `rss`, `search` and `xcancel` rows stay readable until they age out. Each article may include `sourceTier` (`primary` \| `sensor`; absent → `sensor`) ([NEWS-73](https://informedcrew.atlassian.net/browse/NEWS-73)). |
| GET | `/api/articles/:id` | Session | One article, with optional `sourceTier`. `classification`, `classifiedAt` and `classifyError` are still in the shape, but nothing fills them since [NEWS-563](https://informedcrew.atlassian.net/browse/NEWS-563) |
| GET | `/api/brief/mutes` | Session | Global mute rules: `{ ok, rules: MuteRule[], updatedAt }` where `MuteRule = { id, keyword, source: string \| null, createdAt }` ([NEWS-60](https://informedcrew.atlassian.net/browse/NEWS-60)) |
| POST | `/api/brief/mutes` | Admin ([NEWS-445](https://informedcrew.atlassian.net/browse/NEWS-445)); anyone else signed in gets `404 { ok: false, error: 'not found' }` | Add mute rule; body `{ keyword: string; source?: string }` → `{ ok, rules: MuteRule[] }`; `400` on missing/empty `keyword`. Keyword is trimmed; duplicate keywords with different sources are allowed. |
| DELETE | `/api/brief/mutes/:id` | Admin ([NEWS-445](https://informedcrew.atlassian.net/browse/NEWS-445)); anyone else signed in gets `404 { ok: false, error: 'not found' }` | Remove mute rule by id → `{ ok, rules: MuteRule[] }` |
| GET | `/api/topics` | Session | Operator topic list ([NEWS-85](https://informedcrew.atlassian.net/browse/NEWS-85)): `{ ok: true, topics: Topic[], updatedAt: string \| null }` where `Topic = { id, name, kind: 'desired' \| 'undesired', level: 'core' \| 'watch' \| null, description, keywords: string[], searchQuery, sections: ('business' \| 'technical' \| 'action' \| 'map' \| 'history')[], notes, createdAt, updatedAt }`. `searchQuery` and `sections` are kept but nothing reads them since [NEWS-572](https://informedcrew.atlassian.net/browse/NEWS-572). An absent `mvp/data/topics.json` is seeded from `mvp/server/config/topics-seed.json` on first read; an emptied list is **not** re-seeded. |
| POST | `/api/topics` | Admin ([NEWS-445](https://informedcrew.atlassian.net/browse/NEWS-445)); anyone else signed in gets `404 { ok: false, error: 'not found' }` | Create topic ([NEWS-85](https://informedcrew.atlassian.net/browse/NEWS-85)); body `{ name, kind, level?, description?, keywords?, searchQuery?, sections?, notes? }` → `201 { ok: true, topic: Topic, topics: Topic[] }`. `400` on validation errors (missing `name`, bad `kind`/`level`/`sections`, desired without `level`); `409` when the name duplicates an existing topic (case-insensitive, trimmed). Undesired topics are stored with `level: null`, `sections: []`, and `searchQuery: ''`. |
| PATCH | `/api/topics/:id` | Admin ([NEWS-445](https://informedcrew.atlassian.net/browse/NEWS-445)); anyone else signed in gets `404 { ok: false, error: 'not found' }` | Partial update ([NEWS-85](https://informedcrew.atlassian.net/browse/NEWS-85)); body is any subset of the POST fields → `{ ok: true, topic: Topic, topics: Topic[] }`. `400` on validation errors; `404 { ok: false, error: 'topic not found' }` for unknown ids; `409` on duplicate name. Switching to undesired forces `level: null`, `sections: []`, and `searchQuery: ''`. |
| DELETE | `/api/topics/:id` | Admin ([NEWS-445](https://informedcrew.atlassian.net/browse/NEWS-445)); anyone else signed in gets `404 { ok: false, error: 'not found' }` | Remove topic by id ([NEWS-85](https://informedcrew.atlassian.net/browse/NEWS-85)) → `{ ok: true, removed: boolean, topics: Topic[] }`; idempotent (`removed: false` when already gone). |
| POST | `/api/brief/stories/:articleId/less-like-this` | Admin ([NEWS-445](https://informedcrew.atlassian.net/browse/NEWS-445)); anyone else signed in gets `404 { ok: false, error: 'not found' }` | "Less like this" on a Brief card ([NEWS-90](https://informedcrew.atlassian.net/browse/NEWS-90)): writes an undesired topic; matching stories are hidden the next time the Brief is read. Body `{ kind: 'subject', name, keywords?, description? }` → creates an undesired topic with those fields (same validation as `POST /api/topics`), or `{ kind: 'outlet' }` → blocks the article's normalized `publisherDomain` (lowercased, leading `www.` and one trailing `.` stripped; punycode TLDs accepted) as `{ name: <domain>, kind: 'undesired', keywords: [<domain>], description: 'Outlet blocked from the Brief.' }`. Both get `notes: 'Added with Less like this on: <headline>'` (cut with `…` to 500 characters). `201 { ok: true, created: true, topic: Topic, topics: Topic[] }` when created; `200 { ok: true, created: false, topic, topics }` when an existing undesired topic already blocks the outlet (same domain or a parent domain; `topic` is that topic). Errors `{ ok: false, error }`: `400` `kind must be outlet or subject`, `no_outlet` (no publisher domain, or one that isn't a hostname such as `bbc.co.uk` — e.g. `localhost` or `U.S.`), or a topic validation message; `404 story_not_found` (article id not in the store — it need not be visible in the Brief); `409` when the topic name already exists (case-insensitive); `500` on store failure. Guide: [BRIEF.md](BRIEF.md#less-like-this). |
| POST | `/api/brief/seen` | Session | Topic Brief seen marks ([NEWS-88](https://informedcrew.atlassian.net/browse/NEWS-88)); body `{ articleIds: string[] }` (1–100 non-empty strings) → `{ ok: true, recorded }`. Stores a snapshot (`seenAt`, `outletCount`, `significance`) per id that is an added story; other ids are ignored. Seen stories are hidden after the next successful [clean-up](BRIEF.md#clean-up-timer). Entries older than 7 days or no longer kept are pruned on write. `400` on a bad body; `500 { ok: false, error }` when the seen or triage store can't be read or written. |
| POST | `/api/brief/seed` | Admin ([NEWS-445](https://informedcrew.atlassian.net/browse/NEWS-445)); anyone else signed in gets `404 { ok: false, error: 'not found' }` | **Add story** ([NEWS-98](https://informedcrew.atlassian.net/browse/NEWS-98); originally [NEWS-66](https://informedcrew.atlassian.net/browse/NEWS-66)): save an operator seed as a kept story on the topic Brief. Since [NEWS-572](https://informedcrew.atlassian.net/browse/NEWS-572) these are the only stories the Brief shows. Body `{ title: string; topicId: string; urls: string[]; note?: string }` → `200 { ok: true, articleId, clusterId, topicId }` (`clusterId` = `articleId`, kept for compatibility). Scrapes `urls[0]` once (8 s timeout covering headers and body) for the body only; a failed scrape still saves. Then writes the article (`sourceKind: 'manual'`) and a kept triage record (`stage: 'manual'`, the given topic, `outletCount` = distinct URL hosts, `significance: null`); the story carries `informed_added_by_you: true`. No AI is called. `400 { ok: false, error }`: `title is required`, `topicId is required`, `note must be a string`, `at least one URL is required`, `urls must be an array`, `urls must be an array of strings`, `urls must be valid http or https URLs`, `topic must be a desired topic`. `409` (nothing written): `{ ok: false, code: 'muted', error }` when a mute rule (title, note, or scraped body) or undesired topic (title, note, or outlet) matches, or `{ ok: false, code: 'duplicate', error, existing: { articleId, title, topicName } }` when it duplicates a story added in the 48 h window (seen ones included). `500 { ok: false, error }` on store failure. Guide: [BRIEF.md](BRIEF.md#added-stories-seeds). |
| POST | `/api/brief/stories/:articleId/remove` | Admin ([NEWS-445](https://informedcrew.atlassian.net/browse/NEWS-445)); anyone else signed in gets `404 { ok: false, error: 'not found' }` | Remove an operator seed from the topic Brief ([NEWS-98](https://informedcrew.atlassian.net/browse/NEWS-98)). No body → `200 { ok: true }`: deletes the seed's record and any record marked as its duplicate. The article stays in the store. `404 { ok: false, error: 'story_not_found' }` when the article or its triage record is missing; `409 { ok: false, error: 'not_a_seed' }` when the article isn't a manual seed; `500 { ok: false, error }` on store failure. |

Keyword/outlet mute rules (`/api/brief/mutes`) are unchanged by topics, and **mute always wins** over desired topics (checked when the Brief is read and when a story is added).

The Kite-shaped brief routes under `/api/batches…` (session, [NEWS-365](https://informedcrew.atlassian.net/browse/NEWS-365)) are **in addition** to this surface (NEWS-44); they are not a replacement for `/api/articles`. **Topic Brief ([NEWS-88](https://informedcrew.atlassian.net/browse/NEWS-88)):** Brief stories are the ones added by hand with **Add story**, grouped by desired topic, minus **global mute** ([NEWS-60](https://informedcrew.atlassian.net/browse/NEWS-60)) and seen stories ([BRIEF.md](BRIEF.md)). Seeds saved before NEWS-98 have no topic and stay out. One `mute-rules.json` store and `/api/brief/mutes` CRUD filter the Brief.

## Retired routes

Removed on Jan 1, 2027 with Ollama Cloud, TypeSafe and the server's own fetching ([NEWS-572](https://informedcrew.atlassian.net/browse/NEWS-572), [decision](decisions/2027-01-01-anthropic-only.md)). The shell was their only client. Each answers a plain `404` signed in and the usual `401` signed out.

- `POST /api/fetch` (refresh now). The [clean-up timer](BRIEF.md#clean-up-timer) stays; nothing starts it by hand.
- `GET /api/triage` and `GET /api/triage/filtered` (scoring records, Filtered out).
- `POST /api/brief/stories/:articleId/summary` and `…/full` (AI summaries and full stories).
- `GET` and `POST /api/feedback`, `PATCH` and `DELETE /api/feedback/:id` (Like / Not relevant). Saved choices stay in `mvp/data/feedback.json`, unread.

## Guarantees

- Default `npm run dev` still starts **`mvp/server`** alongside the shell.
- The server fetches no feed or search and calls no AI ([NEWS-572](https://informedcrew.atlassian.net/browse/NEWS-572)); leftover `XCANCEL_*`, `OLLAMA_*`, `TYPESAFE_*`, `TRIAGE_*` and search settings are ignored.
- The shell Brief consumes adapted JSON via the owned-brief adapter.
- Retiring the React feed (`_legacy/mvp-web`, NEWS-46) must not remove these routes.

## Owned-brief routes (NEWS-44)

**Signed in only since [NEWS-365](https://informedcrew.atlassian.net/browse/NEWS-365)** (they were public before). Everything but the overview is on `createKiteBriefRouter`, mounted behind the session guard, so signed out each one answers the guard's `401 { ok: false, error: "Unauthorized" }`, whatever the batch id or the state of the store. The overview is on `createBriefOverviewRouter`, ahead of the guard. "Signed in" is the guard's own account check, not the cookie alone: a disabled account, a session from before a password change, or one that was signed out, is signed out. Batch id `owned-latest` or `latest` only; other ids → `404`.

| Method | Path | Signed out | Role |
|--------|------|------------|------|
| GET | `/api/batches/latest`, `/api/batches/:batchId` | `401` | Batch metadata, with the story count |
| GET | `/api/batches/:batchId/categories` | `401` | The single **Brief** category and its count |
| GET | `/api/batches/:batchId/categories/:categoryId/stories` | `401` | Topic Brief stories |
| GET | `/api/categories/metadata` | `401` | Category metadata |
| GET | `/api/chaos/history`, `/api/batches/:batchId/chaos` | `401` | No chaos index: `[]` and `404` signed in |
| GET | `/api/brief/overview` | `200 { ok: true, version, signedIn: false }` | Topic Brief layout ([NEWS-88](https://informedcrew.atlassian.net/browse/NEWS-88)) |

Every route in this table but the overview answers with `Cache-Control: private, no-cache`, its `401`, `404` and `500` included ([NEWS-507](https://informedcrew.atlassian.net/browse/NEWS-507)): no shared cache may keep the answer, and the browser checks with the server before it uses its own copy, so the `ETag` and `304` still work. The overview has its own rule, below.

### Topic Brief (NEWS-88)

`GET /api/batches/:batchId/categories` returns one category (`categoryId: 'world'`, `categoryName: 'Brief'`, `clusterCount` = visible stories) and `…/categories/:categoryId/stories` returns **every** visible story in Brief order (`limit` is ignored); with none, `stories` is empty. The response `timestamp` is the last successful clean-up's `completedAt` (unix seconds), else now. Each story has `id` = `membership_key` = the article id, `category` = the topic display name (`informed_topic_name` — never the slug `world` / label "WORLD"; [NEWS-97](https://informedcrew.atlassian.net/browse/NEWS-97)), `title`, one entry in `articles[]` and `domains[]` (the original link), and Informed News fields: `informed_article_id`, `informed_topic_id`, `informed_topic_name`, `informed_more` (beyond the top 3), `informed_outlet_count`, `informed_added_by_you: true`, `informed_seen` and `informed_seen_at` once read, and `informed_publisher_domain` (lowercased with a leading `www.` stripped; absent when the article has none or it isn't a hostname such as `bbc.co.uk` — Less like this offers the outlet block only when present, [NEWS-90](https://informedcrew.atlassian.net/browse/NEWS-90)). There is no summary or full-story field ([NEWS-572](https://informedcrew.atlassian.net/browse/NEWS-572)).

`GET /api/brief/overview`, signed in →

```
{ ok: true,
  version: string,
  signedIn: true,
  notices: string[],
  sections: [{ topicId, name, level: 'core' | 'watch', storyIds, moreIds }],
  quiet: [{ id, name, level }],
  topics: [{ topicId, name, level, shown, lastNewAt, keywords }] }
```

Signed out, the whole answer is `{ ok: true, version: string, signedIn: false }`: no topics, counts, stories, notices or refresh times, and no store is read ([NEWS-365](https://informedcrew.atlassian.net/browse/NEWS-365)).

The overview sets `Cache-Control: private, no-store` because `signedIn` follows the session.

`signedIn` is the session guard's own check ([NEWS-256](https://informedcrew.atlassian.net/browse/NEWS-256)). A disabled account, a session from before a password change or a disable, or one that was signed out, gets the signed-out answer. With accounts off, or while the database cannot be reached, the signed cookie decides. A session older than 7 days gets the signed-out answer always ([NEWS-371](https://informedcrew.atlassian.net/browse/NEWS-371)). This route never changes the session. A route that needs a session refuses the same ones with `401`, and that answer leaves the cookie alone ([NEWS-528](https://informedcrew.atlassian.net/browse/NEWS-528)).

`notices` holds one line when `brief-seen.json` can't be read (it is read as empty; stories and overview still return 200); other store read failures → 500. `topics` has one row per desired topic: `shown` is how many stories the Brief shows for it now, and `lastNewAt` is when the newest story was added to it. `keysOn`, `refresh`, `fixture` and `filteredOut` went with [NEWS-572](https://informedcrew.atlassian.net/browse/NEWS-572). Guide: [BRIEF.md](BRIEF.md).

## Out of scope

- Making `/api/articles` public without a session
- Replacing this API with Crucix or a new gateway (later epics)
- Perfect parity with every historical `_legacy/mvp-web` client quirk
- Claim “Verified” / truth-verdict endpoints
