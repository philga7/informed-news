# How the embed worker works (NEWS-481)

**Decision:** Phil approved the embed worker's design on Sun Dec 27, 2026 (6:47 PM ET). The worker gives each story entry, Breaking item and CFP item a vector, so later steps can match and search by meaning. It changes nothing readers see. No code is written until Phil says go.

1. **The model runs in its own container**, on a private Docker network with no published port and no internet access, capped at 1 CPU and 1 GB of memory, at low priority. This replaces "bound to localhost" in the [2026-12-18 decision](2026-12-18-local-embeddings.md): the site runs in a container and can't reach the VPS's own localhost. The worker is part of `mvp/server`.
2. **There is no separate backfill command.** The worker catches up by itself, newest first. Phil switches it on after 8:05 AM ET, clear of the morning cards. This replaces the overnight backfill in the 2026-12-18 decision. The response-time condition there was met by the NEWS-479 test (live and QA stayed steady), and it is checked again during the catch-up, because that test ran the model outside a container. If response times move, the worker is switched off.
3. **There is no queue.** Once a minute the worker looks for items with no vector. Ingest does not change. If the model is down, items wait. This replaces the queue in the 2026-12-18 decision.
4. **What is embedded:** for an entry, its headline, body and change list, up to 6,000 characters; for a Breaking item, its headline; for a CFP item, its title. Story titles stay out, because they can be edited later.
5. **A vector is 256 values**, the model's 768 shortened and normalised again.
6. **Vectors live in one new Postgres table**, set up apart from the main dashboard schema. If pgvector is missing, only the worker stays off. The worker never creates the extension, because the QA role can't.
7. **Each vector records its model.** When the model changes, the worker replaces old vectors, and only vectors from the same model are compared.
8. **A status command** shows how many items have a vector, how many wait and the oldest one waiting. Alerts come with the first feature that depends on vectors.

Private stories get vectors too. The table holds the item's kind and id, its model, its vector and the time it was made, never its text, so every later read checks the story's current private and removed state. No page or API returns vectors in this step. The worker runs only when the model's address is set in the env file; QA uses the same model container with its own database.

**Why:** the text of these items never changes after posting, so a missing vector is signal enough. The live site had 884 shared entries on Dec 27, about 7 minutes of work at the speed measured in NEWS-479, plus the CFP items, so a backfill command with its own stop time is not worth building. In that test, 256 values matched 92% of same-story items against 93% for 768, at a third of the size.

**What it rules out:** calling two items duplicates by closeness alone (numbers, dates or sources must agree too; settled when that step is built); search that promises its results fit; and feeding raw articles through this worker without a new speed check. The worker needs the pgvector image (NEWS-480) on the VPS, with the extension created in the live and QA databases.
