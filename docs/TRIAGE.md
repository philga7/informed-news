# Topic scoring (retired)

The pipeline that scored stories for each topic ([NEWS-87](https://informedcrew.atlassian.net/browse/NEWS-87)) was retired on Jan 1, 2027 with Ollama Cloud and TypeSafe, and nothing replaces it ([NEWS-572](https://informedcrew.atlassian.net/browse/NEWS-572), [NEWS-520](https://informedcrew.atlassian.net/browse/NEWS-520), [decision](decisions/2027-01-01-topic-scoring-not-replaced.md)). The server fetches no feeds or searches, scores nothing and drops nothing. [BRIEF.md](BRIEF.md) says how the topic Brief works now. How the scoring worked is in this file's history, at `v0.163.1`.

What is left of it in `mvp/server`:

- **`mvp/data/triage.json`** keeps its name and shape, so an old file still loads. Add story writes one kept record per story (`stage: 'manual'`). Records the scoring wrote are treated as not there and go when their article is pruned ([retention](BRIEF.md#retention)).
- **Keyword and outlet matching** (`triageKeywords.ts`, `muteMatch.ts`) applies mute rules and undesired topics, when a story is added and each time the Brief is read. Mute rules match anywhere in the text; an undesired topic matches its name or a keyword on word boundaries, and a keyword that is a hostname blocks that outlet and its subdomains. No AI.

## Same-story check

`triageDedupe.ts` refuses a story that is already in the Brief. Two stories are the same when they share a URL or one links to the other, when they carry the same headline (three words or more), or when their headlines are very similar within the same topic. It reads stories added in the last 48 hours, including ones hidden as seen. It runs once before the story is saved and again under the store's write lock, so two saves at once cannot both land.
