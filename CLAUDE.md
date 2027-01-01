# CLAUDE.md — informed-news

Repo-specific notes. Shared rules live in `~/.claude/CLAUDE.md`. Product invariants in `AGENTS.md` win over everything here.

## What this is

Informed News: an OSINT-oriented product shell. The operator's topics drive sources and filtering. The shell (`apps/web`) is the only UI; Kite was removed (NEWS-313). `npm run dev` runs the server plus the shell dev server. `mvp/server` owns the pipeline and owned-brief adapter.

Jira: project **NEWS** (informedcrew.atlassian.net, cloudId `ebcd227d-1f6d-4a54-a6d7-cfe70e377a50`). Details are in `.cursor/rules/jira-news.mdc`. Ordering lives in `docs/ROADMAP.md`.

## Stack

- **API / pipeline:** `mvp/server` — Node 22, TypeScript, Express. Flat JSON under `mvp/data/` (gitignored).
- **UI:** `apps/web` — Bun 1.4.3, SvelteKit shell (code derived from the removed kite-public fork).
- **E2E:** Playwright (`npm run test:e2e`) stays local — hermetic `e2e/stack/`, not CI.
- **Release:** semantic-release after CI passes on `main` (Conventional Commit squash title sets the bump).
- **CI:** `.github/workflows/ci.yml` runs the shell job (install, check, build, `test:shell-build`), the shell unit tests as their own job, twice (`TEST_CLOCK_OFFSET_DAYS` 0 and 366, so a test that holds a date fails a year early), and the server job (typecheck, e2e typecheck, server tests, provenance tests via `npm run test:repo`) side by side; the required check `MVP build & typecheck` is the gate job that passes only when every job passed. The container image build and start run only on pushes to `main`. Release follows a green CI run on `main` and does not re-run the tests (NEWS-475).

Do not revive `_legacy/` (including `_legacy/mvp-web`) as the default `npm run dev` path. On the live path, Supabase Auth only: no Supabase database, data API or storage (decided 2026-12-14, NEWS-422).

## Commands

```bash
npm run install:all          # mvp/server + apps/web (Bun)
npm run dev                  # mvp/server :3001 + shell :5173
npm run typecheck            # mvp/server
npm test                     # mvp/server (temp MVP_DATA_DIR net)
npm run test:repo            # provenance / config-contract tests at repo root
cd apps/web && bun run test:unit
cd apps/web && bun run check
cd apps/web && bun run build
npm run test:e2e             # local only; hermetic stack, not CI
```

Set `REFRESH_INTERVAL_HOURS=off` when you need the server up without spending refresh budget.

## Layout

| Path | Role |
|---|---|
| `apps/web/` | The UI (SvelteKit shell): dashboard at `/` and `/shell`, Brief on All topics (`/shell/topics`) and topic pages (`/shell/topics/<id>`; `/brief` and `/latest/…` redirect there), Edit topics, Filtered. Unit tests live there |
| `mvp/server/` | Express API + pipeline |
| `mvp/data/` | Runtime JSON (never commit) |
| `mvp/.env` | Secrets (never commit); see `mvp/.env.example` |
| `docs/ROADMAP.md` | Preferred item order; Jira wins on disagreement, except the 2026-11-12 next-wave pause |
| `docs/PRODUCT_SPEC.md` | What the product does now, in plain language (updated when behavior changes) |
| `docs/WHATS_NEW.md` | Reader-facing changelog (not semantic-release `CHANGELOG.md`). Written only by `npm run docs:collect` from `docs/whats-new.d/` |
| `docs/whats-new.d/`, `docs/decisions/` | One file per change; the collect PR folds them into `WHATS_NEW.md` and the `DECISIONS.md` index |
| `docs/` | Brief, triage, owned-brief, birdclaw, etc. |
| `.cursor/skills/` | Repo skills; `news-ship-loop` is the ship entry point |
| `AGENTS.md` | Product invariants for agents |
| `tests/` | Root `node --test` contracts (wired via `test:repo`) |
| `_legacy/` | Historical only — not the default product path |

## Ship-loop conventions

The full ritual is in `.cursor/skills/news-ship-loop/SKILL.md`. Repo skills win over legacy `.cursor/rules/` where they conflict; `AGENTS.md` still wins over skills on product invariants.

- **Order:** take the current next item in `docs/ROADMAP.md` and confirm it in Jira. If they disagree, Jira wins; fix ROADMAP in the same change. The 2026-11-12 next-wave pause is the exception: NEWS-220 and NEWS-222 stay To Do in Jira on purpose. Do not start them, and do not rewrite ROADMAP to match that To Do status. NEWS-201 is absorbed by the shipped story pages, so do not start it either.
- **Approach** per ticket (`ticket → approach → reason`). TDD for one module/seam, no new public interfaces or dependencies, about 3 tasks or fewer; otherwise SDD. An explicit `Approach:` in the prompt overrides.
- Branch `<originator>/feat/news-<N>-…` (or `<originator>/ci/news-<N>-…` for tooling) from `main`, where the originator prefix is `claude/`, `grok/` or `phil/` ([Originator and gates](#originator-and-gates-pilot)). One Conventional Commit per ticket on the branch; the PR title is the squash subject on `main` and names every key, e.g. `fix(NEWS-131, NEWS-155): …`.
- PR body: Summary, a Test plan with every item ticked, and `Closes NEWS-N` when the PR fully completes the story. The test plan includes a `docs/PRODUCT_SPEC.md` update when behavior changed (scenarios edited; leave the file unchanged when it did not; no **Last checked** bump) and a `docs/whats-new.d/NEWS-<n>.md` fragment for what is true at merge (no fragment when nothing changed for readers; never edit `docs/WHATS_NEW.md` or `docs/DECISIONS.md` in a feature PR, decisions go in `docs/decisions/YYYY-MM-DD-<slug>.md`). After a batch ships, one separate docs PR runs `npm run docs:collect` to fold them in. Tick the CI item only with the green Actions run link. Do not hand-edit semantic-release `CHANGELOG.md` for that note.
- Propose discovered tickets (type, epic, one line, why) or "None". File them in NEWS only after Phil confirms.
- **PR flow:** open the PR → Claude Code reviews it → resolve findings (push re-runs the review) → Phil decides. **Never merge** without Phil's ship request.
- Never commit `mvp/data/*.json`, `.env`, or secrets.

## Originator and gates (pilot)

Piloted here from 2026-12-19 before it goes to Phil's other repos. GitHub is the single source of truth, so Grok bots and Claude can work side by side without guessing who owns a pull request.

**Originator tagging.** Every pull request carries exactly one originator label, and its branch starts with the matching prefix:

| Originator | Branch prefix | Label |
|---|---|---|
| Claude (sessions, the overnight build, the `@claude` action) | `claude/` | `builder-claude` |
| Grok bots | `grok/` | `builder-grok` |
| Phil | `phil/` | `phil` |

The originator adds the label when it opens the pull request. `.github/workflows/label-originator.yml` (**Label PR originator**) fills it in when it is missing: an originator label already set wins; then the branch prefix; then the PR author and commits (`claude[bot]` is `builder-claude`; a Cursor or Grok author is `builder-grok`, even over a Claude commit; otherwise a head commit by Claude is `builder-claude`; `philga7` with no Claude commit is `phil`). When nothing matches it warns and adds no label. The Jira label `builder-claude` still routes a ticket to the `@claude` action; on GitHub the label names who owns the pull request.

**Failure ownership.** The originator fixes its own pull request's CI.

- Claude watches and fixes CI on its own `builder-claude` pull requests. It never pushes to a `grok/` or `phil/` branch unless Phil asks.
- Grok bots handle CI on their own `builder-grok` pull requests. On `builder-claude` pull requests they stay hands-off: no code edits and no `@claude` comments. They alert Phil only when a pull request is stuck for more than 30 minutes with no new push, fails 2 or more times in a row on the same SHA, or `main` breaks.
- `.github/workflows/ci-failure-notify.yml` (**Notify PR CI failure**) posts each failed **CI** or **PR title** run on a pull request branch to Grok Bot's webhook (`GROKBOT_PR_CI_WEBHOOK_URL`, with `GROKBOT_PR_CI_WEBHOOK_SECRET` as a bearer token). The payload is `event: "pr-ci-failed"`, `repo`, `pr_number`, `branch`, `sha`, `workflow`, `run_id`, `run_attempt`, `run_url`, `actor` and `labels`. The receiver dedupes on `run_id` plus `run_attempt` and counts failures per `workflow`, so a CI failure and a PR title failure on one SHA are not "2 failures in a row". The "2 or more failures on the same SHA" rule counts only **CI** runs: **PR title** also runs on title edits, so repeat title failures on one SHA mean a title to fix, not a stuck PR. Each failed run is sent once (no retried POST); a failed send fails the notify run in Actions.
- No auto-merges and no silent closures.

**Four gates, two of them Phil's.** Gates 1 and 4 wait for Phil. Gates 2 and 3 pass on their own, for every release after v0.149.0 ([decision](docs/decisions/2026-12-29-qa-on-the-ping-live-and-shell-on-green.md)). So Phil's ship word on a merge also sends that release to production if every check passes.

1. **Gate 1, merge and closure:** Phil merges and closes pull requests (the `main requires CI` ruleset).
2. **Gate 2, QA start:** when the release tag and its QA prompt are ready, Claude pings Grok Bot's informed-news bot, and QA starts on that ping. It does not wait for Phil. One QA pass covers everything merged since the last one.
3. **Gate 3, production:** if every QA check passes, the bot promotes live by retag on the VPS and checks it, then runs Deploy shell with the same tag. Any failed check stops the release there and is reported to Phil. The `shell-production` environment no longer asks for a GitHub approval; Deploy shell's live-version guard stays. A QA prompt that is stricter, such as one that stops before live, wins for its release.
4. **Gate 4, next work:** Phil approves the next scope and its builder.

## Claude-eligible work

Claude builds on GitHub only when someone mentions `@claude`, and only for tickets labeled `builder-claude`. The workflow is `.github/workflows/claude.yml`. It opens a pull request. The builder never approves, never merges, and never enables auto-merge. No GitHub review approval is required, and only Phil merges, on his ship word, after confirming the PR shows as mergeable without the admin bypass.

Which workflow runs:

- A pull request opened, synchronized, reopened, or marked ready for review starts only `.github/workflows/claude-review.yml` job `review` (name `claude-review`). `claude.yml` does not listen to `pull_request`.
- An issue comment or a pull request review comment that contains `@claude`, from an OWNER, MEMBER, or COLLABORATOR, starts only `claude.yml` job `build` (name `claude-build`). `.github/workflows/claude-review.yml` does not listen to those events. The mention job (name `claude-mention`) is removed, so one mention starts one Claude job. `claude-build` answers and opens the pull request.
- A submitted pull request review whose body contains `@claude` starts only `claude-build`.
- An issue opened whose body contains `@claude` starts only `claude-build`. A mention in the title does not. There is no label trigger, assignee trigger, or schedule, and nothing in the workflow opens an issue or posts `@claude` on its own.

Rules for `claude-build`:

- Never merge PRs or push to main. Open a PR and stop; Phil decides when it merges.
- Anything under `.github/workflows` goes to Cursor, not Claude.
- Claude builds only tickets labeled `builder-claude`.
- Do not build NEWS-220 or NEWS-222 while the 2026-11-12 next-wave pause holds, and do not build NEWS-201, which is absorbed by the shipped story pages. Comment and stop.
- The label is on the NEWS ticket in Jira, which Claude cannot read from GitHub. The issue or comment that mentions `@claude` names the NEWS key, and that mention confirms the label. If no key is named, comment and stop.
- Small means: one area, under about 300 lines, clear acceptance criteria and a test, no auth, secrets, CI, release config, migrations or deploys, and no design call.
- The build job pins `--model claude-sonnet-5-5` in `claude_args`. `--max-turns` stays 100. Small TDD tickets stay on Sonnet. A big or unsplittable ticket may use Opus (`claude-opus-5-5`) as the builder by setting that model for the one run. Use Fable 5.2 (`claude-fable-5-2`) only if a ticket stalls twice on Opus. That switch is not automated. This is a pilot in this repo to judge review quality over a few pull requests.
- If the work grows past Small, stop and comment instead of building.
- TDD, with the failing test first.
- One Conventional Commit per ticket, and a PR title that names every key. The **PR title** check (`scripts/check-pr-title.mjs`) checks the title's shape, where keys go, and that a scope with keys holds only keys:
  - The title is `<type>(<scope>)!: <subject>`. The scope and `!` are optional, and the type is one of `feat`, `fix`, `perf`, `refactor`, `revert`, `docs`, `chore`, `ci`, `test`, `style` or `build`.
  - Keys go in the scope. A key (`NEWS-123`) in the subject always fails: write `docs(NEWS-379): …`, not `docs: … (NEWS-379)`.
  - `feat`, `fix`, `perf`, `refactor` and `revert`, and any title with `!`, need a key in the scope. `docs`, `chore`, `ci`, `test`, `style` and `build` may leave the scope out.
  - A scope with keys lists only keys, comma-separated: `feat(NEWS-382, NEWS-362): …`. A word such as `shell` cannot sit beside them.
  - The check can't see the rest, so it is left to the builder. List every key the pull request completes, not just one, and use the highest bump type in the batch (`!`, then `feat`, then `fix`, `perf` or `revert`, then `refactor` and the other types that cut no release).
  - The title comes from the Jira ticket's "Conventional Commit / PR title" section, so tickets are written in this form. Claude cannot read Jira, so the `@claude` issue or comment quotes that title. When none is quoted, write it from the rules above with the keys the mention names.
- CI green.
- Update PRODUCT_SPEC and add a `docs/whats-new.d` fragment when the change is user-visible. Do not edit WHATS_NEW.md or DECISIONS.md.
- Follow the work-hours hold: on weekdays 9 AM–6 PM ET, do not commit, push, open or update pull requests, merge, or write to Jira. A GitHub run cannot queue work. On a weekday from 9 AM–6 PM ET, if the mention is not from Phil (`@philga7`, the repo owner), comment that the hold applies and stop. Mention `@claude` again after 6 PM ET. Phil's own mention counts as do it now. The workflow does not enforce the clock. Only an `@claude` mention starts a run.
- The build job installs Node 22 and runs `npm ci` at the repo root and `npm ci --prefix mvp/server` before Claude starts, with the setup-node npm cache. That is what `npm test` and `npm run test:repo` need. `npm ci` and `npm install` stay disallowed for Claude.
- The build job installs Bun 1.4.3 and installs `apps/web` with `bun install --frozen-lockfile --cwd apps/web` before Claude starts. Claude may run `bun run --cwd apps/web test:unit` and `bun run --cwd apps/web check`. `bun install` stays disallowed for Claude.
- `node --test` and `node --test …` are allowed, so `tests/*.test.js` can run. Any other `node` command, `Bash(node:*)`, and `Bash(git:*)` stay disallowed. Edit, Write, `git add`, and `git commit` are allowed. The only pushes allowed are `git push origin HEAD` and `git push -u origin HEAD`, with no flags, so a follow-up commit is `claude[bot]` on the action app token. Checkout does not persist the workflow token. `scripts/stage-claude-checkout-auth.mjs` leaves that token on the origin URL only until the action's git auth rewrites origin with the app token. That rewrite is what sets the pusher. `bot_id` `209825114` sets the commit author email only (`209825114+claude[bot]@users.noreply.github.com`, as on `ee87d60`). A bare `git push` is not allowed. Pushes to `main`, force pushes, and remote branch deletes stay disallowed. npx, curl, and installs stay disallowed. `gh pr edit` may change only Claude's own pull request title and body.
- Open a PR with `gh pr create` after the push. Do not post a compare link. The author stays claude[bot] via the action's app token. Do not pass a personal access token. The builder never approves, never merges, and never enables auto-merge. No GitHub review approval is required, and only Phil merges, on his ship word, after confirming the PR shows as mergeable without the admin bypass.

## SDD in a Claude session

SDD tickets may be built in a Claude session (claude.ai or Claude Code), not only in Cursor. Phil picks Claude or Cursor per ticket, by where he has usage to spare. TDD tickets labeled `builder-claude` still go through GitHub Issues and the `@claude` action above. A session ticket does not carry that label.

- **Inline execution is allowed here.** In a Claude session the default is to build the plan's tasks inline in the main model, then have one fresh sub-agent review the whole branch before the PR opens. This is the exception to NEWS-179, which says Approach: SDD must dispatch every task through an implementer sub-agent. NEWS-179 still applies everywhere else.
- Use a sub-agent per task only for a wide ticket with separate parts. Phil chooses that per ticket.
- Always write the plan under `.cursor/plans/` and keep the ledger the `subagent-driven-development` skill uses, so a ticket can move between Claude and Cursor midway. Delete the plan on the branch before merge, as the ship loop says.
- The ship-loop conventions above apply unchanged: branch name, one Conventional Commit, PR title and body, PRODUCT_SPEC and WHATS_NEW, follow-up tickets proposed and filed only after Phil confirms. Run the tests the ticket touches before opening the PR.
- Never merge and never push to `main`. Work under `.github/workflows` may be built in a Claude session or in Grok Build (formerly Cursor), as Phil picks (2026-12-18). The work-hours hold applies (weekdays 9 AM–6 PM ET) unless Phil asks directly.
- The build order is in `docs/ROADMAP.md` under "Current next". Phil picks the builder for each step when he gives the go.

## When reviewing a PR

Claude reports findings. It never approves or merges.

The automatic job `claude-review` checks the diff against the acceptance criteria in the linked GitHub issue body and the pull request body first, then checks this pull request against the checklist below. It has no Jira access and does not invent acceptance criteria. It posts pull request comments only. It does not edit code, commit, push, approve, or merge. Its model is `claude-opus-5-5`.

- PR title is a Conventional Commit with every `NEWS` key in the scope and the highest bump type in the batch (the **PR title** check enforces the shape; CONTRIBUTING § Squash merges).
- Approach (TDD/SDD) fits the ticket; SDD has a plan file if required.
- Every test-plan item is ticked and backed by evidence.
- CI is green with a GitHub Actions run link (do not tick CI without the link).
- `docs/ROADMAP.md` row updated when the change touches ordering/status.
- `docs/PRODUCT_SPEC.md` is updated in this PR when behavior changed (scenarios edited). It is left unchanged when behavior did not change. There is no **Last checked** bump.
- WHATS_NEW: the PR adds a `docs/whats-new.d/NEWS-<n>.md` fragment (first line `date: YYYY-MM-DD`) for what is true at merge, or adds none because nothing changed for readers. It does not edit `docs/WHATS_NEW.md` or `docs/DECISIONS.md` (the collect PR does); a decision is a `docs/decisions/YYYY-MM-DD-<slug>.md` file. A stale `PRODUCT_SPEC.md` line is corrected in this PR. A stale `WHATS_NEW.md` line is listed in the PR body under "Also in this PR" and corrected by hand in the next collect PR (a fragment is only appended, so it cannot fix an older line). `CHANGELOG.md` is left to semantic-release.
- No secrets, `.env`, or `mvp/data/*.json` in the diff.
- Follow-up tickets proposed (or explicitly None).
- Product path: the shell is the only UI (Kite is removed). `npm run dev` is server plus shell. No `_legacy/` default, and Supabase Auth only: no Supabase database, data API or storage on the live path.

Smoke test 3 (Nov 2026): claude[bot] opened this PR from an @claude issue.
