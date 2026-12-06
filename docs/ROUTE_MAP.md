# Product route map (NEWS-42)

Informed News product surfaces vs reserved future layers. **Do not ship empty Finance / Situation / Listen tabs** until those epics deliver data.

## Shipped (live)

| Path | Surface | Notes |
|------|---------|--------|
| `/` | **Dashboard** (home) | The shell dashboard, the same page as `/shell`, signed in and signed out. The address stays `/`. The older Brief is at `/brief`. |
| `/brief` | **Brief** (analysis feed) | The shell Brief (`npm run dev` and the image). Owned brief via `mvp/server`. **Topic Brief ([NEWS-88](https://informedcrew.atlassian.net/browse/NEWS-88), [NEWS-89](https://informedcrew.atlassian.net/browse/NEWS-89), [BRIEF.md](BRIEF.md)):** under **Your topics**, one section per desired topic (Core then Watch) with the top 3 triage-kept stories, a **More (N)** toggle, and a "Nothing new: …" line for quiet topics. No desired topics says “No topics yet” and links to `/shell/topics`. Topics with nothing new say “No new stories for your topics.” Cards carry an AI summary ("AI summary — not ground truth") or "Full text unavailable", `+N outlets`, and an `Official statement` badge. Opening a card loads a full story when one is not already saved, shows “Loading full story…” while it works, and can show talking points, a timeline, perspectives, a pull quote, and **Updated:**. Cards link to the articles. An expanded card also offers **Less like this** ([NEWS-90](https://informedcrew.atlassian.net/browse/NEWS-90), session): add an undesired topic for the story's subject or block its outlet; matching stories are hidden the next time the Brief loads and filtered out from the next refresh. A refresh bar shows a **N filtered out** / **Filtered out** link to `/filtered`, a **Feedback** link, provider notices, when the Brief last updated, when the next refresh is due, an **Approved / Filtered / All** toggle. A status line shows the app version. Signed out, that line shows the version only and there is no Refresh control. Signed in with the keys off, **Refresh** is disabled and the page says `Provider keys off`. Signed in with the keys on, one click starts one fetch and the button stays disabled until it finishes, and the status line says whether the keys are on and shows the last fetch time and result (`Last fetch succeeded`, `Last fetch failed`, or `No fetch yet`). **Mark as read** and **Mark all as read** record seen marks; a seen story stays until the next successful refresh, then is hidden. Sources are CFP + curated RSS and topic search, triaged against your topics. There is no review step, no accepted-claims lead, and no Accept: what shows is decided by topics, triage, and mute rules. When the image or the hermetic stack is served, an empty store still shows the fixture story list on this shell (one sample story, “Owned brief fixture — CFP sample…”), plus the status line and, when signed in, Refresh. It has no topic sections. Shared article URLs `/latest/…` are this shell. A shared title is plain text, not an expand button. A keyword-matched shared story can still be blurred, and citation marks still render on the shared card when it is not blurred. Single-page mode is this shell’s plain list. Kite’s `StoryList` stays on disk until [NEWS-202](https://informedcrew.atlassian.net/browse/NEWS-202) and [NEWS-203](https://informedcrew.atlassian.net/browse/NEWS-203) and is not what `/brief` renders when the image is served. Header / empty-state **Add story** (session, [NEWS-98](https://informedcrew.atlassian.net/browse/NEWS-98)) saves a story you found under one desired topic; it is pinned first in that section with an **Added by you** badge, and its expanded card offers **Remove** instead of Less like this. Story **Unaccept** is gone from Kite. |
| `/shell/topics` | **Topics** (operator topic list) | Session-required. Operator topic list ([NEWS-85](https://informedcrew.atlassian.net/browse/NEWS-85), Epic L [NEWS-84](https://informedcrew.atlassian.net/browse/NEWS-84)) via `/api/topics`. **Core** / **Watch** / **Undesired** sections with add / edit / remove and **Move to Core** / **Move to Watch**; each topic has description / keywords / search query / notes (traps / exclusions) / extra full-story sections (desired only). The `map` extra is intentionally not generated or displayed because the Brief has no map section. Ported to the shell in [NEWS-311](https://informedcrew.atlassian.net/browse/NEWS-311); follow / hide and My topics counts are deferred. Keyword & outlet mutes via the shared `/api/brief/mutes` rules (**mute always wins** over desired topics). Topics drive topic search ([NEWS-86](https://informedcrew.atlassian.net/browse/NEWS-86)), triage ([NEWS-87](https://informedcrew.atlassian.net/browse/NEWS-87)), and the Brief's sections ([NEWS-88](https://informedcrew.atlassian.net/browse/NEWS-88)). Logging in here enables the shell Brief's Refresh button, seen marks, on-demand summaries, and on-demand full stories. Footer link. Login hints across the app (Filtered out, Add story, and Brief Refresh after a 401) read **Log in on Topics** and link here. Signed out, the Brief status line shows the app version only and there is no Refresh control. |
| `/shell/filtered` | **Filtered out** (triage drops) | Session-required ([NEWS-90](https://informedcrew.atlassian.net/browse/NEWS-90), Epic L [NEWS-84](https://informedcrew.atlassian.net/browse/NEWS-84)) via `GET /api/triage/filtered?scope=last\|window`. Lists every story the **Last refresh** (or **Last 48 hours**) triage dropped, grouped by reason (Muted, Off-topic, Clickbait, … Not scored), with a run summary line, a reason count row, and per-item outlet / published time / topics / `Muted by: …` / `Duplicate of: …` / `Retried next refresh` for non-final reasons. Spot checks only — no actions ("Show anyway" out of scope). Says reasons are "AI-assisted judgments, not ground truth". Without a session it shows "Log in on Topics to see filtered stories". Reached from the Brief refresh bar (**N filtered out** / **Filtered out**) and the Topics page (**See what was filtered out**); no footer link. |

## Retired

| Path | Was | Now |
|------|-----|-----|
| `/radar` | Radar — claim inbox + story triage ([NEWS-74](https://informedcrew.atlassian.net/browse/NEWS-74), [NEWS-57](https://informedcrew.atlassian.net/browse/NEWS-57), [NEWS-69](https://informedcrew.atlassian.net/browse/NEWS-69)) | `307` redirect to `/topics` ([NEWS-91](https://informedcrew.atlassian.net/browse/NEWS-91)); with Kite removed ([NEWS-313](https://informedcrew.atlassian.net/browse/NEWS-313)) the path is a `404`; the query string is not forwarded. Needs review, Mark reviewed, Accept, Track, Tracked sections, headline clusters, and the footer **Radar** link / update badge are retired. The server APIs and stored data are parked ([MVP_API_COMPAT.md](MVP_API_COMPAT.md), [CLAIMS_DISCERNMENT.md](CLAIMS_DISCERNMENT.md)). |

## Planned

No additional product routes yet. The Developing desk (Epic I, [NEWS-57](https://informedcrew.atlassian.net/browse/NEWS-57)) and the claims desk (Epic J) are done and parked; Epic L ([NEWS-84](https://informedcrew.atlassian.net/browse/NEWS-84)) replaced them with the topic-driven Brief.

## Reserved (docs only — no empty chrome)

| Path | Epic when data exists | Guardrail |
|------|----------------------|-----------|
| `/finance` | [NEWS-34](https://informedcrew.atlassian.net/browse/NEWS-34) Crucix (B) | Do not add header/nav tab until ≥1 cited signal is shown |
| `/situation` | [NEWS-35](https://informedcrew.atlassian.net/browse/NEWS-35) Geo (C) | Do not ship empty Situation chrome |
| `/listen` | [NEWS-38](https://informedcrew.atlassian.net/browse/NEWS-38) TTS (F) | Listen control only when `brief.mp3` (or equivalent) exists |
| `/desk` (optional later) | [NEWS-39](https://informedcrew.atlassian.net/browse/NEWS-39) Voice (G) | Last; never stub in Epic A |

## SPA ownership (NEWS-170, NEWS-313)

The shell is the only UI. Kite was removed in [NEWS-313](https://informedcrew.atlassian.net/browse/NEWS-313). The server serves the built shell when `WEB_BUILD_DIR` is set (the Docker image and the hermetic stack). `npm run dev` runs the Vite dev server with an `/api` proxy. Map ([NEWS-35](https://informedcrew.atlassian.net/browse/NEWS-35)) and Signals ([NEWS-34](https://informedcrew.atlassian.net/browse/NEWS-34)) stay on hold: no route, no tab, no shell link. The [NEWS-42](https://informedcrew.atlassian.net/browse/NEWS-42) guardrail still stands: no empty tabs.

Express answers `/api/*`, `/health`, and `/healthz` itself. The shell owns `/`, `/brief`, `/latest` and `/latest/…`, and `/shell` and `/shell/…`. Every other path is a `404`. The shell's client files are served under `/shell/_app`.

### Owned by the shell

| Path | Surface | Notes |
|------|---------|--------|
| `/` | **Dashboard** | Same page as `/shell`. Signed out, it links to sign in. Signed in, it shows the dashboard blocks. The address stays `/`. |
| `/brief` | **Brief** | The shell Brief. An empty store still shows the fixture story list (one sample story, “Owned brief fixture — CFP sample…”), plus the status line and, when signed in, Refresh. It has no topic sections. Topic sections sit under **Your topics**. Cards link to articles. Opening a card loads a full story when needed. **Mark as read** and **Mark all as read** are remembered for the next refresh. The bar shows last and next refresh. |
| `/latest` and `/latest/…` | Shared Brief URLs | Same Brief as `/brief`, including a shared article such as `/latest/world/1`. |
| `/shell` | Dashboard | Same page as `/`. Home and Topics. Developing stories, Morning cards, and the refresh line. |
| `/shell/topics` | Topics | See the Shipped table. |
| `/shell/filtered` | Filtered out | See the Shipped table. |
| `/shell/story/<storyId>` | Story timeline | Developing-story page: entries, read place, Follow and Hide in the header ([NEWS-226](https://informedcrew.atlassian.net/browse/NEWS-226) part a). The shell page is unchanged ([NEWS-265](https://informedcrew.atlassian.net/browse/NEWS-265)): it does not draw a removal stub. A direct story timeline (`GET /api/stories/:id/timeline`) and rail (`GET /api/stories/:id/rail`) are the stub for a non-admin and the original for the admin. An agent removes with `POST /api/ingest/<kind>/<id>/remove`. |
| `/shell/deep` | Deep link | Reloading this address returns this page. Proves a shell link survives a reload. |

`/shell` does not match a longer prefix such as `/shellish`. A path under `/shell/` that the shell does not know is still the shell's (its own not-found).

### Dropped with Kite

The Kite-only pages `/about`, `/transparency`, `/feedback`, `/contribute`, dated batch paths, category routes, and the `/radar` redirect are gone and now return `404`. The Feedback list and the public Transparency page have no replacement yet. Their server APIs (`/api/feedback`) stay.

## Explicit non-goals for this shell

- No Finance / Situation / Listen items in header, footer, or category nav until data ships
- Category chips (World, USA, …) remain brief categories, not product epics
- Kagi Apps launcher stays gated off ([docs/KAGI_SERVICE_CLEANUP.md](KAGI_SERVICE_CLEANUP.md))

## Related

- Owned brief API: [OWNED_BRIEF.md](OWNED_BRIEF.md)
- Epic H (rich story sections): [NEWS-48](https://informedcrew.atlassian.net/browse/NEWS-48) — Done
- Epic I (Developing desk): [NEWS-57](https://informedcrew.atlassian.net/browse/NEWS-57) — Done (v1), parked; `/radar` retired
- Epic L (topic-driven Brief): [NEWS-84](https://informedcrew.atlassian.net/browse/NEWS-84)
