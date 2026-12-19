# Admin stories routes, and the admin's visibility choice sticks (NEWS-452)

**Decision:** Phil answered the grill on Fri Dec 18, 2026 (about 4:27 PM ET, all recommendations; the AdminStories board of the Round 5 drawings, [NEWS-444](https://informedcrew.atlassian.net/browse/NEWS-444)):

1. **The admin's visibility choice sticks.** A new `stories.visibility_set_at` column (schema v12; added only, no row rewritten) records when the admin last set who can see a story. While it is set, an agent's re-post that sets, changes or clears `ownerUserId` is accepted for everything else, the owner stays as the admin set it, and that item's ingest result carries `ownerKept: true`. Re-posts that leave the owner as it is are unaffected.
2. **"Make private" is private to an account the admin picks:** `{ "visibility": "private", "ownerUserId": "<account id>" }`, an existing account (a disabled one is accepted, as at ingest). `{ "visibility": "shared" }` clears the owner. A reader-written private story (`created_by_user_id` set) cannot be made shared (`409`), so the admin can't publish a reader's own writing. A bot-written private story can be. The private-story rules still hold (`422`).
3. **Operator remove is a soft remove, like an agent's:** a reason is required (`400` without), the remover is the admin's account, and it works on any story. There is no restore route (SQL only, like hard delete).
4. **Close, reassign, check now and skip behave as the `checks` CLI does,** through the same store functions. Reassign takes `dryRun` and changes nothing with it. Close takes an optional summary, as `--summary` does.

The routes are `GET /api/admin/stories` and `POST /api/admin/stories/:id/close | reassign | check-now | skip | remove | visibility`, behind the admin guard (NEWS-445), with the accounts routes' answers (NEWS-451): `404` to anyone but the `OPERATOR_EMAIL` account, `403` on changes from a session made with the MVP password alone, and `Cache-Control: private, no-store`. No hard delete (Phil, Dec 17). The route table is in the RUNBOOK; the re-post rule is in INGEST.md (Private stories).

**As built (NEWS-452, for Phil to confirm at review):**

- A reader-written story cannot be given to another account either (`409`): it stays private to the reader who wrote it. Making it "private" to that same reader is accepted. The grill named only "shared"; this keeps a reader's writing from reaching anyone else.
- `ownerKept` applies to any agent's re-post once the admin has set visibility, including an agent that did not create the story (which would otherwise get `409` for changing who can see it). It does not apply to a reader's edits in the site, which always keep the reader as owner.
- Close, check now and skip work on a reader-written story too, as the `checks` CLI does (answer 4); close with a summary replaces its NOW line. The AdminStories board labels a reader's story "view only" with a More menu, so the page may offer only remove there; a server guard (`409`) is a one-line change if Phil wants it.
- `visibility_set_at` is never cleared by a route; it is cleared only in SQL. A removed story's visibility is not changed (`409`).
- Status codes: unknown story `404`; removed story `409` (except remove, which answers `unchanged`); closed story on check-now `409`; close with no summary and no NOW line `400`; reassign to an unknown agent `400`, to a disabled agent, or of a reader's story or one with no creator, `409`; visibility to an unknown account `400`.
- The list returns every story (removed ones included) by id, with no paging, and counts: public and private (not removed), closed (not removed) and removed.
- None of these changes who wrote the story, and none pushes a live update to open pages (the CLI doesn't either).

**Why:** Round 5 brings readers beyond Phil. The AdminStories board needs site controls for what only the CLI could do, and an operator remove, which only the writing agent could do. Without a rule, an agent's next re-post would undo an admin's privacy choice.

**What it rules out:** hard delete and restore from the site; publishing or re-homing a reader's own story; an agent overriding the admin's owner after the admin has set it.
