# Product route map (NEWS-42)

Informed News product surfaces vs reserved future layers. **Do not ship empty Finance / Situation / Listen tabs** until those epics deliver data.

## Shipped (live)

| Path | Surface | Notes |
|------|---------|--------|
| `/` | **Dashboard** (home) | The shell dashboard, the same page as `/shell`, signed in and signed out. The address stays `/`. Its My topics box lists the reader's topics with counts ([NEWS-312](https://informedcrew.atlassian.net/browse/NEWS-312)). Reading the Weather card writes `PUT /api/weather/read-marker`, as reading CFP writes `PUT /api/cfp/read-marker` ([NEWS-347](https://informedcrew.atlassian.net/browse/NEWS-347)). |
| `/shell/stories` | **Stories** | Every tracked story you can see in one list, the ones you follow first, then most recently updated first ([NEWS-405](https://informedcrew.atlassian.net/browse/NEWS-405)), quiet stories and branches included, with category and status pills, "Only with news" and "Include closed" (`?closed=1`, [NEWS-404](https://informedcrew.atlassian.net/browse/NEWS-404)). Follow and Hide on each row and the hidden foot. `?category=<id>` chooses a category; the story page breadcrumb links here. Reads `GET /api/stories` ([NEWS-341](https://informedcrew.atlassian.net/browse/NEWS-341)). |
| `/shell/stories/new` | **New private story** | Title, status, summary and categories; Create opens the writing screen. Needs an email sign-in ([NEWS-343](https://informedcrew.atlassian.net/browse/NEWS-343)). Writes `POST /api/my-stories`. |
| `/shell/story/<storyId>/write` | **Writing screen** | The owner's private story: Edit details, Remove story, Add an entry, and Correct and Remove on each entry. Anyone else gets the server's answer (not found, or only the owner can change it). Reads `GET /api/my-stories/<id>` and the timeline with `?ahead=1`, which adds entries dated ahead for the story's writer only ([NEWS-361](https://informedcrew.atlassian.net/browse/NEWS-361)); writes under `/api/my-stories/<id>` ([NEWS-343](https://informedcrew.atlassian.net/browse/NEWS-343)). |
| `/shell/sources` | **Sources** | Outlets cited in your stories, most cited first: group, citations, stories and last cited; each row opens to its articles and their stories. Last 30 days or All time. No ratings, blocking or editing. Reads `GET /api/sources` ([NEWS-342](https://informedcrew.atlassian.net/browse/NEWS-342)). |
| `/shell/morning/<card>/<date>` | **Morning detail page** | One Morning card's post for one ET day, one template for Weather, Market brief, and past BLUFs and OSINT briefs, which nothing links to since [NEWS-559](https://informedcrew.atlassian.net/browse/NEWS-559) and [NEWS-419](https://informedcrew.atlassian.net/browse/NEWS-419) ([NEWS-368](https://informedcrew.atlassian.net/browse/NEWS-368), Round 3 mockup). Header, "On the card", the card's own block (Weather: every place and day; Market: every quote and note; BLUF: the day's other cards and Breaking), sections with source chips, previous and next day, the card switch pills, "This post" and the 7-day strip. A day with no post shows the latest earlier one with an "as of" line; an unknown card, a future date or one before the first post says so. Signed out: "Sign in to see the Morning page" with a return link. Reads `GET /api/morning/<card>/<date>` ([NEWS-367](https://informedcrew.atlassian.net/browse/NEWS-367); [INGEST.md](INGEST.md#the-morning-read-route)) and writes nothing. Each Morning card on the dashboard links here ("Full page ›"; the whole card is clickable). |
| `/shell/topics` | **All topics** (topic Brief) | The topic Brief ([NEWS-88](https://informedcrew.atlassian.net/browse/NEWS-88), [NEWS-89](https://informedcrew.atlassian.net/browse/NEWS-89), [BRIEF.md](BRIEF.md)) inside the shell frame, with topic pills and the My topics side column ([NEWS-312](https://informedcrew.atlassian.net/browse/NEWS-312)). One section per desired topic the reader has not hidden; Follow and Hide topic beside each heading. Keeps the Brief's tools: Add story, Settings and keyword filters, Approved / Filtered / All, More, full stories, Like, Less like this, Remove, Mark as read. Signed out it is only a link, "Sign in to see your topics", that returns to the page ([NEWS-365](https://informedcrew.atlassian.net/browse/NEWS-365)). Shown and filtered-out counts come from `topics` on `GET /api/brief/overview` (last 48 hours). Sources are CFP + curated RSS and topic search, triaged against your topics. |
| `/shell/topics/<topicId>` | **Topic page** | One topic's Brief section, its level and counts, Follow and Hide topic, the pills, and My topics. `?story=<articleId>` opens that story. Unknown id: "Topic not found". A hidden topic still opens, marked Hidden ([NEWS-312](https://informedcrew.atlassian.net/browse/NEWS-312)). Signed out: "Sign in to see this topic", for any id ([NEWS-365](https://informedcrew.atlassian.net/browse/NEWS-365)). |
| `/brief`, `/latest`, `/latest/<category>` | Old Brief addresses | `307` to `/shell/topics` ([NEWS-312](https://informedcrew.atlassian.net/browse/NEWS-312)). |
| `/latest/<category>/<index>` | Old shared story links | In the browser: the topic page of the first section holding that story, `?story=` set; signed out, the sign-in page with the story link as `next` ([NEWS-506](https://informedcrew.atlassian.net/browse/NEWS-506)); otherwise `/shell/topics` ([NEWS-312](https://informedcrew.atlassian.net/browse/NEWS-312)). The old query string, such as `?shared=1`, is not carried over. |
| `/shell/topics/edit` | **Edit topics** (moved) | Goes to the admin's Categories & topics tab (`/shell/admin/categories`, second box) for the admin, replacing the old address in history, and shows 404 to anyone else ([NEWS-465](https://informedcrew.atlassian.net/browse/NEWS-465)). The form below now lives in that tab, unchanged. Operator topic list ([NEWS-85](https://informedcrew.atlassian.net/browse/NEWS-85), Epic L [NEWS-84](https://informedcrew.atlassian.net/browse/NEWS-84)) via `/api/topics`. **Core** / **Watch** / **Undesired** sections with add / edit / remove and **Move to Core** / **Move to Watch**; each topic has description / keywords / search query / notes (traps / exclusions) / extra full-story sections (desired only). The `map` extra is intentionally not generated or displayed because the Brief has no map section. Ported to the shell in [NEWS-311](https://informedcrew.atlassian.net/browse/NEWS-311); follow / hide and My topics counts are on All topics since [NEWS-312](https://informedcrew.atlassian.net/browse/NEWS-312). Keyword & outlet mutes via the shared `/api/brief/mutes` rules (**mute always wins** over desired topics). Topics drive topic search ([NEWS-86](https://informedcrew.atlassian.net/browse/NEWS-86)), triage ([NEWS-87](https://informedcrew.atlassian.net/browse/NEWS-87)), and the Brief's sections ([NEWS-88](https://informedcrew.atlassian.net/browse/NEWS-88)). Logging in here enables the shell Brief's Refresh button, seen marks, on-demand summaries, and on-demand full stories. Reached from **Edit topics** in My topics and on the topics pages. Login hints across the app (Add story, and Brief Refresh after a 401) read **Log in on Topics** and link here. |
| `/shell/filtered` | **Filtered out** (triage drops) | Session-required ([NEWS-90](https://informedcrew.atlassian.net/browse/NEWS-90), Epic L [NEWS-84](https://informedcrew.atlassian.net/browse/NEWS-84)) via `GET /api/triage/filtered?scope=last\|window`. Lists every story the **Last refresh** (or **Last 48 hours**) triage dropped, grouped by reason (Muted, Off-topic, Clickbait, … Not scored), with a run summary line, a reason count row, and per-item outlet / published time / topics / `Muted by: …` / `Duplicate of: …` / `Retried next refresh` for non-final reasons. Spot checks only — no actions ("Show anyway" out of scope). Says reasons are "AI-assisted judgments, not ground truth". Without a session it shows "Sign in to see filtered stories", which returns here. Reached from the Brief refresh bar (**N filtered out** / **Filtered out**) and the Topics page (**See what was filtered out**); no footer link. |

## Retired

| Path | Was | Now |
|------|-----|-----|
| `/radar` | Radar — claim inbox + story triage ([NEWS-74](https://informedcrew.atlassian.net/browse/NEWS-74), [NEWS-57](https://informedcrew.atlassian.net/browse/NEWS-57), [NEWS-69](https://informedcrew.atlassian.net/browse/NEWS-69)) | `307` redirect to `/topics` ([NEWS-91](https://informedcrew.atlassian.net/browse/NEWS-91)); with Kite removed ([NEWS-313](https://informedcrew.atlassian.net/browse/NEWS-313)) the path is a `404`; the query string is not forwarded. Needs review, Mark reviewed, Accept, Track, Tracked sections, headline clusters, and the footer **Radar** link / update badge are retired. Their server APIs were removed in [NEWS-563](https://informedcrew.atlassian.net/browse/NEWS-563). |

## Planned

No additional product routes yet. The Developing desk (Epic I, [NEWS-57](https://informedcrew.atlassian.net/browse/NEWS-57)) and the claims desk (Epic J) are retired; Epic L ([NEWS-84](https://informedcrew.atlassian.net/browse/NEWS-84)) replaced them with the topic-driven Brief.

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
| `/brief` | Redirect | `307` to `/shell/topics` (NEWS-312). |
| `/latest` and `/latest/…` | Redirect | `/latest` and `/latest/<category>`: `307` to `/shell/topics`. `/latest/<category>/<index>`: the browser reads the Brief and goes to that story's topic page, or to `/shell/topics` (NEWS-312). Signed out, it goes to sign-in and comes back to the link (NEWS-506). |
| `/shell` | Dashboard | Same page as `/`. Home, Stories, Topics and Sources. Developing stories, Morning cards, and the refresh line. |
| `/shell/stories` | Stories | See the Shipped table. |
| `/shell/stories/new` | New private story | See the Shipped table. |
| `/shell/story/<storyId>/write` | Writing screen | See the Shipped table. |
| `/shell/sources` | Sources | See the Shipped table. |
| `/shell/topics` | All topics | See the Shipped table. |
| `/shell/topics/<topicId>` | Topic page | See the Shipped table. `edit` is the redirect to the editing tab, not a topic id. |
| `/shell/topics/edit` | Edit topics (redirect) | Goes to `/shell/admin/categories` for the admin; 404 otherwise. See the Shipped table. |
| `/shell/filtered` | Filtered out | See the Shipped table. |
| `/shell/morning/<card>/<date>` | Morning detail page | See the Shipped table. |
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
- Epic I (Developing desk): [NEWS-57](https://informedcrew.atlassian.net/browse/NEWS-57) — Done (v1), retired; server code removed in [NEWS-563](https://informedcrew.atlassian.net/browse/NEWS-563)
- Epic L (topic-driven Brief): [NEWS-84](https://informedcrew.atlassian.net/browse/NEWS-84)
