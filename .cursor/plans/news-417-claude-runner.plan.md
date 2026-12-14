# NEWS-417: Claude runner for due story checks (SDD plan)

Approach: SDD, built inline in a Claude session (CLAUDE.md, "SDD in a Claude session"), one fresh sub-agent review of the whole branch before the PR. Base: `feat/news-414-feeders-weather` (feeder base). Delete this plan before the PR opens.

## Tasks

1. `feeders/runner/claude.mjs`: Messages API call with the web search tool only; usage → cost; one retry on 5xx/429/529/network; `pause_turn` continued.
2. `feeders/runner/spend.mjs`: daily (ET) spend ledger in the runner state; cap check; cap line once a day.
3. `feeders/runner/cadence.mjs`: next check from cadence text (times named → next named time; daily, twice daily, weekly, every N hours; default 24 h).
4. `feeders/runner/site.mjs`: due read, story read-back, latest entry from the story list, read-back check after post.
5. `feeders/runner/prompt.mjs` + `docs/STORY_DESK.md`: house rules, story state, recent entries, reply format.
6. `feeders/runner/reply.mjs`: parse Claude's JSON reply; check entries against INGEST; build the story re-post (own fields from read-back + lastCheckedAt/nextCheckAt) and entries with ids in the story's pattern.
7. `feeders/runner/checks.mjs` + CLI `run-checks.mjs`: the run (lock, due, per story: cap → read → Claude → parse → post → read back), dry run, one failure line, exit codes.
8. Docs: RUNBOOK Feeders (runner cron, settings, spend cap, handover with `checks reassign`, exit 7), DECISIONS, ROADMAP step 4 + Next order step 6 note, INGEST agents line, WHATS_NEW, env example.

## Ledger

- 2026-12-14 ~7:15 PM ET — Ruling: no agent route lists a story's entries (read-back has none). The runner uses the story's own summaries, the latest entry from `GET /api/ingest/story`, and the entries it posted itself (kept in its state). A server read is proposed as a follow-up, not built here (code stays in `feeders/`).
- Ruling: the runner never closes a story; closing stays with the operator (`checks close`). Claude may set status among developing/active/stalled/waiting only.
- Ruling: Claude failure gets its own exit code, 7.
- Tasks 1–8 built inline; feeders 70/70, test:repo 236/236. Shared runner pieces (`job.mjs`: settings, lock, state, failure line; `spend.mjs`) are written so the BLUF (NEWS-418) and OSINT (NEWS-419) jobs reuse them.
- Ruling: a dry run calls Claude and counts the spend (it is real money); it sends no Telegram line and doesn't mark the cap notice.
- Review (fresh sub-agent) fixes: entries posted before the story; entry ids allocated against the site (skip taken), leading zeros kept, too-long ids refused; a 409 on an entry fails the check; lock setup inside try, lock touched per story, 20-minute run budget; hourly cadence, whole day words, daily steps on from the last scheduled check; prompt marks story text and search results as data and breaks ``` in data; spend moved to a shared `spend.json` for all runner jobs, dated when each answer lands.
