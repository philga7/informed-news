# NEWS-298 — Restyle the story timeline to the Round 2 mockup

Approach: SDD, built inline in a Claude session (Phil's prompt, 2026-11-30), then one fresh sub-agent reviews the whole branch. Delete this file as the last commit before merge.

Spec: Jira NEWS-298; Round 2 mockup `news-225-mockup-round2-geist.pdf` page 2 (story screen, left column); DECISIONS entry below. No schema change, no new dependency.

## Global constraints

- No behaviour change to NEW marks, the divider position, +N clearing, `?entry=` highlight and scroll, Follow/Hide. `timelineClear.ts` is not edited. The `data-entry-id` and `data-highlight` attributes stay.
- Out of scope: digest, chips filters, New only, paging and the "Showing N of M" footer (NEWS-299, NEWS-280); right rail and two-column frame (NEWS-281); breadcrumb, header, facts line, NOW box, Telegram banner and badge (NEWS-301). The story header above the timeline is left as it is.
- Colours are sampled from the mockup PDF: card `#111114`, border `#232328`, text `#ececee`, body `#9a9aa2`, muted `#62626a`, blue `#8fb0ff`, green `#3ecf8e`, amber `#f2a93b`, highlight `#1c1f2a`. They are scoped to the timeline card; the dashboard is not restyled.

## Tasks

### Task 1: Date column text (pure function, tested)

- Export `entryWhen(item, { now?, timeZone?, locale? })` from the module script: `{ date, clock }`.
- `time` precision: `date` = short weekday + short month + day in the reader's zone, with the year when it is not the current year; `clock` = local time plus a short zone name.
- Zone name: `timeZoneName: 'shortGeneric'` when it gives 2–4 capital letters (ET, PT); otherwise `short` (GMT, UTC, GMT+1). Long generic names ("United Kingdom Time") are never shown.
- `day` precision: weekday + month + day in UTC (year when not the current UTC year); `clock` null.
- No relative age anywhere.
- The "you last opened this story" divider adds the zone name, as drawn.

### Task 2: Markup and style

- Timeline wrapped in a boxed card `<section class="timeline">` with heading "Timeline · newest first" (an `h3`, shown in mono capitals).
- Caught up line in a dashed green box inside the card.
- Each entry: two-column grid, date column (date, then clock) and main column (chip row: NEW, label, tags; headline; body or change list; source chips). Linked sources get an `↗` (aria-hidden); unlinked ones are plain chips.
- New entries (`data-new`): blue left bar and blue date. Highlighted entry: lighter box with a blue border. Divider: centred blue mono text between rules.
- Below 640px: one column, date and clock on one line above the entry.

### Task 3: Tests

- Unit tests for `entryWhen` with fixed zones (America/New_York, Europe/London, UTC), day precision, year rule.
- Rendering tests: date column text, no "ago", `data-new` on new entries only, section heading inside the card, arrow on linked sources only, divider with zone.
- Existing clearing tests and the local Playwright suite (short-page cases included) pass unchanged.

### Task 4: Docs

- DECISIONS: the 2026-11-29 story page entry from the handoff (verbatim).
- ROADMAP: split row 8 into NEWS-297 (Done), NEWS-298 (Done, this change), NEWS-299, NEWS-280; row 9 becomes NEWS-281 (with the two-column frame, waits on NEWS-298); note NEWS-300 and NEWS-301.
- PRODUCT_SPEC story page scenario; WHATS_NEW dated the ET merge day.

### Task 5: Verify

- `bun run test:unit`, `bun run check`, `bun run build`, local Playwright; `npm run test:kite` for docs contracts.
- Screenshots at desktop (1280) and phone (390) widths compared with the mockup.
