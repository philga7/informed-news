# Ingest contract

How an agent posts to the site. An agent is any program given a token, such as a bot. Grok Bot is the first agent, and the contract is not tied to it. One route takes every kind of item: stories, story updates (entries), Breaking items, CFP items, the CFP footer, Morning items, and artifacts. The same route serves moving a story into the site (see [Moving a story](#moving-a-story)) and the ongoing posts. Decided in [DECISIONS.md](DECISIONS.md) (2026-11-16 ingest contract, 2026-11-23 NEWS-228, 2026-11-24 NEWS-262, 2026-11-26 NEWS-263, 2026-12-03 NEWS-275, 2026-12-03 NEWS-265, 2026-12-09 NEWS-367, 2026-12-13 NEWS-378). The code is in `mvp/server/src/ingest/`, `mvp/server/src/store/postgres/ingestStore.ts` and `agentStore.ts`.

Users do not use this route. They read and write through session routes in the site, which share the same store and field rules (built with the UI steps in [ROADMAP.md](ROADMAP.md#ui-build-sequence-2026-11-16)).

This is version 1 of the contract. A breaking change would come at a new path, `/api/v2/ingest`, and this path keeps working.

## Setup

- The Postgres settings must be in the env file (`mvp/.env`). The route applies the dashboard schema on first use. With no database, every request with a well-formed token answers **503**, and the rest of the server runs as before.
- Each agent has its own token, made with the operator command below. A token is separate from user sign-in, is shown once, and is never logged. The site keeps only its SHA-256 hash.
- The site is reachable only over Tailscale, so an agent must be on the tailnet to post.
- `INGEST_TOKEN` is retired. If the env file still sets it, the server ignores it and logs one line saying so; remove it.

### Agents

An agent is added, listed, turned off, turned back on and given a new token with `npm run agents --prefix mvp/server -- <command>`, run with the same env file as the server, like `npm run users` for accounts. That `--prefix` is relative to the repo root. In the production image `docker exec` starts in `/app/mvp/server`, so the command looks for `mvp/server/mvp/server/package.json` and fails. Pass `-w /app`: `docker exec -w /app informed-news-app-1` on live, and `docker exec -w /app informed-news-qa-app-1` on QA. From `/app`, or from a local checkout at the repo root, run `npm run agents --prefix mvp/server -- <command>`. In the container image the script runs the compiled `dist/cli/agents.js`, so it needs no `tsx`. In a local checkout run `npm run build --prefix mvp/server` once first, or use `npm run agents:dev --prefix mvp/server -- <command>`, which runs the TypeScript source with no build. `npm run users --prefix mvp/server -- <command>` works the same way: it runs the compiled `dist/cli/users.js`, and `npm run users:dev --prefix mvp/server -- <command>` runs the source with no build:

| Command | What it does |
|---|---|
| `add --name <name> [--claim-unattributed]` | Adds an agent and prints its token once. Names are unique, whatever their case. `--claim-unattributed` also gives the new agent every row written before agents existed (see below) and prints how many |
| `list` | Prints each agent's id, name, whether it is enabled, when it was added, and when its token was last used, or `last used never` ([NEWS-277](https://informedcrew.atlassian.net/browse/NEWS-277); see below). Times are UTC. Never the token or its hash |
| `disable --name <name>` | Turns the agent off: its token answers **401** at once. Its rows keep naming it |
| `enable --name <name>` | Turns a disabled agent back on: the same token works again, and no token is printed ([NEWS-453](https://informedcrew.atlassian.net/browse/NEWS-453)). Enabling an enabled agent changes nothing |
| `rotate --name <name>` | Prints a new token once; the old one answers **401** at once. It does not turn a disabled agent back on |
| `claim --name <name>` | Gives an existing agent every row written before agents existed, as `add --claim-unattributed` does, and prints how many |

**Last used** is the last time the agent's token was accepted on an ingest request, a read or a post. A request that is accepted and then refused for its content (a **422**, say) counts. A **401** never does. The time is the database's clock, is written beside the request, and never goes back. If it can't be written, the request still goes through, the server log says so, and the next call records it. An agent added before this column existed says `never` until its next call. This is not the admin Agents page's "last wrote", which comes from the times of the rows the agent wrote.

The feeders in `feeders/` ([RUNBOOK.md](RUNBOOK.md#feeders)) are agents too, one per feeder, such as "Weather feeder" ([NEWS-414](https://informedcrew.atlassian.net/browse/NEWS-414)), "Market feeder" ([NEWS-415](https://informedcrew.atlassian.net/browse/NEWS-415)), "CFP feeder" ([NEWS-416](https://informedcrew.atlassian.net/browse/NEWS-416)), the "Claude runner" that checks due stories ([NEWS-417](https://informedcrew.atlassian.net/browse/NEWS-417), [STORY_DESK.md](STORY_DESK.md)), the "OSINT feeder" ([NEWS-419](https://informedcrew.atlassian.net/browse/NEWS-419)), the "EIA feeder" ([NEWS-34](https://informedcrew.atlassian.net/browse/NEWS-34)) and the "BLS feeder" ([NEWS-541](https://informedcrew.atlassian.net/browse/NEWS-541)). Each posts with its own token, read from the VPS feeders env file.

### Moving from `INGEST_TOKEN` (once per instance, QA first, then live)

Rows written under `INGEST_TOKEN` have no writer. The first agent claims them, so Grok Bot keeps the stories it already posted, including reading back its private ones.

1. Deploy the release with agents. From then on, posts with the old token answer **401** until step 3; Grok Bot's retries are safe.
2. Run `docker exec -w /app <container> npm run agents --prefix mvp/server -- add --name "Grok Bot" --claim-unattributed` on this instance, where `<container>` is `informed-news-qa-app-1` on QA and `informed-news-app-1` on live. From `/app`, or from a local checkout at the repo root, run `npm run agents --prefix mvp/server -- add --name "Grok Bot" --claim-unattributed`. Copy the token it prints. (In a local checkout without a build, use `agents:dev` in place of `agents`.)
3. Put that token in Grok Bot's settings in place of the old one, and check that a post and a read-back work.
4. Remove `INGEST_TOKEN` from the env file and restart, so the warning line stops.

## Requests

Every request sends `Authorization: Bearer <token>`, the agent's own token (the word Bearer in any case). No session cookie is needed or used. A missing, malformed or unknown token, or the token of a disabled agent, answers **401**, and the body is not read.

| Request | What it does |
|---|---|
| `POST /api/ingest` with one item `{ "kind": …, … }` | Stores one item |
| `POST /api/ingest` with `{ "items": [ … ] }` | Stores 1 to 100 items in order, each in its own transaction. An entry can follow its story in the same batch. One request writes up to 2,000 rows, nested rows included; a larger batch is refused whole with **422** |
| `GET /api/ingest/<kind>/<id>` | Reads back what the site holds for one item as `{ "kind", "item" }`. The item uses the same field names as the post, so a Morning item's card is `card`. The CFP footer's id is its day. The item also says who wrote it, in `writtenBy`, and a story who created it, in `createdBy` (see [Who wrote what](#who-wrote-what)). It also carries `removedAt`, `removedReason`, and `removedBy`, and an entry carries `corrects` and `correctedBy` (see [Corrections and soft removes](#corrections-and-soft-removes)). A private story reads back only for the agent that created it (see [Private stories](#private-stories)). A story the admin gave watch instructions carries them as `watchInstructions` beside `item`, for the Claude runner alone (see [What the admin edits](#what-the-admin-edits)) |
| `GET /api/ingest/story` | Lists the stories the calling agent may see, by story id, as `{ "items": [ … ], "nextCursor": … }`: every shared story, plus the private stories that agent created, including removed ones. A private story with no creator (written before agents) is listed for no agent, and a story the admin has not published yet (a draft) is left out. Each item has `id`, `role`, `hubId`, `title`, `status`, `lastCheckedAt`, `nextCheckAt`, `removed` (`true` or `false`), and `latestEntry` (`id`, `headline`, `occurredAt`, `precision`, in the read-back's forms) or `null` when the story has no unremoved entries. The latest entry is the newest one that is not removed: the greatest `occurredAt`, then the greatest id. There is no story-search read. Use it to see a story's state before posting. Paged: `?limit=` is an integer from 1 to 200 (default 50), and `?cursor=` is the opaque `nextCursor` of the page before; `nextCursor` is `null` on the last page. A limit that is not such an integer, or a cursor this route did not issue, answers **422** `invalid`. Full entries and `ownerUserId` are in the read-back, not here |
| `GET /api/ingest/due` | Lists the calling agent's stories whose next check has come, as `{ "items": [ … ], "more": … }`. See [Due checks](#due-checks) |
| `GET /api/ingest/story/<id>/entries` | A story's latest entries, newest first, as `{ "storyId", "items": [ … ] }`. See [A story's recent entries](#a-storys-recent-entries) |
| `POST /api/ingest/feed-report` | Says how a feed's run went. See [Feed reports](#feed-reports) |
| `POST /api/ingest/<kind>/<id>/remove` | Soft-removes one item this agent owns. Body `{ "reason": "<text>" }`. See [Corrections and soft removes](#corrections-and-soft-removes) |

The body may be up to 1 MB. A larger body answers **413**; send a smaller batch. A body that is not JSON answers **400**, and one that cannot be read (such as an unsupported charset) answers with its own 4xx status. A JSON `null` body is **400** from the shared ingest parser (`the body is not valid JSON`), not **422**.

### Results

One item answers with its status and `{ "kind", "id", "outcome" }`, plus `"ownerKept": true` when a story re-post kept the owner the admin set (see [Private stories](#private-stories)), and `"fieldsKept": [ … ]` when it kept a field the admin set (see [What the admin edits](#what-the-admin-edits)). A batch always answers **200** with `{ "results": [ … ] }`, one per item in order, each with `index`, `status`, and `outcome` or `error`, plus `kind` and `id` whenever the item's own fields name them. One bad item does not stop the others.

| Status | Outcome or reason | Meaning |
|---|---|---|
| 201 | `created` | New item stored |
| 200 | `unchanged` | The same id with the same content was already stored. Nothing changed |
| 200 | `updated` | A story, one of its nested rows, a CFP footer, an artifact, or an entry given [the links it lacked](#adding-links-to-a-stored-entry) changed |
| 409 | `conflict` | The id is already stored with different content (fixed kinds), a nested id belongs to another story, a story's role or hub would change, another agent's artifact would change, or an artifact's link is already stored under another id. For that last one the answer also has `artifactId`, the stored one |
| 422 | `invalid` | The item breaks a rule. `error` says which field and why |
| 422 | `missing` | The item refers to a story, entry, source, artifact, category or user that does not exist |
| 503 | `unavailable` | The database cannot be reached. Retry later |
| 500 | `error` | Unexpected. The server log has a line without the item's content |

Errors never contain SQL text, constraint names or table names. A `missing` error names the field and the id it could not find, such as `storyId qa:none does not exist`.

## Ids and retries

Every item carries its own `id`: 1 to 200 letters, digits, `.`, `_`, `:` or `-`, for example `grok:story:musk-spacex`. Ids are the agent's. The site never makes one for an item an agent posts. (The site makes the ids for what users write in the site.)

- **Story:** created, or its own fields are replaced by the new post. Its role and hub cannot change.
- **Entry, Breaking item, CFP item, Morning item:** fixed once stored. Sending the same id again with the same content changes nothing. Different content is a 409, with one exception for an entry: [links it was stored without](#adding-links-to-a-stored-entry). To correct an entry, post a new entry with a new id and `corrects` (see [Corrections and soft removes](#corrections-and-soft-removes)).
- **CFP footer:** one per day. A new note for a day replaces the old.
- **Artifact:** corrected by its first writer, by sending the same id again. See [`artifact`](#artifact).

A retry of anything is always safe. (A late retry of an entry's first post, after its links were added, answers 409 and changes nothing.)

An id that points at another row is at most 200 characters once trimmed, because no id is longer: `hubId`, `ownerUserId`, `links[].toStoryId`, an entry's `storyId` and `corrects`, a citation's `sourceId`, each of a story's or an entry's `artifactIds`, a Breaking item's `storyId` and `entryId`, and a CFP item's `storyId`. A longer one is **422** `invalid`, naming the field. The [JSON Schema](#json-schema) refuses it too.

## Who wrote what

Every row an agent posts records the agent as its writer: the story and each of its nested rows, entries, Breaking items, CFP items, the CFP footer, Morning items, and artifacts. (Users will write through the site's own routes, and their rows record the user.) A read-back shows an agent as `"writtenBy": { "agent": "<agent id>", "name": "<agent name>" }`. A user stays `"writtenBy": { "user": "<user id>" }`. A row written before agents existed and not claimed shows `null`. The name is the one stored for that agent, and it still appears after the agent is turned off.

For example, a Breaking item posted by the agent named Grok Bot reads back as:

```json
"writtenBy": { "agent": "<agent id>", "name": "Grok Bot" }
```

A story that same agent created has the same object on `createdBy`. A later edit by another agent changes `writtenBy` only.

- A post that changes nothing keeps the writer the row had. The same entry, Breaking, CFP or Morning item posted again by another agent is `unchanged`, and still names its first writer.
- A story keeps the agent that created it (`createdBy`, the same `{ "agent", "name" }`, `{ "user" }`, or `null`), unless the operator hands it to another agent with `npm run checks --prefix mvp/server -- reassign` ([Handing a story to another agent](#handing-a-story-to-another-agent)); that changes `createdBy` only. Its `writtenBy` is the last agent whose post changed it or one of its nested rows. Each nested row keeps the agent that last changed it. The read-back does not repeat those nested writers.
- Another agent may re-post a shared story today, but not change who can see it: a re-post by an agent that did not create the story and that sets, changes or clears `ownerUserId` answers **409**, unless the admin has set who can see the story; then the owner is kept and the rest accepted (see [Private stories](#private-stories)). Only the agent that created a story may soft-remove it. A fixed item may be removed only by the agent that wrote it first (see [Corrections and soft removes](#corrections-and-soft-removes)). A private story is only its creator's (see [Private stories](#private-stories)).
- A story written before agents and not claimed can be posted unchanged, and entries and other items can point at it, but a post that would change it, its own fields or a nested row, answers **409** until the operator claims it (see [Agents](#agents)).

## Times

A time must carry its zone. Accepted: `2026-11-23T18:45:00-05:00`, `2026-11-23T18:45:00-0500`, `2026-11-23 23:45:00Z`, `2026-11-23t23:45z`. Seconds and fractions are optional. A time with no zone is refused. Times are stored in UTC. A calendar date is `YYYY-MM-DD`.

A new `entry` or `breaking` item whose `occurredAt` is more than 2 minutes after the site's clock is refused with **422** (`occurredAt is more than 2 minutes after the server's time`). A day-only entry is refused when its date is after the site's UTC date plus one day (**422** `occurredAt is after today`), because a reader's local today can be a day ahead of UTC. Check the sending computer's clock if you see this. A time inside the 2 minutes is stored, and every read leaves it out until that time comes. A stored item posted again unchanged is never refused. `occurredUntil`, CFP, Morning and story fields are not checked ([DECISIONS.md](DECISIONS.md#2026-12-08--one-rule-for-times-after-now-news-343-news-352-news-324)).

## Labels and fixed values

Values are sent in the lowercase form the database stores. The definitions are in [DECISIONS.md](DECISIONS.md) (2026-11-16, "Status labels are a fixed list"). Which label each value on Grok Bot's pages maps to, for every Status, Strength, Tag and confidence value, is in [DECISIONS.md](DECISIONS.md#2026-11-25--label-mapping-for-every-page-value-and-the-morning-export-answers-news-269) (2026-11-25, NEWS-269), which supersedes part of the 2026-11-16 mapping table.

| Field | Values |
|---|---|
| Entry and Breaking `label` | `official_ruling`, `official`, `on_record`, `reported`, `working`, `single_outlet`, `claim_no_new_evidence`, `claim_no_evidence_shown` |
| Story `status` | `developing`, `active`, `stalled`, `waiting`, `closed` (see [Closing a story](#closing-a-story)) |
| Story `role` | `hub`, `branch` |
| CFP `status` | `working`, `unconfirmed`, `confirmed` |
| Morning `card` | `bluf`, `weather`, `market`, `osint` |
| Entry `precision` | `time`, `day` |
| Artifact `type` | `filing`, `ruling`, `executive_order`, `statute`, `report`, `dataset`, `transcript`, `document` |

## JSON Schema

[ingest.schema.json](ingest.schema.json) is this contract as a JSON Schema (2020-12), so an agent can check a post before sending it ([NEWS-266](https://informedcrew.atlassian.net/browse/NEWS-266)). Validate the whole body of `POST /api/ingest`, one item or `{ "items": [ … ] }`. It refuses nothing that the server accepts. Its patterns assume JavaScript regular expressions; a validator with another dialect (Python's, for example) can differ on rare control characters. The server does not read it. It is written from the server's own field lists, limits, fixed values and patterns by `npm run ingest:schema --prefix mvp/server`, and a test fails when the file is out of date.

**Passing the schema is no guarantee.** Only the server checks these:

- **What is already stored.** Every id a post names must exist, and belong where it is used: `hubId`, `storyId`, `ownerUserId`, `categoryIds`, `links[].toStoryId`, `sourceId`, `corrects`, `entryId`, `artifactIds`, and a module row's `branchId` and `entryId`. So must the rules on the same id sent again, a nested id of another story, a changed role or hub, a private or removed story, corrections, a hub with branches that is made private, who may correct an artifact, and one artifact per link.
- **Artifact links:** an artifact's `url` can be read as a web address, and an entry's `sources` do not repeat the link of one of its artifacts.
- **No repeats in a post:** a source, date or panel `id`, a tag `slug` (once trimmed), a link's `toStoryId`, or an artifact or category id that differs only by spaces around it. A story cannot link to itself.
- **Real dates and times.** The day must exist; the hour, minute and second, and the offset's minutes, must be in range; the zone offset is at most 18 hours; and the year, once in UTC, is 0001 to 9999. `occurredUntil` is not before `occurredAt`, `endsOn` is not before `startsOn`, and `occurredAt` is not in the future (see [Times](#times)).
- **Lengths in UTF-16 code units.** The schema counts characters (code points), so text with emoji or other characters outside the Basic Multilingual Plane can pass it and still be too long.
- **Sizes:** a body of 1 MB, a panel `payload` (with its `lead` flag, when that is `true`) or Morning `data` of 32 KB, and 2,000 rows a request.
- **A category id too long to store.** `categoryIds` has no length limit in the schema, because a category stored before the limit can be longer than other ids. A new category's id is at most 200 characters. An id too long for the database to hold is **422** `invalid`, naming `categoryIds`.
- **Depth:** a panel `payload` or Morning `data` is at most 100 levels deep. Each object or list is one level, and the `payload` or `data` object itself is level 1. So 100 levels are accepted and 101 are refused. No Morning card's shape is that deep, so a deep `data` within the limit is still refused by its shape.
- **Seats:** a segment's parties add up to its `value`, no party name repeats in a bloc, and `total` is at least the segments' sum and the `threshold`.
- **Weather:** a day's `low` is not above its `high`.
- **Characters the database refuses:** a NUL (`\u0000`) in stored text, and an unpaired surrogate inside a `payload` or `data`.

## Kinds

Unknown fields are refused, so a misspelt field shows up as an error. Optional fields may be left out or sent as `null`.

### `story`

| Field | Type | Notes |
|---|---|---|
| `id` | id | Required |
| `role` | `hub` or `branch` | Required. Cannot change later |
| `hubId` | story id | Required for a branch, absent for a hub. Cannot change later |
| `title` | text | Required |
| `status` | story status | Required. `closed` needs a final `nowSummary` and no `nextCheckAt` |
| `nowSummary`, `cadence`, `unchangedNote`, `earlierSummary`, `sourcesNote`, `threadUrl` | text | Optional. `cadence` is free text such as "twice daily, 9 AM and 9 PM" |
| `nowUpdatedAt`, `lastCheckedAt`, `nextCheckAt` | time | Optional |
| `ownerUserId` | user id | Optional. Makes the story private to that user (see below) |
| `sources` | list of `{ id, outlet, title?, url?, publishedOn?, via?, groupLabel?, note? }` | One row per cited article. `publishedOn` is a date |
| `tags` | list of `{ slug, name }` | `slug` is lowercase letters, digits and single hyphens, up to 200 characters (the length of an id). A longer one is **422** `invalid`. A slug stored before NEWS-500 may be longer: listing it again is **422** for the whole post, so leave that tag out (a tag left out stays on the story) |
| `categoryIds` | list of category ids | Categories must already exist (see [Categories](#categories)) |
| `dates` | list of `{ id, startsOn, endsOn?, label }` | Next dates. Dates, not times |
| `panels` | list of `{ id, kind, title, payload, sort?, lead? }` | See Panels |
| `links` | list of `{ toStoryId, note }` | Related stories, with a one-line reason |
| `artifactIds` | list of artifact ids | Artifacts attached to the story itself, without an entry. See [`artifact`](#artifact) |

Nested rows are created or updated by their own id (tags by slug, links by the story they point at, attached artifacts by their id). Nothing is deleted by leaving it out of a later post. A nested id that already belongs to another story is a 409. Each nested list holds up to 200 rows, except a story's `sources`, which holds up to 500 ([NEWS-427](https://informedcrew.atlassian.net/browse/NEWS-427)). More answers **422** `invalid`. The cap is per post, not per story: sources left out of a later post are kept, so an agent can send only its new or changed sources. A story near 500 sources is best posted one per request, because a request writes up to 2,000 rows.

### `entry` (a story update)

| Field | Type | Notes |
|---|---|---|
| `id` | id | Required |
| `storyId` | story id | Required. The story must exist |
| `precision` | `time` or `day` | Required |
| `occurredAt` | time, or a date when `precision` is `day` | Required |
| `occurredUntil` | same form | Optional end of a range, such as Nov 3 to 4 |
| `headline` | text, up to 200 characters | Required |
| `label` | entry label | Required |
| `body` | text | Optional. The headline and change bullets carry the update |
| `changes` | list of text | Up to 10 short bullets of up to 280 characters each |
| `sources` | list of `{ sourceId?, url?, label? }` | A citation that names a story source (`sourceId`) may leave out `url` and `label`. They are copied from that source: its URL (which may be empty) and its outlet. Put a link on every entry: one stored with none shows up as a notice for the admin, and [can still be given its links](#adding-links-to-a-stored-entry). A citation with no `sourceId` needs both |
| `tags` | list of `{ slug, name }` | Up to 20. A new slug is added to the story's tags. A known slug keeps its name. A `slug` is up to 200 characters. An entry stored before NEWS-500 with a longer one answers **422** when posted again, and **409** without that tag; it is already stored, so do not send it again |
| `corrects` | entry id | Optional. An entry of the same story that this one corrects. See [Corrections and soft removes](#corrections-and-soft-removes) |
| `artifactIds` | list of artifact ids | Optional. Up to 20, in the order to show them. Fixed with the entry: a re-post must send the same list, and an entry stored without any stays `unchanged` without the field. A citation whose link is one of these artifacts is **422** `invalid`, because the record would be listed twice. See [`artifact`](#artifact) |

#### Adding links to a stored entry

An agent may add `sources` to an entry that was stored with no link (NEWS-547). Post the entry again with the same `id`, everything else exactly as stored, and at least one source with an `http(s)` link. The answer counts it as `updated`. Its text, label, dates, tags, writer and arrival time stay as they were.

- Keep every source the entry already names, with its `sourceId` when it has one. Leaving one out is a 409.
- A citation that names a story source takes that source's link as it is now, so once the story source has a link, sending the entry again unchanged is enough. A `sourceId` that is not one of the story's sources is a 422, as in a first post.
- An entry that already has a link, or an attached artifact that was not removed, takes no more. That is a 409, as is any other change sent along with the links.
- Any agent that may post to the story can add them, not only the one that wrote the entry. The entry keeps its first writer.
- A removed story's entry takes none.

### `artifact`

A primary record, such as a court filing or a ruling ([NEWS-515](https://informedcrew.atlassian.net/browse/NEWS-515), [decision](decisions/2026-12-26-artifacts-model.md)). It is stored once and attached by its id to any number of entries and stories.

| Field | Type | Notes |
|---|---|---|
| `id` | id | Required |
| `type` | artifact type | Required. `document` is any other official record: a treaty, a UN resolution, an agency rule. A press release is a source, not an artifact |
| `title` | text, up to 300 characters | Required |
| `issuer` | text, up to 120 characters | Required. The body that issued it, such as `IAEA` |
| `url` | `http` or `https` link, up to 1,000 characters | Required |
| `date` | date | Optional. The record's own date |
| `reference` | text, up to 120 characters | Optional. A docket, order or public law number |

```json
{ "kind": "artifact", "id": "grok:artifact:eo-13846", "type": "executive_order", "title": "Reimposing Certain Sanctions With Respect to Iran", "issuer": "White House", "url": "https://www.example.gov/eo-13846", "date": "2018-08-06", "reference": "EO 13846" }
```

- **One artifact per link.** A new id with a link that is already stored answers **409** with the stored `artifactId`: attach that one. Links are compared without `http`/`https`, the case of the host, a trailing slash, a page fragment such as `#page=4`, and tracking parameters (`utm_…`, `gclid`, `fbclid`, `mc_cid`, `mc_eid`). A removed artifact does not hold its link.
- **Correcting:** only the agent that first posted an artifact can change it, by sending the same id with the new content (`updated`). The change shows on every story that uses it. From any other agent it is **409**. The same content again is `unchanged` from any agent.
- **Attaching:** put its id in `artifactIds`, on a new `entry` or on a `story`. The artifact comes first in the batch when both are new. Attaching to a story changes none of its entries, so it is how a stored story gets artifacts. An unknown id is **422** `artifactId <id> does not exist`.
- **Removing:** only its first writer can, through the [remove route](#corrections-and-soft-removes). Stories that use it then show its removal line in its place. A new attachment to it is **422** `artifactId <id> is removed`; posts that already had it can be sent again. The same artifact sent again unchanged is `unchanged` and stays removed; to list its link again, post it with a new id.
- **Reading back:** any agent can read any artifact. The read-back never says which stories use it. So an artifact's own text, its id and a removal reason must not describe a private story: a removal reason shows on every story that uses it.
- **Known limit:** no post detaches an artifact. Soft-remove the entry to take its artifacts off the page. For one attached to a story directly, the operator deletes its `story_artifacts` row in the database.
- **Links in `sources`** are never converted. An entry stored with a primary record in its `sources` keeps it there.

### `breaking`

| Field | Type | Notes |
|---|---|---|
| `id` | id | Required |
| `occurredAt` | time | Required |
| `headline` | text, up to 200 characters | Required |
| `label` | entry label | Required |
| `sourceName`, `via`, `url` | text | Optional |
| `viaUrl` | text | Optional. Needs `via`. A second report of the same event. `via` is then its link text, such as "Also reported by AP", and is shown without "via" before it |
| `adminOnly` | true, false or null | Optional. `true`: only the admin sees the item. The site never matches it to a story, it is not in search, and it reads back only for the agent that posted it. Fixed like the rest |
| `storyId` | story id | Optional. The ping opens this story |
| `entryId` | entry id | Optional. Needs `storyId`, and must be an entry of that story |

A Breaking item may point at a private story. Users other than its owner and the admin (the `OPERATOR_EMAIL` account) will not see it; `GET /api/dashboard` applies that rule, and leaves out items about a story the reader has hidden.

### `cfp_item`

| Field | Type | Notes |
|---|---|---|
| `id` | id | Required |
| `roundupAt` | time | Required |
| `title` | text | Required |
| `url`, `topic`, `sourceName` | text | Optional |
| `status` | `working`, `unconfirmed` or `confirmed` | Optional |
| `storyId` | story id | Optional. The story must exist, with the same refusal as a Breaking item's `storyId` (**422** `missing`). The story's page lists the item |

A CFP item is fixed once stored, so a re-post with a different `storyId` (or with none, or one added to an item stored without) is **409**, like any other changed content; the same post again is `unchanged`. Items stored before `storyId` existed keep none: there is no back-fill. A CFP item may point at a private story. Users other than its owner and the admin (the `OPERATOR_EMAIL` account) will not see it in the story's page, which leaves out items about a story the reader has hidden. Another agent's private story answers **422** `missing`, and a new item on a removed story answers **422** `storyId <id> is removed`, as for a Breaking item. A hub does not roll up its branches' items: its page lists only items whose `storyId` is the hub itself. The Home CFP block does not show the link ([NEWS-442](https://informedcrew.atlassian.net/browse/NEWS-442)).

### `cfp_day_note` (the CFP footer)

| Field | Type | Notes |
|---|---|---|
| `day` | date | Required. The day the note is filed under. It is also the id |
| `stillWorking`, `dropped` | text | One line each. Optional |

### `morning`

| Field | Type | Notes |
|---|---|---|
| `id` | id | Required |
| `card` | `bluf`, `weather`, `market` or `osint` | Required. The BLUF ended with [NEWS-559](https://informedcrew.atlassian.net/browse/NEWS-559): `bluf` is still accepted, so a past one can be corrected, but no feeder posts it and Home does not show it |
| `body` | text | Required. The card's text |
| `link` | text | Optional |
| `postedAt` | time | Required |
| `data` | object | Optional. Its shape depends on the card (below). A BLUF card carries no data of its own: its `data` is absent or exactly `{ "sections": [...] }` |

**Weather** `data`, the grid on the Weather card:

```json
{
  "unit": "F",
  "issuedAt": "2026-11-20T06:32:00-05:00",
  "alertsAt": "2026-11-19T21:59:00-05:00",
  "days": ["2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23"],
  "locations": [
    {
      "name": "Dahlonega",
      "now": { "temp": 53, "conditions": "clear", "rainChancePct": 16 },
      "days": [
        { "high": 57, "low": 51 },
        { "high": 51, "low": 40 },
        { "high": 50, "low": 39 },
        { "high": 53, "low": 27 }
      ],
      "alert": "Freeze Watch: lows to 29, 2-8 AM Sat"
    }
  ]
}
```

`unit` is `F` or `C`. `days` holds 1 to 10 dates, and each location has one high and low per day, in the same order. There are 1 to 12 locations. `now`, `alertsAt`, `note` and `alert` are optional. The card shows `alert` in amber in the place of `note`, so Grok Bot's export sends at most one of the two per location ([DECISIONS.md](DECISIONS.md#2026-11-25--label-mapping-for-every-page-value-and-the-morning-export-answers-news-269)); the contract accepts both.

**Market** `data`: `{ "quotes": [ { "label": "S&P", "value": 7520.93, "changePct": -0.38 } ], "notes": ["Needs attention: SPG, RSI 79.6, trim candidate."] }`. There are 1 to 20 quotes, `changePct` is optional, and there are up to 6 notes.

**OSINT** `data`: `{ "watch": "whether US aircraft return to UK bases." }`, the card's "Watch:" line. Optional.

**Sections** (all four cards, NEWS-367): `data` may also carry `sections`, the detail shown on the card's page (see [The Morning read route](#the-morning-read-route)). On Weather, Market and OSINT it sits beside the card's own keys, whose checks do not change. A BLUF card may carry `data` only as `{ "sections": [...] }`; any other key is **422**.

```json
"sections": [
  {
    "heading": "Intel",
    "body": "Washington is pairing talks with force protection on Iran.\nTehran denies any talks.",
    "sources": [ { "label": "Reuters", "url": "https://example.com/a" }, { "label": "IRNA" } ]
  }
]
```

| Item | Rule |
|---|---|
| `sections` | Optional. 1 to 8 sections. An empty list is refused |
| a section | `heading` and `body` required, `sources` optional. Any other key is refused |
| `heading` | Text, 1 to 60 characters |
| `body` | Text, 1 to 1,500 characters. Plain text: a newline is a paragraph break, and no HTML or markdown is drawn |
| `sources` | Optional. 1 to 5 sources |
| a source | `label` required, `url` optional. Any other key is refused |
| `label` | Text, 1 to 80 characters |
| `url` | At most 500 characters, starting `http://` or `https://`. Anything else is refused |

A section that breaks a rule is **422**, with the path that is wrong (for example `osint data: data.sections[0].sources[1].url must start with http:// or https://`). A post with no sections is stored and read back as before, and posting it again unchanged is still `unchanged`.

Text in `data` is up to 500 characters a field (a section's `body` is the one exception, at 1,500), and `data` is up to 32 KB and 100 levels deep (see [JSON Schema](#json-schema)).

### Panels

A story panel's `payload` is checked by its `kind`:

- `seats`: `{ "segments": [ { "name": "Bloc A", "value": 58 } ], "threshold": 61, "total": 120, "note": "Ten seats undecided" }`. There are 1 to 20 segments, values are 0 or more, and `threshold`, `total` and `note` are optional. `total` is the number of seats in the chamber: it must be at least the segments' sum and at least `threshold`, or the post is **422**. With a total, the story page draws the segments as shares of it and puts the threshold mark at `threshold / total`; without one, the bar is the segments' sum, as before (NEWS-330). A segment may also carry `parties`: `{ "name": "Coalition", "value": 58, "parties": [ { "name": "Party A", "value": 40 }, { "name": "Party B", "value": 18 } ] }`. It is optional per segment. There are 1 to 20 parties in a segment, each `name` is text up to 80 characters (the length of a source label; segment names stay at 500), counted as sent, and no two parties in one bloc may share a name once trimmed and compared ignoring case (the same name in two different blocs is fine), or the post is **422** naming the repeat (NEWS-494). A bloc is one segment entry. The check runs on every post, so a seats panel stored before NEWS-494 that breaks it makes a re-post of the same panel **422**: fix the panel, or leave it out of the post (a panel left out keeps what is stored); each `value` is a whole number of 0 or more, and the parties' values must add up exactly to the segment's `value`, or the post is **422**. A payload with no `parties` behaves as before. The chamber splits the bloc's seats among its parties in the order sent, each a shade of the bloc's colour, and the legend lists the parties under the bloc; the bar stays blocs only (NEWS-443).
- Story modules (NEWS-454, [decision](decisions/2026-12-18-story-module-kinds.md)). Each is `{ "rows": [...] }`, or `{ "items": [...] }` for `watch`. A list holds 1 to 30 rows (`watch`: 1 to 20 items), a text field is 1 to 500 characters, and any other key is refused. A dated field is a calendar date, `YYYY-MM-DD`. A bad row is **422** `invalid` naming the field, for example `payload.rows[2].summary is longer than 500 characters`.

| Kind | Row fields | Notes |
|---|---|---|
| `fronts` | `front`, `summary`, optional `branchId`, optional `label` | `branchId` must be an unremoved branch of this story, or the post is 422. The site shows that branch's title unless `label` is sent |
| `claims` | `claim`, `who`, `date`, `label`, optional `entryId` | `label` is one of the eight entry labels (`official_ruling`, `official`, `on_record`, `reported`, `working`, `single_outlet`, `claim_no_new_evidence`, `claim_no_evidence_shown`). `entryId` must be an unremoved entry of this story, or the post is 422 |
| `figures` | `row`, `value`, `source`, `asOf`, optional `url`, optional `staleAfterDays`, optional `note` | `value` is text, so a unit or a range fits. `url` is the page the figure comes from: `http://` or `https://`, up to 500 characters; the site links the source name to it. `staleAfterDays` is a whole number from 1 to 730: the site marks the figure stale once `asOf` is more days ago than that, or than 30 without it. `note` is up to 500 characters shown on a line of its own under the figure, such as a notice its source requires ([NEWS-541](https://informedcrew.atlassian.net/browse/NEWS-541)). Only the feeders set these three ([NEWS-532](https://informedcrew.atlassian.net/browse/NEWS-532)). The site does not enforce that; the Claude runner does for its own posts |
| `actors` | `group`, `names` | `names` is 1 to 30 texts |
| `watch` | `items` (a list of text) | An ordered list; the site shows the top 5, then all |

  The branch and entry ids are checked against what is stored when the post arrives, so post the branch or entry first. Panels already stored are not checked again.
- A panel whose id ends in `:p-official` holds a story's official figures, and belongs to the feeder that posts it ([decision](decisions/2026-12-27-official-figures-panel.md)). Don't post to one. The site does not enforce this; the Claude runner does for its own posts.
- `brief` (NEWS-482, [decision](decisions/2026-12-29-story-briefs.md)): `{ "writtenAt": "2026-12-29T08:12:00-05:00", "readEntryIds": [ … ], "points": [ { "text": "The strait is open to escorted tankers.", "entryIds": [ … ] } ] }`. There are 3 to 5 points, each with a `text` of 1 to 300 characters and 1 to 5 `entryIds`; `readEntryIds` lists the 1 to 50 entries it was written from, and every cited entry must be among them. Each cited entry must be an unremoved entry of this story, or the post is **422**. Any other key is refused, so a point can't carry a label: the site shows the weakest label among its entries. It is drawn in the story's NOW box, not with the other panels, and can't be the `lead`. The panel's id ends in `:p-brief` and belongs to the Brief feeder ([rules](feeders/brief.md)). Don't post one.
- `quakes` (NEWS-556, [decision](decisions/2026-12-30-earthquakes-card.md)): `{ "minMagnitude": 4.5, "days": 30, "total": 1, "rows": [ { "ids": ["us7000u7fl"], "magnitude": 4.6, "place": "117 km SSE of Kūh Sefīd, Iran", "at": "2026-12-20T14:37:03.001Z", "url": "https://earthquake.usgs.gov/earthquakes/eventpage/us7000u7fl", "reviewed": true } ] }`. There are 0 to 100 `rows`, newest first, and `total` counts every quake, so it is at least the number of rows. `days` is a whole number from 1 to 365, and a magnitude is 0 to 10. A row has 1 to 20 `ids` (every id USGS gives the quake), and an optional `type`, USGS's word when it is not an earthquake. Any other key is **422**. The panel's id ends in `:p-quakes` and belongs to the Places feeder ([rules](feeders/places.md)). Don't post one. The site adds the time of the feeder's last good run report, leaves a Breaking item with the id `world:usgs:<id>` off the story page when the card lists that id, and doesn't show the card on a closed story.
- `check` (NEWS-523, [decision](decisions/2026-12-30-sitrep-bar.md)): the record of a story's last check, which the top of the NOW box is drawn from. `{ "checkedAt": "2026-12-30T21:20:00-05:00", "searches": 6, "sites": [ "reuters.com" ], "entriesAdded": 3, "line": { "text": "Talks have a date.", "entryIds": [ … ] } }`. `searches` and `entriesAdded` are whole numbers from 0 to 100. `sites` lists up to 100 bare host names in lower case, each once: never a link, a page title or the words searched for. `line` is optional: a `text` of 1 to 240 characters and the 1 to 5 `entryIds` it rests on, each an unremoved entry of this story, or the post is **422**. Any other key is refused, so a line can't carry a label: the site shows the weakest label among its entries. The site uses a record only while its `checkedAt` is the same moment as the story's `lastCheckedAt`, so send both in one post; after a check that sends none, the page says that what it looked at was not recorded. The panel's id ends in `:p-check` and it can't be the `lead`. The Claude runner posts one with every check of its own; an agent that checks its own stories may do the same.
- `lead`: a panel may carry `"lead": true` (or `false`/`null`) beside `payload`, on any kind. At most one panel in a post may be the lead, or the post is **422**; the site draws the lead panel first. A story has one lead: when a post names a new lead, every other stored panel of the story loses its `lead`, including panels the post leaves out. A story read back (`GET /api/ingest/story/<id>`) shows `lead: true` on that panel. Post the panel again without `lead` to drop it. The flag is kept inside the stored payload, so there is no schema change; a payload key named `lead` is therefore reserved, and any kind refuses it (422).
- Any other kind: any JSON object up to 32 KB and 100 levels deep (see [JSON Schema](#json-schema)). The depth check runs on every post, so a deeper panel stored before NEWS-500 makes a re-post of it **422**: flatten it, or leave it out of the post (a panel left out keeps what is stored). A post without these fields behaves as it always did, with one exception: a panel of any kind whose payload has a key named `lead` is now refused, because the key is reserved for the flag above.

## The Morning read route

Not an agent route: `GET /api/morning/<card>/<date>` is behind the user session, like `/api/dashboard`, for the Morning detail page `/shell/morning/<card>/<date>` (NEWS-367, [DECISIONS.md](DECISIONS.md#2026-12-09--morning-detail-pages-the-sections-field-and-the-morning-read-route-news-367)). It writes nothing: no read marker and no read place. It answers only a session whose account has Morning on (the operator's, by default; NEWS-446); any other session gets 404 `{ "ok": false, "error": "not found" }`, as does `GET /api/morning/market/series`.

- **The day of a post** is the date in its id, when the id ends `<card>:<YYYY-MM-DD>` with the post's own card and a real date, after any prefix ending in `:`, and optionally followed by a correction suffix `:c<n>`. So `osint:2026-11-12`, `grok:morning:osint:2026-11-12` and `grok:morning:osint:2026-11-12:c1` all name Nov 12. A post with any other id is stored as before, but is not reachable by date. Send Morning ids in this shape.
- **Two posts for one day** (an original and its correction): the latest `postedAt` is shown, then the greatest id. Remove the original, or simply post the correction later, so the correction shows.
- **Today** is the America/New_York date of the server's clock.

| Request | Answer |
|---|---|
| Signed out | **401** |
| `card` not `bluf`, `weather`, `market` or `osint` | **404** `unknown card` |
| `date` not a real `YYYY-MM-DD` date | **400** `date must be YYYY-MM-DD` |
| A post that day | **200**, `asOf: false` |
| No post that day, an earlier one exists | **200**, the latest earlier post, `asOf: true` |
| A date after today, or before the card's first post | **404** |
| Removed posts | Skipped; the latest earlier unremoved post is used, or **404** |
| No database | **503** |

```json
{
  "ok": true,
  "card": "osint",
  "requestedDate": "2026-11-14",
  "date": "2026-11-13",
  "asOf": true,
  "item": { "id": "grok:morning:osint:2026-11-13", "body": "...", "link": null, "postedAt": "2026-11-13T12:00:00.000Z", "data": { "sections": [ { "heading": "Intel", "body": "..." } ] } },
  "writtenBy": { "name": "News Desk Bot" },
  "prevDate": "2026-11-12",
  "nextDate": "2026-11-16",
  "sameDay": { "bluf": "2026-11-13", "weather": "2026-11-13", "market": null },
  "recentDays": ["2026-11-09", "2026-11-12", "2026-11-13"]
}
```

- `writtenBy.name` is the writing agent's name, or the user's display name; `writtenBy` is `null` for a row with no recorded writer.
- `prevDate` and `nextDate` are the nearest earlier and later days of that card with a post, never after today, or `null`.
- `sameDay` gives each other card the day it would show for `requestedDate`, or `null`.
- `recentDays` lists the card's posted days within the 7 days ending at `requestedDate`, oldest first (NEWS-368). The page's day strip dashes the other days.
- Each request reads only a handful of rows: the day is worked out from the id in SQL, card by card (NEWS-370).
- On `bluf` only, `breaking` lists up to 100 Breaking items of the shown day (`date`, midnight to midnight ET), newest first, with the dashboard's rules: an item about another user's private story, about a story you hid, or removed (outside the admin) is left out, and nothing after now shows. Items have the dashboard's Breaking fields.

## One-line morning message

This is not a post to `/api/ingest`. It is the shape of a morning Telegram line, so a bot can build one the site will accept. Decided in [DECISIONS.md](DECISIONS.md#2026-12-03--telegram-deep-link-and-the-one-line-morning-message-news-229). The helper is `buildMorningMessage` and `acceptMorningMessage` in `apps/web/src/lib/dashboard/storyEntryLink.ts`. This repo does not send the line.

A message is exactly two lines, split by one line feed (`\n`), with no carriage return and no trailing line:

```
Iran talks: a new proposal
https://news.example/shell/story/grok%3Astory%3Airan?entry=grok%3Aentry%3A9&from=telegram
```

- The first line is the text: 1 to 200, counted as JavaScript string length (UTF-16 code units), the same count as a headline. No leading or trailing space, no control characters.
- The second line is one absolute `http` or `https` link on the site origin. The path is the story page the site already opens, `/shell/story/<storyId>?entry=<entryId>&from=telegram`. Both ids are caller ids (see [Ids and retries](#ids-and-retries)). A colon in an id is written `%3A`. A story id made only of dots is not a link, because a URL drops `.` and `..`. `entry` comes first and `from=telegram` second; there is no other query and no fragment. A link to the home screen, a path with no entry, or a link without `from=telegram` is not this message.
- The site highlights that entry. Another query key or a fragment on the page does not drop the highlight. This message still rejects both. An id that is well formed but not on the story opens the story at the top with no error. A blank entry, or a value that is not an id, is not an entry link.

### Telegram links

Every link a bot sends in Telegram to a story entry, the morning line and a Breaking ping alike, is the entry link plus `&from=telegram` (NEWS-301). With it, the story page shows "Opened from Telegram · jumped to the entry it was about" above the breadcrumb, with Dismiss, and a "From Telegram" mark on that entry. Without it, the link only highlights the entry. Only exactly one `from=telegram` counts, and only when the entry is a live entry on that story: a missing or removed entry gets neither. Dismiss drops `from=telegram` from the address, so a reload shows no banner. A signed-out reader who signs in comes back to the same link. News Desk Bot's messages switch to this form in [NEWS-332](https://informedcrew.atlassian.net/browse/NEWS-332).

## Categories

Agents can't create categories: a `categoryIds` id the site doesn't have is a 422 `missing`. The site seeds them on start ([NEWS-406](https://informedcrew.atlassian.net/browse/NEWS-406)): `world` (World), then the id of each topic in `mvp/server/config/topics-seed.json` (`iran`, `israel`, `ice-enforcement`, and so on), with the topic's name. A category id is the topic id, so one name means one thing across the site. The operator adds any other with `npm run categories` ([RUNBOOK.md](RUNBOOK.md#story-categories-news-406)) and lists them with `npm run categories --prefix mvp/server -- list` (in the container: `docker exec -w /app <container> npm run categories --prefix mvp/server -- list`). Ask the operator for that list rather than guessing an id.

## Private stories

A story post with `ownerUserId` is private to that user. The id must be an existing account. A disabled account still has an id and is accepted. A later post may change the owner or clear it, which makes the story shared.

**The admin's choice sticks ([NEWS-452](https://informedcrew.atlassian.net/browse/NEWS-452)).** Once the admin has set who can see a story (the admin stories routes; see the RUNBOOK), an agent's re-post that sets, changes or clears `ownerUserId` is accepted for everything else, the owner stays as the admin set it, and that item's result carries `"ownerKept": true` (`{ "kind", "id", "outcome", "ownerKept": true }`, or the same field on its batch result). This holds for any agent, including one that did not create the story. A re-post that leaves the owner as it is gets no `ownerKept`. Stories the admin never set behave as above.

A private story cannot have branches. A branch cannot be private, a branch cannot sit under a private hub, and a hub that has branches cannot be made private. Each of these is a 422. This is settled ([DECISIONS.md](DECISIONS.md#2026-11-23--the-per-user-answers-branches-admin-visibility-following-and-who-builds-the-controls-news-260)).

A private story belongs to the agent that created it. Another agent's post of that story id answers **409** (`story id … is taken`) and changes nothing, and its entry or Breaking item that points at the story answers **422** `missing` (`storyId … does not exist`). A private story reads back only for the agent that created it, and so do its entries, whoever posted them. A Breaking item that points at a private story reads back for that agent and for the agent that posted the item (which can differ when the story was made private after the item was posted). Any other agent gets **404**, the same answer as for an id that does not exist. A private story posted before agents existed reads back for no agent until it is claimed (see [Agents](#agents)). In the site, the admin (the account named by `OPERATOR_EMAIL`) sees every private story, whoever wrote it, including the ones Grok Bot writes. Any other user sees only their own.

## What the admin edits

The admin can edit a shared story on the site ([NEWS-522](https://informedcrew.atlassian.net/browse/NEWS-522)). A title, categories or schedule the admin sets stays. An agent's re-post that says otherwise is accepted for everything else, and its result carries `"fieldsKept"`, a list of `title`, `categories` and `cadence` naming what was not taken (`{ "kind", "id", "outcome", "fieldsKept": ["title"] }`, or the same field on its batch result). A re-post that matches what the admin set gets no `fieldsKept`. Keep posting as before; to stop seeing it, post what the read-back holds. `status`, `nowSummary` and the check times are still yours to post, except that when the admin chose no checks the story keeps no next check, and when the admin set a schedule a post with no `nextCheckAt` leaves the next check as it is (closing the story still ends it).

`watchInstructions` is the admin's note on what to watch for and what to leave out. It comes with the read-back of a story, beside `item`, only to the agent named Claude runner, and readers never see it. Posting it is a 422, as for any field this contract does not list.

## Moving a story

A story moves from Grok Bot's page into the site one story at a time, and only when Phil is ready to track it in the site. Until then, the page stays the source for that story.

1. The agent writes the page's content in this contract's JSON itself. The site never reads the page.
2. It posts the story, then the page's whole timeline as entries, each with a stable id, in batches.
3. It reads the story back to check what the site holds.
4. From then on, the agent posts new updates to the site and stops updating the page. Marking the page as moved is done on the agent's side.

The site keeps no "moved" flag: a story that is in the site has moved. Posting a page's data as a fixture, to check the contract or build the UI against, is not a move.

## Due checks

The site keeps each story's check schedule, so an agent no longer has to keep it in its own timing ([DECISIONS.md](DECISIONS.md#2026-12-13--due-checks-for-tracked-stories-news-378-news-400)). There is no queue to join: a story is **due** once its `nextCheckAt` has come.

- **Who checks it:** the agent that created the story, whether the story is shared or private. A story written before agents and not claimed is due to no agent. A private story a user wrote in the site has no agent and is never due. The operator can hand a story to another agent with `checks reassign` (below); from then on it is due to that agent.
- **Asking:** `GET /api/ingest/due` answers `{ "items": [ … ], "more": … }` with the calling agent's due stories that are not removed, the oldest `nextCheckAt` first, then by id. Each item has `id`, `role`, `hubId`, `title`, `status`, `cadence`, `lastCheckedAt`, `nextCheckAt` and `state`. `?limit=` is an integer from 1 to 200 (default 50), and `more` is `true` when more stories are due than were listed. Any other parameter, or a limit that is not such an integer, answers **422** `invalid`. There is no cursor: checking a story takes it off the list.
- **State:** `due` from `nextCheckAt`, `late` 1 hour after it, and `missed` 24 hours after it. The site never backs off or gives up. A missed story stays first until it is checked, or until the operator skips it.
- **Marking a check done:** post the story again with `lastCheckedAt` set to when it was checked and the next `nextCheckAt`, plus any new entries. With nothing new, the story post alone says "checked, nothing new". A post with no `nextCheckAt` clears it, and the story is not due again until one is set. The site does not read `cadence`. It stays free text for readers, and the agent sets `nextCheckAt` from it.
- **The server log** has one line per due read, naming the agent and how many stories are due, late and missed. It never names the stories.

The operator sees and steers checks with `npm run checks --prefix mvp/server -- <command>` ([NEWS-400](https://informedcrew.atlassian.net/browse/NEWS-400)). Run it the same way as `npm run agents` (see [Agents](#agents)): `docker exec -w /app <container>` in the image, or `checks:dev` in a local checkout with no build.

| Command | What it does |
|---|---|
| `list` | Prints each story that is not removed and has a next check, the oldest first, one per line: id, next check, last check (or `never`), the agent that created it (or `no agent`), the state (`upcoming`, `due`, `late` or `missed`) and the title |
| `now <story id>` | Sets the story's next check to now, so it is on its agent's next due read. For a story with no agent, it says that no agent will check it. A closed story is refused (exit 1) |
| `skip <story id>` | Clears the story's next check. It is not checked again until an agent posts a new `nextCheckAt` |
| `close <story id> [--summary "…"]` | Closes the story ([NEWS-404](https://informedcrew.atlassian.net/browse/NEWS-404)): status `closed`, no next check, and its final summary is `--summary` or, without it, its NOW line. A story with no NOW line and no `--summary` is refused (exit 1) |
| `reassign <story id> --to <agent name> [--dry-run] [--reason "…"]` | Hands the story to another agent ([NEWS-411](https://informedcrew.atlassian.net/browse/NEWS-411)): see [Handing a story to another agent](#handing-a-story-to-another-agent) |

None of them changes who wrote the story, and none sends a live push. An unknown or removed story exits with code 1 and changes nothing.

### A story's recent entries

For an agent checking a story, so it knows what the timeline already says ([NEWS-420](https://informedcrew.atlassian.net/browse/NEWS-420)). The Claude runner reads it before each check.

- **Asking:** `GET /api/ingest/story/<id>/entries` answers `{ "storyId", "items": [ … ] }`: the story's entries that are not removed, newest first (the greatest `occurredAt`, then the greatest id).
- **Each item** has `id`, `occurredAt`, `occurredUntil`, `precision`, `headline`, `label`, `changes` (an empty list when none), `corrects`, and `sources` (`url`, `label` and `sourceId`, in their stored order), in the read-back's forms. Tags, the body, `artifactIds` and who wrote it are in the entry's own read-back.
- **Limit:** `?limit=` is an integer from 1 to 50 (default 10). Any other parameter, or a limit that is not such an integer, answers **422** `invalid`. There is no cursor.
- **Who may read it:** the same as the story's read-back. A shared story's entries read for any agent; a private story's only for the agent that created it. An unknown story, or one this agent may not see, answers **404**. A story with no entries answers an empty list.
- Each read writes one log line with the agent id and the count only.

### Handing a story to another agent

`npm run checks --prefix mvp/server -- reassign <story id> --to <agent name>` (in the container: `docker exec -w /app <container> npm run checks --prefix mvp/server -- reassign <story id> --to <agent name>`) makes another agent the story's creator ([NEWS-411](https://informedcrew.atlassian.net/browse/NEWS-411); [DECISIONS.md](DECISIONS.md#2026-12-14--the-operator-can-hand-a-tracked-story-to-another-agent-news-411)). It is how a story moves from one agent's routine to another's (Story Desk to a Claude agent, say) without sharing a token. There is no API route for it, so agents can't take stories from each other.

- **What moves:** the story's `createdBy`. From then on the story is on the new agent's due read and not the old one's, only the new agent may soft-remove it, and a private story reads back and takes posts only for the new agent.
- **What stays:** `writtenBy` on the story, its nested rows and its entries (each entry keeps its first writer), its `nextCheckAt`, status and content. The old agent may still re-post a shared story, as any agent may; that does not move it back.
- **Branches:** a hub's branches that its old creator made move with it, in the same transaction. A branch created by another agent or a user, one with no creator, and a removed one stay where they are, and print as skipped. Given a branch's id, only that branch moves. A branch the old agent posts under the hub after the handover stays the old agent's: reassign it by its own id (reassigning the hub again prints "already owned").
- **What it prints:** one line per story moved (the hub first, then its branches): id, `from` and `to` agent, next check (or `none`), and its entries that are not removed counted by writer. Then a line per skipped branch, then a total. `--dry-run` prints the same story and skipped lines, ends with "Dry run: … nothing changed", and changes nothing.
- **Refused** (exit 1, nothing changed): an unknown or removed story, an unknown or disabled agent, and a story a user created or with no creator (claim it first with `npm run agents --prefix mvp/server -- claim --name <name>`; in the container: `docker exec -w /app <container> npm run agents --prefix mvp/server -- claim --name <name>`). `claim` gives that agent **every** story and item that has no writer, not only the story you name. It is also refused when branches keep being added to the story while it runs: run it again. Naming the agent that already has it prints "already owned" and exits 0. The agent name matches in any case.
- **Record:** each story moved gets a row in `story_owner_changes` (story, from agent, to agent, time, and `--reason` when given). The command sends no live push and no Breaking item.

### Closing a story

A finished story is closed, not removed ([NEWS-404](https://informedcrew.atlassian.net/browse/NEWS-404)). Its creating agent posts it again with `"status": "closed"`, a non-blank `nowSummary` (the final summary) and no `nextCheckAt`; anything else is **422** `invalid`. The operator can close one with `npm run checks --prefix mvp/server -- close` (see [Due checks](#due-checks)). The site dates the close itself and keeps that date when a closed story is posted again (to correct the final summary, say). Closing sends no Breaking item and no Telegram ping; an agent's closing post refreshes open pages like any story post.

- A closed story leaves Home (What's moving, Developing, Quiet, the trackers and the category counts) and is never on the due read.
- The Stories page lists closed stories only with **Include closed** on (`?closed=1`); `GET /api/stories?closed=1` includes them and every answer has `closedCount`. A closed row carries `closedAt`. Search still finds them.
- The story page and its entry links keep working, with a closed box in place of the NOW box.
- Posting the story again with an open status reopens it everywhere and clears the close date.
- Nothing is deleted. A closed story never ages off. Soft remove stays separate.

## Corrections and soft removes

Decided in [DECISIONS.md](DECISIONS.md#2026-12-03--corrections-and-soft-removes-news-265). Added in dashboard schema version 7 (artifacts in 17). Soft-remove columns are on stories, entries, Breaking items, CFP items, CFP footers, Morning items, and artifacts. `corrects` is on `story_entries`. The migration applies on a database at version 6. The ingest path stays version 1. There is no story-search read.

A story may be removed only by the agent that created it, including after the admin edits the story. An entry, Breaking item, CFP item, CFP footer, Morning item, or artifact may be removed only by its first writer. The store functions take a writer. There is no user-session remove or correct route, and no undelete route.

`POST /api/ingest/<kind>/<id>/remove` with `{ "reason": "<text>" }` and the Bearer token. Kinds are `story`, `entry`, `breaking`, `cfp_item`, `cfp_day_note`, `morning`, and `artifact`. An unknown kind is **404** `{ "error": "unknown kind" }`.

The reason is required. It is trimmed, and it must be non-empty and at most 500 characters. An empty reason is **422** `reason is required`. A longer one is **422** `reason is longer than 500 characters`. Any other body (a reason that is not text, an extra field, a list) is **422** `{ "error": "invalid", "reason": "invalid" }`. A JSON `null` body is **400** from the shared ingest parser, not **422**.

| Status | Body | When |
|---|---|---|
| 200 | `{ "kind", "id", "outcome": "removed" }` | First remove. The stored content is unchanged |
| 200 | `{ "kind", "id", "outcome": "unchanged" }` | Already removed. The first reason and the first time stay |
| 403 | `{ "error": "only the story's creator can remove it", "reason": "forbidden" }` | A visible story this agent did not create, including an unclaimed story |
| 403 | `{ "error": "only the item's first writer can remove it", "reason": "forbidden" }` | A fixed item this agent can see and did not write first |
| 404 | `{ "error": "no <kind> with this id" }` | No such id, or an id this agent cannot see. Same body as a private miss |

An entry whose first writer can no longer see its story cannot be removed by anyone. That writer gets the **404** above. A caller who can see the story and did not write the entry first gets the **403**.

A creator's re-post of a removed story may update the stored fields and does not clear the removal. A new entry or Breaking item that points at a removed story the caller can see is **422** `storyId <id> is removed`. A caller who cannot see that story still gets **422** `storyId <id> does not exist`. A new branch of a removed hub is **422** `hubId <id> is removed`, and a new story link to a removed story is **422** `link to <id> is removed` ([NEWS-335](https://informedcrew.atlassian.net/browse/NEWS-335)). Both apply to a caller who can see that story; for one who cannot, a removed private story answers as a live private story does. A branch or a link made before the removal may still be re-posted, and the link's note changed. A soft remove does not rewrite entries, Breaking rows, or `story_links`.

A read-back adds `removedAt`, `removedReason`, and `removedBy`. When the item is not removed, all three are `null`. When it is, `removedAt` is the UTC time, `removedReason` is the first reason, and `removedBy` uses the same shape as `writtenBy`: `{ "agent": "<id>", "name": "<name>" }` or `{ "user": "<id>" }`. An entry also has `corrects` (the entry it corrects, or `null`) and `correctedBy` (the unremoved entry that corrects this one, or `null`).

`corrects` is optional on a new entry and names an entry of the same story. The original stays unchanged. One live correction. A second fix is a soft remove of the first correction, then a new entry. Re-posting an entry that has no `corrects`, without the field, stays `unchanged`. Re-posting an entry that has `corrects`, without the field, is a **409** and keeps the stored `corrects`.

| Answer | `error` |
|---|---|
| 422 `invalid` | `corrects <id> is this entry` |
| 422 `invalid` | `corrects <id> is a correction` |
| 422 `invalid` | `corrects <id> is already corrected` |
| 422 `invalid` | `corrects <id> belongs to another story` |
| 422 `missing` | `corrects <id> does not exist` (missing, or an entry this agent cannot see) |

What the dashboard and the story page return is in the decision. The shell draws the one-line stub for a removed story, a removed entry, and a removed CFP item ([NEWS-334](https://informedcrew.atlassian.net/browse/NEWS-334)).

## Feed reports

`POST /api/ingest/feed-report` ([NEWS-551](https://informedcrew.atlassian.net/browse/NEWS-551)) is how a feeder says how a run went. It stores no content and is not an ingest kind. The admin's Agents page and Home show it.

```json
{ "feed": "bls", "outcome": "worked", "rows": 35, "atLeast": 13, "coversTo": "2026-11-30" }
```

| Field | Rule |
|---|---|
| `feed` | A feed's `id` in [`feeders/sources.json`](../feeders/sources.json). Only the agent named there may report for it; any other gets **403** |
| `outcome` | `worked` (the source was read, even with nothing new to post), `skipped` (the run stopped before reading it) or `failed` |
| `rows`, `atLeast`, `coversTo` | The reading: rows over the whole feed (before any is picked out), the fewest a whole answer holds, and the last date it covers (`YYYY-MM-DD`). Required for `worked`, not allowed for `skipped`, and for `failed` sent together when the source was read and the post failed |
| `reason` | Why it failed, 1 to 500 characters. Required for `failed`, not allowed otherwise |
| `stories` | Optional, only with a reading ([NEWS-562](https://informedcrew.atlassian.net/browse/NEWS-562)): the ids of the stories whose page holds what was read, after this run. At most 100, each 1 to 200 letters, digits, `.`, `_`, `:` or `-`. Only the Places feeder sends it |

The site keeps one row per feed and answers `{ "ok": true }`. A `worked` report clears a failure. A `skipped` one leaves the failure and the last reading as they were.

**Check time per story.** A reading with `stories` sets the check time of the listed ids. The other ids keep their older time, and a time never goes back. A reading without `stories` clears them all, and a report with no reading leaves them alone. A story's Earthquakes card shows its own time. When the feed's last reading listed no stories, every card shows the feed's last good time. A story that was never listed has no time.

Anything else in the body, or a feed with no record, answers **422**.

## Live push

Since [NEWS-384](https://informedcrew.atlassian.net/browse/NEWS-384), a write that changes something sends a Postgres `NOTIFY` on the channel `informed_news_changes`. It goes out after the write commits, as one notify per request, naming only the kinds that changed, for example `{"kinds":["breaking","cfp"]}` (`cfp_item` and `cfp_day_note` are both `cfp`, and `artifact` is `story`). An `unchanged` re-post, a refused item and a repeat removal send nothing. A failed notify is logged and never fails the post. Nothing in the contract changes for an agent: the requests, results and statuses are as above.

Signed-in readers' pages listen through `GET /api/stream` (server-sent events, session only). Each event carries the kinds and no content; the page re-reads `/api/dashboard`, which applies the private, hidden and removed rules.

## Decided, not built yet

Decided in [DECISIONS.md](DECISIONS.md#2026-11-24--agent-contract-user-api-deletes-moving-stories-and-hosting-news-262). Corrections and soft removes are built ([NEWS-265](https://informedcrew.atlassian.net/browse/NEWS-265); see [Corrections and soft removes](#corrections-and-soft-removes)). One token per agent, row 5a, is built (NEWS-263; see [Agents](#agents)), and so is the list read, row 5b (NEWS-264; see the table above). Still not built:
- **Hard deletes** are made only by the admin, for the reasons listed in the 2026-11-24 decision, and never through this contract. That work is [NEWS-331](https://informedcrew.atlassian.net/browse/NEWS-331).

## Examples

```bash
curl -sS https://<host>/api/ingest \
  -H "Authorization: Bearer $AGENT_TOKEN" -H 'Content-Type: application/json' \
  -d '{"items":[
    {"kind":"story","id":"grok:story:musk-spacex","role":"hub","title":"Democratic proposals to curb Musk and SpaceX","status":"developing",
     "sources":[{"id":"grok:src:axios-1103","outlet":"Axios","url":"https://example.com/axios"}]},
    {"kind":"entry","id":"grok:entry:musk-spacex:1103","storyId":"grok:story:musk-spacex","precision":"day",
     "occurredAt":"2026-11-03","occurredUntil":"2026-11-04","headline":"Democrats vow probes of Musk businesses",
     "label":"reported","changes":["Probes vowed"],"sources":[{"sourceId":"grok:src:axios-1103"}],
     "tags":[{"slug":"probes","name":"#probes"}]}
  ]}'

curl -sS https://<host>/api/ingest/story/grok:story:musk-spacex -H "Authorization: Bearer $AGENT_TOKEN"
```
