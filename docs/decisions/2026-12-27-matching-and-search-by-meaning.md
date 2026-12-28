# Story matching and search by meaning (NEWS-478)

**Decision:** Phil approved the plan and its six recommendations on Sun Dec 27, 2026 (9:50 PM ET). Search is built first ([NEWS-533](https://informedcrew.atlassian.net/browse/NEWS-533)), then matching ([NEWS-534](https://informedcrew.atlassian.net/browse/NEWS-534)). Each build starts on his go.

1. **The site may match items to stories itself.** This replaces the part of the [2026-12-19 CFP decision](2026-12-19-cfp-story-link.md) that ruled it out. The CFP feeder's tag matching (NEWS-490) stops once this works on live.
2. **Links are strict.** A CFP or Breaking item is linked when a shared, open story has an entry dated within 3 days of it and within a vector distance of 0.20. The closest entry wins; otherwise there is no link. The site looks again for 3 days, for entries posted later. A link shows in the story page's CFP and Breaking panels, marked as matched automatically. The stored item never changes, a story named by whoever posted the item wins, and the operator can remove a wrong link for good. Phil reads the list of links it would make on live before it is switched on.
3. **Duplicate catching is left out.**
4. **Search by meaning goes in the existing search box**, as a group named Updates with up to five results. Results that contain the exact words come first, then the closest by meaning, down to a distance of 0.30. The words searched are not stored, logged or sent off the VPS. With the model off or busy, the group shows word matches only.
5. **CFP items are included in search**, marked as CFP.
6. **Search is built before matching.** It worked better on the live data and does not depend on matching.
7. **Both work for any kind of feed item, not CFP alone** (added by Phil on Dec 28, 2026). The kinds are one list in the code (`mvp/server/src/embed/itemKinds.ts`), and a new kind joins search by being added there. The rules for private, hidden and removed items are written once, around every kind.

**Why:** a read-only check of the live vectors on Dec 27 (890 shared entries, 812 CFP items, no Breaking items; `scripts/match-check/check.mjs`), with its samples read by eye.

- **Search:** "what did the Fed decide" brought back six Fed updates, though no item holds those words. Persian, Russian and Spanish searches landed on the right story. The best result of every real search was at 0.275 or closer; the best of three nonsense searches was at 0.328. A search took 84 ms (median) and 116 ms at worst, 8 ms of it in Postgres. It still misses: "war powers vote in Congress" brought back only loosely related items, so the group must not claim to answer the question.
- **Matching:** against entries of any age, 3 of the 14 matches shown within 0.20 were wrong, and most of the 12 shown from 0.20 to 0.25 were. The wrong ones mostly pointed at a few old Iran entries that sit close to almost everything. Within 0.20 and 3 days there were 22 pairs, and all 15 shown were right (13 CFP items), so expect one or two links a day. The feeder's rule of two story tags had linked none of the 812 items.
- **Duplicates:** of the 24 closest pairs inside one story, one was a true repeat. The rest were separate updates, such as new tanker claims a day apart.

**What it rules out:** linking an item by closeness alone, without the date rule; hiding or merging entries as duplicates; matching to private stories; a search page of its own; and search that promises its results fit. The limits come from samples, and Breaking was not tested, so NEWS-534 tries Breaking on QA.
