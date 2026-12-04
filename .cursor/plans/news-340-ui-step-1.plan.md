# NEWS-340 — UI-first step 1: dashboard to the Round 2 mockup

Approach: SDD in a Claude session. Tasks are built inline, then one fresh sub-agent reviews the whole branch (CLAUDE.md, "SDD in a Claude session").
Branch `feat/news-340-dashboard-mockup`. One Conventional Commit per ticket. PR title names every key.
The spec is each ticket's Jira text (read 2026-12-04 10:40 AM ET; no comments on any). The mockup is `news-225-mockup-round2-geist.pdf`, page 1.

Later steps this must not block:

- Header is one component used on every shell page; its nav is one list, so NEWS-341 and NEWS-342 add Stories and Sources by adding entries.
- Header times are separate parts, so NEWS-344 can shrink them to one line on phones.
- Dashboard blocks are placed with named grid areas, so NEWS-344 can reorder them (phone order: trackers, Breaking, Developing, Morning, CFP, My topics, Quiet).
- My topics is an empty box with its heading; NEWS-312 fills it.

## Tasks (TDD inside each: failing test first)

1. **NEWS-336** CFP `newCount` leaves removed rows out (server `cfpRead.ts`); drop the shell subtraction in `CfpList.svelte`.
2. **NEWS-319** Morning "earlier local day" test holds east of UTC; real timers restored in `afterEach`; style tests resolve their path from the test file and tolerate whitespace.
3. **NEWS-291** "Refresh failed" clears when a later status load shows a successful run that ended after the failed attempt.
4. **NEWS-292** Follow/Hide failure under the row's buttons; Unhide failure under the hidden item; above the list when neither is shown. Wording and `role="alert"` unchanged.
5. **NEWS-310** After Hide succeeds, "Hidden. Undo" where the row was, until the next action or a reload. Failed Undo: "Unhide failed. Try again." near the line.
6. **NEWS-337** Readers get a removed hub's title with `hubRemoved: true` on the dashboard row and the timeline read; the shell shows "part of <hub>" as plain text, no link, date or reason.
7. **NEWS-338** Operator sees the server's removal line above the original on removed dashboard rows, story page, entries and Breaking items. Hidden list, tracker chips and related links unmarked.
8. **NEWS-333** Breaking block note "Telegram pings open the story at the new entry", only with items.
9. **NEWS-327** Weather card wider than the other three; two columns before the table would scroll inside its card; place names stay whole; long unspaced strings still wrap.
10. **NEWS-340** Shared header (nav, status dot + times, Refresh, date line) on every shell page; trackers line with CFP and Weather counted and pills as links; "Only trackers with news" switch; boxed two-column layout in the mockup's order; Morning styling; behaviour lines kept, design notes left out. Server adds `updates.storiesAt` and `updates.cfpAt`; the shell adds `nextAt` from the overview and reads `alertsAt` from the weather card. Docs: DECISIONS, PRODUCT_SPEC, WHATS_NEW, ROADMAP.

Checks before the PR: server `npm test` with Postgres, `typecheck`, `test:repo`, shell `test:unit` and `check`, local Playwright, browser screenshots at 1280 beside the mockup and no sideways scroll at 375, 390, 640, 833.

## Ledger

| When (ET) | Task | Entry |
|---|---|---|
| 12-04 10:45 | setup | Plan written. Jira and GitHub read; `main` at `a50f011` (v0.68.3); no open PRs. |
| 12-04 10:50 | 336 | Server count skips removed rows; shell shows it as sent. Old fixture with newCount 1 for a removed-only row changed to 0 (the new contract). |
| 12-04 10:53 | 319 | Cause: the test's fake clock (15:00Z) is already Friday east of UTC+9; component right. Clock moved to 10:00Z. Path fix uses `import.meta.dirname` (jsdom's URL is not accepted by `fileURLToPath`); folded into the 319 commit before push. |
| 12-04 10:57 | 291 | Ruling: any status load (reload after an action, running watch) clears the failure when it shows a successful run ending after the failure time. |
| 12-04 11:00 | 292, 310 | Built together, committed separately. Unhide buttons now carry `aria-label="Unhide <title>"`. Undo line ends at any other action (follow, hide, unhide, chip, hidden-list toggle). |
| 12-04 11:03 | 337 | Ruling: `hubLink: false` only when a reader's hub is removed (absent otherwise), on both reads. Reader timeline loses `hubRemoved` so no removal text reaches readers; operator unchanged. |
| 12-04 11:06 | 338 | `operatorRemovalText` in `removal.ts`; marks on dashboard row, story header, entries, Breaking. |
| 12-04 11:07 | 333 | Note beside the Breaking heading, items only. |
| 12-04 11:15 | 327 | Weather column 1.45fr; two columns below 72rem; one below 44rem (browser check showed the table scrolling at 640px with the earlier 640 breakpoint). Name min-width = longest word, capped at 14ch. |
| 12-04 11:23 | 340 | Server `updates` + `GET /api/dashboard/updates`; shared `ShellHeader` on every shell page; `TrackersLine` counts CFP and Weather, pills are links; switch in localStorage; `DevelopingList` `part` prop draws Developing and Quiet in separate boxes; Morning cards boxed, renamed Market brief / OSINT brief per mockup. Rulings: Quiet rows show "status · time" as drawn (no read-up-to); `.part` stays sans (NEWS-283 test); the trackers sentence is sans per mockup (font test updated); Follow/Hide kept on rows though the mockup draws none. Docs for every ticket are in this commit. |
| 12-04 11:33 | review | Fresh sub-agent review: no blockers. Fixed: shared action rule across the Developing and Quiet boxes (`actionSeq`/`onAction`); header clock ticks each minute; ShellFrame watches a running refresh; story-page spec lines for NEWS-337/338; DECISIONS Supersedes line; dot title; noNews respects the chosen chip; nits. Not changed: client-clock comparison in NEWS-291 (same pattern as `settleRefresh`), brief blank on Undo, "· 6–8 AM" kept as the mockup's behaviour line. |
| 12-04 11:50 | CI | `test:shell-build` failed: the SSR heading now has a class. Assertion made a regex; ran `test:shell-build` locally. Ledger times corrected to the real clock. |
| 12-04 12:05 | claude-review | NEWS-318 noted as shipped in PR #372 (ROADMAP row, PR body). NEWS-291 now compares server times only (`failedAfterRun`). NEWS-310 Undo line not set when the reader acted while the hide was in flight. Spec: chips filter Developing only. Plan file is deleted in the last commit before merge. |
