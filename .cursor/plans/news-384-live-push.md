# NEWS-384 (with NEWS-381): live push (SSE) to Home

Approach: SDD, inline in a Claude session; one fresh sub-agent reviews the branch before the PR.
Stacked on `feat/news-383-whats-moving-feed` (the "N new" pill lives in the feed).
Delete this file before the PR opens.

## Tasks

1. Server: change feed. `mvp/server/src/stream/changeFeed.ts`
   - `notifyChange(pool, kinds)`: `SELECT pg_notify('informed_news_changes', json)` after a write commits.
   - `createChangeFeed(pool)`: one LISTEN client, opened on the first subscriber, released when the
     last leaves; reconnects with backoff; fans out `{ kinds }` to subscribers.
2. Server: `GET /api/stream` (`streamRoutes.ts`), behind `requireApiSession` (401 signed out; the
   session is checked on connect). `text/event-stream`, `Cache-Control: no-cache, no-transform`,
   `X-Accel-Buffering: no`. `: connected` first, `event: change` with `{"kinds":[...]}` only, a
   `: keep-alive` comment every 25 s, and `event: bye` then close after 10 minutes so the session is
   checked again (NEWS-371 note). 503 with no database. No schema change, no Redis.
3. Server: ingest calls `notifyChange` after each write that changed something (batch: one notify with
   the union of kinds; remove: the removed item's kind). `cfp_item` and `cfp_day_note` are `cfp`.
4. Page: `lib/shell/liveStream.ts`: EventSource client. States live / reconnecting / off / paused.
   Closes when the tab is hidden, reconnects on return. Backoff 1, 2, 4, 8, 16 s, then off; the
   5-minute re-check stays. `onChange(kinds)`, `onResync()` after a dropped connection reopens.
5. Page: `LiveChip.svelte` in the header's `live` slot: LIVE, RECONNECTING…, OFF · AS OF <time>,
   PAUSED; a button that opens one line; a labelled dot below 360px; shown on the phone beside the
   folded times line.
6. Page: Home wires the stream (signed in only). A push re-reads `/api/dashboard` in the background.
   New feed rows wait behind "↑ N new · show"; a tap inserts them and keeps the pill where it was.
   Rows already shown keep their place until then; counts update in place (blue for up to 600 ms).
   A row under the pointer or focus is not taken away by a push. Reduced motion: no fades.
7. NEWS-381 (own commit): hosting notes for the stream through Tailscale and the proxy, and the QA
   steps for Phil.
8. Docs: PRODUCT_SPEC, WHATS_NEW, INGEST (notify), hosting notes.

## Ledger

| Task | Status | Notes |
|---|---|---|
| 1 | done | changeFeed.ts; tests in streamRoutes.test.ts |
| 2 | done | streamRoutes.ts; 401/503/headers/keep-alive/bye tested |
| 3 | done | ingestRoutes notify after commit; unchanged sends none |
| 4 | done | liveStream.ts; first failed connect retries quietly |
| 5 | done | LiveChip.svelte; LIVE fits 1280, OFF · AS OF wraps the status row (reported) |
| 6 | done | MovingFeed hold model (movingFeed.ts nextHold/displayRows); Home wiring |
| 7 | done | RUNBOOK "Live push stream (NEWS-381)"; QA run is Phil's |
| 8 | done | PRODUCT_SPEC, WHATS_NEW, INGEST, RUNBOOK |


Review (fresh sub-agent): fixed the LISTEN stop race, OFF never recovering (retry after a good read), re-checks releasing the hold, a push landing on a Follow/Hide, missed events after a lost LISTEN, the fresh wash cleared by its own scroll, the phone grid on pages with no chip, and the chip and pill announcements.
