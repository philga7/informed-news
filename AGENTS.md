# AI Agent Guidelines for Informed News

## Project overview

Informed News is pivoting to an OSINT-oriented product shell:

1. **UI:** The SvelteKit shell under `apps/web/` (code derived from the removed Kite fork, MIT) — default `npm run dev` entry
2. **API / pipeline:** `mvp/server` — CFP / curated RSS / topic-search ingest, JSON store, Ollama framing (X history via [birdclaw](docs/BIRDCLAW.md), not xcancel)
3. **Owned brief:** Pipeline output maps into the shell Brief (not Kagi-hosted `kite.json` long-term)
4. **Archived:** `_legacy/mvp-web/` (former React feed, NEWS-46) — reference only; not started by default scripts

`_legacy/` (including the OSINT/Supabase monolith and `mvp-web`) is historical — never the default `npm run dev` path.

## Architecture

```
apps/web (SvelteKit shell UI)
    ← owned brief adapter on mvp/server (topic Brief: sections per topic, docs/BRIEF.md)
mvp/server (Express)
    → mvp/data/*.json
    refresh (timer every REFRESH_INTERVAL_HOURS + startup catch-up + POST /api/fetch, single-flight):
    → CFP RSS + publisher scrape (+ curated RSS)
    → topic search: Google News RSS + local SearXNG (docs/TOPIC_SEARCH.md)
    → triage: keyword/mute → dedupe → Jev headline → scrape survivors → Jev body (docs/TRIAGE.md)
    → Brief summaries: Ollama, shown stories only (top 3 per topic at refresh, rest on demand)
    → Ollama Cloud (framing)
```

The shell (`apps/web`) is the only UI. The server serves the built shell when `WEB_BUILD_DIR` is set; `npm run dev` runs the Vite dev server with an `/api` proxy. The server starts an auto-refresh scheduler (`startRefreshScheduler` in `mvp/server/src/index.ts`) that spends real API budget (CFP, search, Jev, Ollama). Set `REFRESH_INTERVAL_HOURS=off` when you need the server up without refreshing. `npm run test:e2e` uses its own hermetic stack (`e2e/stack/`: own ports, seeded temp data dir, generated env file with refresh off and no AI keys) — never the dev server, `mvp/data` or `mvp/.env`. `npm test` in `mvp/server` runs through `src/testing/withTempDataDir.ts`, which points `MVP_DATA_DIR` at a fresh temp dir and fails the run if any test leaves files there, so a test that forgets a store stub or temp path is caught instead of touching `mvp/data`. Running a test file directly with `node --test` skips that net; wrap it the same way (`node --import tsx src/testing/withTempDataDir.ts node --import tsx --test <file>`). `createApp` never starts timers.

### Layout

```
apps/
└── web/             # Shell UI: dashboard at / and /shell, Brief at /shell/topics, Topics, Filtered
mvp/
├── server/          # Express API (auth, fetch, classify, articles) — keep
├── data/            # Runtime JSON (gitignored)
├── .env.example
└── SMOKE.md         # API smoke (classify + citations)
docs/
└── AGENT_SKILLS.md   # Portable repo-local skills recipe
.cursor/skills/         # Cursor agent skills (shape → gate → build)
_legacy/
├── mvp-web/         # Archived React feed (NEWS-46) — not product UI
└── …                # Retired OSINT/Supabase stacks — reference only
```

## Default commands

- `npm run install:all` — `mvp/server` and `install:shell` (Bun)
- `npm run install:shell` — `apps/web` (Bun)
- `npm run dev` — **mvp/server + shell** (UI http://localhost:5173, API :3001)
- `npm run typecheck` — `mvp/server`
- `npm run test:repo` — provenance + default-entrypoint + retire-mvp-web checks
- `npm run test:e2e` — Playwright smoke (own seeded stack; shell dashboard at `/`, All topics at `/shell/topics`, public :5174)
- `cd apps/web && bun run check` — svelte-check (expect 0 errors, 0 warnings); `bun run test:unit` — shell vitest

Do **not** treat `_legacy/` (including `_legacy/mvp-web`) as the primary product UI.

## Agent responsibilities

### Code generation

- Put pipeline/business logic in `mvp/server`; keep UI thin
- TypeScript with strict checking where the package already uses it
- Do not reintroduce Supabase (beyond Supabase Auth only: no Supabase database, data API or storage; see [docs/decisions/2026-12-14-public-api-name-and-supabase-auth-only.md](docs/decisions/2026-12-14-public-api-name-and-supabase-auth-only.md)), multi-tenant orgs, or full OSINT topic/watch/indicator models into the live path
- Do not revive `_legacy/mvp-web` into the default product path without an explicit product decision

### Data & API

- Persist the running Brief via `mvp/server` store helpers — flat JSON files
- New UI records (stories and entries, Morning items, CFP roundups) go through the Postgres store. App code calls that store and does not write SQL. Postgres is chosen over SQLite and Supabase. The data-layer memo's SQLite recommendation is superseded, and the 2026-11-12 proposed Supabase entry is superseded. Do not call Supabase for data: the live path uses Supabase Auth only: no Supabase database, data API or storage. Do not stand Postgres up on the VPS without Phil's approval. The password stays in `POSTGRES_PASSWORD` in the env file, not in the repo. The Postgres container receives only `POSTGRES_*` values from its own env file (`postgres.env` on the VPS). The QA app logs in as role `informed_news_qa` to database `informed_news_qa` on the shared `informed-news-db` network, and `instanceGuard` refuses the live database and the live role `informed_news`. The QA compose project does not define a Postgres service. `informed-news-db` is an external network, and neither project's `down` removes it.
- Protect mutating/list APIs with session middleware (`requireApiSession`)
- Env vars load from `mvp/.env` (see `mvp/.env.example`)
- Dual citations on articles when scrape succeeds (`cfpUrl`, `publisherUrl`)
- Compat surface: [docs/MVP_API_COMPAT.md](docs/MVP_API_COMPAT.md)

### Framing / AI

- Story framing/classify still goes through existing Ollama framing services (legacy path)
- Epic **J** claims desk (parked, NEWS-91): TypeSafe = judgment-of-record; Ollama = propose candidates + verbiage only ([docs/CLAIMS_DISCERNMENT.md](docs/CLAIMS_DISCERNMENT.md))
- Always treat AI-assisted analysis as not ground truth — status/evidence, not verdicts
- Do not invent alternate model stacks without an explicit request

### Security

- Never commit secrets (`.env`, API keys, passwords)
- The SSH key pair `informed_news` / `informed_news.pub` was removed from the repo (NEWS-421) and is gitignored. Never track a private key; `tests/no-tracked-private-keys.test.js` fails if one is tracked.
- Prefer `MVP_PASSWORD_HASH` over plaintext password in shared environments
- Keep MIT attribution (`NOTICE`, `THIRD_PARTY.md`); do not ship Kagi trademarks as product chrome (NEWS-45)
- Default brief API is owned `mvp/server` adapter ([docs/OWNED_BRIEF.md](docs/OWNED_BRIEF.md)); `kite.kagi.com` is opt-in CC BY-NC only
- Product routes: dashboard `/` and `/shell`; Brief on All topics `/shell/topics` and topic pages `/shell/topics/<id>` (`/brief` and `/latest/…` redirect there); Edit topics `/shell/topics/edit`; Filtered `/shell/filtered`. Finance/Situation/Listen reserved in docs only ([docs/ROUTE_MAP.md](docs/ROUTE_MAP.md), NEWS-42)
- Leftover Kagi Maps / Translate / account-sync UX stays gated off ([docs/KAGI_SERVICE_CLEANUP.md](docs/KAGI_SERVICE_CLEANUP.md), NEWS-47)

## When adding features

1. The shell (`apps/web`) is the only UI: dashboard at `/` and `/shell`, Brief on All topics (`/shell/topics`) and topic pages (`/shell/topics/<id>`; `/brief` and `/latest/…` redirect there), Edit topics at `/shell/topics/edit`, Filtered at `/shell/filtered`. Kite is removed (NEWS-313). `npm run dev` is `mvp/server + shell`
2. Pipeline types/services under `mvp/server`
3. Routes live in `mvp/server/src/app.ts` (`createApp`) (plus auth router)
4. Update README / this file / smoke docs when the operator path changes

## Prohibited (unless explicitly requested)

- Making `_legacy/` or `_legacy/mvp-web` the default `npm run dev` target
- Calling Supabase from the live path for anything but sign-in (Supabase Auth only: no Supabase database, data API or storage)
- Using SQLite for stories, Morning items, or CFP roundups
- Porting full OSINT workflows into the product without a new epic decision
- Committing `mvp/data/*.json` or `.env` files
- Defaulting the product UI at `kite.kagi.com` CC BY-NC data after owned-brief work (NEWS-44)

## Jira

Informed News work uses the **NEWS** project on Atlassian (`informedcrew.atlassian.net`). Prefer JQL `project = NEWS`. Skills that need an issue tracker (e.g. `/code-review` fetching the spec) read [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md).

**Item ordering:** [docs/ROADMAP.md](docs/ROADMAP.md). Product direction: [docs/VISION.md](docs/VISION.md). Binding choices: [docs/DECISIONS.md](docs/DECISIONS.md). **Current next** is read from the [Current next](docs/ROADMAP.md#current-next) section of ROADMAP, which holds the infrastructure pause and the build order after it. Each step starts on Phil's go. Epic **L** [NEWS-84](https://informedcrew.atlassian.net/browse/NEWS-84) (topic-driven brief) has shipped and is not current next. Ask Phil before picking anything outside that order or Epic **K** [NEWS-83](https://informedcrew.atlassian.net/browse/NEWS-83) bug intake. [NEWS-220](https://informedcrew.atlassian.net/browse/NEWS-220) and [NEWS-222](https://informedcrew.atlassian.net/browse/NEWS-222) are paused and stay To Do in Jira on purpose: do not start them. Do not start [NEWS-201](https://informedcrew.atlassian.net/browse/NEWS-201) either: it is absorbed by the shipped story pages. [NEWS-202](https://informedcrew.atlassian.net/browse/NEWS-202) and [NEWS-203](https://informedcrew.atlassian.net/browse/NEWS-203) are superseded by the removal of Kite ([NEWS-313](https://informedcrew.atlassian.net/browse/NEWS-313)). The claims desk (Epic **J**) and the Developing desk (Epic **I**, [NEWS-57](https://informedcrew.atlassian.net/browse/NEWS-57)) are parked: their server APIs and stored data remain, and claim extraction runs only when called manually ([docs/CLAIMS_DISCERNMENT.md](docs/CLAIMS_DISCERNMENT.md)). Ask before their Later children or Epics **B–G** and **N**; a place in the order is not a go.

**AI split (Epic J, parked but binding):** TypeSafe / Jev = structured judgments (Choice / Score / Noul + confidence). Ollama = claim-candidate proposal + Brief verbiage only — not classifier-of-record for claims. No Verified badges or claim verdicts.

## Agent skill loop

Repo-local skills live under `.cursor/skills/` (see [docs/AGENT_SKILLS.md](docs/AGENT_SKILLS.md)). Skills are the up-to-date source of truth for agent workflows; where a skill and a legacy `.cursor/rules/` entry conflict, the **skill wins**. Product invariants in this file still win over skills. Mid-epic: do not re-grill finished work; new discoveries become additional NEWS items.

1. **Shape first:** `/find-skills` → `/grill-me` → `/frontend-design` and/or `/prototype` / `/image-to-code` until scope is sharp. Do not start product implementation from a vague idea.
2. **Gate:** create or update a **NEWS** issue only when scope, UX direction, and open questions are resolved.
3. **Build:** `/tdd` or `/subagent-driven-development` per `/news-ship-loop` Approach → `/agent-browser` / `/diagnosing-bugs` → `/skill-creator` / `/mcp-builder` as needed.
4. **Ship:** `/news-ship-loop` — In Progress → (chosen approach) → update `docs/PRODUCT_SPEC.md` when behavior changes and add a `docs/whats-new.d/NEWS-<n>.md` fragment for what is true at merge (none when nothing changed for readers; never edit `docs/WHATS_NEW.md` or `docs/DECISIONS.md` in a feature PR, a collect PR folds the files in) → Claude Code review → resolve findings → merge when asked → Done → delete SDD plan. Do not bump Last checked on an unchanged spec. A stale `docs/PRODUCT_SPEC.md` line is corrected in this PR. A stale `docs/WHATS_NEW.md` line is listed in the PR body and corrected by hand in the next collect PR. ([docs/DECISIONS.md](docs/DECISIONS.md)).
5. **Product invariants still win** (shell + `mvp/server`, no `_legacy/` default, Supabase Auth only: no Supabase database, data API or storage on the live path). Keep throwaway prototypes off the default `npm run dev` entrypoint.

### Skill cheat sheet

| Invoke | Does | When |
|--------|------|------|
| `/find-skills` | Searches/installs skills from the open ecosystem | “Is there a skill for X?” / missing capability |
| `/grill-me` | Relentless interview to sharpen a plan (uses companion `grilling`) | Idea or design is fuzzy; before tickets |
| `/frontend-design` | Pushes distinctive UI direction; avoids generic AI look | New or reshaped UI |
| `/prototype` | Throwaway code to answer one design/logic question | Sanity-check state model or UI variants |
| `/image-to-code` | Generate/analyze design images, then match in code | Vision-led frontend from mocks/refs |
| `/subagent-driven-development` | Fresh implementer subagent per task + review loop. In a Claude session, tasks are built inline and one fresh sub-agent reviews the branch ([CLAUDE.md](CLAUDE.md#sdd-in-a-claude-session)) | Executing a **grilled** multi-step plan |
| `/tdd` | Red → green loop; tests at agreed seams through public interfaces | Building a feature or fixing a bug test-first |
| `/codebase-design` | Deep-module vocabulary (module, interface, seam, adapter) + design-it-twice | Shaping a module interface or deciding where a seam goes |
| `/svelte5-best-practices` | Svelte 5 runes, snippets, SvelteKit load/SSR patterns | Writing shell components |
| `/code-review` | Two parallel reviews of a diff: repo standards + code smells, and spec (the NEWS ticket) | Before opening a PR; "review since `main`" |
| `/playwright-best-practices` | Playwright locators, waiting, fixtures, flaky-test fixes | Writing or debugging `test:e2e` specs (keep the hermetic `e2e/stack/`) |
| `/news-ship-loop` | NEWS Jira In Progress → PR/merge → Done + plan cleanup | Starting/finishing a NEWS-* item or merging its PR (only ship entry point) |
| `/fix-ci` | Find failing PR checks, inspect logs, apply focused fixes | PR CI red; used from `/news-ship-loop` CI-green step |
| `/get-pr-comments` | Summarize review comments on the active PR | Addressing PR feedback |
| `/make-pr-easy-to-review` | Clean noisy history / improve PR description without behavior changes | Before asking for review |
| `/deslop` | Remove AI-generated slop from the branch diff | After agent-heavy edits |
| `/verify-this` | Prove a falsifiable claim with baseline vs treatment evidence | “Did this fix it?” / verify before Done |
| `/weekly-review` | Weekly authored-commit synthesis | Status / retro |
| `/what-did-i-get-done` | Authored-commit summary for a time window | Status updates |
| `/osint` | Source credibility, verification, privacy/ethics | News analysis / OSINT planning |
| `/seo` | Metadata, headings, alt text, technical SEO | Landing / marketing pages |
| `/devops-risk-reducer` | CI/CD, secrets, deploy/rollback risk | Workflows, infra, deploy scripts |
| `/database-sage` | Schema, indexes, migrations, ORM pitfalls | SQL / models / migrations |
| `/update-skills` | Check copied skills for freshness | Refreshing repo-local skills with the portable recipe |
| `/agent-browser` | Scripted browser CLI (stub skill; install CLI separately) | Inspect/verify pages outside IDE browser |
| `/diagnosing-bugs` | Gated debug loop: repro → minimize → fix → regression | Hard bugs / “why is this broken/slow?” |
| `/skill-creator` | Author/improve skills and run evals | Packaging a workflow for reuse |
| `/mcp-builder` | Guide to build/test MCP servers | Adding a new MCP integration |
| `/jev` | When to call the `jev` MCP tools (TypeSafe Jev typed judgments) | Verify claims vs evidence, screen fetched text, classify/rerank/decide by meaning (dev tooling, not the product pipeline) |

Full install/copy recipe and licenses: [docs/AGENT_SKILLS.md](docs/AGENT_SKILLS.md).

## Decision order

1. Keep `npm run dev` → shell Brief + `mvp/server` healthy
2. Type safety on the live path (`mvp/server`, `apps/web`)
3. Thin UI / server-side pipeline logic
4. Clear errors and honesty about AI framing
5. Avoid scope creep from `_legacy/`
