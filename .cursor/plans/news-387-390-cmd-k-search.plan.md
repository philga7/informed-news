# NEWS-387 (Cmd-K search) with NEWS-390 (header room): plan and ledger

Branch `feat/news-387-cmd-k-search`, one PR `feat(NEWS-387, NEWS-390): Cmd-K search over stories, topics and sources`.
Two commits: `fix(NEWS-390): …` (header) and `feat(NEWS-387): …` (search). Approach: SDD, built inline in a Claude
session (or Grok Build), with one fresh sub-agent review before the PR. **Delete this file before the PR opens.**

Drawings (approved Dec 11): artifact `20e7303b-6bb2-4a12-bd46-250b975c0fb6`, artboards Main (header), CmdK, PhoneCmdK.

## Grill answers (Phil, Sat Dec 12, 2026, about 11:15 PM ET; all the recommended options)

1. **Header room (NEWS-390):** use the drawing's sizes first (times line 12px, the drawing's tighter gaps: row gap 20px,
   nav gap 16px). If the row still does not fit at 1280 with Search and the widest chip (`OFF · AS OF 10:42 PM`), shorten
   the desktop labels to "Updated 9:00 PM · CFP 9:02 PM · alerts 9:59 PM · next 9:00 AM". The times stay on the row.
2. **Row details: as drawn.** Stories: status, "+N new" for the reader, age of the latest entry ("Active · 13 h ago").
   Topics: "Topic · N shown" (the Brief's 2-day count). Sources: "Outlet · N citations" (30 days).
3. **Morning Go to links:** today's date in ET, built in the page with no read. A card not yet posted shows its page's
   own not-posted state.
4. **Empty box:** Go to only (Home, Stories, Topics, Sources, today's four Morning pages). No "recent".

## Builder's calls (not asked; say so in the PR)

- ⌘K / Ctrl-K opens the overlay even when focus is in a text field (it is not a typing key); the handler acts on that
  chord only and never on other keys outside the overlay. It calls `preventDefault` so the browser's own Ctrl-K does not run.
- Stories are matched by reusing `readStoryList` (the dashboard's exact private, hidden and removed rules) and filtering
  title and NOW line case-insensitively in memory. That is a plain ILIKE in effect, with no new SQL. Hidden (`hidden[]`) and
  removed (`removed` set) stories are left out for everyone; the admin sees private stories as everywhere.
- Topic counts need the Brief. `loadOwnedBrief` lives inside `createKiteBriefRouter`; lift it into an exported
  `createOwnedBriefLoader(deps)` (same deps) and have the search route take `readTopicSummaries: (signedIn) => Promise<TopicSummary[]>`,
  memoized for 60 s so typing does not recompose the Brief on every read. Hidden topics come from `listFollowStates`
  (as `/api/topic-states`); a 403-style no-account session has none.
- Outlets: `readSources(pool, viewer, '30d')`, filter `name` case-insensitively, meta `citations`.
- Groups are cut to 5 each. Order within a group: stories by latest entry (newest first), topics followed first then the
  Brief's order, outlets by citations.

## Tasks (ledger: `[ ]` to do, `[x]` done with the commit)

### NEWS-390 (commit 1)
- [x] T1. Failing Playwright first: at 1280 with the Search slot filled to its drawn width (about 110px) and the chip
      at `OFF · AS OF 10:42 PM`, the header row is one line (measure after `document.fonts.ready`) on Home.
- [x] T2. Failing Playwright first: on Topics and Filtered at 1280, the header's layout shift from first paint to the
      status row landing is under 0.001 and its height does not change (hold the status read with `page.route`).
- [x] T3. `ShellHeader.svelte`: drawing sizes; reserve the status row's room from first paint (a fixed-height `.status`
      placeholder with the dot, times and Refresh boxes before `status` arrives; signed out unchanged); short labels if T1
      still fails. `headerTimes.ts` gets the short label set for wide screens only if needed. No change below 640px.
- [x] T4. PRODUCT_SPEC (Shell) and WHATS_NEW if the times wording changes. Three-zone unit runs of the header tests.

### NEWS-387 (commit 2)
- [ ] T5. Server, failing tests first (`mvp/server/src/search/searchRoutes.test.ts`, in the server `test` list):
      401 signed out; 400 for an empty or blank `q` and for over 100 characters; another user's private story, a hidden
      story and a removed story never returned; the admin sees a private story; hidden topics left out; topic keywords
      match; outlets from the 30-day Sources read; at most 5 per group; 503 with no database.
- [ ] T6. `searchRoutes.ts` (`GET /api/search?q=`, after the session guard in `app.ts`), `createOwnedBriefLoader` lifted
      from `briefRoutes.ts` with no behaviour change (the brief route tests stay green). Answer:
      `{ ok, q, stories: [{ id, title, status, role, hubTitle, newCount, latestEntryAt, latestEntryPrecision }], topics: [{ topicId, name, shown }], sources: [{ name, citations }] }`.
- [ ] T7. Page, failing tests first (`apps/web/src/lib/shell/SearchPalette.test.ts`): ⌘K and Ctrl-K open when signed in,
      nothing when signed out; the header Search button opens it; typing waits 150 ms (fake timers); groups Stories,
      Topics, Sources, Go to; ↑ ↓ move across groups, Enter opens, ⌘/Ctrl-Enter opens a new tab, Esc closes; focus is
      trapped and returns to the button; "No matches for “q”"; "Search failed. Try again."; empty box shows Go to only;
      Morning links use today's ET date; reduced motion has no fade.
- [ ] T8. `SearchPalette.svelte` (dialog, `role="dialog"`, `aria-modal`, combobox input with `aria-activedescendant`,
      listbox rows) and `searchClient.ts`; the Search button in `ShellHeader`'s search slot (signed in only, with the
      ⌘K hint; on the phone a 44px icon button opening a full-width sheet with 52px rows and a Close button).
      Opens: `/shell/story/<id>`, `/shell/topics/<id>`, `/shell/sources?open=<outlet>`, `/shell/morning/<card>/<date>`.
- [ ] T9. Playwright `e2e/shell-search.spec.ts`: shortcut, keyboard, phone sheet at 375 with 44px+ rows, no sideways
      scroll at 320, focus return, no layout shift from the button.
- [ ] T10. PRODUCT_SPEC (Shell; a Search section) and WHATS_NEW.

### Ship
- [ ] Full checks: server suite, shell unit suite in UTC, New York and Tokyo, `check`, `typecheck:e2e`, `test:repo`,
      `test:shell-build`, full local Playwright. Screenshots at 1280, 390, 375 and 320, signed in and signed out.
- [ ] One fresh sub-agent review. Delete this plan. Open the PR; answer every claude-review comment; CI link.
- [ ] On "Ship <n>": squash, NEWS-387 and NEWS-390 Done, ROADMAP Next order step 5 marked Done in this PR's docs
      (it is the last item).

## Builder's calls made while building (NEWS-390)

- Short labels were needed: with the drawing's sizes the widest real row (two-digit hours, a weekday on "next",
  OFF · AS OF 10:42 PM) was about 30px over at 1280. Also took the drawing's 13px brand and links, a 16px row gap
  (not the drawn 20px) and an 8px gap inside the status row. About 3px spare in the worst case.
- The header row is 32px tall from the first paint on desktop, signed in or out (the Sign in page's header is a few
  px taller than before; nothing else changes signed out).
- The header's first times read now lands with the status (refreshWatch), so the status row is drawn once at full
  width; a failed times read still shows the status.
