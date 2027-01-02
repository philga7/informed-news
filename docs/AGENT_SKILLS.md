# Agent skills stack (portable recipe)

Repo-local Cursor skills under `.cursor/skills/`. Everything stays in **this** repository — do not install with `-g` / into `~/.cursor/skills/` as part of this recipe.

Copy this file into another project, run the install commands from that project’s root, and paste the gate blurb into that project’s `AGENTS.md` (swap tracker / product invariants).

## Loop

```
find-skills → grill-me → frontend-design / prototype / image-to-code
        → gate (tracker item)
        → tdd | subagent-driven-development
        → news-ship-loop
        → agent-browser / diagnosing-bugs
        → skill-creator / mcp-builder
```

1. **Shape first** — pressure-test and prototype until scope is sharp. Do not start product implementation from a vague idea.
2. **Gate** — create/update a tracker item only when scope, UX direction, and open questions are resolved. (Informed News: **NEWS** on Atlassian.)
3. **Build / ship** — implement via `/tdd` or SDD per `/news-ship-loop` Approach rule, then ship-loop for Jira status + PR/merge/Done. Every ship-loop PR updates `docs/PRODUCT_SPEC.md` when behavior changes and adds a `docs/whats-new.d/NEWS-<n>.md` fragment for what is true at merge (none when nothing changed for readers). It does not edit `docs/WHATS_NEW.md`; a collect PR does. It does not bump Last checked on an unchanged spec.
4. **Product invariants win** — skills do not override `AGENTS.md` / project rules.

Mid-epic: do not re-grill finished work. New discoveries → additional tickets (or edits to open ones). See “Adopting mid-epic” in the integration plan notes below.

## Repo-local skills

- `news-ship-loop` — repo-local NEWS ship ritual for Jira, git, and PR handoff.
- `update-skills` — repo-local freshness checker for copied skills in this repository.
- `osint` — OSINT / source verification lead (retired from `.cursor/rules/osint-practitioner.mdc`).
- `seo` — landing/marketing SEO (retired from rules).
- `devops-risk-reducer` — CI/CD and ops risk review (retired from rules).
- `database-sage` — schema/query/migration review (retired from rules).

## Inventory

| Skill | Stage | Upstream |
|-------|--------|----------|
| `find-skills` | Shape | [vercel-labs/skills](https://github.com/vercel-labs/skills) |
| `grill-me` + `grilling` | Shape | [mattpocock/skills](https://github.com/mattpocock/skills) |
| `frontend-design` | Shape | [anthropics/skills](https://github.com/anthropics/skills) |
| `prototype` | Shape | mattpocock/skills |
| `image-to-code` | Shape | [leonxlnx/taste-skill](https://github.com/leonxlnx/taste-skill) |
| `subagent-driven-development` | Build | [obra/superpowers](https://github.com/obra/superpowers) |
| `tdd` + `codebase-design` | Build | mattpocock/skills |
| `code-review` | Verify | mattpocock/skills (reads [docs/agents/issue-tracker.md](agents/issue-tracker.md)) |
| `svelte5-best-practices` | Build | [ejirocodes/agent-skills](https://github.com/ejirocodes/agent-skills) |
| `playwright-best-practices` | Build / Verify | [currents-dev/playwright-best-practices-skill](https://github.com/currents-dev/playwright-best-practices-skill) |
| `news-ship-loop` | Ship | Informed News (repo-local) |
| `fix-ci` | Ship / Verify | [cursor-team-kit](https://github.com/cursor/plugins/tree/main/cursor-team-kit) (copied; not plugin-installed) |
| `get-pr-comments` | Verify | cursor-team-kit |
| `make-pr-easy-to-review` | Verify | cursor-team-kit |
| `deslop` | Verify | cursor-team-kit |
| `verify-this` | Verify | cursor-team-kit |
| `weekly-review` | Verify | cursor-team-kit |
| `what-did-i-get-done` | Verify | cursor-team-kit |
| `update-skills` | Package / Maintain | Informed News (portable recipe) |
| `osint` | Shape / Verify | Informed News (from retired OSINT rule) |
| `seo` | Shape / Verify | Informed News (from retired SEO rule) |
| `devops-risk-reducer` | Verify | Informed News (from retired DevOps rule) |
| `database-sage` | Build / Verify | Informed News (from retired DB rule) |
| `agent-browser` | Verify | [vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser) |
| `diagnosing-bugs` | Verify | mattpocock/skills |
| `skill-creator` | Package | anthropics/skills |
| `mcp-builder` | Package | anthropics/skills |
| `jev` | Verify / Judge | [jkudish/jev-mcp](https://github.com/jkudish/jev-mcp) (pairs with the `jev` MCP server) |

Also copied (not a skill folder): `.cursor/agents/ci-watcher.md` from cursor-team-kit — used by `/news-ship-loop` for CI watch. TypeScript rule: `.cursor/rules/typescript-exhaustive-switch.mdc` (same source). `no-inline-imports` was skipped (no matching existing lint).

Licenses: keep each skill’s `LICENSE` / `LICENSE.txt` (MIT / Apache-2.0 mix). Team Kit copies note MIT + provenance in each `SKILL.md`.

## Install (target repo root, no `-g`)

```bash
npx skills add vercel-labs/skills --skill find-skills -a cursor --copy -y
npx skills add mattpocock/skills --skill grill-me --skill grilling --skill prototype --skill diagnosing-bugs --skill tdd --skill codebase-design --skill code-review -a cursor --copy -y
npx skills add anthropics/skills --skill frontend-design --skill skill-creator --skill mcp-builder -a cursor --copy -y
npx skills add vercel-labs/agent-browser -a cursor --copy -y
npx skills add https://github.com/Leonxlnx/taste-skill --skill image-to-code -a cursor --copy -y
npx skills add obra/superpowers --skill subagent-driven-development -a cursor --copy -y
npx skills add jkudish/jev-mcp --skill jev -a cursor --copy -y
npx skills add ejirocodes/agent-skills --skill svelte5-best-practices -a cursor --copy -y
npx skills add currents-dev/playwright-best-practices-skill --skill playwright-best-practices -a cursor --copy -y
```

The `jev` skill ships no in-folder `LICENSE` upstream; its MIT notice lives in [THIRD_PARTY.md](../THIRD_PARTY.md) so the folder stays identical to upstream for `/update-skills`.

If the CLI writes to `.agents/skills/`, move that tree to `.cursor/skills/` and remove `.agents/skills` so only one discovery path is committed:

```bash
mkdir -p .cursor/skills
mv .agents/skills/* .cursor/skills/
rmdir .agents/skills
rmdir .agents 2>/dev/null || true
```

Normalize the `image-to-code` directory name to match frontmatter `name: image-to-code` if the install uses a different folder name.

### Refresh / update

Re-run the same `npx skills add …` commands from the repo root, then re-consolidate into `.cursor/skills/` if needed. Commit the updated `skills-lock.json` (written by the CLI) alongside skill trees so the lockfile matches what’s installed.

For repo-local freshness checks, prefer `/update-skills` as the check-then-ask path. Its checker calls the GitHub API and reads `GITHUB_TOKEN` / `GH_TOKEN` when set; without one, a few runs in an hour hit GitHub's unauthenticated rate limit (`GH_TOKEN="$(gh auth token)"` reuses your `gh` login).

Deliberate repo edits to copied skills live as patches in `skills-overrides/<skill>.patch` (record them with `update-skills/scripts/record-override.mjs`). The checker and apply script keep those edits instead of flagging or overwriting them; see the `update-skills` skill. Current overrides: `subagent-driven-development` (end the turn on background subagents; mirrors `.cursor/rules/no-subagent-timers.mdc`). The `update-skills` skill itself is copied with this recipe as part of the skill tree, not installed with `npx skills add`.

## Optional: `agent-browser` CLI

The skill under `.cursor/skills/agent-browser/` is a stub. For scripted browser verification, install the CLI in the target environment (do **not** vendor the binary into git):

```bash
# Example: project-local
npm i -D agent-browser
npx agent-browser install   # Chrome for Testing
```

Or install globally / use `npx agent-browser` per the upstream README. Coexists with Cursor’s `cursor-ide-browser` MCP (IDE tabs vs scripted CLI).

## Optional: Jev MCP (TypeSafe System One)

`.cursor/mcp.json` registers `jev` → `npx -y @jkudish/jev-mcp@<pinned>` (community MIT package, Node 22+). It gives the agent typed judgment tools (`jev_verify`, `jev_screen`, `jev_classify`, `jev_rerank`, `jev_decide`, `jev_extract`, `jev_noul`, …) backed by TypeSafe's Jev; the `jev` skill tells the agent when to call them.

The key is read from a per-user file outside the repo so the server never sees other `.env` secrets:

```bash
mkdir -p ~/.config/jev-mcp && chmod 700 ~/.config/jev-mcp
(umask 177 && printf 'TYPESAFE_API_KEY=%s\n' '<your own TypeSafe key>' > ~/.config/jev-mcp/env)
```

`JEV_PROVIDER=typesafe` blocks provider auto-detection; `JEV_MCP_MODEL` stays pinned (NEWS-71). Verify in Cursor Settings → MCP (`jev` connected, 12 tools including `jev_audit`); logs under Output → MCP Logs.

Dev tooling only. The product stopped using TypeSafe on Jan 1, 2027 ([decision](decisions/2027-01-01-anthropic-only.md)), and its key is no longer in the site's env file; these tools need a TypeSafe key of your own.

## Invoke

In Cursor Agent chat: `/skill-name` (e.g. `/grill-me`) or `@` attach. Model-invoked skills may auto-apply when relevant; `grill-me` is user-invoked (`disable-model-invocation: true`).

## Copy into another repo

1. Copy this file to the other repo as `docs/AGENT_SKILLS.md`.
2. From **that** repo’s root, run the install block above.
3. Paste the gate section from `AGENTS.md` (Agent skill loop), swapping tracker name and product invariants.
4. Commit `.cursor/skills/**`, this doc, and the AGENTS update in **that** repo only.

## Adopting mid-epic

| Situation | Action |
|-----------|--------|
| Completed / accepted items | Leave them |
| Vague / unstarted ideas | Shape loop before implementation |
| New need from grilling | Additional tracker item |
| Change to an open item | Edit that issue |
| Rework of shipped work | Explicit follow-up ticket for the delta |

## Informed News notes

- Tracker: **NEWS** (`informedcrew.atlassian.net`). Prefer JQL `project = NEWS`.
- Product path: `npm run dev` → the site in `apps/web`. Prototypes stay off that default entrypoint.
- Skills do not replace [AGENTS.md](../AGENTS.md). Always-on guardrails stay in `.cursor/rules/` (`jira-news`, `news-roadmap`, `no-subagent-timers`); personas live as skills.
- Ship ritual: `/news-ship-loop`.
