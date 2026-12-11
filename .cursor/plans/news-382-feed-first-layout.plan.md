# NEWS-382 (with NEWS-362): Home as the Round 4 feed-first panel layout

Approach: SDD, built inline in a Claude session (CLAUDE.md § SDD in a Claude session), one fresh sub-agent reviews the whole branch before the PR. TDD inside each task: failing tests first.

Drawings: "informed-news Round 4 dynamic Home draft" (Main, PhoneHome, PanelStates, PhoneStates, Skeletons, PhoneSkeletons; LiveStates only for the chip's room). Round 2 PDF controls the look.

Branch `feat/news-382-feed-first-layout`. Commits: plan add, `feat(NEWS-382): …`, `feat(NEWS-362): …`, plan delete. PR title `feat(NEWS-382, NEWS-362): Home as the Round 4 feed-first panel layout`.

## Confirmed answers

- Open questions 1–5 take the recommended answers: a story with news shows in both the feed and Developing (this ticket keeps Developing; the feed is NEWS-383); the trackers line stays above; a down Market move stays red; the phone feed is 8 rows then Show all (NEWS-383); the stream is checked on QA (NEWS-381 with NEWS-384). Nothing in the code argues for changing one.
- Order: Phil confirmed (Dec 11, 4:20 PM ET) that NEWS-382/362 run before NEWS-363, which reuses `Skeleton.svelte`. This PR rewords the Next order (step 4 waits for step 5's first item) and adds a DECISIONS line.

## Layout

1280 (≥ 960px): trackers line; Morning strip (four cards, one row); then two columns `minmax(0,1.65fr) minmax(0,1fr)`:
- left: `moving` slot (Breaking as today until NEWS-383), then Developing, one line per story;
- right: `topics` slot (the current My topics until NEWS-386), CFP (shorter), Quiet folded in `<details>`.

Below 960px and on the phone: trackers, moving, morning, developing, topics, cfp, quiet (one column; grid areas in that order). 44px targets and no sideways scroll stay as NEWS-344 set them.

Implemented as one grid with named areas (`trackers`, `morning`, `moving`, `developing`, `topics`, `cfp`, `quiet`). At ≥ 960px the two columns are two stacked flex columns so a tall left column does not stretch the right rail rows: `grid-template-areas: 'trackers trackers' 'morning morning' 'left right'` with `.col-left` and `.col-right` wrappers; below 960px the wrappers are `display: contents` and the areas take the phone order. Areas carry `data-area` so tests read the order from the DOM and the computed order.

### Per block

- **Morning strip** (`MorningCards strip`): BLUF and OSINT bodies cut to the first two sentences; OSINT keeps its Watch line. Weather shows the first three places as name, "now" temperature and today's high/low, then the first alert in amber (else nothing); the four-day table stays on the full page. Market shows only the S&P, Nasdaq and VIX lines (no body, no notes). "latest on file", "Full page ›", the whole-card link, the Weather +1 and its clearing are unchanged. Columns 1fr 1.45fr 1.15fr 1fr at ≥ 72rem as now; two columns, then one, below.
- **Developing** (`DevelopingList layout="line"`, Home only): chip, title (with "↳ hub" inline), "+N new" or the relative time, Follow · Hide on one line. The NOW line and read-up-to leave the Home row (they stay on the story page; NEWS-383's feed brings the NOW line back to Home). Chips, Hide → "Hidden. Undo", the hidden foot and the failure lines are unchanged. Stories page keeps the full rows.
- **CFP** (`CfpList compact`): first view is 5 rows instead of 10, still extended to every new row and the first read row (so the +N edge is always on screen and the clearing rule is untouched — the drawing's "8 more new" would hide new rows behind Show all, which would let a scroll past three rows clear eleven; ruled out). Tighter type. +N, the read-up-to line, Show all/Show fewer and the footer stay.
- **Quiet**: a `<details>` whose summary is "Quiet · no change since you read them · N"; closed by default. The rows inside are unchanged.
- **Moving slot**: `BreakingList` as today, in a `moving` area.
- **Topics slot**: the current My topics box, in the right rail.

### Header room (Search button, live chip)

No button or chip is drawn. `ShellHeader` gets two empty, `aria-hidden` slot elements in the drawing's places: `data-header-slot="search"` right after the nav (it takes the nav's `margin-right: auto`, so the status line keeps its place), and `data-header-slot="live"` between the times and Refresh. They take no width yet (see the ruling below); below 640px they are hidden (the phone draws Search as a 44px icon in the brand row and the chip on the folded times line, both filled by those tickets). The run dot, times and Refresh are unchanged.

## NEWS-362 skeletons

- `apps/web/src/lib/shell/Skeleton.svelte`: one shared component. Props: `kind` ('bar' | 'title' | 'tile' | 'box'), `width`, `height`. Static (#1c1c20 bars, #18181c tiles, #111113 boxes with #242428 borders), no animation, `aria-hidden="true"`.
- `apps/web/src/lib/shell/LoadingStatus.svelte`: the one visually hidden `role="status"` "Loading…" line per page.
- Home: while `view.kind === 'loading'`, the same grid with skeleton boxes in each area (trackers bars, four Morning boxes, moving rows, developing lines, neutral topic tiles with no names, CFP lines, Quiet fold). The box heights follow the drawing so the data does not push the header or the boxes that stay.
- Story page: while 'loading', a skeleton title box, digest box, three timeline rows, and a rail of four boxes (two columns ≥ 640px; below 640px the rail sits under the timeline as four folded rows).
- Signed out and errors replace the skeleton as today. Refresh and the background re-check never show it (they keep `ready`).

## Rules that must still hold (tests that survive the move)

- +N and read places clear only on the reader's own scroll (or 5 s on a page that cannot scroll): existing CfpList, MorningCards and timeline tests stay green; a Home test asserts CFP stays +N with no scroll after the move.
- `cfpClearedKey` and `weatherClearedKey`: existing DashboardHome tests stay green against the new DOM.
- A failed background read keeps the last good view: existing test.
- Times UTC stored, shown local, nothing after now: unchanged code; tests run in three zones.
- Per-user follow, hide, read state; private stories; two doors: unchanged (no server change).
- Browser-clock formatting after mount (NEWS-372): the strip's helpers are pure on the data; no new clock formatting before mount.

## Tasks

1. **Grid areas and 1280** (NEWS-382). Tests first: DashboardHome renders areas in the DOM order trackers, morning, moving, developing, topics, cfp, quiet; at ≥ 960px moving/developing sit in the left column and topics/cfp/quiet in the right; Quiet is a closed `<details>`; Developing rows are one line on Home; Morning strip text; CFP first view 5; header slots exist, empty and `aria-hidden`. Then the code.
2. **Phone order** (NEWS-382). Tests first: below 960px the column wrappers are `display: contents` and the areas take the phone order; 44px targets kept (phoneTapTargets test extended to the summary and the line rows). Then the code. Commit `feat(NEWS-382): …` with docs (task 4's PRODUCT_SPEC/WHATS_NEW/ROADMAP/DECISIONS lines for 382).
3. **NEWS-362 skeletons and shared component**. Tests first: Skeleton is aria-hidden and static; Home 'loading' renders skeleton areas in the grid and one status line; story page 'loading' renders title, timeline rows and rail; signed out replaces the skeleton. Then the code. Commit `feat(NEWS-362): …` with its PRODUCT_SPEC/WHATS_NEW lines.
4. **e2e and docs**: `e2e/shell-home.spec.ts` to the new layout, line 78 wording; a layout-shift check from skeleton to data; PRODUCT_SPEC (Dashboard), WHATS_NEW, ROADMAP Next order wording, DECISIONS line. Split into the two ticket commits.

## Ledger

- 2026-12-11 4:20 PM ET — Pre-checks: main `e05111f`, CI and Release green (container check in CI job), no open PRs. Jira tickets have no comments. Phil confirmed the order (382/362 before 363).
- Ruling: CFP keeps every new row in the first view (base 5 instead of 10) — the drawing's "8 more new · Show all" would hide new rows and break the scroll-clears-+N rule — cost if wrong: CFP is taller than drawn when many items are new.
- Ruling: the Home Developing row drops the NOW line and read-up-to until NEWS-383's feed carries them — the ticket says "one line per story" — cost if wrong: between this merge and NEWS-383, Home shows no NOW lines.
- Ruling: Developing shows every row (no "4 more" cap) — a cap is not in the ticket's scope and would change what Hide/Undo act on — cost if wrong: a longer list than drawn.
- Ruling: the header slots take no width — measured at 1280, the header row uses about 1130px of 1232 today (brand 106, nav 219, status 760, gaps), so reserving 7.5rem + 3.5rem wrapped the times line onto a second row — cost if wrong: NEWS-387/384 must find about 100px (for example a shorter times line, as the drawing's) when they fill the slots.
- 2026-12-11 5:20 PM ET — Branch review (fresh sub-agent): no blockers. Fixed: phone line rows with a removal mark stack in order; a Market strip card with no figures keeps its body; firstSentences skips initials and short forms and caps at about 220 characters; compact CFP no longer resizes the read-up-to line; spec wording for day-only rows and the "↳ hub" line; one column below 960px (59.99rem), two at 960; the skeleton-areas test checks classes. Left as noted in the PR: Quiet's in-fold Undo or failure line is unseen if the reader closes the fold mid-action; `<h2>` inside `<summary>`; DOM order differs from visual order below 960px (older pattern).
