# Step 2 of the UI-first order: the story page (NEWS-301, with NEWS-300, 309, 326, 330)

Approach: SDD in a Claude session (CLAUDE.md "SDD in a Claude session"). Tasks are built inline, TDD within each task, then one fresh sub-agent reviews the whole branch. Branch `feat/news-301-story-page-header`, one Conventional Commit per ticket, one PR.

Spec: the five Jira tickets (current text, read 2026-12-05) and page 2 of `news-225-mockup-round2-geist.pdf`. The mockup controls the look; ticket decisions win where they differ from it (for example the banner has no ping time, and the cleared sentence is "✓ Caught up. The +N is cleared.").

## Global constraints

- Data before UI within a ticket. No schema change (seat total lives in the panel's JSON payload). No new dependency.
- Clearing rules stay as they are except where NEWS-300 changes them. Moving focus never marks entries read.
- Do not build steps 3 to 6. Keep two seams: the breadcrumb's Stories link appears by itself when NEWS-341 adds Stories to `SHELL_NAV`; the sign-in return (`?next=`) is a plain helper the phone pass can reuse.
- Docs per ticket: DECISIONS, PRODUCT_SPEC, WHATS_NEW (one 2026-12-05 entry), INGEST (seat total, `from=telegram`), ROADMAP step 2 row.

## Tasks

### Task 1 — NEWS-309: "1 entry" in the facts line
- Test: a render test with one entry expects "1 entry since"; fails today.
- Build: singular for 1, plural otherwise, in `factsLine` (StoryTimeline). The digest uses the same rule inline.

### Task 2 — NEWS-330: seat total and long entry charts
- Server: seats payload accepts optional `total` (number ≥ 0). 422 when `total` is below the sum of the segments, or below `threshold`. Rail read returns `total: number | null`.
- Shell: `isStoryRail` accepts `total` (number, null or absent → null). With a total, segments are drawn as shares of it with the rest of the bar empty, and the mark is at `threshold / total`. Without it, as now.
- Chart: span from first to last day bucket. Over 60 days → weekly buckets (weeks start Monday), title "ENTRIES PER WEEK". Over 365 days → monthly buckets, title "ENTRIES PER MONTH", axis "Oct 2025". Aria label follows.
- Tests first: jsonShapes (accept, both 422s), storyRailRead (total read back), storyRail.test (bucketing at 60/61 and 365/366 days, titles), a StoryRail render test (mark at threshold/total, empty remainder).

### Task 3 — NEWS-326: timeline filter gaps
1. When the last "show more" removes the footer, focus moves to the first newly shown entry (articles get `tabindex="-1"`).
2. A persistent `role="status"` region carries "No entries match."
3. One "Official" chip: matches the label (`official`, `official_ruling`) or a tag whose slug or chip name is "official" (any case); that tag gets no chip of its own.
4. With a chip on, "show more" loads PAGE_SIZE more entries and then keeps going until at least one more matching entry shows or none are left. The footer reads "Showing <shown> of <matching> matching entries · earlier (…dates of the unloaded matching entries…)". No footer when no unloaded entry matches.
- Tests first in `storyFilters.test.ts` and `StoryTimeline.test.ts`; Playwright for focus.

### Task 4 — NEWS-300: long page opened at an entry
- Rule: on a page opened with `?entry=`, the +N clears once both the newest and the oldest new entry have been on screen (any part inside the viewport) and the reader has scrolled at least once. Opening or the jump alone never clears. First visit too (no stored place: every entry is new). The no-`?entry=` rules and the five-second fit timer are unchanged.
- Wording: "✓ Caught up. The +N is cleared." everywhere.
- Pure rule in `timelineClear.ts` (`readUpToOnEntryVisit`), unit tests first; Playwright first for both cases (stored place and no stored place) and the wording.

### Task 5 — NEWS-301: breadcrumb, header line, boxed NOW, Telegram banner and badge, sign-in return
- Link contract: `fromTelegram(href)` is true only for exactly one `from=telegram`. `parseStoryEntryLink` allows `from=telegram` as the only other key. `buildMorningMessage` adds `&from=telegram`; `acceptMorningMessage` requires it.
- Page: banner "↗ Opened from Telegram · jumped to the entry it was about" with Dismiss, above the breadcrumb, only when `from=telegram` and the `entry` names a live entry on the story. Dismiss hides the banner, drops `from` from the address with `replaceState` (keeps `entry`), and keeps the badge and highlight for the visit. Badge "FROM TELEGRAM" first in that entry's chips. A missing or removed entry: no banner, no badge.
- Breadcrumb: "← Home" (link, boxed), then "Stories" (plain until `SHELL_NAV` has `/shell/stories`) and the category names as plain text, joined with " / ".
- Header line: status box (developing amber, active red, others grey, as the dashboard) plus Branch / Private / Hidden marks and the facts, on one wrapping line. Title below. NOW in a box. `overflow-wrap: anywhere` on the title, hub line, facts, breadcrumb and banner.
- Sign-in return: the signed-out story page links to `/shell/sign-in?next=<path and query>`. The sign-in page follows `next` only when it is a same-origin path (starts with one `/`, no backslash, no control characters); otherwise `/shell`.
- Tests first: storyEntryLink (from, parse, morning), `signInReturn` helper (accept, refuse `//evil`, `https://evil`, `/\evil`, `javascript:`), StoryTimeline render (breadcrumb, Stories plain, banner, Dismiss, badge, no banner without `from`, no banner for a missing or removed entry), Playwright (Dismiss drops `from` and a reload shows no banner; the wrap spec at 375/390 with a long title, hub title, facts and category).

## Ledger
`.superpowers/sdd/news-301-step-2/progress.md` (git-ignored), per the skill.
