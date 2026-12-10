# NEWS-368 (T2) with NEWS-370: Morning detail pages

Approach: SDD in a Claude session (inline build, one fresh sub-agent review). TDD per task, failing tests first. Data before UI. Phil's answers: NEWS-367 comment 10560, NEWS-368 comment 10563 (Dec 9, 2026).

Branch `feat/news-368-morning-detail-pages`. PR title `feat(NEWS-368, NEWS-370): add Morning detail pages as one template for the four cards`. Commits: plan add, `perf(NEWS-370)`, `feat(NEWS-368)`, plan delete.

## Task 1 (NEWS-370): bound the Morning day read

`morningRead.ts`: per-card nearest-day queries in SQL (the day worked out from the id by the same rule as `morningDayOfId`, impossible dates dropped without a cast error). No schema change. A test shows a handful of rows come back with 300 stored posts. Answer unchanged.

## Task 2 (NEWS-368, server): `recentDays`

The read gains `recentDays`: the card's posted days in the 7 days ending at `requestedDate`, oldest first. Store and route tests. INGEST.md documents it.

## Task 3 (NEWS-368, shell): page model `src/lib/morning/morningPage.ts`

Pure functions with vitest tests: parse and check the read's answer; ET day labels ("Thu Nov 12"); posted time in ET ("7:00 AM ET"); the 7-day strip from `requestedDate` and `recentDays`; sections (paragraphs by newline; a source links only when its url matches `^https?://`); weather full grid (every place and day, now line, alert amber, note); market quotes with S&P, Nasdaq and VIX marked "on card", notes; the card link for a Morning card (`/shell/morning/<card>/<day from id>`, else the post's ET date).

## Task 4 (NEWS-368, shell): the page and the card links

- Route `src/routes/shell/morning/[card]/[date]/+page.svelte` → `MorningPage.svelte` in `ShellFrame`.
- Frame: ← Home and breadcrumb; header (card, posted time ET, writer, id, section count); title "<Card> · <day>"; previous / next day (next off as "not yet"); card switch pills for the same requested day; "as of" line; "On the card"; the card's own block; sections; side panel "This post" (card, day, posted, source, Original link); recent days strip.
- Own blocks: weather grid; market quotes and notes; OSINT none (sections are its briefs); BLUF "That day's cards" (three more reads) and that day's Breaking.
- Unknown card, a future or pre-first date: not found. Signed out: "Sign in to …" with a return link. Unavailable: "data unavailable".
- `MorningCards.svelte`: each card gets a quiet "Full page ›" link at its foot and the whole card is clickable; card content unchanged.
- Phone: one column below 640px, 44px targets, no sideways page scroll.

## Task 5: docs, tests, review

PRODUCT_SPEC, DECISIONS ("as built"), ROUTE_MAP (Shipped), ROADMAP (T2 Done), WHATS_NEW, INGEST (`recentDays`). Server tests with Postgres, test:repo, shell unit in UTC, New York and Tokyo, check, build, test:shell-build, Playwright with new specs at 375, 390 and 1280. Browser check on seeded data, screenshots to Phil. One fresh sub-agent review. PR "do not merge".
