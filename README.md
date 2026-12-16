# Informed News

**Copyright © 2025 Sandiebeach LLC. All Rights Reserved.**  
**Proprietary Software — See [LICENSE](LICENSE) and [COPYRIGHT.md](COPYRIGHT.md)**

The UI is the shell (`apps/web`): dashboard at `/` and `/shell`, Brief on All topics (`/shell/topics`) and topic pages (`/shell/topics/<id>`; `/brief` and `/latest/…` redirect there), Edit topics at `/shell/topics/edit`, Filtered at `/shell/filtered`. Default `npm run dev` is the shell plus **`mvp/server`**. The vendored Kite UI was removed (NEWS-313). The old React feed is archived at `_legacy/mvp-web/` (NEWS-46).

## Stack

| Layer | Path | Role |
|-------|------|------|
| UI (shell) | `apps/web` | SvelteKit. Dashboard at `/` and `/shell`, Brief on All topics (`/shell/topics`) and topic pages (`/shell/topics/<id>`; `/brief` and `/latest/…` redirect there), Edit topics, Filtered. `npm run dev` serves it at :5173 |
| API | `mvp/server` | Express: auth, fetch, classify, articles |
| Data | `mvp/data/*.json` | Flat-file article + meta store (gitignored) |
| Archived UI | `_legacy/mvp-web` | Former React feed — not on the product path |

## Quick start

```bash
cp mvp/.env.example mvp/.env
# Set MVP_PASSWORD, SESSION_SECRET, OLLAMA_API_KEY (API / classify)

npm install
npm run install:all   # requires Bun for apps/web
npm run dev
```

- **UI (shell Brief):** http://localhost:5173  
- **API:** http://localhost:3001 (`GET /health`)

`npm run dev` starts **mvp/server + the shell** (Vite proxies `/api` to :3001). The Docker image and the hermetic E2E stack serve the built shell from `mvp/server` with `WEB_BUILD_DIR` set. The old OSINT monolith and archived React feed under `_legacy/` are not on this path.

CFP / curated RSS / topic search / framing stay on the MVP API. Frozen surface: [docs/MVP_API_COMPAT.md](docs/MVP_API_COMPAT.md). X/Twitter history uses [birdclaw](docs/BIRDCLAW.md) locally (xcancel ingest retired, NEWS-123).

## Smoke test

- **Product UI:** open http://localhost:5173 after `npm run dev`.
- **Automated:** `npm run test:e2e` (Playwright) starts its own seeded stack (`e2e/stack/`). That stack serves the built shell. It never uses your dev server, `mvp/data` or `mvp/.env`, so it spends no API budget and does not depend on your local stories.
- **API compat:** `GET /health` + session `GET /api/articles` (see [docs/MVP_API_COMPAT.md](docs/MVP_API_COMPAT.md)).
- **API checklist:** [mvp/SMOKE.md](mvp/SMOKE.md) covers classify + citations against `mvp/server`.

## Environment

See `mvp/.env.example` for the API:

- `MVP_PASSWORD` / `MVP_PASSWORD_HASH` — single-password session auth  
- `SESSION_SECRET` — cookie signing  
- `OLLAMA_API_KEY` / `OLLAMA_MODEL` — framing classify and Brief summaries  
- `REFRESH_INTERVAL_HOURS` — Brief auto-refresh interval (default 3; `0` / `off` / `false` / `no` disables)  
- `CFP_FEED_URL` / `FETCH_LIMIT` — CFP RSS fetch defaults  
- `PORT` — API port (default `3001`)

### Topic search (optional SearXNG)

Each refresh searches desired topics on Google News RSS (`TOPIC_SEARCH_ENABLED`, `SEARXNG_URL`). SearXNG is optional and is used only when `SEARXNG_URL` is set; unset keeps Google News RSS and prints one startup warning. Setup, env, and failure behavior: [docs/TOPIC_SEARCH.md](docs/TOPIC_SEARCH.md).

### Triage

After the sources, each refresh triages new stories against your topics (mute/keyword pass, duplicate grouping, TypeSafe Jev headline and body checks, survivor-only scrape) and records kept/dropped with a reason in `mvp/data/triage.json` (`TRIAGE_ENABLED`, `TRIAGE_JEV_BUDGET`; Jev needs `TYPESAFE_API_KEY`). Kept stories feed the Brief; all records are listed by `GET /api/triage`. Details: [docs/TRIAGE.md](docs/TRIAGE.md).

### Brief and refresh

Topics (`/topics`) → search → triage → Brief by topic → full stories (tap to expand); dropped stories on `/filtered`.

There is no review queue and no Accept / Track step (the Radar page and claims desk are parked — `/radar` redirects to `/topics`). The Brief (`/`) shows triage's kept stories grouped by your topics: top 3 per topic with **More**, a "Nothing new: …" line for quiet topics, and short Ollama summaries (labelled AI) written only for stories shown. Stories you open or mark read are hidden after the next refresh unless significantly updated.

The server refreshes on its own: a check at startup (catch-up) and every 5 minutes, refreshing when the last success is older than `REFRESH_INTERVAL_HOURS` (default 3; `off` disables the timer). The Brief's **Refresh** button (log in on `/topics` first) refreshes now. `TRIAGE_SUMMARY_BUDGET` caps summaries per refresh. A refresh spends API budget; the e2e and integration stacks run with auto-refresh off and no AI keys. Details: [docs/BRIEF.md](docs/BRIEF.md).

Brief guide: [docs/BRIEF.md](docs/BRIEF.md). Owned brief: [docs/OWNED_BRIEF.md](docs/OWNED_BRIEF.md). API compat: [docs/MVP_API_COMPAT.md](docs/MVP_API_COMPAT.md). Route map: [docs/ROUTE_MAP.md](docs/ROUTE_MAP.md). Kagi service cleanup: [docs/KAGI_SERVICE_CLEANUP.md](docs/KAGI_SERVICE_CLEANUP.md). License: [THIRD_PARTY.md](THIRD_PARTY.md).

## Scripts

| Script | Purpose |
|--------|---------|
| `npm run dev` | **Default:** mvp/server + shell UI (:5173) |
| `npm run shell` | Shell UI only |
| `npm run server` | API only |
| `npm run install:all` | Install server and shell (Bun) |
| `npm run install:shell` | Install `apps/web` only |
| `npm run typecheck` | Typecheck `mvp/server` |
| `npm test` | MVP server unit tests, run against a fresh temp `MVP_DATA_DIR` (never `mvp/data`); fails if a test leaves files there |
| `npm run test:repo` | Provenance + default-entrypoint checks |
| `npm run test:e2e` | Playwright smoke on its own seeded stack (shell dashboard at `/`, All topics at `/shell/topics`, via :5174, API :3101) |
| `npm run build` | Build archived `_legacy/mvp-web` (the build in `vercel.json`) |

## Versioning & CI

Process model matches HARN: **`main` + short-lived branches**, Conventional Commits, PR CI, semantic-release on merge to `main`.

- **Version line:** stay on **`0.x`** until an intentional `1.0.0` (baseline tag `v0.1.0`). See [CONTRIBUTING.md](CONTRIBUTING.md).
- **CI:** PRs to `main` run install → typecheck → test → provenance tests → build.
- **Release:** merge to `main` re-validates, then semantic-release (`npmPublish: false`).
- **Release ≠ deploy:** GitHub Release/tag is versioning only.

## Hosting

The API and Postgres run on the VPS; the shell is served there too, over Tailscale. The shell can also run on Cloudflare (Workers Static Assets) at `news.informedcrew.com` against the API's public name, `news-api.informedcrew.com` ([decision](docs/decisions/2026-12-15-shell-on-cloudflare-not-vercel.md); steps in [RUNBOOK](docs/RUNBOOK.md#shell-on-cloudflare-news-423)). Vercel is not used: automatic deployments are off in [`vercel.json`](vercel.json), which only keeps the archived `_legacy/mvp-web` build settings. Local `npm run dev` UI is the shell.

| Concern | Where |
|---------|--------|
| **Local product UI** | `apps/web` via `npm run dev` |
| **Public shell** | Cloudflare, `apps/web/wrangler.jsonc` (`bun run --cwd apps/web deploy:cloudflare`, by hand) |
| **API** | `mvp/server` on the VPS |
| **Versioning** | GitHub Release via semantic-release |

## Roadmap (NEWS)

Agent-facing order of work: **[docs/ROADMAP.md](docs/ROADMAP.md)** — **Current next:** Epic L topic-driven brief ([NEWS-84](https://informedcrew.atlassian.net/browse/NEWS-84)); Epic K bug intake ([NEWS-83](https://informedcrew.atlassian.net/browse/NEWS-83)); Epic J claims desk Done and parked by NEWS-91 (no Radar page; APIs and data remain); current next [NEWS-200](https://informedcrew.atlassian.net/browse/NEWS-200) (Brief assembly and `/` cutover, **in progress**); ask before parked Later or Epic [NEWS-34](https://informedcrew.atlassian.net/browse/NEWS-34). Discernment: [docs/CLAIMS_DISCERNMENT.md](docs/CLAIMS_DISCERNMENT.md).

Done so far: Epic A ([NEWS-33](https://informedcrew.atlassian.net/browse/NEWS-33)), Epic H ([NEWS-48](https://informedcrew.atlassian.net/browse/NEWS-48)), desk v1 under NEWS-57 (parked), Epic L through [NEWS-91](https://informedcrew.atlassian.net/browse/NEWS-91). NEWS-53 absorbed into NEWS-57. Plans: [`.cursor/plans/osint_jira_pivot_d6b40f87.plan.md`](.cursor/plans/osint_jira_pivot_d6b40f87.plan.md), [`.cursor/plans/claims_evidence_spine_8f4cde15.plan.md`](.cursor/plans/claims_evidence_spine_8f4cde15.plan.md).

## Legacy code

Previous OSINT / Supabase / Express monolith and archived personal-feed React UI: **[`_legacy/`](_legacy/)** (React feed: [`_legacy/mvp-web/`](_legacy/mvp-web/)).

## Security chore (separate)

SSH key files `informed_news` / `informed_news.pub` may still exist in repo history. **Rotate and untrack** as a dedicated task (listed in `.gitignore`).

## Agent guidelines

See **[AGENTS.md](AGENTS.md)** for how AI agents should work in this repository.
