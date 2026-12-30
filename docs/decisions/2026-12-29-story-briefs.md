# Story briefs written by Claude, checked by the site (NEWS-482)

**Decision:** Phil, Dec 29, 2026, on the drawing and plan:

1. **Place.** The brief sits inside the story page's NOW box, under the NOW line: 3 to 5 points, each with an evidence label and links to the entries it rests on.
2. **Labels.** The site sets them, not the model. A point shows the weakest label among its cited entries.
3. **When.** Shared, open stories with 3 or more new entries, once a day before the morning cards.
4. **Cost.** A limit of $1 a day for briefs, inside the runner's $5 cap. Like the cap, it is checked before each call, so the last call can go a little past it.
5. **Model.** Claude Opus 5.6. This replaces the Opus 5.5 named in the [Dec 18 decision](2026-12-18-local-embeddings.md), at the same price.
6. **Off at first.** It ships switched off. Phil reads 20 test briefs against their sources before it is turned on, and turning it on is a separate yes.

Later the same day Phil read 23 test briefs, said to switch the job on, and moved its run to after the 8 AM ET BLUF window (8:10 AM ET) in place of before the morning cards.

The builder's rulings: the brief is a panel of its own kind with the id `<story id>:p-brief`, so it needs no schema change and only its feeder writes it. The labels' strength order is the order they are stored and explained in, strongest first: Official ruling, Official, On record, Reported, Working, Single outlet, Claim · no new evidence, Claim · no evidence shown. So a point resting on a Working and a Single outlet entry shows Single outlet. The page hides a brief while an entry it cites is removed or corrected. There is no fallback model, so the model Phil approved is the only one that writes a brief.

**Why:** A reader who opens a long story needs to know where it stands without reading the whole timeline, and needs to check it. Labels worked out from the entries can't be talked up by the model, and follow a later correction.

**What it rules out:** a private story sent to the hosted model, a model-chosen label, a brief with uncited points, grouping items into stories as part of this, and a brief on every new entry.
