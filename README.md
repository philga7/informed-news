# Informed News

**Copyright © 2025 Sandiebeach LLC. All Rights Reserved.**  
**Proprietary Software — See [LICENSE](LICENSE) and [COPYRIGHT.md](COPYRIGHT.md)**

Informed News follows news stories as dated entries, each with an evidence label and its sources. It is being rebuilt as a sitrep site: one page per story, opening with one large visual ([decision](docs/decisions/2027-01-01-restart-as-a-sitrep-site.md)).

The live site still runs the old code, [v0.166.0](https://github.com/philga7/informed-news/tree/v0.166.0), until the switch.

## Stack

| Layer | Path | Role |
|-------|------|------|
| Site | `apps/web` | SvelteKit on Node, built with Bun 1.4.3: the pages and the server behind them |
| Data | Postgres | Stories and entries. The site reads it through `apps/web/src/lib/server` |

## Quick start

Needs Node 22, Bun 1.4.3 and a Postgres with a database named `informed_news`.

```bash
npm run install:all
POSTGRES_HOST=localhost POSTGRES_PASSWORD=… npm run dev
```

- **Site:** http://localhost:5173
- **Health check:** http://localhost:5173/healthz gives the version, and status 200 only when the database answers.

## Checks

```bash
npm run check       # types
npm test            # unit tests
npm run build
npm run test:repo   # repo and workflow rules
```

Set `INFORMED_NEWS_TEST_DATABASE_URL` to a throwaway Postgres to run the test that needs one. CI does.

## Environment

See [`.env.example`](.env.example). The Postgres container has its own file, [`postgres.env.example`](postgres.env.example).

## Docs

- What to build next: [docs/ROADMAP.md](docs/ROADMAP.md)
- Direction: [docs/VISION.md](docs/VISION.md)
- Choices made: [docs/DECISIONS.md](docs/DECISIONS.md) and `docs/decisions/`
- Running the live site: [docs/RUNBOOK.md](docs/RUNBOOK.md)
- Rules for agents: [AGENTS.md](AGENTS.md) and [CLAUDE.md](CLAUDE.md)
