# NEWS-404 with NEWS-402: closed stories and the due-read index (schema v8)

Approach: SDD, inline in a Claude session (CLAUDE.md "SDD in a Claude session"), one fresh sub-agent review of the whole branch before the PR. One PR, one commit per ticket: NEWS-402 first, then NEWS-404. This plan is deleted before the PR opens.

Phil's answers (Dec 13, about 11:10 PM ET; Jira comment on NEWS-404): `closed_at` column; final summary = `now_summary`, required non-blank on close with no `nextCheckAt` (422); `npm run checks -- close <id> [--summary "…"]`; status CHECK gains `closed` plus a CHECK that a closed story has no `next_check_at`; NEWS-402's index as written; `checks now` on a closed story refused, `skip` a no-op. UI as in the approved drawing https://claude.ai/artifact/7VCkYKbUdszE1XiCYfgH1Y.

## Tasks

1. **NEWS-402 (schema v8, index).** `stories_due_idx ON stories (created_by_agent_id, next_check_at) WHERE removed_at IS NULL AND next_check_at IS NOT NULL`. `DASHBOARD_SCHEMA_VERSION` 8, hash pinned. `schemaV8.test.ts`: applies over v7, again is safe, `EXPLAIN` of the due query uses the index on a seeded table.
2. **Schema and store (NEWS-404).** `closed` in the status CHECK and `STORY_STATUSES`; `stories.closed_at`; CHECK closed ⇒ `next_check_at IS NULL`; CHECK `closed_at` set iff status closed. Story write: closing needs a non-blank NOW summary (422 via the store's value error), sets `closed_at` (kept on a closed re-post), and reopening clears it.
3. **Reads.** Home (`readDashboard`): closed stories leave Developing, Quiet, the trackers and What's moving, and the chips' counts. `/api/stories`: closed left out unless `?closed=1`; always returns `closedCount`; rows carry `closedAt`. Story timeline: `closedAt`. Due read and `checks list`: none (no next check).
4. **Operator.** `npm run checks -- close <id> [--summary "…"]`; `now` refused on a closed story; `skip` unchanged.
5. **Web.** Stories: "Include closed (N)" checkbox, `?closed=1`, closed rows (grey Closed badge, "Closed <day>" where the time was, FINAL in place of NOW). Story page: grey CLOSED status, the closed box in place of the NOW box.
6. **Docs.** INGEST (statuses, closing), DECISIONS, PRODUCT_SPEC, ROADMAP, WHATS_NEW, ROUTE_MAP, RUNBOOK if needed.

## Ledger

| Task | Status | Commit | Notes |
|---|---|---|---|
| 1 | done | (this commit) | v8, index as written; EXPLAIN test seeds mostly-unscheduled stories, where the old created_by index loses |
| 2 | done | | closed in STORY_STATUSES and the fixed list; trigger keeps closed_at; stories_closed_complete CHECK; prepareStory 422s |
| 3 | done | | readStoryList includeClosed + closedCount; Home excludes; /api/stories ?closed=1; search includes; timeline closedAt |
| 4 | done | | checks close [--summary]; now refused on closed; skip no-op |
| 5 | done | | Stories Include closed (N) + ?closed=1 (category effect keyed on ?category only); closed rows; story page closed box; MovingFeed status word |
| 6 | done | | INGEST Closing a story, DECISIONS entry + fixed list, PRODUCT_SPEC, WHATS_NEW, ROUTE_MAP, ROADMAP step 6 |
