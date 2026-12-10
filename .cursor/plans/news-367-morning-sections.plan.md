# NEWS-367 (T1): optional sections on morning posts and a signed-in morning read route

Approach: SDD in a Claude session (inline build, one fresh sub-agent review of the whole branch). TDD within each task, failing tests first. Data before UI; T1 has no UI. Phil's answers: NEWS-367 comment 10560 (Dec 9, 2026).

Branch `feat/news-367-morning-sections`. PR title `feat(NEWS-367): add optional sections to morning posts and a signed-in morning read route`. Delete this plan in the last commit.

## Task 1: `data.sections` in the morning data check

File: `mvp/server/src/store/postgres/jsonShapes.ts` (+ `jsonShapes.test.ts`, ingest route tests).

- `checkSections(s, value)`: list of 1 to 8; each `{ heading, body, sources? }`, nothing else. `heading` text 1–60, `body` text 1–1,500 (the one exception to the 500 cap), plain text. `sources` optional, 1 to 5 of `{ label, url? }`, nothing else; `label` 1–80; `url` at most 500 and must start `http://` or `https://`.
- Weather, market and osint allow `sections` beside their keys; their checks do not change.
- BLUF: `data` null is unchanged. Otherwise `data` must be exactly `{ sections }` (sections required); any other key is refused. The message keeps "a BLUF item carries no data" so the existing test stays unchanged.
- The 32 KB cap stays and runs first.
- Ingest: these refusals are 422 (DashboardStoreError). Old posts with no sections: 201, re-post same content 200 unchanged.

## Task 2: the read: `readMorningDay`

New file `mvp/server/src/store/postgres/morningRead.ts` (+ test).

- Day of a post: the id `<kind>:<YYYY-MM-DD>` with the prefix equal to the item's card and a real calendar date. Other ids are not reachable by date.
- Per card, per day: the unremoved post with the latest `posted_at` (tie: greatest id, as the card).
- `today` = ET date of `now` (America/New_York).
- `requestedDate` not `YYYY-MM-DD` or not a real date → 400. After today → 404. Shown day = latest posted day ≤ requested; none → 404. `asOf` = shown ≠ requested.
- `prevDate` / `nextDate`: nearest posted days of that card before / after the shown day; next is capped at today; `null` if none.
- `sameDay`: for each other card, its own shown day for `requestedDate`, or `null`.
- `writtenBy`: `{ name }` from `agents.name` or `users.display_name`; `null` with no recorded writer.
- BLUF only: `breaking` = the dashboard's Breaking rules (private, hidden, removed) for the shown day's ET bounds, never after now, newest first, same limit. Shares the select with `breakingRead.ts`.
- Writes nothing.

## Task 3: the route `GET /api/morning/:card/:date`

File: `mvp/server/src/dashboard/dashboardRoutes.ts` (+ `morningRoutes.test.ts`).

- Behind the session guard (signed out 401). Unknown card 404, malformed date 400, future / pre-first / all removed 404, no database 503. Answer `{ ok: true, card, requestedDate, date, asOf, item, writtenBy, prevDate, nextDate, sameDay, breaking? }`.
- No read marker or read place written.

## Task 4: docs

INGEST.md, DECISIONS.md (new entry "Morning detail pages, the sections field and the morning read route" with Phil's decisions), PRODUCT_SPEC.md, ROADMAP.md (T1 and T2 after the UI-first order), ROUTE_MAP.md, WHATS_NEW.md (no user-visible change yet beyond the API).

## Task 5: verify and review

typecheck, server tests with Postgres, test:repo. One fresh sub-agent reviews the whole branch. PR "do not merge".
