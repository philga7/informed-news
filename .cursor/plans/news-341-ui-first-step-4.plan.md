# UI-first step 4: NEWS-345, NEWS-346, NEWS-341, NEWS-342

Approach: SDD in a Claude session. Build inline, then have one fresh sub-agent review the whole branch.
Branch: `feat/news-341-stories-and-sources`. One PR, one Conventional Commit per ticket, plus a commit that adds this plan and a last commit that deletes it.
PR title: `feat(NEWS-341, NEWS-342, NEWS-345, NEWS-346): add the Stories and Sources pages and share the header refresh`.

Drawings: the Stories and Sources artboards of the Design artifact "informed-news topic pages draft". The Round 2 mockup controls the look.
The phone artboards (PhoneStories, PhoneSources) are step 6 (NEWS-344); nothing here sets a fixed width that would block them.

## Preflight (Sun 2026-12-06, 9:40 PM ET)

- Step 3: #378 merged, released as v0.72.0. CI on `main` (head `4723b31`) is green, including the container build and start. The release ran (v0.73.0).
- NEWS-349 (#381) and NEWS-350 (#382) are both merged. No PRs are open. This branch starts from `main`, which has their changes.

## Tasks (in order)

### 1. NEWS-345: one shared refresh watch (shell only)

- `lib/shell/refreshWatch.ts`: a plain-TS controller. It reads the overview (status only for a signed-in overview), handles the Refresh POST and its settle, and watches a running refresh until it ends, then reads the header times again. It shows "Refresh failed. Try again." and clears it after a newer successful run, by server times only (NEWS-291). A 401 shows the login line.
- `lib/shell/RefreshHeader.svelte` wraps `ShellHeader` around the watch and draws the messages. Props: `current`, `active`, optional page-supplied `updates`, and `onOverview` (Home's My topics needs the overview body). `reload()` is exposed through `bind:this`.
- Home, the story page and `ShellFrame` (Topics, Filtered, Edit topics, and now Stories and Sources) use it. Their copies of the refresh flow are removed.
- Tests come first, for the controller: the running watch ends and enables Refresh; a failure shows and clears after a newer successful run; a signed-out refusal shows the login line. The page tests stay as they are, except for call lists.

### 2. NEWS-346: no future "Stories updated"

- `UPDATES_SQL` leaves out entries whose `occurred_at` is after now (`$3`). The time is not clamped to now. Home and `GET /api/dashboard/updates` share the read, so they agree.
- Failing server test first. A latest entry in the past is unchanged. The shell's `headerTimes` keeps its short-weekday test.
- DECISIONS and PRODUCT_SPEC record the rule. WHATS_NEW lists it as a visible fix.

### 3. NEWS-341: Stories index page

- Server: `GET /api/stories` (behind the session), read by `readStoryList`. That function is factored out of `readDashboard`, so the dashboard and Stories share one story and category read. Rows are developing and quiet together, most recently updated first, plus the hidden titles and the category counts. A removed story and other users' private stories follow the dashboard's rules.
- Shell: `/shell/stories` (`lib/stories/StoriesPage.svelte`, `lib/stories/storyFilters.ts`). The filter box holds category pills with counts, status pills (Any, Developing, Active, Stalled, Waiting) and "Only with news". Rows reuse `DevelopingList` with a `stories` variant: no inner chips, a branch shows its own status, and a read story says "nothing new". The hidden foot has Unhide.
- `?category=<id>` preselects a category. The story page breadcrumb's category names link there, and its "Stories" link appears through `SHELL_NAV`.
- `SHELL_NAV` becomes Home, Stories, Topics, Sources. Sign-in return covers `/shell/stories`. Signed out, the page shows a sign-in link back to it.
- Step 5 (NEWS-343) adds "New private story" and "Mine". They are drawn on this artboard but are not built here.

### 4. NEWS-342: Sources page

- Server: `GET /api/sources?range=30d|all` (behind the session). A citation is a `story_entry_sources` row on an unremoved entry of an unremoved story the viewer may see and has not hidden. The outlet is the citation label, trimmed, as the story rail counts it.
- Each row has the outlet, its group, the number of citations, the number of stories, and the date last cited. The articles under a row are each distinct source per story, newest first, with the stored note.
- 30 days counts entries from the last 30 days, up to now.
- Shell: `/shell/sources` (`lib/sources/SourcesPage.svelte`). Last 30 days and All time are buttons. Each outlet is a `<details>` row that opens to its articles.

## Plans to confirm (prompt)

- **Group when an outlet has several (NEWS-342):** yes, this can happen. `group_label` lives on each story's `story_sources` row, so the same outlet can carry different groups in different stories. The page shows the group of the most recent citation that has one. The live data could not be checked from this session.
- **Do the Sources counts need server work?** Yes. No read returns citations across stories, so `GET /api/sources` is new. Stories needs a new route too (`GET /api/stories`), but it reuses the dashboard's story read.

## Ledger

- Ruling: Sources leaves out the viewer's hidden stories. "Only hide filters", and Sources counts "your stories". Cost if wrong: a one-line SQL change.
- Ruling: future entries are ignored, not clamped to now. A clamp would show the current minute as "Stories updated", which is never a real entry time. Cost if wrong: small.
- Ruling: Sources leaves out removed items for the admin too, as the ticket's acceptance asks. Cost if wrong: small.
- Ruling: the story page gains Home's "Refresh failed" and login lines, because it now shares the watch. Before this, it showed neither. This is noted in the PR; WHATS_NEW for NEWS-345 stays "No user-visible change." as Phil asked.
