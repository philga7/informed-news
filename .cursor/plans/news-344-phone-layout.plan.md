# NEWS-344 — fit the shell pages to phones (UI-first step 6)

Folded: NEWS-315, NEWS-347, NEWS-353, NEWS-355, NEWS-221, plus the story timeline's entries dated ahead (NEWS-344 comment 10555).

**Approach:** SDD in a Claude session. Tasks built inline, TDD inside each, data before UI, one fresh sub-agent review of the whole branch before the PR. Ledger: `scripts/sdd-workspace` for this plan.

**Branch / PR:** `feat/news-344-phone-layout`; title `feat(NEWS-344, NEWS-315, NEWS-347, NEWS-353, NEWS-355, NEWS-221): fit the shell pages to phones` (drop NEWS-221 if it does not reproduce). One Conventional Commit per ticket, plus this plan's add and delete commits.

**Proposed scope:** NEWS-344 comment 10556. **Phil's answers** (Dec 8, about 3:45 PM ET; comment 10557), all as recommended:

1. Weather read place mirrors CFP: `PUT /api/weather/read-marker` `{ readUpTo }` = the card's `postedAt`; 400 after the latest weather card (or none), 403 without an account. Shell writes it once the card is seen (scrolled past, or the short-page timer).
2. Story timeline hides entries dated after the server's now until their time.
3. The 320px Morning weather table is tightened under 360px to fit its card.
4. The Morning line drops "6–8 AM".

## Decisions that bind (NEWS-344, Dec 3, about 9:11 PM ET)

Design at 390px, check at 375px. Header: name and Refresh, then the four links, then one short update line that opens; no menu button. Dashboard order on phones: trackers, Breaking, Developing, Morning, CFP, My topics, Quiet. Trackers line and pills swipe sideways in their own strip. Story rows: status, +N and time on top. Topic pages: My topics below the stories. Story page: rail below the timeline, each section folded. Sources: two even lines per row. Tap targets at least 44px. Artboards: PhoneHome, PhoneStory, PhoneTopic, PhoneStories, PhoneSources, PhoneWrite.

## Tasks

### Task 1 — NEWS-347 weather read place, and the timeline's entries dated ahead
- Server: failing tests in `dashboardRoutes` tests: PUT writes the weather place and `trackers.weather` drops; a newer card brings it back; 400 for a bad time, a time after the latest card, or no card; 403 without an account. Route in `dashboardRoutes.ts` beside the CFP one.
- Shell: failing `MorningCards`/`DashboardHome` tests: after the Weather card is seen the +1 leaves the trackers line; a load or jump alone does not clear it. Reuse the CFP seen rule (`trackUserScroll` / short-page timer).
- Timeline: failing `storyTimelineRead` test: an entry dated after now is not in the read (nor counted); it is once now passes it. Filter in the read with the same `now` the rows use. DECISIONS line under the Dec 8 rule.
- Commits: `fix(NEWS-347): …`; timeline change in `fix(NEWS-344): …`.

### Task 2 — NEWS-353 and NEWS-355
- `refreshWatch.ts`: failing test that an older overview read arriving after a newer one changes nothing; tests for `stop()` and the poll cap; story page "Refresh failed" test. No wording change.
- `articleDateLabel`: failing test that a past-year date shows the year and a current-year date does not, in UTC, America/New_York and Asia/Tokyo.
- Commits: `test(NEWS-353): …` or `fix(NEWS-353): …`; `fix(NEWS-355): …`.

### Task 3 — NEWS-221
- Reproduce in a browser on `/shell/topics` and a topic page, signed out. If it reproduces: failing tests for both states, then gate Mark as read and Mark all as read on sign-in. If not: say so on the ticket and drop it from the PR title.
- Commit: `fix(NEWS-221): …`.

### Task 4 — NEWS-315 browser specs
- Brief spec on the hermetic `topics` scenario: All topics and a topic page per the ticket's list.
- Layout specs mocking the API: `/` (Breaking first, long strings), Stories and Sources at 375, 390, 640 and 1280px — no sideways scroll, headlines keep usable width. Phone checks for the step 6 layout (header rows, swipe strips, 44px targets) fail before Task 5.
- Commit: `test(NEWS-315): add Playwright specs for the shell Brief and the page layouts`.

### Task 5 — NEWS-344 page by page
Header (ShellFrame) → Dashboard → Story page → Topic pages and All topics → Stories → Sources → writing screens (NewStory, YourStory with the "More" fold over `[data-entry-more]`, 44px buttons). Morning line drops the hours; 320px weather table fits. Unit tests where logic changes; the Task 4 specs go green.
- Commit: `feat(NEWS-344): fit the shell pages to phones`.

### Task 6 — docs, checks, review
PRODUCT_SPEC, WHATS_NEW, DECISIONS, ROADMAP (step 6 row, folded tickets, NEWS-221 off the pause note), ROUTE_MAP (weather marker), CLAUDE.md pause note. Full test run, browser walk at 375/390/1280 signed in and out and as an owner, screenshots to Phil, one fresh sub-agent review, PR, review replies, then delete this plan last.

## Out of scope
NEWS-351, 354, 339, 331 and the rest of the wait list. Anything under `.github/workflows`.
