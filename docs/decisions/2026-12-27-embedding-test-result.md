# EmbeddingGemma 2 passes the VPS test (NEWS-479)

**Decision:** Go. On Sun Dec 27, 2026 (6:18 to 6:38 PM ET) EmbeddingGemma 2 (Q8_0, llama.cpp build b13368) met every bar in NEWS-479 on the VPS (2 vCPU, AMD EPYC 9354P), so it stays the local embedder ([2026-12-18 decision](2026-12-18-local-embeddings.md)). The Granite fallback is not needed. The test is `scripts/embed-test/run.sh`.

The sample was 1,000 items: 884 story entries and 116 CFP headlines. No Breaking items were in it, and no private stories, by design.

| | Bar | 1 thread | 2 threads |
|---|---|---|---|
| Items an hour | 1,000 | 8,176 (entries alone 7,469) | 13,033 (entries alone 11,992) |
| Search, median (worst) | under 200 ms | 78.7 ms (107.6 ms) | not run |
| `llama-server` peak memory | under 1,500 MB | 664 MB | 664 MB |
| Live, QA, live through Caddy, Postgres | steady | steady, 0 failed checks | steady, 0 failed checks |

The 2-thread run also used Google's clustering prompt instead of the document prompt (2 more tokens an item on average), so the two columns differ by more than threads.

The search time is mostly turning the query into a vector: the test searched 1,000 vectors in sqlite-vec. Search in pgvector over the full set has to be timed again when it is built.

**Matches, read by eye.** They look right.

- An entry's nearest other item was in the same story 93% of the time (6% by chance).
- A story's title, used as a search, brought back that story's own items: 88% of the top 5 on average (26 stories).
- Ten searches were run in English and again in Persian, Russian, Spanish, French, Arabic or German. The two lists shared 35 of 50 results, and 7 of the 10 pairs were on the subject in both languages. The other three (Ukraine drones, import tariffs, government funding) returned the nearest related items in both languages, with little or nothing on the exact subject; the sample may hold nothing closer. The items themselves were not checked for language, so foreign-language articles are still untested.

**What it means for the embed worker and what follows** ([worker design](2026-12-27-embed-worker-design.md), NEWS-481).

- **1 thread is enough**, as decided on Dec 18.
- **256 values instead of 768 looks safe:** 92% against 93% for the same story, 86% against 88% for titles, 33 of 50 against 35 of 50 across languages, at a third of the size.
- **Closeness alone can't call a duplicate.** The closest pair of all (0.022) is two different updates: "416.4 miles completed" and "395.0 miles completed" of border wall. The plan's 0.08 cutoff would merge updates like that. Duplicate catching also needs the numbers, dates or sources to agree.
- **Closeness alone can't say "nothing found".** The Ukraine search, with no close match, still scored 0.274, near the good matches of other searches (0.25). Search should not promise that its results are on the subject.
- **Long articles are slower:** about 500 an hour at 6,000 characters on 1 thread (860 on 2). That is below 1,000, so the raw article feed planned for later needs its own check.

**Why:** the bars were set in NEWS-479 before the test. The numbers come from the test's report. "Steady" means a median within 20 ms and a 95th percentile within 50 ms of the three minutes before each run, with no more failed checks.

**What it rules out:** a hosted embedder for the text the app stores today, and catching duplicates by a distance cutoff alone.
