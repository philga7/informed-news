# Anthropic is the only paid AI provider (NEWS-572)

**Decision:** Phil, Jan 1, 2027: retire Ollama Cloud and TypeSafe, with no replacement, and accept an empty Topics heatmap.

- **AI:** Anthropic is the only paid provider, and only the jobs in `feeders/` call it: the story checks, the story briefs and the World events. `mvp/server` has no AI client and no AI key. The local EmbeddingGemma model stays, for embeddings only.
- **Topic stories:** the server no longer scores, summarises or writes full stories, so topics do not fill on their own. Only stories the admin adds by hand show, for two days, with their headline, source and link. Topics, Follow and Hide, mutes, Add story and Less like this stay.
- **Fetching:** only the scoring read what the server's refresh fetched (its own copy of the CFP feed, the curated RSS, Google News and SearXNG), so the refresh fetches nothing, and the Refresh button and `POST /api/fetch` go. The timer stays and prunes old stories. Home's CFP list comes from the CFP feeder and does not change.
- **Also gone:** Filtered out, Like and Not relevant, and the citation guard with its CourtListener lookups, because each worked only on scored or AI-written topic stories.
- **Stored data:** nothing is deleted. Stories the scoring kept are treated as not there and age out by the usual pruning.

**Why:** one provider means one key, one bill and one set of limits to watch. The two others paid for a part of the site that story pages have replaced.

**What it rules out:** a second paid AI provider, an Anthropic client or key in `mvp/server`, and an automatic source of topic stories, without a new decision. AI output stays marked as AI and is never a verdict ([CLAIMS_DISCERNMENT.md](../CLAIMS_DISCERNMENT.md)). The Jev skill for coding agents (`.cursor/skills/jev`) is a development tool and is not covered.
