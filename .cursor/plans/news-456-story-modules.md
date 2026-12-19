# NEWS-456: story page modules (plan + ledger)

Approach: SDD (server read + several shell components). Built inline in a Claude session (CLAUDE.md "SDD in a Claude session"); one fresh sub-agent reviews the branch before the PR. Delete this file before merge.

Decisions (Phil, Dec 19, "all as recommended"): `modules` added to the rail read in this ticket; a front taps to the timeline chip of the tag matching its name; two PRs (chamber chart first, PR 490); include Breaking about this story, Also in, and a 30-day stale mark on figures; leave out actor "also in N stories" and plug-in signals.

| # | Task | Status |
|---|---|---|
| 1 | Server: `modules` (five kinds, sort order, re-checked, lead flag) and `lead` on seats in `GET /api/stories/:id/rail` | done |
| 2 | Shell: `readStoryRail` reads modules, branches, Breaking and also-in item by item; `leadPanel`, `railPanels`, `figureStale`, `frontChipKey` | done |
| 3 | Shell: `StoryModule` (fronts, claims, figures, actors, watch; 5 rows then All), `LeadModule` above the timeline, rail cards for modules, Breaking and Also in | done |
| 4 | Tests: server read, unit, Playwright at 1280/390/375/320; PRODUCT_SPEC and whats-new fragment | done |
| 5 | Branch review by a fresh sub-agent: fixed Breaking day (New York, not UTC) and removed branches drawn as live; read-marker test on a front tap left as a follow-up | done |
