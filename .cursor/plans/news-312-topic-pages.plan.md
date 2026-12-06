# NEWS-312: My topics, topic follow and hide, topic pages, All topics

Step 3 of the UI-first order. Approach: SDD, built inline in a Claude session (CLAUDE.md, "SDD in a Claude session"), then one fresh sub-agent reviews the whole branch. TDD inside each task. Data before UI.

Sources: NEWS-312 text (decisions of 2026-12-03), Jira comment 10509 (approved draft), the Design artifact "informed-news topic pages draft" (topic page and All topics artboards), Round 2 mockup page 1 (My topics box), DECISIONS 2026-12-06 (NEWS-348).

## Phil's answers (2026-12-06, 2:15 PM ET)

NEWS-348 merged after NEWS-312's decisions and conflicted with them. Phil chose:

1. `/` stays as NEWS-348 built it: the dashboard, signed in and signed out. No redirect. Signed-out readers reach All topics from the header's Topics link.
2. `/brief` and `/latest` redirect to All topics. `/latest/<category>/<index>` redirects to the topic page of the section that holds that story, with the story open; if it is not in any section, to All topics. This overrides "moving `/latest/…`" and "removing the Brief" in the 348 entry's "What it rules out".
3. URLs: All topics `/shell/topics`, a topic page `/shell/topics/<topicId>`, topic editing `/shell/topics/edit`.

## Confirmed in this plan: filtered-out counts per topic

Yes, with a small server change. Each triage record keeps `topicIds`. Dropped records with `triagedAt` inside `TRIAGE_WINDOW_HOURS` (48, the Brief's "about two days") are counted per topic id. Drops with no topic id (off-topic everywhere) count for no topic. `/api/triage/filtered` sits behind sign-in, so the counts go on the public `GET /api/brief/overview` as `topics`. Shown = the section's `storyIds` + `moreIds`.

## Scope

- **T1 (server) topic summaries on the overview.** `buildTopicSummaries` in `mvp/server/src/services/topicSummaries.ts`: one row per desired topic in Brief order (sections first, then quiet, then other desired topics): `topicId, name, level, shown, filteredOut, lastNewAt, keywords`. `keywords` only when signed in (signed out: `[]`, so "why shown" names the level only). `lastNewAt`: the newest `triagedAt` of a kept record for the topic, or null. `/api/brief/overview` returns `topics`. Tests first.
- **T2 (server) topic follow and hide routes.** On the dashboard router, behind the session: `GET /api/topic-states` (the user's topic states), `PUT /api/topics/:id/follow-state` with `{ state: 'follow' | 'hide' }`, `DELETE /api/topics/:id/follow-state`. Unknown or undesired topic: 404. No account (password-only operator session without a user): 403, as for stories. Uses `followStore` (no schema change; `user_follows.topic_id` exists since v3). Postgres tests first.
- **T3 (shell) data.** `apps/web/src/lib/topics/myTopics.ts`: parse `topics` from the overview and the states; order (followed first, then Brief order); split hidden; "why shown" text (`Core · keywords a, b, c` plus `· nothing new since <weekday>` when shown is 0 and `lastNewAt` is older than the window start; at most four keywords); count label `N shown · M filtered out`; follow/hide client calls. Unit tests first.
- **T4 (shell) MyTopics box.** `MyTopics.svelte`: heading, Edit topics link, each topic with name link, counts, `why shown` disclosure (closed by default), "N hidden topic(s) · Show" that lists hidden topics with Unhide, Filtered-out stories link (side-column variant). Replaces the dashboard placeholder (signed in). Signed out on topic pages: no follow controls, no hidden line, plus a sign-in link that returns to the same page (`signInHref`).
- **T5 (shell) pages.** `/shell/topics` All topics and `/shell/topics/[topicId]` topic page, both in `ShellFrame` with the My topics side column. `BriefScreen` gains props `topicId`, `hiddenTopicIds`, `embedded`, and a per-section `sectionActions` snippet, and the `?story=<articleId>` open-and-scroll. Kept tools: Add story, Settings (keyword filters), Approved/Filtered/All, Less like this, Like, full story, Mark as read, More. Pills row: All N and one pill per visible topic, as links. Topic page: name, `CORE · N shown · M filtered out`, Follow/Following and Hide topic (Show topic when hidden), Add story, "STORIES · LAST TWO DAYS". All topics: "All topics", "N stories · last two days", Follow and Hide topic beside each section heading, hidden topics left out, "Nothing new: …" line. The topic edit page moves to `/shell/topics/edit`, unchanged inside.
- **T6 (shell) redirects and links.** `/brief`, `/latest`, `/latest/<cat>` → `/shell/topics` (replace). `/latest/<cat>/<index>` → topic page `?story=<articleId>` or `/shell/topics`. Back to Brief / View latest stories / "Add topics" / refresh-login links updated. Sign-in return: signed-out pages link to `/shell/sign-in?next=<current path and query>`. `shellOwnsPath` unchanged (the shell still owns those paths, to redirect them).
- **T7 docs.** PRODUCT_SPEC scenarios, WHATS_NEW (2026-12-06), DECISIONS entry (Phil's three answers, counts rule, supersedes in the 348 entry), ROADMAP step 3 row, ROUTE_MAP. Playwright: update `/brief` specs, add a topics spec.

## Seams kept open for later steps

- Step 4 (NEWS-341, 342): adds Stories and Sources to `SHELL_NAV`; nothing here takes those paths. The breadcrumb's `STORIES_HREF` is untouched.
- Step 5 (NEWS-343): no shared files.
- Step 6 (NEWS-344, 315): the side column drops below the stories under about 900px, one column, no sideways scroll at 375. The phone layout proper is step 6.
- `?entry=…&from=telegram` story links and `/shell/story/…` are untouched.

## Acceptance / test plan

- Server: summaries (counts in and out of window, no-topic drops, undesired topics left out, keywords only signed in, `lastNewAt`), routes (states list, set, clear, 404 unknown topic, 401 signed out, 403 no account), with Postgres.
- Shell unit: myTopics helpers; MyTopics box (counts, closed why-shown, hidden line, unhide, signed-out sign-in link); topic page and All topics (section filtering, hidden left out, Follow/Hide calls, `?story=` opens the card); redirects (each path, missing story); sign-in return for the new paths. Run in UTC, America/New_York and Asia/Tokyo.
- `test:repo`, `test:shell-build`, `check` 0 errors, local Playwright.
- Browser check at 1280, 390, 375 on seeded data, signed in and signed out, against the artboards.

## Ledger

| Task | Status | Commit | Notes |
|---|---|---|---|
| T1 overview topic summaries | done | NEWS-312 commit | `topicSummaries.ts`; overview test updated |
| T2 topic follow routes | done | NEWS-312 commit | `topicFollowRoutes.ts`, Postgres tests |
| T3 shell data helpers | done | NEWS-312 commit | `myTopics.ts` |
| T4 MyTopics box | done | NEWS-312 commit | dashboard reuses its overview read |
| T5 pages | done | NEWS-312 commit | `TopicsPage.svelte`; BriefScreen `embedded` |
| T6 redirects and links | done | NEWS-312 commit | 307 for `/brief`, `/latest`, `/latest/<cat>`; browser for story links |
| T7 docs and e2e | done | NEWS-312 commit | `e2e/shell-topic-pages.spec.ts` |
| Final review (fresh sub-agent) | done | NEWS-312 commit | 1 Important (Less like this links), minors fixed: canFollow on failed states read, per-topic revert, topic filter in plain list, a11y names, doc drift |
