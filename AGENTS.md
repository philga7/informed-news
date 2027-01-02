# AI Agent Guidelines for Informed News

## Project overview

Informed News follows news stories as dated entries, each with an evidence label and its sources. On Jan 1, 2027 Phil restarted it as a **sitrep site**: one page per story that opens with one large visual, with the detail folded ([decision](docs/decisions/2027-01-01-restart-as-a-sitrep-site.md)).

Two things are true until the switch:

- **`main` holds the new site**, in `apps/web`. It is small: a list of stories, the sitrep page, a health check and the database.
- **Live runs the old code, `v0.166.0`.** The VPS checkout stays on that tag, because the feeders run from it. Do not deploy `main` to QA or live, and do not move that checkout, before Phil says to switch. A live fix starts from `v0.166.0`.

The old code (`mvp/server`, the shell, `feeders/`, `_legacy/`) is not in the repo. Read it with `git show v0.166.0:<path>`. Bring a piece back only when a step needs it, and only the part it needs.

### Layout

```
apps/web/                 # The site: SvelteKit on Node, built with Bun
  src/routes/             # Pages and endpoints (/, /stories/<slug>, /healthz)
  src/lib/sitrep/         # The sitrep page, its four lead visuals, and the check of a story file
  src/lib/server/         # Server only: the database, stored stories, and map drawing
  scripts/load-stories.ts # Stores story files
  static/fonts/           # Geist and Geist Mono
docs/                     # Decisions, roadmap, runbook
feeders/sources.json      # News and data sources, with their terms
scripts/, tests/          # Repo process and its checks
.cursor/skills/           # Agent skills (shape → gate → build)
```

## Default commands

- `npm run install:all`: root packages and `apps/web` (Bun)
- `npm run dev`: the site at http://localhost:5173
- `npm run check`: svelte-check (expect 0 errors, 0 warnings)
- `npm test`: unit tests. Set `INFORMED_NEWS_TEST_DATABASE_URL` to a throwaway Postgres to include the one that needs it
- `npm run build`
- `bun run --cwd apps/web load <story.json>`: checks a story file and stores it in the site's own tables (Postgres schema `sitrep`), in place of an earlier copy. Story files hold real stories, so keep them out of the repo; `src/lib/sitrep/sample.ts` shows the shape
- `npm run test:repo`: repo, workflow and docs checks

## Agent responsibilities

### Code generation

- Keep database code and other server-only code in `apps/web/src/lib/server`, and pages thin
- TypeScript, strict
- Do not reintroduce Supabase (beyond Supabase Auth only: no Supabase database, data API or storage; see [docs/decisions/2026-12-14-public-api-name-and-supabase-auth-only.md](docs/decisions/2026-12-14-public-api-name-and-supabase-auth-only.md)) or multi-tenant orgs
- Design: Phil's Ledger design system, dark only, in Geist and Geist Mono (`apps/web/src/app.css`)

### Data & API

- Stories and entries live in Postgres. Postgres is chosen over SQLite and Supabase. The data-layer memo's SQLite recommendation is superseded, and the 2026-11-12 proposed Supabase entry is superseded. Do not call Supabase for data: the live path uses Supabase Auth only: no Supabase database, data API or storage.
- **The stored stories are kept.** Live and the new site are to share them, so no change may delete or rewrite stored data without Phil's word. The new site keeps its tables in the Postgres schema `sitrep` and never touches the old ones in `public`.
- **A story page needs data, not code.** Its lead visual (`map`, `connections`, `steps` or `number`) is stored with the story; do not write a component for one story.
- The password stays in `POSTGRES_PASSWORD` in the env file, not in the repo. The Postgres container receives only `POSTGRES_*` values from its own env file (`postgres.env` on the VPS). QA logs in as role `informed_news_qa` to database `informed_news_qa` on the shared `informed-news-db` network, and `connection.ts` refuses the live database and the live role `informed_news` there. The QA compose project does not define a Postgres service. `informed-news-db` is an external network, and neither project's `down` removes it.
- Settings: `.env.example`

### Framing / AI

- The Radar and claims desk (Epic **J**), with its classify and enrich routes, is removed (NEWS-563). Its honesty standard still binds ([docs/CLAIMS_DISCERNMENT.md](docs/CLAIMS_DISCERNMENT.md))
- Always treat AI-assisted analysis as not ground truth — status/evidence, not verdicts
- Anthropic is the only paid AI provider ([decision](docs/decisions/2027-01-01-anthropic-only.md)). Do not add another, and do not put an Anthropic client or key in the site's server, without a new decision. The local EmbeddingGemma model is for embeddings only

### Security

- Never commit secrets (`.env`, API keys, passwords)
- The SSH key pair `informed_news` / `informed_news.pub` was removed from the repo (NEWS-421) and is gitignored. Never track a private key; `tests/no-tracked-private-keys.test.js` fails if one is tracked.
- Keep the attributions in `NOTICE` and `THIRD_PARTY.md`

## Prohibited (unless explicitly requested)

- Deploying `main` over the old site, or moving the VPS checkout off `v0.166.0`, before the switch
- Restoring the old server, shell, feeders or `_legacy/` as a whole
- Calling Supabase from the live path for anything but sign-in (Supabase Auth only: no Supabase database, data API or storage)
- Using SQLite for stories, Morning items, or CFP roundups
- Committing `mvp/data/*.json`, `.env` files or secrets

## Jira

Informed News work uses the **NEWS** project on Atlassian (`informedcrew.atlassian.net`). Prefer JQL `project = NEWS`. Skills that need an issue tracker (e.g. `/code-review` fetching the spec) read [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md).

**Item ordering:** [docs/ROADMAP.md](docs/ROADMAP.md). Product direction: [docs/VISION.md](docs/VISION.md). Binding choices: [docs/DECISIONS.md](docs/DECISIONS.md). **Current next** is read from the [Current next](docs/ROADMAP.md#current-next) section of ROADMAP, which starts with the sitrep restart. Each step starts on Phil's go. Epic **L** [NEWS-84](https://informedcrew.atlassian.net/browse/NEWS-84) (topic-driven brief) has shipped and is not current next. Ask Phil before picking anything outside that order or Epic **K** [NEWS-83](https://informedcrew.atlassian.net/browse/NEWS-83) bug intake. [NEWS-220](https://informedcrew.atlassian.net/browse/NEWS-220) and [NEWS-222](https://informedcrew.atlassian.net/browse/NEWS-222) are paused and stay To Do in Jira on purpose: do not start them. Do not start [NEWS-201](https://informedcrew.atlassian.net/browse/NEWS-201) either: it is absorbed by the shipped story pages. [NEWS-202](https://informedcrew.atlassian.net/browse/NEWS-202) and [NEWS-203](https://informedcrew.atlassian.net/browse/NEWS-203) are superseded by the removal of Kite ([NEWS-313](https://informedcrew.atlassian.net/browse/NEWS-313)). The claims desk (Epic **J**) and the Developing desk (Epic **I**, [NEWS-57](https://informedcrew.atlassian.net/browse/NEWS-57)) are gone: NEWS-563 removed their server code. Do not rebuild them without a new ticket. Ask before their Later children or Epics **B–G** and **N**; a place in the order is not a go.

**AI (binding since Jan 1, 2027, [decision](docs/decisions/2027-01-01-topic-scoring-not-replaced.md)):** Anthropic is the only paid AI provider, and the local EmbeddingGemma model is for embeddings only. No model scores stories for topics. Still binding from Epic J: no Verified badges or claim verdicts.

## Agent skill loop

Repo-local skills live under `.cursor/skills/` (see [docs/AGENT_SKILLS.md](docs/AGENT_SKILLS.md)). Skills are the up-to-date source of truth for agent workflows; where a skill and a legacy `.cursor/rules/` entry conflict, the **skill wins**. Product invariants in this file still win over skills. Mid-epic: do not re-grill finished work; new discoveries become additional NEWS items.

1. **Shape first:** `/find-skills` → `/grill-me` → `/frontend-design` and/or `/prototype` / `/image-to-code` until scope is sharp. Do not start product implementation from a vague idea.
2. **Gate:** create or update a **NEWS** issue only when scope, UX direction, and open questions are resolved.
3. **Build:** `/tdd` or `/subagent-driven-development` per `/news-ship-loop` Approach → `/agent-browser` / `/diagnosing-bugs` → `/skill-creator` / `/mcp-builder` as needed.
4. **Ship:** `/news-ship-loop` — In Progress → (chosen approach) → update `docs/PRODUCT_SPEC.md` when behavior changes and add a `docs/whats-new.d/NEWS-<n>.md` fragment for what is true at merge (none when nothing changed for readers; never edit `docs/WHATS_NEW.md` or `docs/DECISIONS.md` in a feature PR, a collect PR folds the files in) → Claude Code review → resolve findings → merge when asked → Done → delete SDD plan. Do not bump Last checked on an unchanged spec. A stale `docs/PRODUCT_SPEC.md` line is corrected in this PR. A stale `docs/WHATS_NEW.md` line is listed in the PR body and corrected by hand in the next collect PR. ([docs/DECISIONS.md](docs/DECISIONS.md)).
5. **Product invariants still win** (stored stories kept, no deploy before the switch, Supabase Auth only: no Supabase database, data API or storage on the live path). Keep throwaway prototypes off the default `npm run dev` entrypoint.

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
| `/svelte5-best-practices` | Svelte 5 runes, snippets, SvelteKit load/SSR patterns | Writing site components |
| `/code-review` | Two parallel reviews of a diff: repo standards + code smells, and spec (the NEWS ticket) | Before opening a PR; "review since `main`" |
| `/playwright-best-practices` | Playwright locators, waiting, fixtures, flaky-test fixes | Writing or debugging browser tests (the repo has none since the restart) |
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

1. Live stays up on `v0.166.0`, and stored stories stay safe
2. `npm run dev` and every check work on `main`
3. Thin pages, with data work on the server
4. Clear errors and honesty about AI framing
5. Small steps, in the roadmap's order
