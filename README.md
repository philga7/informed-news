# Informed News

**Copyright © 2025 Sandiebeach LLC. All Rights Reserved.**  
**Proprietary Software — See [LICENSE](LICENSE) and [COPYRIGHT.md](COPYRIGHT.md)**

When the image is served, `/` is the shell Brief (`apps/web`) and Kite still owns the other pages. Default `npm run dev` is still the vendored **Kite** UI (`apps/kite/`, MIT) plus **`mvp/server`**. The old React feed is archived at `_legacy/mvp-web/` (NEWS-46).

## Stack

| Layer | Path | Role |
|-------|------|------|
| UI | `apps/kite` | SvelteKit. Default `npm run dev` still serves Kite at `/` |
| Shell | `apps/web` | Brief at `/` and `/latest/…` when the image is served. `/shell` is the dashboard. Kite still owns the other pages. `npm run dev` is still Kite plus the server |
| API | `mvp/server` | Express: auth, fetch, classify, articles |
| Data | `mvp/data/*.json` | Flat-file article + meta store (gitignored) |
| Archived UI | `_legacy/mvp-web` | Former React feed — not on the product path |

## Quick start

```bash
cp mvp/.env.example mvp/.env
# Set MVP_PASSWORD, SESSION_SECRET, OLLAMA_API_KEY (API / classify)

cp apps/kite/.env.example apps/kite/.env
# Default brief = mvp/server owned adapter (see docs/OWNED_BRIEF.md).
# Optional CC BY-NC: set KITE_API_BASE=https://kite.kagi.com/api

npm install
npm run install:all   # requires Bun for apps/kite
npm run dev
```

- **UI (Kite Brief):** http://localhost:5173  
- **API:** http://localhost:3001 (`GET /health`)

`npm run dev` starts **mvp/server + Kite**. `WEB_BUILD_DIR` is unset there, so Vite still serves Kite at `/`. The Docker image and the hermetic E2E stack set `WEB_BUILD_DIR`: `/` and `/latest/…` are the shell Brief, and Kite still owns the other pages. The old OSINT monolith and archived React feed under `_legacy/` are not on this path.

CFP / curated RSS / topic search / framing stay on the MVP API. Kite still serves the non-Brief pages. Frozen surface: [docs/MVP_API_COMPAT.md](docs/MVP_API_COMPAT.md). X/Twitter history uses [birdclaw](docs/BIRDCLAW.md) locally (xcancel ingest retired, NEWS-123).

## Smoke test

- **Product UI:** open http://localhost:5173 after `npm run dev`.
- **Automated:** `npm run test:e2e:kite` (Playwright) and `cd apps/kite && bun run test:integration` each start their own seeded stack (`e2e/stack/`). That stack serves the shell Brief at `/` and Kite on the other pages. They never use your dev server, `mvp/data` or `mvp/.env`, so they spend no API budget and don't depend on your local stories.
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

Kite UI env: `apps/kite/.env.example`. Brief guide: [docs/BRIEF.md](docs/BRIEF.md). Owned brief: [docs/OWNED_BRIEF.md](docs/OWNED_BRIEF.md). API compat: [docs/MVP_API_COMPAT.md](docs/MVP_API_COMPAT.md). Route map: [docs/ROUTE_MAP.md](docs/ROUTE_MAP.md). Kagi service cleanup: [docs/KAGI_SERVICE_CLEANUP.md](docs/KAGI_SERVICE_CLEANUP.md). Sync / license: [docs/UPSTREAM_KITE.md](docs/UPSTREAM_KITE.md), [THIRD_PARTY.md](THIRD_PARTY.md).

## Scripts

| Script | Purpose |
|--------|---------|
| `npm run dev` | **Default:** mvp/server + Kite UI (:5173) |
| `npm run kite` | Kite UI only |
| `npm run server` | API only |
| `npm run install:all` | Install server and kite (Bun) |
| `npm run install:kite` | Install `apps/kite` only |
| `npm run typecheck` | Typecheck `mvp/server` |
| `npm test` | MVP server unit tests, run against a fresh temp `MVP_DATA_DIR` (never `mvp/data`); fails if a test leaves files there |
| `npm run test:kite` | Kite provenance + default-entrypoint checks |
| `npm run test:e2e:kite` | Playwright smoke on its own seeded stack (shell Brief at `/` via :5174, API :3101) |
| `npm run build` | Build archived `_legacy/mvp-web` (the build in `vercel.json`) |

## Versioning & CI

Process model matches HARN: **`main` + short-lived branches**, Conventional Commits, PR CI, semantic-release on merge to `main`.

- **Version line:** stay on **`0.x`** until an intentional `1.0.0` (baseline tag `v0.1.0`). See [CONTRIBUTING.md](CONTRIBUTING.md).
- **CI:** PRs to `main` run install → typecheck → test → kite provenance → build.
- **Release:** merge to `main` re-validates, then semantic-release (`npmPublish: false`).
- **Release ≠ deploy:** GitHub Release/tag is versioning only.

## Hosting (Vercel)

Vercel is not in use. Automatic deployments are off (`git.deploymentEnabled` is `false` in [`vercel.json`](vercel.json)) until the hosting cutover. The file keeps the build settings for the **archived** `_legacy/mvp-web` static build. The UI runs on the VPS, and moves to Vercel only once it is fully off Kite and running well ([DECISIONS](docs/DECISIONS.md), 2026-11-24). Local `npm run dev` UI is Kite. The image serves the shell Brief at `/`.

| Concern | Where |
|---------|--------|
| **Local product UI** | `apps/kite` via `npm run dev` |
| **Vercel (today)** | Not in use; automatic deployments are off |
| **API** | Local `mvp/server` — not on Vercel serverless |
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
