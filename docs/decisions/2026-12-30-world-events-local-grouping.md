# World events: the local model groups the posts, and Claude judges what is left (NEWS-554)

**Decision:** Phil, Dec 30, 2026: before the World events feed ([NEWS-553](2026-12-30-breaking-from-direct-sources.md)) starts, the VPS's own model does the cheap parts, so Claude sees only groups that are likely new events. He starts the feed himself once this ships.

1. **Posts are grouped by meaning.** Posts from two outlets or more are one group when their vectors are at least **0.90** alike (cosine) on average.
2. **A group about a posted headline is skipped** when its middle is at least **0.94** alike to that headline. Claude is not asked.
3. **The thresholds are constants** in `feeders/world/events.mjs`, not settings. They hold for this model and its sentence-similarity prompt only, so a new model needs new ones.
4. **Claude keeps the judgment calls:** what is minor stays with it, and so does the model that answers. A cheaper Claude model is decided on once real days show what the feed costs.
5. **With the model down, the word match takes over** and the run finishes.

**Why:** Claude was asked about every group, and a feed that runs every 5 minutes pays for each. The numbers come from the 304 posts of the first dry run, run through the live model's exact file and saved without their wording in `feeders/world/fixtures/dry-run-2026-12-30.json`. The word match reproduced that run exactly: 21 groups, 67 posts.

| Alike | Groups | Posts to Claude | Of the 11 events, still found |
|---|---|---|---|
| 0.88 | 30 | 92 | 11 |
| 0.89 | 26 | 79 | 10 |
| **0.90** | **21** | **60** | **10** |
| 0.91 | 17 | 48 | 9 |
| 0.92 | 14 | 39 | 6 |

At 0.90 the event lost is the WilmerHale case: CNN named neither the firm nor China. In return it found four that the word match missed, such as Putin's call to Trump and the Cuban president's answer to the US, both across two languages. For the headlines, each event's own posts were 0.95 or more alike to theirs, and at most 0.93 to any other event's, so 0.94 sits between. Once the 11 headlines are posted, 27 of the 60 posts are left for Claude.

**What it saves:** less than hoped. A replay of 24 hours of posts, a run every 5 minutes, went from about 69 to 78 Claude calls a day to about 57 to 65 (a sixth fewer), with about a third fewer posts in them. The replay guesses how many events Claude calls new, so the run log's counts and cost are what to go by.

**What it rules out:** the model deciding what is news, or writing anything a reader sees. The samples are one evening's posts, so the thresholds may need another look after a few real days.
