# Brief by topic (NEWS-88)

Ticket: [NEWS-88](https://informedcrew.atlassian.net/browse/NEWS-88). Inputs: your topics ([NEWS-85](https://informedcrew.atlassian.net/browse/NEWS-85)) and the stories you [add by hand](#added-stories-seeds).

All topics (`/shell/topics`) and each topic's page (`/shell/topics/<id>`) show the stories you added in the last two days, grouped by your topics. **Nothing fills the Brief on its own.** Until Jan 1, 2027 the server searched for stories on each topic, scored them and wrote summaries; Phil retired that with Ollama Cloud and TypeSafe ([NEWS-572](https://informedcrew.atlassian.net/browse/NEWS-572), [decision](decisions/2027-01-01-anthropic-only.md)). The Topics heatmap on Home stays, and is empty unless you add a story.

## How the Brief is built

The Brief is composed each time it is read, from the kept records in `mvp/data/triage.json` plus the article, topic, and mute stores.

- **Sections.** One section per **desired** topic that has at least one story: all Core topics first, then all Watch topics, each in your topics-list order. A desired topic with no level counts as Core. Undesired topics never get a section.
- **Which stories show.** Only a story someone added by hand (record stage `manual`), when its article is still in the store, it is from the last 48 hours, it doesn't match a mute rule or undesired topic *now* (mute edits apply immediately — mute always wins), and it isn't hidden as seen (see below). Stories the retired scoring kept are still in the file until they age out; they are treated as not there, and their old `/shell/topics` links do not open them.
- **Order within a section.** Newest first.
- **Top 3 and More.** Each section shows its top 3 cards. A **More (N)** toggle under the section reveals the rest (**Show fewer** hides them again).
- **Quiet topics.** Desired topics with nothing to show are listed on one line at the bottom: `Nothing new: A, B, C` (Core first, then Watch).
- **Empty states.** No desired topics at all → "No topics yet." with an **Add topics** link for the admin. Topics but no stories → "No stories added to your topics in the last two days." plus the quiet line; on one topic's page, "No stories added to this topic in the last two days."
- **Keyword filter** (saved per browser) applies to the topic Brief as it does to the plain list ([NEWS-141](https://informedcrew.atlassian.net/browse/NEWS-141)). Matching is client-side only: the server still shows the story. **Blur** blurs a matching card until you click it (or press Enter on it). **Hide** takes matching cards out; stories from the topic's More move up to keep its top 3, the More count drops to match, and a topic left with nothing disappears (it isn't listed as quiet). If every story is hidden, the Brief says so and links to the Filters settings. With "show filtered count" on, a line under the sections gives the count: hidden counts every hidden story, including ones that were in More; filtered counts only the blurred cards on screen, so it grows when you open More. In title scope a keyword also matches the topic name, so a keyword that matches the topic name filters that whole topic. Each story's match is decided once, from what it carries when the Brief loads (More stories included) ([NEWS-146](https://informedcrew.atlassian.net/browse/NEWS-146)); a card that is still open keeps that decision across a Brief reload by story key ([NEWS-150](https://informedcrew.atlassian.net/browse/NEWS-150)); closing every open card clears that carry so closed cards decide again ([NEWS-154](https://informedcrew.atlassian.net/browse/NEWS-154)); changing the filter settings decides again. Expand all (category double-click) skips still-blurred cards so nothing expands under the blur ([NEWS-149](https://informedcrew.atlassian.net/browse/NEWS-149), plain list too). j / k walk only the cards on screen. A blurred card can be selected, but the keyboard selection announcement names it only by the keywords it matches (`Selected story: filtered (matches "…")`), never its title; Enter / o reveal and open it, as a click does ([NEWS-143](https://informedcrew.atlassian.net/browse/NEWS-143), plain list too). Undesired topics, Less like this, and mute remain the server-side filters.

Each card shows the headline, its source, `+N outlets` when more than one outlet is linked (N = outlets − 1), an **Added by you** badge, and a link to the original, the first URL you gave.

## Less like this

Ticket: [NEWS-90](https://informedcrew.atlassian.net/browse/NEWS-90). An **expanded** topic Brief card has a **Less like this** link (collapsed cards don't). It opens a small panel with two options; both write an **undesired** topic to the Topics store, where it shows under **Undesired** on `/topics` and can be edited or removed like any other topic.

- **Not interested in this subject.** **Undesired topic name** is prefilled with the headline, cut on a word boundary to 80 characters (the topic name limit). **Keywords** are optional, comma separated. **Add undesired topic** saves it with the story's headline (cut to 500 characters) as its description.
- **Block this outlet.** Shown only when the story has a publisher domain that is a hostname such as `bbc.co.uk` (`informed_publisher_domain`). **Block `<domain>`** saves an outlet block: an undesired topic named after the domain with that domain as its only keyword, description "Outlet blocked from the Brief." It matches that outlet and its subdomains. If an undesired topic already blocks the outlet — same domain or a parent domain, ignoring case, a leading `www.`, and a trailing `.` — nothing new is saved and the panel says "`<domain>` is already blocked."

Both kinds get the note `Added with Less like this on: <headline>`. On success the card says `Added "<name>" to undesired topics. Matching stories are hidden the next time the Brief loads.` with a **View Topics** link. The Brief checks undesired topics each time it is read, and Add story refuses a story that matches one.

After a save, focus moves to the **View Topics** link. The result stays on that card for the rest of the page load, even if the card is collapsed and expanded again ([NEWS-104](https://informedcrew.atlassian.net/browse/NEWS-104)). **Escape** inside the open panel acts as **Cancel** and returns focus to **Less like this** (while a save is in flight it does nothing); other keys in the panel stay out of the page shortcuts.

It needs a login: otherwise the panel shows "Log in on Topics to use Less like this" linking to `/topics`. A topic name that already exists (the server's `409`, e.g. after a reload) keeps the panel open with `A topic named "<name>" already exists, so nothing was saved.` and a **View Topics** link — the existing topic may be a desired one, or one that doesn't block the outlet, so it isn't shown as a save. Validation errors (`400`) show the server's message; every other failure (other 4xx, 5xx, network) shows "Could not save. Try again."

## Added stories (seeds)

Ticket: [NEWS-98](https://informedcrew.atlassian.net/browse/NEWS-98). **Add story** (in the header, and in the plain list's empty state) puts a story you found yourself into the Brief. It needs a login: otherwise the form says "Log in to add stories." with a link to Topics.

- **Form.** **Title**, **Topic** (required: one desired topic, Core then Watch in topics-list order, no default), an optional **Note** (matched against mutes and undesired topics, not shown on the card), and **URLs** (one per line, at least one, `http` / `https`). With no desired topics the form says "Add a desired topic first." and links to `/topics`. **Add to Brief** saves and reloads the Brief. Errors from the server are shown as written.
- **Scrape.** The server fetches the first URL once, with an 8-second timeout that covers the whole fetch, body included ([NEWS-114](https://informedcrew.atlassian.net/browse/NEWS-114)), for the article body only, which the mute and duplicate checks read: the headline stays your title, and no image, caption, or publisher title is taken. If the scrape fails the story still saves. No AI is called.
- **Refusals.** Nothing is saved, and the server answers `409`, when the story:
  - matches a mute rule or an undesired topic now, the same check the Brief applies at read (mute rules also see the scraped body): "This matches your mute rule '`<keyword>`', so it wouldn't show." or "This matches your undesired topic '`<name>`', so it wouldn't show."
  - duplicates a story someone added in the last 48 hours, even one hidden as seen, by the [duplicate rule](TRIAGE.md#same-story-check): a shared URL or one linking to the other, the same headline (3+ words) under any topic, or a similar headline in the chosen topic: "Already in your Brief: '`<headline>`' under `<topic>`."
- **Saved as a kept story.** The seed is stored as an article (`sourceKind: 'manual'`) plus a kept record in `triage.json` (stage `manual`) under the chosen topic, with an outlet count of its distinct URL hosts.
- **What the card shows.** The headline, its source and the link to the original. There is no summary and no full story ([NEWS-572](https://informedcrew.atlassian.net/browse/NEWS-572)). A title with nothing to open is plain text.
- **Same rules otherwise.** The 48-hour window (from when you saved it), mute at read and [seen hiding](#seen-stories).
- **Remove.** The admin sees **Remove** beside **Less like this** on an open card. It deletes the seed's record; the article stays in the store until the clean-up drops it 48 hours after it was saved. The card disappears right away. Remove needs a login ("Log in on Topics to remove stories").

Seeds saved before NEWS-98 have no topic and stay out of the topic Brief.

## Seen stories

A story counts as **seen** when you follow its link to the original, mark it read (including **Mark all as read**), or, as the admin, open its card. The page sends seen marks to the server in batches about a second later, and right away when you leave the tab. Seen marks need a login; without one they are silently skipped.

- A seen story stays on the page (read styling) until the next clean-up run. After that it is hidden.
- Before the first successful clean-up nothing is hidden.
- Seen marks are kept for 7 days, and dropped once the story is no longer a kept record.

## Clean-up timer

The server's only timed job on the Brief is a clean-up: it prunes old articles and the records whose article is gone ([Retention](#retention)) and notes the run. It fetches nothing and calls no AI. There is no Refresh button and no `POST /api/fetch` ([NEWS-572](https://informedcrew.atlassian.net/browse/NEWS-572)).

The server checks once at startup and then every 5 minutes. A clean-up starts when the last successful one finished at least `REFRESH_INTERVAL_HOURS` ago (default 3), or there has never been one. After a failed one it waits 30 minutes before trying again. A stored time that is unreadable or in the future counts as missing. The server log says at startup whether the timer is on and at what interval.

The page shows a notice only when a stored file can't be read: "Read history unavailable (brief-seen.json unreadable)".

## Env

In `mvp/.env` (see `mvp/.env.example`):

| Variable | Behavior |
|----------|----------|
| `REFRESH_INTERVAL_HOURS` | Hours between clean-ups; decimals allowed (`2.5`, `.5`), minimum 0.25. Unset or invalid (including `0.0`, `00`, negatives, `3h`) → 3. Exactly `0`, `off`, `false`, or `no` (trimmed, case-insensitive) turns off the timer **and** the startup catch-up. |

Retired settings left in an env file are ignored: the server starts and never reads them. The list is in [RUNBOOK.md](RUNBOOK.md#retiring-ollama-cloud-and-typesafe).

Other limits are constants in `mvp/server/src/services/briefConfig.ts` and `triageConfig.ts`.

`npm run test:e2e` starts its own stack via `e2e/stack/start.mjs`: the public port (e2e 5174) proxies to Express (3101), which serves the shell. The stack uses a fresh temp data dir seeded with a fixed topic Brief (`e2e/stack/scenarios.mjs`), a local fixture page for the Add story scrape (API port + 100: 3201), and a generated env file in place of `mvp/.env` (timer off, test-only password). The stack never reuses your dev server or reads `mvp/data`. The server hooks are `MVP_DATA_DIR` (store directory; process env only), `MVP_ENV_FILE` (env file instead of `mvp/.env`) and `WEB_BUILD_DIR`.

## What's stored where

All gitignored under `mvp/data/`:

- **`triage.json`** — one record per added story, plus old records from the retired scoring until they age out.
- **`brief-seen.json`** — one entry per seen article id: `seenAt` plus the outlet count at that time.
- **`meta.json` → `refresh`** — the clean-up's `{ last, lastSuccess }`, each `{ trigger: 'timer' | 'startup', startedAt, completedAt, ok, error }`. Older files can also hold `'manual'` runs.
- **No longer read or written:** `brief-summaries.json`, `brief-full-stories.json`, `feedback.json`, `citation-sources.json`, `citation-check-log.json`, `citation-court-cache.json` and `google-news-url-cache.json`. An existing copy is left where it is, and the server starts with or without it.

### Retention

On each clean-up ([NEWS-117](https://informedcrew.atlassian.net/browse/NEWS-117)) the server prunes `articles.json`, then the records in `triage.json` whose article is gone. An article's age runs from the latest of `publishedAt`, `fetchedAt` and `searchSeenAt`.

- An article **with a record** stays for **14 days** (`ARTICLE_RETENTION_DAYS` in `triageConfig.ts`).
- An article **with no record** (a removed seed, or a seed whose save failed) stays for **48 hours**.
- Always kept: the articles a kept-by-age record names (`duplicateOf`, `memberIds`).
- A date that doesn't parse counts as old. If `triage.json` can't be read, nothing is pruned. Failures are logged and recorded as a failed run; they never stop the server.
- Every article write goes through one serialized read-modify-write queue with atomic writes, and the records are checked again under their own lock, so a story added during a clean-up is never lost.

## Routes

| Method | Path | Auth | Role |
|--------|------|------|------|
| GET | `/api/batches/…/categories/…/stories` | Session | All visible Brief stories in Brief order (`limit` ignored) |
| GET | `/api/brief/overview` | Session; signed out it answers `{ ok, version, signedIn: false }` only ([NEWS-365](https://informedcrew.atlassian.net/browse/NEWS-365)) | Section order, top / More ids, quiet topics, notices |
| POST | `/api/brief/seen` | Session | Record seen stories |
| POST | `/api/brief/stories/:articleId/less-like-this` | Admin | Less like this: undesired topic for the subject, or outlet block |
| POST | `/api/brief/seed` | Admin | Add story: save a seed as a kept story under one desired topic |
| POST | `/api/brief/stories/:articleId/remove` | Admin | Remove a seed from the Brief |

Shapes and status codes: [MVP_API_COMPAT.md](MVP_API_COMPAT.md). The shell calls these directly.

## Failure behavior

- Clean-up errors are logged and never stop the server.
- An unreadable `brief-seen.json` doesn't break the Brief: it is read as empty and the page shows the notice above. Any other unreadable store (articles, triage, topics, mutes, meta) fails the Brief request (500).
