# NEWS-280: story timeline filters, New only, paging

Approach: SDD, tasks built inline (CLAUDE.md "SDD in a Claude session"), one fresh reviewer on the whole branch.
Binding: ticket NEWS-280, DECISIONS 2026-11-29 story page entry, Round 2 mockup (controls).
No server, schema or dependency change.

## Global constraints
- The server returns all entries; paging and filtering are in the page. Choices are not in the URL.
- A filtered or short page never marks a hidden new entry as read.
- A chip, switch or footer click never clears by itself.

## Task 1: pure rules (`lib/dashboard/storyFilters.ts` + test)
firstViewCount (10; all new; one read below; ?entry= target); tag chip labels; chips and counts on counted
entries, zero hidden unless selected, Official last; filterEntries; dividerIndex; footer text.

## Task 2: the page (`StoryTimeline.svelte` + component tests)
`earlierSummary` in the Timeline type; chips, New only, footer, empty line, divider rule; deep link jumps once.

## Task 3: clearing (component tests + `e2e/story-timeline-filters.spec.ts`)
Pause while a new entry is hidden (scroll and timer); control presses are not gestures; after a list change
drop any held gesture, recapture, then start the timer if the page cannot scroll, cancel if paused or it can.

## Task 4: styles from the mockup, browser check at 375/390/640/1280, docs
PRODUCT_SPEC, WHATS_NEW (ET date), ROADMAP row 8d, DECISIONS note for choices not in the 2026-11-29 entry.
