# NEWS-378 with NEWS-400: due checks for tracked stories (SDD plan)

Grill answered by Phil on 2026-12-13, about 4:57 PM ET ("Go with recommendations"). The answers are on NEWS-378 in Jira and in DECISIONS.md (2026-12-13). Delete this plan before the PR opens.

## Tasks

1. **NEWS-378, the due read.** `store/postgres/dueChecks.ts`: `checkState` (due, late after 1 h, missed after 24 h), `listDueStories` (creator agent only, not removed, `next_check_at <= now`, ordered by next check then id, limit + 1). `GET /api/ingest/due?limit=` in `ingestRoutes.ts`, with a 422 for a bad limit or an unknown parameter, and one log line per read. `ingestDue.test.ts` goes in the server test list. Docs: INGEST "Due checks", the DECISIONS entry, ROADMAP step 7, WHATS_NEW.
2. **NEWS-400, `npm run checks`.** `listScheduledChecks` and `setNextCheck` in `dueChecks.ts`. `cli/checksCli.ts` and `cli/checks.ts`, with `checks` and `checks:dev` scripts. `list`, `now <id>`, `skip <id>`. Exit codes: 1 for a missing or removed story, 2 for usage. `checksCli.test.ts` goes in the test list. Docs: the INGEST Agents section (the command table) and WHATS_NEW.
3. One fresh sub-agent review of the whole branch, then the PR.

## Ledger

| Task | Status | Commit | Tests |
|---|---|---|---|
| 1 | done | 74a7a26 | ingestDue 8/8, with ingestList and ingestRoutes 54/54 |
| 2 | done | (next) | checksCli 5/5 |
| 3 | to do | — | — |

No schema change (stays v7). No web change.
