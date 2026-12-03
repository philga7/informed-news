# NEWS-265 — Corrections and soft removes

Approach: SDD. Spec: Phil's Dec 3, 2026 brief (this plan) and the amended NEWS-265 description. NEWS-331 (hard deletes, the hard-delete log, the cascade, `users delete`) is out of scope. Do not start it.

Kinds in `mvp/server/src/ingest/parse.ts` match the brief: `story`, `entry`, `breaking`, `cfp_item`, `cfp_day_note`, `morning`. No mismatch.

There is no story-search read. Nothing to filter. Say so in INGEST.md.

## Global constraints

- Schema version becomes 7. Do not edit `SCHEMA_HASHES` lines 3–6 in `schemaV3.test.ts`. Add line 7 only.
- Do not touch `mvp/.env`, `mvp/data/`, the informed-news-data volume, `apps/web`, or anything under `.github/workflows`.
- No hard-delete route, no hard-delete log line, no row deletes, no `users delete`, no undelete route, no session remove or correct route.
- Store functions take a `Writer` (`mvp/server/src/store/postgres/writer.ts`). Row 16 will call them later.
- Removal updates only `removed_at`, `removed_by_agent_id`, `removed_by_user_id`, `removed_reason` on the one row. It does not change stored content and does not rewrite entries, Breaking rows, or `story_links`.
- A story's owner is its creator (`created_by_agent_id` / `created_by_user_id`). A fixed item's owner is its first writer (`written_by_*`). An unclaimed story (no creator) that the caller can see is **403**, not 422.
- Private miss matches ingest read-back: the caller who cannot see the row gets **404** `{ "error": "no <kind> with this id" }`, the same body as a missing id. Do not say that it is private or removed.
- Stub text is `Removed on YYYY-MM-DD: <reason>`. The date is the `removed_at` calendar day in `America/New_York` (same rules as `todayInNewYork` in `storyRailRead.ts`). Example: `2026-12-03T15:00:00.000Z` is `2026-12-03`.
- `removedBy` on an ingest read-back uses the NEWS-275 shape: `{ "agent": "<id>", "name": "<name>" }`, `{ "user": "<id>" }`, or `null`. Resolve it in the same `writerName` call as the row's other writers.
- Errors never contain SQL, constraint names, or table names.
- TDD: write the failing test, run it, see it fail for the reason the test names, then implement. Record RED and GREEN in the report.
- New test files must be added to the `test` script in `mvp/server/package.json` or CI will not run them. `schemaV7.test.ts` is the only new test file. Other tests go in the existing files named below.
- One commit per task, subject `feat(NEWS-265): <task>`. Do not push.

## Rulings (binding)

1. Unclaimed visible story or unclaimed visible fixed item: **403**. Message for a story: `only the story's creator can remove it`. Message for anything else: `only the item's first writer can remove it`.
2. Reason is trimmed. Empty after trim is 422 `reason is required`. Longer than 500 after trim is 422 `reason is longer than 500 characters`. The stored reason is the trimmed text. A body that is not an object, a reason that is not a string, or any field other than `reason` is 422 `invalid`.
3. Removing again, with the same or a different reason, returns 200 `unchanged` and keeps the first reason and the first `removed_at`. The caller must still be the owner. A caller who cannot see the row still gets 404. A caller who can see it but does not own it still gets 403.
4. Visibility matches `readIngested` in `ingestStore.ts`: a private story and its entries are visible only to the creating agent; a Breaking item on a private story is also visible to the agent that wrote the item; CFP and Morning are visible to every agent. An entry whose first writer is not the story's creator, on a story that writer can no longer see, cannot be removed by anyone. Do not invent a second owner. Leave it as a follow-up.
5. `corrects` uniqueness counts only a correction that is not itself removed: partial unique index `story_entries_one_live_correction` on `(corrects) WHERE corrects IS NOT NULL AND removed_at IS NULL`. Soft-removing the first correction frees the slot. The stored `corrects` value on that removed row stays. `correctedBy` is the id of the unremoved entry whose `corrects` equals this id, or `null`.
6. A removed entry may be the target of `corrects`. A correction entry (its own `corrects` is set) may not be a target, even after that correction entry is removed.
7. Pointing a new entry or Breaking item at a removed story is 422 `invalid` with `storyId <id> is removed`, and only after the existing visibility check. A caller who cannot see the story still gets the existing 422 `missing` (`does not exist`).
8. Dashboard latest-entry time and `newCount` skip removed entries for every viewer, so a removed entry is not news. The agent list's `latestEntry` does the same. CFP `newCount` is unchanged: a stub row still counts when its `roundup_at` is newer than the read place.
9. Reader UI is not this ticket. API shapes below are the contract. The shell is not edited. A follow-up may note that the shell assumes a full entry and a full CFP row.

## Task 1: Schema v7

Files:

- `mvp/server/src/store/postgres/schema.sql` — append after the v6 block.
- `mvp/server/src/store/postgres/dashboardStore.ts` — `DASHBOARD_SCHEMA_VERSION` is 7. Extend the version comment. confirmed CFP status is 6; corrections and soft removes (NEWS-265) are 7.
- `mvp/server/src/store/postgres/schemaV3.test.ts` — add hash 7 only.
- `mvp/server/src/store/postgres/schemaV7.test.ts` — new. Register it in `mvp/server/package.json` `test` immediately after `schemaV6.test.ts`.

SQL, idempotent, marker `-- Schema v7 (NEWS-265)`:

On `stories`, `story_entries`, `breaking_items`, `cfp_roundup_items`, `cfp_day_notes`, `morning_items`:

- `removed_at timestamptz`
- `removed_by_agent_id text REFERENCES agents (id)`
- `removed_by_user_id text REFERENCES users (id)`
- `removed_reason text`
- One named check `<table>_removal_complete`: all four are null, or `removed_at` is set, `removed_reason` is length 1 to 500, and exactly one of the two remover ids is set.

On `story_entries`:

- `corrects text REFERENCES story_entries (id)`
- Check `story_entries_corrects_not_self`: `corrects IS NULL OR corrects <> id`
- Unique index `story_entries_one_live_correction` on `(corrects) WHERE corrects IS NOT NULL AND removed_at IS NULL`

No trigger. No other indexes.

Tests, failing first:

- `schemaV7.test.ts`, shaped like `schemaV6.test.ts`: slice the file above the v7 marker, apply it, set `dashboard_schema_version` to 6, insert a story and an entry, assert a removal column is absent, run `ensureDashboardSchema`, assert version is `DASHBOARD_SCHEMA_VERSION`, the removal columns and `corrects` exist, a complete removal row is accepted, a half-set removal is rejected (`23514`), `corrects` pointing at the entry itself is rejected, two live corrections of one entry are rejected (`23505`), and running the migration again from version 6 still leaves version 7.
- The hash pin in `schemaV3.test.ts` fails after `schema.sql` changes until line 7 is the sha256 of the file with CRLF normalised. Compute it; do not hand-write a guess.

Do not add soft-remove behaviour in this task.

## Task 2: Soft-remove store and route

Files:

- `mvp/server/src/store/postgres/softRemove.ts` — new.
- `mvp/server/src/ingest/ingestRoutes.ts` — `POST /:kind/:id/remove`, registered with the other ingest routes, behind the existing token, schema, and agent middleware.
- Tests in `mvp/server/src/ingest/ingestRoutes.test.ts` (HTTP) and `mvp/server/src/store/postgres/ingestStore.test.ts` (store rules the route test does not cover). Follow the agent and pool helpers already in those files.

```ts
export class RemoveForbiddenError extends Error {
  readonly reason = 'forbidden' as const;
}

export function removedOnText(at: Date, reason: string): string;

export async function softRemove(
  pool: Pool,
  writer: Writer,
  kind: IngestKind,
  id: string,
  reason: string,
  now?: Date,
): Promise<{ outcome: 'removed' | 'unchanged' }>;
```

`now` defaults to `new Date()` and is what is stored in `removed_at` on the first remove. `removedOnText` does not import `storyRailRead`.

Route:

- Unknown kind: 404 `{ "error": "unknown kind" }`, same as the read-back.
- Bad reason: 422 `{ "error", "reason": "invalid" }` using the messages in ruling 2. Do not touch the database.
- Success: **200** `{ "kind", "id", "outcome": "removed" | "unchanged" }`. Both outcomes are 200.
- `RemoveForbiddenError`: 403 `{ "error": <message>, "reason": "forbidden" }`.
- Missing or not visible: 404 `{ "error": "no <kind> with this id" }`. Map a store `missing` error to that body. Do not leak a different message.
- `cfp_day_note` id is the day. An id that is not `YYYY-MM-DD` is 404, as the read-back already treats it.

Ownership and visibility: rulings 1, 3, and 4. Implement the visibility predicate the way `readIngested` does. Export nothing new from `ingestStore` unless the predicate is already a function you can call without a behaviour change.

Tests, failing first (HTTP unless noted):

- Creating agent `POST /api/ingest/story/<id>/remove` with `{ "reason": "wrong story" }` returns 200 `{ kind: "story", id, outcome: "removed" }`. The story title is unchanged. Entries, Breaking rows, and `story_links` for it are unchanged, and a branch of that hub is not removed.
- The same call again with a different reason returns 200 `unchanged`. The stored reason and `removed_at` are the first ones.
- Another agent, on a shared story it did not create: 403 and no removal columns set.
- Another agent, on a private story it cannot see: 404.
- Missing id: 404.
- Reason `""`, `"   "`, a number, an extra field, and a 501-character string: 422, and nothing is removed.
- A shared story with both creator columns null: 403.
- Store test: a `Writer` of `{ userId }` can remove a story that user created, and cannot remove one an agent created.
- Store test: the first writer can remove an entry, a Breaking item, a CFP item, a CFP footer (id is the day), and a Morning item. Another agent gets 403. Content columns are unchanged.
- Store test: the creator re-posts the removed story with a new title and gets `updated`. `removed_at` and `removed_reason` are still the first removal. No route field clears them.

No user-session route.

## Task 3: `corrects`, and posts that name a removed story

Files:

- `mvp/server/src/ingest/parse.ts` — optional `corrects` on an entry (string or null). Absent means null. Unknown on every other kind.
- `mvp/server/src/store/postgres/dashboardStore.ts` and `ingestStore.ts` — the entry record, insert, and `sameEntry` include `corrects`. Omitting it on a re-post is null, so an old entry whose `corrects` is null stays `unchanged`. A re-post that drops a stored `corrects` is a conflict.
- Tests in `ingestRoutes.test.ts` and, if a rule is easier at the store, `ingestStore.test.ts`.

On create only, when `corrects` is non-null, before insert:

- No such entry, or the entry is on a story this caller cannot see: 422 `missing`, `corrects <id> does not exist`.
- Entry of another story the caller can see: 422 `invalid`, `corrects <id> belongs to another story`.
- `corrects` equals this entry's id: 422 `invalid`, `corrects <id> is this entry`.
- The target's `corrects` is non-null: 422 `invalid`, `corrects <id> is a correction`.
- An unremoved entry already corrects the target: 422 `invalid`, `corrects <id> is already corrected`.

The original row is not updated. `correctedBy` is not a column.

Also, in `putEntry` and `putBreakingItem`, after the story is known to exist and to be visible to this caller: if that story's `removed_at` is set, throw 422 `invalid` `storyId <id> is removed`. Do this for a new row only. A re-post of an existing entry or Breaking item keeps today's `unchanged` / `conflict` behaviour and does not start failing because the story was removed later.

Tests, failing first:

- A new entry with `corrects` set to another entry of the same story is `created`. A read-back of the original has `correctedBy` equal to the new id. A read-back of the new entry has `corrects` set and `correctedBy: null`. The original headline is unchanged.
- 422 for: self, a target that is a correction, a target that already has a live correction, an entry of another visible story, a missing id, and an entry of a private story this caller cannot see (the missing wording, not the other-story wording).
- Soft-remove the first correction, then a second correction of the same original is `created`. `correctedBy` on the original is the second id. The removed correction's stored `corrects` is unchanged.
- Re-post an entry that has no `corrects`, without the field: `unchanged`.
- Re-post an entry that has `corrects`, without the field: 409, stored row unchanged.
- A new entry, and a new Breaking item, whose `storyId` is a story this caller removed: 422 `storyId <id> is removed`, and no row is written.
- Another agent's entry on that private removed story is still 422 `missing` (`does not exist`), not the removed wording.

`correctedBy` on the timeline is Task 6. This task's read-back assertion is `readIngested` / `GET /api/ingest/entry/:id`.

## Task 4: Ingest list and read-back

Files: `ingestStore.ts`, `ingestList.test.ts`, `ingestRoutes.test.ts`.

`GET /api/ingest/story` still returns removed stories the caller may see (every shared story, plus private stories that caller created), each with `removed: true` or `removed: false`. A removed private story of another agent stays off the list.

`latestEntry` is the newest entry with `removed_at` null (greatest `occurred_at`, then greatest id). When every entry is removed, `latestEntry` is null. The story still has `removed: false` if the story itself was not removed.

Read-back of every kind adds `removedAt` (ISO or null), `removedReason` (string or null), and `removedBy` (NEWS-275 writer or null). Not removed: all three null. Removed: all three set. One `writerName` query covers `writtenBy`, `createdBy` when present, and `removedBy`.

Tests, failing first:

- After the creating agent removes a shared story and a private story of its own, the list includes both with `removed: true`. Another agent's list includes the shared one with `removed: true` and not the private one.
- A story with two entries, the newer removed: `latestEntry.id` is the older one. Both entries removed: `latestEntry` is null.
- Read-back of a removed entry (and one removed CFP item) has `removedAt`, `removedReason`, and `removedBy: { agent, name }` of the remover. A live item has the three fields null.

## Task 5: Dashboard lists, Breaking, related rail

Files: `dashboardRead.ts`, `breakingRead.ts`, `storyRailRead.ts`, and their tests (`dashboardRoutes.test.ts` or the store tests those reads already use — extend the file that already holds the behaviour, do not add a test file).

Readers (not admin, including signed out):

- A removed story is absent from Developing, Quiet, and Hidden.
- A Breaking item is absent when the item is removed or its story is removed.
- A related-story rail link whose target is removed is absent. No id, no count, no stub. Same as a private or hidden target. Do not rewrite `story_links`.

Admin (`viewer.admin`, the `OPERATOR_EMAIL` account, already how these reads tell admin):

- The story stays in whichever of Developing, Quiet, or Hidden it would have occupied, with the original title and summary, plus `removed: { text }` where `text` is `removedOnText`. Live rows omit `removed` so existing deep equals keep passing.
- Breaking items that are removed, or whose story is removed, stay in the block with the original fields plus `removed: { text }`. Live items omit `removed`.
- Related links to a removed story stay, with the original title and note, plus `removed: { text }`. Live links omit `removed`.

Latest-entry time and story `newCount` skip removed entries for every viewer (ruling 8). A story that is not removed stays on the list when one of its entries is removed.

Tests, failing first:

- Reader dashboard: removed story missing from developing, quiet, and hidden. Admin: present, original title, `removed.text` matches `Removed on <date>: <reason>`.
- Reader Breaking: an item whose story is removed is absent, and a removed item whose story is not removed is absent. Admin sees both, original headline, with `removed.text`.
- Reader rail: a link to a removed story is absent and the response has no leftover id. Admin sees that link's original title and `removed.text`.
- A branch is not removed when its hub is. The branch stays on the reader list. (Hub-link stub text is Task 6.)
- Dashboard `latestEntryAt` / `newCount` ignore a removed entry.

## Task 6: Timeline and rail stubs, entry slot, CFP, Morning, footer

Files: `storyTimelineRead.ts`, `storyRailRead.ts`, `cfpRead.ts`, `dashboardRead.ts` (Morning SQL only if Task 5 did not), and the existing tests for those reads plus `storyTimelineRoutes.test.ts` / `storyRailRoutes.test.ts` if the HTTP body is what the assertion should see. The route already does `{ ok: true, ...result }` and 404 when the result is null. A stub is not null.

When the **story** is removed:

- A non-admin `readStoryTimeline` and `readStoryRail` return `{ removed: true, text }` and nothing else (no entries, no seats, no related). HTTP is 200 `{ ok: true, removed: true, text }`.
- Admin gets the original timeline (entries included) or rail, plus `removed: { at, reason, text }`. `at` is ISO. Live stories omit `removed`.

When one **entry** is removed and the story is not:

- The story stays. Non-admin: that slot in `entries` (same order) is `{ id, removed: true, text }` and has no headline, body, changes, citations, or tags. Other entries are unchanged.
- Admin: the original entry fields, plus `removed: { at, reason, text }`.

Every timeline entry that is not a stub includes `corrects: string | null` and `correctedBy: string | null`. Update existing deep-equal fixtures that list entry fields.

A branch whose hub is removed: non-admin timeline keeps `hubId` and sets `hubTitle` to null and `hubRemoved: { text }`. Admin keeps the original `hubTitle` and adds `hubRemoved: { text }`. A live hub omits `hubRemoved`. The branch's own entries stay.

CFP (`readCfp`): a removed item is `{ id, removed: true, text }` in its existing list position. Other item fields are omitted. The footer query skips removed notes (`removed_at IS NULL ORDER BY day DESC LIMIT 1`). When the latest day is removed, the previous unremoved day is the footer. When every note is removed, `footer` is null.

Morning (`MORNING_SQL`): `WHERE removed_at IS NULL` before the distinct-on, so each kind is the latest unremoved card. When every card of a kind is removed, that card is absent, as an empty kind is today.

Tests, failing first:

- Reader timeline and rail of a removed story are the stub, with the date in New York, and do not include the title or entries. Admin timeline includes the original title and entries and `removed.text`.
- Reader timeline of a live story with one removed entry: the story title is present, the removed slot is the stub, the other entry's headline is present.
- `correctedBy` on the original entry in the timeline equals the correction id.
- Reader CFP list contains the stub row and not the stored title. A removed footer day is skipped.
- Morning: a newer removed card is skipped and the older unremoved card of that kind is returned.
- Branch timeline: reader `hubRemoved.text` is the hub's stub and `hubTitle` is null; admin `hubTitle` is the original title.

## Task 7: Docs

No product code.

- `docs/ROADMAP.md` row 5c: Status **Done** (this change). Description drops hard deletes and `users delete` and points those at NEWS-331. Keep the corrections and soft-remove outcome.
- `docs/DECISIONS.md`: newest entry `## 2026-12-03 — Corrections and soft removes (NEWS-265)`, with **Decision**, **Why**, and **What it rules out**. Record Phil's five grill answers and rulings 1–9. Say hard deletes moved to NEWS-331. Do not edit older entries except that this entry may name a sentence it supersedes.
- `docs/INGEST.md`: move corrections and soft removes out of "Decided, not built yet". Document the route, the 200 / 403 / 404 / 422 bodies, ownership (creator vs first writer), the read-back fields, the list flag, `latestEntry`, `corrects`, and `correctedBy`. Leave hard deletes and the JSON Schema in "Decided, not built yet", and point hard deletes at NEWS-331. State there is no story-search read.
- `docs/ROUTE_MAP.md`: note `POST /api/ingest/<kind>/<id>/remove` and that a direct story timeline and rail are the stub for a non-admin and the original for the admin. The shell page is unchanged.
- `docs/PRODUCT_SPEC.md`: scenarios under "Posts from Grok Bot" and the dashboard / story page for what a reader and the operator's account now get. No **Last checked** bump. No shell behaviour that was not built.
- `docs/WHATS_NEW.md`: under `## 2026-12-03`, one short entry for what is true at merge. The page does not yet draw a special stub; say what the server does in plain language, or say the dashboard and story page hide a removed story from everyone except the operator account and that a bot can correct or remove what it owns. Do not list ticket keys.

Run `npm run test:repo` and fix any doc test this task breaks. `docs/VISION.md` stays unchanged.

## Done when

Every acceptance test in the brief exists and was red before it was green. `npm test` and `npm run typecheck` in `mvp/server` pass. Docs in Task 7 are updated. The plan file is deleted on the branch before the PR. Follow-ups are proposed, not filed.
